import React from 'react';
import { motion as Motion, useReducedMotion } from 'framer-motion';
import { Crown } from 'lucide-react';
import './CheckersPiece.css';
import { useI18n } from '../platform/i18n/i18n';

const CheckersPiece = ({
  color = 'white',
  isKing = false,
  row,
  col,
  isSelected = false,
  isCaptureTarget = false,
  isInteractive = false,
  onClick,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const normalizedColor = color === 'black' ? 'black' : 'white';
  const { t } = useI18n();

  const handleClick = (event) => {
    if (!onClick) return;
    onClick({ row, col, color: normalizedColor, isKing, event });
  };

  return (
    <Motion.div
      className={[
        'checkers-piece',
        `checkers-piece--${normalizedColor}`,
        isKing ? 'checkers-piece--king' : '',
        isSelected ? 'checkers-piece--selected' : '',
        isCaptureTarget ? 'checkers-piece--capture-target' : '',
        isInteractive ? 'checkers-piece--interactive' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      role={onClick ? 'button' : 'img'}
      tabIndex={onClick && isInteractive ? 0 : -1}
      aria-label={t('pieceDescription', { color: t(normalizedColor), piece: t(isKing ? 'kingPiece' : 'piece') })}
      aria-pressed={onClick ? isSelected : undefined}
      onClick={onClick ? handleClick : undefined}
      onKeyDown={
        onClick && isInteractive
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                handleClick(event);
              }
            }
          : undefined
      }
      layout={!prefersReducedMotion}
      initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.88 }}
      animate={{ opacity: 1, scale: isSelected ? 1.06 : 1 }}
      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
    >
      <span className="checkers-piece__skirt" aria-hidden="true" />
      <span className="checkers-piece__body" aria-hidden="true">
        <span className="checkers-piece__rim" />
        <span className="checkers-piece__well">
          {isKing && (
            <span className="checkers-piece__crown" aria-hidden="true">
              <Crown size={14} strokeWidth={2.2} />
            </span>
          )}
        </span>
      </span>
    </Motion.div>
  );
};

export default CheckersPiece;
