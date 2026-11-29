import { useEffect } from 'react';

// Fades sections in as they scroll into view. Content is visible by default;
// it is only hidden once this script runs, so nothing is lost if JavaScript fails.
export function useReveal() {
  useEffect(() => {
    const root = document.documentElement;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    root.classList.add('lp-motion');
    const items = Array.from(document.querySelectorAll<HTMLElement>('[data-reveal]'));
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-in');
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.15, rootMargin: '0px 0px -40px 0px' },
    );
    items.forEach((el) => io.observe(el));

    return () => {
      io.disconnect();
      root.classList.remove('lp-motion');
    };
  }, []);
}
