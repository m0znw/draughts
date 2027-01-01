import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager } from '../src/socket/managers/RoomManager.js';
import { MatchManager } from '../src/socket/managers/MatchManager.js';

for (const game of ['chess', 'checkers']) for (const minutes of [7, 15, 30]) {
  test(game + ' online ' + minutes + ' minutes', async () => {
    let now = 1000;
    const rooms = new RoomManager({ now: () => now });
    const matches = new MatchManager({ now: () => now });
    try {
      const { room } = rooms.createRoom({ socketId: 'a', identity: { kind: 'guest', id: 'a' }, game, roomCode: 'ABC123', minutes });
      rooms.joinRoom({ socketId: 'b', identity: { kind: 'guest', id: 'b' }, roomCode: 'ABC123', game });
      room.slots.white.ready = room.slots.black.ready = true;
      const started = await matches.startMatch({ room, requesterSlot: room.slots.white });
      assert.equal(started.ok, true);
      assert.equal(rooms.serializeRoom(room).minutes, minutes);
      now += 8200;
      const sync = matches.serializeMatch(started.match);
      assert.equal(sync.clock.whiteMs, minutes * 60000 - 8200);
      assert.equal(sync.clock.blackMs, minutes * 60000);
      const invalid = await matches.submitMove({ room, requesterSlot: room.slots.white, move: {} });
      assert.equal(invalid.ok, false);
      assert.equal(matches.serializeMatch(started.match).turn, 'white');
      const move = game === 'chess' ? { from: 'e2', to: 'e4' } : { from: { row: 5, col: 0 }, to: { row: 4, col: 1 } };
      const accepted = await matches.submitMove({ room, requesterSlot: room.slots.white, move });
      assert.equal(accepted.ok, true);
      now += minutes * 60000;
      assert.equal(matches.expireIfNeeded(room), true);
      const ended = matches.serializeMatch(started.match);
      assert.equal(ended.winner, 'white');
      assert.equal(ended.endReason, 'timeout');
      now += 10000;
      assert.deepEqual(matches.serializeMatch(started.match).clock, ended.clock);
      assert.equal(matches.rematch({ room, requesterSlot: room.slots.white }).ok, true);
      const again = await matches.startMatch({ room, requesterSlot: room.slots.white });
      assert.equal(again.snapshot.clock.whiteMs, minutes * 60000);
    } finally { rooms.destroy(); matches.destroy(); }
  });
}
