import Modal from '../../Components/Modal';
import { useI18n } from '../i18n/i18n';

export function MatchExitDialog({ blocker }) {
  const { t } = useI18n();
  return (
    <Modal isOpen={blocker.state === 'blocked'} onClose={() => blocker.reset?.()}
      title={t('leaveMatch')} description={t('leaveMatchQuestion')} size="sm">
      <div className="game-modal-actions">
        <button type="button" className="btn-secondary" onClick={() => blocker.reset?.()}>{t('stayInMatch')}</button>
        <button type="button" className="btn-primary" onClick={() => blocker.proceed?.()}>{t('leaveMatch')}</button>
      </div>
    </Modal>
  );
}

