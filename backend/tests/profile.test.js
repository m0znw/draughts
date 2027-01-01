import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { AVATAR_MAX_SIZE_BYTES, AVATAR_URL_PREFIX } from '../src/routes/profile.routes.js';

// Minimal valid 1x1 PNG
const VALID_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

// Minimal JPEG header bytes
const VALID_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0xff, 0xd9,
]);

// Minimal WebP RIFF header bytes
const VALID_WEBP = Buffer.concat([
  Buffer.from('RIFF', 'ascii'),
  Buffer.from([0x10, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP', 'ascii'),
  Buffer.from('VP8 ', 'ascii'),
  Buffer.from([0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
]);

function pick(obj, select) {
  if (!obj) return null;
  if (!select) return { ...obj };
  const result = {};
  for (const [key, enabled] of Object.entries(select)) {
    if (enabled) result[key] = obj[key];
  }
  return result;
}

function createMemoryPrisma() {
  const users = [];
  const sessions = [];
  return {
    users,
    sessions,
    user: {
      async create({ data, select }) {
        if (users.some((u) => u.username === data.username)) {
          const err = new Error('Unique constraint');
          err.code = 'P2002';
          throw err;
        }
        const now = new Date('2026-01-15T12:00:00Z');
        const user = {
          id: `user-${users.length + 1}`,
          username: data.username,
          displayName: data.displayName ?? null,
          avatarUrl: data.avatarUrl ?? null,
          passwordHash: data.passwordHash ?? null,
          createdAt: now,
          updatedAt: now,
        };
        users.push(user);
        return pick(user, select);
      },
      async findUnique({ where, select }) {
        const user = users.find((u) => (where.id ? u.id === where.id : u.username === where.username));
        return pick(user ?? null, select);
      },
      async update({ where, data, select }) {
        const user = users.find((u) => u.id === where.id);
        if (!user) throw new Error('Not found');
        if (data.username && users.some((u) => u.username === data.username && u.id !== user.id)) {
          const err = new Error('Unique constraint');
          err.code = 'P2002';
          throw err;
        }
        Object.assign(user, data, { updatedAt: new Date() });
        return pick(user, select);
      },
    },
    session: {
      async create({ data }) {
        const session = { id: `session-${sessions.length + 1}`, ...data };
        sessions.push(session);
        return session;
      },
      async findUnique({ where, include }) {
        const session = sessions.find((s) => s.tokenHash === where.tokenHash);
        if (!session) return null;
        return include?.user
          ? { ...session, user: users.find((u) => u.id === session.userId) }
          : session;
      },
      async delete({ where }) {
        const idx = sessions.findIndex((s) => s.id === where.id);
        if (idx >= 0) sessions.splice(idx, 1);
      },
      async deleteMany({ where }) {
        let count = 0;
        for (let i = sessions.length - 1; i >= 0; i -= 1) {
          const s = sessions[i];
          const matchToken = where.tokenHash ? s.tokenHash === where.tokenHash : true;
          const matchUser = where.userId ? s.userId === where.userId : true;
          const matchNotId = where.id?.not ? s.id !== where.id.not : true;
          if (matchToken && matchUser && matchNotId) {
            sessions.splice(i, 1);
            count += 1;
          }
        }
        return { count };
      },
    },
  };
}

let server;
let originUrl;
let uploadsDir;
let prisma;
let tokenSeq;
let aliceCookie;
let aliceSecondCookie;

before(async () => {
  uploadsDir = await mkdtemp(path.join(os.tmpdir(), 'draughts-avatars-test-'));
  prisma = createMemoryPrisma();
  tokenSeq = 0;

  const sharedDeps = {
    prisma,
    config: env,
    hash: async (pw) => `hash:${pw}`,
    verify: async (stored, pw) => stored === `hash:${pw}`,
    now: () => new Date('2026-01-20T12:00:00Z'),
    generateToken: () => `tok${String(++tokenSeq).padStart(4, '0')}${'X'.repeat(40)}`,
    rateLimit: 100,
  };

  const app = createApp({
    authDependencies: sharedDeps,
    profileDependencies: { ...sharedDeps, uploadsDir },
  });

  server = createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  originUrl = `http://127.0.0.1:${server.address().port}`;

  // Register Alice and Bob and sign in Alice with two sessions
  await api('/api/auth/register', {
    method: 'POST',
    body: { username: 'alice_player', password: 'StrongPassword1!' },
  });
  await api('/api/auth/register', {
    method: 'POST',
    body: { username: 'bob_player', password: 'StrongPassword2!' },
  });
  const login1 = await api('/api/auth/login', {
    method: 'POST',
    body: { username: 'alice_player', password: 'StrongPassword1!' },
  });
  aliceCookie = login1.headers.get('set-cookie').split(';', 1)[0];
  const login2 = await api('/api/auth/login', {
    method: 'POST',
    body: { username: 'alice_player', password: 'StrongPassword1!' },
  });
  aliceSecondCookie = login2.headers.get('set-cookie').split(';', 1)[0];
});

after(async () => {
  await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  await rm(uploadsDir, { recursive: true, force: true });
});

function api(urlPath, { method = 'GET', body, cookie, origin = env.frontendUrl, contentType, rawBody } = {}) {
  const headers = { origin };
  if (method !== 'GET') headers['x-requested-with'] = 'DRAUGHTS';
  if (cookie) headers.cookie = cookie;
  if (rawBody !== undefined) {
    headers['content-type'] = contentType || 'application/octet-stream';
    return fetch(`${originUrl}${urlPath}`, { method, headers, body: rawBody });
  }
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    return fetch(`${originUrl}${urlPath}`, { method, headers, body: JSON.stringify(body) });
  }
  return fetch(`${originUrl}${urlPath}`, { method, headers });
}

test('private profile requires auth and never exposes secrets', async () => {
  const unauth = await api('/api/profile/me');
  assert.equal(unauth.status, 401);

  const ok = await api('/api/profile/me', { cookie: aliceCookie });
  assert.equal(ok.status, 200);
  const payload = await ok.json();
  assert.equal(payload.user.username, 'alice_player');
  assert.equal(payload.user.displayName, 'alice_player');
  assert.equal('passwordHash' in payload.user, false);
  assert.equal('sessions' in payload.user, false);
});

test('update display name and username with validation and uniqueness enforcement', async () => {
  const badOrigin = await api('/api/profile/me', {
    method: 'PATCH',
    cookie: aliceCookie,
    origin: 'https://evil.example',
    body: { displayName: 'Alice' },
  });
  assert.equal(badOrigin.status, 403);

  const emptyName = await api('/api/profile/me', {
    method: 'PATCH',
    cookie: aliceCookie,
    body: { displayName: '   ' },
  });
  assert.equal(emptyName.status, 400);

  const invalidName = await api('/api/profile/me', {
    method: 'PATCH',
    cookie: aliceCookie,
    body: { displayName: '<script>alert(1)</script>' },
  });
  assert.equal(invalidName.status, 400);

  const duplicateUsername = await api('/api/profile/me', {
    method: 'PATCH',
    cookie: aliceCookie,
    body: { username: 'bob_player' },
  });
  assert.equal(duplicateUsername.status, 409);

  const updated = await api('/api/profile/me', {
    method: 'PATCH',
    cookie: aliceCookie,
    body: { displayName: 'Alexander The Great', username: 'alexander_1' },
  });
  assert.equal(updated.status, 200);
  const body = await updated.json();
  assert.equal(body.user.displayName, 'Alexander The Great');
  assert.equal(body.user.username, 'alexander_1');
});

test('public profile returns only explicit safe fields without authentication', async () => {
  const res = await api('/api/profile/alexander_1');
  assert.equal(res.status, 200);
  const payload = await res.json();
  assert.deepEqual(Object.keys(payload.user).sort(), ['avatarUrl', 'createdAt', 'displayName', 'username']);
  assert.equal(payload.user.displayName, 'Alexander The Great');
  assert.equal('id' in payload.user, false);
  assert.equal('passwordHash' in payload.user, false);

  const missing = await api('/api/profile/nobody_here');
  assert.equal(missing.status, 404);

  const invalid = await api('/api/profile/bad!name');
  assert.equal(invalid.status, 400);
});

test('avatar upload validates real image bytes, replaces, serves safely, and deletes', async () => {
  // Unauthenticated rejected
  const unauth = await api('/api/profile/me/avatar', {
    method: 'POST',
    rawBody: VALID_PNG,
    contentType: 'image/png',
  });
  assert.equal(unauth.status, 401);

  // SVG rejected
  const svgRes = await api('/api/profile/me/avatar', {
    method: 'POST',
    cookie: aliceCookie,
    rawBody: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
    contentType: 'image/svg+xml',
  });
  assert.equal(svgRes.status, 400);

  // SVG disguised as PNG rejected
  const disguisedSvg = await api('/api/profile/me/avatar', {
    method: 'POST',
    cookie: aliceCookie,
    rawBody: Buffer.from('<svg onload="alert(1)"></svg>'),
    contentType: 'image/png',
  });
  assert.equal(disguisedSvg.status, 400);

  // Executable disguised as PNG rejected
  const exeRes = await api('/api/profile/me/avatar', {
    method: 'POST',
    cookie: aliceCookie,
    rawBody: Buffer.from('MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00'),
    contentType: 'image/png',
  });
  assert.equal(exeRes.status, 400);

  // Mismatched MIME vs magic bytes rejected
  const mismatch = await api('/api/profile/me/avatar', {
    method: 'POST',
    cookie: aliceCookie,
    rawBody: VALID_JPEG,
    contentType: 'image/png',
  });
  assert.equal(mismatch.status, 400);

  // Oversized rejected
  const huge = await api('/api/profile/me/avatar', {
    method: 'POST',
    cookie: aliceCookie,
    rawBody: Buffer.alloc(AVATAR_MAX_SIZE_BYTES + 1, 0x01),
    contentType: 'image/png',
  });
  assert.equal(huge.status, 413);

  // Valid PNG succeeds
  const upload1 = await api('/api/profile/me/avatar', {
    method: 'POST',
    cookie: aliceCookie,
    rawBody: VALID_PNG,
    contentType: 'image/png',
  });
  assert.equal(upload1.status, 200);
  const avatarUrl1 = (await upload1.json()).user.avatarUrl;
  assert.ok(avatarUrl1.startsWith(AVATAR_URL_PREFIX));
  assert.match(avatarUrl1, /\.png$/);

  const served = await api(avatarUrl1);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), 'image/png');
  assert.equal(served.headers.get('x-content-type-options'), 'nosniff');

  // Replace with WebP deletes previous PNG file
  const upload2 = await api('/api/profile/me/avatar', {
    method: 'POST',
    cookie: aliceCookie,
    rawBody: VALID_WEBP,
    contentType: 'image/webp',
  });
  assert.equal(upload2.status, 200);
  const avatarUrl2 = (await upload2.json()).user.avatarUrl;
  assert.match(avatarUrl2, /\.webp$/);
  const filesAfterReplace = await readdir(uploadsDir);
  assert.equal(filesAfterReplace.length, 1);

  // Path traversal rejected
  const traversal = await api('/api/uploads/avatars/..%2F..%2F.env');
  assert.equal(traversal.status, 404);

  // Delete removes file and clears DB reference
  const deleted = await api('/api/profile/me/avatar', {
    method: 'DELETE',
    cookie: aliceCookie,
  });
  assert.equal(deleted.status, 200);
  assert.equal((await deleted.json()).user.avatarUrl, null);
  const filesAfterDelete = await readdir(uploadsDir);
  assert.equal(filesAfterDelete.length, 0);
});

test('password change validates rules, verifies current password, and revokes other sessions', async () => {
  const wrongCurrent = await api('/api/profile/me/password', {
    method: 'POST',
    cookie: aliceCookie,
    body: {
      currentPassword: 'WrongPassword9!',
      newPassword: 'NewStrongPassword1!',
      confirmPassword: 'NewStrongPassword1!',
    },
  });
  assert.equal(wrongCurrent.status, 401);

  const mismatch = await api('/api/profile/me/password', {
    method: 'POST',
    cookie: aliceCookie,
    body: {
      currentPassword: 'StrongPassword1!',
      newPassword: 'NewStrongPassword1!',
      confirmPassword: 'DifferentPassword1!',
    },
  });
  assert.equal(mismatch.status, 400);

  const weak = await api('/api/profile/me/password', {
    method: 'POST',
    cookie: aliceCookie,
    body: {
      currentPassword: 'StrongPassword1!',
      newPassword: 'weak',
      confirmPassword: 'weak',
    },
  });
  assert.equal(weak.status, 400);

  const ok = await api('/api/profile/me/password', {
    method: 'POST',
    cookie: aliceCookie,
    body: {
      currentPassword: 'StrongPassword1!',
      newPassword: 'NewStrongPassword9!',
      confirmPassword: 'NewStrongPassword9!',
    },
  });
  assert.equal(ok.status, 200);

  // Current session stays valid
  const currentStillValid = await api('/api/profile/me', { cookie: aliceCookie });
  assert.equal(currentStillValid.status, 200);

  // Other session was revoked
  const otherRevoked = await api('/api/profile/me', { cookie: aliceSecondCookie });
  assert.equal(otherRevoked.status, 401);

  // Old password no longer works, new password does
  const oldLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { username: 'alexander_1', password: 'StrongPassword1!' },
  });
  assert.equal(oldLogin.status, 401);

  const newLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { username: 'alexander_1', password: 'NewStrongPassword9!' },
  });
  assert.equal(newLogin.status, 200);
});
