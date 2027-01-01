import { ChessMatch } from '../../../../src/games/chess/logic/chessMatch.js';
import { isPlainObject } from '../events.js';

const SQUARE_REGEX = /^[a-h][1-8]$/;
const VALID_PROMOTIONS = new Set(['q', 'r', 'b', 'n']);

function normalizeIntendedMove(intended) {
  if (intended === undefined || intended === null) return undefined;
  if (!isPlainObject(intended)) return null;
  if (typeof intended.from !== 'string' || typeof intended.to !== 'string') return null;
  if (!SQUARE_REGEX.test(intended.from) || !SQUARE_REGEX.test(intended.to)) return null;
  const normalized = { from: intended.from, to: intended.to };
  if (intended.promotion !== undefined) {
    if (typeof intended.promotion !== 'string' || !VALID_PROMOTIONS.has(intended.promotion.toLowerCase())) {
      return null;
    }
    normalized.promotion = intended.promotion.toLowerCase();
  }
  return normalized;
}

export const chessAdapter = Object.freeze({
  game: 'chess',

  createState() {
    return new ChessMatch();
  },

  start(match) {
    if (!match.start()) {
      return { ok: false, error: 'Match cannot be started in its current state.' };
    }
    return {
      ok: true,
      state: match,
      serialized: match.snapshot(),
    };
  },

  getPhase(match) {
    return match.phase;
  },

  getTurn(match) {
    return match.engine.getTurn();
  },

  getOutcome(match) {
    if (match.phase !== 'ended') return null;
    const terminal = match.engine.state.terminal;
    return {
      winner: terminal?.winner || 'draw',
      endReason: terminal?.reason || 'ended',
    };
  },

  applyMove(match, color, moveInput) {
    if (match.phase !== 'playing') {
      return { ok: false, code: 'INVALID_TRANSITION', error: 'Match is not active.' };
    }
    if (match.engine.getTurn() !== color) {
      return { ok: false, code: 'NOT_YOUR_TURN', error: 'It is not your turn.' };
    }
    if (!isPlainObject(moveInput)) {
      return { ok: false, code: 'INVALID_PAYLOAD', error: 'Invalid move payload.' };
    }

    const from = typeof moveInput.from === 'string' ? moveInput.from.toLowerCase() : '';
    const to = typeof moveInput.to === 'string' ? moveInput.to.toLowerCase() : '';
    if (!SQUARE_REGEX.test(from) || !SQUARE_REGEX.test(to)) {
      return { ok: false, code: 'INVALID_PAYLOAD', error: 'Invalid square coordinates.' };
    }

    const cleanMove = { from, to };
    if (moveInput.promotion !== undefined && moveInput.promotion !== null) {
      if (typeof moveInput.promotion !== 'string' || !VALID_PROMOTIONS.has(moveInput.promotion.toLowerCase())) {
        return { ok: false, code: 'INVALID_PAYLOAD', error: 'Invalid promotion piece.' };
      }
      cleanMove.promotion = moveInput.promotion.toLowerCase();
    }

    const result = match.move(cleanMove);
    if (!result.ok) {
      return { ok: false, code: 'ILLEGAL_MOVE', error: result.error || 'Illegal move.' };
    }

    const ended = match.phase === 'ended';
    const terminal = match.engine.state.terminal;
    return {
      ok: true,
      state: match,
      serialized: match.snapshot(),
      continuedChain: false,
      lastMove: {
        from: result.from,
        to: result.to,
        promotion: result.promotion || null,
        san: result.san,
        uci: result.uci,
        flags: result.flags,
      },
      moveRecord: {
        player: color,
        from: result.from,
        to: result.to,
        promotion: result.promotion || null,
        san: result.san,
        uci: result.uci,
        fen: match.engine.getFen(),
      },
      ended,
      winner: ended ? (terminal?.winner || 'draw') : null,
      endReason: ended ? (terminal?.reason || 'ended') : null,
    };
  },

  resign(match, color) {
    if (!match.finish('resign', color)) {
      return { ok: false, error: 'Match is not active.' };
    }
    const terminal = match.engine.state.terminal;
    return {
      ok: true,
      state: match,
      serialized: match.snapshot(),
      ended: true,
      winner: terminal?.winner || (color === 'white' ? 'black' : 'white'),
      endReason: terminal?.reason || 'resignation',
    };
  },

  agreeDraw(match) {
    if (!match.finish('agreement', 'white')) {
      return { ok: false, error: 'Match is not active.' };
    }
    return {
      ok: true,
      state: match,
      serialized: match.snapshot(),
      ended: true,
      winner: 'draw',
      endReason: 'agreement',
    };
  },

  claimDraw(match, color, action, intended) {
    if (match.phase !== 'playing') {
      return { ok: false, error: 'Match is not active.' };
    }
    if (!['threefold', 'fifty'].includes(action)) {
      return { ok: false, error: 'Invalid draw claim action.' };
    }
    if (match.engine.getTurn() !== color) {
      return { ok: false, error: 'You can only claim a draw on your turn.' };
    }
    const cleanIntended = normalizeIntendedMove(intended);
    if (cleanIntended === null) {
      return { ok: false, error: 'Invalid intended move.' };
    }
    if (!match.finish(action, color, cleanIntended)) {
      return { ok: false, error: 'Draw claim is not valid in this position.' };
    }
    const terminal = match.engine.state.terminal;
    return {
      ok: true,
      state: match,
      serialized: match.snapshot(),
      ended: true,
      winner: 'draw',
      endReason: terminal?.reason || action,
    };
  },

  abortForDisconnect(match, disconnectedColor) {
    if (match.phase !== 'playing') {
      return { ok: false, error: 'Match is not active.' };
    }
    if (!match.finish('resign', disconnectedColor)) {
      return { ok: false, error: 'Could not end match.' };
    }
    match.engine.state.terminal = {
      type: 'disconnect',
      winner: disconnectedColor === 'white' ? 'black' : 'white',
      reason: 'disconnect',
    };
    return {
      ok: true,
      state: match,
      serialized: match.snapshot(),
      ended: true,
      winner: match.engine.state.terminal.winner,
      endReason: 'disconnect',
    };
  },

  serialize(match) {
    return match.snapshot();
  },

  getPly(match) {
    return match.engine.history.length;
  },
});
