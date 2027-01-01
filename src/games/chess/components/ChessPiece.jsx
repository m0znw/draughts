import './ChessPiece.css';
import { useI18n } from '../../../platform/i18n/i18n';

const assets = import.meta.glob('../assets/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
});

const names = {
  k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn',
};

export default function ChessPiece({ piece, type, color }) {
  const { t } = useI18n();
  const rawType = String(piece?.type ?? type ?? '').toLowerCase();
  const code = Object.keys(names).find((key) => key === rawType || names[key] === rawType);
  const rawColor = String(piece?.color ?? color ?? '').toLowerCase();
  const side = rawColor === 'white' || rawColor === 'w' ? 'white'
    : rawColor === 'black' || rawColor === 'b' ? 'black' : null;

  if (!code || !side) return null;

  const path = `../assets/${side[0]}${code}.svg`;
  return (
    <img
      className={`chess-piece chess-piece--${side}`}
      src={assets[path]}
      alt={t('pieceDescription', { color: t(side), piece: t(names[code]) })}
      draggable={false}
    />
  );
}
