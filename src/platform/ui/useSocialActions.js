/* Room changes reset pending offers. */
/* eslint-disable react-hooks/set-state-in-effect */
import { useCallback, useEffect, useRef, useState } from 'react';

export function useSocialActions({ send, notify, onAccept, sessionKey, phase }) {
  const [incoming, setIncoming] = useState(null);
  const [pending, setPending] = useState(null);
  const refs = useRef({ incoming: null, pending: null, seen: new Set() });
  const callbacks = useRef(null);
  const previousPhase = useRef(phase);
  useEffect(() => { callbacks.current = { send, notify, onAccept }; });
  useEffect(() => {
    refs.current = { incoming: null, pending: null, seen: new Set() };
    setIncoming(null);
    setPending(null);
  }, [sessionKey]);
  useEffect(() => {
    if (previousPhase.current !== phase) {
      previousPhase.current = phase;
      refs.current.incoming = null;
      refs.current.pending = null;
      setIncoming(null);
      setPending(null);
    }
  }, [phase]);
  const request = useCallback(kind => {
    if (!['draw', 'rematch'].includes(kind) || refs.current.pending || refs.current.incoming) return false;
    const id = globalThis.crypto?.randomUUID?.() || String(Date.now()) + Math.random();
    if (!callbacks.current?.send({ action: 'request', kind, id })) return false;
    refs.current.pending = { kind, id };
    setPending(refs.current.pending);
    return true;
  }, []);
  const receive = useCallback(packet => {
    if (!packet || !['draw', 'rematch'].includes(packet.kind) || typeof packet.id !== 'string') return;
    const state = refs.current;
    if (packet.action === 'request') {
      if (state.seen.has(packet.id)) return;
      state.seen.add(packet.id);
      if (state.incoming || state.pending) {
        callbacks.current?.send({ ...packet, action: 'decline' });
        return;
      }
      state.incoming = { kind: packet.kind, id: packet.id };
      setIncoming(state.incoming);
      callbacks.current?.notify(packet.kind === 'draw' ? 'drawOffer' : 'rematch', packet.id);
    } else if (['accept', 'decline'].includes(packet.action) &&
        state.pending?.id === packet.id && state.pending.kind === packet.kind) {
      state.pending = null;
      setPending(null);
      if (packet.action === 'accept') {
        if (packet.kind === 'draw') callbacks.current?.notify('drawAccepted', packet.id);
        callbacks.current?.onAccept(packet.kind);
      }
    }
  }, []);
  const respond = useCallback(accept => {
    const item = refs.current.incoming;
    if (!item || !callbacks.current?.send({ ...item, action: accept ? 'accept' : 'decline' })) return;
    refs.current.incoming = null;
    setIncoming(null);
    if (accept) {
      if (item.kind === 'draw') callbacks.current.notify('drawAccepted', item.id);
      callbacks.current.onAccept(item.kind);
    }
  }, []);
  return { incoming, pending, request, receive, respond };
}
