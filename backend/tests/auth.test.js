import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { hashPassword } from '../src/auth/passwords.js';
import { createRateLimiter, serializeSessionCookie } from '../src/routes/auth.routes.js';

const credential = { username: 'board_player', password: 'StrongPass123!' };

function createMemoryPrisma() {
  const users = [];
  const sessions = [];
  let databaseUnavailable = false;
  return {
    users,
    sessions,
    user: {
      async create({ data }) {
        if (users.some((user) => user.username === data.username)) {
          const error = new Error('Unique constraint');
          error.meta = {
            driverAdapterError: {
              cause: {
                kind: 'UniqueConstraintViolation',
                constraint: { fields: ['username'] },
                table: 'User',
              },
            },
          };
          throw error;
        }
        const user = { id: `user-${users.length + 1}`, ...data };
        users.push(user);
        return { id: user.id, username: user.username };
      },
      async findUnique({ where }) {
        if (databaseUnavailable) throw new Error('Database connection details are private.');
        return users.find((user) => user.username === where.username) ?? null;
      },
    },
    session: {
      async create({ data }) {
        const session = { id: `session-${sessions.length + 1}`, ...data };
        sessions.push(session);
        return session;
      },
      async findUnique({ where, include }) {
        const session = sessions.find((item) => item.tokenHash === where.tokenHash);
        if (!session) return null;
        return include?.user
          ? { ...session, user: users.find((user) => user.id === session.userId) }
          : session;
      },
      async delete({ where }) {
        const index = sessions.findIndex((session) => session.id === where.id);
        if (index >= 0) sessions.splice(index, 1);
      },
      async deleteMany({ where }) {
        const index = sessions.findIndex((session) => session.tokenHash === where.tokenHash);
        if (index < 0) return { count: 0 };
        sessions.splice(index, 1);
        return { count: 1 };
      },
    },
    setDatabaseUnavailable(value) {
      databaseUnavailable = value;
    },
  };
}

let server;
let baseUrl;
let now;
let prisma;
let tokenSequence;

before(async () => {
  now = new Date('2026-01-01T00:00:00Z');
  tokenSequence = 0;
  prisma = createMemoryPrisma();
  const app = createApp({
    authDependencies: {
      prisma,
      config: env,
      hash: async (password) => `test-hash:${password}`,
      verify: async (hash, password) => hash === `test-hash:${password}`,
      now: () => new Date(now),
      generateToken: () => `${String(++tokenSequence).padStart(4, '0')}${'A'.repeat(39)}`,
      rateLimit: 100,
    },
  });
  server = createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}/api/auth`;
});

after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

function request(path, { method = 'GET', body, cookie, origin = env.frontendUrl } = {}) {
  const headers = { origin };
  if (method !== 'GET') headers['x-requested-with'] = 'DRAUGHTS';
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  return fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test('register hashes passwords and maps Prisma unique violations to a safe conflict', async () => {
  const response = await request('/register', { method: 'POST', body: credential });
  assert.equal(response.status, 201);
  const payload = await response.json();
  assert.equal(payload.success, true);
  assert.equal(payload.user.id, 'user-1');
  assert.equal(payload.user.username, credential.username);
  assert.equal(payload.user.displayName, credential.username);
  assert.equal(payload.user.avatarUrl, null);
  assert.equal(prisma.users[0].passwordHash, `test-hash:${credential.password}`);
  assert.equal(JSON.stringify(payload).includes('passwordHash'), false);

  const duplicate = await request('/register', { method: 'POST', body: credential });
  assert.equal(duplicate.status, 409);
  assert.deepEqual(await duplicate.json(), { success: false, message: 'That username is unavailable.' });
});

test('registration rejects malformed usernames and weak passwords', async () => {
  const invalidUsername = await request('/register', {
    method: 'POST',
    body: { username: 'bad username', password: credential.password },
  });
  assert.equal(invalidUsername.status, 400);
  const weakPassword = await request('/register', {
    method: 'POST',
    body: { username: 'another_user', password: 'weak' },
  });
  assert.equal(weakPassword.status, 400);
});

test('login uses generic invalid-credential errors for absent users and wrong passwords', async () => {
  const wrongPassword = await request('/login', {
    method: 'POST',
    body: { ...credential, password: 'WrongPassword123!' },
  });
  const absentUser = await request('/login', {
    method: 'POST',
    body: { username: 'missing_user', password: credential.password },
  });
  assert.equal(wrongPassword.status, 401);
  assert.equal(absentUser.status, 401);
  assert.deepEqual(await wrongPassword.json(), await absentUser.json());
});

test('database failures return a generic server error without exposing internal details', async () => {
  prisma.setDatabaseUnavailable(true);
  try {
    const response = await request('/login', { method: 'POST', body: credential });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), {
      success: false,
      message: 'Internal server error.',
    });
  } finally {
    prisma.setDatabaseUnavailable(false);
  }
});

test('login persists a hashed session and /me restores it with the cookie', async () => {
  const response = await request('/login', { method: 'POST', body: credential });
  assert.equal(response.status, 200);
  const cookie = response.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Max-Age=86400/);
  if (env.nodeEnv === 'production') assert.match(cookie, /Secure/);
  const rawToken = decodeURIComponent(cookie.match(/^[^=]+=([^;]+)/)[1]);
  assert.notEqual(prisma.sessions[0].tokenHash, rawToken);

  const restored = await request('/me', { cookie: cookie.split(';')[0] });
  assert.equal(restored.status, 200);
  const restoredUser = (await restored.json()).user;
  assert.equal(restoredUser.id, 'user-1');
  assert.equal(restoredUser.username, credential.username);
  assert.equal(restoredUser.displayName, credential.username);
  assert.equal(restoredUser.avatarUrl, null);
  assert.equal('passwordHash' in restoredUser, false);
  await request('/logout', { method: 'POST', body: {}, cookie: cookie.split(';')[0] });
});

test('logout revokes the session and expires the browser cookie', async () => {
  const login = await request('/login', { method: 'POST', body: credential });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const logout = await request('/logout', { method: 'POST', body: {}, cookie });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await request('/me', { cookie })).status, 401);
  assert.equal(prisma.sessions.length, 0);
});

test('expired sessions and unauthenticated access are rejected', async () => {
  const login = await request('/login', { method: 'POST', body: credential });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  now = new Date(now.getTime() + 25 * 60 * 60 * 1000);
  assert.equal((await request('/me', { cookie })).status, 401);
  assert.equal(prisma.sessions.length, 0);
  assert.equal((await request('/me')).status, 401);
});

test('state-changing auth requests reject foreign origins', async () => {
  const response = await request('/login', {
    method: 'POST',
    body: credential,
    origin: 'https://untrusted.example',
  });
  assert.equal(response.status, 403);
});

const configuredFrontendUrl = new URL(env.frontendUrl);
const developmentLoopbackOrigin = env.frontendOrigins.find((origin) => {
  const parsedOrigin = new URL(origin);
  return parsedOrigin.protocol === configuredFrontendUrl.protocol
    && parsedOrigin.port === configuredFrontendUrl.port
    && parsedOrigin.hostname !== configuredFrontendUrl.hostname;
});
test('development loopback alias supports preflight and state-changing authentication', {
  skip: !developmentLoopbackOrigin,
}, async () => {
  const preflight = await fetch(`${baseUrl}/register`, {
    method: 'OPTIONS',
    headers: {
      origin: developmentLoopbackOrigin,
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'content-type,x-requested-with',
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), developmentLoopbackOrigin);

  const response = await request('/register', {
    method: 'POST',
    body: { ...credential, username: 'loopback_player' },
    origin: developmentLoopbackOrigin,
  });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('access-control-allow-origin'), developmentLoopbackOrigin);
});

const additionalFrontendOrigin = env.frontendOrigins.find(
  (origin) => new URL(origin).port === '5175',
) || env.frontendOrigins.find(
  (origin) => new URL(origin).port !== new URL(env.frontendUrl).port,
);
test('explicit additional frontend origins pass CORS and authentication checks', {
  skip: !additionalFrontendOrigin,
}, async () => {
  const preflight = await fetch(`${baseUrl}/login`, {
    method: 'OPTIONS',
    headers: {
      origin: additionalFrontendOrigin,
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'content-type,x-requested-with',
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), additionalFrontendOrigin);

  const login = await request('/login', {
    method: 'POST',
    body: credential,
    origin: additionalFrontendOrigin,
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const logout = await request('/logout', {
    method: 'POST',
    body: {},
    cookie,
    origin: additionalFrontendOrigin,
  });
  assert.equal(logout.status, 200);
});

test('Argon2id hashes are verifiable and not plaintext', async () => {
  const hash = await hashPassword(credential.password);
  assert.match(hash, /^\$argon2id\$/);
  assert.notEqual(hash, credential.password);
});

test('remembered sessions expire after 30 days', async () => {
  const response = await request('/login', {
    method: 'POST',
    body: { ...credential, rememberMe: true },
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('set-cookie'), /Max-Age=2592000/);
  const cookie = response.headers.get('set-cookie').split(';')[0];
  await request('/logout', { method: 'POST', body: {}, cookie });
});

test('production cookies use the secure host-only configuration', () => {
  const cookie = serializeSessionCookie({
    nodeEnv: 'production',
    cookieSameSite: 'none',
    cookieSecure: true,
  }, 'session-token', 60000);
  assert.match(cookie, /^__Host-draughts_session=/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=None/);
  assert.match(cookie, /Path=\//);
});

test('authentication rate limiting returns a retry delay after the configured limit', () => {
  const middleware = createRateLimiter({ limit: 1, windowMs: 60000, now: () => 1000 });
  const requestInfo = { ip: '127.0.0.1' };
  const headers = {};
  const response = { set: (name, value) => { headers[name] = value; } };
  let firstError;
  middleware(requestInfo, response, (error) => { firstError = error; });
  assert.equal(firstError, undefined);
  let blockedError;
  middleware(requestInfo, response, (error) => { blockedError = error; });
  assert.equal(blockedError.statusCode, 429);
  assert.equal(headers['Retry-After'], '60');
});
