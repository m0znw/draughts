import test from 'node:test';
import assert from 'node:assert/strict';
import { EVENT_COPY, matchEventsBetween, scheduleToastDismiss } from '../src/platform/ui/matchEvents.js';

test('event titles and descriptions cover all nine events', () => {
  assert.deepEqual(Object.values(EVENT_COPY).map(([title]) => title), [
    'New Message', 'Player Connected', 'Player Disconnected', 'Player Ready', 'Match Started',
    'Draw Offered', 'Draw Accepted', 'Game Over', 'Rematch Request',
  ]);
  assert.ok(Object.values(EVENT_COPY).every(([, description]) => description.length > 0));
});

test('committed transitions notify once and preserve order', () => {
  const waiting = { connected: false, ready: false, phase: 'waiting' };
  const ready = { connected: true, ready: true, phase: 'waiting' };
  const playing = { ...ready, phase: 'playing' };
  assert.deepEqual(matchEventsBetween(waiting, ready), ['connected', 'ready']);
  assert.deepEqual(matchEventsBetween(ready, ready), []);
  assert.deepEqual(matchEventsBetween(ready, playing), ['started']);
  assert.deepEqual(matchEventsBetween(playing, { ...playing, phase: 'ended' }), ['over']);
  assert.deepEqual(matchEventsBetween(playing, { ...playing, connected: false }), ['disconnected']);
});

test('toast dismissal occurs at 3000 milliseconds', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let dismissed = false;
  scheduleToastDismiss(() => { dismissed = true; });
  t.mock.timers.tick(2999);
  assert.equal(dismissed, false);
  t.mock.timers.tick(1);
  assert.equal(dismissed, true);
});
