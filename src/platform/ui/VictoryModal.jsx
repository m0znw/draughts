import { useI18n } from '../i18n/i18n';
// Presentation shell. The owning view supplies the result and close action.
export default function VictoryModal({ isOpen = false, title = 'Match result', children, onClose }) {
  const { label, t } = useI18n();
  if (!isOpen) return null;
  return (
    <section role="region" aria-label={label(title)}>
      <h2>{label(title)}</h2>
      {children}
      {onClose && <button type="button" onClick={onClose}>{t('close')}</button>}
    </section>
  );
}
