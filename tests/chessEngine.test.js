import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { ChessEngine, INITIAL_FEN, runPerft } from '../src/games/chess/logic/chessEngine.js';
import { ChessMatch } from '../src/games/chess/logic/chessMatch.js';

const play = (engine, moves) => {
  for (const move of moves) {
    const result = engine.makeMove({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] });
    assert.equal(result.ok, true, move);
  }
};
const uci = move => String.fromCharCode(97 + move.from.col) + (8 - move.from.row) +
  String.fromCharCode(97 + move.to.col) + (8 - move.to.row) + (move.promotion || '');

test('waiting, start, legal moves, history, undo and restart', () => {
  const match = new ChessMatch();
  assert.equal(match.snapshot().fen, INITIAL_FEN);
  assert.equal(match.move({ from: 'e2', to: 'e4' }).ok, false);
  assert.equal(match.start(), true);
  assert.equal(match.start(), false);
  assert.equal(match.engine.getTurn(), 'white');
  assert.equal(match.move({ from: 'e2', to: 'e5' }).ok, false);
  assert.equal(match.move({ from: 'e7', to: 'e5' }).ok, false);
  assert.equal(match.move({ from: 'e2', to: 'e4' }).san, 'e4');
  assert.equal(match.engine.getTurn(), 'black');
  assert.equal(match.move({ from: 'e7', to: 'e5' }).san, 'e5');
  assert.deepEqual(match.snapshot().history.map(m => m.san), ['e4', 'e5']);
  assert.equal(match.engine.undo(), true);
  assert.equal(match.engine.getTurn(), 'black');
  match.reset();
  assert.equal(match.snapshot().fen, INITIAL_FEN);
  assert.equal(match.snapshot().history.length, 0);
});

test('server snapshots restore the chess position, history and terminal state', () => {
  const match = new ChessMatch();
  assert.equal(match.start(), true);
  for (const move of [
    { from: 'f2', to: 'f3' },
    { from: 'e7', to: 'e5' },
    { from: 'g2', to: 'g4' },
    { from: 'd8', to: 'h4' },
  ]) {
    assert.equal(match.move(move).ok, true);
  }

  const snapshot = match.snapshot();
  const restored = new ChessMatch();
  assert.deepEqual(restored.restore(snapshot), snapshot);
  assert.equal(restored.phase, 'ended');
  assert.equal(restored.snapshot().status.isCheckmate, true);
  assert.throws(() => restored.restore({ ...snapshot, fen: INITIAL_FEN }),
    /does not match its history/);

  const resigned = new ChessMatch();
  resigned.start();
  resigned.move({ from: 'e2', to: 'e4' });
  resigned.finish('resign', 'black');
  const restoredResignation = new ChessMatch();
  restoredResignation.restore(resigned.snapshot());
  assert.deepEqual(restoredResignation.snapshot().status.terminal,
    resigned.snapshot().status.terminal);
});

test('initial position perft depths 1–4', () => {
  for (const [depth, count] of [[1, 20], [2, 400], [3, 8902], [4, 197281]]) {
    assert.equal(runPerft(INITIAL_FEN, depth), count, 'depth ' + depth);
  }
});

test('Kiwipete perft exercises castling and tactical moves', () => {
  const fen = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';
  for (const [depth, count] of [[1, 48], [2, 2039], [3, 97862]]) {
    assert.equal(runPerft(fen, depth), count);
  }
});

test('checkmate and stalemate', () => {
  const engine = new ChessEngine();
  play(engine, ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
  assert.equal(engine.getStatus().isCheck, true);
  assert.equal(engine.getStatus().isCheckmate, true);
  assert.equal(engine.getStatus().terminal.winner, 'black');
  assert.equal(engine.makeMove({ from: 'a2', to: 'a3' }).ok, false);
  const stale = new ChessEngine('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
  assert.equal(stale.getStatus().isStalemate, true);
  assert.equal(stale.getStatus().isDraw, true);
});

test('both castling sides and rights, including check restrictions', () => {
  const fen = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
  const engine = new ChessEngine(fen);
  assert.equal(engine.makeMove({ from: 'e1', to: 'g1' }).san, 'O-O');
  assert.equal(engine.getBoard()[7][5].type, 'r');
  assert.equal(engine.makeMove({ from: 'e8', to: 'c8' }).san, 'O-O-O');
  assert.equal(engine.getBoard()[0][3].type, 'r');
  engine.undo();
  engine.undo();
  assert.equal(engine.getFen(), fen);
  const attacked = new ChessEngine('r3k2r/8/8/8/8/5r2/8/R3K2R w KQkq - 0 1');
  assert.equal(attacked.makeMove({ from: 'e1', to: 'g1' }).ok, false);
});

test('en passant and promotion choices', () => {
  const engine = new ChessEngine();
  play(engine, ['e2e4', 'a7a6', 'e4e5', 'd7d5', 'e5d6']);
  assert.equal(engine.getBoard()[3][3], null);
  assert.equal(engine.getBoard()[2][3].type, 'p');
  for (const piece of ['q', 'r', 'b', 'n']) {
    const promotion = new ChessEngine('7k/P7/8/8/8/8/8/7K w - - 0 1');
    assert.equal(promotion.makeMove({ from: 'a7', to: 'a8', promotion: piece }).ok, true);
    assert.equal(promotion.getBoard()[0][0].type, piece);
  }
});

test('claimable and automatic draws and resignation', () => {
  const engine = new ChessEngine();
  const cycle = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];
  play(engine, [...cycle, ...cycle]);
  assert.equal(engine.getStatus().canClaimThreefold, true);
  assert.equal(engine.claimThreefoldRepetition(), true);
  assert.equal(engine.getStatus().terminal.reason, 'threefold_repetition');
  const automatic = new ChessEngine();
  play(automatic, [...cycle, ...cycle, ...cycle, ...cycle]);
  assert.equal(automatic.getStatus().terminal.reason, 'fivefold_repetition');
  const fifty = new ChessEngine('7k/8/8/8/8/8/R7/K7 w - - 100 51');
  assert.equal(fifty.getStatus().canClaimFiftyMove, true);
  assert.equal(fifty.claimFiftyMoveDraw(), true);
  const seventyFive = new ChessEngine('7k/8/8/8/8/8/R7/K7 w - - 149 75');
  play(seventyFive, ['a2b2']);
  assert.equal(seventyFive.getStatus().terminal.reason, 'seventy_five_move_rule');
  assert.equal(new ChessEngine('7k/8/8/8/8/8/8/K7 w - - 0 1').getStatus().terminal.reason, 'dead_position');
  const match = new ChessMatch();
  match.start();
  assert.equal(match.finish('resign', 'white'), true);
  assert.equal(match.snapshot().status.terminal.winner, 'black');
});

test('draw claims by intended move leave the position unplayed', () => {
  const engine = new ChessEngine();
  play(engine, ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1']);
  const fen = engine.getFen();
  const intended = { from: 'f6', to: 'g8', promotion: undefined };
  assert.ok(engine.getDrawClaimOptions().some(option => option.action === 'threefold' &&
    option.intended?.from === 'f6' && option.intended.to === 'g8'));
  assert.equal(engine.getFen(), fen);
  assert.equal(engine.claimWithIntendedMove('threefold', intended), true);
  assert.equal(engine.getFen(), fen);
  assert.equal(engine.getHistory().length, 7);
  assert.equal(engine.getStatus().terminal.reason, 'threefold_repetition');
  const fifty = new ChessEngine('7k/8/8/8/8/8/R7/K7 w - - 99 50');
  assert.equal(fifty.claimWithIntendedMove('fifty', { from: 'a2', to: 'b2' }), true);
  assert.equal(fifty.getStatus().terminal.reason, 'fifty_move_rule');
});

test('legal move sets agree with chess.js over deterministic games', () => {
  let seed = 41;
  for (let game = 0; game < 5; game += 1) {
    const engine = new ChessEngine();
    const reference = new Chess();
    for (let ply = 0; ply < 100; ply += 1) {
      const ours = engine.getLegalMoves().map(uci).sort();
      const theirs = reference.moves({ verbose: true }).map(m => m.from + m.to + (m.promotion || '')).sort();
      assert.deepEqual(ours, theirs, engine.getFen());
      if (!ours.length || engine.state.terminal) break;
      seed = (seed * 16807) % 2147483647;
      const move = ours[seed % ours.length];
      const actual = engine.makeMove({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] });
      const expected = reference.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] });
      assert.equal(actual.san, expected.san, move);
    }
  }
});
