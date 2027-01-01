const frontendEnv = import.meta.env || {};
const API_BASE_URL = (frontendEnv.VITE_API_URL || '/api').replace(/\/+$/, '');
const API_ORIGIN = typeof window === 'undefined'
  ? ''
  : new URL(API_BASE_URL, window.location.origin).origin;

export const AVATAR_MAX_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB
export const ALLOWED_AVATAR_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp']);

export function resolveAvatarUrl(avatarUrl) {
  if (!avatarUrl || typeof avatarUrl !== 'string') return null;
  if (/^https?:\/\//i.test(avatarUrl)) return avatarUrl;
  if (avatarUrl.startsWith('/')) {
    return API_ORIGIN ? `${API_ORIGIN}${avatarUrl}` : avatarUrl;
  }
  return null;
}

export class AuthApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'AuthApiError';
    this.status = status;
  }
}

async function fetchApi(url, options) {
  try {
    return await fetch(url, options);
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new AuthApiError(
      'The API could not be reached. Check the backend connection and VITE_API_URL.',
      0,
    );
  }
}

async function parseApiResponse(response, fallbackMessage) {
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new AuthApiError(fallbackMessage, response.status);
  }
  if (!response.ok || payload?.success !== true) {
    throw new AuthApiError(payload?.message || fallbackMessage, response.status);
  }
  return payload;
}

async function request(basePath, path, { method = 'GET', body, signal } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') headers['X-Requested-With'] = 'DRAUGHTS';

  const response = await fetchApi(`${API_BASE_URL}${basePath}${path}`, {
    method,
    headers,
    credentials: 'include',
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  return parseApiResponse(
    response,
    basePath === '/auth'
      ? 'The authentication service returned an invalid response.'
      : 'The profile service returned an invalid response.',
  );
}

export const authApi = Object.freeze({
  currentUser: (options) => request('/auth', '/me', options),
  register: (credentials) => request('/auth', '/register', { method: 'POST', body: credentials }),
  login: (credentials) => request('/auth', '/login', { method: 'POST', body: credentials }),
  logout: () => request('/auth', '/logout', { method: 'POST', body: {} }),
});

export const profileApi = Object.freeze({
  getProfile: (options) => request('/profile', '/me', options),
  updateProfile: (data) => request('/profile', '/me', { method: 'PATCH', body: data }),
  async uploadAvatar(file, { signal } = {}) {
    if (!file || typeof file.type !== 'string') {
      throw new AuthApiError('Please select a valid image file.', 400);
    }
    const response = await fetchApi(`${API_BASE_URL}/profile/me/avatar`, {
      method: 'POST',
      headers: {
        'Content-Type': file.type,
        'X-Requested-With': 'DRAUGHTS',
      },
      credentials: 'include',
      body: file,
      signal,
    });
    return parseApiResponse(response, 'Failed to upload avatar.');
  },
  removeAvatar: () => request('/profile', '/me/avatar', { method: 'DELETE' }),
  changePassword: (data) => request('/profile', '/me/password', { method: 'POST', body: data }),
  getPublicProfile: (username, options) =>
    request('/profile', `/${encodeURIComponent(username)}`, options),
});
