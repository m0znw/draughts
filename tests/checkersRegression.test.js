import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Resolve the existing Vite-style extensionless imports for Node's test runner.
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    try { return nextResolve(specifier, context); }
    catch (error) {
      if (specifier.startsWith('.') && error.code === 'ERR_MODULE_NOT_FOUND') {
        return nextResolve(specifier + '.js', context);
      }
      throw error;
    }
  },
});
const checkers = await import('../src/logic/checkers.js');
const { serializePositionKey } = await import('../src/logic/gameHelpers.js');
hooks.deregister();

test('checkers local start, turns, mandatory captures and reset', () => {
  let state = checkers.createInitialMatchState();
  assert.equal(state.matchStatus, 'waiting');
  assert.equal(checkers.executeMoveInMatchState(state, {}).moved, false);
  state = checkers.startMatchState(state);
  state = checkers.selectSquareInMatchState(state, 5, 0);
  assert.ok(state.legalMovesForSelected.length);
  const moved = checkers.executeMoveInMatchState(state, state.legalMovesForSelected[0]);
  assert.equal(moved.moved, true);
  assert.equal(moved.state.activeTurn, 'black');
  assert.equal(moved.state.moveHistory.length, 1);
  assert.equal(checkers.resetMatchState(moved.state).matchStatus, 'waiting');

  const board = Array.from({ length: 8 }, () => Array(8).fill(null));
  board[5][0] = { color: 'white', isKing: false };
  board[4][1] = { color: 'black', isKing: false };
  state = { ...checkers.startMatchState(checkers.createInitialMatchState()), board,
    positionHistory: [serializePositionKey(board, 'white')] };
  state = checkers.selectSquareInMatchState(state, 5, 0);
  assert.ok(state.legalMovesForSelected.every(move => move.isCapture));
  const end = checkers.executeMoveInMatchState(state, state.legalMovesForSelected[0]);
  assert.equal(end.state.matchStatus, 'ended');
  assert.equal(end.state.winner, 'white');
  assert.equal(end.state.endReason, 'elimination');
});
