'use client';

/**
 * The public form experience — a mobile-first, one-question-per-screen flow
 * driven entirely by `@quill/engine` (visibleSteps/runtimeSteps/validate/score/
 * outcome), so the client and server agree on flow, score, and outcome. It walks
 * the engine's ordered visible steps, records the funnel event stream, persists a
 * partial submission past the lead-capture threshold and a complete one at the
 * end, then resolves the outcome bucket to a redirect or a thank-you screen.
 *
 * User-visible copy comes from the form CONFIG (localizable per form); only the
 * renderer chrome (buttons, errors, thank-you) is i18n'd via @quill/shared.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  runtimeSteps,
  runtimeScreens,
  screenIds,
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
  isMultiSelect,
  isSafeHttpUrl,
  showClientLogosOn,
  resolveFormLogos,
  type Answers,
  type AnswerValue,
  type FormStep,
  type FormOutcome,
} from '@quill/engine';
import { getMessages, resolveFormLabels } from '@quill/shared';
import type { FormConfig, PublicCaptcha } from '@quill/types';
import { formDesignProps } from '@/lib/form-design';
import { FormLogo } from '@/components/public/form-logo';
import { FormProgress } from '@/components/public/form-progress';
import { ClientLogosMarquee } from '@/components/public/client-logos-marquee';
import { StepInput } from '@/components/public/step-input';
import { StepDescription } from '@/components/public/rich-text';
import { BookingScreen } from '@/components/public/booking-screen';
import { RevealScreen, revealShellProps } from '@/components/public/reveal-screen';
import { MadeWithBadge } from '@/components/made-with-badge';
import { warmBookingEmbed, type BookingScheduledDetails } from '@/lib/booking-embed';
import { useCalendlyPreload } from '@/lib/calendly-preload';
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
  recordEvents,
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
  sameCampaign,
  captureUtm,
  answerError,
  captureDefaults,
  withAnswer,
  capturePrefill,
  schedulerToBooking,
  preloadableCalendlyKeys,
  PhaseShell,
  DoneScreen,
  mergeHostUtm,
  useHostVisit,
  visitField,
  type VisitCapture,
} from './renderer-shared';
import { eventBatches } from './event-batches';
import './public-form.css';

type Phase = 'cover' | 'steps' | 'reveal' | 'submitting' | 'booking' | 'done';

type EngineConfig = Parameters<typeof runtimeSteps>[0];

/**
 * The runtime index the screen holding step `at` starts on: a start position
 * inside a screen of several questions opens the whole screen. On a form
 * without screens every step is its own screen and this returns `at` as is,
 * out of range included (the clamp in the renderer handles that, as ever).
 */
function screenStartOf(config: EngineConfig, at: number): number {
  let start = 0;
  for (const screen of runtimeScreens(config, {})) {
    if (at < start + screen.length) return start;
    start += screen.length;
  }
  return at;
}

/** A field someone types into or slides (never the phone's country search). */
const FIELD = 'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]), textarea';

/**
 * Where a question takes focus: each of its fields (a name has two), or, for a
 * choice, the option picked (else the first). Where Enter moves on to, and
 * where an error sends focus.
 */
function questionControls(block: Element): HTMLElement[] {
  const fields = [...block.querySelectorAll<HTMLElement>(FIELD)].filter(
    (el) => !el.closest('.pf-phone__panel') && !(el as HTMLInputElement).disabled,
  );
  if (fields.length > 0) return fields;
  const options = [...block.querySelectorAll<HTMLElement>('button[role="radio"], button[role="checkbox"]')];
  const pick = options.find((o) => o.getAttribute('aria-checked') === 'true') ?? options[0];
  return pick ? [pick] : [];
}

/** Every question's controls on a screen, in order. */
function screenControls(root: Element): HTMLElement[] {
  return [...root.querySelectorAll('[data-pf-step]')].flatMap(questionControls);
}

/**
 * A question's id-safe handle for `aria-labelledby`/`aria-describedby`. Not
 * `useId`: a hook in the renderer would renumber every id its children draw,
 * and the markup of forms without screens is pinned byte for byte.
 */
const memberId = (key: string, part: 'q' | 'e') => `pf-s-${key.replace(/\s+/g, '_')}-${part}`;

/** Clear every question's error, keeping the state as is when there is none. */
const noErrors = (e: Record<string, string>) => (Object.keys(e).length > 0 ? {} : e);

export function FormRenderer({
  accountCode,
  slug,
  name,
  config,
  locale = 'en',
  uploadMaxMb,
  captcha,
  visitCapture,
  startAt,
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
   * never does, so a preview never loads, renders or runs a check.
   */
  captcha?: PublicCaptcha;
  /**
   * Ask the page this form is answered on for its URL, title and HubSpot
   * cookie, and send them with each submit (#199). Only the public page
   * passes it; the builder preview never does, so a preview asks no one.
   */
  visitCapture?: VisitCapture;
  /**
   * Start-position hint: a runtime step index, or `'cover'` for the default
   * entry (cover when it exists, else the first step). The builder preview
   * navigates by remounting with this — it is read ONLY at mount, and the
   * renderer stays preview-agnostic otherwise. Absent = today's behavior.
   */
  startAt?: number | 'cover';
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
  // Boot the form's Calendly embeds hidden while the visitor answers, so the
  // one they reach is already painted instead of starting cold
  // (lib/calendly-preload). Keyed on content: a re-render changes nothing.
  const calendlyPreloadKeys = useMemo(
    () => preloadableCalendlyKeys({ steps: config.steps as FormStep[], outcomes: config.outcomes }),
    [config.steps, config.outcomes],
  );
  useCalendlyPreload(calendlyPreloadKeys, sessionId);
  // The page this form is answered on, asked once per submit (inert without
  // `visitCapture`).
  // The visitor's campaign for the booking page: the same set the submission carries.
  const { utm: campaign, own: ownUtm, record: recordCampaign, learnHost } = useCampaignUtm();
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
  // The cover SCREEN: null when switched off, which is what gates the `cover`
  // phase, the Start CTA and the back-to-cover step.
  const coverScreen = config.cover && config.cover.enabled !== false ? config.cover : null;
  // Both logos, resolved once. Like the banner below, the LOGO is not part of
  // the cover screen either: reading it off the gated value above meant that
  // switching the cover off silently dropped the author's logo everywhere and
  // fell back to whatever the brand kit had once snapshotted into the form.
  const logos = resolveFormLogos(config);
  // The banner is page CHROME, not part of the cover screen — `bannerScope:
  // 'form'` exists precisely to pin it above the steps. Reading it off the
  // gated value above made it unreachable whenever the cover was switched off,
  // even though `showBanner` handles that case, and it disagreed with the
  // builder preview (which reads `config.cover` directly).
  const chrome = config.cover ?? null;
  // The marquee's logos, and the two surfaces that may show them. Resolved off
  // `chrome` rather than the gated cover for the same reason the banner is: a
  // form with no cover screen can still scope its logos to the reveal, and
  // reading the gated value would silently drop them there.
  const marqueeLogos = chrome?.clientLogos ?? config.branding?.clientLogos ?? [];
  const coverLogos = showClientLogosOn(chrome, 'cover') ? marqueeLogos : [];
  const revealLogos = showClientLogosOn(chrome, 'reveal') ? marqueeLogos : [];
  // The interstitial's copy fallbacks, identical at both call sites below — the
  // legacy form-level reveal and a `reveal` STEP render the same screen.
  const revealMessages = {
    headline: m.revealHeadline,
    subtitle: m.revealSubtitle,
    versusYou: m.revealVersusYou,
    versusMatch: m.revealVersusMatch,
    versusStatus: m.revealVersusStatus,
  };

  // `startAt` feeds the INITIALIZERS only — no effect reacts to it changing
  // (the preview remounts by key instead). An out-of-range index is caught by
  // the existing clamp effect below.
  const [phase, setPhase] = useState<Phase>(
    typeof startAt === 'number' ? 'steps' : coverScreen ? 'cover' : 'steps',
  );
  const [answers, setAnswers] = useState<Answers>({});
  // Set once the mount effect has read the reload draft: saving before that
  // would overwrite it with the empty answers of the first render.
  const [draftReady, setDraftReady] = useState(false);
  // The runtime index of the current screen's FIRST step (on a form without
  // screens, simply the current step's).
  const [index, setIndex] = useState(() =>
    typeof startAt === 'number' ? screenStartOf(config as unknown as EngineConfig, startAt) : 0,
  );
  // Bumped by every move to another screen (and only then).
  const [animKey, setAnimKey] = useState(0);
  // Embedded, a new screen starts at the frame's top, wherever the visitor
  // was scrolled: the host is asked to bring it into view. Keyed by the move,
  // not by what the screen holds, so an answer (or the URL prefill filling
  // the form right after it loads) never asks, and neither does the load.
  useAnnounceScreenChange(phase === 'steps' ? `steps:${animKey}` : phase);
  const [error, setError] = useState<string | null>(null);
  // A screen of several questions: each question's error, by step key (the
  // validation code). `error` above is then the one summary for the screen.
  const [errors, setErrors] = useState<Record<string, string>>({});
  // A refused final submit that cannot go back to its step (see `finalize`).
  const [submitFailure, setSubmitFailure] = useState<string | null>(null);
  // The final submit is running on its own step (spam protection's check
  // above the button, then the submit): the button says so and takes no
  // second click or Enter, Back waits, and the answer holds still. Mirrored in
  // a ref for the handlers.
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const markSending = useCallback((on: boolean) => {
    sendingRef.current = on;
    setSending(on);
  }, []);
  const finalizeRun = useRef(0);
  const [done, setDone] = useState<{ score: number; outcome: string | null } | null>(null);
  const [booking, setBooking] = useState<{ outcome: FormOutcome; score: number } | null>(null);

  const utmRef = useRef<Record<string, string>>({});
  // The UTMs this run submitted (form's own, else the landing's), kept for the
  // redirects that fire after `finalize` (deferred, post-booking).
  const redirectUtm = useRef<Record<string, string>>({});
  const redirected = useRef(false); // a deferred redirect fires exactly once
  const viewTracked = useRef(false);
  const startSent = useRef(false); // one `start` per session, whichever path emits it
  const partialSent = useRef(false);
  const advancing = useRef(false);
  const submitAfterReveal = useRef(false);
  const bookedRef = useRef(false); // one booking → one callback + one redirect
  const schedulerBooked = useRef<Set<string>>(new Set()); // one booking per scheduler step
  const lastStepViewKey = useRef<string | null>(null);
  // A screen of several questions: the members already viewed on this visit
  // (a visit is an `animKey`), and the ones the visit opened with (any other
  // member was revealed live by an answer, and fades in on its own).
  const screenViewed = useRef<{ visit: number; keys: Set<string> }>({ visit: -1, keys: new Set() });
  const screenOpened = useRef<{ visit: number; keys: Set<string> }>({ visit: -1, keys: new Set() });
  // …and the members already completed on this visit: a submit the API refused
  // (rate limited, say) is clicked again, and a question counts once per visit.
  const screenCompleted = useRef<{ visit: number; keys: Set<string> }>({ visit: -1, keys: new Set() });
  // A question to focus once its error has rendered.
  const focusInvalid = useRef<string | null>(null);
  const engineConfig = config as unknown as EngineConfig;

  // Deferred redirect (V5-B1): "show the thank-you for N ms, then leave". The
  // screen is already rendered by the time this runs, so the respondent reads
  // the message and the navigation happens under them. Guarded by a ref so a
  // re-render cannot schedule a second one, and the timer is cleared on unmount
  // so leaving early never yanks the page out from under a later screen.
  useEffect(() => {
    // The builder preview never leaves: its frame is same-origin, so a
    // redirect there would take the whole builder page with it.
    if (dryRun || phase !== 'done' || !done || redirected.current) return;
    const outcome = resolveOutcome(engineConfig, done.score, answers);
    const ending = resolveEnding(engineConfig, outcome, answers, {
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
  }, [phase, done, engineConfig, answers, analyticsId, dryRun]);

  // The engine decides the ordered, visible, display-resolved steps.
  const steps = useMemo<FormStep[]>(
    () => runtimeSteps(engineConfig, answers),
    [engineConfig, answers],
  );
  const step = steps[index];
  // The same walk split into screens (several questions on one card). On a
  // form without screens every step is a screen of its own, so each screen
  // below is `[step]`, its position is `index`, and every code path this
  // renderer had before screens is walked unchanged.
  const ids = useMemo(() => screenIds(engineConfig), [engineConfig]);
  const hasScreens = useMemo(() => [...ids.values()].some((id) => id !== null), [ids]);
  const screens = useMemo(() => runtimeScreens(engineConfig, answers), [engineConfig, answers]);
  const starts = useMemo(() => {
    let at = 0;
    return screens.map((s) => {
      const start = at;
      at += s.length;
      return start;
    });
  }, [screens]);
  const screenIdx = screens.findIndex((s, i) => index >= (starts[i] ?? 0) && index < (starts[i] ?? 0) + s.length);
  const screen = screenIdx >= 0 ? screens[screenIdx] : undefined;
  // A screen an author built of several questions: even when logic leaves
  // one of them, it keeps the card (and its button: it never auto-advances).
  const grouped = !!screen?.[0] && (ids.get(screen[0].key) ?? null) !== null;
  const thresholdKey = useMemo(() => partialSubmitKey(engineConfig), [engineConfig]);
  // BACK-COMPAT ONLY: where a LEGACY form-level reveal plays
  // (revealAfterStep → triggersReveal → default-last), null when there is none.
  // The builder no longer authors this shape — it folds an existing one into a
  // real `reveal` step on open (`migrateRevealToStep`) — but a form PUBLISHED
  // before that keeps its stored config until it is re-published, so the
  // interstitial has to keep playing for it. Never remove without a config
  // migration of every published form.
  const revealKey = useMemo(() => revealAfterKey(engineConfig), [engineConfig]);

  // The form's whole look — colors, typeface, shape, layout, motion — resolved
  // once and applied by `PhaseShell`. Nothing here overrides a token the author
  // did not set, so a form with no branding renders exactly as it always did.
  const design = useMemo(() => formDesignProps(config.branding), [config.branding]);

  // Spam protection's human check, shared with the one-page layout. Inert
  // without `captcha`. Read through a ref inside the async flows below.
  const gate = useCaptchaGate(captcha, {
    sessionId,
    locale: formLocale,
    theme: design.themeMode ?? 'dark',
    prompt: m.captcha.prompt,
  });
  const gateRef = useRef(gate);
  gateRef.current = gate;
  // The step the respondent finished on, read when a final submit is refused.
  const stepRef = useRef<FormStep | undefined>(undefined);
  stepRef.current = step;

  const err = (code: string, step: FormStep) => answerError(m, code, step);

  const track = useCallback(
    // `stepIndex` is the position in THIS session's runtimeSteps (visible-step)
    // array — meaningful for "was this the first question" (Starts), but not
    // stable across sessions once show/hide/goto logic branches differently.
    // `stepKey` is the step's authored, stable identity, so the drop-off table
    // can attribute a view to the actual question shown rather than to
    // whichever config step happens to sit at that position (V5-D3).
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

  /**
   * Several events at once (a screen of several questions records one per
   * question): ONE request, not N, so a screen of ten questions costs the
   * network one round trip rather than ten. A screen bigger than one call
   * carries (the engine does not cap a screen) goes in batches. A single
   * event goes exactly as `track` sends it.
   */
  const trackMany = useCallback(
    (events: { type: string; stepIndex?: number; stepKey?: string }[]) => {
      const [only] = events;
      if (!only) return;
      if (events.length === 1) {
        track(only.type, only.stepIndex, only.stepKey);
        return;
      }
      if (!sessionId) return;
      for (const batch of eventBatches(events)) {
        void callAction(() =>
          recordEvents(accountCode, slug, {
            sessionId,
            events: batch.map((e) => ({ type: e.type, stepIndex: e.stepIndex ?? null, stepKey: e.stepKey ?? null })),
          }),
        );
      }
    },
    [accountCode, slug, sessionId, track],
  );

  // Capture UTM + declared-field URL prefill once on mount (client-only, so a
  // seeded visible step never causes an SSR/hydration mismatch). Hidden steps
  // ride their seeded answer into the submission; visible steps render filled.
  useEffect(() => {
    utmRef.current = captureUtm();
    // Defaults first, then the URL on top: a link that names a value must beat
    // a default the author configured earlier.
    const seed = { ...captureDefaults(engineConfig.steps), ...capturePrefill(engineConfig.steps) };
    // A reload mid-form: what the person had answered wins over both, and
    // they land back on the screen they were on (the clamp below corrects an
    // index the restored answers no longer reach).
    const draft = resume ? readAnswerDraft(sessionKey, sessionId) : null;
    const restored = draft?.answers ?? {};
    // The draft last: it is what was answered.
    if (Object.keys(seed).length > 0 || Object.keys(restored).length > 0) {
      setAnswers((a) => ({ ...seed, ...a, ...restored }));
    }
    if (draft?.started) {
      // The `start` of this session already went out before the reload.
      startSent.current = true;
      gateRef.current.prewarm();
    }
    if (draft?.index !== undefined) {
      setPhase('steps');
      setIndex(draft.index);
    }
    setDraftReady(true);
  }, []);

  // Keep the response in progress for a reload (see `AnswerDraft`). Only while
  // the person is on the cover or a question: past a confirmed complete the
  // draft is released with the session id and must not come back.
  useEffect(() => {
    if (!resume || !draftReady || !sessionId) return;
    if (phase !== 'cover' && phase !== 'steps') return;
    saveAnswerDraft(sessionKey, {
      sessionId,
      answers,
      ...(phase === 'steps' ? { index } : {}),
      ...(startSent.current ? { started: true } : {}),
    });
  }, [resume, draftReady, sessionKey, sessionId, answers, phase, index]);
  useEffect(() => {
    if (!sessionId || viewTracked.current) return;
    viewTracked.current = true;
    track('view');
  }, [sessionId, track]);

  // step_view once when a step becomes current — keyed by phase+index so an
  // answer keystroke (which recomputes `step`) never re-fires the same view.
  // A screen of several questions views each visible member once per visit,
  // and a member revealed live by an answer views itself when it appears.
  useEffect(() => {
    if (phase !== 'steps' || !step) return;
    if (grouped && screen) {
      lastStepViewKey.current = null; // a single step after this screen is a new view
      if (screenViewed.current.visit !== animKey) screenViewed.current = { visit: animKey, keys: new Set() };
      const start = starts[screenIdx] ?? index;
      const views: { type: string; stepIndex: number; stepKey: string }[] = [];
      screen.forEach((member, i) => {
        if (screenViewed.current.keys.has(member.key)) return;
        screenViewed.current.keys.add(member.key);
        views.push({ type: 'step_view', stepIndex: start + i, stepKey: member.key });
      });
      trackMany(views);
      return;
    }
    const key = `${phase}:${index}`;
    if (lastStepViewKey.current === key) return;
    lastStepViewKey.current = key;
    track('step_view', index, step.key);
  }, [phase, index, step, track, trackMany, grouped, screen, screenIdx, starts, animKey]);

  // Clamp the index if the visible-step set shrinks (a branch closed), onto
  // the start of the last screen; and keep it on the start of its screen
  // should the walk ever move under it. On a form without screens the start
  // of a screen is its only step, so this is the clamp it always was.
  useEffect(() => {
    if (phase !== 'steps' || steps.length === 0) return;
    if (index >= steps.length) setIndex(starts[starts.length - 1] ?? steps.length - 1);
    else if (screenIdx >= 0 && starts[screenIdx] !== index) setIndex(starts[screenIdx] ?? index);
  }, [phase, index, steps.length, starts, screenIdx]);

  // A screen of several questions can outgrow the viewport, so each new
  // screen starts at the top. Only on a form with screens: one without them
  // keeps its window scroll exactly as before. Never on load (compared by value).
  // The fit layout scrolls `.pf__main` instead of the window (a long
  // description, a short phone), and that box outlives the screen: without a
  // reset, the next question opened as far down as the last one was scrolled.
  const scrolledFor = useRef(animKey);
  useEffect(() => {
    if (scrolledFor.current === animKey) return;
    scrolledFor.current = animKey;
    if (hasScreens) window.scrollTo(0, 0);
    document.querySelector('.pf--fit .pf__main')?.scrollTo(0, 0);
  }, [animKey, hasScreens]);

  // Focus the first invalid question once its error is on screen, and bring
  // it to the middle of the viewport.
  useEffect(() => {
    const key = focusInvalid.current;
    if (!key) return;
    focusInvalid.current = null;
    const block = [...document.querySelectorAll<HTMLElement>('[data-pf-step]')].find(
      (el) => el.getAttribute('data-pf-step') === key,
    );
    if (!block) return;
    questionControls(block)[0]?.focus({ preventScroll: true });
    const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    block.scrollIntoView?.({ behavior: still ? 'auto' : 'smooth', block: 'center' });
  }, [errors]);

  function withData(a: Answers, resolved?: ResolvedVisit): Record<string, unknown> {
    // The landing's campaign stands in only when the form's own URL has none.
    const utm = mergeHostUtm(utmRef.current, resolved?.hostUtm);
    recordCampaign(utm);
    return Object.keys(utm).length > 0 ? { ...a, utm } : { ...a };
  }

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
      setSubmitFailure(null);
      // A finish through the step's own button, with spam protection on,
      // happens right on that step: the check sits above the button, which
      // reads "Submitting…", and the screen stays. Every other finish (no
      // check, an auto-advance, a reveal or a scheduler) takes the submitting
      // screen, as ever. The step's check slot being mounted is what tells.
      const inline = gateRef.current.inlineReady();
      const run = ++finalizeRun.current;
      if (inline) markSending(true);
      else setPhase('submitting');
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
      // `submitFinal`, shared with the one-page layout).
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
        markSending(false);
        // Back to the step with every answer intact, the message beside its
        // button. A reveal or a scheduler as the last step has neither: going
        // back replayed the reveal (which finalized again, forever) or left the
        // person on a calendar they had already booked. The failure stays on
        // this screen instead, with its own way to try again.
        const last = stepRef.current;
        if (last && last.type !== 'reveal' && last.type !== 'scheduler') {
          setError(res.message);
          setPhase('steps');
        } else {
          setSubmitFailure(res.message);
        }
        return;
      }
      // The submission is now confirmed, so this is a lead. Report the
      // conversion BEFORE the await below, deliberately. `fbq` is
      // fire-and-forget over the network, and an ending that redirects with a
      // zero delay assigns `window.location` a few lines down, which cancels
      // the pixel's in-flight request. The `submit` event right after is
      // already awaited for exactly that reason, so that existing wait doubles
      // as the pixel's way out: no new timer, no latency added to the redirect.
      reportLeadConversion({ sessionKey, sessionId });
      // One confirmed complete is one response: the next load in this tab
      // starts another (see `releaseSessionId`).
      releaseSessionId(sessionKey);
      // Await the `submit` funnel event (best-effort) BEFORE any outcome
      // redirect: a fire-and-forget request here is aborted by the immediate
      // window.location navigation, silently losing the submit event for every
      // redirect outcome. Same persist-then-navigate pattern as handleBooked.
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
      // An outcome with a booking config shows the inline scheduling screen
      // INSTEAD of redirecting; the redirect happens after the visitor books.
      if (outcome?.booking) {
        setDone({ score, outcome: res.outcome ?? null }); // pre-arm the done screen for after booking
        setBooking({ outcome, score });
        setPhase('booking');
        return;
      }
      // V5-B1: the destination is the outcome's, else the form-level ending's,
      // so a form can redirect everyone (or redirect with scoring off) without
      // repeating the URL on every range.
      const ending = resolveEnding(engineConfig, outcome, finalAnswers, {
        embedded: isEmbeddedRender(),
        utm: redirectUtm.current,
      });
      if (ending.redirectUrl) {
        // Runtime XSS guard: only navigate to http(s). A non-http(s) protocol
        // (javascript:/data:) is ignored + logged, falling through to the
        // thank-you screen (the schema also rejects it on save — belt-and-braces).
        if (isSafeHttpUrl(ending.redirectUrl)) {
          // A delay shows the thank-you screen first, then leaves. Zero (the
          // default, and every pre-V5 config) redirects immediately as before.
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

  // Report the booked meeting to the API (best-effort), THEN redirect/finish.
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
            answers,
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
    [accountCode, slug, sessionId, analyticsId, booking, answers, engineConfig],
  );

  // Completes the current screen and moves on. `members` are the questions
  // the screen showed (a screen of several, E1: each counts as completed) and
  // `completed` the last of them; a single step is a screen of its own.
  const advance = useCallback(
    async (nextAnswers: Answers, completed: FormStep, members: FormStep[] = [completed]) => {
      if (advancing.current) return;
      advancing.current = true;
      try {
        const nextSteps = runtimeSteps(engineConfig, nextAnswers);
        const completedIdx = nextSteps.findIndex((s) => s.key === completed.key);
        const isLast = completedIdx >= 0 ? completedIdx >= nextSteps.length - 1 : index >= nextSteps.length - 1;

        // A cover-less form has no Start CTA, so the first completed answer IS
        // the start signal ("started answering"). The metric already counts
        // `step_complete` sessions; this keeps the event stream itself
        // consistent across form shapes. Cover forms emit it from `start()`.
        if (!coverScreen && !startSent.current) {
          startSent.current = true;
          track('start');
          // The first answer, not the view: a visitor who only looks and
          // leaves never reaches the challenge provider.
          gateRef.current.prewarm();
        }
        const completions = members.map((member, i) => ({ type: 'step_complete', stepIndex: index + i, stepKey: member.key }));
        if (members.length > 1) {
          // A screen of several: each question completes once per visit, even
          // when a refused submit is clicked again.
          if (screenCompleted.current.visit !== animKey) screenCompleted.current = { visit: animKey, keys: new Set() };
          const done = screenCompleted.current.keys;
          const fresh = completions.filter((c) => !done.has(c.stepKey));
          for (const c of fresh) done.add(c.stepKey);
          trackMany(fresh);
        } else {
          trackMany(completions);
        }

        // Partial submit once past the configured lead-capture threshold (on a
        // screen of several: when the screen holding it is submitted).
        const threshold = members.findIndex((member) => member.key === thresholdKey);
        if (thresholdKey && threshold >= 0 && !partialSent.current) {
          partialSent.current = true;
          track('partial_submit', index + threshold, thresholdKey);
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

        // Terminal (disqualify) step → finalize now, skip the reveal screen.
        // A screen of several finishes when any question on it is terminal.
        if (members.some((member) => member.terminal)) {
          await finalize(nextAnswers);
          return;
        }

        // Optional processing/reveal interstitial after this step. Position is
        // resolved by the engine (revealAfterKey): the marker's revealAfterStep
        // wins, else a legacy triggersReveal step, else the last step. When the
        // reveal step is the last VISIBLE step it becomes the pre-result
        // interstitial (submitAfterReveal); otherwise it plays then continues.
        // After a question on a screen of several, it plays after the screen.
        if (revealKey && members.some((member) => member.key === revealKey)) {
          // A reveal between the last button and the submit: the check runs
          // above that button first, and its token waits for the submit after
          // the interstitial (see the one-page layout's reveal).
          if (isLast && gateRef.current.inlineReady()) {
            markSending(true);
            const held = await gateRef.current.hold();
            markSending(false);
            if (captchaAborted(held)) return;
          }
          submitAfterReveal.current = isLast;
          if (!isLast) setIndex(completedIdx + 1);
          setPhase('reveal');
          return;
        }

        if (isLast) {
          await finalize(nextAnswers);
          return;
        }

        setAnimKey((k) => k + 1);
        setError(null);
        setErrors(noErrors);
        setIndex(completedIdx >= 0 ? completedIdx + 1 : Math.min(index + members.length, nextSteps.length - 1));
      } finally {
        advancing.current = false;
      }
    },
    [
      engineConfig,
      index,
      animKey,
      thresholdKey,
      revealKey,
      accountCode,
      slug,
      sessionId,
      analyticsId,
      finalize,
      track,
      trackMany,
      markSending,
    ],
  );

  // A booking on a SCHEDULER step (V6): record the meeting (booking_event + the
  // CRM booking_sync outbox, best-effort), make the booked slot this step's
  // answer (satisfies a required scheduler + lands in the submission data), then
  // advance exactly like any other step. If the scheduler is the last visible
  // step — or a goto rule routes it to the ending — `advance` finalizes the
  // submission as COMPLETE. That is how "booking → submit the form" works: via
  // the same logic as every other step, not a special case.
  const handleSchedulerBooked = useCallback(
    async (schedStep: FormStep, details: BookingScheduledDetails) => {
      if (schedulerBooked.current.has(schedStep.key)) return;
      schedulerBooked.current.add(schedStep.key);
      // ONE transport-safe attempt (see handleBooked: the record INSERT is not
      // idempotent, so a retry after a timeout could duplicate CRM notes).
      // Awaited because `advance` below may finalize and REDIRECT — navigating
      // mid-request would abort the record.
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
      if (isTransportError(rec)) console.warn('[forms] scheduler booking record failed');
      const next = { ...answersRef.current, [schedStep.key]: details.startTime ?? 'booked' };
      setAnswers(next);
      await advance(next, schedStep);
    },
    [accountCode, slug, sessionId, advance],
  );

  function submitCurrent() {
    if (!step || sendingRef.current) return;
    // Commit point: store the canonical value (a url step gains its scheme
    // here) BEFORE validating, so Enter and the button hand the same shape to
    // the engine, the partial save and the CRM.
    const canonical = canonicalizeAnswer(step, answers[step.key]);
    const next = canonical === answers[step.key] ? answers : { ...answers, [step.key]: canonical };
    if (next !== answers) setAnswers(next);
    const check = validateAnswerCode(step, next[step.key], next);
    if (!check.ok) {
      setError(err(check.code, step));
      return;
    }
    setError(null);
    void advance(next, step);
  }

  // Choice/dropdown selection: record the answer and auto-advance.
  function select(value: string) {
    if (!step || sendingRef.current) return;
    const next = { ...answers, [step.key]: value };
    setAnswers(next);
    setError(null);
    void advance(next, step);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== 'Enter' || !step) return;
    // Single-select choices/dropdowns auto-advance on tap; a multi-select
    // choice (checkboxes) and a textarea let Enter submit the current answer.
    if (step.type === 'textarea' || step.type === 'dropdown') return;
    if (step.type === 'multiple_choice' && !isMultiSelect(step)) return;
    // Name: hop to the second field if the first is filled and the second empty.
    if (step.type === 'name') {
      const [, second] = nameFields(step);
      if (second && !String(answers[second] ?? '').trim()) {
        const inputs = (e.currentTarget as HTMLElement).querySelectorAll<HTMLInputElement>('.pf-name-fields .pf-input');
        if (document.activeElement === inputs[0] && inputs[1]) {
          e.preventDefault();
          inputs[1].focus();
          return;
        }
      }
    }
    e.preventDefault();
    submitCurrent();
  }

  // --- A screen of several questions ----------------------------------------

  /** One answer on the screen: it clears that question's error and the summary. */
  function answerOnScreen(owner: string, field: string, value: AnswerValue) {
    if (sendingRef.current) return;
    // The first answer arms spam protection's check, which then loads once
    // the end of the form is on screen, as on the one-page layout.
    gateRef.current.arm();
    setAnswers((a) => withAnswer(a, field, value));
    setError(null);
    setErrors((e) => {
      if (!(owner in e)) return e;
      const rest = { ...e };
      delete rest[owner];
      return rest;
    });
  }

  /**
   * The screen's one button (and Enter from its last field): every visible
   * question is validated at once. Each invalid one shows its own error, one
   * summary is announced, and focus goes to the first; otherwise the screen
   * completes as a whole.
   */
  function submitScreen() {
    if (!screen?.[0] || sendingRef.current) return;
    // Commit point: store canonical values (a url step gains its scheme)
    // before validating, exactly like a single step.
    let next = answers;
    for (const member of screen) {
      const canonical = canonicalizeAnswer(member, next[member.key]);
      if (canonical !== next[member.key]) next = { ...next, [member.key]: canonical };
    }
    if (next !== answers) setAnswers(next);
    const first = screen[0].key;
    const members = runtimeScreens(engineConfig, next).find((s) => s.some((x) => x.key === first)) ?? screen;
    const invalid: Record<string, string> = {};
    for (const member of members) {
      const check = validateAnswerCode(member, next[member.key], next);
      if (!check.ok) invalid[member.key] = check.code;
    }
    const firstInvalid = members.find((member) => member.key in invalid);
    if (firstInvalid) {
      focusInvalid.current = firstInvalid.key;
      setErrors(invalid);
      setError(m.verticalErrors);
      return;
    }
    setErrors(noErrors);
    setError(null);
    const last = members[members.length - 1] as FormStep;
    void advance(next, last, members);
  }

  /**
   * Enter on a screen: from a single-line field it moves on to the next field,
   * or to the next question's options (a choice is never skipped unseen), and
   * from the last one it submits the screen. A textarea takes its new line, a
   * button (an option, the button itself) activates on its own, and the
   * dropdown and the phone's country list pick an option with it.
   */
  function onScreenKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    const target = e.target as HTMLElement;
    if (target.closest('.pf-dropdown, .pf-phone__panel')) return;
    if (target.tagName !== 'INPUT') return;
    const controls = screenControls(e.currentTarget);
    const at = controls.indexOf(target);
    if (at < 0) return;
    e.preventDefault();
    const next = controls[at + 1];
    if (next) next.focus();
    else submitScreen();
  }

  function start() {
    startSent.current = true;
    track('start');
    gateRef.current.prewarm();
    lastStepViewKey.current = null;
    setPhase('steps');
    setIndex(0);
    setAnimKey((k) => k + 1);
  }

  // Back to the previous screen (its first question), or to the cover.
  function back() {
    if (sendingRef.current) return;
    setError(null);
    setErrors(noErrors);
    if (phase === 'steps' && screenIdx > 0) {
      setAnimKey((k) => k + 1);
      setIndex(starts[screenIdx - 1] ?? index - 1);
    } else if (phase === 'steps' && screenIdx === 0 && coverScreen) {
      setPhase('cover');
    }
  }

  // Latest finalize + answers via refs so the reveal timer arms once per
  // reveal-phase entry (not on every answers change) without a stale closure.
  const finalizeRef = useRef(finalize);
  finalizeRef.current = finalize;
  const answersRef = useRef(answers);
  answersRef.current = answers;

  // The reveal screen owns its own timer (honoring reveal.durationMs) and
  // calls back exactly once when the bar fills: continue or finalize.
  const onRevealComplete = useCallback(() => {
    if (submitAfterReveal.current) {
      submitAfterReveal.current = false;
      void finalizeRef.current(answersRef.current);
    } else {
      setAnimKey((k) => k + 1);
      setPhase('steps');
    }
  }, []);

  // Pre-warm the booking embed while an interstitial plays, so the booking
  // screen after it paints faster. `warmBookingEmbed` is idempotent and a no-op
  // on the server, so warming twice costs nothing.
  //
  // Both shapes of "reveal, then book" are covered, because both exist in the
  // wild at once:
  //  - LEGACY — `config.reveal.prewarm` plays as its own `phase`, and the
  //    booking is the PENDING outcome's (client-side score over the answers so
  //    far). A published config keeps this shape until it is re-saved.
  //  - STEPS — a `reveal` STEP carries its own `prewarm`, and the booking is the
  //    next visible `scheduler` step. `migrateRevealToStep` drops
  //    `config.reveal` the moment the builder opens the form, so reading only
  //    the legacy field silently disabled prewarm for every edited form.
  const nextScheduler =
    phase === 'steps' && step?.type === 'reveal' && step.reveal?.prewarm
      ? (steps.slice(index + 1).find((s) => s.type === 'scheduler')?.scheduler ?? null)
      : null;
  const nextSchedulerUrl = nextScheduler?.url ?? null;
  const nextSchedulerProvider = nextScheduler?.provider ?? 'calendly';
  useEffect(() => {
    if (nextSchedulerUrl) warmBookingEmbed(nextSchedulerProvider, nextSchedulerUrl);
  }, [nextSchedulerUrl, nextSchedulerProvider]);
  useEffect(() => {
    if (phase !== 'reveal') return;
    if (!config.reveal?.prewarm) return;
    const a = answersRef.current;
    const pending = resolveOutcome(engineConfig, computeScore(engineConfig, a), a);
    if (pending?.booking) warmBookingEmbed(pending.booking.provider, pending.booking.url);
  }, [phase, config.reveal?.prewarm, engineConfig]);

  // --- Screens --------------------------------------------------------------

  if (phase === 'done' && done) {
    const outcome = resolveOutcome(engineConfig, done.score, answersRef.current);
    // V5-B1: outcome copy → form-level ending copy → the built-in localized copy.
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
          // A preloaded widget carries only this page's own UTMs (Calendly's
          // script forwards them), so it is used only when that IS the campaign.
          preloadKey={sameCampaign(campaign, ownUtm) ? booking.outcome.booking.url : undefined}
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
        {...revealShellProps(config.reveal)}
      >
        <RevealScreen
          reveal={config.reveal}
          answers={answers}
          messages={revealMessages}
          logo={logos.form}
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
    // token already won above the button leaves no widget here: the spinner.
    const showSpinner = !submitFailure && !gate.interactive && !(gate.strict && gate.widget);
    return (
      <PhaseShell
        className="pf pf--reveal"
        design={design}
        role="status"
        aria-live="polite"
        cover={chrome}
      >
        {/* Hand-built rather than a `RevealScreen` — this screen has no timer and
            no configurable copy. It shares the reveal's markup, so it has to
            share the logo too: the two render back to back, and a logo that
            vanished at the handover would read as a flicker on every submit. */}
        <div className="pf-reveal__inner">
          {logos.form ? (
            <div className="pf-reveal__brand">
              <FormLogo src={logos.form} name={name} fallback="none" />
            </div>
          ) : null}
          {showSpinner ? <div className="pf-reveal__spinner" aria-hidden="true" /> : null}
          {submitFailure ? (
            <>
              <p className="pf__error" role="alert" data-testid="submit-failure">
                {submitFailure}
              </p>
              <button
                type="button"
                className="pf__btn pf__btn--inline"
                onClick={() => void finalizeRef.current(answersRef.current)}
              >
                {m.captcha.retry}
              </button>
            </>
          ) : (
            <>
              <p className="pf-reveal__subtitle">{gate.interactive ? m.captcha.prompt : m.submitting}</p>
              {gate.widget}
            </>
          )}
        </div>
      </PhaseShell>
    );
  }

  if (phase === 'cover' && coverScreen) {
    return (
      <PhaseShell
        className="pf pf--cover"
        design={design}
        onKeyDown={(e) => e.key === 'Enter' && start()}
        tabIndex={-1}
        cover={chrome}
        isCover
      >
        <header className="pf__cover-header">
          <FormLogo src={logos.cover} name={name} />
        </header>
        <div className="pf__cover-main">
          <div className="pf__cover-content pf-animate">
            {coverScreen.eyebrow || coverScreen.badge ? (
              <p className="pf__badge">{coverScreen.eyebrow ?? coverScreen.badge}</p>
            ) : null}
            <h1 className="pf__title">{coverScreen.headline ?? name}</h1>
            {coverScreen.subheadline ? <p className="pf__subheadline">{coverScreen.subheadline}</p> : null}
            {coverScreen.trustBadge ? <p className="pf__trust">{coverScreen.trustBadge}</p> : null}
          </div>
          <ClientLogosMarquee logos={coverLogos} label={m.trustedBy} />
        </div>
        <div className="pf__cover-footer">
          <button type="button" className="pf__btn" onClick={start}>
            {labels.start}
          </button>
          {/* Under the CTA: every respondent sees the cover, so this is the
              highest-value slot for the attribution and it displaces nothing. */}
          <MadeWithBadge locale={locale} accountCode={accountCode} show={showAttribution} />
        </div>
      </PhaseShell>
    );
  }

  if (!step) {
    return (
      <PhaseShell className="pf" design={design}>
        <div className="pf__body">
          <p className="pf__helper">{m.noSteps}</p>
        </div>
        <MadeWithBadge locale={locale} accountCode={accountCode} show={showAttribution} />
      </PhaseShell>
    );
  }

  // A SCREEN of several questions (#200): one card, one button, each question
  // with its own quiet error. Never auto-advances, even when logic leaves one
  // question on it. `reveal`, `scheduler` and `file` never share a screen, so
  // they keep their own branches below.
  if (grouped && screen) {
    const isLastScreen = screenIdx === screens.length - 1;
    // Spam protection's check sits right above this screen's one button when
    // the button ends the form: the last screen, or one with a terminal question.
    const finishesHere = isLastScreen || screen.some((member) => !!member.terminal);
    const last = screen[screen.length - 1] as FormStep;
    // Only the first question that takes input focuses itself: more would
    // fight, and the winner would scroll the card.
    const focusFirst = screen.findIndex((member) => member.type !== 'message');
    // The members this visit opened with; any other one was revealed live.
    if (screenOpened.current.visit !== animKey) {
      screenOpened.current = { visit: animKey, keys: new Set(screen.map((member) => member.key)) };
    }
    const several = screen.length > 1;
    return (
      <PhaseShell className="pf pf--fit" design={design} onKeyDown={onScreenKeyDown} cover={chrome}>
        <header className="pf__topbar">
          <div className="pf__topbar-inner">
            {screenIdx > 0 || coverScreen ? (
              <button
                type="button"
                className="pf__back"
                onClick={back}
                aria-label={labels.back}
                disabled={sending}
              >
                ←
              </button>
            ) : (
              <span className="pf__back pf__back--placeholder" />
            )}
            <FormLogo src={logos.form} name={name} />
            <span className="pf__back pf__back--placeholder" />
          </div>
          <FormProgress total={screens.length} currentIndex={screenIdx} locale={locale} style={design.design.progressStyle} />
        </header>

        <div className="pf__body">
          <div className="pf__inner">
            <div className="pf__content pf-s pf-animate" key={animKey} data-pf-screen-size={screen.length}>
              {/* The questions scroll inside the card; the footer below never
                  leaves the screen (see `.pf--fit` in public-form.css). */}
              <div className="pf-s__members">
              {screen.map((member, i) => {
                const code = errors[member.key];
                const classes = ['pf-s__member'];
                if (member.type === 'message') classes.push('pf-s__member--message');
                if (code) classes.push('pf-s__member--error');
                const opened = screenOpened.current.keys.has(member.key);
                if (!opened) classes.push('pf-animate');
                // Only the question the screen opened with focuses itself: one
                // revealed later, above the one being answered, must not take
                // the caret from under the person typing.
                const focusHere = i === focusFirst && opened;
                return (
                  // A named group, so a screen reader hears the question with
                  // its field and, once there is one, the error beside it.
                  <section
                    key={member.key}
                    className={classes.join(' ')}
                    data-pf-step={member.key}
                    role="group"
                    aria-labelledby={memberId(member.key, 'q')}
                    aria-describedby={code ? memberId(member.key, 'e') : undefined}
                  >
                    {/* A checkbox's text sits beside its box and carries the
                        `q` id the group is labelled by (StepInput paints it). */}
                    {member.type === 'checkbox' ? null : (
                      <div className="pf__question-wrap">
                        <h2 className="pf__question" id={memberId(member.key, 'q')}>
                          {member.question ?? member.key}
                          {several && member.required && member.type !== 'message' ? (
                            <span aria-hidden className="pf-v__required">
                              *
                            </span>
                          ) : null}
                        </h2>
                        {member.type !== 'message' ? (
                          <StepDescription step={member} className="pf__helper" zoomLabel={m.imageZoom} />
                        ) : null}
                      </div>
                    )}
                    {member.type !== 'message' || member.helper ? (
                      <div className="pf__fields">
                        <StepInput
                          step={member}
                          value={answers[member.key]}
                          answers={answers}
                          autoFocus={focusHere}
                          phoneAutoFocus={focusHere}
                          onChange={(v: AnswerValue) => answerOnScreen(member.key, member.key, v)}
                          onFieldChange={(field, v) => answerOnScreen(member.key, field, v)}
                          // A pick records the answer; the screen's button moves on.
                          onSelect={(v) => answerOnScreen(member.key, member.key, v)}
                          dropdownPlaceholder={m.dropdownPlaceholder}
                          dropdownEmpty={m.dropdownEmpty}
                          locale={locale}
                          onRequestUpload={requestUploadTicket}
                          uploadMaxMb={uploadMaxMb}
                          labelId={memberId(member.key, 'q')}
                          showRequiredMark={several && member.required === true}
                          invalid={Boolean(code)}
                        />
                        {/* Quiet per question: the summary below is the one alert. */}
                        {code ? (
                          <p className="pf__error" id={memberId(member.key, 'e')}>
                            {err(code, member)}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </section>
                );
              })}
              </div>

              <div className="pf-s__footer">
                {error ? (
                  <p className="pf__error" role="alert">
                    {error}
                  </p>
                ) : null}

                {/* Spam protection's check, right above a button that ends the form. */}
                {finishesHere ? gate.inline : null}

                <button
                  type="button"
                  className="pf__btn pf__btn--inline"
                  onClick={submitScreen}
                  disabled={sending}
                  aria-busy={sending || undefined}
                >
                  {sending ? m.submitting : (last.buttonText ?? (isLastScreen ? labels.submit : labels.next))}
                </button>
              </div>
            </div>
          </div>
        </div>
        {/* Strict mode's hidden field (spam protection); nothing otherwise. */}
        {gate.honeypot}
        <MadeWithBadge locale={locale} accountCode={accountCode} show={showAttribution} />
      </PhaseShell>
    );
  }

  // A REVEAL step (V5-B3) is an interstitial, not a question: it renders the
  // same processing screen the legacy form-level reveal uses, owns its own timer
  // and advances itself. Handled here rather than as a `phase` because it lives
  // in `steps`, so Back, progress, and skip-logic all treat it like any other
  // step — which is the whole point of making it a step type.
  if (step.type === 'reveal') {
    return (
      <PhaseShell
        className="pf pf--reveal"
        design={design}
        role="status"
        aria-live="polite"
        cover={chrome}
        {...revealShellProps(step.reveal)}
      >
        <RevealScreen
          reveal={step.reveal ?? { enabled: true }}
          answers={answers}
          messages={revealMessages}
          logo={logos.form}
          name={name}
          onComplete={() => {
            // Completing an interstitial is completing a step: reuse `advance`
            // so the partial-submit threshold, forward jumps and the finalize
            // path all behave exactly as they do after a real question.
            void advance(answersRef.current, step);
          }}
        >
          <ClientLogosMarquee logos={revealLogos} label={m.trustedBy} />
        </RevealScreen>
      </PhaseShell>
    );
  }

  // A SCHEDULER step (V6): a real question in the flow (back/progress/skip-logic
  // apply) whose input is a booking. The shared BookingScreen embeds the
  // provider widget; booking it answers the step and advances via `advance`, so a
  // required scheduler blocks Continue until booked and "on booking → submit" is
  // just the last-step / goto path. Rendered here (not a `phase`) for the same
  // reason as reveal — it lives in `steps`.
  if (step.type === 'scheduler') {
    // Resolve the author's field mapping once: built-ins overlay the answers,
    // the event type's custom questions ride their exact positional ids.
    // The steps are what makes "Automatic" work: it finds the answered email /
    // phone / name QUESTION rather than hoping the form used those exact keys.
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
    return (
      <PhaseShell className="pf" design={design} cover={chrome}>
        <header className="pf__topbar">
          <div className="pf__topbar-inner">
            {index > 0 || coverScreen ? (
              <button type="button" className="pf__back" onClick={back} aria-label={labels.back}>
                ←
              </button>
            ) : (
              <span className="pf__back pf__back--placeholder" />
            )}
            <FormLogo src={logos.form} name={name} />
            <span className="pf__back pf__back--placeholder" />
          </div>
          <FormProgress total={screens.length} currentIndex={screenIdx} locale={locale} style={design.design.progressStyle} />
        </header>
        <div className="pf__body">
          <div className="pf__inner">
            <div className="pf__content pf-animate" key={animKey}>
              <div className="pf__question-wrap">
                <h2 className="pf__question">{step.question ?? step.key}</h2>
                <StepDescription step={step} className="pf__helper" zoomLabel={m.imageZoom} />
              </div>
              <div className="pf__fields">
                {booking ? (
                  <BookingScreen
                    booking={booking}
                    answers={schedPrefill.answers}
                    extraCustomAnswers={schedPrefill.customAnswers}
                    sessionId={sessionId}
                    locale={locale}
                    utm={campaign}
                    hideHeader
                    preloadKey={
                      step.scheduler && sameCampaign(campaign, ownUtm)
                        ? schedulerToBooking(step.scheduler)?.url
                        : undefined
                    }
                    onBooked={(details) => void handleSchedulerBooked(step, details)}
                  />
                ) : (
                  <p className="pf__error" role="alert" data-testid="scheduler-unconfigured">
                    {m.schedulerUnconfigured}
                  </p>
                )}
                {/* An escape hatch, so it is styled as one — `.pf__skip`, NOT
                    `.pf__btn`. As a primary button it rendered full-width and
                    accent-filled directly under the calendar, which made the way
                    OUT of the step the loudest thing on it and left the booking
                    itself looking optional. */}
                {!step.required ? (
                  <button
                    type="button"
                    className="pf__skip"
                    onClick={() => void advance(answers, step)}
                  >
                    {m.schedulerSkip}
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </div>
        {gate.honeypot}
        {/* Last child of `.pf__main`, in flow — one DOM position that lands
            correctly on all three bands: it ends the fluid column below 769px
            and rides the centered card group above it. */}
        <MadeWithBadge locale={locale} accountCode={accountCode} show={showAttribution} />
      </PhaseShell>
    );
  }

  // Single-select choices and dropdowns auto-advance; everything else — incl. a
  // multi-select choice (pick several, then Continue) — shows the button.
  const autoAdvances = step.type === 'dropdown' || (step.type === 'multiple_choice' && !isMultiSelect(step));
  const showContinue = !autoAdvances;
  // This step's own button ends the form: it is the last one on the path, or
  // it is terminal. Spam protection's check then sits right above that button
  // (see `finalize`, and `advance` for a legacy reveal played after it).
  const finishesHere = showContinue && (!!step.terminal || index + 1 === steps.length);
  return (
    <PhaseShell className="pf pf--fit" design={design} onKeyDown={onKeyDown} cover={chrome}>
      <header className="pf__topbar">
        <div className="pf__topbar-inner">
          {index > 0 || coverScreen ? (
            <button
              type="button"
              className="pf__back"
              onClick={back}
              aria-label={labels.back}
              disabled={sending}
            >
              ←
            </button>
          ) : (
            <span className="pf__back pf__back--placeholder" />
          )}
          <FormLogo src={logos.form} name={name} />
          <span className="pf__back pf__back--placeholder" />
        </div>
        <FormProgress total={screens.length} currentIndex={screenIdx} locale={locale} style={design.design.progressStyle} />
      </header>

      <div className="pf__body">
        <div className="pf__inner">
          <div className="pf__content pf-animate" key={animKey}>
            {/* A checkbox's text sits beside its box (StepInput paints it). */}
            {step.type === 'checkbox' ? null : (
              <div className="pf__question-wrap">
                <h2 className="pf__question">{step.question ?? step.key}</h2>
                {step.type !== 'message' ? (
                  <StepDescription step={step} className="pf__helper" zoomLabel={m.imageZoom} />
                ) : null}
              </div>
            )}

            <div className="pf__fields">
              <StepInput
                step={step}
                value={answers[step.key]}
                answers={answers}
                onChange={(v: AnswerValue) => {
                  if (sendingRef.current) return;
                  setAnswers((a) => withAnswer(a, step.key, v));
                  setError(null);
                }}
                onFieldChange={(field, v) => {
                  if (sendingRef.current) return;
                  setAnswers((a) => ({ ...a, [field]: v }));
                  setError(null);
                }}
                onSelect={select}
                dropdownPlaceholder={m.dropdownPlaceholder}
                dropdownEmpty={m.dropdownEmpty}
                locale={locale}
                onRequestUpload={requestUploadTicket}
                uploadMaxMb={uploadMaxMb}
                invalid={Boolean(error)}
              />

              {error ? (
                <p className="pf__error" role="alert">
                  {error}
                </p>
              ) : null}

              {/* Spam protection's check, right above a button that ends the form. */}
              {finishesHere ? gate.inline : null}

              {showContinue ? (
                <button
                  type="button"
                  className="pf__btn pf__btn--inline"
                  onClick={submitCurrent}
                  disabled={sending}
                  aria-busy={sending || undefined}
                >
                  {sending
                    ? m.submitting
                    : (step.buttonText ?? (index + 1 === steps.length ? labels.submit : labels.next))}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
      {/* Strict mode's hidden field (spam protection); nothing otherwise. */}
      {gate.honeypot}
      {/* See the scheduler screen above: in flow at the end of `.pf__main`,
          never fixed — a floating pill would fight the Continue button and the
          mobile keyboard. */}
      <MadeWithBadge locale={locale} accountCode={accountCode} show={showAttribution} />
    </PhaseShell>
  );
}
