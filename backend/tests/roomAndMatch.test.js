import assert from 'node:assert/strict';
import test from 'node:test';
import { RoomManager } from '../src/socket/managers/RoomManager.js';
import { MatchManager } from '../src/socket/managers/MatchManager.js';
import { ERROR_CODES } from '../src/socket/events.js';

const alice = { kind: 'registered', id: '11111111-1111-1111-1111-111111111111', username: 'alice', displayName: 'Alice' };
const bob = { kind: 'registered', id: '22222222-2222-2222-2222-222222222222', username: 'bob', displayName: 'Bob' };
const guest1 = { kind: 'guest', id: 'guest_00000000-0000-0000-0000-000000000001', username: null, displayName: 'Guest' };
const charlie = { kind: 'registered', id: '33333333-3333-3333-3333-333333333333', username: 'charlie', displayName: 'Charlie' };

test('RoomManager handles creation, joining, validation, capacity, duplicate, mismatch, and cleanup', () => {
  const rm = new RoomManager({ reconnectGraceMs: 50, roomIdleTtlMs: 200 });
  try {
    // Invalid game / code
    assert.equal(rm.createRoom({ socketId: 's1', identity: alice, game: 'go' }).code, ERROR_CODES.INVALID_GAME_TYPE);
    assert.equal(rm.createRoom({ socketId: 's1', identity: alice, game: 'chess', roomCode: '!!' }).code, ERROR_CODES.INVALID_ROOM_CODE);

    // Create room
    const c1 = rm.createRoom({ socketId: 's1', identity: alice, game: 'chess', roomCode: 'ABC123' });
    assert.equal(c1.ok, true);
    assert.equal(c1.color, 'white');
    assert.equal(c1.role, 'host');

    // Duplicate create by another player fails
    const cDup = rm.createRoom({ socketId: 's2', identity: bob, game: 'chess', roomCode: 'ABC123' });
    assert.equal(cDup.ok, false);
    assert.equal(cDup.code, ERROR_CODES.ROOM_ALREADY_EXISTS);

    // Invalid / nonexistent / game mismatch join
    assert.equal(rm.joinRoom({ socketId: 's2', identity: bob, roomCode: '!' }).code, ERROR_CODES.INVALID_ROOM_CODE);
    assert.equal(rm.joinRoom({ socketId: 's2', identity: bob, roomCode: 'ZZZZZZ' }).code, ERROR_CODES.ROOM_NOT_FOUND);
    assert.equal(rm.joinRoom({ socketId: 's2', identity: bob, roomCode: 'ABC123', game: 'checkers' }).code, ERROR_CODES.ROOM_GAME_MISMATCH);

    // Valid join by guest
    const j1 = rm.joinRoom({ socketId: 's2', identity: guest1, roomCode: 'abc123', game: 'chess' });
    assert.equal(j1.ok, true);
    assert.equal(j1.color, 'black');
    assert.equal(j1.role, 'guest');

    // Full room rejects third player
    const jFull = rm.joinRoom({ socketId: 's3', identity: charlie, roomCode: 'ABC123', game: 'chess' });
    assert.equal(jFull.ok, false);
    assert.equal(jFull.code, ERROR_CODES.ROOM_FULL);

    // Same player joining again reconnects (does NOT occupy second slot)
    const jRe = rm.joinRoom({ socketId: 's2-new', identity: guest1, roomCode: 'ABC123', game: 'chess' });
    assert.equal(jRe.ok, true);
    assert.equal(jRe.reconnected, true);
    assert.equal(jRe.supersededSocketId, 's2');
    assert.equal(jRe.color, 'black');

    // Host disconnects and reconnects cleanly
    const disc = rm.disconnectSocket('s1');
    assert.equal(disc.color, 'white');
    assert.equal(c1.room.slots.white.connected, false);
    const hostRe = rm.createRoom({ socketId: 's1-new', identity: alice, game: 'chess', roomCode: 'ABC123' });
    assert.equal(hostRe.ok, true);
    assert.equal(hostRe.reconnected, true);
    assert.equal(c1.room.slots.white.connected, true);

    // Both leave -> room deleted
    rm.leaveRoom('s1-new');
    const last = rm.leaveRoom('s2-new');
    assert.equal(last.roomClosed, true);
    assert.equal(rm.getRoom('ABC123'), null);
  } finally {
    rm.destroy();
  }
});

test('MatchManager enforces lifecycle, idempotency, state version, authorization, and rules for both games', async () => {
  const rm = new RoomManager({ reconnectGraceMs: 5000 });
  const mm = new MatchManager({ prisma: null });
  try {
    // --- CHESS ---
    const { room: chessRoom } = rm.createRoom({ socketId: 'c1', identity: alice, game: 'chess', roomCode: 'CHS001' });
    rm.joinRoom({ socketId: 'c2', identity: guest1, roomCode: 'CHS001', game: 'chess' });

    // Start fails if not ready
    const sFail = await mm.startMatch({ room: chessRoom, requesterSlot: chessRoom.slots.white });
    assert.equal(sFail.ok, false);
    assert.equal(sFail.code, ERROR_CODES.MATCH_NOT_READY);

    // Guest cannot start even when both ready
    rm.setReady('c1', true);
    rm.setReady('c2', true);
    const sGuest = await mm.startMatch({ room: chessRoom, requesterSlot: chessRoom.slots.black });
    assert.equal(sGuest.ok, false);
    assert.equal(sGuest.code, ERROR_CODES.UNAUTHORIZED);

    // Host starts chess match (guest present -> kept in memory only)
    const started = await mm.startMatch({ room: chessRoom, requesterSlot: chessRoom.slots.white });
    assert.equal(started.ok, true);
    assert.equal(started.snapshot.persisted, false);
    assert.equal(started.snapshot.stateVersion, 1);
    const matchId = started.snapshot.matchId;

    // Duplicate start rejected
    const dupStart = await mm.startMatch({ room: chessRoom, requesterSlot: chessRoom.slots.white });
    assert.equal(dupStart.ok, false);
    assert.equal(dupStart.code, ERROR_CODES.MATCH_ALREADY_ACTIVE);

    // Out-of-turn move rejected
    const wrongTurn = await mm.submitMove({
      room: chessRoom, requesterSlot: chessRoom.slots.black,
      matchId, stateVersion: 1, move: { from: 'e7', to: 'e5' }, requestId: 'm-bad',
    });
    assert.equal(wrongTurn.ok, false);
    assert.equal(wrongTurn.code, ERROR_CODES.NOT_YOUR_TURN);

    // Illegal move rejected
    const illegal = await mm.submitMove({
      room: chessRoom, requesterSlot: chessRoom.slots.white,
      matchId, stateVersion: 1, move: { from: 'e2', to: 'e5' }, requestId: 'm-ill',
    });
    assert.equal(illegal.ok, false);
    assert.equal(illegal.code, ERROR_CODES.ILLEGAL_MOVE);

    // Valid move + idempotent duplicate request
    const m1 = await mm.submitMove({
      room: chessRoom, requesterSlot: chessRoom.slots.white,
      matchId, stateVersion: 1, move: { from: 'f2', to: 'f3' }, requestId: 'm-1',
    });
    assert.equal(m1.ok, true);
    assert.equal(m1.snapshot.stateVersion, 2);
    const m1Dup = await mm.submitMove({
      room: chessRoom, requesterSlot: chessRoom.slots.white,
      matchId, stateVersion: 1, move: { from: 'f2', to: 'f3' }, requestId: 'm-1',
    });
    assert.equal(m1Dup.ok, true);
    assert.equal(m1Dup.duplicate, true);
    assert.equal(m1Dup.snapshot.stateVersion, 2);

    // Stale state version rejected
    const stale = await mm.submitMove({
      room: chessRoom, requesterSlot: chessRoom.slots.black,
      matchId, stateVersion: 1, move: { from: 'e7', to: 'e5' }, requestId: 'm-stale',
    });
    assert.equal(stale.ok, false);
    assert.equal(stale.code, ERROR_CODES.STALE_STATE_VERSION);

    // Fool's mate checkmate (1. f3 e5 2. g4 Qh4#)
    await mm.submitMove({ room: chessRoom, requesterSlot: chessRoom.slots.black, matchId, stateVersion: 2, move: { from: 'e7', to: 'e5' }, requestId: 'm-2' });
    await mm.submitMove({ room: chessRoom, requesterSlot: chessRoom.slots.white, matchId, stateVersion: 3, move: { from: 'g2', to: 'g4' }, requestId: 'm-3' });
    const mate = await mm.submitMove({ room: chessRoom, requesterSlot: chessRoom.slots.black, matchId, stateVersion: 4, move: { from: 'd8', to: 'h4' }, requestId: 'm-4' });
    assert.equal(mate.ok, true);
    assert.equal(mate.ended, true);
    assert.equal(mate.snapshot.winner, 'black');
    assert.equal(mate.snapshot.endReason, 'checkmate');

    // --- CHECKERS ---
    const { room: chkRoom } = rm.createRoom({ socketId: 'd1', identity: alice, game: 'checkers', roomCode: 'CHK001' });
    rm.joinRoom({ socketId: 'd2', identity: bob, roomCode: 'CHK001', game: 'checkers' });
    rm.setReady('d1', true);
    rm.setReady('d2', true);
    const chkStart = await mm.startMatch({ room: chkRoom, requesterSlot: chkRoom.slots.white });
    assert.equal(chkStart.ok, true);
    const cid = chkStart.snapshot.matchId;

    // White opens (5,0) -> (4,1)
    const cm1 = await mm.submitMove({
      room: chkRoom, requesterSlot: chkRoom.slots.white,
      matchId: cid, stateVersion: 1, move: { from: { row: 5, col: 0 }, to: { row: 4, col: 1 } }, requestId: 'c-1',
    });
    assert.equal(cm1.ok, true);
    assert.equal(cm1.snapshot.turn, 'black');

    // Black opens (2,3) -> (3,2)
    const cm2 = await mm.submitMove({
      room: chkRoom, requesterSlot: chkRoom.slots.black,
      matchId: cid, stateVersion: 2, move: { from: { row: 2, col: 3 }, to: { row: 3, col: 2 } }, requestId: 'c-2',
    });
    assert.equal(cm2.ok, true);

    // Mandatory capture enforced: white quiet move rejected when capture (4,1)->(2,3) is available!
    const quietBlocked = await mm.submitMove({
      room: chkRoom, requesterSlot: chkRoom.slots.white,
      matchId: cid, stateVersion: 3, move: { from: { row: 5, col: 2 }, to: { row: 4, col: 3 } }, requestId: 'c-quiet',
    });
    assert.equal(quietBlocked.ok, false);
    assert.equal(quietBlocked.code, ERROR_CODES.ILLEGAL_MOVE);

    // Valid mandatory capture succeeds
    const cap = await mm.submitMove({
      room: chkRoom, requesterSlot: chkRoom.slots.white,
      matchId: cid, stateVersion: 3, move: { from: { row: 4, col: 1 }, to: { row: 2, col: 3 } }, requestId: 'c-cap',
    });
    assert.equal(cap.ok, true);
    assert.equal(cap.snapshot.state.capturedPieces.black, 1);

    // Draw offer: cannot accept own offer, opponent can accept
    const offer = await mm.handleSocial({ room: chkRoom, requesterSlot: chkRoom.slots.white, matchId: cid, action: 'request', kind: 'draw', id: 'off-1' });
    assert.equal(offer.ok, true);
    const selfAccept = await mm.handleSocial({ room: chkRoom, requesterSlot: chkRoom.slots.white, matchId: cid, action: 'accept', kind: 'draw', id: 'off-1' });
    assert.equal(selfAccept.ok, false);
    assert.equal(selfAccept.code, ERROR_CODES.UNAUTHORIZED);
    const oppAccept = await mm.handleSocial({ room: chkRoom, requesterSlot: chkRoom.slots.black, matchId: cid, action: 'accept', kind: 'draw', id: 'off-1' });
    assert.equal(oppAccept.ok, true);
    assert.equal(oppAccept.ended, true);
    assert.equal(oppAccept.snapshot.winner, 'draw');
    assert.equal(oppAccept.snapshot.endReason, 'agreement');
  } finally {
    rm.destroy();
    mm.destroy();
  }
});

test('MatchManager persists registered vs registered matches cleanly to Prisma', async () => {
  const calls = [];
  const mockPrisma = {
    $transaction: async (fn) => {
      const tx = {
        match: {
          create: async (args) => { calls.push(['match.create', args.data.gameType, args.data.status]); return { id: args.data.id }; },
          update: async (args) => { calls.push(['match.update', args.data.status]); return {}; },
        },
        matchPlayer: {
          create: async (args) => { calls.push(['matchPlayer.create', args.data.seat, args.data.userId]); return { id: `mp-${args.data.seat}` }; },
        },
        gameState: {
          create: async (args) => { calls.push(['gameState.create', args.data.version]); return {}; },
          update: async (args) => { calls.push(['gameState.update', args.data.version]); return {}; },
        },
        move: {
          create: async (args) => { calls.push(['move.create', args.data.ply]); return {}; },
        },
      };
      return fn(tx);
    },
  };

  const rm = new RoomManager();
  const mm = new MatchManager({ prisma: mockPrisma });
  try {
    const { room } = rm.createRoom({ socketId: 's1', identity: alice, game: 'chess', roomCode: 'PST001' });
    rm.joinRoom({ socketId: 's2', identity: bob, roomCode: 'PST001', game: 'chess' });
    rm.setReady('s1', true);
    rm.setReady('s2', true);

    const started = await mm.startMatch({ room, requesterSlot: room.slots.white });
    assert.equal(started.ok, true);
    assert.equal(started.snapshot.persisted, true);

    await mm.submitMove({
      room, requesterSlot: room.slots.white,
      matchId: started.snapshot.matchId, stateVersion: 1, move: { from: 'e2', to: 'e4' }, requestId: 'p-1',
    });
    await mm.resign({ room, requesterSlot: room.slots.black, matchId: started.snapshot.matchId, requestId: 'p-2' });

    assert.deepEqual(calls.map((c) => c[0]), [
      'match.create',
      'matchPlayer.create',
      'matchPlayer.create',
      'gameState.create',
      'move.create',
      'gameState.update',
      'gameState.update',
      'match.update',
    ]);
  } finally {
    rm.destroy();
    mm.destroy();
  }
});
