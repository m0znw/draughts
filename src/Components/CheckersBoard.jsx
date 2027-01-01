import { displaySquare } from './boardPresentation';
import React, { useMemo } from 'react';
import { motion as Motion, useReducedMotion } from 'framer-motion';
import CheckersPiece from './CheckersPiece';
import { MovingPiece, useBoardTurn } from './BoardEffects';
import { useInvalidSquare } from './useInvalidSquare';
import { coordKey, createInitialBoard } from '../logic/gameHelpers';
import './CheckersBoard.css';
import { useI18n } from '../platform/i18n/i18n';

const BOARD_SIZE = 8;

const CheckersBoard = ({
  board,
  activeTurn = 'white',
  ariaLabel = 'Checkers board',
  isInteractive = false,
  selectedSquare = null,
  legalMoves = [],
  lockedPiece = null,
  orientation = 'white-bottom',
  onSquareClick,
  local = false,
  lastMove = null,
  movement = null,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [invalid, showInvalid] = useInvalidSquare();
  const { t } = useI18n();
  const boardRef = useBoardTurn(orientation, local);
  const isFlipped = orientation === 'black-bottom';

  const matrix = useMemo(() => {
    if (Array.isArray(board) && board.length === BOARD_SIZE) {
      return board;
    }
    return createInitialBoard();
  }, [board]);

  const legalMoveMap = useMemo(() => {
    const map = new Map();
    for (const move of legalMoves || []) {
      map.set(coordKey(move.to.row, move.to.col), move);
    }
    return map;
  }, [legalMoves]);

  const captureTargetKeys = useMemo(() => {
    const set = new Set();
    for (const move of legalMoves || []) {
      if (!move.isCapture) continue;
      for (const cap of move.captures || []) {
        set.add(coordKey(cap.row, cap.col));
      }
    }
    return set;
  }, [legalMoves]);

  const cells = useMemo(() => {
    const list = [];
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      const rowData = matrix[row] || [];
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const isDark = (row + col) % 2 === 1;
        const piece = isDark ? rowData[col] || null : null;
        const key = coordKey(row, col);
        const legalMove = legalMoveMap.get(key) || null;
        const isSelected =
          Boolean(selectedSquare) &&
          selectedSquare.row === row &&
          selectedSquare.col === col;
        const isLocked =
          Boolean(lockedPiece) &&
          lockedPiece.row === row &&
          lockedPiece.col === col;
        const isCaptureTarget = captureTargetKeys.has(key);

        const { row: displayRow, col: displayCol } = displaySquare(row, col, isFlipped);

        list.push({
          key,
          row,
          col,
          displayRow,
          displayCol,
          isDark,
          piece,
          legalMove,
          isSelected,
          isLocked,
          isCaptureTarget,
        });
      }
    }
    return list;
  }, [matrix, legalMoveMap, selectedSquare, lockedPiece, captureTargetKeys, isFlipped]);

  return (
    <Motion.div
      ref={boardRef}
      className="checkers-board"
      data-orientation={orientation}
      data-local={local || undefined}
      role="region"
      aria-label={ariaLabel}
      initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.985 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
    >
      <div className="checkers-board__bevel" aria-hidden="true" />

      <div
        className="checkers-board__grid"
        role="group"
        aria-label={ariaLabel}
      >
        {cells.map(
          ({
            key,
            row,
            col,
            displayRow,
            displayCol,
            isDark,
            piece,
            legalMove,
            isSelected,
            isLocked,
            isCaptureTarget,
          }) => {
            const canSelectOwnPiece =
              isInteractive &&
              piece &&
              piece.color === activeTurn &&
              (!lockedPiece || isLocked);

            return (
              <div
                key={key}
                role={isInteractive && isDark ? 'button' : undefined}
                aria-label={t('squareDescription', { row: row + 1, col: col + 1,
                  shade: t(isDark ? 'darkSquare' : 'lightSquare') }) +
                  (piece ? ', ' + t('pieceDescription', { color: t(piece.color), piece: t(piece.isKing ? 'kingPiece' : 'piece') }) : '')}
                tabIndex={isInteractive && isDark ? 0 : undefined}
                aria-pressed={isInteractive && isDark ? isSelected : undefined}
                onKeyDown={isInteractive && isDark ? (event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    if (selectedSquare && !legalMove && !canSelectOwnPiece) showInvalid(key);
                    onSquareClick?.({ row, col, piece, legalMove });
                  }
                } : undefined}
                style={{
                  gridRowStart: displayRow + 1,
                  gridColumnStart: displayCol + 1,
                }}
                className={[
                  'checkers-board__cell',
                  isDark ? 'checkers-board__cell--dark' : 'checkers-board__cell--light',
                  isSelected ? 'checkers-board__cell--selected' : '',
                  legalMove ? 'checkers-board__cell--legal' : '',
                  legalMove?.isCapture ? 'checkers-board__cell--capture-dest' : '',
                  isCaptureTarget ? 'checkers-board__cell--capture-source' : '',
                  lastMove && ((lastMove.from.row === row && lastMove.from.col === col) ||
                    (lastMove.to.row === row && lastMove.to.col === col)) ? 'board-cell--last' : '',
                  lastMove?.captures?.length && lastMove.to.row === row && lastMove.to.col === col
                    ? 'board-cell--capture' : '',
                  invalid === key ? 'board-cell--invalid' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={
                  onSquareClick && isDark
                    ? () => {
                        if (isInteractive && selectedSquare && !legalMove && !canSelectOwnPiece) showInvalid(key);
                        onSquareClick({ row, col, piece, legalMove });
                      }
                    : isInteractive && selectedSquare && !isDark ? () => showInvalid(key) : undefined
                }
              >
                {legalMove && <span className={'board-move-hint' + (legalMove.isCapture ? ' board-move-hint--capture' : '')} aria-hidden="true" />}
                {piece && <MovingPiece
                  move={lastMove ? (movement?.to.row === lastMove.to.row && movement?.to.col === lastMove.to.col
                    ? movement : { ...lastMove, id: lastMove.from.row + ':' + lastMove.from.col + ':' + lastMove.to.row + ':' + lastMove.to.col }) : null}
                  row={row} col={col} flipped={isFlipped}>
                  <CheckersPiece color={piece.color} isKing={Boolean(piece.isKing)} row={row} col={col}
                    isSelected={isSelected} isCaptureTarget={isCaptureTarget} isInteractive={Boolean(canSelectOwnPiece)} />
                </MovingPiece>}
              </div>
            );
          }
        )}
      </div>
    </Motion.div>
  );
};

export default CheckersBoard;
