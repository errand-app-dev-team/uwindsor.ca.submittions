import { useEffect, useRef } from 'react';
import type { AnimationItem } from 'lottie-web';
import { media, prefersReducedMotion } from './media';

interface LottiePlayerProps {
  file: string; // file name inside /public/media/lottie
  className?: string;
  loop?: boolean;
  /** Frame to show when motion is reduced. Defaults to the last frame. */
  stillFrame?: number;
  /** Change this value to replay the animation from the start. */
  playKey?: number;
}

// Loads the small SVG-only Lottie player on demand and plays only while visible.
export default function LottiePlayer({ file, className = '', loop = true, stillFrame, playKey }: LottiePlayerProps) {
  const box = useRef<HTMLDivElement>(null);
  const anim = useRef<AnimationItem | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let cancelled = false;
    let io: IntersectionObserver | null = null;

    import('lottie-web/build/player/lottie_svg').then(({ default: lottie }) => {
      if (cancelled) return;
      const item = lottie.loadAnimation({
        container: el,
        renderer: 'svg',
        loop,
        autoplay: false,
        path: media(`lottie/${file}`),
        rendererSettings: { preserveAspectRatio: 'xMidYMid meet', progressiveLoad: true },
      });
      anim.current = item;

      item.addEventListener('DOMLoaded', () => {
        if (prefersReducedMotion()) {
          item.goToAndStop(stillFrame ?? item.totalFrames - 1, true);
          return;
        }
        io = new IntersectionObserver(([entry]) => (entry.isIntersecting ? item.play() : item.pause()), { threshold: 0.1 });
        io.observe(el);
      });
    });

    return () => {
      cancelled = true;
      io?.disconnect();
      anim.current?.destroy();
      anim.current = null;
    };
  }, [file, loop, stillFrame]);

  useEffect(() => {
    if (playKey === undefined || !anim.current || prefersReducedMotion()) return;
    anim.current.goToAndPlay(0, true);
  }, [playKey]);

  return <div ref={box} className={`lottie ${className}`} aria-hidden="true" />;
}
