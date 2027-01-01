import {
  MATCH_STATUS,
  createInitialMatchState,
  executeMoveInMatchState,
  resignMatchState,
  startMatchState,
} from '../../../../src/logic/checkers.js';
import { getLegalMovesForSquare } from '../../../../src/logic/moveValidator.js';
import { isPlainObject } from '../events.js';

function isCoord(coord) {
  return (
    isPlainObject(coord) &&
    Number.isInteger(coord.row) &&
    Number.isInteger(coord.col) &&
    coord.row >= 0 &&
    coord.row < 8 &&
    coord.col >= 0 &&
    coord.col < 8
  );
}

function serializeCheckersState(state) {
  return {
    board: state.board,
    activeTurn: state.activeTurn,
    matchStatus: state.matchStatus,
    selectedSquare: null,
    legalMovesForSelected: [],
    captureChain: state.captureChain
      ? {
          lockedPiece: { ...state.captureChain.lockedPiece },
          capturedCoords: state.captureChain.capturedCoords.map((c) => ({ ...c })),
        }
      : null,
    capturedPieces: { ...state.capturedPieces },
    winner: state.winner,
    endReason: state.endReason,
    moveHistory: state.moveHistory,
    positionHistory: state.positionHistory,
  };
}

export const checkersAdapter = Object.freeze({
  game: 'checkers',

  createState() {
    return createInitialMatchState();
  },

  start(state) {
    if (state.matchStatus !== MATCH_STATUS.WAITING) {
      return { ok: false, error: 'Match cannot be started in its current state.' };
    }
    const next = startMatchState(state);
    return {
      ok: true,
      state: next,
      serialized: serializeCheckersState(next),
    };
  },

  getPhase(state) {
    if (state.matchStatus === MATCH_STATUS.WAITING) return 'waiting';
    if (state.matchStatus === MATCH_STATUS.PLAYING) return 'playing';
    return 'ended';
  },

  getTurn(state) {
    return state.activeTurn;
  },

  getOutcome(state) {
    if (state.matchStatus !== MATCH_STATUS.ENDED) return null;
    return {
      winner: state.winner,
      endReason: state.endReason,
    };
  },

  applyMove(state, color, moveInput) {
    if (state.matchStatus !== MATCH_STATUS.PLAYING) {
      return { ok: false, code: 'INVALID_TRANSITION', error: 'Match is not active.' };
    }
    if (state.activeTurn !== color) {
      return { ok: false, code: 'NOT_YOUR_TURN', error: 'It is not your turn.' };
    }
    if (!isPlainObject(moveInput) || !isCoord(moveInput.from) || !isCoord(moveInput.to)) {
      return { ok: false, code: 'INVALID_PAYLOAD', error: 'Invalid move coordinates.' };
    }

    // Recompute legal moves on the server; NEVER trust client-supplied captures/flags/board.
    const legal = getLegalMovesForSquare(
      state.board,
      state.activeTurn,
      moveInput.from.row,
      moveInput.from.col,
      state.captureChain,
    );
    const candidate = legal.find(
      (m) => m.to.row === moveInput.to.row && m.to.col === moveInput.to.col,
    );
    if (!candidate) {
      return { ok: false, code: 'ILLEGAL_MOVE', error: 'Illegal move.' };
    }

    const result = executeMoveInMatchState(state, candidate);
    if (!result.moved) {
      return { ok: false, code: 'ILLEGAL_MOVE', error: 'Illegal move.' };
    }

    const ended = result.state.matchStatus === MATCH_STATUS.ENDED;
    return {
      ok: true,
      state: result.state,
      serialized: serializeCheckersState(result.state),
      continuedChain: Boolean(result.continuedChain),
      lastMove: {
        from: candidate.from,
        to: candidate.to,
        isCapture: candidate.isCapture,
        captures: candidate.captures,
        promoted: !state.board[candidate.from.row][candidate.from.col]?.isKing &&
          Boolean(result.state.board[candidate.to.row][candidate.to.col]?.isKing),
      },
      moveRecord: {
        player: color,
        from: candidate.from,
        to: candidate.to,
        isCapture: candidate.isCapture,
        captures: candidate.captures,
        continuedChain: Boolean(result.continuedChain),
      },
      ended,
      winner: ended ? result.state.winner : null,
      endReason: ended ? result.state.endReason : null,
    };
  },

  resign(state, color) {
    if (state.matchStatus !== MATCH_STATUS.PLAYING) {
      return { ok: false, error: 'Match is not active.' };
    }
    const next = resignMatchState(state, color);
    return {
      ok: true,
      state: next,
      serialized: serializeCheckersState(next),
      ended: true,
      winner: next.winner,
      endReason: next.endReason,
    };
  },

  agreeDraw(state) {
    if (state.matchStatus !== MATCH_STATUS.PLAYING) {
      return { ok: false, error: 'Match is not active.' };
    }
    const next = {
      ...state,
      matchStatus: MATCH_STATUS.ENDED,
      winner: 'draw',
      endReason: 'agreement',
      selectedSquare: null,
      legalMovesForSelected: [],
      captureChain: null,
    };
    return {
      ok: true,
      state: next,
      serialized: serializeCheckersState(next),
      ended: true,
      winner: 'draw',
      endReason: 'agreement',
    };
  },

  claimDraw() {
    return { ok: false, error: 'Draw claims are not supported for checkers.' };
  },

  abortForDisconnect(state, disconnectedColor) {
    if (state.matchStatus !== MATCH_STATUS.PLAYING) {
      return { ok: false, error: 'Match is not active.' };
    }
    const next = resignMatchState(state, disconnectedColor);
    const updated = { ...next, endReason: 'disconnect' };
    return {
      ok: true,
      state: updated,
      serialized: serializeCheckersState(updated),
      ended: true,
      winner: updated.winner,
      endReason: 'disconnect',
    };
  },

  serialize(state) {
    return serializeCheckersState(state);
  },

  getPly(state) {
    return state.moveHistory.length;
  },
});
