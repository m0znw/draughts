import assert from 'node:assert/strict';
import test from 'node:test';
import { authApi, AuthApiError } from '../src/services/authApi.js';

test('session requests use the same-origin API proxy and include cookies', async (t) => {
  const originalFetch = globalThis.fetch;
  let requestUrl;
  let requestOptions;
  globalThis.fetch = async (url, options) => {
    requestUrl = url;
    requestOptions = options;
    return new Response(JSON.stringify({
      success: true,
      user: { id: 'user-1', username: 'board_player' },
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  await authApi.currentUser();

  assert.equal(requestUrl, '/api/auth/me');
  assert.equal(requestOptions.credentials, 'include');
});

test('network failures return an actionable API connection error', async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new TypeError('NetworkError when attempting to fetch resource.');
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  await assert.rejects(
    authApi.login({ username: 'board_player', password: 'StrongPass123!' }),
    (error) => error instanceof AuthApiError
      && error.status === 0
      && error.message.includes('backend connection and VITE_API_URL'),
  );
});
