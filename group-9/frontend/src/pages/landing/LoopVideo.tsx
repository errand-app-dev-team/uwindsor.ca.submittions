import { ReactNode, useEffect, useRef, useState } from 'react';
import { media, prefersLessData, prefersReducedMotion } from './media';

interface LoopVideoProps {
  name: string; // base name inside /public/media/video (expects .webm, .mp4, -mobile.mp4, .jpg)
  label: string;
  className?: string;
  children?: ReactNode;
}

// Decorative looping video.
// - Shows only the poster image for reduced motion or Data Saver.
// - Uses a smaller file on phones.
// - Does not download until it scrolls near the screen, and pauses when off screen.
export default function LoopVideo({ name, label, className = '', children }: LoopVideoProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [stillOnly] = useState(() => prefersReducedMotion() || prefersLessData());
  const [load, setLoad] = useState(false);
  const [paused, setPaused] = useState(false);
  const userPaused = useRef(false);
  const small = typeof window !== 'undefined' && window.innerWidth < 720;

  useEffect(() => {
    if (stillOnly || !wrap.current) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setLoad(true);
        const v = video.current;
        if (!v) return;
        if (entry.isIntersecting && !userPaused.current) v.play().catch(() => setPaused(true));
        else v.pause();
      },
      { rootMargin: '200px 0px', threshold: 0.01 },
    );
    io.observe(wrap.current);
    return () => io.disconnect();
  }, [stillOnly, load]);

  function toggle() {
    const v = video.current;
    if (!v) return;
    if (v.paused) {
      userPaused.current = false;
      v.play().catch(() => undefined);
      setPaused(false);
    } else {
      userPaused.current = true;
      v.pause();
      setPaused(true);
    }
  }

  const poster = media(`video/${name}.jpg`);

  return (
    <div ref={wrap} className={`lv ${className}`}>
      {stillOnly || !load ? (
        <img src={poster} alt={label} loading="lazy" decoding="async" />
      ) : (
        <video ref={video} poster={poster} muted loop playsInline autoPlay preload="auto" aria-label={label}>
          {small ? (
            <source src={media(`video/${name}-mobile.mp4`)} type="video/mp4" />
          ) : (
            <>
              <source src={media(`video/${name}.webm`)} type="video/webm" />
              <source src={media(`video/${name}.mp4`)} type="video/mp4" />
            </>
          )}
        </video>
      )}
      {children}
      {!stillOnly && load && (
        <button type="button" className="lv-toggle" onClick={toggle} aria-label={paused ? 'Play video' : 'Pause video'}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            {paused ? <path d="M5 3.5v9l7-4.5z" /> : <path d="M5 3.5h2v9H5zM9 3.5h2v9H9z" />}
          </svg>
        </button>
      )}
    </div>
  );
}
