import { createClock, readClock, settleClock } from '../../../../src/logic/matchClock.js';
import { randomUUID } from 'node:crypto';
import { getGameAdapter } from '../adapters/index.js';
import { createIdempotencyCache } from '../rateLimiter.js';
import {
  ERROR_CODES,
  MAX_CHAT_LENGTH,
  safePublicIdentity,
} from '../events.js';

const INITIAL_CLOCK_SECONDS = 15 * 60;
const MAX_CHAT_HISTORY = 50;

function gameTypeToPrisma(game) {
  return game === 'chess' ? 'CHESS' : 'CHECKERS';
}

export class MatchManager {
  constructor({ prisma = null, now = () => Date.now(), onTimeout = null } = {}) {
    this.prisma = prisma;
    this.onTimeout = onTimeout;
    this.now = now;
    this.matches = new Map(); // matchId -> MatchRecord
    this.roomChats = new Map(); // roomCode -> { messages: [], seenIds: Set }
  }

  _getChatBucket(roomCode) {
    let bucket = this.roomChats.get(roomCode);
    if (!bucket) {
      bucket = { messages: [], seenIds: new Set() };
      this.roomChats.set(roomCode, bucket);
    }
    return bucket;
  }

  clearRoomChat(roomCode) {
    this.roomChats.delete(roomCode);
  }

  _syncClock(match) {
    if (!match || match.status !== 'playing') return;
    match.clock = settleClock(match.clock, match.adapter.getTurn(match.state), this.now());
  }

  getClockSnapshot(match) {
    const ms = match ? readClock(match.clock, match.status === 'playing' ? match.adapter.getTurn(match.state) : null, this.now())
      : { white: INITIAL_CLOCK_SECONDS * 1000, black: INITIAL_CLOCK_SECONDS * 1000 };
    return { white: Math.ceil(ms.white / 1000), black: Math.ceil(ms.black / 1000),
      whiteMs: ms.white, blackMs: ms.black };
  }

  expireIfNeeded(room) {
    const record = this.getMatchForRoom(room);
    if (!record || record.status !== 'playing') return false;
    const color = record.adapter.getTurn(record.state);
    if (readClock(record.clock, color, this.now())[color] > 0) return false;
    this._syncClock(record);
    const result = record.adapter.abortForDisconnect(record.state, color);
    if (!result.ok) return false;
    record.state = result.state;
    if (record.game === 'chess') {
      record.state.engine.state.terminal = { type: 'timeout', winner: color === 'white' ? 'black' : 'white', reason: 'timeout' };
    } else {
      record.state.endReason = 'timeout';
    }
    record.clock.lastTickAt = null;
    record.status = 'ended';
    record.stateVersion += 1;
    record.winner = result.winner;
    record.endReason = 'timeout';
    record.endedAt = this.now();
    record.pendingSocial = null;
    room.status = 'ended';
    room.updatedAt = room.lastActivityAt = record.endedAt;
    const snapshot = this.serializeMatch(record);
    void this._persistFinish(record, snapshot.state);
    this.onTimeout?.(room, snapshot);
    return true;
  }

  getMatch(matchId) {
    return this.matches.get(matchId) || null;
  }

  getMatchForRoom(room) {
    if (!room?.matchId) return null;
    return this.matches.get(room.matchId) || null;
  }

  _canPersist(room) {
    const white = room.slots.white?.identity;
    const black = room.slots.black?.identity;
    return Boolean(
      this.prisma &&
      white?.kind === 'registered' &&
      black?.kind === 'registered' &&
      white.id &&
      black.id &&
      white.id !== black.id,
    );
  }

  async _persistMatchStart(match, room, serialized) {
    if (!match.persisted || !this.prisma) return;
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.match.create({
          data: {
            id: match.matchId,
            gameType: gameTypeToPrisma(match.game),
            status: 'ACTIVE',
          },
        });
        const whitePlayer = await tx.matchPlayer.create({
          data: {
            matchId: match.matchId,
            userId: room.slots.white.identity.id,
            seat: 'FIRST',
          },
        });
        const blackPlayer = await tx.matchPlayer.create({
          data: {
            matchId: match.matchId,
            userId: room.slots.black.identity.id,
            seat: 'SECOND',
          },
        });
        match.persistedPlayers = {
          white: whitePlayer.id,
          black: blackPlayer.id,
        };
        await tx.gameState.create({
          data: {
            matchId: match.matchId,
            state: serialized,
            version: match.stateVersion,
          },
        });
      });
    } catch {
      // Never leak database internals or corrupt live match gameplay.
      match.persisted = false;
      match.persistedPlayers = null;
    }
  }

  async _persistMove(match, color, ply, moveRecord, serialized, ended) {
    if (!match.persisted || !this.prisma || !match.persistedPlayers?.[color]) return;
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.move.create({
          data: {
            matchId: match.matchId,
            matchPlayerId: match.persistedPlayers[color],
            ply,
            data: moveRecord,
          },
        });
        await tx.gameState.update({
          where: { matchId: match.matchId },
          data: {
            state: serialized,
            version: match.stateVersion,
          },
        });
        if (ended) {
          await tx.match.update({
            where: { id: match.matchId },
            data: { status: 'FINISHED' },
          });
        }
      });
    } catch {
      // Keep live authoritative match running safely even if durable write fails.
    }
  }

  async _persistFinish(match, serialized) {
    if (!match.persisted || !this.prisma) return;
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.gameState.update({
          where: { matchId: match.matchId },
          data: {
            state: serialized,
            version: match.stateVersion,
          },
        });
        await tx.match.update({
          where: { id: match.matchId },
          data: { status: 'FINISHED' },
        });
      });
    } catch {
      // ignore non-fatal persistence errors
    }
  }

  async startMatch({ room, requesterSlot }) {
    if (!room || !requesterSlot) {
      return { ok: false, code: ERROR_CODES.NOT_IN_ROOM, message: 'Not in a room.' };
    }
    if (requesterSlot.role !== 'host') {
      return {
        ok: false,
        code: ERROR_CODES.UNAUTHORIZED,
        message: 'Only the host can start the match.',
      };
    }
    if (room.status === 'playing') {
      return {
        ok: false,
        code: ERROR_CODES.MATCH_ALREADY_ACTIVE,
        message: 'A match is already active in this room.',
      };
    }
    if (room.status !== 'waiting') {
      return {
        ok: false,
        code: ERROR_CODES.INVALID_TRANSITION,
        message: 'Reset the room before starting a new match.',
      };
    }

    const white = room.slots.white;
    const black = room.slots.black;
    if (!white || !black || !white.connected || !black.connected || !white.ready || !black.ready) {
      return {
        ok: false,
        code: ERROR_CODES.MATCH_NOT_READY,
        message: 'Both players must be connected and ready before starting.',
      };
    }

    const adapter = getGameAdapter(room.game);
    if (!adapter) {
      return { ok: false, code: ERROR_CODES.INVALID_GAME_TYPE, message: 'Unsupported game type.' };
    }

    const initialState = adapter.createState();
    const startResult = adapter.start(initialState);
    if (!startResult.ok) {
      return { ok: false, code: ERROR_CODES.INVALID_TRANSITION, message: startResult.error };
    }

    const matchId = randomUUID();
    const t = this.now();
    const match = {
      matchId,
      roomCode: room.code,
      game: room.game,
      adapter,
      players: {
        white: white.identityKey,
        black: black.identityKey,
      },
      status: 'playing',
      state: startResult.state,
      stateVersion: 1,
      ply: 0,
      lastMove: null,
      winner: null,
      endReason: null,
      minutes: room.minutes ?? 15,
      clock: { ...createClock(room.minutes), lastTickAt: t },
      pendingSocial: null,
      seenSocialIds: new Set(),
      processedRequests: createIdempotencyCache(200),
      persisted: this._canPersist(room),
      persistedPlayers: null,
      createdAt: t,
      startedAt: t,
      endedAt: null,
    };

    room.status = 'playing';
    room.matchId = matchId;
    room.lastActivityAt = t;
    room.updatedAt = t;
    this.matches.set(matchId, match);

    await this._persistMatchStart(match, room, startResult.serialized);

    return {
      ok: true,
      match,
      snapshot: this.serializeMatch(match, startResult.serialized),
    };
  }

  async submitMove({ room, requesterSlot, matchId, stateVersion, move, requestId }) {
    const match = this._authorizeMatchAction(room, requesterSlot, matchId);
    if (!match.ok) return match;
    const record = match.match;
    const color = requesterSlot.color;
    if (this.expireIfNeeded(room)) return { ok: false, code: ERROR_CODES.INVALID_TRANSITION, message: 'Time expired.', snapshot: this.serializeMatch(record) };

    // Idempotency: return cached result if the exact requestId was already processed
    if (requestId && record.processedRequests.has(requestId)) {
      return {
        ...record.processedRequests.get(requestId),
        duplicate: true,
      };
    }

    if (record.status !== 'playing') {
      return {
        ok: false,
        code: ERROR_CODES.INVALID_TRANSITION,
        message: 'Match is not active.',
        snapshot: this.serializeMatch(record),
      };
    }

    if (
      stateVersion !== undefined &&
      stateVersion !== null &&
      Number.isInteger(stateVersion) &&
      stateVersion !== record.stateVersion
    ) {
      return {
        ok: false,
        code: ERROR_CODES.STALE_STATE_VERSION,
        message: 'Game state is out of date. Syncing latest position.',
        snapshot: this.serializeMatch(record),
      };
    }

    this._syncClock(record);
    const result = record.adapter.applyMove(record.state, color, move);
    if (!result.ok) {
      return {
        ok: false,
        code: result.code || ERROR_CODES.ILLEGAL_MOVE,
        message: result.error || 'Illegal move.',
        snapshot: this.serializeMatch(record),
      };
    }

    record.state = result.state;
    if (result.ended) record.clock.lastTickAt = null;
    record.stateVersion += 1;
    record.ply += 1;
    record.lastMove = result.lastMove;
    // Any legal move clears stale draw offers (wait — in chess/checkers we keep simple offer clear on turn change if desired)
    if (!result.continuedChain && record.pendingSocial?.kind === 'draw') {
      record.pendingSocial = null;
    }

    if (result.ended) {
      record.status = 'ended';
      record.winner = result.winner;
      record.endReason = result.endReason;
      record.endedAt = this.now();
      room.status = 'ended';
    }
    room.lastActivityAt = this.now();
    room.updatedAt = room.lastActivityAt;

    await this._persistMove(
      record,
      color,
      record.ply,
      result.moveRecord,
      result.serialized,
      result.ended,
    );

    const response = {
      ok: true,
      match: record,
      continuedChain: Boolean(result.continuedChain),
      ended: Boolean(result.ended),
      snapshot: this.serializeMatch(record, result.serialized),
    };

    if (requestId) {
      record.processedRequests.set(requestId, {
        ok: true,
        continuedChain: response.continuedChain,
        ended: response.ended,
        snapshot: response.snapshot,
      });
    }

    return response;
  }

  async resign({ room, requesterSlot, matchId, requestId }) {
    const auth = this._authorizeMatchAction(room, requesterSlot, matchId);
    if (!auth.ok) return auth;
    const record = auth.match;
    const color = requesterSlot.color;
    if (this.expireIfNeeded(room)) return { ok: false, code: ERROR_CODES.INVALID_TRANSITION, message: 'Time expired.', snapshot: this.serializeMatch(record) };

    if (requestId && record.processedRequests.has(requestId)) {
      return { ...record.processedRequests.get(requestId), duplicate: true };
    }

    this._syncClock(record);
    const result = record.adapter.resign(record.state, color);
    if (!result.ok) {
      return {
        ok: false,
        code: ERROR_CODES.INVALID_TRANSITION,
        message: result.error,
        snapshot: this.serializeMatch(record),
      };
    }

    record.state = result.state;
    record.stateVersion += 1;
    record.status = 'ended';
    record.clock.lastTickAt = null;
    record.winner = result.winner;
    record.endReason = result.endReason;
    record.endedAt = this.now();
    record.pendingSocial = null;
    room.status = 'ended';
    room.lastActivityAt = record.endedAt;
    room.updatedAt = record.endedAt;

    await this._persistFinish(record, result.serialized);

    const response = {
      ok: true,
      match: record,
      ended: true,
      snapshot: this.serializeMatch(record, result.serialized),
    };
    if (requestId) {
      record.processedRequests.set(requestId, { ok: true, ended: true, snapshot: response.snapshot });
    }
    return response;
  }

  async claimDraw({ room, requesterSlot, matchId, stateVersion, action, intended, requestId }) {
    const auth = this._authorizeMatchAction(room, requesterSlot, matchId);
    if (!auth.ok) return auth;
    const record = auth.match;
    const color = requesterSlot.color;
    if (this.expireIfNeeded(room)) return { ok: false, code: ERROR_CODES.INVALID_TRANSITION, message: 'Time expired.', snapshot: this.serializeMatch(record) };

    if (requestId && record.processedRequests.has(requestId)) {
      return { ...record.processedRequests.get(requestId), duplicate: true };
    }

    if (
      stateVersion !== undefined &&
      stateVersion !== null &&
      Number.isInteger(stateVersion) &&
      stateVersion !== record.stateVersion
    ) {
      return {
        ok: false,
        code: ERROR_CODES.STALE_STATE_VERSION,
        message: 'Game state is out of date.',
        snapshot: this.serializeMatch(record),
      };
    }

    this._syncClock(record);
    const result = record.adapter.claimDraw(record.state, color, action, intended);
    if (!result.ok) {
      return {
        ok: false,
        code: ERROR_CODES.INVALID_ACTION,
        message: result.error,
        snapshot: this.serializeMatch(record),
      };
    }

    record.state = result.state;
    record.stateVersion += 1;
    record.status = 'ended';
    record.clock.lastTickAt = null;
    record.winner = result.winner;
    record.endReason = result.endReason;
    record.endedAt = this.now();
    record.pendingSocial = null;
    room.status = 'ended';
    room.lastActivityAt = record.endedAt;
    room.updatedAt = record.endedAt;

    await this._persistFinish(record, result.serialized);

    const response = {
      ok: true,
      match: record,
      ended: true,
      snapshot: this.serializeMatch(record, result.serialized),
    };
    if (requestId) {
      record.processedRequests.set(requestId, { ok: true, ended: true, snapshot: response.snapshot });
    }
    return response;
  }

  async handleSocial({ room, requesterSlot, matchId, action, kind, id }) {
    const auth = this._authorizeMatchAction(room, requesterSlot, matchId);
    if (!auth.ok) return auth;
    const record = auth.match;

    if (!['draw', 'rematch'].includes(kind) || !['request', 'accept', 'decline'].includes(action)) {
      return { ok: false, code: ERROR_CODES.INVALID_ACTION, message: 'Invalid offer action.' };
    }
    if (typeof id !== 'string' || id.length === 0 || id.length > 128) {
      return { ok: false, code: ERROR_CODES.INVALID_PAYLOAD, message: 'Invalid offer id.' };
    }

    if (kind === 'draw' && record.status !== 'playing') {
      return { ok: false, code: ERROR_CODES.INVALID_TRANSITION, message: 'Match is not active.' };
    }
    if (kind === 'rematch' && record.status !== 'ended') {
      return { ok: false, code: ERROR_CODES.INVALID_TRANSITION, message: 'Match has not ended yet.' };
    }

    if (action === 'request') {
      if (record.seenSocialIds.has(id)) {
        return { ok: true, duplicate: true };
      }
      if (record.pendingSocial) {
        return { ok: false, code: ERROR_CODES.INVALID_TRANSITION, message: 'Another offer is already pending.' };
      }
      record.seenSocialIds.add(id);
      record.pendingSocial = {
        id,
        kind,
        fromKey: requesterSlot.identityKey,
        fromColor: requesterSlot.color,
        createdAt: this.now(),
      };
      return {
        ok: true,
        event: {
          matchId: record.matchId,
          action: 'request',
          kind,
          id,
          fromColor: requesterSlot.color,
        },
      };
    }

    // accept / decline must match the pending offer and come from the OPPONENT
    const pending = record.pendingSocial;
    if (!pending || pending.id !== id || pending.kind !== kind) {
      return { ok: false, code: ERROR_CODES.INVALID_ACTION, message: 'Offer is no longer active.' };
    }
    if (pending.fromKey === requesterSlot.identityKey) {
      return { ok: false, code: ERROR_CODES.UNAUTHORIZED, message: 'Cannot respond to your own offer.' };
    }

    record.pendingSocial = null;
    const event = {
      matchId: record.matchId,
      action,
      kind,
      id,
      fromColor: requesterSlot.color,
    };

    if (action === 'accept' && kind === 'draw') {
      this._syncClock(record);
      if (this.expireIfNeeded(room)) return { ok: false, code: ERROR_CODES.INVALID_TRANSITION, message: 'Time expired.', snapshot: this.serializeMatch(record) };
      const drawResult = record.adapter.agreeDraw(record.state);
      if (drawResult.ok) {
        record.state = drawResult.state;
        record.stateVersion += 1;
        record.status = 'ended';
        record.clock.lastTickAt = null;
        record.winner = drawResult.winner;
        record.endReason = drawResult.endReason;
        record.endedAt = this.now();
        room.status = 'ended';
        room.lastActivityAt = record.endedAt;
        room.updatedAt = record.endedAt;
        await this._persistFinish(record, drawResult.serialized);
        return {
          ok: true,
          event,
          ended: true,
          snapshot: this.serializeMatch(record, drawResult.serialized),
        };
      }
    }

    if (action === 'accept' && kind === 'rematch') {
      room.status = 'waiting';
      room.matchId = null;
      this.matches.delete(record.matchId);
      return {
        ok: true,
        event,
        reset: true,
      };
    }

    return { ok: true, event };
  }

  rematch({ room, requesterSlot, matchId }) {
    const auth = this._authorizeMatchAction(room, requesterSlot, matchId);
    if (!auth.ok) return auth;
    const record = auth.match;
    if (requesterSlot.role !== 'host') {
      return { ok: false, code: ERROR_CODES.UNAUTHORIZED, message: 'Only the host can reset the room.' };
    }
    if (record.status !== 'ended') {
      return { ok: false, code: ERROR_CODES.INVALID_TRANSITION, message: 'Match has not ended yet.' };
    }
    room.status = 'waiting';
    room.matchId = null;
    this.matches.delete(record.matchId);
    return { ok: true, reset: true };
  }

  async forfeitForDeparture({ room, color, reason = 'disconnect' }) {
    const record = this.getMatchForRoom(room);
    if (!record || record.status !== 'playing') return null;

    this._syncClock(record);
    const result = record.adapter.abortForDisconnect(record.state, color);
    if (!result.ok) return null;

    record.state = result.state;
    record.stateVersion += 1;
    record.status = 'ended';
    record.clock.lastTickAt = null;
    record.winner = result.winner;
    record.endReason = reason;
    record.endedAt = this.now();
    record.pendingSocial = null;
    room.status = 'ended';
    room.lastActivityAt = record.endedAt;
    room.updatedAt = record.endedAt;

    await this._persistFinish(record, result.serialized);

    return {
      match: record,
      snapshot: this.serializeMatch(record, result.serialized),
    };
  }

  recordChat({ room, requesterSlot, id, text }) {
    if (!room || !requesterSlot) {
      return { ok: false, code: ERROR_CODES.NOT_IN_ROOM, message: 'Not in a room.' };
    }
    if (typeof id !== 'string' || id.length === 0 || id.length > 128) {
      return { ok: false, code: ERROR_CODES.INVALID_PAYLOAD, message: 'Invalid message id.' };
    }
    if (typeof text !== 'string') {
      return { ok: false, code: ERROR_CODES.INVALID_PAYLOAD, message: 'Message must be text.' };
    }
    const trimmed = text.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_CHAT_LENGTH) {
      return { ok: false, code: ERROR_CODES.INVALID_PAYLOAD, message: 'Message length is invalid.' };
    }

    const bucket = this._getChatBucket(room.code);
    if (bucket.seenIds.has(id)) {
      const existing = bucket.messages.find((m) => m.id === id);
      return { ok: true, duplicate: true, message: existing || null };
    }

    const safeIdentity = safePublicIdentity(requesterSlot.identity);
    const message = {
      id,
      senderColor: requesterSlot.color,
      senderRole: requesterSlot.role,
      senderName: safeIdentity.kind === 'registered'
        ? safeIdentity.displayName
        : requesterSlot.role === 'host' ? 'Host' : 'Guest',
      text: trimmed,
      timestamp: this.now(),
    };

    bucket.seenIds.add(id);
    bucket.messages.push(message);
    if (bucket.messages.length > MAX_CHAT_HISTORY) {
      const removed = bucket.messages.shift();
      if (removed) bucket.seenIds.delete(removed.id);
    }
    room.lastActivityAt = message.timestamp;
    return { ok: true, message };
  }

  getChatHistory(roomCode) {
    return [...this._getChatBucket(roomCode).messages];
  }

  _authorizeMatchAction(room, requesterSlot, matchId) {
    if (!room || !requesterSlot) {
      return { ok: false, code: ERROR_CODES.NOT_IN_ROOM, message: 'Not in a room.' };
    }
    if (!room.matchId) {
      return { ok: false, code: ERROR_CODES.MATCH_NOT_FOUND, message: 'No active match in this room.' };
    }
    if (matchId && matchId !== room.matchId) {
      return { ok: false, code: ERROR_CODES.UNAUTHORIZED, message: 'Match ID does not match this room.' };
    }
    const match = this.matches.get(room.matchId);
    if (!match) {
      return { ok: false, code: ERROR_CODES.MATCH_NOT_FOUND, message: 'Match not found.' };
    }
    if (match.players[requesterSlot.color] !== requesterSlot.identityKey) {
      return { ok: false, code: ERROR_CODES.UNAUTHORIZED, message: 'You are not a participant in this match.' };
    }
    return { ok: true, match };
  }

  serializeMatch(match, serializedGameState = null) {
    if (!match) return null;
    const gameState = serializedGameState || match.adapter.serialize(match.state);
    return {
      matchId: match.matchId,
      roomCode: match.roomCode,
      game: match.game,
      status: match.status,
      stateVersion: match.stateVersion,
      turn: match.adapter.getTurn(match.state),
      lastMove: match.lastMove,
      winner: match.winner,
      endReason: match.endReason,
      minutes: match.minutes,
      clock: this.getClockSnapshot(match),
      state: gameState,
      persisted: match.persisted,
    };
  }

  deleteMatchesForRoom(roomCode) {
    for (const [matchId, match] of this.matches) {
      if (match.roomCode === roomCode) {
        this.matches.delete(matchId);
      }
    }
    this.clearRoomChat(roomCode);
  }

  destroy() {
    this.matches.clear();
    this.roomChats.clear();
  }
}
