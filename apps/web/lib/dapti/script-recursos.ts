import type { OnboardingUseCase } from '@quill/types';
import type { DaptiOnboardingStart, DaptiOnboardingTurn } from './onboarding-context';
import { advanceScript, startScript, type DaptiScriptData, type DaptiScriptDefinition, type DaptiScriptState } from './script';
import { FORM_STEPS } from './script-form';

/**
 * The resource hub's onboarding script (`onboarding_flow=recursos`): for a
 * NEW dForms account that signed up on its way to a playbook of the landing's
 * resource hub (the wizard's `hub` flow). Instead of landing on the playbook,
 * the person lands on the Dapti home and the page walks them through:
 *
 *  1. `guide`: a greeting that names the account whose guide brought them
 *     (`@homerovende`, from the sign-up's `utm_source=ig_homerovende`, when
 *     it names one), the guide's summary with "Open the guide" and "Download
 *     the PDF", and, when there are guides they have not read, "I also have
 *     guides on sales, ads and AI agents, do you want me to recommend some?"
 *     (Yes / No): the topics, never the titles the cards then show.
 *  2. `recs`: with Yes, the page sends Dapti a turn of the person's own
 *     ("Recommend me other guides"), with the guide in its context line
 *     (`guide=<slug>`): Dapti picks the guides with its playbook tools and
 *     writes the recommendations. The script moves on when that turn ends,
 *     finished or not, so the offer never hangs on it. (A script kept from
 *     before this step showed two guide cards instead, and still does.)
 *  3. `offer`: one offer, by the guide's topic (`guideOffer`): a form to qualify
 *     leads unless the guide calls for feedback, an event or applications.
 *     "Yes, build it" goes on with the steps that build a form; "No, thanks"
 *     ends the script there with a goodbye, and the chat is free. Someone with
 *     a published form is made no offer (`noOffer`): the script ends with the
 *     guide and its recommendations.
 *  4. `website` to `next`: the general script's steps (`script-form.ts`), with
 *     `onboarding_flow=recursos` and `guide` in the context.
 *
 * Every step up to the offer but `recs` is drawn by the page: none of them
 * spends a free message of the day. The steps after `recs` show under its
 * answer. Pure (no React, no fetch): the server reads the guide and the
 * playbooks once, on arrival (`recursos-server.ts`), and they are kept in the
 * script's state, so a reload draws the same steps without reading again.
 */

/** The guide the person came for, in the language shown (the account's, else the catalog's fallback). */
export interface RecursosGuide {
  slug: string;
  title: string;
  summary: string;
  category: string;
  /** The language of the text: the PDF is asked in it. */
  locale: 'es' | 'en';
}

/** A guide the person has not read, for the recommendations. */
export interface RecursosRec {
  slug: string;
  title: string;
  summary: string;
  /** Its playbook category, for the topics the question names. Absent in a script kept from before. */
  category?: string;
}

/** The one offer of the script: a form, in the contract's words (`onboarding_start`), by the guide's topic. */
export type RecursosOffer = 'leads' | 'feedback' | 'event' | 'applications';

/** What the page shows in the script, read once on arrival and kept with the state. */
export interface RecursosContext {
  guide: RecursosGuide;
  /** Up to three guides not read yet, best first: the question names them all, the cards show two. */
  recs: RecursosRec[];
  /** The account behind the guide, without the `@` (`homerovende`), or null when unknown. */
  handle: string | null;
  /** The person's first name for the greeting, or null. */
  name: string | null;
  offer: RecursosOffer;
}

/** What the server read on arrival (`recursos-server.ts`), handed to the home to start the script. */
export interface RecursosArrival {
  guide: string;
  useCase: OnboardingUseCase;
  /**
   * They asked for the guide's PDF on the landing (`?pdf=1` on the parked
   * playbook path, carried by `recursosHomePath`): the guide step downloads it
   * once, as the playbook's reader would have.
   */
  pdf: boolean;
  context: RecursosContext;
  /** They have a published form: the guide comes without the offer to build one. */
  noOffer?: boolean;
}

/** How many guide cards a Yes shows. */
export const RECURSOS_REC_CARDS = 2;
/** How many guides the question names. */
export const RECURSOS_REC_NAMED = 3;

export const RECURSOS_SCRIPT: DaptiScriptDefinition = {
  flow: 'recursos',
  steps: [
    { id: 'guide', block: 'guide-summary', next: (d) => (d.recsTurn ? 'recs' : offerNext(d)) },
    // Dapti's recommendations: a turn of the conversation, then the offer under it.
    { id: 'recs', block: 'recs-turn', next: offerNext },
    { id: 'offer', block: 'offer', next: (d) => (d.offerAccepted ? 'website' : null) },
    ...FORM_STEPS,
  ],
};

function offerNext(d: DaptiScriptData): string | null {
  return d.noOffer ? null : 'offer';
}

/** The builder templates a playbook's `template` line names (`plantilla \`lead\``), as offers. */
const TEMPLATE_OFFER: Readonly<Record<string, RecursosOffer>> = {
  lead: 'leads',
  leads: 'leads',
  feedback: 'feedback',
  event: 'event',
  application: 'applications',
  applications: 'applications',
};

/**
 * The form the offer proposes for a guide: the first builder template its
 * front matter's `template` line names in backticks (`` `lead` ``,
 * `` `feedback` ``, `` `event` ``, `` `application` ``), else a form to
 * qualify leads, the dForms form every playbook topic (sales, marketing, ads,
 * agents) puts into practice. Never the wizard's answer: this route asks none.
 */
export function guideOffer(guide: { template?: string | null }): RecursosOffer {
  const named = /`([a-z]+)`/gi;
  for (const match of (guide.template ?? '').matchAll(named)) {
    const offer = TEMPLATE_OFFER[match[1]!.toLowerCase()];
    if (offer) return offer;
  }
  return 'leads';
}

/**
 * The guides the cards recommend after a Yes: never the one the person came
 * for, never one named in the message before (`named`, the guide's slug
 * included), at most `RECURSOS_REC_CARDS`. Empty: the question is not asked.
 */
export function recsToShow(ctx: Pick<RecursosContext, 'recs' | 'guide'>, named: readonly string[] = []): RecursosRec[] {
  const skip = new Set([ctx.guide.slug, ...named]);
  return ctx.recs.filter((r) => !skip.has(r.slug)).slice(0, RECURSOS_REC_CARDS);
}

/** The topics (playbook categories) of the guides to recommend, in order, once each; empty when none is known. */
export function recsTopics(recs: readonly RecursosRec[]): string[] {
  return [...new Set(recs.map((r) => r.category).filter((c): c is string => Boolean(c)))];
}

/** A playbook card as the recommendations read it (`GET /v1/me/playbooks`, or the catalog). */
export interface RecursosCandidate {
  slug: string;
  title: string;
  summary: string;
  category: string;
  /** The person opened it at least once. */
  seen: boolean;
}

/**
 * The guides to recommend, best first: never the one they came for, never one
 * they opened. Those of the guide's own category first, then the rest; each
 * group keeps the order it came in (the gallery's, newest first).
 */
export function pickRecommendations(
  candidates: readonly RecursosCandidate[],
  guide: { slug: string; category: string },
  count: number = RECURSOS_REC_NAMED,
): RecursosRec[] {
  const unread = candidates.filter((c) => c.slug !== guide.slug && !c.seen);
  const rank = (c: RecursosCandidate) => (c.category === guide.category ? 0 : 1);
  return unread
    .map((c, i) => ({ c, i }))
    .sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i)
    .slice(0, Math.max(0, count))
    .map(({ c }) => ({ slug: c.slug, title: c.title, summary: c.summary, category: c.category }));
}

/** An Instagram account as the guides' links name it in `utm_source` (`ig_homerovende`). */
const IG_SOURCE = /^ig_([a-z0-9][a-z0-9_.]{0,63})$/i;

/**
 * The account whose guide brought the person, from the `utm_source` their
 * sign-up carried (`ig_<account>`), without `ig_` and without `@`. Null when
 * it names none: the greeting leaves it out.
 */
export function handleOfSource(source: unknown): string | null {
  if (typeof source !== 'string') return null;
  const match = IG_SOURCE.exec(source.trim());
  return match?.[1] ? match[1].toLowerCase() : null;
}

/** The script's first data, from the arrival: the context line's `guide` included. */
export function recursosData(start: DaptiOnboardingStart, arrival: RecursosArrival): DaptiScriptData {
  const data: DaptiScriptData = { start, guide: arrival.guide, recursos: arrival.context };
  if (arrival.pdf) data.pdf = 'pending';
  if (arrival.noOffer) data.noOffer = true;
  return data;
}

/**
 * A new resource hub script. With nothing to recommend (every other guide
 * read already), the question is not asked: the script starts at the offer.
 */
export function startRecursosScript(data: DaptiScriptData, now: number = Date.now()): DaptiScriptState {
  const s = startScript(RECURSOS_SCRIPT, data, now);
  return data.recursos && recsToShow(data.recursos).length ? s : advanceScript(RECURSOS_SCRIPT, s, 'guide', { recsWanted: null });
}

/** The person took the form the offer proposed: the steps that build it follow. */
export function recursosOfferAccepted(state: DaptiScriptState, at: number = 0): DaptiScriptState {
  const start = state.data.recursos?.offer;
  if (!start || state.status !== 'running' || state.step !== 'offer') return state;
  // The form taken is the one Dapti builds (its `onboarding_start`).
  return advanceScript(RECURSOS_SCRIPT, state, 'offer', { offerAccepted: true, start }, at);
}

/** "No, thanks": the script ends at the offer (`finished`), with Dapti's goodbye under it. */
export function recursosOfferDeclined(state: DaptiScriptState, at: number = 0): DaptiScriptState {
  if (state.status !== 'running' || state.step !== 'offer' || !state.data.recursos) return state;
  return advanceScript(RECURSOS_SCRIPT, state, 'offer', { offerAccepted: false, offerDeclined: true }, at);
}

/**
 * "Yes" to the recommendations: Dapti writes them in a turn of the chat
 * (`recs`). "No": straight to the offer. A script kept from before answers
 * through `advanceScript` with `recsWanted` alone, and still shows the cards.
 */
export function recursosRecsAnswered(state: DaptiScriptState, yes: boolean, at: number = 0): DaptiScriptState {
  if (state.status !== 'running' || state.step !== 'guide' || !state.data.recursos) return state;
  return advanceScript(RECURSOS_SCRIPT, state, 'guide', { recsWanted: yes, ...(yes ? { recsTurn: 'pending' as const } : {}) }, at);
}

/** The recommendations' turn is going out now: from here on, nothing sends it again. */
export function recursosRecsSent(state: DaptiScriptState): DaptiScriptState {
  if (state.status !== 'running' || state.step !== 'recs' || state.data.recsTurn !== 'pending') return state;
  return { ...state, data: { ...state.data, recsTurn: 'sent' } };
}

/** The recommendations' turn ended (or never went out): on to the offer. */
export function recursosRecsDone(state: DaptiScriptState, at: number = 0): DaptiScriptState {
  if (state.status !== 'running' || state.step !== 'recs') return state;
  return advanceScript(RECURSOS_SCRIPT, state, 'recs', { recsTurn: 'done' }, at);
}

/**
 * What the recommendations' turn tells Dapti: the resource hub and the guide
 * the person came for (`onboarding_flow=recursos guide=<slug>`), so Dapti
 * recommends others and never that one. Nothing asks it to build a form.
 */
export function recursosRecsTurn(state: DaptiScriptState): DaptiOnboardingTurn {
  return { flow: 'recursos', ...(state.data.guide ? { guide: state.data.guide } : {}) };
}
