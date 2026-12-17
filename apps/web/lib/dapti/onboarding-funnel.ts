import { DAPTI_ONBOARDING_STARTS } from './onboarding-context';
import { FORM_STEPS } from './script-form';
import { RECURSOS_SCRIPT } from './script-recursos';

/**
 * The onboarding funnel: one product-analytics event per step of Dapti's
 * onboarding script, from the website question to the connections, in the
 * style of the resource hub's `onb_recursos_*` (`captureEvent` adds `forms_`).
 *
 * Each event is sent once per journey (a script, per workspace), a reload
 * included (`claimOnbFunnelEvent`). Its properties can only ever be a value of
 * a closed set, a boolean or a small count (`onbFunnelProperties`): nothing
 * the person typed, no website, no email and no form name can reach the
 * analytics vendor through them, whatever the caller hands in.
 *
 * Every event carries the device, the language, the path (`general`, or
 * `guide` for whoever came through a guide), the use case and `is_staff`, the
 * API's verdict on the deployment's own team (`/v1/me.staff`), so a funnel
 * can leave the team out.
 *
 * Pure apart from the storage claim at the end.
 */

/** The events, in the order of the journey. */
export const ONB_FUNNEL_EVENTS = {
  websiteAsked: 'onb_website_asked',
  websiteAnswered: 'onb_website_answered',
  businessAnswered: 'onb_business_answered',
  brandConfirmed: 'onb_brand_confirmed',
  questionsApproved: 'onb_questions_approved',
  questionAdded: 'onb_question_added',
  formReady: 'onb_form_ready',
  formSeen: 'onb_form_seen',
  published: 'onb_published',
  placeChosen: 'onb_place_chosen',
  inviteCopied: 'onb_invite_copied',
  connectionOpened: 'onb_connection_opened',
  later: 'onb_later',
} as const;

export type OnbFunnelEvent = (typeof ONB_FUNNEL_EVENTS)[keyof typeof ONB_FUNNEL_EVENTS];

/** A property's rule: one of these values, a boolean, or a whole number from 0 to `MAX_COUNT`. */
type Rule = readonly string[] | 'boolean' | 'count';

const MAX_COUNT = 1000;

/** Every step id a script can be on: where "Lo termino después" was tapped. */
const SCRIPT_STEPS: readonly string[] = [...new Set([...RECURSOS_SCRIPT.steps, ...FORM_STEPS].map((s) => s.id))];

/** What each event carries besides the common properties. */
export const ONB_FUNNEL_SCHEMA: Readonly<Record<OnbFunnelEvent, Readonly<Record<string, Rule>>>> = {
  onb_website_asked: {},
  /** `valid`: a website to read. `none`: "No tengo web". `own`: "Ya tengo mis preguntas". `social`: a social profile. */
  onb_website_answered: { answer: ['valid', 'none', 'own', 'social'] },
  onb_business_answered: { skipped: 'boolean' },
  /** `confirmed`: the look as the step opened. `changed`: they changed it. `applied`: it is the workspace's kit now. */
  onb_brand_confirmed: { choice: ['confirmed', 'changed'], applied: 'boolean' },
  onb_questions_approved: { count: 'count', own: 'count' },
  onb_question_added: { count: 'count' },
  onb_form_ready: {},
  onb_form_seen: {},
  onb_published: { by: ['script', 'dapti', 'builder'] },
  onb_place_chosen: { place: ['link', 'embed', 'qr'] },
  onb_invite_copied: {},
  onb_connection_opened: { kind: ['crm', 'email', 'calendar'] },
  onb_later: { step: SCRIPT_STEPS },
};

/** What every event of the funnel carries, before it is checked. */
export interface OnbFunnelBase {
  device: string | undefined;
  locale: string | undefined;
  path: string | undefined;
  useCase: string | undefined;
  staff: boolean | undefined;
}

const COMMON: Readonly<Record<string, Rule>> = {
  device: ['mobile', 'desktop'],
  locale: ['es', 'en'],
  path: ['general', 'guide'],
  use_case: DAPTI_ONBOARDING_STARTS,
  is_staff: 'boolean',
};

function allowed(rule: Rule, value: unknown): value is string | number | boolean {
  if (rule === 'boolean') return typeof value === 'boolean';
  if (rule === 'count') return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_COUNT;
  return typeof value === 'string' && rule.includes(value);
}

/**
 * The properties of one event: the common ones, then its own, each kept only
 * when its rule allows the value. Anything else (a key the schema does not
 * name, a value outside its set) is left out, never passed through.
 */
export function onbFunnelProperties(
  event: OnbFunnelEvent,
  base: OnbFunnelBase,
  extra: Record<string, unknown> = {},
): Record<string, string | number | boolean> {
  const locale = typeof base.locale === 'string' ? base.locale.split('-')[0] : undefined;
  const given: Record<string, unknown> = {
    device: base.device,
    locale,
    path: base.path,
    use_case: base.useCase,
    is_staff: base.staff,
  };
  const out: Record<string, string | number | boolean> = {};
  for (const [key, rule] of Object.entries(COMMON)) if (allowed(rule, given[key])) out[key] = given[key];
  for (const [key, rule] of Object.entries(ONB_FUNNEL_SCHEMA[event] ?? {})) if (allowed(rule, extra[key])) out[key] = extra[key];
  return out;
}

// --- Once per journey ---------------------------------------------------------------

/** One key per workspace, in local storage. Not under `dapti:script:`, which the shell listens to. */
export const onbFunnelKey = (workspace: string) => `dapti:funnel:${workspace}`;

function local(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/**
 * True the first time an event is claimed in a journey (the script's
 * `startedAt`), false after, in this tab or any other and after a reload.
 * A new journey replaces the old one's record. With the storage blocked or
 * unreadable it says true: an event lost is worse than one sent twice.
 */
export function claimOnbFunnelEvent(workspace: string, journey: number, event: OnbFunnelEvent, storage: Storage | null = local()): boolean {
  if (!storage) return true;
  const key = onbFunnelKey(workspace);
  let sent: string[] = [];
  try {
    const raw = storage.getItem(key);
    const kept = raw ? (JSON.parse(raw) as { journey?: unknown; sent?: unknown }) : null;
    if (kept && kept.journey === journey && Array.isArray(kept.sent)) sent = kept.sent.filter((e): e is string => typeof e === 'string');
  } catch {
    sent = [];
  }
  if (sent.includes(event)) return false;
  try {
    storage.setItem(key, JSON.stringify({ journey, sent: [...sent, event] }));
  } catch {
    // Full or blocked: report anyway.
  }
  return true;
}
