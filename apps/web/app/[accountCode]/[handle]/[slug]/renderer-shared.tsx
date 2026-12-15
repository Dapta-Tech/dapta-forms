'use client';

/**
 * Pieces shared by BOTH public renderers — slides (`form-renderer.tsx`) and
 * vertical (`vertical-form-renderer.tsx`). Extracted so the two layouts can
 * never drift on session identity, UTM/prefill capture, the scheduler→booking
 * mapping, the banner shell, or the thank-you screen. Pure presentation +
 * browser-only capture helpers; every flow decision stays in `@quill/engine`.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Answers, AnswerValue, FormCover, FormStep, ResolvedEnding } from '@quill/engine';
import { nameFields, isSafeHttpUrl, interpolate, showBanner } from '@quill/engine';
import { captchaCData, type OutcomeBooking, type PublicCaptcha, type SubmissionVisit } from '@quill/types';
import type { getMessages } from '@quill/shared';
import type { FormDesignProps } from '@/lib/form-design';
import { signupHref } from '@/lib/growth';
import { warmTurnstile } from '@/lib/captcha';
import { createHostVisit, utmParams, type HostVisit, type ResolvedVisit } from '@/lib/host-visit';
import { isTransportError, type TransportError } from '@/lib/call-action';
import { CaptchaChallenge, type CaptchaWidgetEvent } from '@/components/public/captcha-challenge';
import { isPreloadableCalendlyUrl } from '@/lib/calendly-preload';
import { randomId, randomUuidV7 } from '@/lib/random-id';

type RendererMessages = ReturnType<typeof getMessages>['renderer'];

export function useSessionId(key: string): string {
  const [id] = useState(() => {
    if (typeof window === 'undefined') return '';
    const existing = window.sessionStorage.getItem(key);
    if (existing) return existing;
    // Not `crypto.randomUUID`: it throws on a non-secure (http://) embed host.
    const fresh = randomId();
    window.sessionStorage.setItem(key, fresh);
    return fresh;
  });
  return id;
}

/** Where a response's analytics id is kept, beside its session id. */
export const analyticsIdKey = (sessionKey: string) => `${sessionKey}#aid`;

/**
 * The response's analytics id: a random UUID v7 with the same life as the
 * session id (minted with it, kept in the same tab storage, released with it).
 * The submit carries it so the server's one event about a response has a
 * distinct id, and a redirect to the deployment's own landing carries it as
 * `ph_id` (see `lib/response-stitch`), so the two can be joined. It is NOT the
 * session id: the session id is what the server keys the response row by, and
 * it must never leave in a URL.
 */
export function useResponseAnalyticsId(sessionKey: string): string {
  const [id] = useState(() => {
    if (typeof window === 'undefined') return '';
    const key = analyticsIdKey(sessionKey);
    try {
      const existing = window.sessionStorage.getItem(key);
      if (existing) return existing;
      const fresh = randomUuidV7();
      window.sessionStorage.setItem(key, fresh);
      return fresh;
    } catch {
      // Storage blocked: an id for this mount only, which still joins this response.
      return randomUuidV7();
    }
  });
  return id;
}

/**
 * End the stored session once the server has CONFIRMED a complete, so the
 * next load of this form in the same tab starts a new response.
 *
 * The server keeps one row per (form, session) and a complete that lands on a
 * row already completed enqueues nothing (that is how a transport retry stays
 * a single lead). Without this, a second person registering in the same tab
 * after a reload reused the first person's id: their answers overwrote the
 * first row and no email, webhook or CRM delivery ever left for them.
 *
 * Only the STORED id is dropped. This mount keeps its in-memory id, which is
 * what everything after the confirmation still needs: the `submit` funnel
 * event, the post-submit booking record, and any retry that was in flight. A
 * reload or a remount reads nothing under `key` and mints a fresh one.
 */
export function releaseSessionId(key: string): void {
  try {
    window.sessionStorage.removeItem(key);
    // The answers kept for a reload belong to that response, which is done.
    window.sessionStorage.removeItem(answerDraftKey(key));
    // So is its analytics id: the next response is another one.
    window.sessionStorage.removeItem(analyticsIdKey(key));
  } catch {
    /* storage blocked: nothing was persisted, so there is nothing to release */
  }
}

/**
 * The answers of the response in progress, kept beside the session id so a
 * reload of the tab picks the form up where the person left it instead of
 * from an empty first question. A reload is the way out of anything that
 * broke the page mid-form (a deploy that outlived the retries, a network
 * that came back too late), and losing every answer to it is how a person
 * gives up on a form.
 *
 * Tab-scoped like the session id (`sessionStorage`): closing the tab drops
 * both. Released together with the id once the server confirms the complete
 * (see `releaseSessionId`), so the next response in this tab starts clean.
 * Only the public page keeps one; the builder preview never does.
 */
export interface AnswerDraft {
  /** The session these answers belong to: a draft never crosses responses. */
  sessionId: string;
  answers: Answers;
  /** Slides: the runtime index of the screen the person was on. */
  index?: number;
  /** One page: keys whose answer was seeded, not typed (see `seededKeys`). */
  seeded?: string[];
  /** The person had started answering: `start` went out, the human check was warmed. */
  started?: boolean;
}

export const answerDraftKey = (sessionKey: string) => `${sessionKey}#answers`;

/** The draft for THIS session, or null (none, another session's, unreadable). */
export function readAnswerDraft(sessionKey: string, sessionId: string): AnswerDraft | null {
  if (!sessionId) return null;
  try {
    const raw = window.sessionStorage.getItem(answerDraftKey(sessionKey));
    if (!raw) return null;
    const draft = JSON.parse(raw) as Partial<AnswerDraft> | null;
    if (!draft || draft.sessionId !== sessionId) return null;
    const answers = draft.answers;
    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return null;
    return {
      sessionId,
      answers,
      ...(Number.isInteger(draft.index) && (draft.index as number) >= 0 ? { index: draft.index } : {}),
      ...(Array.isArray(draft.seeded) ? { seeded: draft.seeded.filter((k) => typeof k === 'string') } : {}),
      ...(draft.started === true ? { started: true } : {}),
    };
  } catch {
    return null;
  }
}

export function saveAnswerDraft(sessionKey: string, draft: AnswerDraft): void {
  if (!draft.sessionId) return;
  try {
    window.sessionStorage.setItem(answerDraftKey(sessionKey), JSON.stringify(draft));
  } catch {
    /* storage full or blocked: the form still works, a reload just starts over */
  }
}

/**
 * Read `utm_*` query params from the current URL into a flat string map, by
 * the same rules as the landing's (`utmParams`): a key carrying a control is
 * skipped, controls leave a value, an empty value is no parameter.
 */
export function captureUtm(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  return utmParams(new URLSearchParams(window.location.search));
}

/**
 * The landing's campaign under the form's own (#199), all or nothing: an
 * iframe `src` that carries any `utm_*` keeps exactly those, and only a `src`
 * with none takes the landing's. Mixing the two would credit one visit to two
 * campaigns.
 */
export function mergeHostUtm(
  own: Record<string, string>,
  host: Record<string, string> | undefined,
): Record<string, string> {
  if (Object.keys(own).length > 0) return own;
  return host ? { ...host } : {};
}

/** Whether two campaigns are the same `utm_*` set (order does not matter). */
export function sameCampaign(a: Record<string, string>, b: Record<string, string>): boolean {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}

/**
 * The campaign a booking page is handed, as STATE so the embed re-renders
 * when it changes: the form's own `utm_*` at mount, the landing's as soon as
 * the host page answers the visit's mount-time ask (`learnHost`, wired into
 * `useHostVisit`), and whatever each save resolved (`record`, called with the
 * set `withData` sends). So a scheduler with no save before it still gets the
 * landing's campaign. It never asks the host page itself; the visit already
 * does, and an extra ask would change what the saves wait for.
 *
 * `own` is the form URL's own set, which is all a preloaded Calendly widget
 * can carry (its script forwards the page's `utm_*` by itself), so a caller
 * can tell when a preload would lose the landing's campaign.
 */
export function useCampaignUtm(): {
  utm: Record<string, string>;
  own: Record<string, string>;
  record: (utm: Record<string, string>) => void;
  learnHost: (hostUtm: Record<string, string>) => void;
} {
  const [own, setOwn] = useState<Record<string, string>>({});
  const [utm, setUtm] = useState<Record<string, string>>({});
  const record = useCallback((next: Record<string, string>) => {
    setUtm((prev) => (sameCampaign(prev, next) ? prev : next));
  }, []);
  // The landing's campaign stands in only when the form's own URL has none,
  // exactly as `withData` merges it into a submission.
  const learnHost = useCallback(
    (hostUtm: Record<string, string>) => record(mergeHostUtm(captureUtm(), hostUtm)),
    [record],
  );
  useEffect(() => {
    const mine = captureUtm();
    setOwn(mine);
    record(mine);
  }, [record]);
  return { utm, own, record, learnHost };
}

/**
 * What the public page tells a renderer about the page it is answered on
 * (#199). Only the public page passes it: without it (the builder preview)
 * nothing is asked of anyone and no submit carries a visit.
 */
export interface VisitCapture {
  /** The FORM loads its own HubSpot tracking code, so a direct link may send its cookie. */
  hubspotTracking: boolean;
}

/**
 * The page the form is answered on, for the submits (see `lib/host-visit.ts`).
 * Starts asking the host page at mount; the function it returns resolves the
 * visit for ONE submit (never rejects, waits at most 500 ms), or undefined
 * without `capture` or when the page switched it off.
 */
export function useHostVisit(
  capture: VisitCapture | undefined,
  formTitle: string,
  /** The landing's campaign, whenever the host answers (see `useCampaignUtm`). */
  onHostUtm?: (hostUtm: Record<string, string>) => void,
): () => Promise<ResolvedVisit | undefined> {
  const visit = useRef<HostVisit | null>(null);
  // Through a ref: a new callback identity must not restart the visit.
  const onHostUtmRef = useRef(onHostUtm);
  onHostUtmRef.current = onHostUtm;
  const enabled = capture !== undefined;
  const hubspotTracking = capture?.hubspotTracking === true;
  useEffect(() => {
    if (!enabled) return;
    const current = createHostVisit({
      hubspotTracking,
      formTitle,
      onHostUtm: (hostUtm) => onHostUtmRef.current?.(hostUtm),
    });
    visit.current = current;
    const stop = current.start();
    return () => {
      stop();
      if (visit.current === current) visit.current = null;
    };
  }, [enabled, hubspotTracking, formTitle]);
  return useCallback(() => visit.current?.resolve() ?? Promise.resolve(undefined), []);
}

/** The submit's top-level `visit`, only when there is one. */
export function visitField(resolved: ResolvedVisit | undefined): { visit?: SubmissionVisit } {
  return resolved ? { visit: resolved.visit } : {};
}

/** A query value can never be longer than this once seeded (defense-in-depth). */
export const PREFILL_MAX_LEN = 512;

/**
 * URL-parameter prefill (V4-13): read the query string and seed the answer for
 * each param whose key matches a DECLARED field — a step's own key, or a `name`
 * step's subfields (`nameFields`). Security-scoped by design:
 *  - only keys that correspond to a declared step field are ever read (an
 *    arbitrary `?anything=` is ignored — never trust the URL to name new fields);
 *  - `utm_*` is captured separately (`captureUtm`) and skipped here;
 *  - values are treated as PLAIN answer strings, capped in length, never eval'd
 *    or interpreted as markup — and the engine re-validates every answer on
 *    submit, so a bad value can only be rejected, never trusted.
 * A prefilled HIDDEN step carries its answer into the submission though it is
 * never shown; a prefilled VISIBLE step simply renders pre-filled.
 */
export function capturePrefill(steps: FormStep[]): Answers {
  if (typeof window === 'undefined') return {};
  const declared = new Set<string>();
  for (const step of steps) {
    if (step.type === 'message') continue; // message steps capture no answer
    // Consent is given by the person on the page, never by a link.
    if (step.type === 'checkbox') continue;
    for (const key of nameFields(step)) declared.add(key);
  }
  if (declared.size === 0) return {};
  const params = new URLSearchParams(window.location.search);
  const seed: Answers = {};
  for (const [key, value] of params.entries()) {
    if (key.toLowerCase().startsWith('utm_')) continue;
    if (!declared.has(key)) continue;
    if (typeof value !== 'string' || value === '') continue;
    seed[key] = value.slice(0, PREFILL_MAX_LEN);
  }
  return seed;
}

/**
 * `answers` with `key` set to `value`, or without `key` when `value` is
 * `undefined`: an unchecked checkbox leaves no key behind (never `false`).
 */
export function withAnswer(answers: Answers, key: string, value: AnswerValue): Answers {
  if (value === undefined) {
    if (!(key in answers)) return answers;
    const rest = { ...answers };
    delete rest[key];
    return rest;
  }
  return { ...answers, [key]: value };
}

/**
 * The copy for a refused answer. A required slider nobody touched is `required`
 * to the engine (and to the API) like any other missing answer, but it does not
 * look empty the way a field does, so it says what to do.
 */
export function answerError(m: RendererMessages, code: string, step: FormStep): string {
  if (code === 'required' && step.type === 'slider') return m.errors.slider;
  return m.errors[code as keyof typeof m.errors] ?? m.errors.required;
}

/**
 * The answers a form starts with from its own configured DEFAULTS.
 *
 * Separate from `capturePrefill` and applied BEFORE it, which is the whole
 * precedence rule: default < URL < what the person types. A campaign link
 * carrying `?email=` has to win over a default the author set months earlier,
 * or the link would silently do nothing.
 *
 * A `name` step is skipped: it writes two subfield answers, not one under its
 * own key, so a single default has nowhere to go.
 */
export function captureDefaults(steps: FormStep[]): Answers {
  const seed: Answers = {};
  for (const step of steps) {
    if (step.type === 'message' || step.type === 'name') continue;
    // A checkbox never starts checked: consent is given, not defaulted.
    if (step.type === 'checkbox') continue;
    const value = step.defaultValue;
    if (typeof value === 'string' && value !== '') seed[step.key] = value;
  }
  return seed;
}

/**
 * Map a `scheduler` step's config to the booking shape the shared BookingScreen
 * embeds, or `null` when no event type has been picked yet (renders a fallback).
 * "Show event details? → No" becomes Calendly's `hide_event_type_details=1`.
 * The URL is re-guarded to http(s) — it flows into an embed (XSS defense).
 */
export function schedulerToBooking(
  scheduler: NonNullable<FormStep['scheduler']>,
  customAnswers: Record<string, string> = {},
): OutcomeBooking | null {
  const url = scheduler.url?.trim();
  if (!url || !isSafeHttpUrl(url)) return null;
  const provider = scheduler.provider ?? 'calendly';
  let finalUrl = url;
  if (provider === 'calendly') {
    try {
      const u = new URL(url);
      if (scheduler.hideEventDetails) u.searchParams.set('hide_event_type_details', '1');
      // The event type's custom questions are prefilled by their positional id,
      // so they ride the URL as-is (the embed builder preserves existing query
      // params). Built-in name/email travel through the overlaid answers.
      for (const [field, value] of Object.entries(customAnswers)) {
        if (value) u.searchParams.set(field, value);
      }
      finalUrl = u.toString();
    } catch {
      /* keep the original url */
    }
  }
  return { provider, url: finalUrl, prefill: scheduler.prefill !== false };
}

/** At most this many Calendly widgets boot hidden per form (each is a full app). */
export const MAX_PRELOADED_CALENDLY = 3;

/**
 * The Calendly embeds worth booting hidden while the visitor answers, so the
 * one they reach paints at once instead of after Calendly's 4-10 s cold start.
 *
 * Each entry is the PRELOAD KEY of a booking: the URL `BookingScreen` is handed
 * minus anything that depends on answers (a scheduler step's mapped custom
 * answers ride the URL, so the key is `schedulerToBooking` without them). The
 * renderer passes the same key to `BookingScreen`, which adopts the preloaded
 * widget only on an exact match.
 *
 * Scheduler steps first, in step order (a gated set, e.g. one per lead tier,
 * is the common case), then outcome bookings. Only Calendly's own pages
 * (https://calendly.com): HubSpot Meetings and any other host stay cold.
 * Deduped and capped at `MAX_PRELOADED_CALENDLY`.
 *
 * Slides only: on the one-page layout the form's sticky header and floating
 * menus share the page with the calendar, and a widget positioned from outside
 * the form would paint over them.
 */
export function preloadableCalendlyKeys(config: {
  steps: FormStep[];
  outcomes?: { booking?: OutcomeBooking | null }[] | null;
}): string[] {
  const keys: string[] = [];
  const add = (key: string | undefined) => {
    if (!key || !isPreloadableCalendlyUrl(key)) return;
    if (!keys.includes(key) && keys.length < MAX_PRELOADED_CALENDLY) keys.push(key);
  };
  for (const step of config.steps) {
    if (step.type !== 'scheduler' || !step.scheduler) continue;
    const booking = schedulerToBooking(step.scheduler);
    if (booking?.provider === 'calendly') add(booking.url);
  }
  for (const outcome of config.outcomes ?? []) {
    const booking = outcome.booking;
    if (booking?.provider === 'calendly') add(booking.url);
  }
  return keys;
}

/**
 * The banner strip's authored look, as inline custom properties.
 *
 * Exported and pure so BOTH renderers and the builder preview stamp identical
 * markup — a banner that reads as loud in the builder and washed out on the
 * public page is the exact bug this feature exists to fix.
 *
 * An unset axis emits NO variable, which is what keeps every stored config
 * pixel-identical: the stylesheet's own `var(…, <legacy fallback>)` answers
 * instead. The size is a `data-` attribute rather than a variable because it
 * moves two values (padding and type) that the CSS should keep together.
 */
export function bannerChromeProps(cover: FormCover | null | undefined): {
  style: React.CSSProperties;
  'data-pf-banner-size'?: string;
} {
  const vars: Record<string, string> = {};
  if (cover?.bannerColor) vars['--pf-banner-bg'] = cover.bannerColor;
  if (cover?.bannerTextColor) vars['--pf-banner-fg'] = cover.bannerTextColor;
  return {
    style: vars as React.CSSProperties,
    ...(cover?.bannerSize ? { 'data-pf-banner-size': cover.bannerSize } : {}),
  };
}

/**
 * Per-phase page shell. The promo banner (`cover.bannerText`) renders ONCE here
 * as the first child of `.pf`, so it is a full-width strip pinned to the top of
 * the viewport; everything else lives in `.pf__main`, which owns the remaining
 * height. Desktop's per-phase vertical centering is applied to `.pf__main`
 * (public-form.css), so centering the content group can never drag the banner
 * toward the middle of the page.
 *
 * WHICH phases show it is `cover.bannerScope` (see `showBanner`): every phase by
 * default, or the cover alone — hence `isCover`, set only by the cover phase.
 * WHAT it looks like is `bannerChromeProps`.
 */
export function PhaseShell({
  cover,
  isCover = false,
  design,
  children,
  ...rootProps
}: {
  cover?: FormCover | null;
  isCover?: boolean;
  /**
   * The form's resolved design. Applied HERE, on the one element every phase of
   * BOTH layouts shares, so the cover, the steps, the one-page form, the
   * reveal, the booking screen and the thank-you can never disagree about the
   * form's look — and adding an axis does not mean editing every call site.
   */
  design?: FormDesignProps;
  children: React.ReactNode;
} & React.HTMLAttributes<HTMLDivElement>) {
  const banner = showBanner(cover, isCover) ? cover?.bannerText : null;
  return (
    <div
      {...rootProps}
      {...(design?.attrs ?? {})}
      style={{ ...(design?.style ?? {}), ...rootProps.style }}
    >
      {/* An author-supplied face has to be declared in the document; there is no
          build step that could have hoisted it into the stylesheet. */}
      {design?.fontFace ? <style>{design.fontFace}</style> : null}
      {banner ? (
        <div className="pf__banner" {...bannerChromeProps(cover)}>
          {banner}
        </div>
      ) : null}
      <div className="pf__main">{children}</div>
    </div>
  );
}

/**
 * The thank-you screen, shared verbatim by both layouts: outcome/ending copy
 * (with `[key]` interpolation), the optional growth CTA, inside the banner
 * shell. The caller resolves the ending (outcome → form-level → built-in copy)
 * so this stays a dumb view.
 */
export function DoneScreen({
  ending,
  answers,
  m,
  accountCode,
  cover,
  design,
  showAttribution = true,
}: {
  ending: ResolvedEnding;
  answers: Answers;
  m: ReturnType<typeof getMessages>['renderer'];
  accountCode: string;
  cover?: FormCover | null;
  design?: FormDesignProps;
  /** The workspace's attribution setting: false drops the growth CTA too. */
  showAttribution?: boolean;
}) {
  const cta = showAttribution ? signupHref('confirmation', accountCode) : null;
  return (
    <PhaseShell className="pf pf--done" design={design} cover={cover}>
      <div className="pf-done__inner pf-animate">
        <div className="pf-done__check" aria-hidden="true">
          ✓
        </div>
        {/* The heading interpolates too. It did not, so a `[firstname]` typed
            into a range's heading reached the respondent as literal text —
            while the body right beneath it resolved correctly. */}
        <h1 className="pf-done__title">
          {ending.headline ? interpolate(ending.headline, answers) : m.thankYouTitle}
        </h1>
        <p className="pf-done__body">
          {ending.body ? interpolate(ending.body, answers) : m.thankYouBody}
        </p>
        {cta ? (
          <>
            <p className="pf-done__cta-question">{m.ctaQuestion}</p>
            <a className="pf-done__cta" href={cta} target="_blank" rel="noopener noreferrer">
              {m.ctaAction}
              <span className="sr-only"> {m.newTab}</span>
            </a>
          </>
        ) : null}
      </div>
    </PhaseShell>
  );
}

/* ── Spam protection ───────────────────────────────────────────────────────
 * Shared by both layouts so they can never disagree on where the human check
 * runs, what a failure means, or what the respondent is told.
 *
 * Where it runs:
 * - INLINE, right above a button that finishes the form (the one-page Submit,
 *   and a slides step whose own button ends the form, Enter included). The
 *   widget mounts once the person has started and the button area is on
 *   screen, and verifies while they finish, so the submit usually has its
 *   token already. The screen never changes for it: a checkbox, when the
 *   provider asks for one, appears where the person is already looking.
 * - On the SUBMITTING screen otherwise (a single-choice auto-advance, a reveal
 *   or a scheduler as the last step): the one point those finishes share.
 * ------------------------------------------------------------------------- */

/** What one run of the check produced. */
export type CaptchaResult = { status: 'token'; token: string } | { status: 'unavailable'; reason: string };

/** No callback at all for this long, while a submit waits, means the widget is not coming. */
export const CAPTCHA_TIMEOUT_MS = 15_000;

/**
 * A token is good for five minutes. One held without its widget (a one-page
 * reveal unmounts the button area before the submit) is dropped a little
 * before that, so the API is never handed one about to lapse.
 */
export const HELD_TOKEN_TTL_MS = 270_000;

/** A check that ended because the flow moved on, not because it failed: nothing to report. */
export function captchaAborted(result: CaptchaResult): boolean {
  return (
    result.status === 'unavailable' &&
    (result.reason === 'superseded' || result.reason === 'unmounted' || result.reason === 'slot gone')
  );
}

type Place = 'inline' | 'screen';
type WidgetState = 'idle' | 'running' | 'interactive' | 'done' | 'failed';

export interface CaptchaGate {
  /** True only when the API served this form with a check: never in the builder preview. */
  enabled: boolean;
  /** Strict mode: the check is visible to everyone and the hidden field rides the submit. */
  strict: boolean;
  /** The submitting-screen widget is waiting for a click: show the prompt there. */
  interactive: boolean;
  /**
   * The person has started (the first start or answer): the inline widget may
   * mount from now on, when its button is on screen. Nothing loads before.
   */
  arm: () => void;
  /** `arm`, plus loading the provider script ahead of a finish on the submitting screen. */
  prewarm: () => void;
  /** Whether a submit right now runs its check inline (a slot is mounted above its button). */
  inlineReady: () => boolean;
  /** Get a token for ONE submit attempt, from the inline widget or the submitting screen's. */
  challenge: () => Promise<CaptchaResult>;
  /**
   * Wait for the inline widget's token WITHOUT spending it: the next
   * `challenge` takes it. For a finish that plays an interstitial between the
   * button and the submit, so the check (and a checkbox) happens above the
   * button, not after the interstitial.
   */
  hold: () => Promise<CaptchaResult>;
  /** The slot to render right above a button that finishes the form; null without a check. */
  inline: React.ReactNode;
  /** The widget for the submitting screen; null until a check runs there. */
  widget: React.ReactNode;
  /** Strict mode's hidden field, for every screen a respondent answers on; else null. */
  honeypot: React.ReactNode;
  /** The top-level submit fields the check adds: `hp` in strict mode, nothing otherwise. */
  submitFields: () => { hp?: string };
}

interface Waiter {
  place: Place;
  /** `hold`: a token keeps for the next `challenge` instead of being spent. */
  keep: boolean;
  resolve: (result: CaptchaResult) => void;
  timer?: ReturnType<typeof setTimeout>;
}

/**
 * The human check for one form session. Inert (and loads nothing) unless the
 * page handed it `captcha`, which only `page.tsx` does, and only when the API
 * served the form with one; the builder preview never passes it.
 */
export function useCaptchaGate(
  captcha: PublicCaptcha | undefined,
  opts: { sessionId: string; locale: 'en' | 'es'; theme: 'light' | 'dark'; prompt: string },
): CaptchaGate {
  const strict = captcha?.strict === true;

  // Each place has at most one live widget; bumping its generation remounts it
  // (a fresh widget, hence a fresh token), and events from an older one are
  // dropped. The screen widget exists only while a check runs there.
  const [gen, setGen] = useState<Record<Place, number>>({ inline: 1, screen: 0 });
  const gens = useRef<Record<Place, number>>({ inline: 1, screen: 0 });
  const [state, setState] = useState<Record<Place, WidgetState>>({ inline: 'idle', screen: 'idle' });
  const [armed, setArmed] = useState(false);
  // A submit is waiting on the inline widget: mount it even if not in view yet.
  const [inlineWanted, setInlineWanted] = useState(false);

  const slots = useRef(0); // inline slots mounted right now
  const held = useRef<{ place: Place; gen: number; token: string; at: number } | null>(null); // unspent token
  const stale = useRef<Record<Place, boolean>>({ inline: false, screen: false }); // cannot give another token
  const clicking = useRef<Record<Place, boolean>>({ inline: false, screen: false }); // asking for a click
  const waiter = useRef<Waiter | null>(null);

  const mark = useCallback((place: Place, next: WidgetState) => {
    setState((s) => (s[place] === next ? s : { ...s, [place]: next }));
  }, []);

  const finish = useCallback((result: CaptchaResult) => {
    const w = waiter.current;
    if (!w) return;
    waiter.current = null;
    if (w.timer) clearTimeout(w.timer);
    w.resolve(result);
  }, []);

  // Silence is only an outage while a submit waits, and never while the
  // person is looking at a checkbox: reading it is not a failure.
  const armTimer = useCallback(
    (w: Waiter) => {
      if (w.timer) clearTimeout(w.timer);
      w.timer = setTimeout(() => {
        if (waiter.current !== w) return;
        stale.current[w.place] = true;
        finish({ status: 'unavailable', reason: 'timeout' });
      }, CAPTCHA_TIMEOUT_MS);
    },
    [finish],
  );

  const remount = useCallback(
    (place: Place) => {
      gens.current = { ...gens.current, [place]: gens.current[place] + 1 };
      setGen(gens.current);
      stale.current[place] = false;
      clicking.current[place] = false;
      mark(place, 'running');
    },
    [mark],
  );

  const onEvent = useCallback(
    (place: Place, from: number, e: CaptchaWidgetEvent) => {
      if (gens.current[place] !== from) return; // a replaced widget
      const w = waiter.current && waiter.current.place === place ? waiter.current : null;
      switch (e.type) {
        case 'token':
          clicking.current[place] = false;
          mark(place, 'done');
          if (w && !w.keep) {
            // Spent by this submit: the next attempt needs a new widget.
            stale.current[place] = true;
            finish({ status: 'token', token: e.token });
          } else {
            held.current = { place, gen: from, token: e.token, at: Date.now() };
            stale.current[place] = false;
            if (w) finish({ status: 'token', token: e.token });
          }
          return;
        case 'expired':
          if (held.current?.place === place && held.current.gen === from) held.current = null;
          mark(place, 'running');
          return;
        case 'error':
          if (held.current?.place === place) held.current = null;
          stale.current[place] = true;
          clicking.current[place] = false;
          mark(place, 'failed');
          if (w) finish({ status: 'unavailable', reason: e.reason });
          return;
        case 'interactive':
          clicking.current[place] = e.on;
          mark(place, e.on ? 'interactive' : 'running');
          if (w) {
            if (e.on && w.timer) clearTimeout(w.timer);
            else if (!e.on) armTimer(w);
          }
          return;
      }
    },
    [armTimer, finish, mark],
  );

  const run = useCallback(
    (keep: boolean): Promise<CaptchaResult> => {
      if (!captcha) return Promise.resolve({ status: 'unavailable', reason: 'disabled' });
      finish({ status: 'unavailable', reason: 'superseded' });
      // A token already in hand is used by this attempt (and spent, unless it
      // is only being held). It can outlive its widget: a one-page reveal
      // unmounts the button area before the submit.
      const ready = held.current;
      if (ready && Date.now() - ready.at < HELD_TOKEN_TTL_MS) {
        if (!keep) {
          held.current = null;
          stale.current[ready.place] = true;
        }
        return Promise.resolve({ status: 'token', token: ready.token });
      }
      if (ready) {
        // Too old to trust: its widget (if still there) is replaced below.
        held.current = null;
        stale.current[ready.place] = true;
      }
      const place: Place = slots.current > 0 ? 'inline' : 'screen';
      if (keep && place === 'screen') return Promise.resolve({ status: 'unavailable', reason: 'no slot' });
      return new Promise<CaptchaResult>((resolve) => {
        const w: Waiter = { place, keep, resolve };
        waiter.current = w;
        if (place === 'inline') {
          setInlineWanted(true);
          if (stale.current.inline) remount('inline');
        } else {
          remount('screen');
        }
        if (!clicking.current[place]) armTimer(w);
      });
    },
    [captcha, finish, remount, armTimer],
  );
  const challenge = useCallback(() => run(false), [run]);
  const hold = useCallback(() => run(true), [run]);

  // A slot above a finishing button counts while it is mounted. One that goes
  // away while its submit waits takes its widget with it: fail that attempt
  // rather than wait on a widget that no longer exists.
  const registerSlot = useCallback(() => {
    slots.current += 1;
    return () => {
      slots.current -= 1;
      if (slots.current === 0 && waiter.current?.place === 'inline') {
        finish({ status: 'unavailable', reason: 'slot gone' });
      }
    };
  }, [finish]);

  // A slot that starts its widget starts a NEW one (a slot mounts fresh on
  // every visit to its step), whatever the last one ended as.
  const activateSlot = useCallback(() => {
    stale.current.inline = false;
    clicking.current.inline = false;
    mark('inline', 'running');
  }, [mark]);

  // A renderer that goes away mid-check must not leave its submit awaiting forever.
  useEffect(() => () => finish({ status: 'unavailable', reason: 'unmounted' }), [finish]);

  const arm = useCallback(() => {
    if (captcha) setArmed(true);
  }, [captcha]);
  const prewarm = useCallback(() => {
    if (!captcha) return;
    setArmed(true);
    warmTurnstile();
  }, [captcha]);
  const inlineReady = useCallback(() => Boolean(captcha) && slots.current > 0, [captcha]);

  // The hidden field is uncontrolled on purpose: a bot that writes `.value`
  // straight into the DOM fires no event, and a controlled input would wipe
  // that value on the next render. Its last value is kept when a step screen
  // unmounts, so the submitting screen (where none is mounted) still has it.
  const hpEl = useRef<HTMLInputElement | null>(null);
  const hpLast = useRef('');
  const hpRef = useCallback((el: HTMLInputElement | null) => {
    if (hpEl.current && hpEl.current !== el && hpEl.current.value) hpLast.current = hpEl.current.value;
    hpEl.current = el;
  }, []);
  const submitFields = useCallback((): { hp?: string } => {
    if (!strict) return {};
    return { hp: hpEl.current?.value || hpLast.current || '' };
  }, [strict]);

  const widgetProps = captcha
    ? {
        siteKey: captcha.siteKey,
        strict,
        cData: captchaCData(opts.sessionId),
        language: opts.locale,
        theme: opts.theme,
      }
    : null;

  const inline = widgetProps ? (
    <CaptchaInlineSlot
      strict={strict}
      mount={armed || inlineWanted}
      force={inlineWanted}
      state={state.inline}
      prompt={opts.prompt}
      register={registerSlot}
      onActivate={activateSlot}
    >
      <CaptchaChallenge
        key={gen.inline}
        {...widgetProps}
        onEvent={(e) => onEvent('inline', gen.inline, e)}
      />
    </CaptchaInlineSlot>
  ) : null;

  const widget =
    widgetProps && gen.screen > 0 ? (
      <div className="pf-captcha" data-captcha-mode={strict ? 'strict' : 'auto'} data-captcha-state={state.screen}>
        <CaptchaChallenge
          key={gen.screen}
          {...widgetProps}
          onEvent={(e) => onEvent('screen', gen.screen, e)}
        />
      </div>
    ) : null;

  const honeypot = strict ? (
    <input
      ref={hpRef}
      type="text"
      name="pf_hp"
      className="pf-hp"
      defaultValue=""
      autoComplete="off"
      tabIndex={-1}
      aria-hidden="true"
    />
  ) : null;

  return {
    enabled: Boolean(captcha),
    strict,
    interactive: state.screen === 'interactive',
    arm,
    prewarm,
    inlineReady,
    challenge,
    hold,
    inline,
    widget,
    honeypot,
    submitFields,
  };
}

/**
 * The place right above a finishing button. Renders its widget once the
 * person has started (`mount`) AND the place is on screen, and keeps it from
 * then on; `force` (a submit waiting) skips the on-screen part. The on-screen
 * test is an IntersectionObserver with the implicit root, which inside a
 * cross-origin iframe measures against the HOST page's viewport: an embedded
 * form only loads the check once its end has been scrolled into view.
 */
function CaptchaInlineSlot({
  strict,
  mount,
  force,
  state,
  prompt,
  register,
  onActivate,
  children,
}: {
  strict: boolean;
  mount: boolean;
  force: boolean;
  state: WidgetState;
  prompt: string;
  register: () => () => void;
  onActivate: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(false);
  const [active, setActive] = useState(false);

  useEffect(() => register(), [register]);

  useEffect(() => {
    if (inView || !ref.current) return;
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const obs = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setInView(true);
        obs.disconnect();
      }
    });
    obs.observe(ref.current);
    return () => obs.disconnect();
  }, [inView]);

  useEffect(() => {
    if (active || !(force || (mount && inView))) return;
    onActivate();
    setActive(true);
  }, [active, force, mount, inView, onActivate]);

  return (
    <div
      ref={ref}
      className="pf-captcha pf-captcha--inline"
      data-testid="captcha-inline"
      data-captcha-mode={strict ? 'strict' : 'auto'}
      data-captcha-state={active ? state : 'idle'}
    >
      {state === 'interactive' ? <p className="pf-captcha__prompt">{prompt}</p> : null}
      {active ? children : null}
    </div>
  );
}

/** What the submit endpoint answers (see `submitForm` in `transport.ts`). */
export interface SubmitActionResult {
  ok: boolean;
  score?: number;
  outcome?: string | null;
  message?: string;
  /** The API's stable code, when it refused: what the copy below is chosen by. */
  error?: string;
}

/**
 * The respondent's copy for a refused submit, in their language, chosen by the
 * API's CODE and never by its message: every API message is English, and
 * respondents in Spanish used to read them verbatim. A code this map does not
 * know keeps today's behavior (the server message, else the generic line).
 */
export function submitErrorMessage(res: { error?: string; message?: string }, m: RendererMessages): string {
  switch (res.error) {
    case 'CAPTCHA_FAILED':
      return m.errors.captcha;
    // Only a page loaded before the owner turned protection on sends no token:
    // it has no check to run, so trying again would loop. It has to reload.
    case 'CAPTCHA_REQUIRED':
      return m.errors.captcha_required;
    case 'CAPTCHA_UNAVAILABLE':
      return m.captcha.unavailable;
    case 'RATE_LIMITED':
      return m.errors.rate_limited;
    case 'ANSWER_TOO_LONG':
      return m.errors.answer_too_long;
    case 'INVALID_ANSWERS':
      return m.errors.invalid_answers;
    default:
      return res.message ?? m.errors.submit;
  }
}

export type FinalSubmit =
  | { ok: true; score?: number; outcome?: string | null }
  | { ok: false; message: string }
  /** A newer run took over, or the page went away: the caller does nothing. */
  | { ok: false; aborted: true };

function toFinal(res: SubmitActionResult | TransportError, m: RendererMessages): FinalSubmit {
  // Transport messages are technical noise; the respondent gets the generic line.
  if (isTransportError(res)) return { ok: false, message: m.errors.submit };
  if (res.ok) return { ok: true, score: res.score, outcome: res.outcome };
  return { ok: false, message: submitErrorMessage(res, m) };
}

/**
 * The final submit, with the human check when the form has one. Both layouts'
 * `finalize` call this and differ only in what they do with the answer.
 *
 * - No check: submit, as always.
 * - A token: submit with it.
 * - One automatic retry on a fresh widget, shared by two cases: a token the API
 *   refused (it may simply have expired while the person looked away) and a
 *   widget error, which the provider documents as worth retrying. A second
 *   failure of either kind is the one the person sees.
 * - No token (the widget did not load, errored twice, timed out, or the
 *   browser is unsupported): fail closed WITHOUT losing anything. The answers
 *   are saved as a partial, which the API never delivers while protection is
 *   on, and the person is told they are saved and asked to try again.
 * - A run cut short by a newer one (or by the page going away, or by its
 *   button area going away) is dropped: whoever superseded it owns the screen.
 */
export async function submitFinal(args: {
  gate: CaptchaGate;
  m: RendererMessages;
  send: (fields: { captchaToken?: string; hp?: string }) => Promise<SubmitActionResult | TransportError>;
  savePartial: () => Promise<SubmitActionResult | TransportError>;
}): Promise<FinalSubmit> {
  const { gate, m, send, savePartial } = args;
  if (!gate.enabled) return toFinal(await send({}), m);
  for (let attempt = 0; ; attempt++) {
    const check = await gate.challenge();
    if (check.status === 'unavailable') {
      if (captchaAborted(check)) return { ok: false, aborted: true };
      if (attempt === 0 && check.reason.startsWith('error')) continue;
      const saved = await savePartial();
      if (!isTransportError(saved) && saved.ok) return { ok: false, message: m.captcha.unavailable };
      return toFinal(saved, m);
    }
    const res = await send({ captchaToken: check.token, ...gate.submitFields() });
    if (attempt === 0 && !isTransportError(res) && !res.ok && res.error === 'CAPTCHA_FAILED') continue;
    return toFinal(res, m);
  }
}
