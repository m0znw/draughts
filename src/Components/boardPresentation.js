export function orientationToken(turn, ply) {
  return turn + ':' + ply;
}

export function localBottom(turn, ply, override) {
  return override === orientationToken(turn, ply) ? (turn === 'white' ? 'black' : 'white') : turn;
}

export function boardBottom(turn, ply, fixedBottom, preference) {
  if (preference.frozenBottom) return preference.frozenBottom;
  if (fixedBottom) {
    return preference.override === 'fixed'
      ? (fixedBottom === 'white' ? 'black' : 'white') : fixedBottom;
  }
  return localBottom(turn, ply, preference.override);
}

export function toggleBoardFlip(turn, ply, fixedBottom, preference) {
  const bottom = boardBottom(turn, ply, fixedBottom, preference);
  if (!preference.frozenBottom) return { ...preference, frozenBottom: bottom };
  return {
    frozenBottom: null,
    override: bottom === (fixedBottom ?? turn) ? null : fixedBottom ? 'fixed' : orientationToken(turn, ply),
  };
}

export function rotateBoard(turn, ply, fixedBottom, preference) {
  if (preference.frozenBottom) return preference;
  const bottom = boardBottom(turn, ply, fixedBottom, preference);
  return {
    ...preference,
    override: bottom === (fixedBottom ?? turn) ? (fixedBottom ? 'fixed' : orientationToken(turn, ply)) : null,
  };
}

export function displaySquare(row, col, flipped) {
  return flipped ? { row: 7 - row, col: 7 - col } : { row, col };
}

export function algebraicSquare(square) {
  if (!square) return null;
  return { row: 8 - Number(square[1]), col: square.charCodeAt(0) - 97 };
}

// Translate engine history into display effects without calculating legal moves.
export function chessMoveEffects(last, ply) {
  if (!last) return { move: null, rookMove: null, departure: null };
  const from = algebraicSquare(last.from);
  const to = algebraicSquare(last.to);
  const castle = last.flags === 'k' || last.flags === 'q';
  return {
    move: { from, to, id: ply },
    rookMove: castle ? {
      from: { row: from.row, col: last.flags === 'k' ? 7 : 0 },
      to: { row: from.row, col: last.flags === 'k' ? 5 : 3 },
      id: ply + '-rook',
    } : null,
    departure: last.flags === 'e' ? { row: from.row, col: to.col } : null,
  };
}
