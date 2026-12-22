import { useEffect, useState } from 'react';

// Notas passes to one column below 1100 px (DESIGN.md, A27). Above it the course
// opens beside the list; below it, on its own page.
const QUERY = '(min-width: 1100px)';

export function useWide(): boolean {
  const [wide, setWide] = useState(() => (typeof window === 'undefined' ? false : window.matchMedia(QUERY).matches));
  useEffect(() => {
    const media = window.matchMedia(QUERY);
    const update = () => setWide(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return wide;
}
