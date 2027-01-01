import { orientationToken, boardBottom, toggleBoardFlip, rotateBoard } from './boardPresentation';
/* eslint-disable react-refresh/only-export-components */
import './BoardEffects.css';
import { useState, useLayoutEffect, useRef } from 'react';
import { motion as Motion, useReducedMotion } from 'framer-motion';

export function useLocalOrientation(turn, ply, fixedBottom = null) {
  const token = orientationToken(turn, ply);
  const [preference, setPreference] = useState({ override: null, frozenBottom: null });
  if (!fixedBottom && preference.override !== null && preference.override !== token) {
    setPreference({ ...preference, override: null });
  }
  return {
    bottom: boardBottom(turn, ply, fixedBottom, preference),
    enabled: preference.frozenBottom === null,
    toggle: () => setPreference(previous => toggleBoardFlip(turn, ply, fixedBottom, previous)),
    flip: () => setPreference(previous => rotateBoard(turn, ply, fixedBottom, previous)),
  };
}

// The destination alone renders the moving piece. Coordinates remain in engine space.
export function MovingPiece({ move, row, col, flipped, children }) {
  const reduced = useReducedMotion();
  const arriving = move && move.to.row === row && move.to.col === col;
  const sign = flipped ? -1 : 1;
  const dx = arriving ? (move.from.col - col) * 100 * sign : 0;
  const dy = arriving ? (move.from.row - row) * 100 * sign : 0;
  return (
    <Motion.div className="board-piece-motion"
      key={arriving ? move.id : 'still'}
      initial={arriving && !reduced ? { x: dx + '%', y: dy + '%', scale: 1.04 } : false}
      animate={{ x: '0%', y: '0%', scale: 1 }}
      transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}>
      {children}
    </Motion.div>
  );
}

export function useBoardTurn(orientation, local) {
  const root = useRef(null);
  const previous = useRef(orientation);
  useLayoutEffect(() => {
    const element = root.current;
    const changed = previous.current !== orientation;
    previous.current = orientation;
    if (!element || !local || !changed) return;
    const name = orientation === 'black-bottom' ? 'board-turn-forward' : 'board-turn-back';
    element.classList.add(name);
    const timer = window.setTimeout(() => element.classList.remove(name), 460);
    return () => {
      window.clearTimeout(timer);
      element.classList.remove(name);
    };
  }, [orientation, local]);
  return root;
}
