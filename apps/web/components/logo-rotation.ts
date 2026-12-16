'use client';

import { useEffect, useState } from 'react';

/**
 * How long each logo of a rail carousel stays before the next one fades in:
 * the same for every logo, on one steady interval (the crossfade is symmetric
 * and short, so no logo reads as staying longer than the others).
 */
export const LOGO_ROTATE_MS = 3600;

/**
 * One clock for every carousel on the page, so the rows stacked in the rail
 * change on the same instant (one timer callback, one render) however far
 * apart they were mounted or hovered. It runs only while a carousel is moving.
 */
const riders = new Set<() => void>();
let clock: ReturnType<typeof setInterval> | undefined;

function onBeat(change: () => void): () => void {
  riders.add(change);
  clock ??= setInterval(() => riders.forEach((r) => r()), LOGO_ROTATE_MS);
  return () => {
    riders.delete(change);
    if (riders.size > 0) return;
    clearInterval(clock);
    clock = undefined;
  };
}

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && !!window.matchMedia?.(REDUCED_MOTION).matches;
  } catch {
    return false;
  }
}

/**
 * Which of `count` stacked logos is showing. Shared by every rail item whose
 * icon is a set of logos taking turns ("Connect your agent", "Integrations"),
 * so they rotate, pause and hold still by one rule:
 *
 *  - starts on the first logo on the server and on the client alike, so
 *    hydration agrees;
 *  - stops while `paused` (the pointer is on the row: nobody should have to
 *    chase the target they are reading), then goes on with the next beat;
 *  - never starts under `prefers-reduced-motion`, read after mount (the server
 *    cannot know it) and followed if it changes while the page is open. The
 *    first logo is then the static icon.
 */
export function useLogoRotation(count: number, { paused = false }: { paused?: boolean } = {}): number {
  const [index, setIndex] = useState(0);
  const [still, setStill] = useState(true);

  useEffect(() => {
    setStill(prefersReducedMotion());
    let query: MediaQueryList | undefined;
    try {
      query = window.matchMedia?.(REDUCED_MOTION);
    } catch {
      query = undefined;
    }
    if (!query?.addEventListener) return;
    const onChange = (e: MediaQueryListEvent) => setStill(e.matches);
    query.addEventListener('change', onChange);
    return () => query?.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (still || paused || count < 2) return;
    return onBeat(() => setIndex((i) => (i + 1) % count));
  }, [still, paused, count]);

  return index;
}
