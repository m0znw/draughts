import { algebraicSquare, chessMoveEffects } from '../../../Components/boardPresentation';
import ChessPiece from './ChessPiece';
import { MovingPiece, useBoardTurn } from '../../../Components/BoardEffects';
import { useInvalidSquare } from '../../../Components/useInvalidSquare';
import './ChessBoard.css';
import { useI18n } from '../../../platform/i18n/i18n';

const files = 'ABCDEFGH'.split('');
const pieceKeys = { p: 'pawn', r: 'rook', n: 'knight', b: 'bishop', q: 'queen', k: 'king' };

export default function ChessBoard({
  board, orientation = 'white-bottom', ariaLabel = 'Chess board', selectedSquare = null,
  legalMoves = [], interactive = false, onSquareClick, local = false, history = [], status = {},
}) {
  const { t } = useI18n();
  const [invalid, showInvalid] = useInvalidSquare();
  const boardRef = useBoardTurn(orientation, local);
  const flipped = orientation === 'black-bottom';
  const displayFiles = flipped ? [...files].reverse() : files;
  const ranks = Array.from({ length: 8 }, (_, i) => flipped ? i + 1 : 8 - i);
  const last = history.at(-1);
  const { move, rookMove, departure } = chessMoveEffects(last, history.length);
  const castle = Boolean(rookMove);
  const selectedCoords = algebraicSquare(selectedSquare);
  const selectedColor = selectedCoords ? board?.[selectedCoords.row]?.[selectedCoords.col]?.color : null;

  return (
    <div ref={boardRef} className={'chess-board' + (status.isCheckmate ? ' board--mate' : '')}
      data-local={local || undefined} data-orientation={orientation}
      role="region" aria-label={ariaLabel === 'Chess board' ? t('chessBoardName') : ariaLabel}>
      <div className="chess-board__ranks" aria-hidden="true">
        {ranks.map(rank => <span key={rank}>{rank}</span>)}
      </div>
      <div className="chess-board__grid">
        {ranks.map(rank => displayFiles.map(file => {
          const row = 8 - rank;
          const col = files.indexOf(file);
          const piece = board?.[row]?.[col];
          const dark = (row + col) % 2 === 1;
          const square = file.toLowerCase() + rank;
          const selected = selectedSquare === square;
          const legal = legalMoves.some(m => m.to.row === row && m.to.col === col);
          const lastSquare = last && (last.from === square || last.to === square ||
            (castle && (rookMove.from.row === row && (rookMove.from.col === col || rookMove.to.col === col))));
          const enPassantSquare = departure?.row === row && departure?.col === col;
          const check = status.isCheck && piece?.type === 'k' && piece.color === status.turn;
          const moving = rookMove && rookMove.to.row === row && rookMove.to.col === col ? rookMove : move;
          return (
            <button key={square} type="button"
              className={['chess-board__cell', 'chess-board__cell--' + (dark ? 'dark' : 'light'),
                selected && 'chess-board__cell--selected', legal && 'chess-board__cell--legal',
                lastSquare && 'board-cell--last', check && 'board-cell--check',
                check && status.isCheckmate && 'board-cell--mate',
                last?.to === square && last.captured && 'board-cell--capture',
                enPassantSquare && 'board-cell--departure',
                invalid === square && 'board-cell--invalid'].filter(Boolean).join(' ')}
              aria-label={square + ', ' + (piece ? t('pieceDescription', { color: t(piece.color), piece: t(pieceKeys[piece.type] || piece.type) }) : t('empty')) + (legal ? ', ' + t('legalDestination') : '')}
              aria-pressed={selected} data-square={file + rank} disabled={!interactive}
              onClick={() => {
                if (selected && !legal && piece?.color !== selectedColor) showInvalid(square);
                onSquareClick?.(square);
              }}>
              {piece && <MovingPiece move={moving} row={row} col={col} flipped={flipped}>
                <span className={last?.to === square && last.promotion ? 'board-promotion' : ''}>
                  <ChessPiece piece={piece} />
                </span>
              </MovingPiece>}
              {legal && <span className={'board-move-hint' + (piece ? ' board-move-hint--capture' : '')} aria-hidden="true" />}
            </button>
          );
        }))}
      </div>
      <div className="chess-board__files" aria-hidden="true">
        {displayFiles.map(file => <span key={file}>{file}</span>)}
      </div>
    </div>
  );
}
