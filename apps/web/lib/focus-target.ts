/**
 * A link that opens one card of a page: `?focus=<name>` brings the element
 * marked `data-focus-target="<name>"` into view and gives it the focus, with
 * a short highlight (`data-focused`, globals.css). The chat's connection
 * buttons use it, so the person lands on the exact card and not at the top of
 * a long page. The card may arrive after the page (a panel that loads its
 * data): it is looked for a few seconds, then left alone.
 */

import { useEffect } from 'react';

export const FOCUS_PARAM = 'focus';
export const FOCUS_ATTR = 'data-focus-target';

/** How long a card is looked for, and how often. */
const WAIT_MS = 8_000;
const EVERY_MS = 100;
/** How long the highlight stays. */
const MARK_MS = 2_500;

/** The card a page address asks for: a plain name only, or null. */
export function focusTargetOf(search: string): string | null {
  const name = new URLSearchParams(search).get(FOCUS_PARAM);
  return name && /^[a-z][a-z0-9-]{0,30}$/.test(name) ? name : null;
}

/**
 * The card was shown: its mark leaves the address, or a tab of the page drawn
 * again (or a reload) would bring it into view and highlight it once more.
 * `null` as the state, never Next's own (`connect-panel.tsx` says why).
 */
function forgetFocusParam(): void {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(FOCUS_PARAM)) return;
    url.searchParams.delete(FOCUS_PARAM);
    window.history.replaceState(null, '', url);
  } catch {
    /* an address that cannot be rewritten keeps its mark */
  }
}

/** Bring the card `name` into view and focus it once it is on the page. Returns a stop. */
export function focusWhenShown(name: string): () => void {
  let waited = 0;
  let mark: ReturnType<typeof setTimeout> | null = null;
  const timer = setInterval(() => {
    waited += EVERY_MS;
    const el = document.querySelector<HTMLElement>(`[${FOCUS_ATTR}="${name}"]`);
    if (!el) {
      if (waited >= WAIT_MS) clearInterval(timer);
      return;
    }
    clearInterval(timer);
    let reduce = false;
    try {
      reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      /* no media queries: move as usual */
    }
    el.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
    el.focus({ preventScroll: true });
    el.setAttribute('data-focused', '');
    mark = setTimeout(() => el.removeAttribute('data-focused'), MARK_MS);
    forgetFocusParam();
  }, EVERY_MS);
  return () => {
    clearInterval(timer);
    if (mark) clearTimeout(mark);
  };
}

/** The page's `?focus=` card, brought into view once on mount (`focusWhenShown`). */
export function useFocusTarget(): void {
  useEffect(() => {
    const name = focusTargetOf(window.location.search);
    return name ? focusWhenShown(name) : undefined;
  }, []);
}

/** The highlight a focused card wears while `data-focused` is on it. */
export const FOCUS_RING = 'scroll-mt-4 rounded-xl outline-none data-[focused]:ring-2 data-[focused]:ring-ring data-[focused]:ring-offset-2 data-[focused]:ring-offset-background';
