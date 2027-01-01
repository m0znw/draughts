export const PROTOCOL_VERSION = 1;

export const GAME_TYPES = Object.freeze({
  CHECKERS: 'checkers',
  CHESS: 'chess',
});

export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_REGEX = /^[A-Z0-9]{4,12}$/;

export const MAX_CHAT_LENGTH = 2000;
export const MAX_PAYLOAD_BYTES = 64 * 1024; // 64 KB
export const MAX_REQUEST_ID_LENGTH = 128;

export const RECONNECT_GRACE_MS = 60 * 1000;
export const ROOM_IDLE_TTL_MS = 30 * 60 * 1000;
export const GUEST_TOKEN_LIFETIME_MS = 24 * 60 * 60 * 1000;

export const EVENTS = Object.freeze({
  // Auth / identity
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

export const ERROR_CODES = Object.freeze({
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

export function normalizeRoomCode(rawCode) {
  if (typeof rawCode !== 'string') return '';
  return rawCode.trim().toUpperCase().replace(/\s+/g, '');
}

export function isValidRoomCode(rawCode) {
  return ROOM_CODE_REGEX.test(normalizeRoomCode(rawCode));
}

export function isValidGameType(game) {
  return game === GAME_TYPES.CHECKERS || game === GAME_TYPES.CHESS;
}

export function isValidRequestId(requestId) {
  return (
    typeof requestId === 'string' &&
    requestId.length > 0 &&
    requestId.length <= MAX_REQUEST_ID_LENGTH &&
    /^[A-Za-z0-9._:-]+$/.test(requestId)
  );
}

export function okResponse(data = {}, requestId = null) {
  return {
    ok: true,
    v: PROTOCOL_VERSION,
    ...(requestId ? { requestId } : {}),
    ...data,
  };
}

export function errorResponse(code, message, extra = {}, requestId = null) {
  return {
    ok: false,
    v: PROTOCOL_VERSION,
    ...(requestId ? { requestId } : {}),
    error: {
      code,
      message,
      ...extra,
    },
  };
}

export function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export function identityKey(identity) {
  if (!identity || !identity.id) return null;
  return `${identity.kind}:${identity.id}`;
}

export function safePublicIdentity(identity) {
  if (!identity) return null;
  if (identity.kind === 'registered') {
    return {
      kind: 'registered',
      username: identity.username,
      displayName: identity.displayName || identity.username,
      avatarUrl: identity.avatarUrl || null,
    };
  }
  return {
    kind: 'guest',
    username: null,
    displayName: 'Guest',
    avatarUrl: null,
  };
}
