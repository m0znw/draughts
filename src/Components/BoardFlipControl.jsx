import { RotateCw, ScanLine } from 'lucide-react';
import { useI18n } from '../platform/i18n/i18n';

export default function BoardFlipControl({ orientation }) {
  const { t } = useI18n();
  const toggleLabel = t('flipBoard') + ': ' + (orientation.enabled ? t('on') : t('off'));
  return (
    <div className="board-flip-options">
      <button type="button" className="game-control-btn" role="switch"
        aria-checked={orientation.enabled} aria-label={toggleLabel} title={toggleLabel} onClick={orientation.toggle}>
        <ScanLine size={16} aria-hidden="true" />
      </button>
      <button type="button" className="game-control-btn" disabled={!orientation.enabled}
        onClick={orientation.flip} aria-label={t('rotateBoard')} title={t('rotateBoard')}>
        <RotateCw size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
