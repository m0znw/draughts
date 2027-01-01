import { History } from 'lucide-react';
import { useI18n } from '../i18n/i18n';

// Accepts display labels prepared by the game view.
export default function MoveHistory({ moves = [], title }) {
  const { label, t } = useI18n();
  const heading = title ? label(title) : t('moveHistory');
  return (
    <section className="chess-history move-history" aria-label={heading}>
      <h2><History size={16} aria-hidden="true" /> {heading}</h2>
      {moves.length ? (
        <ol>{moves.map((move, index) => <li key={index}>{move}</li>)}</ol>
      ) : <p>{t('noMoves')}</p>}
    </section>
  );
}
