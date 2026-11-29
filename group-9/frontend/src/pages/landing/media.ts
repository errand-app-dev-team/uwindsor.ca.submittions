// All landing-page media lives in /public/media. See /public/media/CREDITS.md for sources and licenses.
export const media = (path: string) => `${import.meta.env.BASE_URL}media/${path}`;
export const art = (name: string) => media(`3d/${name}.webp`);

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Respect "Data Saver" on phones that report it.
export const prefersLessData = () => {
  const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
  return Boolean(nav.connection?.saveData);
};
