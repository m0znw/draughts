import test from 'node:test';
import assert from 'node:assert/strict';
import { createClock, readClock, settleClock, formatClock, normalizeMinutes } from '../src/logic/matchClock.js';

for (const minutes of [7, 15, 30]) {
  test('local clock ' + minutes + ' minutes', () => {
    const clock = { ...createClock(minutes), lastTickAt: 1000 };
    assert.equal(formatClock(clock.white), String(minutes).padStart(2, '0') + ':00');
    const moved = settleClock(clock, 'white', 9200);
    assert.equal(moved.white, minutes * 60000 - 8200);
    assert.equal(readClock(moved, 'black', 10200).white, moved.white);
    assert.equal(readClock(moved, 'black', 10200).black, minutes * 60000 - 1000);
    assert.equal(readClock(moved, 'black', 99999999).black, 0);
    const stopped = settleClock(moved, 'black', 10200, false);
    assert.deepEqual(readClock(stopped, null, 99999999), readClock(stopped, null, 10200));
  });
}
test('default and invalid duration', () => assert.equal(normalizeMinutes(10), 15));
