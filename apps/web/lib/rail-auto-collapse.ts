/**
 * A page can ask the desktop rail to rest collapsed for a while (the home's
 * chat with Dapti, once a conversation fills the screen) without touching the
 * person's saved preference (the `forms.nav.collapsed` cookie): the request is
 * held here, in memory, and the shell (`admin-shell.tsx`) reads it.
 *
 * Expanding the rail while a request holds is the person's answer to THAT
 * request: the rail stays open until the page lets go of it (a new
 * conversation, leaving the home) or asks again for another conversation
 * (`rearmRailAutoCollapse`, a conversation opened from the history). Their
 * saved preference is not written either way.
 *
 * The answer used to be kept for the whole tab in `sessionStorage`: one click
 * on the rail during a conversation turned the collapse off for every later
 * conversation of the tab, reloads included, which read as the feature not
 * working at all. Nothing is kept across loads now, and the old key is
 * removed the first time it is seen.
 */

const LEGACY_DECLINED_KEY = 'forms.nav.autoCollapse.declined';

let requested = false;
let declined = false;
let legacyCleared = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

function clearLegacy(): void {
  if (legacyCleared) return;
  legacyCleared = true;
  try {
    window.sessionStorage.removeItem(LEGACY_DECLINED_KEY);
  } catch {
    // Storage blocked: nothing was kept there either.
  }
}

export function subscribeRailAutoCollapse(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The rail should rest collapsed now: a page asks for it and the person did not open it during this request. */
export function railAutoCollapsed(): boolean {
  return requested && !declined;
}

/**
 * The server never collapses on a page's behalf: the server's markup is the
 * saved preference, and on a reload of the home with a conversation kept in
 * the tab the rail folds as the page hydrates (the home asks from its first
 * layout effect, before the conversation is read).
 */
export function railAutoCollapsedOnServer(): boolean {
  return false;
}

/** Ask for the collapse (true) or let it go (false). Letting go forgets the person's answer to it. */
export function setRailAutoCollapse(on: boolean): void {
  clearLegacy();
  if (requested === on) return;
  requested = on;
  if (!on) declined = false;
  emit();
}

/**
 * The wizard's arrival in the chat with Dapti (`lib/rail-arrival.ts`): the
 * server drew the rail collapsed, and the request is taken from the shell's
 * first render in the browser, before the home that will ask for it has
 * streamed in. Without it the rail would open between the two and fold again.
 * The home takes it over from there (and lets go of it when it leaves).
 * Silent: it is called while rendering, and it only states what is drawn.
 */
export function holdRailAutoCollapseForArrival(): void {
  if (requested) return;
  requested = true;
  declined = false;
}

/**
 * A new conversation while the request already holds (one opened from the
 * history over another): it asks again, as a first message would.
 */
export function rearmRailAutoCollapse(): void {
  if (!declined) return;
  declined = false;
  emit();
}

/** The person opened the rail while it rested collapsed: it stays open for this request. */
export function declineRailAutoCollapse(): void {
  if (declined) return;
  declined = true;
  emit();
}

/** Tests only: back to nothing requested and nothing declined. */
export function resetRailAutoCollapseForTests(): void {
  requested = false;
  declined = false;
  legacyCleared = false;
  emit();
}
