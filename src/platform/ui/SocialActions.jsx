import { useState } from 'react';
import { Handshake, RotateCcw, X, Check } from 'lucide-react';
import { useI18n } from '../i18n/i18n';
import Modal from '../../Components/Modal';

export default function SocialActions({ social, phase }) {
  const { t } = useI18n();
  const [confirm, setConfirm] = useState(null);
  const valid = social.incoming && ((social.incoming.kind === 'draw' && phase === 'playing') ||
    (social.incoming.kind === 'rematch' && phase === 'ended'));
  const blocked = Boolean(social.pending || social.incoming);
  const action = phase === 'playing' ? 'draw' : phase === 'ended' ? 'rematch' : null;
  const actionLabel = action === 'draw' ? t('offerDraw') : t('requestRematch');
  const send = () => {
    if (confirm === action) social.request(confirm);
    setConfirm(null);
  };
  return <section className="dc-social" aria-label={t('matchOffers')}>
    {valid ? <div className="dc-social__offer" role="status">
      <span>{social.incoming.kind === 'draw' ? t('drawOffer') : t('rematchOffer')}</span>
      <button type="button" title={t('accept')} aria-label={t('accept')} onClick={() => social.respond(true)}><Check size={16} /></button>
      <button type="button" title={t('decline')} aria-label={t('decline')} onClick={() => social.respond(false)}><X size={16} /></button>
    </div> : action && !blocked && <button type="button" className="game-control-btn"
      title={actionLabel} aria-label={actionLabel} onClick={() => setConfirm(action)}>
      {action === 'draw' ? <Handshake size={16} /> : <RotateCcw size={16} />}
    </button>}
    {social.pending && <span role="status">{t('requestSent')}</span>}
    {!valid && social.incoming && <button type="button" onClick={() => social.respond(false)}>{t('dismissOffer')}</button>}
    <Modal isOpen={Boolean(confirm && confirm === action && !blocked)} onClose={() => setConfirm(null)}
      title={actionLabel}>
      <div className="game-modal-actions">
        <button type="button" className="btn-primary" onClick={send}>{actionLabel}</button>
        <button type="button" className="btn-secondary" onClick={() => setConfirm(null)}>{t('cancel')}</button>
      </div>
    </Modal>
  </section>;
}
