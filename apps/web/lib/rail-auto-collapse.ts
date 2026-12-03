/**
 * A page can ask the desktop rail to rest collapsed for a while (the home's
 * chat with Dapti, once a conversation fills the screen) without touching the
 * person's saved preference (the `forms.nav.collapsed` cookie): the request is
 * held here, in memory, and the shell (`admin-shell.tsx`) reads it.
 *
 * Expanding the rail while a request holds is the person's answer to it: the
 * rail stays open for the rest of the tab's visit (`sessionStorage`), and the
 * next requests are ignored. Their saved preference is not written either way.
 */

const DECLINED_KEY = 'forms.nav.autoCollapse.declined';

let requested = false;
let declined: boolean | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

function readDeclined(): boolean {
  if (declined !== null) return declined;
  try {
    declined = window.sessionStorage.getItem(DECLINED_KEY) === '1';
  } catch {
    declined = false;
  }
  return declined;
}

export function subscribeRailAutoCollapse(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The rail should rest collapsed now: a page asks for it and the person did not decline it. */
export function railAutoCollapsed(): boolean {
  return requested && !readDeclined();
}

/** The server never collapses on a page's behalf: the first paint is the saved preference. */
export function railAutoCollapsedOnServer(): boolean {
  return false;
}

/** Ask for the collapse (true) or let it go (false). */
export function setRailAutoCollapse(on: boolean): void {
  if (requested === on) return;
  requested = on;
  emit();
}

/** The person opened the rail while it rested collapsed: it stays open for this tab. */
export function declineRailAutoCollapse(): void {
  declined = true;
  try {
    window.sessionStorage.setItem(DECLINED_KEY, '1');
  } catch {
    // Storage blocked: declined until the page reloads.
  }
  emit();
}

/** Tests only: back to nothing requested and nothing declined. */
export function resetRailAutoCollapseForTests(): void {
  requested = false;
  declined = null;
  try {
    window.sessionStorage.removeItem(DECLINED_KEY);
  } catch {
    // ignore
  }
  emit();
}
