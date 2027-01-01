export const INITIAL_FEN =
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const PROMOTION_PIECES = ['q', 'r', 'b', 'n'];
const PIECE_SYMBOLS = {
  white: { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' },
  black: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' },
};

const OPPOSITE = { white: 'black', black: 'white' };

function normalizeColor(color) {
  if (color === 'w' || color === 'white') return 'white';
  if (color === 'b' || color === 'black') return 'black';
  return null;
}

function normalizePieceType(type) {
  const t = String(type || '').toLowerCase();
  if (t === 'king' || t === 'k') return 'k';
  if (t === 'queen' || t === 'q') return 'q';
  if (t === 'rook' || t === 'r') return 'r';
  if (t === 'bishop' || t === 'b') return 'b';
  if (t === 'knight' || t === 'n') return 'n';
  if (t === 'pawn' || t === 'p') return 'p';
  return null;
}

export function coordsToAlgebraic(row, col) {
  if (row < 0 || row > 7 || col < 0 || col > 7) return null;
  return `${FILES[col]}${8 - row}`;
}

export function algebraicToCoords(square) {
  if (typeof square !== 'string' || square.length !== 2) return null;
  const col = FILES.indexOf(square[0].toLowerCase());
  const rank = Number(square[1]);
  if (col < 0 || !Number.isInteger(rank) || rank < 1 || rank > 8) return null;
  return { row: 8 - rank, col };
}

function createEmptyBoard() {
  return Array.from({ length: 8 }, () => Array(8).fill(null));
}

function cloneBoard(board) {
  return board.map((row) =>
    row.map((cell) => (cell ? { type: cell.type, color: cell.color } : null))
  );
}

function cloneCastling(castling) {
  return {
    whiteKingside: Boolean(castling.whiteKingside),
    whiteQueenside: Boolean(castling.whiteQueenside),
    blackKingside: Boolean(castling.blackKingside),
    blackQueenside: Boolean(castling.blackQueenside),
  };
}

function castlingToFen(castling) {
  let out = '';
  if (castling.whiteKingside) out += 'K';
  if (castling.whiteQueenside) out += 'Q';
  if (castling.blackKingside) out += 'k';
  if (castling.blackQueenside) out += 'q';
  return out || '-';
}

export function parseFEN(fen) {
  if (typeof fen !== 'string') {
    throw new Error('Invalid FEN: expected string');
  }
  const parts = fen.trim().split(/\s+/);
  if (parts.length !== 6) {
    throw new Error('Invalid FEN: must have 6 fields');
  }

  const [placement, turnField, castlingField, epField, halfField, fullField] = parts;
  const ranks = placement.split('/');
  if (ranks.length !== 8) {
    throw new Error('Invalid FEN: must have 8 ranks');
  }

  const board = createEmptyBoard();
  let whiteKings = 0;
  let blackKings = 0;

  for (let r = 0; r < 8; r += 1) {
    let col = 0;
    for (const ch of ranks[r]) {
      if (ch >= '1' && ch <= '8') {
        col += Number(ch);
        if (col > 8) {
          throw new Error(`Invalid FEN: rank ${8 - r} overflows`);
        }
      } else {
        const color = ch === ch.toUpperCase() ? 'white' : 'black';
        const type = normalizePieceType(ch);
        if (!type || col >= 8) {
          throw new Error(`Invalid FEN: invalid piece '${ch}'`);
        }
        if (type === 'k') {
          if (color === 'white') whiteKings += 1;
          else blackKings += 1;
        }
        board[r][col] = { type, color };
        col += 1;
      }
    }
    if (col !== 8) {
      throw new Error(`Invalid FEN: rank ${8 - r} must have 8 squares`);
    }
  }

  if (whiteKings !== 1 || blackKings !== 1) {
    throw new Error('Invalid FEN: each side must have exactly one king');
  }

  const turn = turnField === 'w' ? 'white' : turnField === 'b' ? 'black' : null;
  if (!turn) {
    throw new Error('Invalid FEN: invalid side to move');
  }

  if (castlingField !== '-' && !/^[KQkq]{1,4}$/.test(castlingField)) {
    throw new Error('Invalid FEN: invalid castling rights');
  }
  const castling = {
    whiteKingside: castlingField.includes('K'),
    whiteQueenside: castlingField.includes('Q'),
    blackKingside: castlingField.includes('k'),
    blackQueenside: castlingField.includes('q'),
  };

  let epSquare = null;
  if (epField !== '-') {
    const coords = algebraicToCoords(epField);
    if (!coords) {
      throw new Error('Invalid FEN: invalid en passant square');
    }
    if (turn === 'white' && coords.row !== 2) {
      throw new Error('Invalid FEN: invalid en passant rank for white');
    }
    if (turn === 'black' && coords.row !== 5) {
      throw new Error('Invalid FEN: invalid en passant rank for black');
    }
    epSquare = coords;
  }

  if (!/^\d+$/.test(halfField) || !/^\d+$/.test(fullField)) {
    throw new Error('Invalid FEN: invalid move counters');
  }
  const halfmoveClock = Number(halfField);
  const fullmoveNumber = Number(fullField);
  if (fullmoveNumber < 1) {
    throw new Error('Invalid FEN: fullmove number must be >= 1');
  }

  return {
    board,
    turn,
    castling,
    epSquare,
    halfmoveClock,
    fullmoveNumber,
  };
}

export function serializeFEN(state) {
  const rows = state.board.map((row) => {
    let out = '';
    let empty = 0;
    for (let c = 0; c < 8; c += 1) {
      const piece = row[c];
      if (!piece) {
        empty += 1;
      } else {
        if (empty > 0) {
          out += String(empty);
          empty = 0;
        }
        const symbol =
          piece.color === 'white' ? piece.type.toUpperCase() : piece.type.toLowerCase();
        out += symbol;
      }
    }
    if (empty > 0) out += String(empty);
    return out;
  });

  const turnChar = state.turn === 'white' ? 'w' : 'b';
  const castlingStr = castlingToFen(state.castling);
  const epStr = state.epSquare
    ? coordsToAlgebraic(state.epSquare.row, state.epSquare.col)
    : '-';

  return `${rows.join('/')} ${turnChar} ${castlingStr} ${epStr} ${state.halfmoveClock} ${state.fullmoveNumber}`;
}

function findKing(board, color) {
  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const p = board[r][c];
      if (p && p.color === color && p.type === 'k') {
        return { row: r, col: c };
      }
    }
  }
  return null;
}

export function isSquareAttacked(board, row, col, byColor) {
  // Pawn attacks (independent of occupancy on target square)
  const pawnFromRow = byColor === 'white' ? row + 1 : row - 1;
  if (pawnFromRow >= 0 && pawnFromRow < 8) {
    for (const dc of [-1, 1]) {
      const c = col + dc;
      if (c >= 0 && c < 8) {
        const p = board[pawnFromRow][c];
        if (p && p.color === byColor && p.type === 'p') return true;
      }
    }
  }

  // Knight attacks
  const knightOffsets = [
    [-2, -1], [-2, 1], [-1, -2], [-1, 2],
    [1, -2], [1, 2], [2, -1], [2, 1],
  ];
  for (const [dr, dc] of knightOffsets) {
    const r = row + dr;
    const c = col + dc;
    if (r >= 0 && r < 8 && c >= 0 && c < 8) {
      const p = board[r][c];
      if (p && p.color === byColor && p.type === 'n') return true;
    }
  }

  // King adjacency attacks
  for (let dr = -1; dr <= 1; dr += 1) {
    for (let dc = -1; dc <= 1; dc += 1) {
      if (dr === 0 && dc === 0) continue;
      const r = row + dr;
      const c = col + dc;
      if (r >= 0 && r < 8 && c >= 0 && c < 8) {
        const p = board[r][c];
        if (p && p.color === byColor && p.type === 'k') return true;
      }
    }
  }

  // Orthogonal sliders (rook / queen)
  const orthoDirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  for (const [dr, dc] of orthoDirs) {
    let r = row + dr;
    let c = col + dc;
    while (r >= 0 && r < 8 && c >= 0 && c < 8) {
      const p = board[r][c];
      if (p) {
        if (p.color === byColor && (p.type === 'r' || p.type === 'q')) return true;
        break;
      }
      r += dr;
      c += dc;
    }
  }

  // Diagonal sliders (bishop / queen)
  const diagDirs = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  for (const [dr, dc] of diagDirs) {
    let r = row + dr;
    let c = col + dc;
    while (r >= 0 && r < 8 && c >= 0 && c < 8) {
      const p = board[r][c];
      if (p) {
        if (p.color === byColor && (p.type === 'b' || p.type === 'q')) return true;
        break;
      }
      r += dr;
      c += dc;
    }
  }

  return false;
}

function generatePseudoLegalMoves(state, filterSquare = null) {
  const { board, turn, castling, epSquare } = state;
  const enemy = OPPOSITE[turn];
  const moves = [];

  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      if (filterSquare && (filterSquare.row !== r || filterSquare.col !== c)) {
        continue;
      }
      const piece = board[r][c];
      if (!piece || piece.color !== turn) continue;

      if (piece.type === 'p') {
        const dir = turn === 'white' ? -1 : 1;
        const startRank = turn === 'white' ? 6 : 1;
        const promoRank = turn === 'white' ? 0 : 7;
        const nextRow = r + dir;

        if (nextRow >= 0 && nextRow < 8 && !board[nextRow][c]) {
          if (nextRow === promoRank) {
            for (const promo of PROMOTION_PIECES) {
              moves.push({
                from: { row: r, col: c },
                to: { row: nextRow, col: c },
                piece: piece.type,
                color: turn,
                promotion: promo,
                flags: 'p',
              });
            }
          } else {
            moves.push({
              from: { row: r, col: c },
              to: { row: nextRow, col: c },
              piece: piece.type,
              color: turn,
              flags: 'n',
            });

            const jumpRow = r + dir * 2;
            if (r === startRank && !board[jumpRow][c]) {
              moves.push({
                from: { row: r, col: c },
                to: { row: jumpRow, col: c },
                piece: piece.type,
                color: turn,
                flags: 'b',
              });
            }
          }
        }

        for (const dc of [-1, 1]) {
          const nc = c + dc;
          if (nextRow < 0 || nextRow >= 8 || nc < 0 || nc >= 8) continue;
          const target = board[nextRow][nc];
          if (target && target.color === enemy) {
            if (nextRow === promoRank) {
              for (const promo of PROMOTION_PIECES) {
                moves.push({
                  from: { row: r, col: c },
                  to: { row: nextRow, col: nc },
                  piece: piece.type,
                  color: turn,
                  captured: target.type,
                  promotion: promo,
                  flags: 'cp',
                });
              }
            } else {
              moves.push({
                from: { row: r, col: c },
                to: { row: nextRow, col: nc },
                piece: piece.type,
                color: turn,
                captured: target.type,
                flags: 'c',
              });
            }
          } else if (
            epSquare &&
            epSquare.row === nextRow &&
            epSquare.col === nc &&
            board[r][nc]?.type === 'p' &&
            board[r][nc]?.color === enemy
          ) {
            moves.push({
              from: { row: r, col: c },
              to: { row: nextRow, col: nc },
              piece: piece.type,
              color: turn,
              captured: 'p',
              epCaptureSquare: { row: r, col: nc },
              flags: 'e',
            });
          }
        }
      } else if (piece.type === 'n') {
        const offsets = [
          [-2, -1], [-2, 1], [-1, -2], [-1, 2],
          [1, -2], [1, 2], [2, -1], [2, 1],
        ];
        for (const [dr, dc] of offsets) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr >= 8 || nc < 0 || nc >= 8) continue;
          const target = board[nr][nc];
          if (!target || target.color === enemy) {
            moves.push({
              from: { row: r, col: c },
              to: { row: nr, col: nc },
              piece: piece.type,
              color: turn,
              captured: target ? target.type : undefined,
              flags: target ? 'c' : 'n',
            });
          }
        }
      } else if (piece.type === 'b' || piece.type === 'r' || piece.type === 'q') {
        const dirs = [];
        if (piece.type === 'b' || piece.type === 'q') {
          dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
        }
        if (piece.type === 'r' || piece.type === 'q') {
          dirs.push([-1, 0], [1, 0], [0, -1], [0, 1]);
        }
        for (const [dr, dc] of dirs) {
          let nr = r + dr;
          let nc = c + dc;
          while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
            const target = board[nr][nc];
            if (!target) {
              moves.push({
                from: { row: r, col: c },
                to: { row: nr, col: nc },
                piece: piece.type,
                color: turn,
                flags: 'n',
              });
            } else {
              if (target.color === enemy) {
                moves.push({
                  from: { row: r, col: c },
                  to: { row: nr, col: nc },
                  piece: piece.type,
                  color: turn,
                  captured: target.type,
                  flags: 'c',
                });
              }
              break;
            }
            nr += dr;
            nc += dc;
          }
        }
      } else if (piece.type === 'k') {
        for (let dr = -1; dr <= 1; dr += 1) {
          for (let dc = -1; dc <= 1; dc += 1) {
            if (dr === 0 && dc === 0) continue;
            const nr = r + dr;
            const nc = c + dc;
            if (nr < 0 || nr >= 8 || nc < 0 || nc >= 8) continue;
            const target = board[nr][nc];
            if (!target || target.color === enemy) {
              moves.push({
                from: { row: r, col: c },
                to: { row: nr, col: nc },
                piece: piece.type,
                color: turn,
                captured: target ? target.type : undefined,
                flags: target ? 'c' : 'n',
              });
            }
          }
        }

        // Castling
        const homeRow = turn === 'white' ? 7 : 0;
        if (r === homeRow && c === 4 && !isSquareAttacked(board, homeRow, 4, enemy)) {
          const canKingside =
            turn === 'white' ? castling.whiteKingside : castling.blackKingside;
          if (
            canKingside &&
            !board[homeRow][5] &&
            !board[homeRow][6] &&
            board[homeRow][7]?.type === 'r' &&
            board[homeRow][7]?.color === turn &&
            !isSquareAttacked(board, homeRow, 5, enemy) &&
            !isSquareAttacked(board, homeRow, 6, enemy)
          ) {
            moves.push({
              from: { row: homeRow, col: 4 },
              to: { row: homeRow, col: 6 },
              piece: 'k',
              color: turn,
              flags: 'k',
            });
          }

          const canQueenside =
            turn === 'white' ? castling.whiteQueenside : castling.blackQueenside;
          if (
            canQueenside &&
            !board[homeRow][1] &&
            !board[homeRow][2] &&
            !board[homeRow][3] &&
            board[homeRow][0]?.type === 'r' &&
            board[homeRow][0]?.color === turn &&
            !isSquareAttacked(board, homeRow, 3, enemy) &&
            !isSquareAttacked(board, homeRow, 2, enemy)
          ) {
            moves.push({
              from: { row: homeRow, col: 4 },
              to: { row: homeRow, col: 2 },
              piece: 'k',
              color: turn,
              flags: 'q',
            });
          }
        }
      }
    }
  }

  return moves;
}

function applyMoveToState(state, move) {
  const nextBoard = cloneBoard(state.board);
  const nextCastling = cloneCastling(state.castling);
  const movingPiece = nextBoard[move.from.row][move.from.col];
  const color = state.turn;
  const enemy = OPPOSITE[color];

  let capturedPiece = null;
  let nextEpSquare = null;

  nextBoard[move.from.row][move.from.col] = null;

  if (move.flags === 'e') {
    const epRow = move.epCaptureSquare ? move.epCaptureSquare.row : move.from.row;
    capturedPiece = nextBoard[epRow][move.to.col];
    nextBoard[epRow][move.to.col] = null;
    nextBoard[move.to.row][move.to.col] = movingPiece;
  } else if (move.flags === 'k') {
    nextBoard[move.to.row][move.to.col] = movingPiece;
    const rook = nextBoard[move.from.row][7];
    nextBoard[move.from.row][7] = null;
    nextBoard[move.from.row][5] = rook;
  } else if (move.flags === 'q') {
    nextBoard[move.to.row][move.to.col] = movingPiece;
    const rook = nextBoard[move.from.row][0];
    nextBoard[move.from.row][0] = null;
    nextBoard[move.from.row][3] = rook;
  } else {
    capturedPiece = nextBoard[move.to.row][move.to.col];
    nextBoard[move.to.row][move.to.col] = move.promotion
      ? { type: move.promotion, color }
      : movingPiece;
  }

  // Update castling rights
  if (movingPiece.type === 'k') {
    if (color === 'white') {
      nextCastling.whiteKingside = false;
      nextCastling.whiteQueenside = false;
    } else {
      nextCastling.blackKingside = false;
      nextCastling.blackQueenside = false;
    }
  }
  if (move.from.row === 7 && move.from.col === 7) nextCastling.whiteKingside = false;
  if (move.from.row === 7 && move.from.col === 0) nextCastling.whiteQueenside = false;
  if (move.from.row === 0 && move.from.col === 7) nextCastling.blackKingside = false;
  if (move.from.row === 0 && move.from.col === 0) nextCastling.blackQueenside = false;

  if (move.to.row === 7 && move.to.col === 7) nextCastling.whiteKingside = false;
  if (move.to.row === 7 && move.to.col === 0) nextCastling.whiteQueenside = false;
  if (move.to.row === 0 && move.to.col === 7) nextCastling.blackKingside = false;
  if (move.to.row === 0 && move.to.col === 0) nextCastling.blackQueenside = false;

  if (move.flags === 'b') {
    nextEpSquare = { row: (move.from.row + move.to.row) / 2, col: move.from.col };
  }

  const nextHalfmove =
    movingPiece.type === 'p' || capturedPiece ? 0 : state.halfmoveClock + 1;
  const nextFullmove = color === 'black' ? state.fullmoveNumber + 1 : state.fullmoveNumber;

  return {
    board: nextBoard,
    turn: enemy,
    castling: nextCastling,
    epSquare: nextEpSquare,
    halfmoveClock: nextHalfmove,
    fullmoveNumber: nextFullmove,
    capturedPiece,
  };
}

export function getLegalMoves(state, filterSquare = null) {
  const pseudo = generatePseudoLegalMoves(state, filterSquare);
  const legal = [];

  for (const move of pseudo) {
    const next = applyMoveToState(state, move);
    const kingPos = findKing(next.board, state.turn);
    if (!kingPos) continue;
    if (!isSquareAttacked(next.board, kingPos.row, kingPos.col, OPPOSITE[state.turn])) {
      legal.push(move);
    }
  }

  return legal;
}

function getRepetitionKey(state) {
  const tempState = { ...state, turn: state.turn };
  const fenParts = serializeFEN(tempState).split(' ');
  let epKey = '-';
  if (state.epSquare) {
    const hasLegalEp = getLegalMoves(state).some(
      (m) =>
        m.flags === 'e' &&
        m.to.row === state.epSquare.row &&
        m.to.col === state.epSquare.col
    );
    if (hasLegalEp) {
      epKey = coordsToAlgebraic(state.epSquare.row, state.epSquare.col);
    }
  }
  return `${fenParts[0]} ${fenParts[1]} ${fenParts[2]} ${epKey}`;
}

export function isDeadPosition(board) {
  const pieces = [];
  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const p = board[r][c];
      if (p) pieces.push({ ...p, row: r, col: c, squareColor: (r + c) % 2 });
    }
  }

  const nonKings = pieces.filter((p) => p.type !== 'k');
  if (nonKings.length === 0) return true;
  if (nonKings.length === 1 && (nonKings[0].type === 'b' || nonKings[0].type === 'n')) {
    return true;
  }
  if (nonKings.every((p) => p.type === 'b')) {
    const colors = new Set(nonKings.map((p) => p.squareColor));
    return colors.size === 1;
  }
  return false;
}

function formatSAN(state, move, nextState, allLegalMoves) {
  const dest = coordsToAlgebraic(move.to.row, move.to.col);
  const isCapture = Boolean(move.captured) || move.flags === 'e';
  let san = '';

  if (move.flags === 'k' || move.flags === 'q') {
    san = move.flags === 'k' ? 'O-O' : 'O-O-O';
  } else if (move.piece === 'p') {
    if (isCapture) san += `${FILES[move.from.col]}x`;
    san += dest;
    if (move.promotion) san += `=${move.promotion.toUpperCase()}`;
  } else {
    san += move.piece.toUpperCase();
    const peers = allLegalMoves.filter(
      (m) =>
        m.piece === move.piece &&
        m.to.row === move.to.row &&
        m.to.col === move.to.col &&
        (m.from.row !== move.from.row || m.from.col !== move.from.col)
    );
    if (peers.length > 0) {
      const sameFile = peers.some((m) => m.from.col === move.from.col);
      const sameRank = peers.some((m) => m.from.row === move.from.row);
      if (!sameFile) san += FILES[move.from.col];
      else if (!sameRank) san += String(8 - move.from.row);
      else san += coordsToAlgebraic(move.from.row, move.from.col);
    }
    if (isCapture) san += 'x';
    san += dest;
  }

  const nextKing = findKing(nextState.board, nextState.turn);
  const inCheck =
    nextKing && isSquareAttacked(nextState.board, nextKing.row, nextKing.col, state.turn);
  if (inCheck) {
    const nextLegal = getLegalMoves(nextState);
    san += nextLegal.length === 0 ? '#' : '+';
  }
  return san;
}

export class ChessEngine {
  constructor(fen = INITIAL_FEN) {
    this.reset(fen);
  }

  reset(fen = INITIAL_FEN) {
    const parsed = parseFEN(fen);
    this.state = {
      ...parsed,
      terminal: null, // { type, winner, reason, claimed }
      claimedDraw: null,
    };
    this.history = [];
    this.repetitionCounts = new Map();
    const key = getRepetitionKey(this.state);
    this.repetitionCounts.set(key, 1);
    const king = findKing(this.state.board, this.state.turn);
    const check = isSquareAttacked(this.state.board, king.row, king.col, OPPOSITE[this.state.turn]);
    if (getLegalMoves(this.state).length === 0) {
      this.state.terminal = check
        ? { type: 'checkmate', winner: OPPOSITE[this.state.turn], reason: 'checkmate' }
        : { type: 'stalemate', winner: 'draw', reason: 'stalemate' };
    } else if (this.state.halfmoveClock >= 150) {
      this.state.terminal = { type: 'seventy_five_move_rule', winner: 'draw', reason: 'seventy_five_move_rule' };
    } else if (isDeadPosition(this.state.board)) {
      this.state.terminal = { type: 'dead_position', winner: 'draw', reason: 'dead_position' };
    }
  }

  getBoard() {
    return this.state.board.map((row) =>
      row.map((cell) =>
        cell
          ? {
              type: cell.type,
              color: cell.color,
              symbol: PIECE_SYMBOLS[cell.color][cell.type],
            }
          : null
      )
    );
  }

  getTurn() {
    return this.state.turn;
  }

  getFen() {
    return serializeFEN(this.state);
  }

  getHistory() {
    return this.history.map(record => {
      const entry = { ...record };
      delete entry._snapshot;
      return entry;
    });
  }

  getKingSquare(color) {
    const pos = findKing(this.state.board, normalizeColor(color) || this.state.turn);
    return pos ? coordsToAlgebraic(pos.row, pos.col) : null;
  }

  getLegalMoves(squareOrCoords = null) {
    if (this.state.terminal) return [];
    let coords = null;
    if (typeof squareOrCoords === 'string') {
      coords = algebraicToCoords(squareOrCoords);
    } else if (
      squareOrCoords &&
      typeof squareOrCoords.row === 'number' &&
      typeof squareOrCoords.col === 'number'
    ) {
      coords = squareOrCoords;
    }
    return getLegalMoves(this.state, coords);
  }

  getStatus() {
    const kingPos = findKing(this.state.board, this.state.turn);
    const inCheck = Boolean(
      kingPos &&
        isSquareAttacked(
          this.state.board,
          kingPos.row,
          kingPos.col,
          OPPOSITE[this.state.turn]
        )
    );
    const legal = this.state.terminal ? [] : getLegalMoves(this.state);
    const key = getRepetitionKey(this.state);
    const repetitionCount = this.repetitionCounts.get(key) || 1;

    const canClaimThreefold = !this.state.terminal && repetitionCount >= 3;
    const canClaimFiftyMove = !this.state.terminal && this.state.halfmoveClock >= 100;

    return {
      turn: this.state.turn,
      isCheck: inCheck,
      isCheckmate: this.state.terminal?.type === 'checkmate',
      isStalemate: this.state.terminal?.type === 'stalemate',
      isDraw: Boolean(this.state.terminal && this.state.terminal.winner === 'draw'),
      drawReason: this.state.terminal?.reason || '',
      terminal: this.state.terminal ? { ...this.state.terminal } : null,
      legalMoveCount: legal.length,
      repetitionCount,
      canClaimThreefold,
      canClaimFiftyMove,
      halfmoveClock: this.state.halfmoveClock,
      fullmoveNumber: this.state.fullmoveNumber,
    };
  }

  makeMove(moveInput) {
    if (this.state.terminal) {
      return { ok: false, error: 'Game is already over' };
    }

    if (!moveInput || typeof moveInput !== 'object') return { ok: false, error: 'Invalid move' };
    const from =
      typeof moveInput.from === 'string'
        ? algebraicToCoords(moveInput.from)
        : moveInput.from;
    const to =
      typeof moveInput.to === 'string'
        ? algebraicToCoords(moveInput.to)
        : moveInput.to;
    const promotion = moveInput.promotion
      ? normalizePieceType(moveInput.promotion)
      : undefined;

    if (moveInput.promotion && !PROMOTION_PIECES.includes(promotion)) {
      return { ok: false, error: 'Invalid promotion' };
    }

    if (!from || !to) {
      return { ok: false, error: 'Invalid square coordinates' };
    }

    const allLegal = getLegalMoves(this.state);
    const candidate = allLegal.find(
      (m) =>
        m.from.row === from.row &&
        m.from.col === from.col &&
        m.to.row === to.row &&
        m.to.col === to.col &&
        (!m.promotion || m.promotion === (promotion || 'q'))
    );

    if (!candidate) {
      return { ok: false, error: 'Illegal move' };
    }

    const previousSnapshot = {
      state: {
        ...this.state,
        board: cloneBoard(this.state.board),
        castling: cloneCastling(this.state.castling),
        epSquare: this.state.epSquare ? { ...this.state.epSquare } : null,
        terminal: this.state.terminal ? { ...this.state.terminal } : null,
      },
      repetitionCounts: new Map(this.repetitionCounts),
    };

    const applied = applyMoveToState(this.state, candidate);
    const nextState = {
      board: applied.board,
      turn: applied.turn,
      castling: applied.castling,
      epSquare: applied.epSquare,
      halfmoveClock: applied.halfmoveClock,
      fullmoveNumber: applied.fullmoveNumber,
      terminal: null,
      claimedDraw: null,
    };

    const san = formatSAN(this.state, candidate, nextState, allLegal);
    const uci = `${coordsToAlgebraic(candidate.from.row, candidate.from.col)}${coordsToAlgebraic(candidate.to.row, candidate.to.col)}${candidate.promotion || ''}`;

    const nextKey = getRepetitionKey(nextState);
    const nextRepCount = (this.repetitionCounts.get(nextKey) || 0) + 1;
    this.repetitionCounts.set(nextKey, nextRepCount);

    const nextKing = findKing(nextState.board, nextState.turn);
    const nextInCheck = Boolean(
      nextKing &&
        isSquareAttacked(nextState.board, nextKing.row, nextKing.col, this.state.turn)
    );
    const nextLegal = getLegalMoves(nextState);

    if (nextLegal.length === 0) {
      if (nextInCheck) {
        nextState.terminal = {
          type: 'checkmate',
          winner: this.state.turn,
          reason: 'checkmate',
        };
      } else {
        nextState.terminal = {
          type: 'stalemate',
          winner: 'draw',
          reason: 'stalemate',
        };
      }
    } else if (nextRepCount >= 5) {
      nextState.terminal = {
        type: 'fivefold_repetition',
        winner: 'draw',
        reason: 'fivefold_repetition',
      };
    } else if (nextState.halfmoveClock >= 150) {
      nextState.terminal = {
        type: 'seventy_five_move_rule',
        winner: 'draw',
        reason: 'seventy_five_move_rule',
      };
    } else if (isDeadPosition(nextState.board)) {
      nextState.terminal = {
        type: 'dead_position',
        winner: 'draw',
        reason: 'dead_position',
      };
    }

    this.state = nextState;
    const record = {
      from: coordsToAlgebraic(candidate.from.row, candidate.from.col),
      to: coordsToAlgebraic(candidate.to.row, candidate.to.col),
      piece: candidate.piece,
      color: candidate.color,
      captured: applied.capturedPiece?.type || null,
      promotion: candidate.promotion || null,
      flags: candidate.flags,
      san,
      uci,
      fen: serializeFEN(this.state),
      _snapshot: previousSnapshot,
    };
    this.history.push(record);

    return {
      ok: true,
      san,
      uci,
      from: record.from,
      to: record.to,
      promotion: record.promotion,
      flags: candidate.flags,
      terminal: this.state.terminal,
    };
  }

  undo() {
    const last = this.history.pop();
    if (!last || !last._snapshot) return false;
    this.state = last._snapshot.state;
    this.repetitionCounts = last._snapshot.repetitionCounts;
    return true;
  }

  resign(color) {
    if (this.state.terminal) return false;
    const loser = normalizeColor(color) || this.state.turn;
    this.state.terminal = {
      type: 'resignation',
      winner: OPPOSITE[loser],
      reason: 'resignation',
    };
    return true;
  }

  agreeDraw() {
    if (this.state.terminal) return false;
    this.state.terminal = {
      type: 'agreement',
      winner: 'draw',
      reason: 'agreement',
    };
    return true;
  }

  claimThreefoldRepetition() {
    if (this.state.terminal) return false;
    const status = this.getStatus();
    if (!status.canClaimThreefold) return false;
    this.state.terminal = {
      type: 'threefold_repetition',
      winner: 'draw',
      reason: 'threefold_repetition',
      claimed: true,
    };
    return true;
  }

  claimFiftyMoveDraw() {
    if (this.state.terminal) return false;
    const status = this.getStatus();
    if (!status.canClaimFiftyMove) return false;
    this.state.terminal = {
      type: 'fifty_move_rule',
      winner: 'draw',
      reason: 'fifty_move_rule',
      claimed: true,
    };
    return true;
  }

  getDrawClaimOptions() {
    if (this.state.terminal) return [];
    const options = [];
    const status = this.getStatus();
    if (status.canClaimThreefold) options.push({ action: 'threefold' });
    if (status.canClaimFiftyMove) options.push({ action: 'fifty' });
    const repetitionPossible = [...this.repetitionCounts.values()].some(count => count >= 2);
    if (!repetitionPossible && this.state.halfmoveClock < 99) return options;
    for (const move of this.getLegalMoves()) {
      const intended = {
        from: coordsToAlgebraic(move.from.row, move.from.col),
        to: coordsToAlgebraic(move.to.row, move.to.col),
        promotion: move.promotion,
      };
      if (!this.makeMove(intended).ok) continue;
      const next = this.getStatus();
      this.undo();
      if (repetitionPossible && next.repetitionCount >= 3) options.push({ action: 'threefold', intended });
      if (next.halfmoveClock >= 100) options.push({ action: 'fifty', intended });
    }
    return options;
  }

  claimWithIntendedMove(action, intended) {
    if (this.state.terminal || !['threefold', 'fifty'].includes(action) || !intended) return false;
    const result = this.makeMove(intended);
    if (!result.ok) return false;
    const status = this.getStatus();
    const valid = action === 'threefold' ? status.repetitionCount >= 3 : status.halfmoveClock >= 100;
    this.undo();
    if (!valid) return false;
    const reason = action === 'threefold' ? 'threefold_repetition' : 'fifty_move_rule';
    this.state.terminal = { type: reason, winner: 'draw', reason, claimed: true,
      intendedMove: { from: result.from, to: result.to, promotion: result.promotion } };
    return true;
  }
}

export function createChessGame(fen = INITIAL_FEN) {
  return new ChessEngine(fen);
}

export function runPerft(fen = INITIAL_FEN, depth = 1) {
  if (!Number.isInteger(depth) || depth < 0) throw new Error('Invalid perft depth');
  function dfs(state, d) {
    if (d === 0) return 1;
    const moves = getLegalMoves(state);
    if (d === 1) return moves.length;
    let total = 0;
    for (const move of moves) {
      total += dfs(applyMoveToState(state, move), d - 1);
    }
    return total;
  }
  return dfs(parseFEN(fen), depth);
}
