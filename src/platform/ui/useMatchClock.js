import { useCallback, useEffect, useRef, useState } from 'react';
import { createClock, readClock, settleClock, DEFAULT_MINUTES } from '../../logic/matchClock';

// Online anchors come exclusively from accepted server snapshots.
export function useMatchClock({ minutes, online, onTimeout }) {
  const anchor = useRef({ clock: createClock(minutes), turn: null });
  const timeoutRef = useRef(onTimeout);
  useEffect(() => { timeoutRef.current = onTimeout; }, [onTimeout]);
  const [remaining, setRemaining] = useState(() => readClock(createClock(minutes), null, Date.now()));
  const publish = useCallback(() => {
    const { clock, turn } = anchor.current;
    const next = readClock(clock, turn, Date.now());
    setRemaining(next);
    if (!online && turn && clock.lastTickAt !== null && next[turn] === 0) {
      anchor.current = { clock: { ...next, lastTickAt: null }, turn: null };
      timeoutRef.current?.(turn);
    }
  }, [online]);
  useEffect(() => {
    const id = window.setInterval(publish, 100);
    return () => window.clearInterval(id);
  }, [publish]);
  const reset = useCallback((duration = DEFAULT_MINUTES) => {
    anchor.current = { clock: createClock(duration), turn: null };
    setRemaining(readClock(anchor.current.clock, null, Date.now()));
  }, []);
  const start = useCallback(turn => {
    const current = anchor.current;
    if (current.clock.lastTickAt !== null) return;
    anchor.current = { clock: { ...current.clock, lastTickAt: Date.now() }, turn };
    publish();
  }, [publish]);
  const beforeMove = useCallback(() => {
    const { clock, turn } = anchor.current;
    if (!turn || clock.lastTickAt === null) return false;
    if (readClock(clock, turn, Date.now())[turn] === 0) {
      publish();
      return false;
    }
    return true;
  }, [publish]);
  const advance = useCallback((nextTurn, ended = false) => {
    const { clock, turn } = anchor.current;
    const next = settleClock(clock, turn, Date.now(), !ended);
    anchor.current = { clock: next, turn: ended ? null : nextTurn };
    setRemaining({ white: next.white, black: next.black });
  }, []);
  const stop = useCallback(() => advance(null, true), [advance]);
  const sync = useCallback(match => {
    if (!match?.clock) return;
    const now = Date.now();
    const turn = match.status === 'playing' ? match.turn : null;
    const clock = {
      white: match.clock.whiteMs ?? match.clock.white * 1000,
      black: match.clock.blackMs ?? match.clock.black * 1000,
      lastTickAt: turn ? now : null,
    };
    anchor.current = { clock, turn };
    setRemaining({ white: clock.white, black: clock.black });
  }, []);
  return { remaining, reset, start, beforeMove, advance, stop, sync };
}
