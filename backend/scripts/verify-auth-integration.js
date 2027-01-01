import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { app } from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/database/prisma.js';
import { verifyPassword } from '../src/auth/passwords.js';

const databaseUrl = new URL(process.env.DATABASE_URL);
if (databaseUrl.pathname.replace(/^\/+/, '').split('/')[0] !== 'draughts_dev') {
  throw new Error('Integration verification is restricted to the draughts_dev database.');
}

const username = `phase4_${randomBytes(6).toString('hex')}`;
const password = `Phase4_${randomBytes(16).toString('hex')}!A1`;
let createdUserId;
let server;
let serverUrl;
let failure;

function logResult(label) {
  console.log(`${label}=VERIFIED`);
}

async function authRequest(path, { method = 'GET', body, cookie } = {}) {
  const headers = { origin: env.frontendUrl };
  if (method !== 'GET') headers['x-requested-with'] = 'DRAUGHTS';
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  const response = await fetch(`${serverUrl}/api/auth${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { response, payload: await response.json() };
}

try {
  await prisma.$connect();
  const columns = await prisma.$queryRaw`
    SELECT table_name, column_name, is_nullable, data_type
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND ((table_name = 'User' AND column_name = 'passwordHash')
        OR (table_name = 'Session' AND column_name = 'tokenHash'))
  `;
  const passwordColumn = columns.find((column) => column.table_name === 'User');
  const tokenColumn = columns.find((column) => column.table_name === 'Session');
  assert.equal(passwordColumn?.data_type, 'text');
  assert.equal(passwordColumn?.is_nullable, 'YES');
  assert.equal(tokenColumn?.data_type, 'text');
  assert.equal(tokenColumn?.is_nullable, 'YES');
  logResult('AUTH_SCHEMA_COLUMNS');

  server = createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  serverUrl = `http://127.0.0.1:${server.address().port}`;

  const registration = await authRequest('/register', {
    method: 'POST',
    body: { username, password },
  });
  if (registration.response.status === 201) {
    createdUserId = registration.payload?.user?.id;
  }
  assert.equal(registration.response.status, 201);
  assert.ok(createdUserId);
  assert.equal(registration.payload.user.id, createdUserId);
  assert.equal(registration.payload.user.username, username);
  assert.equal(registration.payload.user.displayName, username);
  assert.equal('passwordHash' in registration.payload.user, false);
  logResult('REGISTRATION');

  const duplicate = await authRequest('/register', {
    method: 'POST',
    body: { username, password },
  });
  assert.equal(duplicate.response.status, 409);
  assert.deepEqual(duplicate.payload, {
    success: false,
    message: 'That username is unavailable.',
  });
  logResult('DUPLICATE_USERNAME_REJECTION');

  const storedUser = await prisma.user.findUnique({ where: { id: createdUserId } });
  assert.match(storedUser.passwordHash, /^\$argon2id\$/);
  assert.equal(await verifyPassword(storedUser.passwordHash, password), true);
  assert.notEqual(storedUser.passwordHash, password);
  logResult('ARGON2ID_PASSWORD_HASH');

  const incorrect = await authRequest('/login', {
    method: 'POST',
    body: { username, password: `${password}wrong` },
  });
  const missing = await authRequest('/login', {
    method: 'POST',
    body: { username: `missing_${randomBytes(5).toString('hex')}`, password },
  });
  assert.equal(incorrect.response.status, 401);
  assert.equal(missing.response.status, 401);
  assert.deepEqual(incorrect.payload, missing.payload);
  logResult('INVALID_CREDENTIALS');

  const login = await authRequest('/login', {
    method: 'POST',
    body: { username, password },
  });
  assert.equal(login.response.status, 200);
  const setCookie = login.response.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/);
  const cookie = setCookie.split(';', 1)[0];
  const rawToken = decodeURIComponent(cookie.slice(cookie.indexOf('=') + 1));
  const tokenHash = createHash('sha256').update(rawToken).digest('hex');
  const session = await prisma.session.findUnique({ where: { tokenHash } });
  assert.ok(session);
  assert.equal(session.userId, createdUserId);
  assert.notEqual(session.tokenHash, rawToken);
  logResult('DATABASE_SESSION_AND_HASHED_TOKEN');

  const currentUser = await authRequest('/me', { cookie });
  assert.equal(currentUser.response.status, 200);
  assert.equal(currentUser.payload.user.id, createdUserId);
  assert.equal(currentUser.payload.user.username, username);
  assert.equal(currentUser.payload.user.displayName, username);
  assert.equal('passwordHash' in currentUser.payload.user, false);
  const restoredUser = await authRequest('/me', { cookie });
  assert.equal(restoredUser.response.status, 200);
  assert.equal(restoredUser.payload.user.id, createdUserId);
  logResult('SESSION_RESTORATION_ACROSS_REQUESTS');

  const logout = await authRequest('/logout', { method: 'POST', body: {}, cookie });
  assert.equal(logout.response.status, 200);
  assert.equal(await prisma.session.findUnique({ where: { tokenHash } }), null);
  const revokedAccess = await authRequest('/me', { cookie });
  assert.equal(revokedAccess.response.status, 401);
  logResult('LOGOUT_AND_SESSION_REVOCATION');
  logResult('UNAUTHORIZED_ACCESS_REJECTION');
} catch (error) {
  failure = error;
  const code = error?.code ? ` (${error.code})` : '';
  console.error(`AUTH_DATABASE_INTEGRATION=FAILED${code}`);
} finally {
  if (createdUserId) {
    try {
      await prisma.session.deleteMany({ where: { userId: createdUserId } });
      await prisma.user.delete({ where: { id: createdUserId } });
      logResult('DISPOSABLE_ACCOUNT_CLEANUP');
    } catch (error) {
      failure = failure || error;
      console.error(`DISPOSABLE_ACCOUNT_CLEANUP=FAILED${error?.code ? ` (${error.code})` : ''}`);
    }
  }
  if (server?.listening) {
    await new Promise((resolve) => server.close(resolve));
  }
  await prisma.$disconnect();
}

if (failure) process.exitCode = 1;
