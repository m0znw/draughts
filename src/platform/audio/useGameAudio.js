import { useEffect, useRef } from 'react';
import { audioManager } from './audioEngine.js';

// Observe committed positions, including authoritative updates from the other player.
export function useCheckersAudio({ board, phase, captureChain, moveHistory }) {
  const previous = useRef(null);
  useEffect(() => {
    const position = JSON.stringify(board);
    const last = previous.current;
    if (last && last.phase === 'playing' && phase !== 'waiting' && last.position !== position) {
      const record = moveHistory.at(-1);
      const capture = Boolean(captureChain || (moveHistory.length > last.length && record?.captures?.length));
      audioManager.play(capture ? 'checkers.capture' : 'checkers.move');
    }
    previous.current = { position, phase, length: moveHistory.length };
  }, [board, phase, captureChain, moveHistory]);
}

export function useChessAudio({ history, phase }) {
  const previous = useRef(null);
  useEffect(() => {
    const last = previous.current;
    if (last?.phase === 'playing' && history.length > last.length) {
      audioManager.play(history.at(-1)?.captured ? 'chess.capture' : 'chess.move');
    }
    previous.current = { phase, length: history.length };
  }, [history, phase]);
}
