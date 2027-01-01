export const TIME_CONTROLS = [7, 15, 30];
export const DEFAULT_MINUTES = 15;
export const normalizeMinutes = value => TIME_CONTROLS.includes(value) ? value : DEFAULT_MINUTES;

export function createClock(minutes = DEFAULT_MINUTES) {
  const ms = normalizeMinutes(minutes) * 60_000;
  return { white: ms, black: ms, lastTickAt: null };
}

// Stored values are milliseconds. Only the side to move spends time.
export function readClock(clock, turn, now) {
  const remaining = { white: clock.white, black: clock.black };
  if (clock.lastTickAt !== null && turn) {
    remaining[turn] = Math.max(0, remaining[turn] - Math.max(0, now - clock.lastTickAt));
  }
  return remaining;
}

export function settleClock(clock, turn, now, running = true) {
  return { ...readClock(clock, turn, now), lastTickAt: running ? now : null };
}

export function formatClock(ms) {
  const seconds = Math.ceil(Math.max(0, ms) / 1000);
  return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
}
