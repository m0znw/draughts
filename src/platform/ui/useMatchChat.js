/* Room and visibility changes reset transient chat state. */
/* eslint-disable react-hooks/set-state-in-effect */
import { useCallback, useEffect, useRef, useState } from 'react';
import { audioManager } from '../audio/audioEngine.js';

export function useMatchChat({ active, visible, sendTyping, notify }) {
  const [messages, setMessages] = useState([]);
  const [draft, setDraftValue] = useState('');
  const [open, setOpen] = useState(true);
  const [unread, setUnread] = useState(0);
  const [typing, setTyping] = useState(false);
  const [foreground, setForeground] = useState(() => typeof document === 'undefined' || !document.hidden);
  useEffect(() => {
    const change = () => setForeground(!document.hidden);
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, []);
  const seen = useRef(new Set());
  const timers = useRef({ local: null, remote: null, lastSent: 0 });
  const current = useRef(null);
  useEffect(() => { current.current = { active, viewing: visible && open && foreground, sendTyping, notify }; });
  useEffect(() => {
    if (visible && open && foreground) setUnread(0);
  }, [visible, open, foreground]);
  const stopTyping = useCallback(() => {
    clearTimeout(timers.current.local);
    if (timers.current.lastSent) current.current?.sendTyping(false);
    timers.current.lastSent = 0;
  }, []);
  useEffect(() => {
    if (!active || !visible || !open) stopTyping();
    if (!active) {
      clearTimeout(timers.current.remote);
      setTyping(false);
    }
  }, [active, visible, open, stopTyping]);
  useEffect(() => {
    const pending = timers.current;
    return () => {
      clearTimeout(pending.local);
      clearTimeout(pending.remote);
      pending.lastSent = 0;
    };
  }, []);
  const reset = useCallback(() => {
    stopTyping();
    clearTimeout(timers.current.remote);
    seen.current.clear();
    setMessages([]);
    setDraftValue('');
    setUnread(0);
    setTyping(false);
    setOpen(true);
  }, [stopTyping]);
  const receive = useCallback(message => {
    if (message.ack) {
      setMessages(prev => prev.map(m => m.mine && m.id === message.ack ? { ...m, delivery: 'Received' } : m));
      return;
    }
    if (seen.current.has(message.id)) return;
    seen.current.add(message.id);
    setMessages(prev => [...prev, message]);
    if (!message.mine && current.current?.viewing) audioManager.play('message');
    if (!message.mine && !current.current?.viewing) {
      setUnread(n => n + 1);
      current.current?.notify('message', message.id);
    }
  }, []);
  const receiveTyping = useCallback(value => {
    clearTimeout(timers.current.remote);
    setTyping(Boolean(value));
    if (value) timers.current.remote = setTimeout(() => setTyping(false), 2000);
  }, []);
  const setDraft = useCallback(value => {
    setDraftValue(value);
    if (!value.trim()) { stopTyping(); return; }
    const now = Date.now();
    if (current.current?.active && (!timers.current.lastSent || now - timers.current.lastSent >= 1000)) {
      if (current.current.sendTyping(true)) timers.current.lastSent = now;
    }
    clearTimeout(timers.current.local);
    timers.current.local = setTimeout(stopTyping, 1500);
  }, [stopTyping]);
  return { messages, draft, setDraft, open, setOpen, unread, typing, receive, receiveTyping, reset, stopTyping };
}
