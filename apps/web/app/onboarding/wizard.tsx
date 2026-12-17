'use client';

/**
 * The first-run wizard: a few questions, then one button to the first form:
 * made with Dapti on the home, or from the use case's template where there is
 * no chat (no template to pick: the use case already says which).
 *
 * It IS a Dapta form, not a page that resembles one. The chrome is the public
 * renderer's own — `.pf` shell, centred topbar with the mark, `pf__body` /
 * `pf__inner` rhythm — and the questions render through `StepInput`, the same
 * component a respondent meets. Two things follow from that, both of them the
 * reason for it: the first screen a new user sees demonstrates the product
 * they just signed up for, and it cannot drift away from the real thing,
 * because a change to how forms render changes this screen too.
 *
 * The stage bar takes `FormProgress`'s slot under the topbar. All three stages
 * are named from the first paint — seeing that there are three is what stops
 * the second question feeling like the fifth.
 *
 * NO question can be skipped — decided 11-ago, phone included: the phone number
 * is what the Dapta pipeline births the HubSpot contact from, so a skippable
 * phone is a contact that never exists. Screens advance three ways: cards
 * advance on the tap (choosing IS continuing, except "Something else", which
 * opens a text field and waits for it), the industry dropdown arms an
 * explicit Next (picking from a filtered list wants a confirmation beat), and
 * the phone/slider screens have a Continue because typing and dragging have no
 * natural "done" signal.
 *
 * HOW MANY questions there are depends on who is asking. Someone arriving from
 * Dapta AI already gave Dapta their industry, CRM, lead volume and phone number,
 * so they see two screens where a cold signup sees six. Nothing here hardcodes a
 * count (see `cohort`). Someone who came for a playbook from the resource hub
 * sees two whatever their cohort, and none where the home leads with Dapti:
 * the wizard completes by itself and Dapti takes them through the guide (see
 * `hub`).
 *
 * Every advance patches the server. That is deliberate and is the difference
 * between a funnel and a completion count: the person who quits on question two
 * never reaches the end to be recorded, and they are exactly the one worth
 * measuring.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useTransition, type CSSProperties } from 'react';
import { unstable_rethrow } from 'next/navigation';
import { withNewFormBranding } from '@quill/engine';
import { COUNTRIES, formThemeVars, parsePhoneEntry, type FormsMessages, type Locale } from '@quill/shared';
import { StepInput } from '@/components/public/step-input';
import { FormsLockup, FormsMark } from '@/components/brand/forms-logo';

/**
 * The wizard is a `.pf` surface, and a public form no longer follows the app's
 * palette: it owns the old dark one (see the top of `public-form.css`) so forms
 * published before the rebrand keep their look. This is the product's own first
 * screen, not a customer's form, so it wears the dForms colours the way a form
 * created today does: white, ink and Signal Green, written inline on the root.
 */
const OB_STYLE = (() => {
  const b = withNewFormBranding(undefined).branding as {
    background: string;
    foreground: string;
    primaryColor: string;
  };
  return formThemeVars({
    background: b.background,
    foreground: b.foreground,
    primaryColor: b.primaryColor,
  }) as CSSProperties;
})();
import { captureEvent } from '@/lib/product-analytics';
import { callAction } from '@/lib/call-action';
import {
  fill,
  leadVolumeBucket,
  LEAD_VOLUME_SLIDER,
  stepIndexFromSearch,
  stepParam,
  wizardQuestions,
  type WizardOwnWords,
} from '@/lib/onboarding';
import { hideRewind, pushStep, restoreStep, rewindSteps } from '@/lib/onboarding-history';
import type { HubEntry } from '@/lib/hub-entry';
import { PRIVATE } from '@/lib/replay-privacy';
import { browserTimezone, countryFromTimezone } from '@/lib/timezones';
import type { VisitorCountry } from '@/lib/visitor-country';
import {
  ONBOARDING_TEXT_MAX,
  USE_CASE_TEMPLATE,
  type FormTemplateId,
  type OnboardingCohort,
  type OnboardingUseCase,
} from '@quill/types';
import { saveOnboardingStepAction, completeOnboardingAction } from './actions';
// The renderer's own stylesheet. Every rule in it is scoped under `.pf`, so
// importing it here cannot leak into the dashboard — and it is what makes this
// screen identical to a real form rather than a careful imitation.
import '../[accountCode]/[handle]/[slug]/public-form.css';
import './onboarding.css';

type Messages = FormsMessages['admin']['onboarding'];

/**
 * The template made when the chat with Dapti is off and the use case names
 * none (`other`): the lead qualifier, the same one the demo form of `other`
 * starts from.
 */
const FALLBACK_TEMPLATE: FormTemplateId = 'lead-qualifier';

/** Which stage of the three the current screen belongs to. 1 is already done. */
const QUESTION_STAGE = 2;
const TEMPLATE_STAGE = 3;

export function OnboardingWizard({
  messages: m,
  locale,
  cohort,
  hub: hubOnArrival = null,
  chat = false,
  phoneCountry: countryOnArrival,
}: {
  messages: Messages;
  locale: Locale;
  /**
   * Which set of screens this person gets, resolved server-side against the
   * Dapta IAM. Passed in rather than fetched here: it decides the FIRST screen,
   * so it has to be known before the first paint.
   */
  cohort: OnboardingCohort;
  /**
   * Set when they signed up on their way to a playbook (lib/hub-entry.ts). The
   * PDF they may have asked for is the completion's business (actions.ts reads
   * it off the parked path), so the wizard does not need it.
   */
  hub?: Pick<HubEntry, 'playbook' | 'playbookLocale'> | null;
  /**
   * The home leads with the chat with Dapti: the last screen's one button
   * takes them there to make the first form. Without it, the same button
   * creates their use case's template and opens the builder.
   */
  chat?: boolean;
  /** What the request says of their country (lib/visitor-country.ts), for the phone to start on. */
  phoneCountry?: VisitorCountry;
}) {
  // Pinned for the visit: a server re-render after the return-path cookie
  // expired must not swap the question list under someone halfway through it.
  const [hub] = useState(hubOnArrival);
  const flow = hub ? ('hub' as const) : undefined;
  // Spread into every event and write: absent on the ordinary path, which keeps
  // those exactly as they were.
  const flowProps = useMemo(() => (flow ? { flow } : {}), [flow]);
  /**
   * From the resource hub where the home leads with Dapti: no questions at
   * all. The wizard completes on its own and the person lands on Dapti, which
   * walks them through their guide (`lib/dapti/script-recursos.ts`). Nothing
   * is answered, so nothing is sent for the answers (`buildFlowPayload` leaves
   * absent fields out, never empty).
   */
  const hubToChat = Boolean(hub) && chat;
  const questions = useMemo(() => wizardQuestions(m, cohort, flow, { chat }), [m, cohort, flow, chat]);

  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitting, startSubmit] = useTransition();
  /** Set when the completion could not be made — see `finish`. */
  const [failed, setFailed] = useState(false);
  /** The failed completion was the chat path, so its retry is the chat path too. */
  const [chatPicked, setChatPicked] = useState(false);
  /**
   * The completion answered with where they land, and Next's router is taking
   * them there. Nothing in this page may move from here on: see `finish`.
   */
  const [landing, setLanding] = useState(false);
  /** A completion in flight: a second click (a double click lands twice) waits for it. */
  const completing = useRef(false);
  /**
   * The phone field as it is being typed.
   *
   * Kept apart from `answers` on purpose: `answers` is what gets PATCHed, and
   * every other screen writes to it once, at the moment of a decision. A phone
   * number arrives a digit at a time, so writing it there would send a patch per
   * keystroke and store half-typed numbers.
   */
  const [draft, setDraft] = useState('');
  /**
   * Enough digits to be a number at all. Not validation — the input already
   * builds E.164 and refuses letters — just a guard so the button cannot submit
   * a bare country code.
   */
  const phoneUsable = draft.replace(/\D/g, '').length >= 8;
  /**
   * The country the phone opens on. Their address, when a CDN resolved it; else
   * the time zone, which only the browser knows (the server's markup goes
   * without, and the field starts over on it once the page is ready); else the
   * region of their language. With none of them the field keeps its own default.
   */
  const [phoneStart, setPhoneStart] = useState(countryOnArrival?.address ?? countryOnArrival?.language ?? null);
  const fieldsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const code = countryOnArrival?.address ?? countryFromTimezone(browserTimezone()) ?? countryOnArrival?.language;
    const country = COUNTRIES.find((c) => c.code === code);
    if (!country) return;
    // Digits typed before the page was ready are only in the field, and
    // starting over would drop them.
    const typed = fieldsRef.current?.querySelector<HTMLInputElement>('input[type="tel"]')?.value;
    if (typed) {
      const entry = parsePhoneEntry(typed, country);
      if (entry.digits) setDraft(`${entry.dial}${entry.digits}`);
    }
    setPhoneStart(country.code);
    // Once, on arrival: later on the country is the one they picked.
  }, []);
  /**
   * The slider as it is being dragged. Same reasoning as `draft`: a drag emits
   * a value per pixel, and `answers` must only ever see the decision. Survives
   * leaving and returning to the screen, so going back shows the number that
   * was picked rather than snapping to the default — the STORED answer is a
   * bucket and cannot reconstruct it.
   */
  const [sliderDraft, setSliderDraft] = useState<number>(LEAD_VOLUME_SLIDER.default);
  /**
   * A pick waiting for its Next: the dropdown's, where the pick collapses a
   * filtered list and advancing on it yanks the screen away mid-confirmation,
   * and the card that asks for a text first ("Something else"). Armed per
   * screen, cleared on every index move, and seeded from the stored answer
   * when returning, so Back shows the earlier pick already armed.
   */
  const [pending, setPending] = useState<string | null>(null);
  /**
   * The person's own words as they type them, by the field they end up in.
   * Apart from `answers` for the same reason as `draft`, and kept when they
   * pick another option, so changing their mind twice costs no retyping.
   */
  const [words, setWords] = useState<Partial<Record<WizardOwnWords['field'], string>>>({});

  /** Past the last question is the last screen, the one that creates the form. */
  const onTemplates = index >= questions.length;
  const current = onTemplates ? null : questions[index];
  const stepKey = onTemplates ? 'template' : (current?.key ?? questions[0]?.key ?? 'role');
  /** What is chosen on this screen, confirmed or not. */
  const chosen = current ? (pending ?? answers[current.field] ?? '') : '';
  /** The text field open on this screen: the one under the chosen option. */
  const own = current?.own?.value === chosen ? current.own : null;
  const ownWords = own ? (words[own.field] ?? '') : '';
  const ownMissing = Boolean(own?.required && !ownWords.trim());

  /**
   * The template of their use case, for the path without the chat. Recomputed
   * rather than stored, so going back and changing the use case changes what
   * the button creates.
   */
  const recommended = useMemo(() => {
    const useCase = answers.useCase as OnboardingUseCase | undefined;
    return useCase ? USE_CASE_TEMPLATE[useCase] : null;
  }, [answers.useCase]);

  /**
   * The progress patches, one at a time and in order.
   *
   * The wizard has two writers — the arrival effect below and every answer — and
   * they both patch the SAME JSON column by read-modify-write. Left unchained
   * they overlap: the arrival patch, fired un-awaited on mount, can still be in
   * flight when the first answer's patch reads the row, and whichever writes
   * second overwrites the other's field with a snapshot taken before it existed.
   * Serializing costs nothing here — nothing in the UI waits on these — and it
   * removes the only interleaving this screen can actually produce.
   *
   * The chain swallows rejections rather than propagating them. It has to: a
   * rejected link would leave `queue.current` permanently rejected, so every
   * later patch would be skipped and the progress column would stop at whatever
   * the last success wrote. The action already treats a failed save as a
   * non-event by design, and the next advance re-sends every answer anyway.
   */
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const save = useCallback((patch: Parameters<typeof saveOnboardingStepAction>[0]) => {
    queue.current = queue.current
      .catch(() => undefined)
      .then(() => saveOnboardingStepAction(patch))
      .catch(() => undefined);
  }, []);

  /**
   * Mirror every screen move into the URL — `/onboarding?step=N`, the same
   * shape the Dapta adminpanel uses — so GTM's history trigger sees one
   * pageview per step without a single custom event.
   *
   * Native `history.pushState`, never `router.push`: the router would re-run
   * the server component — `me()` plus the IAM cohort probe — on every answer,
   * for a page whose state lives entirely in this client component. A PUSH per
   * move (matching the adminpanel) is what makes the browser's own back/forward
   * walk the steps; the popstate listener below is what makes the wizard follow.
   */
  const syncStepUrl = pushStep;

  // Stamp the FIRST screen on arrival — replace, not push, so question one and
  // the bare `/onboarding` are one history entry and browser-back from it still
  // EXITS the wizard instead of stepping to itself. Idempotent under
  // StrictMode's double mount: same URL both times. A direct `?step=N` load goes
  // back to bare `/onboarding` first (`WizardRestart`), so this is the only
  // writer of the first entry.
  useEffect(() => {
    window.history.replaceState(null, '', stepParam(0));
  }, []);

  // Before any other listener of the page, this component's own included.
  useEffect(hideRewind, []);

  // The browser's back/forward buttons move the wizard, not just the URL — the
  // half the adminpanel is missing. Clamped to the screens that exist, and
  // `pending` is cleared like every other index move (see `back`).
  useEffect(() => {
    const onPop = () => {
      setPending(null);
      setIndex(stepIndexFromSearch(window.location.search, questions.length + 1));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [questions]);

  /**
   * Emit `step_viewed` once per screen ARRIVAL, not once per render.
   *
   * Without the ref this fires on every state change — a keystroke in the
   * industry search, a re-render from the transition — and the funnel's view
   * count becomes a typing-speed measurement. React also mounts effects twice in
   * development StrictMode, which the same guard absorbs.
   */
  const viewed = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (viewed.current.has(stepKey)) return;
    viewed.current.add(stepKey);
    captureEvent('onboarding_step_viewed', {
      step_key: stepKey,
      step_index: index,
      // The real length, not a constant. The two cohorts run different-length
      // wizards, so a fixed total would count one against the other's
      // denominator and make both drop-off rates meaningless.
      total_steps: questions.length + 1,
      cohort,
      ...flowProps,
    });
    if (index !== 0) return;
    captureEvent('onboarding_started', { locale, cohort, ...flowProps });
    // Claim the FIRST screen on arrival. Every later screen has its `lastStep`
    // written by the answer that led to it, but nothing precedes this one — so
    // without this patch, someone who opens the wizard and quits on question one
    // is indistinguishable in the database from someone who never opened it at
    // all. Those are opposite problems: one is a wizard failing, the other is a
    // signup that never arrived.
    //
    // Harmless on a RETURN visit even though it re-announces step one: the
    // server only ever advances `lastStep`, so it cannot drag a stored
    // `template` back and misfile a finisher as a first-question quit.
    //
    // Names the cohort's OWN first screen, which is `phone` for a cold signup
    // and `role` for someone from Dapta — hardcoding `role` would have recorded
    // every cold arrival as having already cleared the phone question.
    const first = questions[0]?.key;
    if (first) save({ lastStep: first, ...flowProps });
  }, [stepKey, index, questions, locale, cohort, save, flowProps]);

  /**
   * Move to the screen after `from`, recording the one being REACHED.
   *
   * Shared by answering and by skipping, so the two can never disagree about
   * what `lastStep` should say — the bug that would follow is silent and only
   * shows up as a drop-off bucket that does not add up.
   */
  const advanceTo = useCallback(
    (from: number, patch: Record<string, string | null>) => {
      const advancing = from + 1;
      // `lastStep` names the screen being REACHED, which is what makes the
      // stored value a drop-off bucket rather than a record of the last answer.
      const reached = questions[advancing]?.key ?? 'template';
      save({ ...patch, lastStep: reached, ...flowProps });
      setIndex(advancing);
      syncStepUrl(advancing);
    },
    [questions, save, syncStepUrl, flowProps],
  );

  /** Answer the current question and advance. Choosing IS continuing — one tap. */
  const answer = useCallback(
    (value: string) => {
      if (!current) return;
      const next = { ...answers, [current.field]: value };
      // Their own words go with the option they were written under, and with
      // no other. Empty is sent as empty: it clears a text saved before.
      if (current.own) {
        if (value === current.own.value) next[current.own.field] = (words[current.own.field] ?? '').trim();
        else delete next[current.own.field];
      }
      setAnswers(next);
      setPending(null);
      captureEvent('onboarding_step_answered', {
        step_key: current.key,
        step_index: index,
        // A phone number is PII and this event goes to a shared analytics
        // project. Every other answer is an enum from a fixed list, so the value
        // is the whole point; this one says only that it was given. What they
        // wrote in their own words is not sent at all: the value says `other`.
        value: current.field === 'phone' ? '<provided>' : value,
        cohort,
        ...flowProps,
      });
      // Every answer so far, not just this one. A patch that never landed — the
      // action swallows its failures by design — is repaired by the next advance
      // instead of leaving a permanent hole in the column, and the merge ignores
      // fields it already has, so re-sending them costs nothing.
      advanceTo(index, next);
    },
    [advanceTo, answers, cohort, current, index, flowProps, words],
  );

  const back = useCallback(() => {
    setPending(null);
    // Computed rather than a functional update: the URL mirror needs the value.
    const next = Math.max(0, index - 1);
    setIndex(next);
    syncStepUrl(next);
  }, [index, syncStepUrl]);

  const finish = useCallback(
    (id: string, start: 'template' | 'chat' = 'template', given?: Record<string, string>) => {
      if (completing.current) return;
      // The answer that finishes the wizard is not in `answers` yet (its
      // state update lands after this call): the caller hands them all.
      const picked = given ?? answers;
      captureEvent('onboarding_template_picked', {
        // The chat path picks no template: it says so rather than naming the
        // `blank` it records.
        template: start === 'chat' ? 'chat' : id,
        recommended: start === 'template' && id === recommended,
        use_case: picked.useCase ?? null,
        cohort,
        ...flowProps,
      });
      completing.current = true;
      setFailed(false);
      // `async` so the scope returns a PROMISE. A non-thenable body ends the
      // transition in the same tick: `submitting` would flip straight back to
      // false, the interstitial below would never paint, the CTA would stay live
      // for the whole round trip, and a rejection would have nobody to catch it.
      startSubmit(async () => {
        // The wizard's own entries come out, leaving its first one for the
        // completion's redirect to replace: the browser's back from the home
        // never walks into the steps of a wizard that is over. BEFORE the
        // completion starts: a history move in the middle of a server action
        // makes Next's router drop the action's redirect.
        await rewindSteps();
        // The answers travel WITH the completion, so the claim writes them in
        // its own single statement and cannot lose the last one to a PATCH still
        // in flight. `locale` so the created form is named like the card.
        // Transport-safe (30s: this one call creates the account's first form):
        // a rejected invocation lands on the Failed screen with a retry, not on
        // an unhandled rejection that silently drops them back into the wizard.
        // Every completion the API answers ends in a redirect, which reaches
        // here as a REJECTION while Next's router is still on its way to the
        // address. It is the success, not a failure: and while that navigation
        // is pending, any history write of this page (the failure path's
        // `restoreStep`) makes the router drop it and refresh the wizard's
        // address instead, which the person, onboarded by then, leaves for the
        // bare /admin. That is how the script's address got lost.
        let redirected = false;
        const completion = completeOnboardingAction({
          template: id,
          role: picked.role ?? null,
          industry: picked.industry ?? null,
          industryText: picked.industryText ?? null,
          useCase: picked.useCase ?? null,
          purpose: picked.purpose ?? null,
          crm: picked.crm ?? null,
          leadVolume: picked.leadVolume ?? null,
          leadSource: picked.leadSource ?? null,
          phone: picked.phone ?? null,
          // The cohort travels too, so the server can record WHY the questions
          // this person never saw are empty. Without it a Dapta account's null
          // industry is indistinguishable from a gap in our own data.
          cohort,
          locale,
          ...(start === 'chat' ? { start } : {}),
          ...(hub
            ? {
                flow: 'hub' as const,
                playbook: hub.playbook,
                ...(hub.playbookLocale ? { playbookLocale: hub.playbookLocale } : {}),
              }
            : {}),
        }).catch((e: unknown) => {
          // Next's public way to tell its own control flow (the redirect)
          // from a failure: it rethrows the first and lets the second through.
          try {
            unstable_rethrow(e);
          } catch {
            redirected = true;
            return null;
          }
          throw e;
        });
        const result = await callAction(() => completion, { timeoutMs: 30_000 });
        // Only a FAILURE returns: every path where the API answered ends in a
        // redirect, which throws. `/admin` is not a fallback while the claim is
        // unwritten — the first-run gate reads the same column this request
        // failed to set and would bounce them back into a wizard remounted at
        // question one, with their answers gone. Say so, and offer a retry.
        if (redirected) {
          setLanding(true);
          return;
        }
        if (result && !result.ok) {
          setChatPicked(start === 'chat');
          setFailed(true);
          // The address is the first step's since the rewind: back to the
          // screen they are on, or the tags count a view of step one. Only
          // once the completion settled: one that timed out here may still
          // answer, and its redirect must find the history as it left it.
          void completion.then(
            () => {
              if (!redirected) restoreStep(index);
            },
            () => restoreStep(index),
          );
        }
        completing.current = false;
      });
    },
    [answers, cohort, locale, recommended, hub, flowProps, index],
  );

  // The resource hub's door where the home leads with Dapti: nothing to ask,
  // so the wizard completes as soon as it opens (once, a strict-mode second
  // run included) and the person lands on Dapti with their guide.
  const autoFinished = useRef(false);
  useEffect(() => {
    if (!hubToChat || autoFinished.current) return;
    autoFinished.current = true;
    save({ lastStep: 'template', ...flowProps });
    finish('blank', 'chat', {});
  }, [hubToChat, finish, save, flowProps]);

  const stage = onTemplates ? TEMPLATE_STAGE : QUESTION_STAGE;

  // The form is being created and a redirect is on its way. Nothing here is
  // actionable any more, so the screen becomes an interstitial rather than a
  // disabled copy of itself — a frozen page with a greyed-out button reads as a
  // hang, and this is the last thing before a screen they have never seen.
  // No question on the hub's door to Dapti: the wizard is only its creating screen.
  if (submitting || landing || (hubToChat && !failed)) return <CreatingScreen m={m} guide={Boolean(hub)} />;
  // The completion did not go through. The answers are still in state, so
  // retrying is one button and nothing has to be re-answered.
  if (failed) {
    if (chatPicked) return <FailedScreen m={m} onRetry={() => finish('blank', 'chat')} />;
    return <FailedScreen m={m} onRetry={() => finish(recommended ?? FALLBACK_TEMPLATE)} />;
  }

  return (
    <div className="pf ob" style={OB_STYLE}>
      {/* The renderer's topbar: back · logo · spacer, on a `40px 1fr 40px` grid
          that centres the mark against the bar rather than against whatever
          space the back button leaves over. */}
      <header className="pf__topbar">
        <div className="pf__topbar-inner">
          {index > 0 ? (
            <button type="button" className="pf__back" onClick={back} aria-label={m.back}>
              ←
            </button>
          ) : (
            <span className="pf__back pf__back--placeholder" />
          )}
          <span className="ob__brand">
            <FormsLockup className="ob__logo ob__logo--wide" title="dForms" />
            <FormsMark className="ob__logo ob__logo--compact" title="dForms" />
          </span>
          <span className="pf__back pf__back--placeholder" />
        </div>
        {/* Where a real form puts `FormProgress`. Same slot, same job. */}
        <StageBar m={m} stage={stage} guide={Boolean(hub)} />
      </header>

      <div className="pf__body">
        <div className="pf__inner">
          {current ? (
            <div className="pf__content pf-animate" key={current.key}>
              <div className="pf__question-wrap">
                <p className="ob__eyebrow">
                  {fill(hub ? m.hub.progress : m.progress, { current: index + 1, total: questions.length })}
                </p>
                <h1 className="pf__question">{current.step.question}</h1>
                {current.step.helper ? <p className="pf__helper">{current.step.helper}</p> : null}
              </div>

              <div className="pf__fields" ref={fieldsRef}>
                {current.step.type === 'phone' ? <p className="ob__label">{m.phone.label}</p> : null}
                <StepInput
                  // The phone reads its default only once, when it mounts.
                  key={phoneStart}
                  step={
                    current.step.type === 'phone' && phoneStart
                      ? { ...current.step, phoneDefaultCountry: phoneStart }
                      : current.step
                  }
                  value={
                    current.step.type === 'phone'
                      ? draft
                      : current.step.type === 'slider'
                        ? sliderDraft
                        : chosen
                  }
                  answers={answers}
                  // Cards report through `onSelect`, and for them choosing IS
                  // continuing, but for the one that asks for a text. The
                  // dropdown also reports through `onSelect`, but its pick only
                  // ARMS the Next button below: a pick that collapses a
                  // filtered list should not also yank the screen.
                  // `onChange` carries the two continuous inputs: phone digits
                  // and the slider's drag, neither of which has a "done" signal
                  // of its own. `onFieldChange` stays a no-op — no step type
                  // here is multi-field.
                  onSelect={(value) =>
                    current.step.type === 'dropdown' || value === current.own?.value ? setPending(value) : answer(value)
                  }
                  onChange={(v) =>
                    current.step.type === 'slider'
                      ? setSliderDraft(Number(v ?? LEAD_VOLUME_SLIDER.default))
                      : setDraft(String(v ?? ''))
                  }
                  onFieldChange={() => {}}
                  dropdownPlaceholder={m.industry.placeholder}
                  dropdownEmpty=""
                  // An industry the list does not have: what they typed goes
                  // in the field below, under "Other".
                  dropdownFreeText={{
                    label: m.industry.useText,
                    // Their own words: starred in recordings, like the field.
                    className: PRIVATE,
                    onPick: (text) => {
                      setWords((w) => ({ ...w, industryText: text.slice(0, ONBOARDING_TEXT_MAX) }));
                      setPending('other');
                    },
                  }}
                  optionIcon={(option) => {
                    const icon = current.optionIcons?.[option.value];
                    return icon ? <i className={`pi ${icon}`} /> : null;
                  }}
                  locale={locale}
                />

                {own ? (
                  <OwnWords
                    own={own}
                    value={ownWords}
                    onChange={(text) => setWords((w) => ({ ...w, [own.field]: text }))}
                    onEnter={() => {
                      if (!ownMissing) answer(chosen);
                    }}
                  />
                ) : null}

                {/* The screens that cannot know when the person is done get a
                    button: typing (phone, their own words), dragging (slider),
                    and the dropdown, whose pick arms this Next instead of
                    advancing. */}
                {current.step.type === 'phone' ? (
                  <button
                    type="button"
                    className="pf__btn ob__cta"
                    disabled={!phoneUsable}
                    onClick={() => answer(draft.trim())}
                  >
                    {m.next}
                  </button>
                ) : null}
                {current.step.type === 'dropdown' || own ? (
                  <button
                    type="button"
                    className="pf__btn ob__cta"
                    disabled={!chosen || ownMissing}
                    onClick={() => answer(chosen)}
                  >
                    {m.next}
                  </button>
                ) : null}
                {current.step.type === 'slider' ? (
                  <button
                    type="button"
                    className="pf__btn ob__cta"
                    // Never disabled: the default (0) is a real answer — "no
                    // leads yet" — not a missing one.
                    onClick={() => answer(leadVolumeBucket(sliderDraft))}
                  >
                    {m.next}
                  </button>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="pf__content pf-animate" key="template">
              <div className="pf__question-wrap">
                {/* On their way to a guide, the last screen is the guide's:
                    where they land is the playbook (actions.ts). */}
                <h1 className="pf__question">{hub ? m.hub.question : m.templates.question}</h1>
                <p className="pf__helper">{hub ? m.hub.helper : m.templates.helper}</p>
              </div>

              <div className="pf__fields">
                {/* One button, no choice to make: the answers already say what
                    the form is for. With the chat with Dapti it goes to the
                    chat (`blank` is what the completion records as the
                    template, the first form is made there); without it, the
                    template of their use case is created and opened in the
                    builder, `lead-qualifier` when the use case has none. */}
                <button
                  type="button"
                  className="pf__btn ob__cta"
                  data-testid="onboarding-create"
                  onClick={() => (chat ? finish('blank', 'chat') : finish(recommended ?? FALLBACK_TEMPLATE))}
                >
                  {hub ? m.hub.cta : m.templates.cta}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The text field under "Something else" and "Other industry". It opens because
 * of a tap on that option, so it takes the focus: on a phone that also brings
 * it into view over the keyboard.
 */
function OwnWords({
  own,
  value,
  onChange,
  onEnter,
}: {
  own: WizardOwnWords;
  value: string;
  onChange: (text: string) => void;
  onEnter: () => void;
}) {
  const id = useId();
  return (
    <div className="ob__own">
      <label className="ob__label" htmlFor={id}>
        {own.label}
      </label>
      <input
        id={id}
        type="text"
        className="pf-input"
        data-testid="onboarding-own-words"
        value={value}
        maxLength={ONBOARDING_TEXT_MAX}
        placeholder={own.placeholder}
        aria-required={own.required || undefined}
        autoComplete="off"
        autoFocus
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // Enter that ends a composition (accents, an IME) is not a "go on".
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          onEnter();
        }}
      />
    </div>
  );
}

/**
 * The interstitial between "Create my form" and the screen after it.
 *
 * The wait is real work (the API claims completion, stores the answers and,
 * where there is no chat with Dapti, creates the form) and it is the last thing
 * that happens before the person sees a screen they have never seen before. A moving
 * bar reads as progress where a spinner reads as a stall, and the same pattern
 * is already what a respondent gets on a form's reveal step, so this is the
 * product's own loading language rather than a new one.
 */
function CreatingScreen({ m, guide = false }: { m: Messages; guide?: boolean }) {
  // On their way to a guide (the `hub` flow) the wait opens the guide: where the
  // home leads with Dapti, nothing was even answered.
  const headline = guide ? m.hub.creating : m.creating;
  return (
    <div className="pf ob ob--creating" style={OB_STYLE}>
      <div className="ob__creating">
        <FormsMark className="ob__creating-mark" title="dForms" />
        <h1 className="ob__creating-headline">{headline}</h1>
        <p className="ob__creating-sub">{guide ? m.hub.creatingSubtitle : m.creatingSubtitle}</p>
        {/* `role="progressbar"` with no value: indeterminate, which is the
            honest reading: there is one round trip, not measurable steps. */}
        <div className="ob__creating-track" role="progressbar" aria-label={headline}>
          <div className="ob__creating-fill" />
        </div>
      </div>
    </div>
  );
}

/**
 * The completion failed and there is nowhere safe to send them.
 *
 * The dashboard is not that place: the claim is unwritten, so the first-run gate
 * would read the same NULL column and redirect them back into a wizard that
 * remounts with none of their answers. Standing still and saying so keeps the
 * answers alive in state, which makes the retry one click.
 *
 * Same shell as the interstitial it replaces, so nothing jumps between the two.
 */
function FailedScreen({ m, onRetry }: { m: Messages; onRetry?: () => void }) {
  return (
    <div className="pf ob ob--creating" style={OB_STYLE}>
      <div className="ob__creating" role="alert">
        <FormsMark className="ob__creating-mark" title="dForms" />
        <h1 className="ob__creating-headline">{m.error.headline}</h1>
        <p className="ob__creating-sub">{m.error.body}</p>
        {onRetry ? (
          <button type="button" className="pf__btn ob__cta" onClick={onRetry}>
            {m.error.retry}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The three stages, always all visible.
 *
 * Stage 1 is complete before this component ever renders — they signed in to get
 * here — and showing it ticked is the point: the wizard opens already one third
 * done rather than at zero.
 */
function StageBar({ m, stage, guide = false }: { m: Messages; stage: number; guide?: boolean }) {
  const labels = [m.stages.account, m.stages.profile, guide ? m.hub.stage : m.stages.firstForm];
  return (
    <ol className="ob__stages">
      {labels.map((label, i) => {
        const n = i + 1;
        const state = n < stage ? 'done' : n === stage ? 'current' : 'todo';
        return (
          <li key={label} className="ob__stage" data-state={state}>
            <span className="ob__stage-mark" aria-hidden="true">
              {state === 'done' ? '✓' : n}
            </span>
            <span className="ob__stage-label">{label}</span>
          </li>
        );
      })}
    </ol>
  );
}
