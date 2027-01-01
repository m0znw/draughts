import test from 'node:test';
import assert from 'node:assert/strict';
import { orientationToken, localBottom, boardBottom, toggleBoardFlip, rotateBoard,
  displaySquare, algebraicSquare, chessMoveEffects } from '../src/Components/boardPresentation.js';

test('disabling flips preserves orientation across turns and re-enabling preserves the current board', () => {
  const initial = { override: null, frozenBottom: null };
  const rotated = rotateBoard('white', 0, null, initial);
  const frozen = toggleBoardFlip('white', 0, null, rotated);
  assert.equal(boardBottom('black', 1, null, frozen), 'black');
  assert.equal(boardBottom('white', 2, null, frozen), 'black');
  assert.deepEqual(rotateBoard('white', 2, null, frozen), frozen);
  const enabled = toggleBoardFlip('white', 2, null, frozen);
  assert.equal(boardBottom('white', 2, null, enabled), 'black');
  assert.equal(boardBottom('black', 3, null, enabled), 'black');
});

test('online orientation stays fixed across moves, including after a manual rotation', () => {
  const initial = { override: null, frozenBottom: null };
  const rotated = rotateBoard('white', 0, 'black', initial);
  assert.equal(boardBottom('black', 1, 'black', rotated), 'white');
  const frozen = toggleBoardFlip('black', 1, 'black', rotated);
  const enabled = toggleBoardFlip('white', 2, 'black', frozen);
  assert.equal(boardBottom('white', 2, 'black', enabled), 'white');
  assert.equal(boardBottom('white', 4, 'black', rotateBoard('white', 2, 'black', enabled)), 'black');
});

test('local orientation follows completed turns and manual overrides expire on the next turn', () => {
  const override = orientationToken('white', 0);
  assert.equal(localBottom('white', 0, null), 'white');
  assert.equal(localBottom('white', 0, override), 'black');
  assert.equal(localBottom('black', 1, override), 'black');
  assert.equal(localBottom('white', 2, override), 'white');
  assert.equal(localBottom('black', 1, orientationToken('black', 1)), 'white');
});

test('display mapping is reversible for all squares', () => {
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    const reversed = displaySquare(row, col, true);
    assert.deepEqual(displaySquare(reversed.row, reversed.col, true), { row, col });
    assert.deepEqual(displaySquare(row, col, false), { row, col });
  }
  assert.deepEqual(algebraicSquare('e4'), { row: 4, col: 4 });
});

test('castling coordinates coordinate both pieces and en passant uses the pawn square', () => {
  const kingSide = chessMoveEffects({ from: 'e1', to: 'g1', flags: 'k' }, 1);
  assert.deepEqual(kingSide.rookMove.from, { row: 7, col: 7 });
  assert.deepEqual(kingSide.rookMove.to, { row: 7, col: 5 });
  const queenSide = chessMoveEffects({ from: 'e8', to: 'c8', flags: 'q' }, 2);
  assert.deepEqual(queenSide.rookMove.to, { row: 0, col: 3 });
  const ep = chessMoveEffects({ from: 'e5', to: 'd6', flags: 'e' }, 3);
  assert.deepEqual(ep.departure, { row: 3, col: 3 });
  assert.equal(ep.rookMove, null);
  assert.deepEqual(chessMoveEffects(null, 0), { move: null, rookMove: null, departure: null });
});
