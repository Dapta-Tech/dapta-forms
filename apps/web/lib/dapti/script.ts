import type { DaptiOnboardingFlow, DaptiOnboardingStart, DaptiOnboardingTurn } from './onboarding-context';
import type { RecursosContext } from './script-recursos';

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
export type DaptiScriptBlock = 'url-input' | 'scan-progress' | 'build-progress' | 'next-steps' | (string & {});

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
  /** `recursos` only: their monthly ad spend bucket (`ad_spend=`). */
  adSpend?: string;
  /** `recursos` only: what the page shows of the guide, the recommendations and the offer, read once on arrival. */
  recursos?: RecursosContext;
  /** `recursos` only: the answer to "do you want me to recommend some?"; null when there was nothing to recommend. */
  recsWanted?: boolean | null;
  /** `recursos` only: the person took the form the offer proposed. */
  offerAccepted?: boolean;
  /** `recursos` only: the person opened Dapta from the voice agent offer. */
  voiceClicked?: boolean;
  /**
   * `recursos` only: the PDF asked for on the landing. `pending` until the
   * page starts its download, `started` from then on (stored first, so a
   * reload never downloads it again). Absent when nobody asked for it.
   */
  pdf?: 'pending' | 'started';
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
  /** The conversation the first turn started; the script's views show only in it. */
  conversationId?: string | null;
  endedBy?: DaptiScriptEnd;
}

export function scriptStep(def: DaptiScriptDefinition, id: string): DaptiScriptStep | null {
  return def.steps.find((s) => s.id === id) ?? null;
}

/** A new script at its first step. */
export function startScript(def: DaptiScriptDefinition, data: DaptiScriptData, now: number = Date.now()): DaptiScriptState {
  const first = def.steps[0];
  if (!first) throw new Error(`The ${def.flow} script has no steps.`);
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
  return state.status === 'running' || (state.endedBy === 'cut' && Boolean(state.firstTurnAt));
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
  const d = state.data;
  const turn: DaptiOnboardingTurn = { flow: state.flow };
  if (kind === 'first') turn.start = d.start;
  else turn.useCase = d.start;
  if (d.website) {
    turn.website = d.website;
    if (d.brandApplied) turn.brand = 'applied';
  }
  if (state.flow === 'recursos') {
    if (d.guide) turn.guide = d.guide;
    if (d.adSpend) turn.adSpend = d.adSpend;
  }
  return turn;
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
}

/**
 * The workspace keeps a running script whose first turn started no
 * conversation yet: the home draws its steps instead of the start page, so a
 * reload in the middle of the script does not flash the empty home first.
 */
export function hasRunningScript(workspace: string): boolean {
  const s = readScript(workspace);
  return !!s && s.status === 'running' && !s.conversationId && Date.now() - s.startedAt <= SCRIPT_MAX_AGE_MS;
}
