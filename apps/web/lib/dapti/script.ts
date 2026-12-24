import type { BrandKit } from '@quill/types';
import type { DaptiOnboardingAbout, DaptiOnboardingFlow, DaptiOnboardingStart, DaptiOnboardingTurn } from './onboarding-context';
import type { DaptiScriptQuestion } from './onboarding-questions';
import type { RecursosContext } from './script-recursos';
import { websiteInText } from './onboarding-website';
import { AFTER_BUILD_STEPS } from './script-form';

/**
 * The scripted onboarding of the Dapti home: fixed steps the page draws by
 * itself (a question of Dapti with a block under it), and Dapti's model only
 * for the work inside a step (proposing the questions, building the form).
 * Copied from Dapta's own text onboarding: the frontend owns the steps, the
 * model never decides what comes next.
 *
 * Generic: a script is a definition (`DaptiScriptDefinition`), a list of steps
 * with the block each one draws and the step it hands to. This module keeps
 * the state, moves it, and keeps it per workspace in the browser's local
 * storage, so a reload in the middle of the script comes back on the same step
 * with everything answered, and a turn that went out is never sent again by
 * itself. Once a script ends it stays ended for that workspace: it never
 * starts a second time.
 *
 * A message the person types in the middle of it does not end it: Dapti
 * answers, and the step waits under the answer (`anchors` keeps where in the
 * conversation each step was answered).
 *
 * Pure apart from the storage helpers at the end (no React, no fetch).
 */

/** The blocks a step can draw. A new script may add its own. */
export type DaptiScriptBlock =
  | 'url-input'
  | 'questions-input'
  | 'scan-progress'
  | 'business'
  | 'logo-input'
  | 'brand'
  | 'questions'
  | 'build-progress'
  | 'next-steps'
  | 'share'
  | 'badge'
  | 'connect'
  | (string & {});

/** What the person types in a step before they send it, kept so a reload or a message in between loses none of it. */
export interface DaptiScriptDrafts {
  website?: string;
  paste?: string;
  business?: { business?: string; sells?: string; customers?: string };
  logo?: string;
  brand?: DaptiScriptBrandChoice;
  add?: string;
}

/** The look the brand step shows and the person confirms or changes. */
export interface DaptiScriptBrandChoice {
  logo?: string;
  primaryColor?: string;
  background?: string;
  /** A dForms font id. */
  fontFamily?: string;
}

/** What the steps of a script gathered. Every field optional: each step adds its own. */
export interface DaptiScriptData {
  /** The wizard's answer, in the contract's words. */
  start: DaptiOnboardingStart;
  /** The validated website, or null without one. Absent before the question is answered, and with questions of their own. */
  website?: string | null;
  /** Why there is no website: the person said so, or gave a social profile. `placeholder` only in a script kept from before. */
  noWebsite?: 'skipped' | 'placeholder' | 'social';
  /** The social profile they gave, as they wrote it. */
  social?: string;
  /** The website could not be read: it is kept, and Dapti is told of neither a website nor the lack of one. */
  unread?: boolean;
  /** "I already have my questions": the list is theirs (`questions`), and Dapti proposes none. */
  own?: boolean;
  /** What they pasted, for their bubble. */
  pasted?: string;
  /** What they said of their business, and what the wizard knows of it. */
  about?: DaptiOnboardingAbout;
  /** The CRM they use and the country of their phone, from the wizard (`DaptiOnboardingTurn`). */
  crm?: string;
  phoneCountry?: string;
  /** The business step was answered (with a name of `about`, or skipped). */
  businessGiven?: boolean;
  /** The address of their logo, or null when they skipped it. */
  logo?: string | null;
  /** What was read of the website's brand (null: nothing could be read, or there is no website). */
  brand?: DaptiScriptBrand | null;
  /** The workspace's brand kit as the brand step found it (null: none yet). */
  kit?: BrandKit | null;
  /** The workspace's public page is live: it wears the kit too. */
  pageLive?: boolean;
  /** The look the person confirmed. */
  brandChoice?: DaptiScriptBrandChoice;
  /** The workspace brand kit is the look they confirmed, so the new form is born with it. */
  brandApplied?: boolean;
  /** It could not be saved: the form starts without it. */
  brandFailed?: boolean;
  /** The list to build: Dapti's proposal, their own, and what they added. */
  questions?: DaptiScriptQuestion[];
  /** The proposal did not come: no list, or the free messages ran out. */
  askFailed?: 'failed' | 'gate';
  /** They are writing their questions in place of the proposal. */
  writing?: boolean;
  /** Dapti answered a change to a list they pasted, which it never saw: the list stays, and the card says how to change it. */
  questionsKept?: boolean;
  /** The last build left no form: back on the list. */
  buildFailed?: boolean;
  /** When the last build went out and was stopped before any form was named: it may have made one. */
  stopped?: { sentAt: number; at: number };
  /** Turns of the script that failed: from the second one on, the way out shows. */
  failures?: number;
  /** A form that was left half built, and whether it has anything to publish. */
  partial?: { publishable: boolean };
  /** The form is built: its questions and its ending are saved. */
  ready?: boolean;
  /** Dapti's last answer waits on a card of its own: the script's buttons do not show under it. */
  cardOpen?: boolean;
  drafts?: DaptiScriptDrafts;
  /** The form Dapti made. */
  formId?: string;
  /** The extra card the person opened under the next steps. */
  panel?: 'layout' | 'design' | null;
  /** The form's public link, once published (from the next steps, Dapti's own card or the builder). */
  published?: { formId: string; url: string };
  /**
   * The workspace's one celebration of its first published form was asked
   * for: true when this script claimed it (the confetti showed), false when
   * the server said it was claimed before. Absent until the answer comes.
   */
  celebrated?: boolean;
  /** The referral program can remove the badge for this person: the step after sharing offers it. */
  badgeOffer?: boolean;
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
  /** `recursos` only: a form is published already, so the guide comes without the offer to build one. */
  noOffer?: boolean;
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
   * Only in a script kept from when the onboarding opened on a demo form: its
   * conversation still names it (`onboarding_demo=`). No new script has one.
   */
  demo?: { formId: string };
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
  /** The person typed something of their own and it ended the script (only one kept from before). */
  | 'cut'
  /** "New conversation", or another conversation opened from the history. */
  | 'left'
  /** "I'll finish later". */
  | 'later'
  /** A form of theirs went live somewhere else before the script built one. */
  | 'published'
  /** The first turn made no form (only one kept from before). */
  | 'no_form'
  /** A script left running in a tab for too long, or on a step that no longer exists. */
  | 'expired';

/** A turn of the script's conversation that is out, and what it was for. */
export interface DaptiScriptTurnOut {
  /** `questions`: Dapti proposes them. `build`: Dapti builds the form. `typed`: the person's own words. */
  kind: 'questions' | 'build' | 'typed';
  text: string;
  at: number;
}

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
  /** How many messages the conversation had when each step was answered: where its transcript goes. */
  anchors?: Record<string, number>;
  /** The turn that is out now, stored before it is sent: a reload looks for its answer and never sends it again. */
  turn?: DaptiScriptTurnOut;
  /** The messages that asked for the questions and for the build, to know their answers in the conversation. */
  askTexts?: string[];
  buildTexts?: string[];
  /** What they typed before the build: the script's card waits under its answer, never another of Dapti's. */
  typedTexts?: string[];
  /** When the first turn went out. */
  firstTurnAt?: number;
  /**
   * A turn ended without what it was for (Dapti down, a connection lost and
   * nothing stored, Stop, no free messages left) and there is no form yet. The
   * script keeps its step and its buttons, but nothing is leading the person
   * to a form at that moment: the shell offers the way out (`scriptLeads`). It
   * stays once set: a button that was offered is not taken away by a retry.
   */
  turnFailed?: true;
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
 * or a step that is not the current one, changes nothing. `at` is how many
 * messages the conversation has now.
 */
export function advanceScript(
  def: DaptiScriptDefinition,
  state: DaptiScriptState,
  from: string,
  patch: Partial<DaptiScriptData> = {},
  at: number = 0,
): DaptiScriptState {
  if (state.status !== 'running' || state.step !== from) return state;
  const step = scriptStep(def, from);
  if (!step) return endScript(state, 'finished');
  const data = { ...state.data, ...patch };
  const anchors = { ...state.anchors, [from]: at };
  const nextId = step.next(data);
  const next = nextId ? scriptStep(def, nextId) : null;
  if (!next) return { ...state, data, anchors, status: 'done', endedBy: 'finished' };
  return { ...state, data, anchors, step: next.id, trail: state.trail.includes(next.id) ? state.trail : [...state.trail, next.id] };
}

/** Change the current step's data without moving (an extra card opened under the next steps). */
export function patchScript(state: DaptiScriptState, patch: Partial<DaptiScriptData>): DaptiScriptState {
  return state.status === 'running' ? { ...state, data: { ...state.data, ...patch } } : state;
}

/** Back to a step already answered (the list, after a build that left no form), everything gathered kept. */
export function backToStep(state: DaptiScriptState, step: string, patch: Partial<DaptiScriptData> = {}): DaptiScriptState {
  if (state.status !== 'running') return state;
  const at = state.trail.indexOf(step);
  const { [step]: _answered, ...anchors } = state.anchors ?? {};
  return { ...state, step, trail: at < 0 ? [...state.trail, step] : state.trail.slice(0, at + 1), anchors, data: { ...state.data, ...patch } };
}

/** End the script where it is. An ended script keeps how it ended first. */
export function endScript(state: DaptiScriptState, by: DaptiScriptEnd): DaptiScriptState {
  return state.status === 'running' ? { ...state, status: 'done', endedBy: by } : state;
}

/** A turn goes out now: from here on, nothing sends it again by itself. */
export function startTurn(state: DaptiScriptState, kind: DaptiScriptTurnOut['kind'], text: string, now: number = Date.now()): DaptiScriptState {
  const add = (list: string[] | undefined) => (list?.includes(text) ? list : [...(list ?? []), text]);
  return {
    ...state,
    firstTurnAt: state.firstTurnAt ?? now,
    turn: { kind, text, at: now },
    ...(kind === 'questions' ? { askTexts: add(state.askTexts) } : {}),
    ...(kind === 'build' ? { buildTexts: add(state.buildTexts) } : {}),
    // The same words after the build are another message: the card Dapti answers them with does show.
    ...(kind === 'typed'
      ? { typedTexts: beforeBuild(state) ? add(state.typedTexts) : state.typedTexts?.filter((t) => t !== text) }
      : {}),
  };
}

/** The turn that was out is over. */
export function endTurn(state: DaptiScriptState): DaptiScriptState {
  if (!state.turn) return state;
  const { turn: _over, ...rest } = state;
  return rest;
}

/** The turn that was out is over, with nothing of what it was for (`turnFailed`). With a form saved, the form has its own buttons. */
export function failTurn(state: DaptiScriptState): DaptiScriptState {
  const over = endTurn(state);
  return over.status === 'running' && !over.data.formId ? { ...over, turnFailed: true } : over;
}

/** The script's conversation, once Dapti named it. Only the first name counts. */
export function nameScriptConversation(state: DaptiScriptState, conversationId: string): DaptiScriptState {
  return state.conversationId ? state : { ...state, conversationId };
}

/** The steps the person answers before the form is built, its list of questions included. */
export function beforeBuild(state: DaptiScriptState): boolean {
  return !AFTER_BUILD_STEPS.includes(state.step);
}

/**
 * Whether the script's views belong to the conversation on screen: while it
 * runs before its first turn (there is no conversation yet), in the
 * conversation its first turn (or a message typed before it) started, and in
 * between, until Dapti names that conversation. A script left with no
 * conversation of its own is marked `NO_CONVERSATION` and shows nowhere.
 */
export function scriptOwns(state: DaptiScriptState | null, conversationId: string | null): boolean {
  if (!state) return false;
  if (state.conversationId) return state.conversationId === conversationId;
  if (conversationId !== null) return false;
  if (state.status === 'running') return true;
  // Ended by a message that went out: its conversation is the script's, once Dapti names it.
  if (state.endedBy !== 'cut' && state.endedBy !== 'finished' && state.endedBy !== 'later') return false;
  return Boolean(state.firstTurnAt) || declinedOnScreen(state);
}

/**
 * A resource hub script that ended before anything went to Dapti, with "No,
 * thanks" or with no offer to make: its steps stay above the free chat, for
 * as long as a running script would (`SCRIPT_MAX_AGE_MS`), then the home is
 * the start page again.
 */
export function declinedOnScreen(state: DaptiScriptState, now: number = Date.now()): boolean {
  return Boolean(state.data.offerDeclined || state.data.noOffer) && !state.firstTurnAt && now - state.startedAt <= SCRIPT_MAX_AGE_MS;
}

/** The `conversationId` of a script that ended with no conversation of its own: it belongs to none. */
export const NO_CONVERSATION = '-';

/**
 * What the turn the person sends now tells Dapti (`DaptiOnboardingTurn`),
 * everything the script gathered so far included:
 *  - `questions`: propose the list, write nothing;
 *  - `build`: build the form with the list in the message;
 *  - `typed`: words of their own before the build, on the step they are on.
 */
export function scriptTurn(state: DaptiScriptState, kind: DaptiScriptTurnOut['kind']): DaptiOnboardingTurn {
  const d = state.data;
  const turn: DaptiOnboardingTurn = { flow: state.flow };
  if (kind === 'build') {
    turn.start = d.start;
    if (d.questions?.length) turn.questions = d.questions.length;
  } else {
    turn.useCase = d.start;
    if (kind === 'questions' || state.step === 'questions') turn.step = 'questions';
  }
  withWebsite(turn, d);
  if (d.about && Object.values(d.about).some(Boolean)) turn.about = d.about;
  if (d.crm) turn.crm = d.crm;
  if (d.phoneCountry) turn.phoneCountry = d.phoneCountry;
  return withGuide(turn, state);
}

/** The steps that go on without a website that was read: one typed there starts over from it. */
const WITHOUT_SITE_STEPS: readonly string[] = ['business', 'logo', 'brand'];

/**
 * A website typed in the chat on a step that goes on without one (the first
 * could not be read, or they said they had none): the script takes it, and
 * `readsTypedWebsite` sends it to be read once Dapti answered.
 */
export function takeTypedWebsite(state: DaptiScriptState, text: string): DaptiScriptState {
  const d = state.data;
  if (!WITHOUT_SITE_STEPS.includes(state.step) || d.own || d.brand || !(d.unread || d.website === null)) return state;
  const url = websiteInText(text);
  if (!url || url === d.website) return state;
  return patchScript(state, { website: url, unread: undefined, noWebsite: undefined, social: undefined });
}

/** Whether the script holds a website nobody read yet (`takeTypedWebsite`). */
export function readsTypedWebsite(state: DaptiScriptState): boolean {
  const d = state.data;
  return WITHOUT_SITE_STEPS.includes(state.step) && Boolean(d.website) && !d.unread && !d.brand;
}

/** The website the script knows, or that the person has none (`no_website=1`), and whether the kit is their brand. */
function withWebsite(turn: DaptiOnboardingTurn, d: DaptiScriptData): void {
  // A site that could not be read, and a social profile: neither. Dapti must not ask for one again.
  if (d.website) {
    if (!d.unread) turn.website = d.website;
  } else if (d.website === null && d.noWebsite !== 'social') {
    turn.noWebsite = true;
  }
  if (d.brandApplied) turn.brand = 'applied';
}

function withGuide(turn: DaptiOnboardingTurn, state: DaptiScriptState): DaptiOnboardingTurn {
  if (state.flow === 'recursos') {
    if (state.data.guide) turn.guide = state.data.guide;
    if (state.data.adSpend) turn.adSpend = state.data.adSpend;
  }
  return turn;
}

/**
 * What every turn of a kept demo's conversation tells Dapti: the demo, the
 * website once it is known and whether its brand was applied
 * (`onboarding_demo=`). Null when the script has no demo.
 */
export function demoTurn(state: DaptiScriptState): DaptiOnboardingTurn | null {
  const d = state.data;
  if (!d.demo) return null;
  const turn: DaptiOnboardingTurn = { flow: state.flow, demo: d.demo.formId };
  withWebsite(turn, d);
  return withGuide(turn, state);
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
 * The script's form is gone (deleted in the builder, in another tab): the
 * turns stop naming it, and a script on its build or on its next steps goes
 * back to the list, with everything else it knows.
 */
export function dropForm(state: DaptiScriptState): DaptiScriptState {
  const { formId: _formId, published: _published, partial: _partial, ready: _ready, demo: _demo, ...data } = state.data;
  const next = { ...state, data };
  return state.status === 'running' && !beforeBuild(state) ? backToStep(next, 'questions') : next;
}

/**
 * A script kept by an older build of the page, as this one can go on with it:
 * a step that no longer exists (the demo's) ends it, and a build that never
 * had a list of questions is back on the list, unless its form is there.
 */
export function adoptKept(def: DaptiScriptDefinition, state: DaptiScriptState): DaptiScriptState {
  if (state.status !== 'running') return state;
  if (!scriptStep(def, state.step)) return endScript(state, 'expired');
  if (state.step === 'build' && !state.turn && !state.data.formId && !state.data.questions?.length) {
    return failTurn(backToStep(state, 'questions', { askFailed: 'failed' }));
  }
  return state;
}

/**
 * A script kept on its way to its form, when the person has one live already:
 * nobody is led to a first form any more. With a form of its own (its link is
 * on screen), or a build that is out and may have made one, it goes on.
 */
export function withLiveForm(state: DaptiScriptState): DaptiScriptState {
  if (state.status !== 'running' || state.data.formId || state.turn?.kind === 'build') return state;
  if (state.flow !== 'recursos' || state.data.offerAccepted) return endScript(state, 'published');
  // The guide they came for stays, without the offer to build a form.
  const guide = state.data.noOffer ? state : { ...state, data: { ...state.data, noOffer: true } };
  return state.step === 'offer' ? endScript(guide, 'finished') : guide;
}

/** Whether another tab took the script `mine` is a copy of further (`kept`), or ended it. */
export function movedOn(def: DaptiScriptDefinition, mine: DaptiScriptState, kept: DaptiScriptState | null): boolean {
  if (!kept || mine.status !== 'running' || kept.startedAt !== mine.startedAt) return false;
  const at = (s: DaptiScriptState) => def.steps.findIndex((step) => step.id === s.step);
  return kept.status === 'done' || at(kept) > at(mine);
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

/** Keep the workspace's script. False with the storage blocked or full: the script still runs, it just will not come back on a reload. */
export function storeScript(workspace: string, state: DaptiScriptState): boolean {
  let kept = false;
  try {
    const storage = local();
    storage?.setItem(scriptKey(workspace), JSON.stringify(state));
    kept = Boolean(storage);
  } catch {
    /* nothing kept */
  }
  // What was kept, not what was asked: with storage blocked the shell has
  // nothing to read, so it holds nothing back either (`scriptOnScreen`).
  emitScripts();
  return kept;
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
 * and no turn of it failed (`turnFailed`). While it is, and there is no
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
