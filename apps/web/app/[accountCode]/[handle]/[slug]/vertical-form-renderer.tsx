'use client';

/**
 * The public form experience for `config.layout = 'vertical'` — every visible
 * question on ONE page, answered in any order and submitted once, driven by the
 * SAME engine walk as the slides layout (`runtimeSteps` recomputed on every
 * answer), so skip-logic, goto jumps, dynamic question variants and branch
 * closing all apply live: questions show and hide as the respondent types.
 *
 * Layout-specific decisions (vs `form-renderer.tsx`):
 *  - The cover renders as a HERO header (headline/subheadline/logos) — there is
 *    no gate screen and its `ctaText` is ignored.
 *  - Reveal steps never render mid-page; one reveal (a reveal step's config,
 *    else the legacy form-level reveal) plays AFTER Submit, before the result.
 *  - A `terminal` step with an answer hides everything after it (the respondent
 *    can still change their answer); it never auto-submits.
 *  - Validation is inline: blur validates a touched question, Submit validates
 *    the whole walk and scrolls to the first invalid question.
 *
 * Funnel events keep their metric semantics (see packages/db/src/analytics.ts):
 *  - `step_view` fires when a question ENTERS THE VIEWPORT (once per step) —
 *    index 0 on load matches a cover-less slides form, where the first question
 *    is also visible immediately, so "Starts" stays comparable across layouts.
 *  - `step_complete` fires when a question first holds a VALID answer (instant
 *    inputs on change, free-text inputs on blur).
 *  - `partial_submit` fires when the threshold step's answer becomes valid.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  runtimeSteps,
  validateAnswerCode,
  canonicalizeAnswer,
  resolveOutcome,
  resolveEnding,
  redirectUrlFor,
  forwardedUtm,
  computeScore,
  partialSubmitKey,
  revealAfterKey,
  nameFields,
  isSafeHttpUrl,
  showBanner,
  showClientLogosOn,
  resolveFormLogos,
  nameFieldLabels,
  onePageRows,
  type Answers,
  type AnswerValue,
  type FormStep,
  type FormOutcome,
  type FormReveal,
} from '@quill/engine';
import { getMessages, resolveFormLabels, t } from '@quill/shared';
import type { FormConfig, PublicCaptcha } from '@quill/types';
import { FormLogo } from '@/components/public/form-logo';
import { ClientLogosMarquee } from '@/components/public/client-logos-marquee';
import { StepInput } from '@/components/public/step-input';
import { BookingScreen } from '@/components/public/booking-screen';
import { RevealScreen, revealShellProps } from '@/components/public/reveal-screen';
import { MadeWithBadge } from '@/components/made-with-badge';
import { formDesignProps } from '@/lib/form-design';
import { warmBookingEmbed, type BookingScheduledDetails } from '@/lib/booking-embed';
import { resolveSchedulerPrefill } from '@/lib/booking-prefill';
import { callAction, callActionWithRetry, isTransportError } from '@/lib/call-action';
import { isEmbeddedRender, navigateTop } from '@/lib/top-navigate';
import { stitchRedirect } from '@/lib/response-stitch';
import { reportLeadConversion } from '@/lib/lead-conversion';
import { useAnnounceScreenChange } from '@/lib/embed-screen';
import type { ResolvedVisit } from '@/lib/host-visit';
import {
  submitForm,
  recordEvent,
  recordBooking,
  presignUpload,
} from './transport';
import {
  useSessionId,
  useResponseAnalyticsId,
  releaseSessionId,
  readAnswerDraft,
  saveAnswerDraft,
  useCaptchaGate,
  captchaAborted,
  submitFinal,
  useCampaignUtm,
  captureUtm,
  captureDefaults,
  withAnswer,
  capturePrefill,
  schedulerToBooking,
  bannerChromeProps,
  PhaseShell,
  DoneScreen,
  mergeHostUtm,
  useHostVisit,
  visitField,
  type VisitCapture,
} from './renderer-shared';
import './public-form.css';

type Phase = 'form' | 'reveal' | 'submitting' | 'booking' | 'done';

/**
 * Does the respondent's answer to this step hold ANY content yet? Drives the
 * progress counter, the terminal cut and the completion events — deliberately
 * weaker than validity (a half-typed email "has content" but isn't complete).
 *
 * Content alone is not "answered": the counter and the terminal cut go through
 * `answeredByUser`, which also requires the key to be out of `seededKeys`. A
 * question counts as answered only when it is in the visible walk, has content
 * here, and its value was put there by the person rather than by the page.
 */
function hasContent(step: FormStep, answers: Answers): boolean {
  if (step.type === 'name') {
    return nameFields(step).some((f) => String(answers[f] ?? '').trim() !== '');
  }
  const v = answers[step.key];
  if (Array.isArray(v)) return v.length > 0;
  return v != null && String(v).trim() !== '';
}

/**
 * Fire `cb` once, the first time the element is meaningfully on screen. The
 * step_view signal for the vertical layout: visibility replaces "became the
 * current slide". Falls back to firing immediately where IntersectionObserver
 * is unavailable (old embeds/test DOMs) so the funnel never silently loses rows.
 */
function useFirstVisible(cb: () => void) {
  const ref = useRef<HTMLDivElement | null>(null);
  const fired = useRef(false);
  const cbRef = useRef(cb);
  cbRef.current = cb;
  useEffect(() => {
    if (fired.current || !ref.current) return;
    if (typeof IntersectionObserver === 'undefined') {
      fired.current = true;
      cbRef.current();
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting && !fired.current) {
            fired.current = true;
            obs.disconnect();
            cbRef.current();
          }
        }
      },
      // Low threshold on purpose: a question taller than the viewport (a
      // scheduler embed) may never reach a high visible ratio.
      { threshold: 0.2 },
    );
    obs.observe(ref.current);
    return () => obs.disconnect();
  }, []);
  return ref;
}

/** Mounts children only once the wrapper is NEAR the viewport (lazy embeds). */
function NearViewport({ children, placeholder }: { children: React.ReactNode; placeholder: React.ReactNode }) {
  const [near, setNear] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (near || !ref.current) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          obs.disconnect();
        }
      },
      // Start loading a screen ahead so the embed is usually ready on arrival.
      { rootMargin: '600px 0px' },
    );
    obs.observe(ref.current);
    return () => obs.disconnect();
  }, [near]);
  return <div ref={ref}>{near ? children : placeholder}</div>;
}

export function VerticalFormRenderer({
  accountCode,
  slug,
  name,
  config,
  locale = 'en',
  uploadMaxMb,
  captcha,
  visitCapture,
  resume,
  showAttribution = true,
  dryRun = false,
}: {
  accountCode: string;
  slug: string;
  name: string;
  config: FormConfig;
  locale?: string;
  /** The deployment's per-file ceiling in MB, for `file` steps. */
  uploadMaxMb?: number;
  /**
   * The human check the final submit must pass (spam protection), exactly as
   * the API served it. Only the public page passes it; the builder preview
   * never does. It runs on the submitting screen, never inside the page.
   */
  captcha?: PublicCaptcha;
  /**
   * Ask the page this form is answered on for its URL, title and HubSpot
   * cookie, and send them with each submit (#199). Only the public page
   * passes it; the builder preview never does, so a preview asks no one.
   */
  visitCapture?: VisitCapture;
  /**
   * Keep the answers in progress for a reload of this tab, and pick them back
   * up on mount (see `AnswerDraft`). Only the public page passes it; the
   * builder preview never does, so a preview neither keeps nor restores one.
   */
  resume?: boolean;
  /**
   * Whether this workspace's form carries the "Made with dForms" attribution
   * (the badge and the thank-you CTA), exactly as the API answered it
   * (`PublicForm.showAttribution`). Absent = true: today's behavior, and every
   * legacy-markup snapshot. The deployment rule (`signupHref`) applies on top.
   */
  showAttribution?: boolean;
  /**
   * Finish without sending: the last step (its button, a reveal that ends the
   * form, a terminal answer) shows the ending the answers lead to, scored
   * here, and nothing goes to the server. No submit, no booking screen, no
   * redirect. Only the builder preview passes it: its network fence parks
   * every submit forever, so without this a preview that reached the end sat
   * on "Submitting..." until the retries ran out (~25 s), and a reveal ends
   * by itself, so the onboarding demo's walk got there with no click.
   * Absent = the real submit, as ever.
   */
  dryRun?: boolean;
}) {
  const m = getMessages(locale).renderer;
  // The form's button copy: author overrides, else the stock copy of `locale`.
  const formLocale = locale === 'es' ? 'es' : 'en';
  const labels = resolveFormLabels(config, formLocale);
  // Named rather than inlined because the conversion reporter locks against it
  // too: its "this session already reported" mark lives beside this id, under
  // the same storage key, so both survive a reload together.
  const sessionKey = `quill-form-${accountCode}-${slug}`;
  const sessionId = useSessionId(sessionKey);
  // Rides every submit, and a redirect to the deployment's own landing (`ph_id`).
  const analyticsId = useResponseAnalyticsId(sessionKey);
  // The page this form is answered on, asked once per submit (inert without
  // `visitCapture`).
  // The visitor's campaign for the booking page: the same set the submission carries.
  const { utm: campaign, record: recordCampaign, learnHost } = useCampaignUtm();
  const resolveVisit = useHostVisit(visitCapture, name, learnHost);

  /**
   * Authorize one upload for a `file` step.
   *
   * The session id is what scopes the object key, and the server checks on
   * submit that the key it is handed sits under THIS session's prefix. So the
   * value passed here is not a detail: it is the thing that stops one visitor
   * from claiming another's upload.
   */
  const requestUploadTicket = useCallback(
    async (stepKey: string, file: { name: string; size: number; mime: string }) => {
      // Through `callAction`, never a bare await: a dropped connection (or a
      // proxy error while a deploy rolls) rejects the call, and an unguarded
      // await here would leave the control stuck on its progress bar with no
      // error and no retry.
      const r = await callAction(() =>
        presignUpload(accountCode, slug, {
          sessionId,
          stepKey,
          name: file.name,
          size: file.size,
          mime: file.mime,
        }),
      );
      if (isTransportError(r)) return { ok: false, message: r.message } as const;
      return r.ok
        ? ({ ok: true, ticket: { url: r.upload.url, key: r.upload.key, contentType: r.upload.contentType } } as const)
        : ({ ok: false, message: r.message } as const);
    },
    [accountCode, slug, sessionId],
  );
  // The cover HERO: null when switched off, which is what gates the hero block.
  const coverScreen = config.cover && config.cover.enabled !== false ? config.cover : null;
  // The banner is page CHROME, independent of the hero — see the note in
  // `form-renderer.tsx`. `showBanner` already handles a disabled cover; reading
  // it off the gated value above is what made it unreachable.
  const chrome = config.cover ?? null;
  // The marquee, scoped exactly as in the slides layout. This used to read the
  // logos with no regard for `showClientLogos`, so switching the marquee OFF hid
  // it on slides and did nothing at all on a one-page form — one toggle, two
  // answers. Read off `chrome`, not the gated cover, so a form with the hero
  // switched off can still show its logos on the interstitial.
  const marqueeLogos = chrome?.clientLogos ?? config.branding?.clientLogos ?? [];
  const heroLogos = showClientLogosOn(chrome, 'cover') ? marqueeLogos : [];
  const revealLogos = showClientLogosOn(chrome, 'reveal') ? marqueeLogos : [];
  // Resolved up here, not next to the header that consumes it: the reveal and
  // submitting phases return BEFORE that point, and they need the logo too. One
  // page, one header — and the hero right under it IS the cover screen when one
  // is on, so the header carries the cover's logo there and the form's own when
  // the cover is off. Either can be cleared to nothing independently.
  const logos = resolveFormLogos(config);
  const revealMessages = {
    headline: m.revealHeadline,
    subtitle: m.revealSubtitle,
    versusYou: m.revealVersusYou,
    versusMatch: m.revealVersusMatch,
    versusStatus: m.revealVersusStatus,
  };

  const [phase, setPhase] = useState<Phase>('form');
  // Embedded, a whole-screen swap starts at the frame's top, wherever the
  // visitor was scrolled: the host is asked to bring it into view.
  useAnnounceScreenChange(phase);
  const [answers, setAnswers] = useState<Answers>({});
  // Set once the mount effect has read the reload draft: saving before that
  // would overwrite it with the empty answers of the first render.
  const [draftReady, setDraftReady] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [done, setDone] = useState<{ score: number; outcome: string | null } | null>(null);
  const [booking, setBooking] = useState<{ outcome: FormOutcome; score: number } | null>(null);
  // Submit is running right here on the page (spam protection's check above
  // the button, then the submit): the button says so and takes no second
  // click, and the answers hold still. Mirrored in a ref for the handlers.
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const markSending = useCallback((on: boolean) => {
    sendingRef.current = on;
    setSending(on);
  }, []);
  const finalizeRun = useRef(0);

  const utmRef = useRef<Record<string, string>>({});
  // The UTMs this run submitted (form's own, else the landing's), kept for the
  // redirects that fire after `finalize` (deferred, post-booking).
  const redirectUtm = useRef<Record<string, string>>({});
  const redirected = useRef(false); // a deferred redirect fires exactly once
  const viewTracked = useRef(false);
  const startTracked = useRef(false);
  // Keys whose answer was SEEDED by the page, not given by the person: a
  // slider's mount-time default, a step's configured `defaultValue`, and a URL
  // prefill (a `name` step's subfields map to the step's own key). A seeded
  // value submits, but it is not "answered by the respondent": it must not tick
  // the progress counter and must never trip a terminal cut on load. Any real
  // interaction with the step (`setAnswer`) removes it from this set, even
  // re-picking the option that was already the default.
  const seededKeys = useRef<Set<string>>(new Set());
  const partialSent = useRef(false);
  const completeSent = useRef<Set<string>>(new Set()); // one step_complete per step
  const stepViewSent = useRef<Set<string>>(new Set()); // one step_view per step
  const bookedRef = useRef(false); // one booking → one callback + one redirect
  const schedulerBooked = useRef<Set<string>>(new Set()); // one booking per scheduler step
  const engineConfig = config as unknown as Parameters<typeof runtimeSteps>[0];

  // The engine decides the ordered, visible, display-resolved steps — recomputed
  // on every answer, which is what makes show/hide live on one page.
  const steps = useMemo<FormStep[]>(
    () => runtimeSteps(engineConfig, answers),
    [engineConfig, answers],
  );

  /**
   * Answered by the RESPONDENT: has content AND is not in `seededKeys`. A
   * default, a URL prefill or a slider's mount value doesn't count until the
   * person touches the question.
   */
  const answeredByUser = (s: FormStep) => hasContent(s, answers) && !seededKeys.current.has(s.key);

  // Terminal cut (disqualify): once a terminal step holds an answer, everything
  // after it leaves the page. Unlike slides it does NOT auto-finalize — the
  // respondent keeps the Submit button and may still change their answer.
  const walk = useMemo<FormStep[]>(() => {
    const cut = steps.findIndex((s) => s.terminal && hasContent(s, answers) && !seededKeys.current.has(s.key));
    return cut >= 0 ? steps.slice(0, cut + 1) : steps;
  }, [steps, answers]);

  // Reveal steps are interstitials — never inline questions on this layout.
  const questions = useMemo(() => walk.filter((s) => s.type !== 'reveal'), [walk]);
  const answerable = useMemo(() => questions.filter((s) => s.type !== 'message'), [questions]);
  const pageRef = useKeepFocusAcrossRows(questions);
  const answeredCount = answerable.filter(answeredByUser).length;

  // The one reveal that may play after Submit: a reveal STEP in the current walk
  // (its own copy/duration), else the legacy form-level reveal when enabled.
  const pendingReveal = useMemo<FormReveal | null>(() => {
    const revealStep = steps.find((s) => s.type === 'reveal');
    if (revealStep) return revealStep.reveal ?? { enabled: true };
    return revealAfterKey(engineConfig) ? (config.reveal ?? null) : null;
  }, [steps, engineConfig, config.reveal]);

  const thresholdKey = useMemo(() => partialSubmitKey(engineConfig), [engineConfig]);

  // The form's whole look — colors, typeface, shape, background treatment —
  // resolved once and applied to every phase root below, exactly as the slides
  // layout does. Before this the vertical form carried only the accent, so an
  // author who set a background, a font or a corner radius saw none of it here.
  const design = useMemo(() => formDesignProps(config.branding), [config.branding]);

  // Spam protection's human check, shared with the slides layout. Inert
  // without `captcha`. Read through a ref inside the async flows below.
  const gate = useCaptchaGate(captcha, {
    sessionId,
    locale: formLocale,
    theme: design.themeMode ?? 'dark',
    prompt: m.captcha.prompt,
  });
  const gateRef = useRef(gate);
  gateRef.current = gate;

  const err = (code: string) => m.errors[code as keyof typeof m.errors] ?? m.errors.required;

  const track = useCallback(
    (type: string, stepIndex?: number, stepKey?: string) => {
      if (!sessionId) return;
      // Transport-safe fire-and-forget: a rejected invocation must never
      // surface as an unhandled rejection mid-walk (funnel events are best-effort).
      void callAction(() =>
        recordEvent(accountCode, slug, {
          sessionId,
          type,
          stepIndex: stepIndex ?? null,
          stepKey: stepKey ?? null,
        }),
      );
    },
    [accountCode, slug, sessionId],
  );

  // Latest answers via a ref for callbacks armed once (reveal, booking, done).
  const answersRef = useRef(answers);
  answersRef.current = answers;

  function withData(a: Answers, resolved?: ResolvedVisit): Record<string, unknown> {
    // The landing's campaign stands in only when the form's own URL has none.
    const utm = mergeHostUtm(utmRef.current, resolved?.hostUtm);
    recordCampaign(utm);
    return Object.keys(utm).length > 0 ? { ...a, utm } : { ...a };
  }

  // Capture UTM + declared-field URL prefill once on mount (client-only, so a
  // seeded visible step never causes an SSR/hydration mismatch).
  useEffect(() => {
    utmRef.current = captureUtm();
    // Defaults first, then the URL on top: a link that names a value must beat
    // a default the author configured earlier.
    const defaults = captureDefaults(engineConfig.steps);
    const prefill = capturePrefill(engineConfig.steps);
    const seed = { ...defaults, ...prefill };
    // Both are the page's values, not the person's: they stay out of the
    // counter and the terminal cut until the question is touched. A prefilled
    // `name` subfield seeds the `name` step's own key, which is what
    // `answeredByUser` checks.
    for (const key of Object.keys(defaults)) seededKeys.current.add(key);
    for (const step of engineConfig.steps) {
      if (step.type === 'message') continue;
      if (nameFields(step).some((f) => f in prefill)) seededKeys.current.add(step.key);
    }
    // A reload mid-form: what the person had answered wins over both. A value
    // that was only seeded before the reload stays seeded (no progress tick,
    // no terminal cut), exactly as it was.
    const draft = resume ? readAnswerDraft(sessionKey, sessionId) : null;
    const restored = draft?.answers ?? {};
    // The draft last: a question's own mount-time default (a slider's) has
    // already landed in `a` and in `seededKeys` by now, and must not replace
    // what was answered, nor leave a moved slider counted as untouched.
    // Decided per STEP, not per answer key: `seededKeys` holds step keys, and a
    // `name` step stores its answer under its subfields (`firstname`, ...), never
    // under its own key. Walking the answer keys would leave a prefilled name
    // that the person then edited stuck as seeded after the reload.
    if (draft) {
      const seeded = new Set(draft.seeded ?? []);
      for (const step of engineConfig.steps) {
        if (step.type === 'message') continue;
        if (!nameFields(step).some((f) => f in restored)) continue;
        if (seeded.has(step.key)) seededKeys.current.add(step.key);
        else seededKeys.current.delete(step.key);
      }
    }
    if (Object.keys(seed).length > 0 || Object.keys(restored).length > 0) {
      setAnswers((a) => ({ ...seed, ...a, ...restored }));
    }
    if (draft?.started) {
      // The `start` of this session already went out before the reload, and
      // the check above Submit was armed by that first answer.
      startTracked.current = true;
      gateRef.current.arm();
    }
    setDraftReady(true);
  }, []);

  // Keep the response in progress for a reload (see `AnswerDraft`). Only while
  // the page is the form: past a confirmed complete the draft is released
  // with the session id and must not come back.
  useEffect(() => {
    if (!resume || !draftReady || !sessionId || phase !== 'form') return;
    saveAnswerDraft(sessionKey, {
      sessionId,
      answers,
      seeded: [...seededKeys.current],
      ...(startTracked.current ? { started: true } : {}),
    });
  }, [resume, draftReady, sessionKey, sessionId, answers, phase]);
  useEffect(() => {
    if (!sessionId || viewTracked.current) return;
    viewTracked.current = true;
    track('view');
  }, [sessionId, track]);

  const finalize = useCallback(
    async (finalAnswers: Answers) => {
      if (dryRun) {
        // The builder preview (see `dryRun`): the ending, scored here, at once.
        ++finalizeRun.current;
        markSending(false);
        setDone({ score: computeScore(engineConfig, finalAnswers), outcome: null });
        setPhase('done');
        return;
      }
      // With spam protection on and the footer on the page, the whole submit
      // happens at the button: the check sits right above it, the button reads
      // "Submitting…", and the page stays where the person is. Otherwise (no
      // check, or after a reveal took the page) the submitting screen, as ever.
      const inline = gateRef.current.inlineReady();
      const run = ++finalizeRun.current;
      if (inline) {
        markSending(true);
        setSubmitError(null);
      } else {
        setPhase('submitting');
      }
      // The page it is answered on, asked NOW so that its wait (500 ms at
      // most) runs alongside the human check instead of after it, and asked
      // once: every attempt below, retries included, carries the same visit.
      const visitReady = resolveVisit();
      // Transport-safe with retries: a submit whose INVOCATION fails (network
      // drop, a gateway error while a deploy rolls) used to reject unhandled, stranding the
      // visitor on the "submitting" spinner with the submission silently lost.
      // Retrying is safe — the server dedupes submissions by session.
      // 8s per attempt: worst case ~27s on the spinner, not the old forever.
      // With spam protection on, the human check runs first (see
      // `submitFinal`, shared with the slides layout).
      const res = await submitFinal({
        gate: gateRef.current,
        m,
        send: async (fields) => {
          const resolved = await visitReady;
          return callActionWithRetry(
            () =>
              submitForm(accountCode, slug, {
                sessionId,
                analyticsId,
                data: withData(finalAnswers, resolved),
                ...visitField(resolved),
                // What the respondent SAW, so the confirmation email matches.
                locale: formLocale,
                ...fields,
              }),
            { timeoutMs: 8_000 },
          );
        },
        savePartial: async () => {
          const resolved = await visitReady;
          return callActionWithRetry(
            () =>
              submitForm(accountCode, slug, {
                sessionId,
                analyticsId,
                data: withData(finalAnswers, resolved),
                ...visitField(resolved),
                partial: true,
                locale: formLocale,
              }),
            { timeoutMs: 8_000 },
          );
        },
      });
      // A newer run owns the screen now (see `submitFinal`).
      if ('aborted' in res) {
        if (run === finalizeRun.current) markSending(false);
        return;
      }
      if (!res.ok) {
        // Back to the page with every answer intact and the message next to
        // Submit, which is also how the person tries again.
        markSending(false);
        setSubmitError(res.message);
        setPhase('form');
        return;
      }
      // The submission is now confirmed, so this is a lead. Reported BEFORE the
      // await below, for the same reason the slides layout does it: `fbq` is
      // fire-and-forget, a zero-delay redirect ending assigns `window.location`
      // a few lines down and cancels the pixel's in-flight request, and the
      // `submit` event right after is already awaited to survive exactly that.
      // That existing wait is the pixel's way out, so nothing new is timed.
      reportLeadConversion({ sessionKey, sessionId });
      // One confirmed complete is one response: the next load in this tab
      // starts another (see `releaseSessionId`).
      releaseSessionId(sessionKey);
      // Await the `submit` funnel event (best-effort) BEFORE any outcome
      // redirect — a fire-and-forget request would be aborted by the immediate
      // window.location navigation (same pattern as the slides layout).
      if (sessionId) {
        await callAction(() =>
          recordEvent(accountCode, slug, {
            sessionId,
            type: 'submit',
            stepIndex: null,
          }),
        );
      }
      // The campaign the submit carried, for the redirect below and the ones
      // that fire later (deferred, post-booking) when the form forwards UTMs.
      redirectUtm.current = mergeHostUtm(utmRef.current, (await visitReady)?.hostUtm);
      const score = res.score ?? 0;
      const outcome = resolveOutcome(engineConfig, score, finalAnswers);
      if (outcome?.booking) {
        setDone({ score, outcome: res.outcome ?? null }); // pre-arm the done screen
        setBooking({ outcome, score });
        setPhase('booking');
        return;
      }
      const ending = resolveEnding(engineConfig, outcome, finalAnswers, {
        embedded: isEmbeddedRender(),
        utm: redirectUtm.current,
      });
      if (ending.redirectUrl) {
        if (isSafeHttpUrl(ending.redirectUrl)) {
          if (ending.redirectDelayMs > 0) {
            setDone({ score, outcome: res.outcome ?? null });
            setPhase('done');
            return;
          }
          navigateTop(stitchRedirect(ending.redirectUrl, analyticsId));
          return;
        }
        console.warn('[forms] ignored non-http(s) redirectUrl');
      }
      setDone({ score, outcome: res.outcome ?? null });
      setPhase('done');
    },
    [accountCode, slug, sessionKey, sessionId, analyticsId, engineConfig, markSending, resolveVisit, dryRun],
  );
  const finalizeRef = useRef(finalize);
  finalizeRef.current = finalize;

  // Deferred redirect (V5-B1): show the thank-you for N ms, then leave.
  useEffect(() => {
    // The builder preview never leaves: its frame is same-origin, so a
    // redirect there would take the whole builder page with it.
    if (dryRun || phase !== 'done' || !done || redirected.current) return;
    const outcome = resolveOutcome(engineConfig, done.score, answersRef.current);
    const ending = resolveEnding(engineConfig, outcome, answersRef.current, {
      embedded: isEmbeddedRender(),
      utm: redirectUtm.current,
    });
    if (!ending.redirectUrl || ending.redirectDelayMs <= 0) return;
    if (!isSafeHttpUrl(ending.redirectUrl)) return;
    const url = ending.redirectUrl;
    const timer = setTimeout(() => {
      redirected.current = true;
      navigateTop(stitchRedirect(url, analyticsId));
    }, ending.redirectDelayMs);
    return () => clearTimeout(timer);
  }, [phase, done, engineConfig, analyticsId, dryRun]);

  // Pre-warm the booking embed while the interstitial plays (reveal.prewarm).
  useEffect(() => {
    if (phase !== 'reveal') return;
    if (!pendingReveal?.prewarm) return;
    const a = answersRef.current;
    const pending = resolveOutcome(engineConfig, computeScore(engineConfig, a), a);
    if (pending?.booking) warmBookingEmbed(pending.booking.provider, pending.booking.url);
  }, [phase, pendingReveal?.prewarm, engineConfig]);

  /**
   * A question first holds a valid answer → `step_complete` (once), and the
   * threshold question → `partial_submit` + the partial save. Called with the
   * NEXT answers (state updates are async) from instant inputs on change and
   * from free-text inputs on blur.
   */
  const markCompleteIfValid = useCallback(
    (step: FormStep, nextAnswers: Answers) => {
      if (step.type === 'message' || step.type === 'reveal') return;
      if (!hasContent(step, nextAnswers)) return;
      if (!validateAnswerCode(step, nextAnswers[step.key], nextAnswers).ok) return;
      const idx = runtimeSteps(engineConfig, nextAnswers).findIndex((s) => s.key === step.key);
      if (!completeSent.current.has(step.key)) {
        completeSent.current.add(step.key);
        track('step_complete', idx >= 0 ? idx : undefined, step.key);
      }
      if (thresholdKey && step.key === thresholdKey && !partialSent.current) {
        partialSent.current = true;
        track('partial_submit', idx >= 0 ? idx : undefined, step.key);
        // With the page it is answered on (fire-and-forget like the save).
        void resolveVisit().then((resolved) =>
          callActionWithRetry(() =>
            submitForm(accountCode, slug, {
              sessionId,
              analyticsId,
              data: withData(nextAnswers, resolved),
              ...visitField(resolved),
              partial: true,
              locale: formLocale,
            }),
          ),
        );
      }
    },
    [engineConfig, thresholdKey, accountCode, slug, sessionId, analyticsId, track, resolveVisit],
  );

  /** Every answer mutation funnels through here: start signal + error clearing. */
  function setAnswer(step: FormStep, key: string, value: AnswerValue, instant: boolean) {
    // What is being submitted is what the page shows: no edits mid-submit.
    if (sendingRef.current) return;
    seededKeys.current.delete(step.key); // a real interaction "claims" the answer
    if (!startTracked.current) {
      startTracked.current = true;
      track('start');
      // The first answer arms the check above Submit, which then loads only
      // once the footer is on screen: a visitor who only looks, or never
      // scrolls to the end, never reaches the challenge provider.
      gateRef.current.arm();
    }
    const next = withAnswer(answersRef.current, key, value);
    // Keep the ref fresh SYNCHRONOUSLY: a blur handler can run before React
    // re-renders (where the ref is normally reassigned), and it must validate
    // the value just typed, not the previous one.
    answersRef.current = next;
    setAnswers(next);
    setSubmitError(null);
    setErrors((e) => {
      if (!(step.key in e)) return e;
      const rest = { ...e };
      delete rest[step.key];
      return rest;
    });
    // Instant inputs (choice/dropdown/slider) complete on selection; free-text
    // inputs complete on blur so a half-typed value never fires the event.
    if (instant) markCompleteIfValid(step, next);
  }

  /** Blur leaves a question: validate it if it holds content or already errored. */
  function onQuestionBlur(step: FormStep, e: React.FocusEvent<HTMLDivElement>) {
    // Moving focus WITHIN the question (name's two fields) is not leaving it.
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    if (step.type === 'message' || step.type === 'reveal' || step.type === 'scheduler') return;
    // Commit point: a url step stores its canonical value (scheme included)
    // before it is validated, so the ref, the partial save and the CRM all see
    // the same shape. Identity for every other type.
    const canonical = canonicalizeAnswer(step, answersRef.current[step.key]);
    if (canonical !== answersRef.current[step.key]) {
      answersRef.current = { ...answersRef.current, [step.key]: canonical };
      setAnswers(answersRef.current);
    }
    const a = answersRef.current;
    if (hasContent(step, a) || errors[step.key]) {
      const check = validateAnswerCode(step, a[step.key], a);
      setErrors((prev) => {
        const rest = { ...prev };
        if (check.ok) delete rest[step.key];
        else rest[step.key] = check.code;
        return rest;
      });
      if (check.ok) markCompleteIfValid(step, a);
    }
  }

  // A booking on a SCHEDULER step: record the meeting (best-effort), make the
  // booked slot this step's answer. No advancing here — submission is still the
  // respondent's explicit Submit at the end of the page.
  const handleSchedulerBooked = useCallback(
    async (schedStep: FormStep, details: BookingScheduledDetails) => {
      if (schedulerBooked.current.has(schedStep.key)) return;
      schedulerBooked.current.add(schedStep.key);
      // ONE transport-safe attempt, fire-and-forget (see handleBooked: the
      // record INSERT is not idempotent). No navigation to protect here — the
      // submission is the respondent's explicit Submit later — so the answer
      // lands immediately instead of blocking the page on the round-trip.
      void callAction(() =>
        recordBooking(accountCode, slug, {
          sessionId,
          provider: details.provider,
          ...(details.eventUri ? { eventUri: details.eventUri } : {}),
          ...(details.inviteeUri ? { inviteeUri: details.inviteeUri } : {}),
          ...(details.bookingUid ? { bookingUid: details.bookingUid } : {}),
          ...(details.startTime ? { startTime: details.startTime } : {}),
        }),
      ).then((rec) => {
        if (isTransportError(rec)) console.warn('[forms] scheduler booking record failed');
      });
      setAnswer(schedStep, schedStep.key, details.startTime ?? 'booked', true);
    },
    [accountCode, slug, sessionId],
  );

  // Report the post-submit outcome booking, THEN redirect/finish (same as slides).
  const handleBooked = useCallback(
    async (details: BookingScheduledDetails) => {
      if (bookedRef.current) return;
      bookedRef.current = true;
      const outcome = booking?.outcome ?? null;
      // ONE transport-safe attempt, no retries: recording a booking is a plain
      // INSERT server-side (no session dedupe like submissions have), and a
      // timed-out attempt may still land — a retry would then write duplicate
      // booking_events and duplicate CRM notes. A failure no longer strands the
      // visitor: they continue to the done screen/redirect regardless.
      const rec = await callAction(() =>
        recordBooking(accountCode, slug, {
          sessionId,
          provider: details.provider,
          ...(details.eventUri ? { eventUri: details.eventUri } : {}),
          ...(details.inviteeUri ? { inviteeUri: details.inviteeUri } : {}),
          ...(details.bookingUid ? { bookingUid: details.bookingUid } : {}),
          ...(details.startTime ? { startTime: details.startTime } : {}),
        }),
      );
      if (isTransportError(rec)) console.warn('[forms] post-submit booking record failed');
      const redirectUrl = outcome?.redirectUrl
        ? redirectUrlFor(
            outcome.redirectUrl,
            answersRef.current,
            isEmbeddedRender(),
            forwardedUtm(engineConfig, redirectUtm.current),
          )
        : null;
      if (redirectUrl && isSafeHttpUrl(redirectUrl)) {
        navigateTop(stitchRedirect(redirectUrl, analyticsId));
        return;
      }
      setPhase('done'); // `done` state was set in finalize
    },
    [accountCode, slug, sessionId, analyticsId, booking, engineConfig],
  );

  /** Submit the whole page: validate the walk, scroll to the first error. */
  async function submitAll() {
    if (sendingRef.current) return;
    // Commit point: canonicalize every answer (url steps gain their scheme)
    // before the walk is validated, so a value typed and submitted without a
    // blur still lands in its stored shape.
    let canonicalized = false;
    const draft: Answers = { ...answersRef.current };
    for (const s of walk) {
      const canonical = canonicalizeAnswer(s, draft[s.key]);
      if (canonical !== draft[s.key]) {
        draft[s.key] = canonical;
        canonicalized = true;
      }
    }
    if (canonicalized) {
      answersRef.current = draft;
      setAnswers(draft);
    }
    const a = answersRef.current;
    const errs: Record<string, string> = {};
    let firstBad: string | null = null;
    for (const s of walk) {
      if (s.type === 'message' || s.type === 'reveal') continue;
      const check = validateAnswerCode(s, a[s.key], a);
      if (!check.ok) {
        errs[s.key] = check.code;
        firstBad = firstBad ?? s.key;
      }
    }
    setErrors(errs);
    if (firstBad) {
      setSubmitError(m.verticalErrors);
      document
        .querySelector(`[data-vf-step="${CSS.escape(firstBad)}"]`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setSubmitError(null);
    // Every valid answer is now definitively complete — sweep the walk so a
    // question the respondent filled but never blurred (typed then hit Submit)
    // still records its step_complete / partial_submit before the submission.
    for (const s of walk) markCompleteIfValid(s, a);
    if (pendingReveal && pendingReveal.enabled !== false) {
      // The reveal takes the page before the submit, so the check runs HERE
      // first, above Submit (a checkbox, if one is needed, where the person
      // is looking), and its token waits for the submit after the reveal. A
      // check that cannot finish here gets its second chance on the
      // submitting screen after the reveal.
      if (gateRef.current.inlineReady()) {
        markSending(true);
        const held = await gateRef.current.hold();
        markSending(false);
        if (captchaAborted(held)) return;
      }
      setPhase('reveal');
      return;
    }
    await finalize(a);
  }

  const onRevealComplete = useCallback(() => {
    void finalizeRef.current(answersRef.current);
  }, []);

  // --- Screens --------------------------------------------------------------

  if (phase === 'done' && done) {
    const outcome = resolveOutcome(engineConfig, done.score, answersRef.current);
    const ending = resolveEnding(engineConfig, outcome);
    return (
      <DoneScreen
        ending={ending}
        answers={answersRef.current}
        m={m}
        accountCode={accountCode}
        cover={chrome}
        design={design}
        showAttribution={showAttribution}
      />
    );
  }

  if (phase === 'booking' && booking?.outcome.booking) {
    return (
      <PhaseShell className="pf pf--booking-page" design={design} cover={chrome}>
        <BookingScreen
          booking={booking.outcome.booking}
          answers={answersRef.current}
          sessionId={sessionId}
          locale={locale}
          utm={campaign}
          onBooked={(details) => void handleBooked(details)}
        />
      </PhaseShell>
    );
  }

  if (phase === 'reveal') {
    return (
      <PhaseShell
        className="pf pf--reveal"
        design={design}
        role="status"
        aria-live="polite"
        cover={chrome}
        {...revealShellProps(pendingReveal)}
      >
        <RevealScreen
          reveal={pendingReveal ?? { enabled: true }}
          answers={answers}
          messages={revealMessages}
          logo={design.design.showHeader ? logos.form : null}
          name={name}
          onComplete={onRevealComplete}
        >
          <ClientLogosMarquee logos={revealLogos} label={m.trustedBy} />
        </RevealScreen>
      </PhaseShell>
    );
  }

  if (phase === 'submitting') {
    // The human check shows here when it needs the person (or always, in
    // strict mode, where the widget itself is the progress indicator). A
    // token already won above Submit leaves no widget here: the spinner.
    const showSpinner = !gate.interactive && !(gate.strict && gate.widget);
    return (
      <PhaseShell
        className="pf pf--reveal"
        design={design}
        role="status"
        aria-live="polite"
        cover={chrome}
      >
        {/* Same markup as the reveal, by hand — see the note on the slides
            layout's copy of this screen. The logo has to be here too or it
            blinks out at the reveal → submitting handover. */}
        <div className="pf-reveal__inner">
          {design.design.showHeader && logos.form ? (
            <div className="pf-reveal__brand">
              <FormLogo src={logos.form} name={name} fallback="none" />
            </div>
          ) : null}
          {showSpinner ? <div className="pf-reveal__spinner" aria-hidden="true" /> : null}
          <p className="pf-reveal__subtitle">{gate.interactive ? m.captcha.prompt : m.submitting}</p>
          {gate.widget}
        </div>
      </PhaseShell>
    );
  }

  const headerLogo = coverScreen ? logos.cover : logos.form;
  const total = answerable.length;

  const renderQuestion = (step: FormStep) => (
    <VerticalQuestion
      key={step.key}
      step={step}
      index={steps.findIndex((s) => s.key === step.key)}
      error={errors[step.key] ? err(errors[step.key] as string) : null}
      stepViewSent={stepViewSent}
      track={track}
      onBlur={(e) => onQuestionBlur(step, e)}
    >
      {step.type === 'scheduler' ? (
        <SchedulerQuestion
          step={step}
          config={config}
          answers={answers}
          sessionId={sessionId}
          locale={locale}
          utm={campaign}
          unconfiguredLabel={m.schedulerUnconfigured}
          onBooked={(details) => void handleSchedulerBooked(step, details)}
        />
      ) : (
        <StepInput
          step={step}
          value={answers[step.key]}
          answers={answers}
          autoFocus={false}
          // No question takes focus on load, the phone included: on a page
          // (and in an embed) it would scroll the host to the field.
          phoneAutoFocus={false}
          showFieldLabels
          // Mount-time seeding (slider default) is not an interaction:
          // write the answer silently — no start/complete events, no
          // progress tick, no terminal cut (seededKeys).
          onSeed={(v: AnswerValue) => {
            seededKeys.current.add(step.key);
            setAnswers((a) => ({ ...a, [step.key]: v }));
          }}
          onChange={(v: AnswerValue) =>
            setAnswer(
              step,
              step.key,
              v,
              step.type === 'slider' || step.type === 'multiple_choice' || step.type === 'checkbox',
            )
          }
          onFieldChange={(field, v) => setAnswer(step, field, v, false)}
          onSelect={(v) => setAnswer(step, step.key, v, true)}
          dropdownPlaceholder={m.dropdownPlaceholder}
          dropdownEmpty={m.dropdownEmpty}
          locale={locale}
          onRequestUpload={requestUploadTicket}
          uploadMaxMb={uploadMaxMb}
          showRequiredMark={step.required === true}
          invalid={Boolean(errors[step.key])}
        />
      )}
    </VerticalQuestion>
  );

  return (
    <div
      ref={pageRef}
      className="pf pf--vertical"
      {...design.attrs}
      // Only the form phase of this layout reads density, and only `compact`
      // adds the attribute, so every other form keeps its markup.
      data-pf-density={design.design.density === 'compact' ? 'compact' : undefined}
      style={design.style}
    >
      {/* An author-supplied face has to be declared in the document. This root
          is not a PhaseShell, so it declares its own. */}
      {design.fontFace ? <style>{design.fontFace}</style> : null}
      {/* Banner + progress share ONE sticky group so they never fight for the
          viewport top; the banner's own sticky is neutralized on this layout. */}
      <div className="pf-v__sticky">
        {/* This page is simultaneously the cover and the form, so a
            'cover'-scoped banner belongs here — but only when the hero is
            actually rendered. With the cover switched off there is no cover on
            the page, so 'cover' scope has nothing to attach to and only 'form'
            shows, exactly as in the slides layout. The post-submit phases defer
            to the scope via the shared shell. */}
        {showBanner(chrome, coverScreen != null) ? (
          <div className="pf__banner" {...bannerChromeProps(chrome)}>
            {chrome?.bannerText}
          </div>
        ) : null}
        {/* `progressStyle: 'none'` drops the whole strip, label included. The
            other styles have no one-page version: they all draw the bar. */}
        {total > 0 && design.design.progressStyle !== 'none' ? (
          <div className="pf-v__progressbar">
            <div className="pf-progress" aria-hidden="true">
              <div className="pf-progress__track">
                <div
                  className="pf-progress__fill"
                  style={{ width: `${total > 0 ? Math.round((answeredCount / total) * 100) : 0}%` }}
                />
              </div>
            </div>
            <span className="pf-v__progress-label" aria-live="polite">
              {t(m.verticalProgress, { answered: answeredCount, total })}
            </span>
          </div>
        ) : null}
      </div>

      <div className="pf__main">
        <div className="pf-v__page">
          {design.design.showHeader ? (
            <header className="pf-v__header">
              <FormLogo src={headerLogo} name={name} />
            </header>
          ) : null}

          {coverScreen ? (
            <section className="pf-v__hero pf-animate">
              {coverScreen.eyebrow || coverScreen.badge ? (
                <p className="pf__badge">{coverScreen.eyebrow ?? coverScreen.badge}</p>
              ) : null}
              <h1 className="pf__title">{coverScreen.headline ?? name}</h1>
              {coverScreen.subheadline ? <p className="pf__subheadline">{coverScreen.subheadline}</p> : null}
              {coverScreen.trustBadge ? <p className="pf__trust">{coverScreen.trustBadge}</p> : null}
              <ClientLogosMarquee logos={heroLogos} label={m.trustedBy} />
            </section>
          ) : null}

          {questions.length === 0 ? (
            <p className="pf__helper">{m.noSteps}</p>
          ) : (
            // Rows over the LIVE walk (after logic): a pair whose partner is
            // hidden by logic falls back to full width, and two halves with a
            // hidden question between them pair up. A row of one is today's
            // bare <section>, so a form with no half steps keeps its markup.
            onePageRows(questions).map((row) => {
              const members = row.map((i) => questions[i]!);
              if (members.length === 1) return renderQuestion(members[0]!);
              return (
                <div key={`row:${members[0]!.key}`} className="pf-v__row">
                  {members.map(renderQuestion)}
                </div>
              );
            })
          )}

          {/* Strict mode's hidden field (spam protection); nothing otherwise. */}
          {gate.honeypot}

          {questions.length > 0 ? (
            <div className="pf-v__footer">
              {submitError ? (
                <p className="pf__error" role="alert">
                  {submitError}
                </p>
              ) : null}
              {/* Spam protection's check, right above Submit; nothing otherwise. */}
              {gate.inline}
              <button
                type="button"
                className="pf__btn"
                onClick={() => void submitAll()}
                disabled={sending}
                aria-busy={sending || undefined}
              >
                {sending ? m.submitting : labels.submit}
              </button>
            </div>
          ) : null}

          {/* In-flow page footer, at the end of the column — deliberately NOT
              sticky on this layout: the page reads as a document, and a pinned
              pill would trail the respondent past every question. */}
          <MadeWithBadge locale={locale} accountCode={accountCode} show={showAttribution} />
        </div>
      </div>
    </div>
  );
}

/**
 * One question block: heading, helper, the input, its inline error — and the
 * once-per-step `step_view` fired when the block first enters the viewport.
 */
function VerticalQuestion({
  step,
  index,
  error,
  stepViewSent,
  track,
  onBlur,
  children,
}: {
  step: FormStep;
  index: number;
  error: string | null;
  stepViewSent: React.MutableRefObject<Set<string>>;
  track: (type: string, stepIndex?: number, stepKey?: string) => void;
  onBlur: (e: React.FocusEvent<HTMLDivElement>) => void;
  children: React.ReactNode;
}) {
  const ref = useFirstVisible(() => {
    if (stepViewSent.current.has(step.key)) return;
    stepViewSent.current.add(step.key);
    track('step_view', index >= 0 ? index : undefined, step.key);
  });
  // A name step with its own field labels: each input shows its label, so the
  // title stays only as the group's accessible name (StepInput paints them).
  const labelled = nameFieldLabels(step) !== null;

  return (
    <section
      ref={ref}
      className={`pf-v__question${labelled ? ' pf-v__question--labelled' : ''}${error ? ' pf-v__question--error' : ''}`}
      data-vf-step={step.key}
      onBlur={onBlur}
    >
      {/* A checkbox's text sits beside its box (StepInput paints it): no title. */}
      {step.type === 'checkbox' ? null : (
        <div className="pf__question-wrap">
          <h2 className={labelled ? 'pf__question sr-only' : 'pf__question'}>
            {step.question ?? step.key}
            {step.required && step.type !== 'message' ? (
              <span aria-hidden className="pf-v__required">
                *
              </span>
            ) : null}
          </h2>
          {step.helper && step.type !== 'message' ? <p className="pf__helper">{step.helper}</p> : null}
        </div>
      )}
      <div className="pf__fields">
        {children}
        {error ? (
          <p className="pf__error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </section>
  );
}

/**
 * A scheduler step inline on the page. The provider iframe is heavy, so it
 * mounts lazily as the block approaches the viewport; until then a quiet
 * placeholder holds the layout. Booking answers the step (no auto-advance).
 */
function SchedulerQuestion({
  step,
  config,
  answers,
  sessionId,
  locale,
  utm,
  unconfiguredLabel,
  onBooked,
}: {
  step: FormStep;
  config: FormConfig;
  answers: Answers;
  sessionId: string;
  locale: string;
  /** The visitor's campaign, for the booking page (see `useCampaignUtm`). */
  utm: Record<string, string>;
  unconfiguredLabel: string;
  onBooked: (details: BookingScheduledDetails) => void;
}) {
  const schedPrefill = resolveSchedulerPrefill(
    answers,
    step.scheduler?.prefillMap,
    config.steps as FormStep[],
    // The map's keys are the PROVIDER's field ids, and the two providers name
    // them differently (dCal by field name, Calendly positionally), so the
    // resolver cannot tell a custom question from a built-in without this.
    step.scheduler?.provider ?? 'calendly',
  );
  const booking = step.scheduler
    ? schedulerToBooking(step.scheduler, schedPrefill.customAnswers)
    : null;
  if (!booking) {
    return (
      <p className="pf__error" role="alert" data-testid="scheduler-unconfigured">
        {unconfiguredLabel}
      </p>
    );
  }
  return (
    <NearViewport placeholder={<div className="pf-v__embed-placeholder" aria-hidden="true" />}>
      <BookingScreen
        booking={booking}
        answers={schedPrefill.answers}
        extraCustomAnswers={schedPrefill.customAnswers}
        sessionId={sessionId}
        locale={locale}
        utm={utm}
        hideHeader
        onBooked={onBooked}
      />
    </NearViewport>
  );
}

/** What can take focus inside a question, in document order. */
const FOCUSABLE = 'input, textarea, select, button, [tabindex]:not([tabindex="-1"])';

/** `CSS.escape`, or a minimal stand-in where the environment has none. */
function cssEscape(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value);
  return value.replace(/["\\]/g, '\\$&');
}

/**
 * Keeps the respondent's caret when logic re-pairs the rows. A row of one is a
 * bare section and a row of two wraps its sections in `.pf-v__row`; React does
 * not move a child between parents, so a question that joins or leaves a pair
 * remounts, and the input being typed in loses focus. The markup must stay as
 * it is (a form with no half steps keeps its legacy DOM), so instead the last
 * focused control is remembered (the element, its question, its position among
 * the question's focusables, its selection) and restored only when that very
 * element left the document, i.e. it really remounted.
 *
 * A press anywhere outside that control forgets it: Safari and iOS do not focus
 * a tapped `<button>` (choice options are buttons), so focus sits on the body
 * after a tap, and a tap that reveals a question must never send the caret
 * (and the phone keyboard) back to the field typed in before.
 *
 * Returns the ref for the page root; lookups stay inside it.
 */
function useKeepFocusAcrossRows(questions: readonly FormStep[]) {
  const rowsKey = useMemo(
    () => onePageRows(questions).map((row) => row.map((i) => questions[i]!.key).join('+')).join('|'),
    [questions],
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const last = useRef<{
    el: HTMLElement;
    step: string;
    index: number;
    start: number | null;
    end: number | null;
  } | null>(null);

  useEffect(() => {
    const remember = (e: Event) => {
      const target = e.target as HTMLElement | null;
      const root = rootRef.current;
      if (!target || !root || !root.contains(target)) return;
      const section = target.closest?.<HTMLElement>('[data-vf-step]');
      if (!section) return;
      const index = [...section.querySelectorAll<HTMLElement>(FOCUSABLE)].indexOf(target);
      if (index < 0) return;
      let start: number | null = null;
      let end: number | null = null;
      try {
        start = (target as HTMLInputElement).selectionStart ?? null;
        end = (target as HTMLInputElement).selectionEnd ?? null;
      } catch {
        // Inputs like email and number throw on selection reads.
      }
      last.current = { el: target, step: section.dataset.vfStep!, index, start, end };
    };
    const forget = (e: Event) => {
      const saved = last.current;
      if (saved && !saved.el.contains(e.target as Node | null)) last.current = null;
    };
    // Focus that moves to ANOTHER element means the respondent moved on. A
    // remount fires no focusout with a destination, so it never forgets then.
    const forgetOnLeave = (e: FocusEvent) => {
      const saved = last.current;
      const next = e.relatedTarget as Node | null;
      if (saved && next && !saved.el.contains(next)) last.current = null;
    };
    document.addEventListener('focusin', remember);
    document.addEventListener('input', remember, true);
    document.addEventListener('keyup', remember, true);
    document.addEventListener('pointerdown', forget, true);
    // A click with no pointer events before it (VoiceOver, Switch Control,
    // `element.click()`): capture runs before React's handler, so the option's
    // re-render already finds nothing to restore.
    document.addEventListener('click', forget, true);
    document.addEventListener('focusout', forgetOnLeave, true);
    return () => {
      document.removeEventListener('focusin', remember);
      document.removeEventListener('input', remember, true);
      document.removeEventListener('keyup', remember, true);
      document.removeEventListener('pointerdown', forget, true);
      document.removeEventListener('click', forget, true);
      document.removeEventListener('focusout', forgetOnLeave, true);
    };
  }, []);

  useLayoutEffect(() => {
    const saved = last.current;
    const root = rootRef.current;
    // Only a control that really remounted: one still in the document kept
    // its own focus, or the respondent moved on from it.
    if (!saved || !root || saved.el.isConnected) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const section = root.querySelector<HTMLElement>(`[data-vf-step="${cssEscape(saved.step)}"]`);
    const target = section?.querySelectorAll<HTMLElement>(FOCUSABLE)[saved.index];
    if (!target) return;
    target.focus({ preventScroll: true });
    if (saved.start != null && saved.end != null) {
      try {
        (target as HTMLInputElement).setSelectionRange(saved.start, saved.end);
      } catch {
        // Not a text control with a selection.
      }
    }
  }, [rowsKey]);

  return rootRef;
}
