import { normalizeAdSpend, type AdSpend } from '@quill/shared';
import type { OnboardingUseCase } from '@quill/types';
import type { DaptiOnboardingStart } from './onboarding-context';
import { advanceScript, startScript, type DaptiScriptData, type DaptiScriptDefinition, type DaptiScriptState } from './script';

/**
 * The resource hub's onboarding script (`onboarding_flow=recursos`): for a
 * NEW dForms account that signed up on its way to a playbook of the landing's
 * resource hub (the wizard's `hub` flow). Instead of landing on the playbook,
 * the person lands on the Dapti home and the page walks them through:
 *
 *  1. `guide`: a greeting that names the account whose guide brought them
 *     (`@homerovende`, when known), a short summary of the guide with
 *     "Open the guide" and "Download the PDF", and, when there are guides
 *     they have not read, "I also have guides on x, y and z, do you want me
 *     to recommend some?" (Yes / No).
 *  2. `offer`: with Yes, two guide cards and "See every playbook" first.
 *     Then one offer, by use case and ad spend: a form to qualify leads, a
 *     feedback form, or a voice agent in Dapta when they spend 1,500 USD a
 *     month or more on ads. Taking the form goes on with the general script.
 *  3. `website`: only when the campaign form gave no valid website, "Do you
 *     have a website?" (the general script's url-input).
 *  4. `brand`, `build`, `next`: the general script's steps, with
 *     `onboarding_flow=recursos`, `guide` and `ad_spend` in the context.
 *
 * Every step is drawn by the page: none of them spends a free message of the
 * day. Pure (no React, no fetch): the server reads what it needs once, on
 * arrival (`recursos-server.ts`), and it is kept in the script's state, so a
 * reload draws the same steps without reading anything again.
 */

/** The guide the person came for, in the language shown (the account's, else the catalog's fallback). */
export interface RecursosGuide {
  slug: string;
  title: string;
  summary: string;
  /** Three short lines, or none (the guide sets none yet). */
  highlights: string[];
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

/** The one offer of the script. */
export type RecursosOffer = 'leads' | 'feedback' | 'voice';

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
  /** Dapta's voice agents, with dForms' UTMs; set only with the voice offer. */
  voiceUrl: string | null;
}

/** What the server read on arrival (`recursos-server.ts`), handed to the home to start the script. */
export interface RecursosArrival {
  guide: string;
  useCase: OnboardingUseCase;
  /** A valid website from the campaign form: the script reads its brand and never asks for one. */
  website: string | null;
  adSpend: AdSpend | null;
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

/** The playbook category of the ads guides: first for whoever spends on ads (after the guide's own). */
export const ADS_CATEGORY = 'ads';

export const RECURSOS_SCRIPT: DaptiScriptDefinition = {
  flow: 'recursos',
  steps: [
    { id: 'guide', block: 'guide-summary', place: 'before', next: () => 'offer' },
    // A form taken goes on with the general script; the voice agent ends nowhere: the offer stays.
    { id: 'offer', block: 'offer', place: 'before', next: (d) => (d.offerAccepted ? (d.website ? 'brand' : 'website') : null) },
    { id: 'website', block: 'url-input', place: 'before', next: (d) => (d.website ? 'brand' : 'build') },
    { id: 'brand', block: 'scan-progress', place: 'before', next: () => 'build' },
    { id: 'build', block: 'build-progress', place: 'turn', next: (d) => (d.formId ? 'next' : null) },
    { id: 'next', block: 'next-steps', place: 'after', next: () => null },
  ],
};

/** Ad spend buckets of 1,500 USD a month or more: the voice agent offer. */
const HIGH_AD_SPEND: ReadonlySet<AdSpend> = new Set<AdSpend>(['1500_3000', '3000_6000', 'over_6000']);

/** They spend 1,500 USD a month or more on ads (`normalizeAdSpend` first, so both form families count). */
export function spendsHighOnAds(adSpend: unknown): boolean {
  const bucket = normalizeAdSpend(adSpend);
  return bucket !== null && HIGH_AD_SPEND.has(bucket);
}

/** They spend anything on ads. */
export function investsInAds(adSpend: unknown): boolean {
  const bucket = normalizeAdSpend(adSpend);
  return bucket !== null && bucket !== 'none';
}

/**
 * The one offer: a voice agent in Dapta for whoever spends 1,500 USD a month
 * or more on ads (only where the deployment names a Dapta app), a feedback
 * form for the feedback use case, and a form to qualify leads for every other.
 */
export function recursosOffer({
  start,
  adSpend,
  voiceAvailable,
}: {
  start: DaptiOnboardingStart;
  adSpend: unknown;
  voiceAvailable: boolean;
}): RecursosOffer {
  if (voiceAvailable && spendsHighOnAds(adSpend)) return 'voice';
  return start === 'feedback' ? 'feedback' : 'leads';
}

/** What `onboarding_start` says once a form offer is taken: the form offered, not the wizard's answer. */
export function offerStart(offer: RecursosOffer): DaptiOnboardingStart | null {
  return offer === 'voice' ? null : offer;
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
 * they opened. Those of the guide's own category first, then, for whoever
 * spends on ads, the ads guides, then the rest; each group keeps the order it
 * came in (the gallery's, newest first).
 */
export function pickRecommendations(
  candidates: readonly RecursosCandidate[],
  guide: { slug: string; category: string },
  adSpend: unknown,
  count: number = RECURSOS_REC_NAMED,
): RecursosRec[] {
  const unread = candidates.filter((c) => c.slug !== guide.slug && !c.seen);
  const ads = investsInAds(adSpend);
  const rank = (c: RecursosCandidate) => (c.category === guide.category ? 0 : ads && c.category === ADS_CATEGORY ? 1 : 2);
  return unread
    .map((c, i) => ({ c, i }))
    .sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i)
    .slice(0, Math.max(0, count))
    .map(({ c }) => ({ slug: c.slug, title: c.title, summary: c.summary }));
}

/** An Instagram account as the guides' links name it in `utm_source` (`ig_homerovende`). */
const IG_SOURCE = /^ig_([a-z0-9][a-z0-9_.]{0,63})$/i;

/** The account a `utm_source` names, without `ig_` and without `@`, or null. */
export function handleOfSource(source: unknown): string | null {
  if (typeof source !== 'string') return null;
  const match = IG_SOURCE.exec(source.trim());
  return match?.[1] ? match[1].toLowerCase() : null;
}

/**
 * The account whose guide brought the person: the `utm_source` their sign-up
 * carried (`ig_<account>`), else the one the persona context read off their
 * campaign form. Null when neither names one: the greeting leaves it out.
 */
export function personaHandle(utmSource: unknown, persona: unknown): string | null {
  return handleOfSource(utmSource) ?? handleOfSource(persona);
}

/** The voice agents' section of the Dapta app (the platform's route). */
export const DAPTA_VOICE_AGENTS_PATH = '/agents-studio/voice-agents';

/**
 * Dapta's voice agents section with dForms' UTMs (the same `utm_source` as
 * every other door to the suite, `lib/suite.ts`), or null when the deployment
 * names no Dapta app (or names one that is not an http(s) address).
 */
export function voiceAgentUrl(platformUrl: string | null | undefined, guide: string): string | null {
  if (!platformUrl) return null;
  try {
    const base = new URL(platformUrl);
    if (base.protocol !== 'https:' && base.protocol !== 'http:') return null;
    const url = new URL(DAPTA_VOICE_AGENTS_PATH, base.origin);
    url.searchParams.set('utm_source', 'forms');
    url.searchParams.set('utm_medium', 'dapti_onboarding');
    url.searchParams.set('utm_campaign', 'recursos');
    url.searchParams.set('utm_content', guide);
    return url.toString();
  } catch {
    return null;
  }
}

/** The script's first data, from the arrival: the context line's `guide`, `ad_spend` and `website` included. */
export function recursosData(start: DaptiOnboardingStart, arrival: RecursosArrival): DaptiScriptData {
  const data: DaptiScriptData = { start, guide: arrival.guide, recursos: arrival.context };
  if (arrival.adSpend) data.adSpend = arrival.adSpend;
  if (arrival.website) data.website = arrival.website;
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

/** The person took the form the offer proposed: the general script's steps follow. A voice offer takes nothing. */
export function recursosOfferAccepted(state: DaptiScriptState): DaptiScriptState {
  const offer = state.data.recursos?.offer;
  const start = offer ? offerStart(offer) : null;
  if (!start || state.status !== 'running' || state.step !== 'offer') return state;
  // The form taken is what the first turn builds: its `onboarding_start`.
  return advanceScript(RECURSOS_SCRIPT, state, 'offer', { offerAccepted: true, start });
}
