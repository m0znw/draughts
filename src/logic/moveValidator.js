import {
  BOARD_SIZE,
  DIRECTIONS,
  coordKey,
  getOpponentColor,
  isDarkSquare,
  isInsideBoard,
  isPromotionRow,
} from './gameHelpers.js';

const getRegularCaptureMoves = (board, row, col, piece, excludedKeys) => {
  const moves = [];
  const opponent = getOpponentColor(piece.color);

  for (const [dRow, dCol] of DIRECTIONS) {
    const midRow = row + dRow;
    const midCol = col + dCol;
    const landRow = row + dRow * 2;
    const landCol = col + dCol * 2;

    if (!isInsideBoard(midRow, midCol) || !isInsideBoard(landRow, landCol)) {
      continue;
    }

    const midKey = coordKey(midRow, midCol);
    if (excludedKeys.has(midKey)) continue;

    const midPiece = board[midRow][midCol];
    if (!midPiece || midPiece.color !== opponent) continue;
    if (board[landRow][landCol] !== null) continue;

    const promotesOnLanding = isPromotionRow(piece.color, landRow);
    moves.push({
      from: { row, col },
      to: { row: landRow, col: landCol },
      captures: [{ row: midRow, col: midCol, color: midPiece.color }],
      isCapture: true,
      promotesOnLanding,
    });
  }

  return moves;
};

const getKingCaptureMoves = (board, row, col, piece, excludedKeys) => {
  const moves = [];
  const opponent = getOpponentColor(piece.color);

  for (const [dRow, dCol] of DIRECTIONS) {
    let curRow = row + dRow;
    let curCol = col + dCol;

    while (isInsideBoard(curRow, curCol) && board[curRow][curCol] === null) {
      curRow += dRow;
      curCol += dCol;
    }

    if (!isInsideBoard(curRow, curCol)) continue;

    const targetPiece = board[curRow][curCol];
    const targetKey = coordKey(curRow, curCol);
    if (!targetPiece || targetPiece.color !== opponent || excludedKeys.has(targetKey)) {
      continue;
    }

    let landRow = curRow + dRow;
    let landCol = curCol + dCol;

    while (isInsideBoard(landRow, landCol) && board[landRow][landCol] === null) {
      moves.push({
        from: { row, col },
        to: { row: landRow, col: landCol },
        captures: [{ row: curRow, col: curCol, color: targetPiece.color }],
        isCapture: true,
        promotesOnLanding: false,
      });
      landRow += dRow;
      landCol += dCol;
    }
  }

  return moves;
};

export const getCapturesForSquare = (
  board,
  row,
  col,
  excludedCaptureCoords = []
) => {
  if (!isDarkSquare(row, col)) return [];
  const piece = board[row]?.[col];
  if (!piece) return [];

  const excludedKeys = new Set(
    excludedCaptureCoords.map((coord) => coordKey(coord.row, coord.col))
  );

  return piece.isKing
    ? getKingCaptureMoves(board, row, col, piece, excludedKeys)
    : getRegularCaptureMoves(board, row, col, piece, excludedKeys);
};

export const getQuietMovesForSquare = (board, row, col) => {
  if (!isDarkSquare(row, col)) return [];
  const piece = board[row]?.[col];
  if (!piece) return [];

  const moves = [];

  if (piece.isKing) {
    for (const [dRow, dCol] of DIRECTIONS) {
      let nextRow = row + dRow;
      let nextCol = col + dCol;
      while (isInsideBoard(nextRow, nextCol) && board[nextRow][nextCol] === null) {
        moves.push({
          from: { row, col },
          to: { row: nextRow, col: nextCol },
          captures: [],
          isCapture: false,
          promotesOnLanding: false,
        });
        nextRow += dRow;
        nextCol += dCol;
      }
    }
    return moves;
  }

  const forwardDir = piece.color === 'white' ? -1 : 1;
  for (const dCol of [-1, 1]) {
    const nextRow = row + forwardDir;
    const nextCol = col + dCol;
    if (isInsideBoard(nextRow, nextCol) && board[nextRow][nextCol] === null) {
      moves.push({
        from: { row, col },
        to: { row: nextRow, col: nextCol },
        captures: [],
        isCapture: false,
        promotesOnLanding: isPromotionRow(piece.color, nextRow),
      });
    }
  }

  return moves;
};

export const getAllLegalMovesForPlayer = (
  board,
  color,
  captureChain = null
) => {
  if (captureChain?.lockedPiece) {
    const { row, col } = captureChain.lockedPiece;
    return getCapturesForSquare(board, row, col, captureChain.capturedCoords || []);
  }

  const captureMoves = [];
  const quietMoves = [];

  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      const piece = board[row]?.[col];
      if (!piece || piece.color !== color) continue;

      const pieceCaptures = getCapturesForSquare(board, row, col, []);
      if (pieceCaptures.length > 0) {
        captureMoves.push(...pieceCaptures);
      } else {
        quietMoves.push(...getQuietMovesForSquare(board, row, col));
      }
    }
  }

  return captureMoves.length > 0 ? captureMoves : quietMoves;
};

export const getLegalMovesForSquare = (
  board,
  color,
  row,
  col,
  captureChain = null
) => {
  const allLegal = getAllLegalMovesForPlayer(board, color, captureChain);
  return allLegal.filter(
    (move) => move.from.row === row && move.from.col === col
  );
};

export const hasAnyCaptureAvailable = (board, color) => {
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      const piece = board[row]?.[col];
      if (!piece || piece.color !== color) continue;
      if (getCapturesForSquare(board, row, col, []).length > 0) {
        return true;
      }
    }
  }
  return false;
};

export const checkThreefoldRepetition = (positionHistory, currentKey) => {
  let occurrences = 0;
  for (const key of positionHistory) {
    if (key === currentKey) {
      occurrences += 1;
      if (occurrences >= 3) return true;
    }
  }
  return false;
};