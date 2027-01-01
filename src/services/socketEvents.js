export const PROTOCOL_VERSION = 1;

export const GAME_TYPES = Object.freeze({
  CHECKERS: 'checkers',
  CHESS: 'chess',
});

export const SOCKET_EVENTS = Object.freeze({
  AUTH_IDENTITY: 'auth:identity',
  AUTH_REVOKED: 'auth:revoked',

  // Client -> Server
  ROOM_CREATE: 'room:create',
  ROOM_JOIN: 'room:join',
  ROOM_LEAVE: 'room:leave',
  ROOM_SYNC: 'room:sync',
  LOBBY_READY: 'lobby:ready',
  MATCH_START: 'match:start',
  MATCH_MOVE: 'match:move',
  MATCH_RESIGN: 'match:resign',
  MATCH_DRAW_CLAIM: 'match:draw-claim',
  MATCH_SOCIAL: 'match:social',
  MATCH_REMATCH: 'match:rematch',
  CHAT_SEND: 'chat:send',
  CHAT_TYPING: 'chat:typing',

  // Server -> Client
  ROOM_STATE: 'room:state',
  ROOM_CLOSED: 'room:closed',
  MATCH_STARTED: 'match:started',
  MATCH_STATE: 'match:state',
  MATCH_ENDED: 'match:ended',
  MATCH_RESET: 'match:reset',
  MATCH_SOCIAL_EVENT: 'match:social',
  PLAYER_DISCONNECTED: 'player:disconnected',
  PLAYER_RECONNECTED: 'player:reconnected',
  PLAYER_LEFT: 'player:left',
  CHAT_MESSAGE: 'chat:message',
  CHAT_TYPING_EVENT: 'chat:typing',
});

export const SOCKET_ERROR_CODES = Object.freeze({
  AUTH_REQUIRED: 'AUTH_REQUIRED',
  AUTH_INVALID_SESSION: 'AUTH_INVALID_SESSION',
  AUTH_SESSION_EXPIRED: 'AUTH_SESSION_EXPIRED',
  AUTH_INVALID_GUEST_TOKEN: 'AUTH_INVALID_GUEST_TOKEN',
  AUTH_REVOKED: 'AUTH_REVOKED',

  INVALID_PAYLOAD: 'INVALID_PAYLOAD',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  RATE_LIMITED: 'RATE_LIMITED',
  UNSUPPORTED_VERSION: 'UNSUPPORTED_VERSION',

  INVALID_ROOM_CODE: 'INVALID_ROOM_CODE',
  INVALID_GAME_TYPE: 'INVALID_GAME_TYPE',
  ROOM_NOT_FOUND: 'ROOM_NOT_FOUND',
  ROOM_FULL: 'ROOM_FULL',
  ROOM_ALREADY_EXISTS: 'ROOM_ALREADY_EXISTS',
  ROOM_GAME_MISMATCH: 'ROOM_GAME_MISMATCH',
  NOT_IN_ROOM: 'NOT_IN_ROOM',
  UNAUTHORIZED: 'UNAUTHORIZED',

  MATCH_NOT_FOUND: 'MATCH_NOT_FOUND',
  MATCH_ALREADY_ACTIVE: 'MATCH_ALREADY_ACTIVE',
  MATCH_NOT_READY: 'MATCH_NOT_READY',
  INVALID_TRANSITION: 'INVALID_TRANSITION',
  NOT_YOUR_TURN: 'NOT_YOUR_TURN',
  ILLEGAL_MOVE: 'ILLEGAL_MOVE',
  STALE_STATE_VERSION: 'STALE_STATE_VERSION',
  DUPLICATE_REQUEST: 'DUPLICATE_REQUEST',
  INVALID_ACTION: 'INVALID_ACTION',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
});

export function createRequestId(prefix = 'req') {
  if (globalThis.crypto?.randomUUID) {
    return `${prefix}-${globalThis.crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getIdentityInitials(name, fallback = '?') {
  const clean = typeof name === 'string' ? name.trim() : '';
  if (!clean) return fallback;
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}
