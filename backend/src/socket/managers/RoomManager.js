import { normalizeMinutes } from '../../../../src/logic/matchClock.js';
import { randomBytes } from 'node:crypto';
import {
  ERROR_CODES,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  ROOM_IDLE_TTL_MS,
  RECONNECT_GRACE_MS,
  identityKey,
  isValidGameType,
  isValidRoomCode,
  normalizeRoomCode,
  safePublicIdentity,
} from '../events.js';

function generateCode(length = ROOM_CODE_LENGTH) {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return out;
}

export class RoomManager {
  constructor({
    reconnectGraceMs = RECONNECT_GRACE_MS,
    roomIdleTtlMs = ROOM_IDLE_TTL_MS,
    now = () => Date.now(),
    onGraceExpired = null,
    onRoomExpired = null,
  } = {}) {
    this.rooms = new Map(); // roomCode -> Room
    this.socketToRoom = new Map(); // socketId -> { roomCode, color, identityKey }
    this.reconnectGraceMs = reconnectGraceMs;
    this.roomIdleTtlMs = roomIdleTtlMs;
    this.now = now;
    this.onGraceExpired = onGraceExpired;
    this.onRoomExpired = onRoomExpired;

    // Periodic idle cleanup (unref so it never blocks process shutdown)
    this.cleanupInterval = setInterval(() => this.pruneExpiredRooms(), Math.min(60_000, Math.max(1000, roomIdleTtlMs / 2)));
    if (typeof this.cleanupInterval.unref === 'function') {
      this.cleanupInterval.unref();
    }
  }

  _clearSlotTimer(slot) {
    if (slot?.graceTimer) {
      clearTimeout(slot.graceTimer);
      slot.graceTimer = null;
    }
  }

  _clearRoomTimers(room) {
    this._clearSlotTimer(room.slots.white);
    this._clearSlotTimer(room.slots.black);
  }

  _allocateUniqueCode() {
    for (let i = 0; i < 16; i += 1) {
      const code = generateCode();
      if (!this.rooms.has(code)) return code;
    }
    return generateCode(8);
  }

  _createSlot({ identity, role, color, socketId }) {
    const t = this.now();
    return {
      identityKey: identityKey(identity),
      identity: { ...identity },
      role,
      color,
      socketId,
      connected: true,
      ready: false,
      joinedAt: t,
      disconnectedAt: null,
      graceTimer: null,
    };
  }

  _detachSocketMapping(socketId) {
    if (socketId) this.socketToRoom.delete(socketId);
  }

  _scheduleGraceTimer(room, color) {
    const slot = room.slots[color];
    if (!slot) return;
    this._clearSlotTimer(slot);

    const expectedKey = slot.identityKey;
    slot.graceTimer = setTimeout(() => {
      slot.graceTimer = null;
      const currentRoom = this.rooms.get(room.code);
      if (!currentRoom) return;
      const currentSlot = currentRoom.slots[color];
      if (!currentSlot || currentSlot.connected || currentSlot.identityKey !== expectedKey) return;

      if (typeof this.onGraceExpired === 'function') {
        this.onGraceExpired({
          room: currentRoom,
          color,
          slot: currentSlot,
        });
      }

      // If no match is active and no connected players remain, remove the room.
      const anyConnected = Boolean(currentRoom.slots.white?.connected || currentRoom.slots.black?.connected);
      if (!anyConnected && currentRoom.status !== 'playing') {
        this.deleteRoom(currentRoom.code, 'expired');
      }
    }, this.reconnectGraceMs);

    if (typeof slot.graceTimer.unref === 'function') {
      slot.graceTimer.unref();
    }
  }

  findSlotByIdentity(room, reqKey) {
    if (room.slots.white?.identityKey === reqKey) return 'white';
    if (room.slots.black?.identityKey === reqKey) return 'black';
    return null;
  }

  getRoom(roomCode) {
    return this.rooms.get(normalizeRoomCode(roomCode)) || null;
  }

  getMembership(socketId) {
    const ref = this.socketToRoom.get(socketId);
    if (!ref) return null;
    const room = this.rooms.get(ref.roomCode);
    if (!room) {
      this.socketToRoom.delete(socketId);
      return null;
    }
    const slot = room.slots[ref.color];
    if (!slot || slot.socketId !== socketId) {
      this.socketToRoom.delete(socketId);
      return null;
    }
    return { room, color: ref.color, slot };
  }

  createRoom({ socketId, identity, game, roomCode = null, minutes }) {
    if (!isValidGameType(game)) {
      return { ok: false, code: ERROR_CODES.INVALID_GAME_TYPE, message: 'Invalid game type.' };
    }
    const reqKey = identityKey(identity);
    if (!reqKey) {
      return { ok: false, code: ERROR_CODES.AUTH_REQUIRED, message: 'Authentication required.' };
    }

    let code;
    if (roomCode !== null && roomCode !== undefined && roomCode !== '') {
      code = normalizeRoomCode(roomCode);
      if (!isValidRoomCode(code)) {
        return {
          ok: false,
          code: ERROR_CODES.INVALID_ROOM_CODE,
          message: 'Room code must be 4–12 letters or numbers.',
        };
      }
    } else {
      code = this._allocateUniqueCode();
    }

    const existing = this.rooms.get(code);
    if (existing) {
      if (existing.game !== game) {
        return {
          ok: false,
          code: ERROR_CODES.ROOM_GAME_MISMATCH,
          message: 'A room with this code already exists for a different game.',
        };
      }
      const existingColor = this.findSlotByIdentity(existing, reqKey);
      if (existingColor) {
        // Same player reconnecting to their own room (e.g., page refresh).
        return this.joinRoom({ socketId, identity, roomCode: code, game });
      }
      return {
        ok: false,
        code: ERROR_CODES.ROOM_ALREADY_EXISTS,
        message: 'A room with this code is already active.',
      };
    }

    // Leave any previous room this socket belonged to
    const prev = this.getMembership(socketId);
    if (prev && prev.room.code !== code) {
      this.leaveRoom(socketId);
    }

    const t = this.now();
    const room = {
      code,
      game,
      minutes: normalizeMinutes(minutes),
      hostKey: reqKey,
      status: 'waiting',
      matchId: null,
      readySeq: 0,
      slots: {
        white: this._createSlot({ identity, role: 'host', color: 'white', socketId }),
        black: null,
      },
      createdAt: t,
      updatedAt: t,
      lastActivityAt: t,
    };

    this.rooms.set(code, room);
    this.socketToRoom.set(socketId, { roomCode: code, color: 'white', identityKey: reqKey });

    return {
      ok: true,
      room,
      color: 'white',
      role: 'host',
      reconnected: false,
      supersededSocketId: null,
    };
  }

  joinRoom({ socketId, identity, roomCode, game = null }) {
    const code = normalizeRoomCode(roomCode);
    if (!isValidRoomCode(code)) {
      return {
        ok: false,
        code: ERROR_CODES.INVALID_ROOM_CODE,
        message: 'Room code must be 4–12 letters or numbers.',
      };
    }

    const reqKey = identityKey(identity);
    if (!reqKey) {
      return { ok: false, code: ERROR_CODES.AUTH_REQUIRED, message: 'Authentication required.' };
    }

    const room = this.rooms.get(code);
    if (!room) {
      return {
        ok: false,
        code: ERROR_CODES.ROOM_NOT_FOUND,
        message: 'Room not found or has expired.',
      };
    }

    if (game !== null && game !== undefined && room.game !== game) {
      return {
        ok: false,
        code: ERROR_CODES.ROOM_GAME_MISMATCH,
        message: 'This room code belongs to a different game.',
      };
    }

    // Check if this socket is already in a DIFFERENT room
    const prev = this.getMembership(socketId);
    if (prev && prev.room.code !== code) {
      this.leaveRoom(socketId);
    }

    // Reconnection / reclaim existing slot for the exact same identity
    const existingColor = this.findSlotByIdentity(room, reqKey);
    if (existingColor) {
      const slot = room.slots[existingColor];
      const supersededSocketId = slot.socketId && slot.socketId !== socketId ? slot.socketId : null;
      if (supersededSocketId) {
        this._detachSocketMapping(supersededSocketId);
      }
      this._clearSlotTimer(slot);
      slot.socketId = socketId;
      slot.connected = true;
      slot.disconnectedAt = null;
      slot.identity = { ...identity }; // refresh displayName/avatar if changed
      room.updatedAt = this.now();
      room.lastActivityAt = room.updatedAt;
      this.socketToRoom.set(socketId, { roomCode: code, color: existingColor, identityKey: reqKey });

      return {
        ok: true,
        room,
        color: existingColor,
        role: slot.role,
        reconnected: true,
        supersededSocketId,
      };
    }

    // Pick open slot (black first for guests joining a host, white if host slot was vacated in lobby)
    let targetColor = null;
    let role = 'guest';
    if (!room.slots.black && room.slots.white) {
      targetColor = 'black';
      role = 'guest';
    } else if (!room.slots.white && room.status === 'waiting') {
      targetColor = 'white';
      role = 'host';
      room.hostKey = reqKey;
    }

    if (!targetColor) {
      return {
        ok: false,
        code: ERROR_CODES.ROOM_FULL,
        message: 'Room is already full.',
      };
    }

    // Do not allow strangers to join mid-match or after someone else held that seat during an active match
    if (room.status === 'playing') {
      return {
        ok: false,
        code: ERROR_CODES.UNAUTHORIZED,
        message: 'Cannot join an active match.',
      };
    }

    room.slots[targetColor] = this._createSlot({ identity, role, color: targetColor, socketId });
    room.updatedAt = this.now();
    room.lastActivityAt = room.updatedAt;
    this.socketToRoom.set(socketId, { roomCode: code, color: targetColor, identityKey: reqKey });

    return {
      ok: true,
      room,
      color: targetColor,
      role,
      reconnected: false,
      supersededSocketId: null,
    };
  }

  disconnectSocket(socketId) {
    const membership = this.getMembership(socketId);
    if (!membership) return null;

    const { room, color, slot } = membership;
    this._detachSocketMapping(socketId);
    slot.socketId = null;
    slot.connected = false;
    slot.disconnectedAt = this.now();
    // In waiting lobby, clear readiness on disconnect so stale ready doesn't auto-start
    if (room.status === 'waiting') {
      slot.ready = false;
      room.readySeq += 1;
    }
    room.updatedAt = slot.disconnectedAt;
    room.lastActivityAt = slot.disconnectedAt;

    this._scheduleGraceTimer(room, color);

    return { room, color, slot };
  }

  leaveRoom(socketId) {
    const membership = this.getMembership(socketId);
    if (!membership) return null;

    const { room, color, slot } = membership;
    this._detachSocketMapping(socketId);
    this._clearSlotTimer(slot);
    const departingIdentity = slot.identity;
    const departingRole = slot.role;

    room.slots[color] = null;
    room.updatedAt = this.now();
    room.lastActivityAt = room.updatedAt;

    // Reset remaining player's readiness if waiting
    const otherColor = color === 'white' ? 'black' : 'white';
    const otherSlot = room.slots[otherColor];
    if (room.status === 'waiting' && otherSlot) {
      otherSlot.ready = false;
      room.readySeq += 1;
    }

    const roomClosed = !room.slots.white && !room.slots.black;
    if (roomClosed) {
      this._clearRoomTimers(room);
      this.rooms.delete(room.code);
    }

    return {
      room,
      color,
      role: departingRole,
      identity: departingIdentity,
      roomClosed,
    };
  }

  setReady(socketId, ready) {
    const membership = this.getMembership(socketId);
    if (!membership) {
      return { ok: false, code: ERROR_CODES.NOT_IN_ROOM, message: 'Not in a room.' };
    }
    const { room, slot } = membership;
    if (room.status !== 'waiting') {
      return {
        ok: false,
        code: ERROR_CODES.INVALID_TRANSITION,
        message: 'Cannot change readiness while a match is active.',
      };
    }
    if (typeof ready !== 'boolean') {
      return { ok: false, code: ERROR_CODES.INVALID_PAYLOAD, message: 'Ready state must be boolean.' };
    }

    slot.ready = ready;
    room.readySeq += 1;
    room.updatedAt = this.now();
    room.lastActivityAt = room.updatedAt;

    return { ok: true, room, slot };
  }

  resetRoomReady(room) {
    if (!room) return;
    if (room.slots.white) room.slots.white.ready = false;
    if (room.slots.black) room.slots.black.ready = false;
    room.readySeq += 1;
    room.updatedAt = this.now();
    room.lastActivityAt = room.updatedAt;
  }

  updatePlayerIdentity(socketId, identity) {
    const membership = this.getMembership(socketId);
    if (!membership) return null;
    membership.slot.identity = { ...identity };
    membership.room.updatedAt = this.now();
    return membership.room;
  }

  deleteRoom(roomCode, reason = 'closed') {
    const code = normalizeRoomCode(roomCode);
    const room = this.rooms.get(code);
    if (!room) return null;
    this._clearRoomTimers(room);
    if (room.slots.white?.socketId) this._detachSocketMapping(room.slots.white.socketId);
    if (room.slots.black?.socketId) this._detachSocketMapping(room.slots.black.socketId);
    this.rooms.delete(code);
    if (typeof this.onRoomExpired === 'function') {
      this.onRoomExpired({ room, reason });
    }
    return room;
  }

  pruneExpiredRooms() {
    const t = this.now();
    for (const [code, room] of this.rooms) {
      const anyConnected = Boolean(room.slots.white?.connected || room.slots.black?.connected);
      const idleDuration = t - room.lastActivityAt;
      if (!anyConnected && idleDuration >= this.reconnectGraceMs) {
        this.deleteRoom(code, 'expired');
      } else if (room.status !== 'playing' && idleDuration >= this.roomIdleTtlMs) {
        this.deleteRoom(code, 'idle');
      }
    }
  }

  serializeRoom(room) {
    const serializeSlot = (slot) => {
      if (!slot) return null;
      return {
        color: slot.color,
        role: slot.role,
        connected: slot.connected,
        ready: slot.ready,
        disconnectedAt: slot.disconnectedAt,
        identity: safePublicIdentity(slot.identity),
      };
    };

    return {
      code: room.code,
      game: room.game,
      minutes: room.minutes,
      status: room.status,
      matchId: room.matchId,
      readySeq: room.readySeq,
      players: {
        white: serializeSlot(room.slots.white),
        black: serializeSlot(room.slots.black),
      },
      createdAt: room.createdAt,
      updatedAt: room.updatedAt,
    };
  }

  getSocketIdsInRoom(room) {
    const ids = [];
    if (room?.slots?.white?.socketId) ids.push(room.slots.white.socketId);
    if (room?.slots?.black?.socketId) ids.push(room.slots.black.socketId);
    return ids;
  }

  getStats() {
    return {
      rooms: this.rooms.size,
      mappedSockets: this.socketToRoom.size,
    };
  }

  destroy() {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
    for (const room of this.rooms.values()) {
      this._clearRoomTimers(room);
    }
    this.rooms.clear();
    this.socketToRoom.clear();
  }
}
