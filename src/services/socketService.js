import { io as createSocketClient } from 'socket.io-client';
import { PROTOCOL_VERSION, SOCKET_ERROR_CODES, SOCKET_EVENTS, createRequestId } from './socketEvents.js';

const GUEST_TOKEN_STORAGE_KEY = 'draughts_guest_token';
const REQUEST_TIMEOUT_MS = 10_000;

function resolveSocketUrl() {
  const env = import.meta.env || {};
  const explicit = env.VITE_SOCKET_URL;
  if (explicit) return explicit;
  const apiUrl = env.VITE_API_URL;
  if (typeof window === 'undefined') {
    return apiUrl ? new URL(apiUrl, 'http://localhost:5000').origin : 'http://localhost:5000';
  }
  return apiUrl ? new URL(apiUrl, window.location.origin).origin : window.location.origin;
}

export function readStoredGuestToken() {
  try {
    return window.sessionStorage.getItem(GUEST_TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function writeStoredGuestToken(token) {
  try {
    if (token) window.sessionStorage.setItem(GUEST_TOKEN_STORAGE_KEY, token);
    else window.sessionStorage.removeItem(GUEST_TOKEN_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function clearStoredGuestToken() {
  writeStoredGuestToken('');
}

/**
 * Centralized Socket.IO client wrapper.
 * Manages a single real-time connection, deduplicates listeners, tracks honest
 * connection state, persists server-issued guest tokens for reconnect recovery,
 * and cleans up deterministically under React StrictMode remounts.
 */
export class DraughtsSocketService {
  constructor({ ioFactory = createSocketClient, url = null } = {}) {
    this.ioFactory = ioFactory;
    this.url = url;
    this.socket = null;
    this.mode = null; // 'registered' | 'guest'
    this.status = 'idle'; // 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'error'
    this.serverIdentity = null;
    this.lastError = null;
    this.eventListeners = new Map(); // event -> Set<handler>
    this.statusListeners = new Set();
    this.boundHandlers = new Map();
    this.guestTokenRetried = false;
  }

  _setStatus(nextStatus, error = null) {
    this.status = nextStatus;
    this.lastError = error;
    for (const listener of [...this.statusListeners]) {
      try {
        listener({ status: nextStatus, error, identity: this.serverIdentity });
      } catch {
        // ignore listener errors
      }
    }
  }

  _dispatch(event, payload) {
    const handlers = this.eventListeners.get(event);
    if (!handlers || handlers.size === 0) return;
    for (const handler of [...handlers]) {
      try {
        handler(payload);
      } catch {
        // ignore handler errors
      }
    }
  }

  _buildAuthPayload(mode) {
    if (mode === 'guest') {
      const guestToken = readStoredGuestToken();
      return guestToken ? { mode: 'guest', guestToken } : { mode: 'guest' };
    }
    return {};
  }

  _unbindSocketListeners(socket) {
    for (const [event, handler] of this.boundHandlers) {
      socket.off(event, handler);
    }
    this.boundHandlers.clear();
  }

  _bindSocketListeners(socket) {
    const bind = (event, handler) => {
      this.boundHandlers.set(event, handler);
      socket.on(event, handler);
    };

    bind('connect', () => {
      if (this.socket !== socket) return;
      this.guestTokenRetried = false;
      this._setStatus('connected', null);
      this._dispatch('connect', { socketId: socket.id });
    });

    bind('disconnect', (reason) => {
      if (this.socket !== socket) return;
      this._dispatch('disconnect', { reason });
      if (reason === 'io client disconnect') {
        this._setStatus('disconnected', null);
      } else {
        this._setStatus('reconnecting', null);
      }
    });

    bind('connect_error', (err) => {
      if (this.socket !== socket) return;
      const code = err?.data?.code || 'CONNECTION_ERROR';
      const message = err?.data?.message || err?.message || 'Unable to connect to the game server.';

      // If a stored guest token expired or was invalidated (e.g. server restart),
      // clear it once and obtain a fresh server-issued guest identity cleanly.
      if (
        this.mode === 'guest' &&
        !this.guestTokenRetried &&
        (code === SOCKET_ERROR_CODES.AUTH_INVALID_GUEST_TOKEN ||
          code === SOCKET_ERROR_CODES.AUTH_SESSION_EXPIRED) &&
        readStoredGuestToken()
      ) {
        this.guestTokenRetried = true;
        clearStoredGuestToken();
        socket.auth = { mode: 'guest' };
        socket.connect();
        return;
      }

      this._setStatus('error', { code, message });
      this._dispatch('connect_error', { code, message });
    });

    bind(SOCKET_EVENTS.AUTH_IDENTITY, (payload) => {
      if (this.socket !== socket || !payload?.identity) return;
      this.serverIdentity = payload.identity;
      if (payload.identity.kind === 'guest' && payload.identity.guestToken) {
        writeStoredGuestToken(payload.identity.guestToken);
      }
      this._dispatch(SOCKET_EVENTS.AUTH_IDENTITY, payload);
    });

    bind(SOCKET_EVENTS.AUTH_REVOKED, (payload) => {
      if (this.socket !== socket) return;
      this.serverIdentity = null;
      this._setStatus('error', {
        code: payload?.code || SOCKET_ERROR_CODES.AUTH_REVOKED,
        message: payload?.message || 'Your session has ended.',
      });
      this._dispatch(SOCKET_EVENTS.AUTH_REVOKED, payload);
    });

    // Forward all protocol server -> client events
    const serverEvents = [
      SOCKET_EVENTS.ROOM_STATE,
      SOCKET_EVENTS.ROOM_CLOSED,
      SOCKET_EVENTS.MATCH_STARTED,
      SOCKET_EVENTS.MATCH_STATE,
      SOCKET_EVENTS.MATCH_ENDED,
      SOCKET_EVENTS.MATCH_RESET,
      SOCKET_EVENTS.MATCH_SOCIAL_EVENT,
      SOCKET_EVENTS.PLAYER_DISCONNECTED,
      SOCKET_EVENTS.PLAYER_RECONNECTED,
      SOCKET_EVENTS.PLAYER_LEFT,
      SOCKET_EVENTS.CHAT_MESSAGE,
      SOCKET_EVENTS.CHAT_TYPING_EVENT,
    ];

    for (const eventName of serverEvents) {
      bind(eventName, (payload) => {
        if (this.socket !== socket) return;
        this._dispatch(eventName, payload);
      });
    }

    if (socket.io && typeof socket.io.on === 'function') {
      const onReconnectAttempt = () => {
        if (this.socket !== socket) return;
        this._setStatus('reconnecting', null);
      };
      const onReconnectFailed = () => {
        if (this.socket !== socket) return;
        this._setStatus('error', {
          code: 'RECONNECT_FAILED',
          message: 'Could not reconnect to the game server.',
        });
      };
      socket.io.on('reconnect_attempt', onReconnectAttempt);
      socket.io.on('reconnect_failed', onReconnectFailed);
      this.boundHandlers.set('__io_reconnect_attempt', () =>
        socket.io.off('reconnect_attempt', onReconnectAttempt),
      );
      this.boundHandlers.set('__io_reconnect_failed', () =>
        socket.io.off('reconnect_failed', onReconnectFailed),
      );
    }
  }

  connect({ mode = 'guest' } = {}) {
    const normalizedMode = mode === 'registered' ? 'registered' : 'guest';

    // Reuse existing live socket if same auth mode
    if (this.socket && this.mode === normalizedMode) {
      if (this.socket.connected) {
        return this.socket;
      }
      this.socket.auth = this._buildAuthPayload(normalizedMode);
      this._setStatus('connecting', null);
      this.socket.connect();
      return this.socket;
    }

    // Mode changed (e.g. guest -> registered): tear down previous socket first
    if (this.socket) {
      this.disconnect();
    }

    this.mode = normalizedMode;
    this.guestTokenRetried = false;
    this._setStatus('connecting', null);

    const targetUrl = this.url || resolveSocketUrl();
    const socket = this.ioFactory(targetUrl, {
      withCredentials: true,
      transports: ['websocket', 'polling'],
      autoConnect: false,
      reconnection: true,
      reconnectionAttempts: 8,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 8000,
      timeout: REQUEST_TIMEOUT_MS,
      auth: this._buildAuthPayload(normalizedMode),
    });

    this.socket = socket;
    this._bindSocketListeners(socket);
    socket.connect();
    return socket;
  }

  disconnect() {
    if (!this.socket) {
      this.mode = null;
      this.serverIdentity = null;
      this._setStatus('idle', null);
      return;
    }
    const oldSocket = this.socket;
    this.socket = null;
    this.mode = null;
    this.serverIdentity = null;

    // Detach socket.io manager listeners safely
    for (const key of ['__io_reconnect_attempt', '__io_reconnect_failed']) {
      const cleanup = this.boundHandlers.get(key);
      if (typeof cleanup === 'function') {
        cleanup();
        this.boundHandlers.delete(key);
      }
    }
    this._unbindSocketListeners(oldSocket);

    try {
      oldSocket.disconnect();
    } catch {
      // ignore disconnect errors
    }
    this._setStatus('idle', null);
  }

  isConnected() {
    return Boolean(this.socket && this.socket.connected);
  }

  getSocketId() {
    return this.socket?.connected ? this.socket.id : null;
  }

  getStatus() {
    return {
      status: this.status,
      connected: this.isConnected(),
      error: this.lastError,
      identity: this.serverIdentity,
    };
  }

  on(event, handler) {
    if (typeof handler !== 'function') return () => {};
    let set = this.eventListeners.get(event);
    if (!set) {
      set = new Set();
      this.eventListeners.set(event, set);
    }
    set.add(handler);
    return () => {
      const current = this.eventListeners.get(event);
      if (current) {
        current.delete(handler);
        if (current.size === 0) this.eventListeners.delete(event);
      }
    };
  }

  onStatusChange(listener) {
    if (typeof listener !== 'function') return () => {};
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  request(event, payload = {}, { timeoutMs = REQUEST_TIMEOUT_MS, requestId = null } = {}) {
    return new Promise((resolve) => {
      if (!this.socket || !this.socket.connected) {
        resolve({
          ok: false,
          v: PROTOCOL_VERSION,
          error: {
            code: 'NOT_CONNECTED',
            message: 'Not connected to the game server.',
          },
        });
        return;
      }

      const envelope = {
        v: PROTOCOL_VERSION,
        requestId: requestId || createRequestId(event.split(':')[0] || 'req'),
        ...payload,
      };

      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve({
          ok: false,
          v: PROTOCOL_VERSION,
          requestId: envelope.requestId,
          error: {
            code: 'REQUEST_TIMEOUT',
            message: 'The server did not respond in time.',
          },
        });
      }, timeoutMs);

      this.socket.emit(event, envelope, (response) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(
          response && typeof response === 'object'
            ? response
            : { ok: false, error: { code: 'INVALID_RESPONSE', message: 'Invalid server response.' } },
        );
      });
    });
  }

  sendTyping(typing) {
    if (!this.socket || !this.socket.connected) return false;
    this.socket.emit(SOCKET_EVENTS.CHAT_TYPING, {
      v: PROTOCOL_VERSION,
      typing: Boolean(typing),
    });
    return true;
  }
}

export const socketService = new DraughtsSocketService();
