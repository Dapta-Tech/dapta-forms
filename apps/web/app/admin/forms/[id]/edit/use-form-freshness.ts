'use client';

/**
 * Keeps the builder current with the form the server holds.
 *
 * The editor learns the row's stamp only from its own writes, so a change
 * made somewhere else (another tab, a teammate, Dapti) used to surface only
 * when this editor's next save was refused. This hook reads the form again
 * when the person comes back to the tab (window `focus`, the tab becoming
 * visible) and every 30 s while it is visible, and hands the editor what
 * `decideFreshness` makes of the answer.
 *
 * Rules: no read on mount (the page just loaded this version); none while the
 * tab is hidden (no data or battery spent on a tab nobody sees); none while
 * `canCheck` says no (a save in flight or a conflict already open will find
 * out, or already did); one read at a time, and a trigger that arrives while
 * one is in flight gets one more read after it. After the read, the editor's state
 * is looked at again: a result is dropped when the stamp moved meanwhile (its
 * own save landed) or the person started editing.
 *
 * Callers pass a ref-read options object, as with `useAutosave`: the hook
 * subscribes once and always sees the latest callbacks.
 */
import { useCallback, useEffect, useRef } from 'react';
import {
  decideFreshness,
  type FreshnessDecision,
  type FreshnessLocal,
  type FreshnessServer,
} from '@/lib/form-freshness';

export const FRESHNESS_INTERVAL_MS = 30_000;

export interface UseFormFreshnessOptions<V extends FreshnessServer> {
  /** Read the form as the server holds it now; null when the read failed. */
  read: () => Promise<V | null>;
  /** The editor's state, read synchronously before and after the read. */
  getLocal: () => FreshnessLocal;
  /** Whether a check may run now (autosave idle, no conflict open). */
  canCheck: () => boolean;
  /** What the read means for the screen. Never called with `none`. */
  onDecision: (decision: Exclude<FreshnessDecision, 'none'>, view: V) => void;
}

export function useFormFreshness<V extends FreshnessServer>(
  options: UseFormFreshnessOptions<V>,
): { checkNow: () => Promise<void> } {
  const optsRef = useRef(options);
  optsRef.current = options;
  const inFlight = useRef(false);
  /** A trigger arrived while a read was in flight: read once more after it. */
  const queued = useRef(false);
  const alive = useRef(true);

  const checkNow = useCallback(async () => {
    if (!alive.current) return;
    if (inFlight.current) {
      // The change may have landed after the read in flight was sent, so
      // that read cannot speak for this trigger. One follow up covers any
      // number of triggers.
      queued.current = true;
      return;
    }
    inFlight.current = true;
    try {
      do {
        queued.current = false;
        await checkOnce();
      } while (queued.current && alive.current);
    } finally {
      inFlight.current = false;
      queued.current = false;
    }

    async function checkOnce() {
      const opts = optsRef.current;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (!opts.canCheck()) return;
      const before = opts.getLocal().stamp;
      let view: V | null = null;
      try {
        view = await opts.read();
      } catch {
        view = null;
      }
      const now = optsRef.current;
      if (!alive.current || !view || !now.canCheck()) return;
      const local = now.getLocal();
      if (local.stamp !== before) return;
      const decision = decideFreshness(local, view);
      if (decision !== 'none') now.onDecision(decision, view);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    let timer: ReturnType<typeof setInterval> | null = null;
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const start = () => {
      if (timer) return;
      timer = setInterval(() => void checkNow(), FRESHNESS_INTERVAL_MS);
    };
    const onFocus = () => void checkNow();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        stop();
        return;
      }
      start();
      void checkNow();
    };
    if (document.visibilityState !== 'hidden') start();
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      alive.current = false;
      stop();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [checkNow]);

  return { checkNow };
}
