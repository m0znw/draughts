import {
  cloneBoard,
  coordKey,
  countPiecesByColor,
  createInitialBoard,
  getOpponentColor,
  isPromotionRow,
  serializePositionKey,
} from './gameHelpers.js';
import {
  checkThreefoldRepetition,
  getAllLegalMovesForPlayer,
  getCapturesForSquare,
  getLegalMovesForSquare,
} from './moveValidator.js';

export const MATCH_STATUS = Object.freeze({
  WAITING: 'waiting',
  PLAYING: 'playing',
  ENDED: 'ended',
});

export const createInitialMatchState = () => {
  const board = createInitialBoard();
  const initialKey = serializePositionKey(board, 'white');

  return {
    board,
    activeTurn: 'white',
    matchStatus: MATCH_STATUS.WAITING,
    selectedSquare: null,
    legalMovesForSelected: [],
    captureChain: null, // { lockedPiece: { row, col }, capturedCoords: [{ row, col, color }] }
    capturedPieces: { white: 0, black: 0 },
    winner: null, // 'white' | 'black' | 'draw' | null
    endReason: null, // 'elimination' | 'immobilization' | 'resignation' | 'repetition' | null
    moveHistory: [],
    positionHistory: [initialKey],
  };
};

export const startMatchState = (prevState) => ({
  ...prevState,
  matchStatus: MATCH_STATUS.PLAYING,
  winner: null,
  endReason: null,
  selectedSquare: null,
  legalMovesForSelected: [],
  captureChain: null,
});

export const resetMatchState = (prevState, nextStatus = MATCH_STATUS.WAITING) => {
  const fresh = createInitialMatchState();
  return {
    ...fresh,
    matchStatus: nextStatus,
  };
};

export const selectSquareInMatchState = (state, row, col) => {
  if (state.matchStatus !== MATCH_STATUS.PLAYING) {
    return state;
  }

  if (state.captureChain?.lockedPiece) {
    const { row: lockedRow, col: lockedCol } = state.captureChain.lockedPiece;
    if (lockedRow === row && lockedCol === col) {
      const chainMoves = getLegalMovesForSquare(
        state.board,
        state.activeTurn,
        row,
        col,
        state.captureChain
      );
      return {
        ...state,
        selectedSquare: { row, col },
        legalMovesForSelected: chainMoves,
      };
    }
    return state;
  }

  const piece = state.board[row]?.[col];
  if (!piece || piece.color !== state.activeTurn) {
    return {
      ...state,
      selectedSquare: null,
      legalMovesForSelected: [],
    };
  }

  const moves = getLegalMovesForSquare(
    state.board,
    state.activeTurn,
    row,
    col,
    null
  );

  return {
    ...state,
    selectedSquare: { row, col },
    legalMovesForSelected: moves,
  };
};

const evaluateOutcomeAfterTurnSwitch = (board, nextTurn, positionHistory) => {
  const counts = countPiecesByColor(board);
  if (counts.white === 0) {
    return { winner: 'black', endReason: 'elimination' };
  }
  if (counts.black === 0) {
    return { winner: 'white', endReason: 'elimination' };
  }

  const nextLegalMoves = getAllLegalMovesForPlayer(board, nextTurn, null);
  if (nextLegalMoves.length === 0) {
    return {
      winner: getOpponentColor(nextTurn),
      endReason: 'immobilization',
    };
  }

  const currentKey = serializePositionKey(board, nextTurn);
  if (checkThreefoldRepetition(positionHistory, currentKey)) {
    return { winner: 'draw', endReason: 'repetition' };
  }

  return null;
};

export const executeMoveInMatchState = (state, move) => {
  if (state.matchStatus !== MATCH_STATUS.PLAYING || !move) {
    return { state, moved: false };
  }

  const legalMoves = getLegalMovesForSquare(
    state.board,
    state.activeTurn,
    move.from.row,
    move.from.col,
    state.captureChain
  );

  const matchedMove = legalMoves.find(
    (candidate) =>
      candidate.to.row === move.to.row && candidate.to.col === move.to.col
  );

  if (!matchedMove) {
    return { state, moved: false };
  }

  const nextBoard = cloneBoard(state.board);
  const movingPiece = nextBoard[matchedMove.from.row][matchedMove.from.col];
  nextBoard[matchedMove.from.row][matchedMove.from.col] = null;

  const promotedNow =
    !movingPiece.isKing && isPromotionRow(movingPiece.color, matchedMove.to.row);

  nextBoard[matchedMove.to.row][matchedMove.to.col] = {
    color: movingPiece.color,
    isKing: movingPiece.isKing || promotedNow,
  };

  const priorCaptured = state.captureChain?.capturedCoords || [];
  const nextCapturedCoords = matchedMove.isCapture
    ? [...priorCaptured, ...matchedMove.captures]
    : [];

  if (matchedMove.isCapture) {
    const continuationCaptures = getCapturesForSquare(
      nextBoard,
      matchedMove.to.row,
      matchedMove.to.col,
      nextCapturedCoords
    );

    if (continuationCaptures.length > 0) {
      return {
        moved: true,
        continuedChain: true,
        state: {
          ...state,
          board: nextBoard,
          selectedSquare: { row: matchedMove.to.row, col: matchedMove.to.col },
          legalMovesForSelected: continuationCaptures,
          captureChain: {
            lockedPiece: { row: matchedMove.to.row, col: matchedMove.to.col },
            capturedCoords: nextCapturedCoords,
          },
        },
      };
    }
  }

  // Complete capture sequence: remove jumped opponent pieces now
  const removedByColor = { white: 0, black: 0 };
  if (nextCapturedCoords.length > 0) {
    const uniqueTargets = new Map();
    for (const target of nextCapturedCoords) {
      uniqueTargets.set(coordKey(target.row, target.col), target);
    }
    for (const target of uniqueTargets.values()) {
      nextBoard[target.row][target.col] = null;
      if (target.color === 'white' || target.color === 'black') {
        removedByColor[target.color] += 1;
      }
    }
  }

  const nextCapturedPieces = {
    white: state.capturedPieces.white + removedByColor.white,
    black: state.capturedPieces.black + removedByColor.black,
  };

  const nextTurn = getOpponentColor(state.activeTurn);
  const nextPositionKey = serializePositionKey(nextBoard, nextTurn);
  const nextPositionHistory = [...state.positionHistory, nextPositionKey];

  const moveRecord = {
    player: state.activeTurn,
    from: matchedMove.from,
    to: matchedMove.to,
    captures: nextCapturedCoords,
    promoted: promotedNow,
  };

  const outcome = evaluateOutcomeAfterTurnSwitch(
    nextBoard,
    nextTurn,
    nextPositionHistory
  );

  return {
    moved: true,
    continuedChain: false,
    state: {
      ...state,
      board: nextBoard,
      activeTurn: nextTurn,
      matchStatus: outcome ? MATCH_STATUS.ENDED : MATCH_STATUS.PLAYING,
      selectedSquare: null,
      legalMovesForSelected: [],
      captureChain: null,
      capturedPieces: nextCapturedPieces,
      winner: outcome ? outcome.winner : null,
      endReason: outcome ? outcome.endReason : null,
      moveHistory: [...state.moveHistory, moveRecord],
      positionHistory: nextPositionHistory,
    },
  };
};

export const resignMatchState = (state, resigningColor) => {
  const loser = resigningColor || state.activeTurn;
  return {
    ...state,
    matchStatus: MATCH_STATUS.ENDED,
    winner: getOpponentColor(loser),
    endReason: 'resignation',
    selectedSquare: null,
    legalMovesForSelected: [],
    captureChain: null,
  };
};