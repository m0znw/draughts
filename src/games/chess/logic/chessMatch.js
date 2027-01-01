import { ChessEngine, INITIAL_FEN } from './chessEngine.js';

// The engine owns the position, history and draw counters for the entire match.
export class ChessMatch {
  constructor() {
    this.reset();
  }

  reset() {
    this.engine = new ChessEngine(INITIAL_FEN);
    this.phase = 'waiting';
  }

  start() {
    if (this.phase !== 'waiting') return false;
    this.engine.reset(INITIAL_FEN);
    this.phase = 'playing';
    return true;
  }

  move(input) {
    if (this.phase !== 'playing') return { ok: false, error: 'Match has not started' };
    const result = this.engine.makeMove(input);
    if (result.ok && this.engine.state.terminal) this.phase = 'ended';
    return result;
  }

  restore(snapshot) {
    if (
      !snapshot ||
      !['waiting', 'playing', 'ended'].includes(snapshot.phase) ||
      !Array.isArray(snapshot.history) ||
      typeof snapshot.fen !== 'string' ||
      !snapshot.status ||
      typeof snapshot.status !== 'object'
    ) {
      throw new Error('Invalid chess match snapshot.');
    }

    const engine = new ChessEngine(INITIAL_FEN);
    if (snapshot.phase !== 'waiting') {
      for (const move of snapshot.history) {
        if (
          !move ||
          typeof move.from !== 'string' ||
          typeof move.to !== 'string' ||
          (move.promotion !== null && move.promotion !== undefined &&
            typeof move.promotion !== 'string')
        ) {
          throw new Error('Invalid chess match history.');
        }
        const result = engine.makeMove({
          from: move.from,
          to: move.to,
          promotion: move.promotion || undefined,
        });
        if (!result.ok) throw new Error('Invalid chess match history.');
      }

      if (engine.getFen() !== snapshot.fen) {
        throw new Error('Chess match snapshot does not match its history.');
      }

      const terminal = snapshot.status.terminal;
      if (terminal) {
        if (typeof terminal.reason !== 'string' || typeof terminal.winner !== 'string') {
          throw new Error('Invalid chess match result.');
        }
        engine.state.terminal = { ...terminal };
      } else if (snapshot.phase === 'ended' || engine.state.terminal) {
        throw new Error('Invalid chess match phase.');
      }
    } else if (snapshot.history.length !== 0 || snapshot.fen !== INITIAL_FEN) {
      throw new Error('Invalid waiting chess match snapshot.');
    }

    this.engine = engine;
    this.phase = snapshot.phase;
    return this.snapshot();
  }

  finish(action, color, intended) {
    if (this.phase !== 'playing') return false;
    const ok = intended ? this.engine.claimWithIntendedMove(action, intended)
      : action === 'agreement' ? this.engine.agreeDraw()
      : action === 'resign' ? this.engine.resign(color)
      : action === 'threefold' ? this.engine.claimThreefoldRepetition()
        : action === 'fifty' ? this.engine.claimFiftyMoveDraw() : false;
    if (ok) this.phase = 'ended';
    return ok;
  }

  snapshot() {
    return {
      phase: this.phase,
      board: this.engine.getBoard(),
      turn: this.engine.getTurn(),
      fen: this.engine.getFen(),
      history: this.engine.getHistory(),
      status: this.engine.getStatus(),
    };
  }
}
