import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomSessionConfig } from '../src/services/roomService.js';

test('room codes are normalized and host and guest receive opposite seats', () => {
  const host = createRoomSessionConfig({ mode: 'create', roomCode: ' abc123 ' });
  const guest = createRoomSessionConfig({ mode: 'join', roomCode: 'abc123' });

  assert.equal(host.ok, true);
  assert.equal(guest.ok, true);
  assert.equal(host.roomCode, 'ABC123');
  assert.equal(guest.roomCode, host.roomCode);
  assert.equal(host.role, 'host');
  assert.equal(host.localColor, 'white');
  assert.equal(guest.role, 'guest');
  assert.equal(guest.localColor, 'black');
});

test('joining with an invalid room code returns a validation error', () => {
  const result = createRoomSessionConfig({ mode: 'join', roomCode: '?' });

  assert.equal(result.ok, false);
  assert.equal(result.errorCode, 'INVALID_ROOM_CODE');
});
