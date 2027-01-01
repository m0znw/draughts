// Coordinate the single background player across open app tabs.
export function createMusicFocus(music) {
  if (typeof window === 'undefined') return { play: music.play, pause: music.pause };
  const key = 'draughts.music.owner.v1';
  const owner = globalThis.crypto?.randomUUID?.() || String(Date.now()) + Math.random();
  let heartbeat = null;
  const read = () => {
    try { return JSON.parse(window.localStorage.getItem(key) || 'null'); }
    catch { return null; }
  };
  const write = value => {
    try {
      if (value) window.localStorage.setItem(key, JSON.stringify(value));
      else window.localStorage.removeItem(key);
    } catch { /* Playback remains available when storage is blocked. */ }
  };
  const stopHeartbeat = () => {
    if (heartbeat !== null) window.clearInterval(heartbeat);
    heartbeat = null;
  };
  const release = () => {
    stopHeartbeat();
    if (read()?.owner === owner) write(null);
  };
  const pause = () => { music.pause(); release(); };
  const renew = () => write({ owner, expires: Date.now() + 15000 });
  const play = () => {
    const current = read();
    if (current && current.owner !== owner && current.expires > Date.now()) return false;
    renew();
    if (heartbeat === null) heartbeat = window.setInterval(() => {
      if (read()?.owner && read().owner !== owner) pause();
      else renew();
    }, 5000);
    music.play();
    return true;
  };
  window.addEventListener('storage', event => {
    if (event.key === key && read()?.owner !== owner && heartbeat !== null) pause();
  });
  window.addEventListener('pagehide', pause);
  music.subscribe(() => {
    if (music.getSnapshot().error && music.getSnapshot().playing === null) release();
  });
  return { play, pause };
}
