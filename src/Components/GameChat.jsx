import { useI18n } from '../platform/i18n/i18n';
import { useEffect, useRef, useState } from 'react';
import { MessageSquare, Send, ChevronDown, ChevronUp } from 'lucide-react';
import './GameChat.css';

const formatTime = (timestamp) => new Date(timestamp).toLocaleTimeString([], {
  hour: '2-digit',
  minute: '2-digit',
});

export default function GameChat({ opponentName, connected, messages, draft, setDraft, onSend, open = true, setOpen, unread = 0, typing = false }) {
  const { t, label } = useI18n();
  const [error, setError] = useState('');
  const endRef = useRef(null);
  const inputRef = useRef(null);
  const submittingRef = useRef(false);
  const submittedRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  }, [messages.length, open, typing]);

  const submit = (event) => {
    event?.preventDefault();
    const text = draft.trim();
    if (!connected || !text || submittingRef.current || submittedRef.current === text) return;
    submittingRef.current = true;
    try {
      if (onSend(text)) {
        submittedRef.current = text;
        setDraft('');
        setError('');
        inputRef.current?.focus();
      } else {
        setError('Message could not be sent. Your draft is saved.');
      }
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <section className="dc-chat" aria-label={t('matchChat')}>
      <header className="dc-chat__header">
        <button type="button" className="dc-chat__toggle" aria-expanded={open}
          onClick={() => setOpen?.(!open)}>
          <span className="dc-chat__title"><MessageSquare size={17} /> {t('matchChat')}</span>
          {unread > 0 && <span className="dc-chat__unread" aria-label={t('unreadMessages', { count: unread })}>{unread}</span>}
          {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>
        <div className="dc-chat__presence">
          <span className={`dc-chat__dot ${connected ? 'dc-chat__dot--online' : ''}`} />
          {opponentName} · {connected ? t('online') : t('disconnected')}
        </div>
      </header>
      {open && <>
      <div className="dc-chat__messages" role="log" aria-label={t('conversation')} aria-live="polite">
        {messages.length === 0 && (
          <p className="dc-chat__empty">{t('emptyChat')}</p>
        )}
        {messages.map((message, index) => {
          const previous = messages[index - 1];
          const grouped = previous && previous.mine === message.mine &&
            previous.senderName === message.senderName && message.timestamp >= previous.timestamp &&
            message.timestamp - previous.timestamp < 120000;
          return (
          <article key={message.id} className={`dc-chat__message ${grouped ? 'dc-chat__message--grouped' : ''} ${message.mine ? 'dc-chat__message--mine' : ''}`}>
            <div className="dc-chat__meta">
              <span>{!grouped && (message.mine ? t('you') : label(message.senderName))}</span>
              <time dateTime={new Date(message.timestamp).toISOString()}>{formatTime(message.timestamp)}</time>
            </div>
            <p className="dc-chat__bubble">{message.text}</p>
            {message.mine && <span className="dc-chat__delivery">{label(message.delivery)}</span>}
          </article>
        ); })}
        <div ref={endRef} />
      </div>
      <div className="dc-chat__typing" role="status">{typing && <>{opponentName} {t('typing')}
        <span className="dc-chat__typing-dots" aria-hidden="true"><i /><i /><i /></span></>}</div>
      <form className="dc-chat__composer" onSubmit={submit}>
        <textarea
          ref={inputRef}
          value={draft}
          maxLength={2000}
          rows={2}
          disabled={!connected}
          aria-label={t('chatMessage')}
          placeholder={connected ? t('writeMessage') : t('waitingConnection')}
          onChange={(event) => { submittedRef.current = null; setDraft(event.target.value); setError(''); }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (!event.repeat) submit();
            }
          }}
        />
        <button type="submit" disabled={!connected || !draft.trim()} aria-label={t('sendMessage')}>
          <Send size={16} />
        </button>
        {error && <p className="dc-chat__error" role="alert">{label(error)}</p>}
      </form>
      </>}
    </section>
  );
}
