import { useEffect } from 'react';
import { AnimatePresence, motion as Motion, useReducedMotion } from 'framer-motion';
import { MessageSquare, Wifi, WifiOff, UserCheck, Play, Handshake, Check, Flag, RotateCcw } from 'lucide-react';
import { scheduleToastDismiss } from './matchEvents.js';
import { useI18n } from '../i18n/i18n';
import './EventToasts.css';

const icons = { message: MessageSquare, connected: Wifi, disconnected: WifiOff, ready: UserCheck,
  started: Play, drawOffer: Handshake, drawAccepted: Check, over: Flag, rematch: RotateCcw };
const copyKeys = {
  message: ['newMessage', 'messageCopy'], connected: ['playerConnected', 'connectedCopy'],
  disconnected: ['playerDisconnected', 'disconnectedCopy'], ready: ['playerReady', 'readyCopy'],
  started: ['matchStarted', 'startedCopy'], drawOffer: ['drawOffered', 'drawOffer'],
  drawAccepted: ['drawAccepted', 'drawAcceptedCopy'], over: ['gameOver', 'overCopy'],
  rematch: ['rematchRequest', 'rematchOffer'],
};

function EventToast({ toast, dismiss }) {
  const { t } = useI18n();
  const reduced = useReducedMotion();
  useEffect(() => {
    const timer = scheduleToastDismiss(() => dismiss(toast.key));
    return () => clearTimeout(timer);
  }, [toast, dismiss]);
  const Icon = icons[toast.type];
  return <Motion.div className="dc-event"
        initial={{ opacity: 0, y: reduced ? 0 : 10 }} animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: reduced ? 0 : 8 }} transition={{ duration: reduced ? 0 : .2 }}>
        <span className="dc-event__icon"><Icon size={19} /></span>
        <div><strong>{t(copyKeys[toast.type][0])}</strong><p>{t(copyKeys[toast.type][1])}</p></div>
      </Motion.div>;
}

export default function EventToasts({ toast, dismiss }) {
  return <div className="dc-events" aria-live="polite" aria-atomic="true">
    <AnimatePresence mode="wait">
      {toast && <EventToast key={toast.key} toast={toast} dismiss={dismiss} />}
    </AnimatePresence>
  </div>;
}
