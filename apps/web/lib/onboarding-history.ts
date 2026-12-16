/**
 * The entries the onboarding wizard adds to the browser's history, one per
 * screen move, and how it takes them back out.
 *
 * The count travels in each entry's own state, which a reload keeps: a page
 * loaded again on a step still knows how many entries are behind it.
 */
import { stepParam } from './onboarding';

/** How many entries the wizard added before this one. */
const ENTRIES = 'wizardEntries';
const entriesIn = (): number => Number(window.history.state?.[ENTRIES]) || 0;

declare global {
  interface Window {
    /** Set while `rewindSteps` waits for its move: `hideRewind` calls it and stops the event there. */
    __wizardRewound?: () => void;
  }
}

export function pushStep(index: number): void {
  window.history.pushState({ [ENTRIES]: entriesIn() + 1 }, '', stepParam(index));
}

/**
 * Put the address of the screen the person still sees back on the entry
 * `rewindSteps` left, when the completion failed: the next history event a
 * tag hears would otherwise count a view of the first step. The entry and its
 * state stay, so a retry has nothing more to take out.
 */
export function restoreStep(index: number): void {
  // The wizard's own state, as `pushStep` writes it, never Next's: handed its
  // own state back, Next's router keeps the old address and puts it back on
  // the next server action (`connect-panel.tsx` learned it).
  window.history.replaceState({ [ENTRIES]: entriesIn() }, '', stepParam(index));
}

/**
 * Keep the move of `rewindSteps` from everyone else: no one went back, and the
 * page's tags would count one more view of the first step.
 *
 * Call it as the page mounts, not as the move starts: Chrome calls the
 * window's `popstate` listeners in the order they were added, a capturing one
 * included, so only an earlier listener can stop the event.
 */
export function hideRewind(): () => void {
  const onPop = (event: PopStateEvent) => {
    if (!window.__wizardRewound) return;
    event.stopImmediatePropagation();
    window.__wizardRewound();
  };
  window.addEventListener('popstate', onPop, true);
  return () => window.removeEventListener('popstate', onPop, true);
}

/**
 * `hideRewind` for the tag manager's own snippet (`PlatformGtm`), ahead of the
 * container: its tags may be listening before the wizard mounts, when the
 * person comes from another page of the app in the same document.
 */
export const HIDE_REWIND_SNIPPET =
  "window.addEventListener('popstate',function(e){if(window.__wizardRewound){e.stopImmediatePropagation();window.__wizardRewound()}},true);";

/** Go back to the wizard's first entry. Needs `hideRewind` listening. */
export async function rewindSteps(): Promise<void> {
  const entries = entriesIn();
  if (!entries) return;
  await new Promise<void>((resolve) => {
    const done = () => {
      window.clearTimeout(timer);
      window.__wizardRewound = undefined;
      window.setTimeout(resolve, 0);
    };
    // A browser that never answers must not hold the person here.
    const timer = window.setTimeout(done, 1000);
    window.__wizardRewound = done;
    window.history.go(-entries);
  });
}
