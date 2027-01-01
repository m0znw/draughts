import { useCallback, useEffect, useRef, useState } from 'react';
import { EVENT_COPY, matchEventsBetween } from './matchEvents.js';
import { audioManager } from '../audio/audioEngine.js';

export function useEventToasts() {
  const [queue, setQueue] = useState([]);
  const seen = useRef(new Set());
  const notify = useCallback((type, id) => {
    if (!EVENT_COPY[type]) return;
    const key = id == null ? null : type + ':' + id;
    if (key && seen.current.has(key)) return;
    if (key) seen.current.add(key);
    audioManager.play(type);
    setQueue(prev => [...prev, { type, key: key || globalThis.crypto?.randomUUID?.() || String(Date.now()) + Math.random() }]);
  }, []);
  const dismiss = useCallback(key => setQueue(prev => prev[0]?.key === key ? prev.slice(1) : prev), []);
  const reset = useCallback(() => { seen.current.clear(); setQueue([]); }, []);
  return { toast: queue[0], notify, dismiss, reset };
}

// Observe committed room state, suppressing initial and repeated snapshots.
export function useMatchEvents({ enabled, connected, ready, phase, notify, sessionKey }) {
  const previous = useRef(null);
  useEffect(() => {
    if (!enabled) { previous.current = null; return; }
    const last = previous.current;
    if (!last || last.sessionKey !== sessionKey) {
      previous.current = { connected: false, ready: false, phase: 'waiting', sessionKey };
    }
    const before = previous.current;
    matchEventsBetween(before, { connected, ready, phase }).forEach(type => notify(type));
    previous.current = { connected, ready, phase, sessionKey };
  }, [enabled, connected, ready, phase, notify, sessionKey]);
}
