import { ONBOARDING_USE_CASES, type OnboardingUseCase } from '@quill/types';
import { normalizeOnboardingWebsite } from './onboarding-website';

/**
 * What a scripted onboarding adds to the `[dForms]` context of a turn
 * (contract shared with Dapti's dForms skill). The browser sends these as
 * typed fields, never as text: the route validates every one of them here
 * (`parseOnboardingTurn`) and only then writes the line Dapti reads
 * (`onboardingContextLine`), so nothing a person typed reaches the context.
 *
 * Only the FIRST turn of a script carries `onboarding_start`: with it, Dapti
 * creates the draft in that same turn without asking anything first. A script
 * that opened on a demo form never does: every turn of its conversation
 * carries `onboarding_demo=<form id>` (and `website=` once it is known), and
 * Dapti edits that form. A turn
 * the person typed in the middle of the script (it cuts the script) carries
 * what the script gathered so far, without `onboarding_start`, so Dapti knows
 * the context but answers what was asked.
 */

/** The scripts the home can run. `recursos` is the resource hub's (another task adds its steps). */
export const DAPTI_ONBOARDING_FLOWS = ['general', 'recursos'] as const;
export type DaptiOnboardingFlow = (typeof DAPTI_ONBOARDING_FLOWS)[number];

/** What `onboarding_start` says, in the contract's words. */
export const DAPTI_ONBOARDING_STARTS = ['leads', 'feedback', 'event', 'applications', 'other'] as const;
export type DaptiOnboardingStart = (typeof DAPTI_ONBOARDING_STARTS)[number];

/** The wizard's `use_case` enum (@quill/types) in the contract's words: they differ only in `application`. */
const START_FOR_USE_CASE: Readonly<Record<OnboardingUseCase, DaptiOnboardingStart>> = {
  leads: 'leads',
  feedback: 'feedback',
  event: 'event',
  application: 'applications',
  other: 'other',
};

/** The wizard's answer, when it is one of the enum's values; null for anything else. */
export function onboardingUseCase(value: unknown): OnboardingUseCase | null {
  return typeof value === 'string' && (ONBOARDING_USE_CASES as readonly string[]).includes(value) ? (value as OnboardingUseCase) : null;
}

/** `onboarding_start` for the wizard's answer. */
export function onboardingStartFor(useCase: OnboardingUseCase): DaptiOnboardingStart {
  return START_FOR_USE_CASE[useCase];
}

/** What one turn tells Dapti about the script it belongs to. */
export interface DaptiOnboardingTurn {
  flow: DaptiOnboardingFlow;
  /** The script's first turn only: Dapti builds the draft at once. */
  start?: DaptiOnboardingStart;
  /** A turn that cut the script: the use case the wizard gathered, without asking Dapti to build. */
  useCase?: DaptiOnboardingStart;
  /** A website the script validated (`normalizeOnboardingWebsite`); absent when there is none. */
  website?: string;
  /**
   * The person said they have no website ("I don't have a website"): Dapti
   * must not ask for it again (`no_website=1`). Never with `website`.
   */
  noWebsite?: true;
  /** dForms already applied the brand read from the website (the workspace brand kit). */
  brand?: 'applied';
  /**
   * The onboarding demo the conversation is about (`onboarding_demo=<form id>`):
   * on every turn of it, so "Adapt it to my business" and anything typed after
   * edit THAT form instead of building another (`lib/dapti/demo-tour.ts`).
   */
  demo?: string;
  /** `recursos` only: the guide the person came for. */
  guide?: string;
  /** `recursos` only: what the person answered about their ad spend. */
  adSpend?: string;
}

const GUIDE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A form id as the routes take it: never a space, never a `=`, so the line stays `key=value` pairs. */
const FORM_ID = /^[A-Za-z0-9_-]{1,100}$/;
/** An ad spend answer as a form option value: a short token, never prose. */
const AD_SPEND = /^[A-Za-z0-9_+.-]{1,40}$/;

/**
 * The browser's `onboarding` field as a turn's onboarding, or null when it is
 * absent. `undefined` when it is there but malformed: the route refuses the
 * whole turn (400) instead of sending half a contract.
 */
export function parseOnboardingTurn(raw: unknown): DaptiOnboardingTurn | null | undefined {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const b = raw as Record<string, unknown>;
  if (!(DAPTI_ONBOARDING_FLOWS as readonly unknown[]).includes(b.flow)) return undefined;
  const turn: DaptiOnboardingTurn = { flow: b.flow as DaptiOnboardingFlow };
  const isStart = (v: unknown): v is DaptiOnboardingStart => (DAPTI_ONBOARDING_STARTS as readonly unknown[]).includes(v);
  if (b.start !== undefined) {
    if (!isStart(b.start)) return undefined;
    turn.start = b.start;
  }
  if (b.useCase !== undefined) {
    if (!isStart(b.useCase)) return undefined;
    turn.useCase = b.useCase;
  }
  // One or the other: a first turn names its start, a cut turn its use case.
  if (turn.start && turn.useCase) return undefined;
  if (b.website !== undefined) {
    const website = normalizeOnboardingWebsite(b.website);
    if (website.kind !== 'website') return undefined;
    turn.website = website.url;
  }
  if (b.noWebsite !== undefined) {
    if (b.noWebsite !== true || turn.website) return undefined;
    turn.noWebsite = true;
  }
  if (b.brand !== undefined) {
    if (b.brand !== 'applied' || !turn.website) return undefined;
    turn.brand = 'applied';
  }
  if (b.demo !== undefined) {
    if (typeof b.demo !== 'string' || !FORM_ID.test(b.demo)) return undefined;
    // The demo is edited, never built again: a turn that asks Dapti to build one is a contradiction.
    if (turn.start) return undefined;
    turn.demo = b.demo;
  }
  if (b.guide !== undefined) {
    if (turn.flow !== 'recursos' || typeof b.guide !== 'string' || b.guide.length > 100 || !GUIDE_SLUG.test(b.guide)) return undefined;
    turn.guide = b.guide;
  }
  if (b.adSpend !== undefined) {
    if (turn.flow !== 'recursos' || typeof b.adSpend !== 'string' || !AD_SPEND.test(b.adSpend)) return undefined;
    turn.adSpend = b.adSpend;
  }
  return turn;
}

/**
 * The line a scripted turn adds to the `[dForms]` block: `key=value` pairs,
 * space separated, every value already validated. Absent values are left out
 * (the contract reads a missing key as "none").
 */
export function onboardingContextLine(turn: DaptiOnboardingTurn): string {
  const pairs: string[] = [];
  if (turn.start) pairs.push(`onboarding_start=${turn.start}`);
  if (turn.useCase) pairs.push(`use_case=${turn.useCase}`);
  if (turn.website) pairs.push(`website=${turn.website}`);
  if (turn.noWebsite) pairs.push('no_website=1');
  if (turn.brand) pairs.push(`brand=${turn.brand}`);
  if (turn.demo) pairs.push(`onboarding_demo=${turn.demo}`);
  pairs.push(`onboarding_flow=${turn.flow}`);
  if (turn.flow === 'recursos') {
    if (turn.guide) pairs.push(`guide=${turn.guide}`);
    if (turn.adSpend) pairs.push(`ad_spend=${turn.adSpend}`);
  }
  return `- Onboarding: ${pairs.join(' ')}`;
}
