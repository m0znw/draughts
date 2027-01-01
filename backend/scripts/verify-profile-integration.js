import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { app } from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/database/prisma.js';
import { verifyPassword } from '../src/auth/passwords.js';

const databaseUrl = new URL(process.env.DATABASE_URL);
if (databaseUrl.pathname.replace(/^\/+/, '').split('/')[0] !== 'draughts_dev') {
  throw new Error('Profile integration verification is restricted to draughts_dev.');
}

const VALID_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

const VALID_WEBP = Buffer.concat([
  Buffer.from('RIFF', 'ascii'),
  Buffer.from([0x10, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP', 'ascii'),
  Buffer.from('VP8 ', 'ascii'),
  Buffer.from([0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
]);

const suffix = randomBytes(5).toString('hex');
const userAName = `p5a_${suffix}`;
const userARenamed = `p5ar_${suffix}`;
const userBName = `p5b_${suffix}`;
const passwordA = `Phase5A_${randomBytes(8).toString('hex')}!A1`;
const passwordANew = `Phase5N_${randomBytes(8).toString('hex')}!A2`;
const passwordB = `Phase5B_${randomBytes(8).toString('hex')}!B1`;

let server;
let serverUrl;
let userAId;
let userBId;
let cookieA1;
let cookieA2;
let failure;

function logResult(label) {
  console.log(`${label}=VERIFIED`);
}

async function req(urlPath, { method = 'GET', body, rawBody, contentType, cookie } = {}) {
  const headers = { origin: env.frontendUrl };
  if (method !== 'GET') headers['x-requested-with'] = 'DRAUGHTS';
  if (cookie) headers.cookie = cookie;
  if (rawBody !== undefined) {
    headers['content-type'] = contentType;
    const response = await fetch(`${serverUrl}${urlPath}`, { method, headers, body: rawBody });
    return { response, payload: await response.json() };
  }
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`${serverUrl}${urlPath}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { response, payload: await response.json() };
}

try {
  await prisma.$connect();
  server = createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  serverUrl = `http://127.0.0.1:${server.address().port}`;

  // Register two disposable users
  const regA = await req('/api/auth/register', { method: 'POST', body: { username: userAName, password: passwordA } });
  assert.equal(regA.response.status, 201);
  userAId = regA.payload.user.id;

  const regB = await req('/api/auth/register', { method: 'POST', body: { username: userBName, password: passwordB } });
  assert.equal(regB.response.status, 201);
  userBId = regB.payload.user.id;

  // Two sessions for user A
  const loginA1 = await req('/api/auth/login', { method: 'POST', body: { username: userAName, password: passwordA } });
  cookieA1 = loginA1.response.headers.get('set-cookie').split(';', 1)[0];
  const loginA2 = await req('/api/auth/login', { method: 'POST', body: { username: userAName, password: passwordA } });
  cookieA2 = loginA2.response.headers.get('set-cookie').split(';', 1)[0];

  // Get private profile
  const me = await req('/api/profile/me', { cookie: cookieA1 });
  assert.equal(me.response.status, 200);
  assert.equal(me.payload.user.username, userAName);
  assert.equal('passwordHash' in me.payload.user, false);
  logResult('PROFILE_READ_AND_PRIVACY');

  // Update display name and username (and test uniqueness rejection)
  const dup = await req('/api/profile/me', { method: 'PATCH', cookie: cookieA1, body: { username: userBName } });
  assert.equal(dup.response.status, 409);

  const upd = await req('/api/profile/me', {
    method: 'PATCH',
    cookie: cookieA1,
    body: { displayName: 'Alexander Test', username: userARenamed },
  });
  assert.equal(upd.response.status, 200);
  assert.equal(upd.payload.user.displayName, 'Alexander Test');
  assert.equal(upd.payload.user.username, userARenamed);
  logResult('PROFILE_UPDATE_AND_UNIQUENESS');

  // Avatar upload -> serve -> replace -> delete
  const svg = await req('/api/profile/me/avatar', {
    method: 'POST',
    cookie: cookieA1,
    rawBody: Buffer.from('<svg></svg>'),
    contentType: 'image/svg+xml',
  });
  assert.equal(svg.response.status, 400);

  const up1 = await req('/api/profile/me/avatar', {
    method: 'POST',
    cookie: cookieA1,
    rawBody: VALID_PNG,
    contentType: 'image/png',
  });
  assert.equal(up1.response.status, 200);
  const avatar1 = up1.payload.user.avatarUrl;
  const imgRes = await fetch(`${serverUrl}${avatar1}`);
  assert.equal(imgRes.status, 200);
  assert.equal(imgRes.headers.get('x-content-type-options'), 'nosniff');

  const up2 = await req('/api/profile/me/avatar', {
    method: 'POST',
    cookie: cookieA1,
    rawBody: VALID_WEBP,
    contentType: 'image/webp',
  });
  assert.equal(up2.response.status, 200);
  assert.notEqual(up2.payload.user.avatarUrl, avatar1);
  logResult('AVATAR_UPLOAD_REPLACE_AND_SECURITY');

  // Public profile without auth
  const pub = await req(`/api/profile/${userARenamed}`);
  assert.equal(pub.response.status, 200);
  assert.deepEqual(Object.keys(pub.payload.user).sort(), ['avatarUrl', 'createdAt', 'displayName', 'username']);
  assert.equal(pub.payload.user.displayName, 'Alexander Test');
  logResult('PUBLIC_PROFILE_PRIVACY');

  // Delete avatar
  const delAv = await req('/api/profile/me/avatar', { method: 'DELETE', cookie: cookieA1 });
  assert.equal(delAv.response.status, 200);
  assert.equal(delAv.payload.user.avatarUrl, null);
  logResult('AVATAR_REMOVAL');

  // Change password + revoke other session
  const badPw = await req('/api/profile/me/password', {
    method: 'POST',
    cookie: cookieA1,
    body: { currentPassword: 'wrong', newPassword: passwordANew, confirmPassword: passwordANew },
  });
  assert.equal(badPw.response.status, 401);

  const okPw = await req('/api/profile/me/password', {
    method: 'POST',
    cookie: cookieA1,
    body: { currentPassword: passwordA, newPassword: passwordANew, confirmPassword: passwordANew },
  });
  assert.equal(okPw.response.status, 200);
  const stored = await prisma.user.findUnique({ where: { id: userAId } });
  assert.equal(await verifyPassword(stored.passwordHash, passwordANew), true);
  assert.equal((await req('/api/profile/me', { cookie: cookieA1 })).response.status, 200);
  assert.equal((await req('/api/profile/me', { cookie: cookieA2 })).response.status, 401);
  logResult('PASSWORD_CHANGE_AND_SESSION_REVOCATION');
} catch (error) {
  failure = error;
  console.error('PROFILE_DATABASE_INTEGRATION=FAILED', error?.message);
} finally {
  if (userAId) {
    await prisma.session.deleteMany({ where: { userId: userAId } });
    await prisma.user.delete({ where: { id: userAId } });
  }
  if (userBId) {
    await prisma.session.deleteMany({ where: { userId: userBId } });
    await prisma.user.delete({ where: { id: userBId } });
  }
  logResult('DISPOSABLE_PROFILE_CLEANUP');
  if (server?.listening) {
    await new Promise((resolve) => server.close(resolve));
  }
  await prisma.$disconnect();
}

if (failure) process.exitCode = 1;
