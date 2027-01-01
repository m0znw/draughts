import { useEffect, useRef, useState } from 'react';

export function useInvalidSquare() {
  const [invalid, setInvalid] = useState(null);
  const timer = useRef(null);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const showInvalid = square => {
    window.clearTimeout(timer.current);
    setInvalid(square);
    timer.current = window.setTimeout(() => setInvalid(null), 350);
  };
  return [invalid, showInvalid];
}
