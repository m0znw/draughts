import { useCallback, useRef } from 'react';
import { useBlocker } from 'react-router-dom';

export function useMatchExitGuard(active) {
  const allowed = useRef(false);
  const shouldBlock = useCallback(({ currentLocation, nextLocation }) =>
    active && !allowed.current && currentLocation.pathname !== nextLocation.pathname, [active]);
  const blocker = useBlocker(shouldBlock);
  return { blocker, allowExit: () => { allowed.current = true; } };
}
