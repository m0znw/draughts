import { checkersAdapter } from './checkersAdapter.js';
import { chessAdapter } from './chessAdapter.js';

const ADAPTERS = Object.freeze({
  checkers: checkersAdapter,
  chess: chessAdapter,
});

export function getGameAdapter(game) {
  return ADAPTERS[game] || null;
}
