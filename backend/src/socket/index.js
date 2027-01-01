import { Server } from 'socket.io';
import { prisma as defaultPrisma } from '../database/prisma.js';
import { env as defaultConfig } from '../config/env.js';
import { getAllowedFrontendOrigins, isAllowedFrontendOrigin } from '../config/frontendOrigins.js';
import {
  ERROR_CODES,
  EVENTS,
  MAX_PAYLOAD_BYTES,
  PROTOCOL_VERSION,
  RECONNECT_GRACE_MS,
  ROOM_IDLE_TTL_MS,
  errorResponse,
  isPlainObject,
  isValidRequestId,
  okResponse,
  safePublicIdentity,
} from './events.js';
import {
  createGuestTokenService,
  createSessionRegistry,
  createSocketAuthMiddleware,
  verifySocketSessionActive,
} from './socketAuth.js';
import { createSocketRateLimiter, isPayloadWithinSize } from './rateLimiter.js';
import { RoomManager } from './managers/RoomManager.js';
import { MatchManager } from './managers/MatchManager.js';

function ack(callback, payload) {
  if (typeof callback === 'function') {
    callback(payload);
  }
}

function validateEnvelope(payload) {
  if (!isPlainObject(payload)) {
    return { ok: false, code: ERROR_CODES.INVALID_PAYLOAD, message: 'Invalid request payload.' };
  }
  if (!isPayloadWithinSize(payload, MAX_PAYLOAD_BYTES)) {
    return { ok: false, code: ERROR_CODES.PAYLOAD_TOO_LARGE, message: 'Payload exceeds maximum allowed size.' };
  }
  if (payload.v !== undefined && payload.v !== PROTOCOL_VERSION) {
    return { ok: false, code: ERROR_CODES.UNSUPPORTED_VERSION, message: 'Unsupported protocol version.' };
  }
  if (payload.requestId !== undefined && !isValidRequestId(payload.requestId)) {
    return { ok: false, code: ERROR_CODES.INVALID_PAYLOAD, message: 'Invalid request ID.' };
  }
  return { ok: true, requestId: payload.requestId || null };
}

function roomChannel(code) {
  return `room:${code}`;
}

// The HTTP server owns the listener. Socket.IO shares it with Express.
export function attachSocketServer(httpServer, options = {}) {
  const prisma = options.prisma || defaultPrisma;
  const config = options.config || defaultConfig;
  const now = options.now || (() => Date.now());
  const nowDate = () => new Date(now());

  const guestTokens = options.guestTokens || createGuestTokenService({
    secret: options.guestTokenSecret || process.env.GUEST_TOKEN_SECRET || null,
    now,
  });

  const sessionRegistry = createSessionRegistry();
  const rateLimiter = createSocketRateLimiter({ now });

  let io;
  const matchManager = new MatchManager({ prisma, now, onTimeout: (room, match) => {
    io.to(roomChannel(room.code)).emit(EVENTS.MATCH_ENDED, { v: PROTOCOL_VERSION, match, reason: 'timeout' });
    io.to(roomChannel(room.code)).emit(EVENTS.ROOM_STATE, { v: PROTOCOL_VERSION, room: roomManager.serializeRoom(room) });
  } });

  const roomManager = new RoomManager({
    reconnectGraceMs: options.reconnectGraceMs ?? RECONNECT_GRACE_MS,
    roomIdleTtlMs: options.roomIdleTtlMs ?? ROOM_IDLE_TTL_MS,
    now,
    onGraceExpired: async ({ room, color }) => {
      try {
        if (room.status === 'playing') {
          const forfeited = await matchManager.forfeitForDeparture({
            room,
            color,
            reason: 'disconnect',
          });
          if (forfeited && io) {
            io.to(roomChannel(room.code)).emit(EVENTS.MATCH_ENDED, {
              v: PROTOCOL_VERSION,
              match: forfeited.snapshot,
              reason: 'disconnect',
              departedColor: color,
            });
            io.to(roomChannel(room.code)).emit(EVENTS.ROOM_STATE, {
              v: PROTOCOL_VERSION,
              room: roomManager.serializeRoom(room),
            });
          }
        }
      } catch {
        // swallow background timer errors safely
      }
    },
    onRoomExpired: ({ room, reason }) => {
      matchManager.deleteMatchesForRoom(room.code);
      if (io) {
        io.to(roomChannel(room.code)).emit(EVENTS.ROOM_CLOSED, {
          v: PROTOCOL_VERSION,
          roomCode: room.code,
          reason,
        });
      }
    },
  });

  io = new Server(httpServer, {
    cors: {
      origin: getAllowedFrontendOrigins(config),
      credentials: true,
      methods: ['GET', 'POST'],
    },
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      if (origin && !isAllowedFrontendOrigin(config, origin)) {
        return callback('Origin not allowed', false);
      }
      return callback(null, true);
    },
    maxHttpBufferSize: MAX_PAYLOAD_BYTES,
    pingInterval: options.pingInterval ?? 15_000,
    pingTimeout: options.pingTimeout ?? 10_000,
    serveClient: false,
  });

  io.use(createSocketAuthMiddleware({ prisma, config, guestTokens, now: nowDate }));

  async function ensureActiveSession(socket, callback, requestId = null) {
    const status = await verifySocketSessionActive(socket, { prisma, now: nowDate });
    if (!status.active) {
      ack(
        callback,
        errorResponse(
          status.code,
          status.code === ERROR_CODES.AUTH_SESSION_EXPIRED
            ? 'Your session has expired.'
            : 'Authentication required.',
          {},
          requestId,
        ),
      );
      socket.emit(EVENTS.AUTH_REVOKED, {
        v: PROTOCOL_VERSION,
        code: status.code,
        message: 'Your session has ended. Please sign in again.',
      });
      socket.disconnect(true);
      return false;
    }
    roomManager.updatePlayerIdentity(socket.id, socket.data.identity);
    return true;
  }

  function checkRateLimit(socket, bucket, limit, windowMs, callback, requestId = null) {
    const result = rateLimiter.check(`${socket.id}:${bucket}`, limit, windowMs);
    if (!result.allowed) {
      ack(
        callback,
        errorResponse(
          ERROR_CODES.RATE_LIMITED,
          'Too many requests. Please slow down.',
          { retryAfterMs: result.retryAfterMs },
          requestId,
        ),
      );
      return false;
    }
    return true;
  }

  function disconnectSupersededSocket(supersededSocketId) {
    if (!supersededSocketId) return;
    const oldSocket = io.sockets.sockets.get(supersededSocketId);
    if (oldSocket) {
      for (const roomName of oldSocket.rooms) {
        if (roomName.startsWith('room:')) oldSocket.leave(roomName);
      }
      oldSocket.emit(EVENTS.PLAYER_DISCONNECTED, {
        v: PROTOCOL_VERSION,
        superseded: true,
        message: 'This session was resumed in another window.',
      });
      oldSocket.disconnect(true);
    }
  }

  function buildFullSyncPayload(room, color) {
    const match = matchManager.getMatchForRoom(room);
    return {
      room: roomManager.serializeRoom(room),
      myColor: color,
      myRole: room.slots[color]?.role || null,
      match: match ? matchManager.serializeMatch(match) : null,
      chat: matchManager.getChatHistory(room.code),
      serverTime: now(),
    };
  }

  function emitRoomState(room) {
    io.to(roomChannel(room.code)).emit(EVENTS.ROOM_STATE, {
      v: PROTOCOL_VERSION,
      room: roomManager.serializeRoom(room),
    });
  }

  io.on('connection', (socket) => {
    const identity = socket.data.identity;
    sessionRegistry.track(socket);

    // Send verified server-owned identity back to the client (includes guestToken only for guests)
    socket.emit(EVENTS.AUTH_IDENTITY, {
      v: PROTOCOL_VERSION,
      identity: {
        ...safePublicIdentity(identity),
        id: identity.id,
        ...(identity.kind === 'guest' ? { guestToken: identity.guestToken } : {}),
      },
    });

    socket.on(EVENTS.ROOM_CREATE, async (payload = {}, callback) => {
      try {
        const envCheck = validateEnvelope(payload);
        if (!envCheck.ok) return ack(callback, errorResponse(envCheck.code, envCheck.message));
        if (!checkRateLimit(socket, 'room', 12, 10_000, callback, envCheck.requestId)) return;
        if (!(await ensureActiveSession(socket, callback, envCheck.requestId))) return;

        const result = roomManager.createRoom({
          socketId: socket.id,
          identity: socket.data.identity,
          game: payload.game,
          roomCode: payload.roomCode ?? null,
          minutes: payload.minutes,
        });

        if (!result.ok) {
          return ack(callback, errorResponse(result.code, result.message, {}, envCheck.requestId));
        }

        if (result.supersededSocketId) {
          disconnectSupersededSocket(result.supersededSocketId);
        }

        socket.join(roomChannel(result.room.code));
        emitRoomState(result.room);

        if (result.reconnected) {
          socket.to(roomChannel(result.room.code)).emit(EVENTS.PLAYER_RECONNECTED, {
            v: PROTOCOL_VERSION,
            roomCode: result.room.code,
            color: result.color,
            role: result.role,
          });
        }

        return ack(
          callback,
          okResponse(
            {
              ...buildFullSyncPayload(result.room, result.color),
              reconnected: result.reconnected,
            },
            envCheck.requestId,
          ),
        );
      } catch {
        return ack(callback, errorResponse(ERROR_CODES.INTERNAL_ERROR, 'Could not create room.'));
      }
    });

    socket.on(EVENTS.ROOM_JOIN, async (payload = {}, callback) => {
      try {
        const envCheck = validateEnvelope(payload);
        if (!envCheck.ok) return ack(callback, errorResponse(envCheck.code, envCheck.message));
        if (!checkRateLimit(socket, 'room', 12, 10_000, callback, envCheck.requestId)) return;
        if (!(await ensureActiveSession(socket, callback, envCheck.requestId))) return;

        const result = roomManager.joinRoom({
          socketId: socket.id,
          identity: socket.data.identity,
          roomCode: payload.roomCode,
          game: payload.game ?? null,
        });

        if (!result.ok) {
          return ack(callback, errorResponse(result.code, result.message, {}, envCheck.requestId));
        }

        if (result.supersededSocketId) {
          disconnectSupersededSocket(result.supersededSocketId);
        }

        socket.join(roomChannel(result.room.code));
        emitRoomState(result.room);

        if (result.reconnected) {
          socket.to(roomChannel(result.room.code)).emit(EVENTS.PLAYER_RECONNECTED, {
            v: PROTOCOL_VERSION,
            roomCode: result.room.code,
            color: result.color,
            role: result.role,
          });
        }

        return ack(
          callback,
          okResponse(
            {
              ...buildFullSyncPayload(result.room, result.color),
              reconnected: result.reconnected,
            },
            envCheck.requestId,
          ),
        );
      } catch {
        return ack(callback, errorResponse(ERROR_CODES.INTERNAL_ERROR, 'Could not join room.'));
      }
    });

    socket.on(EVENTS.ROOM_SYNC, async (payload = {}, callback) => {
      try {
        const envCheck = validateEnvelope(payload);
        if (!envCheck.ok) return ack(callback, errorResponse(envCheck.code, envCheck.message));
        if (!checkRateLimit(socket, 'sync', 20, 10_000, callback, envCheck.requestId)) return;
        if (!(await ensureActiveSession(socket, callback, envCheck.requestId))) return;

        const membership = roomManager.getMembership(socket.id);
        if (!membership) {
          return ack(callback, errorResponse(ERROR_CODES.NOT_IN_ROOM, 'Not in a room.', {}, envCheck.requestId));
        }

        return ack(
          callback,
          okResponse(buildFullSyncPayload(membership.room, membership.color), envCheck.requestId),
        );
      } catch {
        return ack(callback, errorResponse(ERROR_CODES.INTERNAL_ERROR, 'Could not synchronize room.'));
      }
    });

    socket.on(EVENTS.ROOM_LEAVE, async (payload = {}, callback) => {
      try {
        const envCheck = validateEnvelope(payload);
        if (!envCheck.ok) return ack(callback, errorResponse(envCheck.code, envCheck.message));

        const membership = roomManager.getMembership(socket.id);
        if (!membership) {
          return ack(callback, okResponse({ left: false }, envCheck.requestId));
        }

        const { room, color } = membership;
        const code = room.code;

        let forfeited = null;
        if (room.status === 'playing') {
          forfeited = await matchManager.forfeitForDeparture({
            room,
            color,
            reason: 'resignation',
          });
        }

        const left = roomManager.leaveRoom(socket.id);
        socket.leave(roomChannel(code));

        if (left) {
          if (forfeited) {
            io.to(roomChannel(code)).emit(EVENTS.MATCH_ENDED, {
              v: PROTOCOL_VERSION,
              match: forfeited.snapshot,
              reason: 'resignation',
              departedColor: color,
            });
          }
          io.to(roomChannel(code)).emit(EVENTS.PLAYER_LEFT, {
            v: PROTOCOL_VERSION,
            roomCode: code,
            color,
            role: left.role,
          });
          if (left.roomClosed) {
            matchManager.deleteMatchesForRoom(code);
          } else {
            emitRoomState(left.room);
          }
        }

        return ack(callback, okResponse({ left: true, roomCode: code }, envCheck.requestId));
      } catch {
        return ack(callback, errorResponse(ERROR_CODES.INTERNAL_ERROR, 'Could not leave room.'));
      }
    });

    socket.on(EVENTS.LOBBY_READY, async (payload = {}, callback) => {
      try {
        const envCheck = validateEnvelope(payload);
        if (!envCheck.ok) return ack(callback, errorResponse(envCheck.code, envCheck.message));
        if (!checkRateLimit(socket, 'lobby', 20, 10_000, callback, envCheck.requestId)) return;
        if (!(await ensureActiveSession(socket, callback, envCheck.requestId))) return;

        const result = roomManager.setReady(socket.id, payload.ready);
        if (!result.ok) {
          return ack(callback, errorResponse(result.code, result.message, {}, envCheck.requestId));
        }

        emitRoomState(result.room);
        return ack(
          callback,
          okResponse({ room: roomManager.serializeRoom(result.room) }, envCheck.requestId),
        );
      } catch {
        return ack(callback, errorResponse(ERROR_CODES.INTERNAL_ERROR, 'Could not update readiness.'));
      }
    });

    socket.on(EVENTS.MATCH_START, async (payload = {}, callback) => {
      try {
        const envCheck = validateEnvelope(payload);
        if (!envCheck.ok) return ack(callback, errorResponse(envCheck.code, envCheck.message));
        if (!checkRateLimit(socket, 'lobby', 10, 10_000, callback, envCheck.requestId)) return;
        if (!(await ensureActiveSession(socket, callback, envCheck.requestId))) return;

        const membership = roomManager.getMembership(socket.id);
        if (!membership) {
          return ack(callback, errorResponse(ERROR_CODES.NOT_IN_ROOM, 'Not in a room.', {}, envCheck.requestId));
        }

        const result = await matchManager.startMatch({
          room: membership.room,
          requesterSlot: membership.slot,
        });

        if (!result.ok) {
          return ack(callback, errorResponse(result.code, result.message, {}, envCheck.requestId));
        }

        emitRoomState(membership.room);
        io.to(roomChannel(membership.room.code)).emit(EVENTS.MATCH_STARTED, {
          v: PROTOCOL_VERSION,
          match: result.snapshot,
          room: roomManager.serializeRoom(membership.room),
        });

        return ack(callback, okResponse({ match: result.snapshot }, envCheck.requestId));
      } catch {
        return ack(callback, errorResponse(ERROR_CODES.INTERNAL_ERROR, 'Could not start match.'));
      }
    });

    socket.on(EVENTS.MATCH_MOVE, async (payload = {}, callback) => {
      try {
        const envCheck = validateEnvelope(payload);
        if (!envCheck.ok) return ack(callback, errorResponse(envCheck.code, envCheck.message));
        if (!checkRateLimit(socket, 'move', 30, 10_000, callback, envCheck.requestId)) return;
        if (!(await ensureActiveSession(socket, callback, envCheck.requestId))) return;

        const membership = roomManager.getMembership(socket.id);
        if (!membership) {
          return ack(callback, errorResponse(ERROR_CODES.NOT_IN_ROOM, 'Not in a room.', {}, envCheck.requestId));
        }

        const result = await matchManager.submitMove({
          room: membership.room,
          requesterSlot: membership.slot,
          matchId: payload.matchId,
          stateVersion: payload.stateVersion,
          move: payload.move,
          requestId: envCheck.requestId,
        });

        if (!result.ok) {
          return ack(
            callback,
            errorResponse(
              result.code,
              result.message,
              result.snapshot ? { match: result.snapshot } : {},
              envCheck.requestId,
            ),
          );
        }

        if (!result.duplicate) {
          io.to(roomChannel(membership.room.code)).emit(EVENTS.MATCH_STATE, {
            v: PROTOCOL_VERSION,
            match: result.snapshot,
            continuedChain: result.continuedChain,
          });
          if (result.ended) {
            io.to(roomChannel(membership.room.code)).emit(EVENTS.MATCH_ENDED, {
              v: PROTOCOL_VERSION,
              match: result.snapshot,
              reason: result.snapshot.endReason,
            });
            emitRoomState(membership.room);
          }
        }

        return ack(
          callback,
          okResponse(
            {
              match: result.snapshot,
              continuedChain: result.continuedChain,
              ended: result.ended,
              duplicate: Boolean(result.duplicate),
            },
            envCheck.requestId,
          ),
        );
      } catch {
        return ack(callback, errorResponse(ERROR_CODES.INTERNAL_ERROR, 'Move could not be processed.'));
      }
    });

    socket.on(EVENTS.MATCH_RESIGN, async (payload = {}, callback) => {
      try {
        const envCheck = validateEnvelope(payload);
        if (!envCheck.ok) return ack(callback, errorResponse(envCheck.code, envCheck.message));
        if (!checkRateLimit(socket, 'action', 10, 10_000, callback, envCheck.requestId)) return;
        if (!(await ensureActiveSession(socket, callback, envCheck.requestId))) return;

        const membership = roomManager.getMembership(socket.id);
        if (!membership) {
          return ack(callback, errorResponse(ERROR_CODES.NOT_IN_ROOM, 'Not in a room.', {}, envCheck.requestId));
        }

        const result = await matchManager.resign({
          room: membership.room,
          requesterSlot: membership.slot,
          matchId: payload.matchId,
          requestId: envCheck.requestId,
        });

        if (!result.ok) {
          return ack(callback, errorResponse(result.code, result.message, {}, envCheck.requestId));
        }

        if (!result.duplicate) {
          io.to(roomChannel(membership.room.code)).emit(EVENTS.MATCH_STATE, {
            v: PROTOCOL_VERSION,
            match: result.snapshot,
          });
          io.to(roomChannel(membership.room.code)).emit(EVENTS.MATCH_ENDED, {
            v: PROTOCOL_VERSION,
            match: result.snapshot,
            reason: 'resignation',
          });
          emitRoomState(membership.room);
        }

        return ack(callback, okResponse({ match: result.snapshot }, envCheck.requestId));
      } catch {
        return ack(callback, errorResponse(ERROR_CODES.INTERNAL_ERROR, 'Resignation failed.'));
      }
    });

    socket.on(EVENTS.MATCH_DRAW_CLAIM, async (payload = {}, callback) => {
      try {
        const envCheck = validateEnvelope(payload);
        if (!envCheck.ok) return ack(callback, errorResponse(envCheck.code, envCheck.message));
        if (!checkRateLimit(socket, 'action', 10, 10_000, callback, envCheck.requestId)) return;
        if (!(await ensureActiveSession(socket, callback, envCheck.requestId))) return;

        const membership = roomManager.getMembership(socket.id);
        if (!membership) {
          return ack(callback, errorResponse(ERROR_CODES.NOT_IN_ROOM, 'Not in a room.', {}, envCheck.requestId));
        }

        const result = await matchManager.claimDraw({
          room: membership.room,
          requesterSlot: membership.slot,
          matchId: payload.matchId,
          stateVersion: payload.stateVersion,
          action: payload.action,
          intended: payload.intended,
          requestId: envCheck.requestId,
        });

        if (!result.ok) {
          return ack(callback, errorResponse(result.code, result.message, {}, envCheck.requestId));
        }

        if (!result.duplicate) {
          io.to(roomChannel(membership.room.code)).emit(EVENTS.MATCH_STATE, {
            v: PROTOCOL_VERSION,
            match: result.snapshot,
          });
          io.to(roomChannel(membership.room.code)).emit(EVENTS.MATCH_ENDED, {
            v: PROTOCOL_VERSION,
            match: result.snapshot,
            reason: result.snapshot.endReason,
          });
          emitRoomState(membership.room);
        }

        return ack(callback, okResponse({ match: result.snapshot }, envCheck.requestId));
      } catch {
        return ack(callback, errorResponse(ERROR_CODES.INTERNAL_ERROR, 'Draw claim failed.'));
      }
    });

    socket.on(EVENTS.MATCH_SOCIAL, async (payload = {}, callback) => {
      try {
        const envCheck = validateEnvelope(payload);
        if (!envCheck.ok) return ack(callback, errorResponse(envCheck.code, envCheck.message));
        if (!checkRateLimit(socket, 'action', 12, 10_000, callback, envCheck.requestId)) return;
        if (!(await ensureActiveSession(socket, callback, envCheck.requestId))) return;

        const membership = roomManager.getMembership(socket.id);
        if (!membership) {
          return ack(callback, errorResponse(ERROR_CODES.NOT_IN_ROOM, 'Not in a room.', {}, envCheck.requestId));
        }

        const result = await matchManager.handleSocial({
          room: membership.room,
          requesterSlot: membership.slot,
          matchId: payload.matchId,
          action: payload.action,
          kind: payload.kind,
          id: payload.id,
        });

        if (!result.ok) {
          return ack(callback, errorResponse(result.code, result.message, {}, envCheck.requestId));
        }

        if (result.event) {
          socket.to(roomChannel(membership.room.code)).emit(EVENTS.MATCH_SOCIAL_EVENT, {
            v: PROTOCOL_VERSION,
            ...result.event,
          });
        }
        if (result.ended && result.snapshot) {
          io.to(roomChannel(membership.room.code)).emit(EVENTS.MATCH_STATE, {
            v: PROTOCOL_VERSION,
            match: result.snapshot,
          });
          io.to(roomChannel(membership.room.code)).emit(EVENTS.MATCH_ENDED, {
            v: PROTOCOL_VERSION,
            match: result.snapshot,
            reason: result.snapshot.endReason,
          });
          emitRoomState(membership.room);
        }
        if (result.reset) {
          roomManager.resetRoomReady(membership.room);
          io.to(roomChannel(membership.room.code)).emit(EVENTS.MATCH_RESET, {
            v: PROTOCOL_VERSION,
            room: roomManager.serializeRoom(membership.room),
          });
          emitRoomState(membership.room);
        }

        return ack(callback, okResponse({ accepted: true, ...result }, envCheck.requestId));
      } catch {
        return ack(callback, errorResponse(ERROR_CODES.INTERNAL_ERROR, 'Action failed.'));
      }
    });

    socket.on(EVENTS.MATCH_REMATCH, async (payload = {}, callback) => {
      try {
        const envCheck = validateEnvelope(payload);
        if (!envCheck.ok) return ack(callback, errorResponse(envCheck.code, envCheck.message));
        if (!checkRateLimit(socket, 'action', 10, 10_000, callback, envCheck.requestId)) return;
        if (!(await ensureActiveSession(socket, callback, envCheck.requestId))) return;

        const membership = roomManager.getMembership(socket.id);
        if (!membership) {
          return ack(callback, errorResponse(ERROR_CODES.NOT_IN_ROOM, 'Not in a room.', {}, envCheck.requestId));
        }

        const result = matchManager.rematch({
          room: membership.room,
          requesterSlot: membership.slot,
          matchId: payload.matchId,
        });

        if (!result.ok) {
          return ack(callback, errorResponse(result.code, result.message, {}, envCheck.requestId));
        }

        roomManager.resetRoomReady(membership.room);
        io.to(roomChannel(membership.room.code)).emit(EVENTS.MATCH_RESET, {
          v: PROTOCOL_VERSION,
          room: roomManager.serializeRoom(membership.room),
        });
        emitRoomState(membership.room);

        return ack(
          callback,
          okResponse({ room: roomManager.serializeRoom(membership.room) }, envCheck.requestId),
        );
      } catch {
        return ack(callback, errorResponse(ERROR_CODES.INTERNAL_ERROR, 'Rematch failed.'));
      }
    });

    socket.on(EVENTS.CHAT_SEND, async (payload = {}, callback) => {
      try {
        const envCheck = validateEnvelope(payload);
        if (!envCheck.ok) return ack(callback, errorResponse(envCheck.code, envCheck.message));
        if (!checkRateLimit(socket, 'chat', 15, 10_000, callback, envCheck.requestId)) return;
        if (!(await ensureActiveSession(socket, callback, envCheck.requestId))) return;

        const membership = roomManager.getMembership(socket.id);
        if (!membership) {
          return ack(callback, errorResponse(ERROR_CODES.NOT_IN_ROOM, 'Not in a room.', {}, envCheck.requestId));
        }

        const result = matchManager.recordChat({
          room: membership.room,
          requesterSlot: membership.slot,
          id: payload.id,
          text: payload.text,
        });

        if (!result.ok) {
          return ack(callback, errorResponse(result.code, result.message, {}, envCheck.requestId));
        }

        if (!result.duplicate && result.message) {
          io.to(roomChannel(membership.room.code)).emit(EVENTS.CHAT_MESSAGE, {
            v: PROTOCOL_VERSION,
            roomCode: membership.room.code,
            message: result.message,
          });
        }

        return ack(
          callback,
          okResponse(
            { message: result.message, duplicate: Boolean(result.duplicate) },
            envCheck.requestId,
          ),
        );
      } catch {
        return ack(callback, errorResponse(ERROR_CODES.INTERNAL_ERROR, 'Chat message failed.'));
      }
    });

    socket.on(EVENTS.CHAT_TYPING, (payload = {}) => {
      if (!isPlainObject(payload)) return;
      const rl = rateLimiter.check(`${socket.id}:typing`, 20, 10_000);
      if (!rl.allowed) return;
      const membership = roomManager.getMembership(socket.id);
      if (!membership) return;

      socket.to(roomChannel(membership.room.code)).emit(EVENTS.CHAT_TYPING_EVENT, {
        v: PROTOCOL_VERSION,
        color: membership.color,
        typing: payload.typing === true,
      });
    });

    socket.on('disconnect', () => {
      sessionRegistry.untrack(socket);
      rateLimiter.clearPrefix(`${socket.id}:`);

      const disconnected = roomManager.disconnectSocket(socket.id);
      if (disconnected) {
        const { room, color, slot } = disconnected;
        io.to(roomChannel(room.code)).emit(EVENTS.PLAYER_DISCONNECTED, {
          v: PROTOCOL_VERSION,
          roomCode: room.code,
          color,
          role: slot.role,
          graceMs: roomManager.reconnectGraceMs,
        });
        emitRoomState(room);
      }
    });
  });

  const clockSweep = setInterval(() => {
    for (const room of roomManager.rooms.values()) {
      if (room.status === 'playing') matchManager.expireIfNeeded(room);
    }
  }, 100);
  clockSweep.unref();

  // Clean shutdown hook preserving Socket.IO callback/promise contract
  const originalClose = io.close.bind(io);
  io.close = (cb) => {
    clearInterval(clockSweep);
    roomManager.destroy();
    matchManager.destroy();
    return originalClose(cb);
  };

  // Expose revocation hooks and managers for HTTP routes and testing
  io.revokeSession = (sessionId) => sessionRegistry.revokeSession(sessionId);
  io.revokeOtherUserSessions = (userId, keepSessionId) =>
    sessionRegistry.revokeOtherUserSessions(userId, keepSessionId);
  io.roomManager = roomManager;
  io.matchManager = matchManager;
  io.guestTokens = guestTokens;
  io.sessionRegistry = sessionRegistry;

  return io;
}
