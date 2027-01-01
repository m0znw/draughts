import { useEffect, useRef, useState } from 'react';
import lottie from 'lottie-web';
import { useReducedMotion } from 'framer-motion';

export default function LocalLottie({ src, className, fallback }) {
  const container = useRef(null);
  const reduced = useReducedMotion();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const target = container.current;
    if (!target) return;
    const controller = new AbortController();
    let animation;
    const fail = () => { if (!controller.signal.aborted) setFailed(true); };
    fetch(src, { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error('Animation unavailable');
        return response.json();
      })
      .then(data => {
        if (controller.signal.aborted) return;
        animation = lottie.loadAnimation({
          container: target, renderer: 'svg', loop: true, autoplay: !reduced,
          animationData: data, rendererSettings: { preserveAspectRatio: 'xMidYMid meet' },
        });
        animation.addEventListener('data_failed', fail);
        animation.addEventListener('error', fail);
        if (reduced) animation.goToAndStop(0, true);
      }).catch(fail);
    return () => {
      controller.abort();
      animation?.removeEventListener('data_failed', fail);
      animation?.removeEventListener('error', fail);
      animation?.destroy();
    };
  }, [src, reduced]);
  return <span className={className} aria-hidden="true">
    <span ref={container} className="local-lottie__canvas" />
    {failed && <span className="local-lottie__fallback">{fallback}</span>}
  </span>;
}
