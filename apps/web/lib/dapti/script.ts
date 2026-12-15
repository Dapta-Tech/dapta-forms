import type { DaptiOnboardingFlow, DaptiOnboardingStart, DaptiOnboardingTurn } from './onboarding-context';
import type { RecursosContext } from './script-recursos';
import type { DaptiScriptDemo } from './demo-tour';

/**
 * The scripted onboarding of the Dapti home: fixed steps the page draws by
 * itself (a question of Dapti with a block under it), and Dapti's model only
 * for the work inside a step (building the form). Copied from Dapta's own
 * text onboarding: the frontend owns the steps, the model never decides what
 * comes next.
 *
 * Generic: a script is a definition (`DaptiScriptDefinition`), a list of steps
 * with the block each one draws and the step it hands to. This module keeps
 * the state, moves it, and keeps it per workspace in the browser's local
 * storage, so a reload in the middle of the script comes back on the same step
 * and a first turn that went out is never sent again. Once a script ends it
 * stays ended for that workspace: it never starts a second time.
 *
 * Pure apart from the storage helpers at the end (no React, no fetch).
 */

/** The blocks a step can draw. A new script may add its own. */
export type DaptiScriptBlock =
  | 'url-input'
  | 'scan-progress'
  | 'build-progress'
  | 'next-steps'
  | 'demo-build'
  | 'demo-tour'
  | (string & {});

/** What the person chose under the demo: the engine's three buttons. */
export type DaptiDemoAction = 'adapt' | 'change' | 'publish';

/** Where a step's view sits: above the conversation, as the first turn's answer, or under the conversation. */
export type DaptiScriptPlace = 'before' | 'turn' | 'after';

/** What the steps of a script gathered. Every field optional: each step adds its own. */
export interface DaptiScriptData {
  /** The wizard's answer, in the contract's words. */
  start: DaptiOnboardingStart;
  /** The validated website, or null once the person said they have none. Absent before the question is answered. */
  website?: string | null;
  /** Why there is no website: the person said so, or wrote a placeholder or a social profile. */
  noWebsite?: 'skipped' | 'placeholder' | 'social';
  /** What was read of the website's brand, for the step that shows it (null: nothing could be read). */
  brand?: DaptiScriptBrand | null;
  /** The brand read was saved as the workspace brand kit, so the new form is born with it. */
  brandApplied?: boolean;
  /** The form the first turn created. */
  formId?: string;
  /** The extra card the person opened under the next steps. */
  panel?: 'layout' | 'design' | null;
  /** The form's public link, once published from the next steps. */
  published?: { formId: string; url: string };
  /** `recursos` only: the guide the person came for (`guide=` of the context line). */
  guide?: string;
  adSpend?: string;
  /** `recursos` only: what the page shows of the guide, the recommendations and the offer, read once on arrival. */
  recursos?: RecursosContext;
  /** `recursos` only: the answer to "do you want me to recommend some?"; null when there was nothing to recommend. */
  recsWanted?: boolean | null;
  /**
   * `recursos` only: the recommendations Dapti writes after a Yes (decision 5:
   * the recommendations come from Dapti's AI, not from fixed cards).
   * `pending` once the Yes is in, `sent` once the turn went out (stored first,
   * so a reload never sends it again), `done` once it ended and the script
   * moved on to the offer. Absent in a script kept from before, which showed
   * two cards instead.
   */
  recsTurn?: 'pending' | 'sent' | 'done';
  /** `recursos` only: the person took the form the offer proposed. */
  offerAccepted?: boolean;
  /**
   * `recursos` only: the person said "No, thanks" to the offer. The script
   * ends there (`finished`) with a goodbye line, and its views stay above
   * the free chat until a conversation starts elsewhere (`scriptOwns`).
   */
  offerDeclined?: boolean;
  /**
   * `recursos` only: the PDF asked for on the landing. `pending` until the
   * page starts its download, `started` from then on (stored first, so a
   * reload never downloads it again). Absent when nobody asked for it.
   */
  pdf?: 'pending' | 'started';
  /**
   * The demo form the script opened on (`demo-tour.ts`): shown in the preview,
   * named on every turn of its conversation (`onboarding_demo=`). Absent when
   * the wizard made none (a deployment without templates, a failed create),
   * and dropped when the form is deleted: the script goes on as before demos.
   */
  demo?: DaptiScriptDemo;
  /** What the person chose under the demo. */
  demoAction?: DaptiDemoAction;
  /**
   * The walk through the demo in the preview: `started` once it began (a
   * reload never plays it again), then how it ended. Absent: never played (a
   * phone, where it waits for "See the tour").
   */
  tour?: 'started' | 'completed' | 'stopped';
}

/** What the scan shows of a brand: only what was found. */
export interface DaptiScriptBrand {
  siteName?: string;
  logo?: string;
  primaryColor?: string;
  /** A dForms font id. */
  fontFamily?: string;
  /** The typeface's name as the site writes it. */
  fontName?: string;
}

export interface DaptiScriptStep {
  id: string;
  block: DaptiScriptBlock;
  place: DaptiScriptPlace;
  /** The step after this one, once it has what it needs; null ends the script. */
  next: (data: DaptiScriptData) => string | null;
}

export interface DaptiScriptDefinition {
  flow: DaptiOnboardingFlow;
  /** The first step is where the script starts. */
  steps: readonly DaptiScriptStep[];
}

/** How a script ended. */
export type DaptiScriptEnd =
  /** Its last step was answered. */
  | 'finished'
  /** The person typed something of their own: it went to Dapti as a normal turn. */
  | 'cut'
  /** "New conversation", or another conversation opened from the history. */
  | 'left'
  /** The first turn made no form: the conversation goes on freely. */
  | 'no_form'
  /** A script left running in a tab for too long. */
  | 'expired';

export interface DaptiScriptState {
  v: 1;
  flow: DaptiOnboardingFlow;
  status: 'running' | 'done';
  /** The step on screen now (the last one, once done). */
  step: string;
  /** Every step shown, in order: the transcript the page draws. */
  trail: string[];
  data: DaptiScriptData;
  startedAt: number;
  /** When the first turn went out. Set before it is sent: a reload never sends it again. */
  firstTurnAt?: number;
  /**
   * The first turn ended without an answer (Dapti down, a connection lost and
   * nothing stored, Stop) and made no form. The script stays on its step, so
   * sending it again goes on from there, but nothing is leading the person to
   * a form any more: the shell offers the way out (`scriptLeads`). It stays
   * once set: a button that was offered is not taken away by a retry.
   */
  turnFailed?: true;
  /** The conversation the first turn started; the script's views show only in it. */
  conversationId?: string | null;
  endedBy?: DaptiScriptEnd;
}

export function scriptStep(def: DaptiScriptDefinition, id: string): DaptiScriptStep | null {
  return def.steps.find((s) => s.id === id) ?? null;
}

/** A new script at its first step, or at `from` (a demo starts at its own). */
export function startScript(def: DaptiScriptDefinition, data: DaptiScriptData, now: number = Date.now(), from?: string): DaptiScriptState {
  const first = from ? scriptStep(def, from) : def.steps[0];
  if (!first) throw new Error(`The ${def.flow} script has no step ${from ?? 'at all'}.`);
  return { v: 1, flow: def.flow, status: 'running', step: first.id, trail: [first.id], data, startedAt: now };
}

/**
 * The current step got what it asked for: its data is merged in and the script
 * moves to the step it hands to, or ends there. A script that is not running,
 * or a step that is not the current one, changes nothing.
 */
export function advanceScript(
  def: DaptiScriptDefinition,
  state: DaptiScriptState,
  from: string,
  patch: Partial<DaptiScriptData> = {},
): DaptiScriptState {
  if (state.status !== 'running' || state.step !== from) return state;
  const step = scriptStep(def, from);
  if (!step) return endScript(state, 'finished');
  const data = { ...state.data, ...patch };
  const nextId = step.next(data);
  const next = nextId ? scriptStep(def, nextId) : null;
  if (!next) return { ...state, data, status: 'done', endedBy: 'finished' };
  return { ...state, data, step: next.id, trail: state.trail.includes(next.id) ? state.trail : [...state.trail, next.id] };
}

/** Change the current step's data without moving (an extra card opened under the next steps). */
export function patchScript(state: DaptiScriptState, patch: Partial<DaptiScriptData>): DaptiScriptState {
  return state.status === 'running' ? { ...state, data: { ...state.data, ...patch } } : state;
}

/** End the script where it is. An ended script keeps how it ended first. */
export function endScript(state: DaptiScriptState, by: DaptiScriptEnd): DaptiScriptState {
  return state.status === 'running' ? { ...state, status: 'done', endedBy: by } : state;
}

/** The first turn goes out now: from here on, nothing sends it again. */
export function markFirstTurn(state: DaptiScriptState, now: number = Date.now()): DaptiScriptState {
  return state.firstTurnAt ? state : { ...state, firstTurnAt: now };
}

/** The first turn ended with no answer (`turnFailed`). Changes nothing before it went out, after its step, or once a form exists. */
export function failFirstTurn(state: DaptiScriptState): DaptiScriptState {
  if (state.status !== 'running' || state.step !== 'build' || !state.firstTurnAt || state.data.formId || state.turnFailed) return state;
  return { ...state, turnFailed: true };
}

/** The first turn's conversation, once Dapti named it. Only the first name counts. */
export function nameScriptConversation(state: DaptiScriptState, conversationId: string): DaptiScriptState {
  return state.conversationId ? state : { ...state, conversationId };
}

/** The step's place in the definition, for the views (`before`, `turn`, `after`). */
export function placeOf(def: DaptiScriptDefinition, id: string): DaptiScriptPlace | null {
  return scriptStep(def, id)?.place ?? null;
}

/**
 * Whether the script's views belong to the conversation on screen: while it
 * runs before its first turn (there is no conversation yet), in the
 * conversation its first turn (or the message that cut it) started, and in
 * between, until Dapti names that conversation. A script left with no
 * conversation of its own is marked `NO_CONVERSATION` and shows nowhere.
 */
export function scriptOwns(state: DaptiScriptState | null, conversationId: string | null): boolean {
  if (!state) return false;
  if (state.conversationId) return state.conversationId === conversationId;
  if (conversationId !== null) return false;
  // Ended by a message that went out (typed, or sent by the next steps): its
  // conversation is the script's, once Dapti names it.
  if (state.status === 'running') return true;
  if (state.endedBy !== 'cut' && state.endedBy !== 'finished') return false;
  return Boolean(state.firstTurnAt) || declinedOnScreen(state);
}

/**
 * A resource hub script the person ended with "No, thanks" before anything
 * went to Dapti: its steps and Dapti's goodbye stay above the free chat, for
 * as long as a running script would (`SCRIPT_MAX_AGE_MS`), then the home is
 * the start page again.
 */
export function declinedOnScreen(state: DaptiScriptState, now: number = Date.now()): boolean {
  return Boolean(state.data.offerDeclined) && !state.firstTurnAt && now - state.startedAt <= SCRIPT_MAX_AGE_MS;
}

/** The `conversationId` of a script that ended with no conversation of its own: it belongs to none. */
export const NO_CONVERSATION = '-';

/**
 * What the turn the person sends now tells Dapti (`DaptiOnboardingTurn`):
 *  - `first`: the script's own first turn, with `onboarding_start`;
 *  - `cut`: a message of their own before the first turn went out, with what
 *    the script gathered and no `onboarding_start`;
 *  - nothing once the first turn went out: the context is in the thread.
 */
export function scriptTurn(state: DaptiScriptState, kind: 'first' | 'cut'): DaptiOnboardingTurn {
  // A demo is edited, never built: its turns name it and never ask to build.
  const demo = demoTurn(state);
  if (demo) return demo;
  const d = state.data;
  const turn: DaptiOnboardingTurn = { flow: state.flow };
  if (kind === 'first') turn.start = d.start;
  else turn.useCase = d.start;
  withWebsite(turn, d);
  if (state.flow === 'recursos') {
    if (d.guide) turn.guide = d.guide;
    if (d.adSpend) turn.adSpend = d.adSpend;
  }
  return turn;
}

/** The website the script knows, its brand applied, or that the person has none (`no_website=1`). */
function withWebsite(turn: DaptiOnboardingTurn, d: DaptiScriptData): void {
  if (d.website) {
    turn.website = d.website;
    if (d.brandApplied) turn.brand = 'applied';
  } else if (d.website === null) {
    // "I don't have a website", a placeholder or a social profile: none to ask for.
    turn.noWebsite = true;
  }
}

/**
 * What every turn of a demo's conversation tells Dapti: the demo, the website
 * once it is known and whether its brand was applied (`onboarding_demo=`,
 * `website=`, `brand=`). Null when the script has no demo.
 */
export function demoTurn(state: DaptiScriptState): DaptiOnboardingTurn | null {
  const d = state.data;
  if (!d.demo) return null;
  const turn: DaptiOnboardingTurn = { flow: state.flow, demo: d.demo.formId };
  withWebsite(turn, d);
  if (state.flow === 'recursos') {
    if (d.guide) turn.guide = d.guide;
    if (d.adSpend) turn.adSpend = d.adSpend;
  }
  return turn;
}

/**
 * Whether a turn sent now in `conversationId` belongs to the script's
 * conversation, for the context it carries (`demoTurn`): the one it named, or,
 * before Dapti named one, the empty chat it runs in. Never a conversation the
 * person opened or started after it (`left`), nor a script left too long.
 */
export function scriptContextOwns(state: DaptiScriptState | null, conversationId: string | null): boolean {
  if (!state) return false;
  if (state.conversationId) return state.conversationId === conversationId;
  if (conversationId !== null) return false;
  return state.status === 'running' || state.endedBy === 'cut' || state.endedBy === 'finished';
}

/**
 * The demo form is gone (deleted in the builder, in another tab): the script
 * goes on as it did before demos. Before anything went to Dapti it starts over
 * at the website question, the general script's first step, drawn without the
 * demo's steps; with the website already asked it keeps its step, and its first
 * turn builds a form as the general one does. After that the turns just stop
 * naming it.
 */
export function dropDemo(state: DaptiScriptState): DaptiScriptState {
  const d = state.data;
  if (!d.demo) return state;
  const { demo, demoAction: _action, tour: _tour, ...rest } = d;
  const before = state.status === 'running' && !state.firstTurnAt;
  if (!before) return { ...state, data: rest.formId === demo.formId ? withoutForm(rest) : rest };
  const data = withoutForm(rest);
  if (state.step === 'demo' || state.step === 'tour') {
    const trail = state.trail.filter((t) => t !== 'demo' && t !== 'tour' && t !== 'website');
    return { ...state, data, step: 'website', trail: [...trail, 'website'] };
  }
  if (state.step === 'next') return { ...state, data, status: 'done', endedBy: 'no_form' };
  return { ...state, data };
}

function withoutForm(data: DaptiScriptData): DaptiScriptData {
  const { formId: _formId, published: _published, ...rest } = data;
  return rest;
}

// --- Storage -------------------------------------------------------------------

/** One key per workspace, in local storage: the script is the workspace's, not the tab's. */
export const scriptKey = (workspace: string) => `dapti:script:${workspace}`;

/** A script left running longer than this is closed when the home finds it (`expired`). */
export const SCRIPT_MAX_AGE_MS = 24 * 60 * 60_000;

function local(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function isState(value: unknown): value is DaptiScriptState {
  const s = value as Partial<DaptiScriptState> | null;
  return (
    !!s &&
    s.v === 1 &&
    (s.status === 'running' || s.status === 'done') &&
    typeof s.step === 'string' &&
    Array.isArray(s.trail) &&
    s.trail.every((t) => typeof t === 'string') &&
    typeof s.startedAt === 'number' &&
    !!s.data &&
    typeof s.data === 'object' &&
    typeof (s.data as DaptiScriptData).start === 'string'
  );
}

/** The workspace's script, or null when it never had one (or what is kept cannot be read). */
export function readScript(workspace: string): DaptiScriptState | null {
  const raw = local()?.getItem(scriptKey(workspace));
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    return isState(value) ? value : null;
  } catch {
    return null;
  }
}

/** Keep the workspace's script. Storage blocked or full: the script still runs, it just will not come back on a reload. */
export function storeScript(workspace: string, state: DaptiScriptState): void {
  try {
    local()?.setItem(scriptKey(workspace), JSON.stringify(state));
  } catch {
    /* nothing kept */
  }
  // What was kept, not what was asked: with storage blocked the shell has
  // nothing to read, so it holds nothing back either (`scriptOnScreen`).
  emitScripts();
}

/**
 * The workspace keeps a running script whose first turn started no
 * conversation yet: the home draws its steps instead of the start page, so a
 * reload in the middle of the script does not flash the empty home first.
 */
export function hasRunningScript(workspace: string): boolean {
  const s = readScript(workspace);
  if (!s || s.conversationId) return false;
  // A resource hub script ended with "No, thanks" keeps its steps on the home too (`declinedOnScreen`).
  if (s.status !== 'running') return declinedOnScreen(s);
  return Date.now() - s.startedAt <= SCRIPT_MAX_AGE_MS;
}

// --- A script on screen, for the shell -------------------------------------------

/**
 * Whether the workspace's onboarding script is in progress: running, and not
 * left so long that the home closes it when it finds it (`SCRIPT_MAX_AGE_MS`).
 *
 * Unlike `hasRunningScript` it does not care whether the first turn already
 * started a conversation: the script is still on screen in that conversation.
 */
export function scriptRunning(workspace: string): boolean {
  const s = readScript(workspace);
  return !!s && s.status === 'running' && Date.now() - s.startedAt <= SCRIPT_MAX_AGE_MS;
}

/** The Dapti home, the one page that draws the onboarding script. */
export const SCRIPT_HOME_PATH = '/admin';

/**
 * The address of an arrival from the wizard or the resource hub
 * (`?start=chat`, read by app/admin/page.tsx and lib/hub-entry.ts). The home
 * draws that script on its first render, stores it right after and takes the
 * parameter out of the address (dapti-home.tsx): until then the address is
 * all the shell has to know a script is coming, and the page may still be
 * loading under the shell (app/admin/loading.tsx).
 */
export function scriptArrival(search: string): boolean {
  return new URLSearchParams(search).get('start') === 'chat';
}

/**
 * Whether Dapti's onboarding script is on screen: the home (`pathname`), on
 * an arrival from the wizard (`search`) or with the workspace's script in
 * progress. While it is, the dashboard shell holds back what would interrupt
 * it (the announcement's pop-up, the referral banner, the toasts nobody asked
 * for; see `components/admin-shell.tsx`). They come back when it ends, and on
 * any other page: a script left on its next steps (a form published, then off
 * to Forms) keeps running until the person moves on in the chat, and it is
 * only on screen on the home.
 */
export function scriptOnScreen(workspace: string, pathname: string, search: string): boolean {
  return pathname === SCRIPT_HOME_PATH && (scriptArrival(search) || scriptRunning(workspace));
}

/**
 * Whether the script on screen is leading the person to a form now: on screen,
 * and its first turn did not fail (`turnFailed`). While it is, and there is no
 * form yet, the shell keeps "I'll finish later" back.
 */
export function scriptLeads(workspace: string, pathname: string, search: string): boolean {
  return scriptOnScreen(workspace, pathname, search) && !readScript(workspace)?.turnFailed;
}

const scriptListeners = new Set<() => void>();

function emitScripts(): void {
  for (const l of scriptListeners) l();
}

/**
 * Called on every `storeScript` of this tab, and when another tab of the same
 * browser changes a kept script (the `storage` event, which never fires in the
 * tab that wrote). For `useSyncExternalStore` with `scriptOnScreen`.
 */
export function subscribeScripts(listener: () => void): () => void {
  scriptListeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key.startsWith(scriptKey(''))) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    scriptListeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/**
 * The class on `<html>` while the script is on screen (`scriptOnScreen`), so
 * the parts of the shell the server draws (the referral banner) are hidden
 * from the first paint of a load of the home in the middle of the script,
 * before the shell hydrates and reads the browser itself (globals.css). Put
 * on by `scriptProbeScript` on a load; from then on the shell keeps it in step
 * with what it reads (`markQuiet`). Read by what the shell does not draw and
 * that would interrupt too (the time zone toast, `shellQuiet`).
 */
export const SCRIPT_QUIET_CLASS = 'dapti-script-running';

/** Put on or take off `SCRIPT_QUIET_CLASS`. */
export function markQuiet(on: boolean): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle(SCRIPT_QUIET_CLASS, on);
}

/** The shell holds its interruptions back now (`SCRIPT_QUIET_CLASS`). */
export function shellQuiet(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.classList.contains(SCRIPT_QUIET_CLASS);
}

/**
 * The inline script that sets `SCRIPT_QUIET_CLASS` before the first paint, as
 * the admin layout renders it: `scriptOnScreen` written out (the home, on an
 * arrival or with a script in progress for this workspace in this browser).
 * Only the account id is put in it, as a JSON string with `<` escaped.
 */
export function scriptProbeScript(workspace: string): string {
  const key = JSON.stringify(scriptKey(workspace)).replace(/</g, '\\u003c');
  return (
    `try{if(location.pathname===${JSON.stringify(SCRIPT_HOME_PATH)}){` +
    `var q=new URLSearchParams(location.search).get('start')==='chat';` +
    `if(!q){var r=window.localStorage.getItem(${key}),s=r&&JSON.parse(r);` +
    `q=!!s&&s.status==='running'&&typeof s.startedAt==='number'&&Date.now()-s.startedAt<=${SCRIPT_MAX_AGE_MS}}` +
    `if(q)document.documentElement.classList.add(${JSON.stringify(SCRIPT_QUIET_CLASS)})}}catch(e){}`
  );
}
