export const TOAST_LIFETIME_MS = 3000;
export const EVENT_COPY = Object.freeze({
  message: ['New Message', 'Your opponent sent a message.'],
  connected: ['Player Connected', 'Your opponent joined the room.'],
  disconnected: ['Player Disconnected', 'Your opponent left the connection.'],
  ready: ['Player Ready', 'Your opponent is ready to play.'],
  started: ['Match Started', 'The match is underway.'],
  drawOffer: ['Draw Offered', 'Your opponent offered a draw.'],
  drawAccepted: ['Draw Accepted', 'Both players agreed to a draw.'],
  over: ['Game Over', 'The match has finished.'],
  rematch: ['Rematch Request', 'Your opponent requested a rematch.'],
});

export function matchEventsBetween(before, next) {
  const events = [];
  if (next.connected && !before.connected) events.push('connected');
  if (!next.connected && before.connected) events.push('disconnected');
  if (next.connected && next.ready && !before.ready) events.push('ready');
  if (next.connected && next.phase === 'playing' && before.phase === 'waiting') events.push('started');
  if (next.phase === 'ended' && before.phase === 'playing') events.push('over');
  return events;
}

export function scheduleToastDismiss(dismiss, schedule = setTimeout) {
  return schedule(dismiss, TOAST_LIFETIME_MS);
}
