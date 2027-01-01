import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { app } from '../src/app.js';
import express from 'express';
import { errorHandler } from '../src/middleware/errorHandler.js';

let server;
let baseUrl;

before(async () => {
  server = createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});

test('health returns the service status as JSON', async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/json/);
  assert.deepEqual(await response.json(), {
    success: true, status: 'healthy', service: 'DRAUGHTS Backend',
  });
});

test('unknown routes return a JSON 404', async () => {
  const response = await fetch(`${baseUrl}/api/unknown`);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { success: false, message: 'Route not found.' });
});

test('invalid JSON is handled centrally', async () => {
  const response = await fetch(`${baseUrl}/api/health`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{',
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { success: false, message: 'Invalid JSON body.' });
});

test('unexpected errors use the central handler', async () => {
  const fixture = express();
  fixture.get('/', () => { throw new Error('Example failure'); });
  fixture.use(errorHandler);
  const fixtureServer = createServer(fixture);
  await new Promise((resolve, reject) => {
    fixtureServer.once('error', reject);
    fixtureServer.listen(0, '127.0.0.1', resolve);
  });
  try {
    const response = await fetch(`http://127.0.0.1:${fixtureServer.address().port}/`);
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { success: false, message: 'Internal server error.' });
  } finally {
    await new Promise((resolve, reject) => fixtureServer.close(error => error ? reject(error) : resolve()));
  }
});
