export const BOARD_SIZE = 8;

export const DIRECTIONS = Object.freeze([
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
]);

export const isInsideBoard = (row, col) =>
  Number.isInteger(row) &&
  Number.isInteger(col) &&
  row >= 0 &&
  row < BOARD_SIZE &&
  col >= 0 &&
  col < BOARD_SIZE;

export const isDarkSquare = (row, col) =>
  isInsideBoard(row, col) && (row + col) % 2 === 1;

export const getOpponentColor = (color) =>
  color === 'white' ? 'black' : 'white';

export const isPromotionRow = (color, row) =>
  color === 'white' ? row === 0 : row === BOARD_SIZE - 1;

export const coordKey = (row, col) => `${row},${col}`;

export const clonePiece = (piece) =>
  piece
    ? {
        color: piece.color,
        isKing: Boolean(piece.isKing),
      }
    : null;

export const cloneBoard = (board) =>
  board.map((row) => row.map((cell) => clonePiece(cell)));

export const createInitialBoard = () =>
  Array.from({ length: BOARD_SIZE }, (_, row) =>
    Array.from({ length: BOARD_SIZE }, (_, col) => {
      if (!isDarkSquare(row, col)) return null;
      if (row < 3) return { color: 'black', isKing: false };
      if (row > 4) return { color: 'white', isKing: false };
      return null;
    })
  );

export const countPiecesByColor = (board) => {
  let white = 0;
  let black = 0;

  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      const piece = board[row]?.[col];
      if (!piece) continue;
      if (piece.color === 'white') white += 1;
      else if (piece.color === 'black') black += 1;
    }
  }

  return { white, black };
};

export const serializePositionKey = (board, activeTurn) => {
  const rows = [];
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    let line = '';
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      const piece = board[row]?.[col];
      if (!piece) {
        line += '.';
      } else if (piece.color === 'white') {
        line += piece.isKing ? 'W' : 'w';
      } else {
        line += piece.isKing ? 'B' : 'b';
      }
    }
    rows.push(line);
  }
  return `${activeTurn}|${rows.join('/')}`;
};