import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { io as createClient } from '../../node_modules/socket.io-client/build/esm/index.js';
import { digestToken } from '../src/routes/auth.routes.js';
import { attachSocketServer } from '../src/socket/index.js';
import { createGuestTokenService } from '../src/socket/socketAuth.js';
import { ERROR_CODES, EVENTS } from '../src/socket/events.js';

function createMockPrisma() {
  const users = new Map();
  const sessions = new Map();

  function addUser({ username, displayName = null }) {
    const user = {
      id: randomUUID(),
      username,
      displayName: displayName || username,
      avatarUrl: null,
      createdAt: new Date(),
    };
    users.set(user.id, user);
    return user;
  }

  function addSession(user, { lifetimeMs = 60_000 * 60 } = {}) {
    const token = randomBytes(32).toString('base64url');
    const session = {
      id: randomUUID(),
      userId: user.id,
      tokenHash: digestToken(token),
      expiresAt: new Date(Date.now() + lifetimeMs),
      user,
    };
    sessions.set(session.id, session);
    return { token, session };
  }

  return {
    users,
    sessions,
    addUser,
    addSession,
    session: {
      findUnique: async ({ where, include }) => {
        for (const s of sessions.values()) {
          if (where.id && s.id === where.id) {
            return include?.user ? { ...s, user: users.get(s.userId) } : { ...s };
          }
          if (where.tokenHash && s.tokenHash === where.tokenHash) {
            return include?.user ? { ...s, user: users.get(s.userId) } : { ...s };
          }
        }
        return null;
      },
      delete: async ({ where }) => {
        sessions.delete(where.id);
      },
      deleteMany: async ({ where }) => {
        for (const [id, s] of sessions) {
          if (where.tokenHash && s.tokenHash === where.tokenHash) sessions.delete(id);
          if (where.userId && s.userId === where.userId) {
            if (!where.id?.not || id !== where.id.not) sessions.delete(id);
          }
        }
      },
    },
    $transaction: async (fn) => fn(null),
  };
}

async function startTestServer(prisma, extra = {}) {
  const httpServer = createServer();
  const config = {
    nodeEnv: 'test',
    frontendUrl: 'http://localhost:5174',
    frontendOrigins: ['http://localhost:5174', 'http://127.0.0.1:5174'],
    cookieSameSite: 'lax',
    cookieSecure: false,
  };
  const io = attachSocketServer(httpServer, { prisma, config, ...extra });
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  const url = `http://127.0.0.1:${port}`;
  const close = () => new Promise((resolve) => {
    io.close(() => httpServer.close(resolve));
  });
  return { url, io, close };
}

function connectSocket(url, options = {}) {
  return new Promise((resolve, reject) => {
    const socket = createClient(url, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      ...options,
    });
    let identityPayload = null;
    socket.once(EVENTS.AUTH_IDENTITY, (data) => {
      identityPayload = data;
    });
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('Connection timeout'));
    }, 5000);

    socket.once('connect', () => {
      clearTimeout(timer);
      socket.waitForIdentity = () => identityPayload
        ? Promise.resolve(identityPayload)
        : new Promise((res) => socket.once(EVENTS.AUTH_IDENTITY, res));
      resolve(socket);
    });
    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      socket.close();
      reject(err);
    });
  });
}

function waitForEvent(socket, event) {
  return new Promise((resolve) => socket.once(event, resolve));
}

function emitAck(socket, event, payload = {}) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

test('guest token service signs, verifies, rejects tampering and expiry', () => {
  let clock = 1_000_000;
  const service = createGuestTokenService({
    secret: 'test-secret-key-at-least-32-chars-long',
    lifetimeMs: 5000,
    now: () => clock,
  });

  const issued = service.issue();
  assert.match(issued.guestId, /^guest_/);
  const verified = service.verify(issued.token);
  assert.equal(verified.valid, true);
  assert.equal(verified.guestId, issued.guestId);

  // Tampered payload
  const [, sig] = issued.token.split('.');
  const forged = Buffer.from(JSON.stringify({ gid: issued.guestId, iat: clock, exp: clock + 999999, k: 'guest' })).toString('base64url');
  assert.equal(service.verify(`${forged}.${sig}`).valid, false);
  assert.equal(service.verify(`${forged}.${sig}`).code, ERROR_CODES.AUTH_INVALID_GUEST_TOKEN);

  // Invalid format
  assert.equal(service.verify('not-a-token').valid, false);
  assert.equal(service.verify('').valid, false);

  // Expired token
  clock += 6000;
  const expired = service.verify(issued.token);
  assert.equal(expired.valid, false);
  assert.equal(expired.code, ERROR_CODES.AUTH_SESSION_EXPIRED);
});

test('socket auth accepts valid session, rejects invalid/expired/revoked sessions and foreign origin', async () => {
  const prisma = createMockPrisma();
  const alice = prisma.addUser({ username: 'alice', displayName: 'Alice' });
  const { token: validToken, session: validSession } = prisma.addSession(alice);
  const { token: expiredToken } = prisma.addSession(alice, { lifetimeMs: -1000 });

  const srv = await startTestServer(prisma);
  try {
    // 1. No cookie & no guest mode -> rejected
    await assert.rejects(
      () => connectSocket(srv.url),
      (err) => err.data?.code === ERROR_CODES.AUTH_REQUIRED,
    );

    // 2. Foreign origin -> rejected
    await assert.rejects(
      () => connectSocket(srv.url, {
        extraHeaders: { origin: 'https://evil.example' },
        auth: { mode: 'guest' },
      }),
    );

    const loopbackGuest = await connectSocket(srv.url, {
      extraHeaders: { origin: 'http://127.0.0.1:5174' },
      auth: { mode: 'guest' },
    });
    assert.equal((await loopbackGuest.waitForIdentity()).identity.kind, 'guest');
    loopbackGuest.close();

    // 3. Invalid session cookie -> rejected (never downgraded to guest even if mode=guest)
    await assert.rejects(
      () => connectSocket(srv.url, {
        extraHeaders: { cookie: `draughts_session=${'a'.repeat(43)}` },
        auth: { mode: 'guest' },
      }),
      (err) => err.data?.code === ERROR_CODES.AUTH_INVALID_SESSION,
    );

    // 4. Expired session cookie -> rejected
    await assert.rejects(
      () => connectSocket(srv.url, {
        extraHeaders: { cookie: `draughts_session=${expiredToken}` },
      }),
      (err) => err.data?.code === ERROR_CODES.AUTH_SESSION_EXPIRED,
    );

    // 5. Valid registered session -> accepted with server identity (ignores spoofed auth fields)
    const aliceSocket = await connectSocket(srv.url, {
      extraHeaders: { cookie: `draughts_session=${validToken}` },
      auth: { userId: 'spoofed', username: 'admin', role: 'superadmin' },
    });
    const aliceIdentity = await aliceSocket.waitForIdentity();
    assert.equal(aliceIdentity.identity.kind, 'registered');
    assert.equal(aliceIdentity.identity.username, 'alice');
    assert.equal(aliceIdentity.identity.displayName, 'Alice');
    assert.equal(aliceIdentity.identity.guestToken, undefined);

    // 6. Multiple simultaneous connections for the same registered user work cleanly
    const aliceSocket2 = await connectSocket(srv.url, {
      extraHeaders: { cookie: `draughts_session=${validToken}` },
    });
    assert.equal(srv.io.sessionRegistry.getSocketCountForSession(validSession.id), 2);

    // 7. Sign Out / session revocation disconnects all sockets for that session
    const revoked1 = waitForEvent(aliceSocket, EVENTS.AUTH_REVOKED);
    const revoked2 = waitForEvent(aliceSocket2, EVENTS.AUTH_REVOKED);
    prisma.sessions.delete(validSession.id);
    const count = srv.io.revokeSession(validSession.id);
    assert.equal(count, 2);
    const [r1, r2] = await Promise.all([revoked1, revoked2]);
    assert.equal(r1.code, ERROR_CODES.AUTH_REVOKED);
    assert.equal(r2.code, ERROR_CODES.AUTH_REVOKED);

    // 8. Revoked session cannot reconnect
    await assert.rejects(
      () => connectSocket(srv.url, {
        extraHeaders: { cookie: `draughts_session=${validToken}` },
      }),
      (err) => err.data?.code === ERROR_CODES.AUTH_INVALID_SESSION,
    );

    aliceSocket.close();
    aliceSocket2.close();
  } finally {
    await srv.close();
  }
});

test('guest mode issues verifiable identity, blocks impersonation, supports reconnection, and detects mid-connection DB revocation', async () => {
  const prisma = createMockPrisma();
  const bob = prisma.addUser({ username: 'bob', displayName: 'Bob' });
  const { token: bobToken, session: bobSession } = prisma.addSession(bob);

  const srv = await startTestServer(prisma);
  try {
    // Guest connects without token -> server issues signed token
    const g1 = await connectSocket(srv.url, { auth: { mode: 'guest' } });
    const g1Id = await g1.waitForIdentity();
    assert.equal(g1Id.identity.kind, 'guest');
    assert.equal(g1Id.identity.displayName, 'Guest');
    assert.match(g1Id.identity.id, /^guest_/);
    assert.ok(g1Id.identity.guestToken);

    // Reconnect with valid guestToken -> exact same guest identity restored
    const g1Reconnect = await connectSocket(srv.url, {
      auth: { mode: 'guest', guestToken: g1Id.identity.guestToken },
    });
    const g1ReId = await g1Reconnect.waitForIdentity();
    assert.equal(g1ReId.identity.id, g1Id.identity.id);

    // Invalid guest token -> rejected (cannot impersonate another guest)
    await assert.rejects(
      () => connectSocket(srv.url, {
        auth: { mode: 'guest', guestToken: 'forged.invalid.token', id: g1Id.identity.id },
      }),
      (err) => err.data?.code === ERROR_CODES.AUTH_INVALID_GUEST_TOKEN,
    );

    // DB-level revocation without explicit revokeSession call is caught on next action
    const bobSocket = await connectSocket(srv.url, {
      extraHeaders: { cookie: `draughts_session=${bobToken}` },
    });
    prisma.sessions.delete(bobSession.id);
    const res = await emitAck(bobSocket, EVENTS.ROOM_CREATE, { requestId: 'req-1', game: 'chess' });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, ERROR_CODES.AUTH_REVOKED);

    g1.close();
    g1Reconnect.close();
    bobSocket.close();
  } finally {
    await srv.close();
  }
});
