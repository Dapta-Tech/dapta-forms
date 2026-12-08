/**
 * The workspace switch, as the browser runs it. Shared by every place that
 * changes workspace (the rail and drawer switcher, the Workspaces page, the
 * staff estate rows, "New workspace", and "Reload in" after a switch in
 * another tab), so they all land the same way:
 *
 *  1. a full-screen "Switching to {name}" state shows at once;
 *  2. the server action rewrites the workspace cookie (it no longer
 *     redirects: the browser owns the navigation);
 *  3. the chat with Dapti forgets what this tab kept for the workspace it
 *     leaves and the one it enters, so the new home opens empty;
 *  4. a full document navigation REPLACES the page with the admin home.
 *
 * Why a full navigation and not a client one: every client-side store of the
 * old workspace (the home's in-memory snapshot, the chat's pin, the router's
 * cache of pages drawn for the old workspace, a stream still reading) goes
 * with the document, so nothing of the old workspace can be painted in the
 * new one. `replace` keeps Back from returning to a page of the old one.
 *
 * The state survives the navigation in session storage (`PENDING_KEY`): an
 * inline script in the admin layout (`switchProbeScript`) puts the same
 * overlay up before the first paint of the new page, and the provider
 * (components/workspace-switch.tsx) takes it over on hydration and keeps it
 * until the new home has rendered, never less than `SWITCH_MIN_MS` in all and
 * never more than `SWITCH_SAFETY_MS`.
 *
 * Nothing here goes into a URL; only a workspace's display name and id.
 */

/** Session storage key of a switch whose landing has not rendered yet. */
export const PENDING_KEY = 'dforms:workspace-switch';

/** The class the probe script puts on `<html>` before the first paint (globals.css draws the overlay). */
export const SWITCHING_CLASS = 'ws-switching';

/** The CSS custom property holding the overlay's text, as a CSS string. */
export const SWITCHING_LABEL_VAR = '--ws-switch-label';

/** The overlay never flashes: it stays at least this long from the click. */
export const SWITCH_MIN_MS = 500;

/**
 * The screen is never left blurred: the call is capped by `callAction`
 * (15 s), and past this from the navigation the landing's overlay goes
 * whatever happened.
 */
export const SWITCH_SAFETY_MS = 15_000;

/** A switch on its way: where to, and when it started. */
export interface PendingSwitch {
  /** The account entered, or null when it is not known (never for a landing). */
  accountId: string | null;
  name: string;
  /** The click: the overlay's minimum counts from here. */
  startedAt: number;
  /** The navigation to the new page: the landing's safety cap counts from here. */
  navAt: number;
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** Remember the switch across the navigation (best effort: blocked storage only loses the overlay on the new page). */
export function storePendingSwitch(pending: PendingSwitch): void {
  try {
    storage()?.setItem(PENDING_KEY, JSON.stringify(pending));
  } catch {
    /* storage full or blocked */
  }
}

/** The switch the new page is landing from, or null. A stale or broken one is dropped. */
export function readPendingSwitch(now: number = Date.now()): PendingSwitch | null {
  const s = storage();
  const raw = s?.getItem(PENDING_KEY);
  if (!raw) return null;
  let value: Partial<PendingSwitch> | null = null;
  try {
    value = JSON.parse(raw) as Partial<PendingSwitch>;
  } catch {
    value = null;
  }
  const ok =
    value &&
    typeof value.name === 'string' &&
    typeof value.startedAt === 'number' &&
    Number.isFinite(value.startedAt) &&
    typeof value.navAt === 'number' &&
    Number.isFinite(value.navAt) &&
    now - value.navAt >= 0 &&
    now - value.navAt < SWITCH_SAFETY_MS &&
    (value.accountId === null || typeof value.accountId === 'string');
  if (!ok) {
    clearPendingSwitch();
    return null;
  }
  return { accountId: value!.accountId ?? null, name: value!.name!, startedAt: value!.startedAt!, navAt: value!.navAt! };
}

export function clearPendingSwitch(): void {
  try {
    storage()?.removeItem(PENDING_KEY);
  } catch {
    /* blocked */
  }
}

/** How much longer the overlay stays so that it is on screen `SWITCH_MIN_MS` in all. */
export function minRemaining(startedAt: number, now: number = Date.now()): number {
  return Math.max(0, SWITCH_MIN_MS - (now - startedAt));
}

/** "Switching to {name}" with the name filled in. */
export function switchingLabel(template: string, name: string): string {
  return template.replace('{name}', () => name);
}

/**
 * The inline script the admin layout renders: on a page loaded by a switch
 * (a fresh `PENDING_KEY`), it puts `SWITCHING_CLASS` on `<html>` and the
 * overlay's text in `SWITCHING_LABEL_VAR` before anything paints, so the
 * overlay that covered the old page is still there on the new one until the
 * provider takes over. `template` is the localized "Switching to {name}";
 * it is put in as a JSON string with `<` escaped, the name is read from the
 * tab's own storage and set as a CSS string, never as markup.
 */
export function switchProbeScript(template: string): string {
  const tpl = JSON.stringify(template).replace(/</g, '\\u003c');
  return (
    `try{var r=window.sessionStorage.getItem(${JSON.stringify(PENDING_KEY)});` +
    `if(r){var p=JSON.parse(r),d=Date.now()-p.navAt;` +
    `if(typeof p.name==='string'&&d>=0&&d<${SWITCH_SAFETY_MS}){var e=document.documentElement;` +
    `e.classList.add(${JSON.stringify(SWITCHING_CLASS)});` +
    `e.style.setProperty(${JSON.stringify(SWITCHING_LABEL_VAR)},JSON.stringify(${tpl}.replace('{name}',function(){return p.name})))}}}catch(x){}`
  );
}

/** Where every switch lands: the admin home, with the chat with Dapti when the deployment has it. */
export const SWITCH_LANDING_PATH = '/admin';
