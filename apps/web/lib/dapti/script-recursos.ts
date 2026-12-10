import type { OnboardingUseCase } from '@quill/types';
import type { DaptiOnboardingStart } from './onboarding-context';
import { advanceScript, startScript, type DaptiScriptData, type DaptiScriptDefinition, type DaptiScriptState } from './script';
import type { DaptiScriptDemo } from './demo-tour';
import { DEMO_STEPS, buildNext } from './script-demo';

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
 *     guides on x, y and z, do you want me to recommend some?" (Yes / No).
 *  2. `offer`: with Yes, two guide cards and "See every playbook" first.
 *     Then one offer, by the wizard's use case only: a feedback form for
 *     `feedback`, a form to qualify leads for every other. Taking it goes on
 *     with the general script.
 *  3. `website`, `brand`, `build`, `next`: the general script's steps (the
 *     url-input asks for the website as usual), with
 *     `onboarding_flow=recursos` and `guide` in the context.
 *
 * Every step is drawn by the page: none of them spends a free message of the
 * day. Pure (no React, no fetch): the server reads the guide and the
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
}

/** The one offer of the script: a form, by the wizard's use case. */
export type RecursosOffer = 'leads' | 'feedback';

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
}

/** How many guide cards a Yes shows. */
export const RECURSOS_REC_CARDS = 2;
/** How many guides the question names. */
export const RECURSOS_REC_NAMED = 3;

export const RECURSOS_SCRIPT: DaptiScriptDefinition = {
  flow: 'recursos',
  steps: [
    { id: 'guide', block: 'guide-summary', place: 'before', next: () => 'offer' },
    // The form taken goes on with its demo (`script-demo.ts`) when one could
    // be made, else with the general script, from its website question.
    { id: 'offer', block: 'offer', place: 'before', next: (d) => (d.offerAccepted ? (d.demo ? 'demo' : 'website') : null) },
    { id: 'website', block: 'url-input', place: 'before', next: (d) => (d.website ? 'brand' : 'build') },
    { id: 'brand', block: 'scan-progress', place: 'before', next: () => 'build' },
    { id: 'build', block: 'build-progress', place: 'turn', next: buildNext },
    { id: 'next', block: 'next-steps', place: 'after', next: () => null },
    ...DEMO_STEPS,
  ],
};

/** The one offer: a feedback form for the feedback use case, a form to qualify leads for every other. */
export function recursosOffer(start: DaptiOnboardingStart): RecursosOffer {
  return start === 'feedback' ? 'feedback' : 'leads';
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
    .map(({ c }) => ({ slug: c.slug, title: c.title, summary: c.summary }));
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
  return data;
}

/**
 * A new resource hub script. With nothing to recommend (every other guide
 * read already), the question is not asked: the script starts at the offer.
 */
export function startRecursosScript(data: DaptiScriptData, now: number = Date.now()): DaptiScriptState {
  const s = startScript(RECURSOS_SCRIPT, data, now);
  return data.recursos?.recs.length ? s : advanceScript(RECURSOS_SCRIPT, s, 'guide', { recsWanted: null });
}

/**
 * The person took the form the offer proposed: its demo follows when one was
 * made for it (`demo`), else the general script's steps.
 */
export function recursosOfferAccepted(state: DaptiScriptState, demo: DaptiScriptDemo | null = null): DaptiScriptState {
  const start = state.data.recursos?.offer;
  if (!start || state.status !== 'running' || state.step !== 'offer') return state;
  // The form taken is what the first turn builds (its `onboarding_start`), or the demo it edits.
  return advanceScript(RECURSOS_SCRIPT, state, 'offer', {
    offerAccepted: true,
    start,
    ...(demo ? { demo, formId: demo.formId } : {}),
  });
}
