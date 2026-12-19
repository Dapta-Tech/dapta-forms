'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { publicFormPath, t } from '@quill/shared';
import type { OnboardingUseCase } from '@quill/types';
import { callAction, isTransportError } from '@/lib/call-action';
import { captureEvent } from '@/lib/product-analytics';
import { prefersReducedMotion } from '@/lib/reduced-motion';
import type { DaptiChatMessage } from '@/lib/dapti/chat-state';
import { waitingBlock, type DaptiBlock } from '@/lib/dapti/dcb';
import { BUILT_PAUSE_MS, BUILT_SCREEN, buildScreen, isBuilt } from '@/lib/dapti/build-stages';
import { onboardingStartFor, type DaptiOnboardingAbout, type DaptiOnboardingTurn } from '@/lib/dapti/onboarding-context';
import { normalizeOnboardingWebsite } from '@/lib/dapti/onboarding-website';
import { ONB_FUNNEL_EVENTS, claimOnbFunnelEvent, onbFunnelProperties, type OnbFunnelEvent } from '@/lib/dapti/onboarding-funnel';
import {
  MAX_QUESTION_LENGTH,
  MAX_QUESTIONS,
  ONBOARDING_QUESTIONS_ID,
  addQuestion,
  buildMessage,
  isPastedList,
  mergeQuestions,
  parsePastedQuestions,
  proposedQuestions,
} from '@/lib/dapti/onboarding-questions';
import { fetchPreviewForm, type DaptiPreviewForm } from '@/lib/dapti/preview-form';
import { pollStoredReply, turnStillRunning } from '@/lib/dapti/recovery';
import { readInflight, readStoredConversation, storeConversation } from '@/lib/dapti/conversation-store';
import type { DaptiStoredAssistantMessage } from '@/lib/dapti/resume';
import { bareDformsTool } from '@/lib/dapti/write-tools';
import {
  adoptKept,
  advanceScript,
  backToStep,
  beforeBuild,
  declinedOnScreen,
  demoTurn,
  dropForm,
  endScript,
  endTurn,
  failTurn,
  movedOn,
  nameScriptConversation,
  NO_CONVERSATION,
  patchScript,
  readScript,
  SCRIPT_MAX_AGE_MS,
  scriptContextOwns,
  scriptOwns,
  scriptTurn,
  startScript,
  readsTypedWebsite,
  startTurn,
  storeScript,
  takeTypedWebsite,
  withLiveForm,
  type DaptiScriptBrandChoice,
  type DaptiScriptData,
  type DaptiScriptDrafts,
  type DaptiScriptState,
  type DaptiScriptTurnOut,
} from '@/lib/dapti/script';
import { DAPTI_SCRIPTS, GENERAL_SCRIPT } from '@/lib/dapti/script-general';
import {
  recursosData,
  recursosOfferAccepted,
  recursosOfferDeclined,
  recursosRecsAnswered,
  recursosRecsDone,
  recursosRecsSent,
  recursosRecsTurn,
  startRecursosScript,
  type RecursosArrival,
} from '@/lib/dapti/script-recursos';
import { nextScriptLine, scriptTypingMs } from '@/lib/dapti/script-typing';
import { playbookPdfHref } from '@/lib/playbooks';
import { startDownload } from '@/components/playbooks/playbook-pdf';
import { publishFormAction } from '../../actions';
import { findOnboardingFormAction, readOnboardingBrandAction, readWorkspaceBrandAction, saveOnboardingBrandAction } from '../../dapti-onboarding-actions';
import { claimOnboardingCelebrationAction, finishOnboardingLaterAction } from '../../onboarding-exit-actions';
import type { ReferralLock } from '@/lib/referral-lock';
import type { DaptiConnectKind } from '@/lib/dapti/after-publish';
import type { DaptiMessages } from './dapti-blocks';
import type { DaptiScriptedAnswer, DaptiSelect, DaptiSend } from './dapti-chat';
import {
  BrandBlock,
  BrandSummary,
  BuildProgressBlock,
  BusinessBlock,
  LaterButton,
  LaterFailed,
  LogoInputBlock,
  NextStepsBlock,
  PartialBlock,
  QuestionsBlock,
  QuestionsFailedBlock,
  QuestionsInputBlock,
  ScanProgressBlock,
  UrlInputBlock,
  hasBrand,
  hostOf,
  logoAddress,
  type BusinessAnswer,
  type LaterState,
  type NextStepsState,
} from './dapti-script-cards';
import { ScriptAnswer, ScriptMessage } from './dapti-script-parts';
import { BadgeBlock, Confetti, ConnectBlock, ShareBlock, type ShareVia } from './dapti-script-after';
import { RecursosGuideView, RecursosOfferView, ScriptTyping, recursosLines } from './dapti-script-recursos';

/**
 * The scripted onboarding on the Dapti home (`lib/dapti/script.ts`): the hook
 * that runs a script beside the chat. The steps are drawn by the page alone,
 * as messages of Dapti with a card under each (`dapti-script-cards.tsx`); only
 * two send a message for the person, the one that asks for the questions and
 * the one that builds. Dapti does the work of each, and what it answers comes
 * back here (`onTurnEnd`): the script alone says what comes next, and whatever
 * happens to a turn, the person is left with a button.
 */

// --- The hook ------------------------------------------------------------------------

/** The props every script event carries, to slice it like the chat's. */
type EventProps = () => Record<string, unknown>;

export interface DaptiScriptHandle {
  /** A script is on screen now (its views belong to the conversation shown). */
  active: boolean;
  /**
   * The script is in progress (from the first render of an arrival): the
   * shell holds back its interruptions meanwhile (`scriptOnScreen`).
   */
  running: boolean;
  /** The steps answered, each where it was answered in the conversation (`DaptiChat`'s `scriptAt`). */
  at: ReadonlyMap<number, ReactNode>;
  /** The step on screen, under the conversation. Null while Dapti answers. */
  after: ReactNode;
  /** How Dapti's answers are drawn (`DaptiChat`'s `scriptedAnswer`). */
  scriptedAnswer: DaptiScriptedAnswer | null;
  /** `DaptiChat`'s `onboardingFor`: what a turn going out tells Dapti. */
  onboardingFor: (question: string) => DaptiOnboardingTurn | null;
  /** The person sent a message (the chat's `onQuestion`). */
  onQuestion: (question: string) => void;
  /** A form was created in the running turn. */
  onFormCreated: (formId: string) => void;
  /** Dapti published a form (its own card, not the script's button). */
  onFormPublished: (formId: string) => void;
  /** Dapti named the conversation. */
  onConversation: (conversationId: string) => void;
  /** A turn ended, however it did (`DaptiScriptTurnEnd`). */
  onTurnEnd: (end: DaptiScriptTurnEnd) => void;
  /** "New conversation", or another conversation opened: a running script ends there. */
  leave: () => void;
  /**
   * The conversation the script started cannot be read (deleted, not listed
   * yet, or Dapti down). A running script lets go of it and goes on in the
   * empty chat, on the same step with everything answered; its next turn
   * starts another. Says whether it did.
   */
  releaseConversation: (conversationId: string) => boolean;
  /** The script is sending a turn by itself right now (no tap behind it): the page stays on the tab it is on. */
  sendingAlone: () => boolean;
  /** The build runs: the screens the preview opens are its own, and take no one's focus. */
  building: boolean;
  /** The screen the preview opens on what the build just saved, a new `tick` per stage. */
  buildFocus: { key: string; tick: number } | null;
  /**
   * The person took the preview (moved in it, a card opened one of its
   * questions, another form): the build no longer moves it once it is over,
   * and it does not go back to the start by itself.
   */
  holdPreview: () => void;
  /** A form the preview found deleted: when it is the script's, the script goes back to the questions. */
  onFormGone: (formId: string) => void;
}

/**
 * How a turn ended, for the script. `finished`: Dapti closed it. `recovered`:
 * its stored answer was found after a drop or a reload. `stopped`: the person
 * pressed Stop. `refused`: it never ran. `lost`: the page stopped hearing it
 * and found no answer; Dapti may still be writing.
 */
export interface DaptiScriptTurnEnd {
  how: 'finished' | 'recovered' | 'stopped' | 'refused' | 'lost';
  /** The forms its stored answer touched. */
  formIds?: readonly string[];
  /** The block it waits on (`DaptiTurnEnd.closing`). */
  closing?: DaptiBlock | null;
  /** It hit the free messages' limit. */
  gated?: boolean;
  /** It published a form (a stored answer only says which tools ran). */
  published?: boolean;
}

/** How a turn ended whose stored answer was found. */
export function recoveredEnd(reply: DaptiStoredAssistantMessage): DaptiScriptTurnEnd {
  return {
    how: 'recovered',
    formIds: reply.formIds,
    closing: waitingBlock(reply.text),
    published: reply.tools.some((tool) => tool.status === 'done' && bareDformsTool(tool.name) === 'publish_form'),
  };
}

/** The closing select of the build (contract shared with Dapti's dForms skill): the form is whole. */
export const ONBOARDING_CLOSING_ID = 'dforms-onboarding';

/** How the page looks for what a lost build left (`settleLost`). */
export const LOST_BUILD_TIMING = { pollMs: 5_000, quietMs: 60_000, capMs: 300_000 };

/**
 * How a build approved again after a Stop looks for the form the stopped one
 * may still save: every `pollMs` until `windowMs` after the Stop, never less
 * than one look.
 */
export const STOPPED_BUILD_TIMING = { pollMs: 2_000, windowMs: 10_000 };

/**
 * How the person arrived from the wizard: the general script for its use
 * case, or the resource hub's with what the server read on arrival
 * (`lib/dapti/recursos-server.ts`).
 */
export type DaptiScriptArrival = {
  useCase: OnboardingUseCase;
  /** The domain of their company email, for the website field: they still send it. */
  domain?: string | null;
  /** What they wrote in the wizard (`purpose`, `industry`). Absent when it asked nothing. */
  about?: DaptiOnboardingAbout | null;
  /** The CRM they use and the country of their phone (`onboardingArrival`). */
  crm?: string;
  phoneCountry?: string;
} & ({ flow: 'general' } | { flow: 'recursos'; recursos: RecursosArrival });

/** The script an arrival starts. */
export function arrivalScript(arrival: DaptiScriptArrival, now: number = Date.now()): DaptiScriptState {
  const start = onboardingStartFor(arrival.useCase);
  const known: Partial<DaptiScriptData> = {
    ...(arrival.about && Object.values(arrival.about).some(Boolean) ? { about: arrival.about } : {}),
    ...(arrival.crm ? { crm: arrival.crm } : {}),
    ...(arrival.phoneCountry ? { phoneCountry: arrival.phoneCountry } : {}),
    ...(arrival.domain ? { drafts: { website: arrival.domain } } : {}),
  };
  if (arrival.flow === 'recursos') return startRecursosScript({ ...recursosData(start, arrival.recursos), ...known }, now);
  return startScript(GENERAL_SCRIPT, { start, ...known }, now);
}

/** The PostHog event of a `recursos` step shown for the first time (the general ones only have `onboarding_script_step_shown`). */
const RECURSOS_STEP_EVENTS: Readonly<Record<string, string>> = {
  guide: 'onb_recursos_guide_shown',
  offer: 'onb_recursos_offer_shown',
};

/**
 * The workspace's kept script as this page can go on with it, closed (and
 * stored so) when it ran too long, or when a form went live without it.
 */
function keptScript(workspace: string, hasLiveForm: boolean): DaptiScriptState | null {
  const kept = readScript(workspace);
  if (kept?.status !== 'running') return kept;
  const known = Date.now() - kept.startedAt > SCRIPT_MAX_AGE_MS ? endScript(kept, 'expired') : adoptKept(DAPTI_SCRIPTS[kept.flow], kept);
  const s = hasLiveForm ? withLiveForm(known) : known;
  if (s !== kept) storeScript(workspace, s);
  return s;
}

/** The look the brand step opens on: what they were changing, the workspace's own kit, or what the site (or they) gave. */
function brandStart(d: DaptiScriptData): DaptiScriptBrandChoice {
  if (d.drafts?.brand) return d.drafts.brand;
  const from = hasKit(d) ? d.kit! : (d.brand ?? {});
  const look = from as DaptiScriptBrandChoice;
  return {
    logo: d.logo ?? look.logo ?? undefined,
    primaryColor: look.primaryColor ?? undefined,
    background: look.background ?? undefined,
    fontFamily: look.fontFamily ?? undefined,
  };
}

const BRAND_KEYS = ['logo', 'primaryColor', 'background', 'fontFamily'] as const;

function hasKit(d: DaptiScriptData): boolean {
  return Boolean(d.kit && hasBrand(d.kit as DaptiScriptBrandChoice));
}

const isSelect = (block: DaptiBlock | null | undefined): block is DaptiSelect => block?.type === 'dcb-select';

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/**
 * Runs a script beside the Dapti chat. `arrival` is the wizard's answer when
 * the person just came from it choosing Dapti: a workspace that never had a
 * script starts this one; one that had any (running or done) never starts
 * another, it picks up where the kept one is.
 */
export function useDaptiScript({
  workspace,
  accountCode,
  m,
  arrival,
  hasLiveForm,
  badgeOffer = null,
  conversationId,
  restoring,
  messageCount,
  sendRef,
  chatRecovering = false,
  previewForm,
  previewInSight,
  eventProps,
  locale = null,
  staff = false,
  formOnScreen = null,
  onForm,
  onPublished,
  onShowPreview,
  onExit,
  onMovedOn,
}: {
  /** The workspace's account id: the script is kept under it. */
  workspace: string;
  accountCode: string;
  m: DaptiMessages;
  arrival: DaptiScriptArrival | null;
  /** The workspace has a published form when the page loads. */
  hasLiveForm: boolean;
  /**
   * The person's referral program, when it can remove the badge of this
   * workspace's forms (they own it, the badge shows, the goal is not reached):
   * the step after sharing offers it. Null: that step is skipped.
   */
  badgeOffer?: ReferralLock | null;
  conversationId: string | null;
  /** The home still reads the conversation this tab had open: nothing is sent meanwhile. */
  restoring: boolean;
  /** How many messages the conversation on screen has now. */
  messageCount: () => number;
  sendRef: MutableRefObject<DaptiSend | null>;
  /**
   * The chat looks for a lost turn's answer (after a reload, up to
   * `DAPTI_RECOVERY_TIMING.reloadWindowMs`) and takes no message meanwhile:
   * the buttons that send one wait, and say so.
   */
  chatRecovering?: boolean;
  /** The form the live preview last read: the stages of the build, and the public link without another read. */
  previewForm: DaptiPreviewForm | null;
  /** The preview can be looked at without a tap here (a phone has its own card to it). */
  previewInSight: boolean;
  eventProps: EventProps;
  /** The page's language, for the funnel's events (`onboarding-funnel.ts`). */
  locale?: string | null;
  /** The person is on the deployment's own team (`/v1/me.staff`): the funnel can leave them out. */
  staff?: boolean;
  /** The form the person has in front of them now (the preview beside the chat, or a phone's Preview tab), once it is drawn. */
  formOnScreen?: string | null;
  /** The script found its form (or a new draft of it) without a stream: the preview shows it. */
  onForm: (formId: string) => void;
  /** A form was published from the script: the preview and the page's figures read again. */
  onPublished: (formId: string) => void;
  /** Bring the preview back into sight. */
  onShowPreview: () => void;
  /** The person left the guided onboarding: the page reads its shell again. */
  onExit: () => void;
  /** Another tab took the script further than this one: the page has to be read again. */
  onMovedOn: () => void;
}): DaptiScriptHandle {
  // An arrival is drawn at once (the server's render too): no empty start page first.
  const [state, setState] = useState<DaptiScriptState | null>(() => (arrival ? arrivalScript(arrival, 0) : null));
  // The latest one, always ahead of what is drawn: what is being typed is kept
  // here with no new drawing (`keepDraft`), so a drawing never writes it back.
  const stateRef = useRef(state);
  // What the callbacks read of this render, whatever moment they run at.
  const live = useRef({ m, messageCount, eventProps, locale, staff, previewForm, onForm, onPublished, onExit, onMovedOn });
  live.current = { m, messageCount, eventProps, locale, staff, previewForm, onForm, onPublished, onExit, onMovedOn };
  // The kept script names its flow: a reload draws the resource hub's steps with no arrival.
  const flow = state?.flow ?? arrival?.flow ?? 'general';
  const def = DAPTI_SCRIPTS[flow];
  const capture = useCallback(
    (event: string, extra: Record<string, unknown> = {}) => captureEvent(event, { ...live.current.eventProps(), flow, ...extra }),
    [flow],
  );
  const here = useCallback(() => live.current.messageCount(), []);
  /**
   * A step of the onboarding funnel (`onboarding-funnel.ts`): once per
   * journey (this script), a reload included, with closed properties only.
   */
  const funnel = useCallback(
    (event: OnbFunnelEvent, extra: Record<string, unknown> = {}) => {
      const s = stateRef.current;
      if (!s || !claimOnbFunnelEvent(workspace, s.startedAt, event)) return;
      const { device } = live.current.eventProps();
      const base = {
        device: typeof device === 'string' ? device : undefined,
        locale: live.current.locale ?? undefined,
        path: s.flow === 'recursos' ? 'guide' : 'general',
        useCase: s.data.start,
        staff: live.current.staff,
      };
      captureEvent(event, onbFunnelProperties(event, base, extra));
    },
    [workspace],
  );

  /** The home's mount effect ran (and it has not left): until then the state is the first render's. */
  const mounted = useRef(false);
  /** The storage took no write: what it keeps says nothing about this tab. */
  const unkept = useRef(false);
  /**
   * Another tab took the same script further: this one is an old copy of it.
   * It changes nothing any more, or it would put the script back where it is.
   */
  const behind = useCallback((): boolean => {
    const mine = stateRef.current;
    return Boolean(mine && !unkept.current && movedOn(DAPTI_SCRIPTS[mine.flow], mine, readScript(workspace)));
  }, [workspace]);
  /** The same, as the person (or the page) acts on it: the page is read again, on the step the script is on now. */
  const overtaken = useCallback((): boolean => {
    if (!behind()) return false;
    if (mounted.current) live.current.onMovedOn();
    return true;
  }, [behind]);

  /** Keep a new state: drawn, stored, and each step it shows for the first time reported. */
  const commit = useCallback(
    (next: DaptiScriptState | null) => {
      if (overtaken()) return;
      const prev = stateRef.current;
      stateRef.current = next;
      setState(next);
      if (!next || next === prev) return;
      unkept.current = !storeScript(workspace, next);
      const shown = prev && prev.startedAt === next.startedAt ? prev.trail.length : 0;
      for (const step of next.trail.slice(shown)) {
        capture('onboarding_script_step_shown', { step });
        if (step === 'website') funnel(ONB_FUNNEL_EVENTS.websiteAsked);
        const recursos = next.flow === 'recursos' ? RECURSOS_STEP_EVENTS[step] : undefined;
        if (recursos) {
          const ctx = next.data.recursos;
          captureEvent(recursos, {
            ...live.current.eventProps(),
            guide: next.data.guide ?? null,
            ...(step === 'guide' ? { recs: ctx?.recs.length ?? 0, persona: Boolean(ctx?.handle) } : {}),
            ...(step === 'offer' ? { offer: ctx?.offer ?? null } : {}),
          });
        }
      }
      if (prev?.status === 'running' && next.status === 'done') capture('onboarding_script_ended', { step: next.step, ended_by: next.endedBy });
    },
    [workspace, capture, funnel, overtaken],
  );

  /** The script on this step now, waiting for the person; null otherwise. */
  const on = useCallback(
    (step: string): DaptiScriptState | null => {
      const s = stateRef.current;
      return s && s.status === 'running' && s.step === step && !overtaken() ? s : null;
    },
    [overtaken],
  );
  /** The step got its answer. */
  const answer = useCallback(
    (step: string, patch: Partial<DaptiScriptData> = {}) => {
      const s = on(step);
      if (s) commit(advanceScript(def, s, step, patch, here()));
    },
    [on, commit, def, here],
  );
  /** What is being typed, kept as it is typed. Not drawn again: the field has it. */
  const keepDraft = useCallback(
    (draft: Partial<DaptiScriptDrafts>) => {
      const s = stateRef.current;
      if (!s || s.status !== 'running' || overtaken()) return;
      const next = patchScript(s, { drafts: { ...s.data.drafts, ...draft } });
      stateRef.current = next;
      unkept.current = !storeScript(workspace, next);
    },
    [workspace, overtaken],
  );

  /**
   * The state the turn's callbacks act on. The chat is a child of the home, so
   * its effects run before this hook's mount effect: a turn the person left
   * running replays what it missed (the form it created, its end) in the
   * chat's own mount, when the state is still the first render's (null with
   * no arrival). Read from the tab then, as the mount effect will, so none of
   * it is lost. Never while rendering: the server's render has no storage.
   * Null too in a tab left behind: its turns are none of the script's.
   */
  const current = useCallback((): DaptiScriptState | null => {
    if (!mounted.current && stateRef.current === null) {
      const kept = keptScript(workspace, hasLiveForm);
      if (kept) {
        stateRef.current = kept;
        setState(kept);
      }
    }
    return behind() ? null : stateRef.current;
  }, [workspace, hasLiveForm, behind]);

  const conversationRef = useRef(conversationId);
  conversationRef.current = conversationId;

  // --- The form ---

  /** The form is there: what is left is to see it, publish it or finish later. */
  const toNext = useCallback(
    (formId: string) => {
      const s = stateRef.current;
      if (!s || s.status !== 'running') return;
      const { partial: _partial, buildFailed: _failed, askFailed: _ask, writing: _writing, ...data } = s.data;
      const trail = [...s.trail, 'build', 'next'].filter((id, i, all) => all.indexOf(id) === i);
      commit({ ...endTurn(s), step: 'next', trail, anchors: { ...s.anchors, [s.step]: here() }, data: { ...data, formId, ready: true } });
      funnel(ONB_FUNNEL_EVENTS.formReady);
    },
    [commit, here, funnel],
  );
  /** The build stopped halfway: what is saved stays, with the way to finish it. With no form, back to the list. */
  const toPartial = useCallback(
    async (formId: string | null, patch: Partial<DaptiScriptData> = {}) => {
      const s = stateRef.current;
      if (!s || s.status !== 'running') return;
      if (!formId) {
        commit(backToStep(failTurn(s), 'questions', patch));
        return;
      }
      commit(patchScript(endTurn(s), { ...patch, formId, partial: { publishable: false }, buildFailed: undefined }));
      const form = await fetchPreviewForm(formId);
      const now = on('build');
      if (!now || now.turn || now.data.formId !== formId || !now.data.partial) return;
      if (form === 'gone') commit(dropForm(now));
      // It was there after all: its questions and its ending are saved.
      else if (form && isBuilt(form.config)) toNext(formId);
      else if (form?.config.steps.length) commit(patchScript(now, { partial: { publishable: true } }));
    },
    [commit, on, toNext],
  );

  /**
   * A build whose end the page never heard: Dapti may still be writing. The
   * draft says: whole, the script goes on; still changing (or Dapti says the
   * turn runs), it waits; otherwise it is what it is, half built. Nothing is
   * ever sent meanwhile: two builds would write over each other.
   */
  const settling = useRef<AbortController | null>(null);
  const [checking, setChecking] = useState(false);
  const settleLost = useCallback(async () => {
    settling.current?.abort();
    const mine = new AbortController();
    settling.current = mine;
    setChecking(true);
    const since = Date.now();
    let seen: number | null = null;
    // A form that cannot be read for now gets the same minute; with no form there is nothing to wait for.
    let changedAt = stateRef.current?.data.formId ? since : 0;
    const building = () => {
      const s = stateRef.current;
      return !mine.signal.aborted && s?.status === 'running' && s.turn?.kind === 'build' ? s : null;
    };
    for (let s = building(); s; s = building()) {
      const turn = s.turn!;
      const formId = s.data.formId ?? null;
      const form = formId ? await fetchPreviewForm(formId, mine.signal) : null;
      if (!building()) break;
      if (form === 'gone') {
        commit(dropForm(endTurn(s)));
        break;
      }
      if (form && form.updatedAt !== seen) {
        changedAt = seen === null ? form.updatedAt : Date.now();
        seen = form.updatedAt;
        live.current.onForm(form.id);
        if (isBuilt(form.config)) {
          toNext(form.id);
          break;
        }
      }
      const runs = s.conversationId ? await turnStillRunning(s.conversationId, mine.signal) : false;
      if (!building()) break;
      if (!runs && !formId) {
        // It ended, and no stream said which form it made: its stored answer does, or the workspace.
        const found = s.conversationId
          ? await pollStoredReply({ conversationId: s.conversationId, question: turn.text, sentAt: turn.at }, { windowMs: 0, signal: mine.signal })
          : null;
        const stored = found?.reply.formIds[0];
        const res = stored ? null : await callAction(() => findOnboardingFormAction(Date.now() - turn.at, workspace));
        const made = stored ?? (isTransportError(res) ? null : res);
        const now = building();
        if (!now) break;
        if (made) {
          commit(patchScript(now, { formId: made }));
          changedAt = Date.now();
          continue;
        }
      }
      const quiet = !runs && Date.now() - changedAt >= LOST_BUILD_TIMING.quietMs;
      if (quiet || Date.now() - since >= LOST_BUILD_TIMING.capMs) {
        void toPartial(formId, { buildFailed: true, failures: (s.data.failures ?? 0) + 1 });
        break;
      }
      await sleep(LOST_BUILD_TIMING.pollMs);
    }
    if (settling.current === mine) {
      settling.current = null;
      setChecking(false);
    }
  }, [commit, toNext, toPartial, workspace]);

  const publicUrl = useCallback(
    async (formId: string): Promise<string | null> => {
      const read = live.current.previewForm;
      const form = read?.id === formId ? read : await fetchPreviewForm(formId);
      return form && form !== 'gone' ? `${window.location.origin}${publicFormPath(accountCode, form.slug)}` : null;
    },
    [accountCode],
  );
  /**
   * Dapti published it from the conversation (or the person did, in the
   * builder the preview links to): the same as the script's own button. The
   * form says whether it is live.
   */
  const formPublished = useCallback(
    (formId: string, by: 'dapti' | 'builder') => {
      const s = current();
      if (!s || s.status !== 'running' || s.data.formId !== formId || s.data.published) return;
      void fetchPreviewForm(formId).then((form) => {
        const now = stateRef.current;
        if (!form || form === 'gone' || (form.hasDraft && !form.liveConfig?.steps.length)) return;
        if (now?.status !== 'running' || now.data.formId !== formId || now.data.published) return;
        capture('onboarding_script_published', { form_id: formId, by });
        funnel(ONB_FUNNEL_EVENTS.published, { by });
        const url = `${window.location.origin}${publicFormPath(accountCode, form.slug)}`;
        commit(patchScript(now, { published: { formId, url } }));
        if (now.step === 'build' && !now.turn) toNext(formId);
      });
    },
    [current, capture, funnel, accountCode, commit, toNext],
  );
  const onFormPublished = useCallback((formId: string) => formPublished(formId, 'dapti'), [formPublished]);

  // --- Turns ---

  /** What the script sends right now, so its own message is told from a typed one. */
  const sending = useRef<DaptiScriptTurnOut['kind'] | null>(null);
  const sentRef = useRef(false);
  const alone = useRef(false);
  /**
   * Send a message for the person, as if typed, marked (and stored) before it
   * goes out: a reload never sends it again. False when the chat did not take
   * it (another turn runs, another tab moved the workspace): the person still
   * has the button.
   */
  const sendTurn = useCallback(
    (kind: DaptiScriptTurnOut['kind'], text: string, opts: { formId?: string; byItself?: boolean } = {}): boolean => {
      const s = stateRef.current;
      const send = sendRef.current;
      if (!s || s.status !== 'running' || s.turn || !send) return false;
      commit(startTurn(s, kind, text));
      if (!stateRef.current?.turn) return false;
      sentRef.current = false;
      sending.current = kind;
      alone.current = opts.byItself ?? false;
      send(text, opts.formId ? { formId: opts.formId } : undefined);
      sending.current = null;
      alone.current = false;
      if (!sentRef.current && stateRef.current) commit(endTurn(stateRef.current));
      return sentRef.current;
    },
    [commit, sendRef],
  );

  const onboardingFor = useCallback(
    (question: string): DaptiOnboardingTurn | null => {
      const s = stateRef.current;
      if (!s || behind()) return null;
      if (s.status !== 'running') {
        // A conversation that opened on a demo form (no script makes one any more) still names it.
        if (s.data.demo && scriptContextOwns(s, conversationRef.current)) return demoTurn(s);
        // The first message after "No, thanks": it carries the guide (Dapti
        // ties its answer to it), and its conversation keeps the script's
        // steps above it. After the recommendations, that conversation is
        // theirs already: the message goes on in it, with the guide too.
        if (
          s.flow === 'recursos' &&
          declinedOnScreen(s) &&
          (conversationRef.current === null || (s.data.recsTurn !== undefined && scriptContextOwns(s, conversationRef.current)))
        ) {
          commit({ ...s, firstTurnAt: Date.now() });
          return recursosRecsTurn(s);
        }
        return null;
      }
      // The recommendations' turn, sent by the page for the person.
      if (s.step === 'recs' && s.data.recsTurn === 'sent' && question === live.current.m.script.recursos.recsMessage) return recursosRecsTurn(s);
      if (sending.current) return sending.current === 'typed' && !beforeBuild(s) ? null : scriptTurn(s, sending.current);
      // "Try again" on a turn of the script that failed sends its message again: it is the same turn.
      const again =
        s.step === 'questions' && s.askTexts?.includes(question)
          ? 'questions'
          : (s.step === 'questions' || s.step === 'build') && s.data.questions?.length && s.buildTexts?.includes(question)
            ? 'build'
            : null;
      const kind = again ?? 'typed';
      const at = kind === 'build' && s.step === 'questions' ? advanceScript(def, s, 'questions', { buildFailed: undefined }, here()) : s;
      if (!again) capture('onboarding_script_message_typed', { step: s.step });
      // A lost build no longer looked for: what they typed answers now, and its end reads the form again.
      settling.current?.abort();
      settling.current = null;
      setChecking(false);
      const next = startTurn(kind === 'typed' ? takeTypedWebsite(at, question) : at, kind, question);
      commit(next);
      // After the build the context is in the conversation already.
      return kind === 'typed' && !beforeBuild(at) ? null : scriptTurn(next, kind);
    },
    [behind, commit, capture, def, here],
  );

  const onQuestion = useCallback(() => {
    sentRef.current = true;
  }, []);

  const onFormCreated = useCallback(
    (formId: string) => {
      const s = current();
      if (!s || s.status !== 'running' || !s.turn || s.data.formId) return;
      capture('onboarding_script_form_created', { form_id: formId });
      commit(patchScript(s, { formId }));
    },
    [current, commit, capture],
  );

  const onConversation = useCallback(
    (id: string) => {
      const s = current();
      // Whichever turn started it: a message typed in the middle of the script too.
      if (!s || s.conversationId || (!s.firstTurnAt && s.data.recsTurn === undefined)) return;
      commit(nameScriptConversation(s, id));
    },
    [current, commit],
  );

  const onTurnEnd = useCallback(
    (end: DaptiScriptTurnEnd) => {
      const s = current();
      if (!s) return;
      // The recommendations ended, finished or not: the offer comes under them.
      if (s.status === 'running' && s.step === 'recs' && s.data.recsTurn === 'sent') {
        commit(recursosRecsDone(s, here()));
        return;
      }
      const turn = s.turn;
      if (!turn) return;
      if (s.status !== 'running') {
        commit(endTurn(s));
        return;
      }
      const heard = end.how === 'finished' || end.how === 'recovered';
      const select = heard && isSelect(end.closing) ? end.closing : null;
      const failures = (s.data.failures ?? 0) + 1;

      // Dapti's list of questions: its proposal, or the one it changed as they asked.
      const proposed =
        s.step === 'questions' && select && (select.id === ONBOARDING_QUESTIONS_ID || (turn.kind === 'questions' && !select.id))
          ? proposedQuestions(select.options)
          : [];
      if (proposed.length) {
        const { askFailed: _ask, writing: _writing, ...data } = s.data;
        if (isPastedList(data.pasted, data.questions)) {
          commit({ ...endTurn(s), data: { ...data, questionsKept: true, cardOpen: false } });
          return;
        }
        capture('onboarding_script_questions_proposed', { count: proposed.length });
        commit({ ...endTurn(s), data: { ...data, questions: mergeQuestions(s.data.questions, proposed), cardOpen: false } });
        return;
      }
      const whole = Boolean(select && (select.id === ONBOARDING_CLOSING_ID || (turn.kind === 'build' && !select.id)));
      // The stream said it, then the stored answer, then the block (the model writes that one).
      const formId = s.data.formId ?? (turn.kind === 'typed' ? null : (end.formIds?.[0] ?? (whole ? select?.formId : null))) ?? null;
      if (formId && !s.data.formId) capture('onboarding_script_form_created', { form_id: formId, recovered: end.how === 'recovered' });
      // A form before the list was approved: theirs all the same (an older skill builds at once).
      if (formId && (beforeBuild(s) || whole)) {
        toNext(formId);
      } else if (turn.kind === 'questions') {
        commit(
          patchScript(failTurn(s), {
            askFailed: end.gated ? 'gate' : 'failed',
            ...(end.how === 'stopped' || end.gated ? {} : { failures }),
          }),
        );
      } else if (turn.kind === 'typed') {
        const cardOpen = Boolean(heard && end.closing && !whole);
        // On a form left halfway, what they asked for may have finished it.
        if (s.step === 'build') void toPartial(formId, { cardOpen });
        // The website they corrected in words: read now, whatever became of the answer.
        else if (readsTypedWebsite(s)) commit(backToStep(endTurn(s), 'reading', { brand: undefined }));
        else commit(patchScript(heard && !end.gated ? endTurn(s) : failTurn(s), { cardOpen }));
      } else if (end.how === 'lost' || (end.how === 'recovered' && !end.closing)) {
        // Dapti's side keeps going after the page stops listening, and may store only the text written by then.
        if (formId && !s.data.formId) commit(patchScript(s, { formId }));
        void settleLost();
      } else {
        const quiet = end.how === 'stopped' || Boolean(end.gated);
        void toPartial(formId, {
          cardOpen: Boolean(heard && end.closing),
          ...(quiet ? {} : { buildFailed: true, failures }),
          // It may have saved the form as it was stopped: the next build looks for it (`build`).
          ...(end.how === 'stopped' && !formId ? { stopped: { sentAt: turn.at, at: Date.now() } } : {}),
        });
      }
      if (formId && end.published) onFormPublished(formId);
    },
    [current, commit, capture, here, toNext, toPartial, settleLost, onFormPublished],
  );

  const leave = useCallback(() => {
    const s = stateRef.current;
    if (!s || (s.status !== 'running' && s.conversationId)) return;
    // The other tab's script is not this one's to end: it just leaves this page.
    if (behind()) {
      stateRef.current = null;
      setState(null);
      return;
    }
    // A script left with no conversation of its own never shows in another one.
    commit({ ...endTurn(endScript(s, 'left')), conversationId: s.conversationId ?? NO_CONVERSATION });
  }, [behind, commit]);

  const releaseConversation = useCallback(
    (id: string): boolean => {
      const s = stateRef.current;
      if (!s || s.status !== 'running' || s.conversationId !== id) return false;
      // None of its messages are on screen: every step answered goes above the new ones.
      commit({ ...s, conversationId: null, anchors: Object.fromEntries(Object.keys(s.anchors ?? {}).map((step) => [step, 0])) });
      if (s.data.formId) live.current.onForm(s.data.formId);
      return true;
    },
    [commit],
  );

  const onFormGone = useCallback(
    (formId: string) => {
      const s = current();
      if (!s || s.turn || (s.data.formId !== formId && s.data.demo?.formId !== formId)) return;
      capture('onboarding_script_form_gone', { form_id: formId, step: s.step });
      const next = dropForm(s);
      // With no list to go back to, the questions wait for a button: nothing goes out by itself.
      commit(next.status === 'running' && !next.data.questions?.length ? patchScript(next, { askFailed: 'failed' }) : next);
    },
    [current, commit, capture],
  );

  // On mount: the kept script wins over an arrival (a script never starts
  // twice); a script that ran too long is closed; a running one whose first
  // turn started a conversation this tab does not keep reopens it (the home's
  // own mount reads it right after).
  // The mount effect ran: what the tab kept is read, the views' own effects may move the script on.
  const [ready, setReady] = useState(false);
  const instantLines = useRef(false);
  const onTurnEndRef = useRef(onTurnEnd);
  onTurnEndRef.current = onTurnEnd;
  useEffect(() => {
    mounted.current = true;
    setReady(true);
    const kept = keptScript(workspace, hasLiveForm);
    if (!kept) {
      commit(arrival ? arrivalScript(arrival) : null);
      return;
    }
    // What the kept script had out shows at once; what comes after waits its dots.
    instantLines.current = true;
    const s = kept;
    const running = s.status === 'running';
    const flying = readInflight(workspace);
    if (running && s.conversationId && s.conversationId !== NO_CONVERSATION && !readStoredConversation(workspace) && !flying) {
      storeConversation(workspace, s.conversationId);
    }
    // The recommendations went out and nothing of them is in flight any
    // more (answered while the page was away, or lost): on to the offer,
    // never a script stuck waiting for a turn that will not end here.
    if (running && s.step === 'recs' && s.data.recsTurn === 'sent' && !flying) {
      commit(recursosRecsDone(s, s.conversationId ? 2 : 0));
      return;
    }
    // A build with nothing out and nothing saved of it: back to the list.
    if (running && s.step === 'build' && !s.turn && !s.data.partial) {
      commit(s.data.formId ? patchScript(s, { partial: { publishable: false } }) : backToStep(s, 'questions'));
      return;
    }
    stateRef.current = s;
    setState(s);
    // Back from the builder (the preview's link) with a form live now: it was
    // published there, and the steps after publishing follow all the same.
    if (running && hasLiveForm && s.data.formId && !s.data.published && !s.turn) formPublished(s.data.formId, 'builder');
    // A turn that was out, with no marker of it left: it ended as the page
    // went. Its answer is looked for once; the chat looks for every other.
    const turn = running && !flying ? s.turn : undefined;
    if (!turn) return;
    let open = true;
    const target = { conversationId: s.conversationId ?? null, question: turn.text, sentAt: turn.at };
    void (s.conversationId ? pollStoredReply(target, { windowMs: 0 }) : Promise.resolve(null)).then((found) => {
      if (open) onTurnEndRef.current(found ? recoveredEnd(found.reply) : { how: 'lost' });
    });
    return () => {
      open = false;
    };
    // Once per mount: the home is keyed by workspace.
  }, []);
  useEffect(
    () => () => {
      mounted.current = false;
      settling.current?.abort();
    },
    [],
  );

  // --- Steps ---

  const submitWebsite = useCallback(
    (text: string): boolean => {
      if (!on('website')) return true;
      const site = normalizeOnboardingWebsite(text);
      if (site.kind === 'website') {
        capture('onboarding_script_website_given');
        funnel(ONB_FUNNEL_EVENTS.websiteAnswered, { answer: 'valid' });
        answer('website', { website: site.url });
        return true;
      }
      // A profile says who they are, but there is nothing to read in it.
      if (site.kind === 'none' && site.reason === 'social') {
        capture('onboarding_script_website_skipped', { reason: 'social' });
        funnel(ONB_FUNNEL_EVENTS.websiteAnswered, { answer: 'social' });
        answer('website', { website: null, noWebsite: 'social', social: text.trim() });
        return true;
      }
      capture('onboarding_script_website_invalid');
      return false;
    },
    [on, answer, capture, funnel],
  );
  const noWebsite = useCallback(() => {
    if (on('website')) {
      capture('onboarding_script_website_skipped', { reason: 'skipped' });
      funnel(ONB_FUNNEL_EVENTS.websiteAnswered, { answer: 'none' });
    }
    answer('website', { website: null, noWebsite: 'skipped' });
  }, [on, answer, capture, funnel]);
  const ownQuestions = useCallback(() => {
    if (on('website')) {
      capture('onboarding_script_own_questions');
      funnel(ONB_FUNNEL_EVENTS.websiteAnswered, { answer: 'own' });
    }
    answer('website', { own: true });
  }, [on, answer, capture, funnel]);

  /** The pasted list, taken or with what is wrong with it. */
  const submitPaste = useCallback(
    (text: string): string | null => {
      const words = live.current.m.script;
      const read = parsePastedQuestions(text);
      if (!read.ok) {
        if (read.reason === 'empty') return words.pasteEmpty;
        return read.reason === 'many'
          ? t(words.pasteMany, { limit: MAX_QUESTIONS })
          : t(words.pasteLong, { n: read.at ?? 1, limit: MAX_QUESTION_LENGTH });
      }
      const s = stateRef.current;
      if (!s || s.status !== 'running') return null;
      capture('onboarding_script_questions_pasted', { count: read.questions.length, step: s.step });
      if (s.step === 'paste') answer('paste', { questions: read.questions, pasted: text.trim() });
      else if (s.step === 'questions') commit(patchScript(s, { questions: read.questions, pasted: text.trim(), askFailed: undefined, writing: undefined }));
      return null;
    },
    [answer, commit, capture],
  );
  const leavePaste = useCallback(() => {
    const paste = on('paste');
    if (paste) commit(backToStep(paste, 'website', { own: undefined }));
    const questions = on('questions');
    if (questions) commit(patchScript(questions, { writing: undefined }));
  }, [on, commit]);

  const submitBusiness = useCallback(
    (value: BusinessAnswer | null) => {
      const s = on('business');
      if (!s) return;
      const given = Object.fromEntries(Object.entries(value ?? {}).flatMap(([k, v]) => (v?.trim() ? [[k, v.trim()]] : [])));
      capture('onboarding_script_business_given', { given: Object.keys(given).length });
      funnel(ONB_FUNNEL_EVENTS.businessAnswered, { skipped: Object.keys(given).length === 0 });
      answer('business', { about: { ...s.data.about, ...given }, businessGiven: Object.keys(given).length > 0 });
    },
    [on, answer, capture, funnel],
  );
  const submitLogo = useCallback(
    (text: string | null): boolean => {
      const logo = text === null ? null : logoAddress(text);
      if (text !== null && !logo) return false;
      if (on('logo')) capture('onboarding_script_logo_given', { given: Boolean(logo) });
      answer('logo', { logo });
      return true;
    },
    [on, answer, capture],
  );

  // The reading step reads the web once per visit to it; a reload in the middle reads it again.
  const reading = useRef(false);
  const step = state?.status === 'running' ? state.step : null;
  const website = state?.data.website ?? null;
  useEffect(() => {
    if (step !== 'reading' || !website || reading.current) return;
    reading.current = true;
    void (async () => {
      const res = await callAction(() => readOnboardingBrandAction(website, workspace), { timeoutMs: 20_000 });
      reading.current = false;
      const heard = !isTransportError(res);
      const brand = heard && res.ok ? res.brand : null;
      if (on('reading'))
        capture('onboarding_script_brand_read', {
          ok: Boolean(brand),
          logo: Boolean(brand?.logo),
          color: Boolean(brand?.primaryColor),
          font: Boolean(brand?.fontFamily),
        });
      answer('reading', { brand, ...(brand ? {} : { unread: true }), ...(heard ? { kit: res.kit, pageLive: res.pageLive } : {}) });
    })();
  }, [step, website, workspace, on, answer, capture]);

  // Without a site to read, the workspace's own kit is read on the way to the brand step.
  const needsKit = (step === 'business' || step === 'logo' || step === 'brand') && state?.data.kit === undefined;
  useEffect(() => {
    if (!needsKit) return;
    void callAction(() => readWorkspaceBrandAction(workspace), { timeoutMs: 20_000 }).then((res) => {
      const s = stateRef.current;
      if (!s || s.status !== 'running' || s.data.kit !== undefined) return;
      commit(patchScript(s, isTransportError(res) ? { kit: null } : { kit: res.kit, pageLive: res.pageLive }));
    });
  }, [needsKit, workspace, commit]);

  const [savingBrand, setSavingBrand] = useState(false);
  const confirmBrand = useCallback(
    async (choice: DaptiScriptBrandChoice) => {
      const s = on('brand');
      if (!s || savingBrand) return;
      const kit = s.data.kit as DaptiScriptBrandChoice | null | undefined;
      const same = hasKit(s.data) && BRAND_KEYS.every((k) => (kit?.[k] ?? undefined) === (choice[k] ?? undefined));
      let applied = same;
      let failed = false;
      if (!same && (hasBrand(choice) || hasKit(s.data))) {
        setSavingBrand(true);
        const res = await callAction(() => saveOnboardingBrandAction(choice, workspace), { timeoutMs: 20_000 });
        setSavingBrand(false);
        applied = !isTransportError(res) && res.ok;
        failed = !applied;
      }
      capture('onboarding_script_brand_confirmed', { applied, changed: !same });
      // Changed: what they confirm is not the look the step opened on (what was being edited aside).
      const opened = brandStart({ ...s.data, drafts: { ...s.data.drafts, brand: undefined } });
      const changed = BRAND_KEYS.some((k) => (opened[k] ?? undefined) !== (choice[k] ?? undefined));
      funnel(ONB_FUNNEL_EVENTS.brandConfirmed, { choice: changed ? 'changed' : 'confirmed', applied });
      answer('brand', { brandChoice: choice, brandApplied: applied, ...(failed ? { brandFailed: true } : {}) });
    },
    [on, savingBrand, workspace, capture, funnel, answer],
  );

  // --- The questions and the build ---

  const ask = useCallback(
    (byItself = false) => {
      const s = on('questions');
      if (!s || s.turn) return;
      commit(patchScript(s, { askFailed: undefined, writing: undefined }));
      if (sendTurn('questions', live.current.m.script.questionsRequest, { byItself })) return;
      const now = on('questions');
      if (now) commit(patchScript(failTurn(now), { askFailed: 'failed' }));
    },
    [on, commit, sendTurn],
  );
  const build = useCallback(async () => {
    const s = on('build');
    if (!s || s.turn || !s.data.questions?.length) return;
    commit(patchScript(s, { partial: undefined, buildFailed: undefined, cardOpen: undefined }));
    const { questions, stopped } = s.data;
    let { formId } = s.data;
    if (!formId && stopped) {
      // The one stopped may have made its form before anything named it, or
      // may still be saving it: looked for until a few seconds after the
      // Stop, or this build would make a second one.
      setChecking(true);
      for (;;) {
        const now = Date.now();
        const res = await callAction(() => findOnboardingFormAction(now - stopped.sentAt, workspace, now - stopped.at), { timeoutMs: 10_000 });
        if (!mounted.current) return;
        formId = isTransportError(res) ? undefined : (res ?? undefined);
        if (formId || Date.now() + STOPPED_BUILD_TIMING.pollMs > stopped.at + STOPPED_BUILD_TIMING.windowMs) break;
        await new Promise((r) => setTimeout(r, STOPPED_BUILD_TIMING.pollMs));
        if (!mounted.current) return;
      }
      setChecking(false);
      const still = on('build');
      if (!still || still.turn) return;
      commit(patchScript(still, { stopped: undefined, ...(formId ? { formId } : {}) }));
      if (formId) {
        capture('onboarding_script_form_created', { form_id: formId, recovered: true });
        live.current.onForm(formId);
      }
    }
    if (sendTurn('build', buildMessage(live.current.m.script.buildRequest, questions), { formId })) return;
    void toPartial(formId ?? null);
  }, [on, commit, capture, sendTurn, toPartial, workspace]);
  const approve = useCallback(() => {
    const s = on('questions');
    // A second tap finds the script on the build already.
    if (!s || s.turn || !s.data.questions?.length) return;
    const counts = { count: s.data.questions.length, own: s.data.questions.filter((q) => q.own).length };
    capture('onboarding_script_questions_approved', counts);
    funnel(ONB_FUNNEL_EVENTS.questionsApproved, counts);
    answer('questions', { buildFailed: undefined, questionsKept: undefined, drafts: { ...s.data.drafts, add: undefined } });
    void build();
  }, [on, capture, funnel, answer, build]);
  const addOne = useCallback(
    (text: string): boolean => {
      const s = on('questions');
      const questions = s ? addQuestion(s.data.questions ?? [], text) : null;
      if (!s || !questions) return false;
      capture('onboarding_script_question_added', { count: questions.length });
      funnel(ONB_FUNNEL_EVENTS.questionAdded, { count: questions.length });
      commit(patchScript(s, { questions, questionsKept: undefined }));
      return true;
    },
    [on, commit, capture, funnel],
  );
  const writeOwn = useCallback(() => {
    const s = on('questions');
    if (s) commit(patchScript(s, { writing: true }));
  }, [on, commit]);
  const removeOne = useCallback(
    (index: number) => {
      const s = on('questions');
      if (s) commit(patchScript(s, { questions: s.data.questions?.filter((_, i) => i !== index), questionsKept: undefined }));
    },
    [on, commit],
  );

  const owns = scriptOwns(state, conversationId);
  const running = state?.status === 'running';
  const data = state?.data;
  // The questions are asked as soon as their step is on screen, once.
  const asks = Boolean(
    ready && owns && !restoring && step === 'questions' && state && !state.turn && data && !data.questions?.length && !data.askFailed && !data.writing,
  );
  useEffect(() => {
    if (asks) ask(true);
  }, [asks, ask]);

  // The preview follows the build: the cover, the cover with the brand, the
  // first question, the reveal. The last draft may be read after the turn ended.
  const building = state?.turn?.kind === 'build';
  const formId = data?.formId ?? null;
  const follows = useRef(false);
  /** The build moved the preview: once it is over, the preview goes back to the start, once. */
  const rewinds = useRef(false);
  /** The pause before that, running: one per build, never put off by another read of the form. */
  const rewindTimer = useRef<number | null>(null);
  /** The person took the preview since this build started: it is theirs (`holdPreview`). */
  const previewHeld = useRef(false);
  const wasBuilding = useRef(building);
  const drawn = useRef(previewForm);
  const tick = useRef(0);
  const [buildFocus, setBuildFocus] = useState<{ key: string; tick: number } | null>(null);
  // A new build starts with the preview nobody's.
  if (building && !wasBuilding.current) previewHeld.current = false;
  wasBuilding.current = building;
  if (building) follows.current = true;
  const stopRewind = useCallback(() => {
    rewinds.current = false;
    if (rewindTimer.current !== null) window.clearTimeout(rewindTimer.current);
    rewindTimer.current = null;
  }, []);
  const holdPreview = useCallback(() => {
    previewHeld.current = true;
    // Over: what the build reads last no longer moves it. While it runs, its
    // next stages still show, as they are saved.
    follows.current = false;
    stopRewind();
  }, [stopRewind]);
  useEffect(() => stopRewind, [stopRewind]);
  useEffect(() => {
    if (drawn.current === previewForm) return;
    drawn.current = previewForm;
    if (!follows.current || !previewForm || previewForm.id !== formId) return;
    if (!building) follows.current = false;
    const key = buildScreen(previewForm.config);
    if (!key) return;
    setBuildFocus({ key, tick: (tick.current += 1) });
    if (!previewHeld.current) rewinds.current = true;
  }, [previewForm, formId, building]);
  // The build over and the form whole: back to where the form starts, once,
  // after a pause, unless the person took the preview meanwhile. Another form
  // in front ends it for good: a later edit of this one never sends it back.
  useEffect(() => {
    if (!rewinds.current) return;
    if (previewForm && previewForm.id !== formId) return stopRewind();
    if (building) {
      if (rewindTimer.current !== null) window.clearTimeout(rewindTimer.current);
      rewindTimer.current = null;
      return;
    }
    if (rewindTimer.current !== null || !previewForm || !isBuilt(previewForm.config)) return;
    rewindTimer.current = window.setTimeout(() => {
      rewindTimer.current = null;
      if (!rewinds.current || previewHeld.current) return;
      rewinds.current = false;
      setBuildFocus({ key: BUILT_SCREEN, tick: (tick.current += 1) });
    }, BUILT_PAUSE_MS);
  }, [previewForm, formId, building, stopRewind]);

  // --- The resource hub's steps (`script-recursos.ts`) ---

  const recursosEvent = useCallback(
    (event: string, extra: Record<string, unknown> = {}) =>
      captureEvent(event, { ...live.current.eventProps(), guide: stateRef.current?.data.guide ?? null, ...extra }),
    [],
  );
  const answerRecs = useCallback(
    (yes: boolean) => {
      const s = on('guide');
      if (!s) return;
      recursosEvent('onb_recursos_recs_answered', { answer: yes ? 'yes' : 'no', recs: s.data.recursos?.recs.length ?? 0 });
      commit(recursosRecsAnswered(s, yes, here()));
    },
    [on, commit, recursosEvent, here],
  );
  const pdfDownloaded = useCallback(() => recursosEvent('onb_recursos_pdf_downloaded', { trigger: 'button' }), [recursosEvent]);
  // The PDF asked for on the landing (`?pdf=1`): its download starts once, as
  // the playbook's reader would have started it. Marked (and stored) before
  // the click, so a reload or a second mount never starts it again. Read from
  // the ref: on mount a kept script replaces the arrival's first render, and
  // the kept one says whether it already started.
  const pdfPending = state?.flow === 'recursos' && state.data.pdf === 'pending' && owns;
  useEffect(() => {
    if (!pdfPending || !mounted.current) return;
    const s = stateRef.current;
    const guide = s?.data.recursos?.guide;
    if (!s || s.flow !== 'recursos' || s.data.pdf !== 'pending' || !guide) return;
    commit({ ...s, data: { ...s.data, pdf: 'started' } });
    recursosEvent('onb_recursos_pdf_downloaded', { trigger: 'auto' });
    startDownload(playbookPdfHref(guide.slug, guide.locale));
  }, [pdfPending, commit, recursosEvent]);
  const acceptOffer = useCallback(() => {
    const s = on('offer');
    if (!s?.data.recursos?.offer) return;
    recursosEvent('onb_recursos_offer_accepted', { offer: s.data.recursos.offer });
    commit(recursosOfferAccepted(s, here()));
  }, [on, commit, recursosEvent, here]);
  // "No, thanks": the script ends there with Dapti's goodbye; the chat is free,
  // and the guided onboarding ends with it, so the whole menu is back on every
  // device. Stored as a "No, thanks", so no guide offers again ("Lo termino
  // después" does not stop the offer). If that fails, the shell keeps its own
  // way out.
  const declineOffer = useCallback(async () => {
    const s = on('offer');
    if (!s) return;
    recursosEvent('onb_recursos_offer_declined', { offer: s.data.recursos?.offer ?? null });
    commit(recursosOfferDeclined(s, here()));
    const res = await callAction(() => finishOnboardingLaterAction({ declinedOffer: true }));
    if (!isTransportError(res) && res.ok) live.current.onExit();
  }, [on, commit, recursosEvent, here]);

  // Dapti's messages of the resource hub's steps come one after another, each
  // after its dots (`scriptTypingMs`), never as a wall at once. Only what this
  // page life brings: a reload shows what was out already at once (`instant`),
  // and reduced motion never waits.
  const [reduced, setReduced] = useState(false);
  useEffect(() => setReduced(prefersReducedMotion()), []);
  const [linesShown, setLinesShown] = useState<ReadonlySet<string>>(() => new Set());
  const lines = useMemo(() => (state?.flow === 'recursos' ? recursosLines(state.data, state.trail, m.script.recursos) : []), [state, m]);
  const linesKey = lines.map((l) => l.key).join(' ');
  useEffect(() => {
    if (!ready) return;
    if (instantLines.current || prefersReducedMotion()) {
      instantLines.current = false;
      const all = new Set(lines.map((l) => l.key));
      setLinesShown((prev) => (lines.every((l) => prev.has(l.key)) ? prev : all));
      return;
    }
    const next = nextScriptLine(lines, linesShown);
    if (!next) return;
    const timer = window.setTimeout(() => setLinesShown((prev) => new Set(prev).add(next.key)), scriptTypingMs(next.length));
    return () => window.clearTimeout(timer);
    // `lines` is read through its keys: a new state with the same messages waits on.
  }, [ready, linesKey, linesShown]);
  const lineShown = useCallback((key: string) => instantLines.current || reduced || linesShown.has(key), [linesShown, reduced]);
  const typingLine = !instantLines.current && !reduced ? nextScriptLine(lines, linesShown) : null;

  // The resource hub's recommendations (decision 5: Dapti writes them, with
  // its playbook tools): after the Yes, the page sends "Recommend me other
  // guides" for the person, once (marked and stored before it goes out). Its
  // end moves the script to the offer (`onTurnEnd`); a send the chat refused
  // goes straight there.
  const recsTurn = data?.recsTurn;
  useEffect(() => {
    const s = stateRef.current;
    if (!ready || restoring || step !== 'recs' || !s || s.turn || s.step !== 'recs' || s.data.recsTurn !== 'pending') return;
    commit(recursosRecsSent(s));
    if (stateRef.current?.data.recsTurn !== 'sent') return;
    sentRef.current = false;
    alone.current = true;
    sendRef.current?.(live.current.m.script.recursos.recsMessage);
    alone.current = false;
    if (!sentRef.current && stateRef.current) commit(recursosRecsDone(stateRef.current, here()));
  }, [ready, restoring, step, recsTurn, sendRef, commit, here]);

  // --- Next steps ---

  const [next, setNext] = useState<NextStepsState>({ publishing: false, failed: false, copyFailed: false });
  const [later, setLater] = useState<LaterState>({ saving: false, failed: false });
  const copy = useCallback(async (url: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(url);
      return true;
    } catch {
      return false;
    }
  }, []);
  /** Publish the form with the builder's own action (no Dapti), its link copied. */
  const publish = useCallback(async () => {
    const id = stateRef.current?.status === 'running' ? stateRef.current.data.formId : null;
    if (!id) return;
    setNext({ publishing: true, failed: false, copyFailed: false });
    const res = await callAction(() => publishFormAction(id));
    if (isTransportError(res) || !res.ok || !res.live) {
      setNext({ publishing: false, failed: true, copyFailed: false });
      return;
    }
    const url = await publicUrl(id);
    const copied = url ? await copy(url) : false;
    setNext({ publishing: false, failed: false, copyFailed: !copied });
    capture('onboarding_script_published', { form_id: id, copied, by: 'script' });
    funnel(ONB_FUNNEL_EVENTS.published, { by: 'script' });
    const now = stateRef.current;
    if (now && url) commit(patchScript(now, { published: { formId: id, url } }));
    if (on('build')) toNext(id);
    live.current.onPublished(id);
  }, [publicUrl, copy, commit, capture, funnel, on, toNext]);
  const finishLater = useCallback(async () => {
    setLater({ saving: true, failed: false });
    const res = await callAction(() => finishOnboardingLaterAction());
    const ok = !isTransportError(res) && res.ok;
    setLater({ saving: false, failed: !ok });
    const s = stateRef.current;
    if (!ok || !s) return;
    capture('onboarding_script_later', { step: s.step, form_id: s.data.formId ?? null });
    funnel(ONB_FUNNEL_EVENTS.later, { step: s.step });
    commit(endScript(s, 'later'));
    live.current.onExit();
  }, [capture, funnel, commit]);
  /** A change they asked for with a button: their message, and the card waits under the answer. */
  const request = useCallback(
    (message: string) => {
      const s = on('next');
      if (!s) return;
      commit(patchScript(s, { panel: null }));
      sendTurn('typed', message);
    },
    [on, commit, sendTurn],
  );
  const openPanel = useCallback(
    (panel: 'layout' | 'design') => {
      const s = stateRef.current;
      if (!s) return;
      capture('onboarding_script_next_opened', { panel });
      commit(patchScript(s, { panel: s.data.panel === panel ? null : panel }));
    },
    [commit, capture],
  );

  // --- After publishing (`lib/dapti/after-publish.ts`) ---

  // A published form moves the next steps on, however it was published (the
  // script's button, Dapti's card, the builder), once no turn of Dapti is out.
  const publishedId = data?.published?.formId ?? null;
  const turnOut = Boolean(state?.turn);
  useEffect(() => {
    const s = stateRef.current;
    if (!ready || !s || s.status !== 'running' || s.turn || s.step !== 'next') return;
    if (!s.data.published || s.data.published.formId !== s.data.formId) return;
    commit(advanceScript(def, s, 'next', { panel: null, cardOpen: undefined }, here()));
  }, [ready, step, publishedId, turnOut, def, commit, here]);

  // Published in the builder in another tab: looked at again when this one is back in sight.
  const waitsPublish = ready && step === 'next' && Boolean(formId) && !publishedId;
  useEffect(() => {
    if (!waitsPublish) return;
    const look = () => {
      const id = stateRef.current?.data.formId;
      if (document.visibilityState === 'visible' && id) formPublished(id, 'builder');
    };
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, [waitsPublish, formPublished]);

  // The workspace's one celebration: asked of the server once per page life,
  // only while nobody kept its answer. The confetti only for the call that
  // claims it, and never with reduced motion: the line says it either way.
  const [confetti, setConfetti] = useState(false);
  const claiming = useRef(false);
  const celebrateNow = ready && owns && step === 'share' && data?.celebrated === undefined;
  useEffect(() => {
    if (!celebrateNow || claiming.current) return;
    claiming.current = true;
    void callAction(() => claimOnboardingCelebrationAction()).then((res) => {
      if (isTransportError(res)) return;
      const now = stateRef.current;
      if (!now || now.status !== 'running' || now.data.celebrated !== undefined) return;
      commit(patchScript(now, { celebrated: res.celebrate }));
      if (!res.celebrate) return;
      capture('onboarding_script_celebrated', { form_id: now.data.formId ?? null, motion: !prefersReducedMotion() });
      if (!prefersReducedMotion()) setConfetti(true);
    });
  }, [celebrateNow, commit, capture]);

  // The form's name, for the embed code's title: the preview has it, or one read.
  const [formName, setFormName] = useState<{ id: string; name: string } | null>(null);
  const sharing = step === 'share' && Boolean(formId);
  useEffect(() => {
    if (!sharing || !formId) return;
    const read = live.current.previewForm;
    if (read?.id === formId) {
      setFormName({ id: formId, name: read.name });
      return;
    }
    let open = true;
    void fetchPreviewForm(formId).then((form) => {
      if (open && form && form !== 'gone') setFormName({ id: form.id, name: form.name });
    });
    return () => {
      open = false;
    };
  }, [sharing, formId]);

  /** One of the steps after publishing is done or skipped: on to the next, and the page read again at the end (the menu). */
  const afterDone = useCallback(
    (from: 'share' | 'badge' | 'connect') => {
      const s = on(from);
      if (!s) return;
      capture('onboarding_script_after_step', { step: from });
      commit(advanceScript(def, s, from, from === 'share' ? { badgeOffer: Boolean(badgeOffer) } : {}, here()));
      if (stateRef.current?.status === 'done') live.current.onExit();
    },
    [on, capture, commit, def, here, badgeOffer],
  );
  // The program went away meanwhile (a reload after the goal was reached): nothing to offer, on to the connections.
  const badgeGone = ready && owns && step === 'badge' && !badgeOffer;
  useEffect(() => {
    const s = badgeGone ? on('badge') : null;
    if (s) commit(advanceScript(def, s, 'badge', {}, here()));
  }, [badgeGone, on, commit, def, here]);
  const shared = useCallback(
    (via: ShareVia) => {
      capture('onboarding_script_shared', { via });
      funnel(ONB_FUNNEL_EVENTS.placeChosen, { place: via === 'qr_png' || via === 'qr_svg' ? 'qr' : via });
    },
    [capture, funnel],
  );
  const inviteCopied = useCallback(() => funnel(ONB_FUNNEL_EVENTS.inviteCopied), [funnel]);
  const connectOpened = useCallback(
    (kind: DaptiConnectKind) => {
      capture('onboarding_script_connect_opened', { kind });
      funnel(ONB_FUNNEL_EVENTS.connectionOpened, { kind });
    },
    [capture, funnel],
  );

  // The form is in front of the person (the preview beside the chat, or a
  // phone's Preview tab) once it is built: seen.
  const seen = Boolean(data?.ready && formId && formOnScreen === formId);
  useEffect(() => {
    if (seen) funnel(ONB_FUNNEL_EVENTS.formSeen);
  }, [seen, funnel]);

  // --- What is drawn ---

  const words = m.script;
  /** A step's message: what Dapti says, and the card under it while it waits. */
  const says = (id: string, text: string, card: ReactNode = null) => (
    <ScriptMessage key={id} step={id}>
      <p className="text-base leading-[1.6] text-foreground">{text}</p>
      {card}
    </ScriptMessage>
  );
  const businessAsk = (d: DaptiScriptData) =>
    d.own
      ? words.businessAskOwn
      : d.unread && d.website
        ? t(words.businessAskUnread, { site: hostOf(d.website) })
        : d.noWebsite === 'social'
          ? words.businessAskSocial
          : words.businessAskNone;
  const brandAsk = (d: DaptiScriptData) => (hasKit(d) ? words.brandAskKit : d.brand && hasBrand(brandLook(d)) ? words.brandAsk : words.brandAskNone);
  const fontName = data?.kit?.customFont?.name ?? data?.brand?.fontName;

  /** A step behind: what was asked and what they answered. Null for the steps that leave nothing to read. */
  const answered = (id: string, d: DaptiScriptData): ReactNode => {
    switch (id) {
      case 'guide':
        return <RecursosGuideView key="guide-question" m={words.recursos} data={d} part="question" onRecs={answerRecs} onPdf={pdfDownloaded} shown={lineShown} />;
      case 'offer':
        return <RecursosOfferView key={id} m={words.recursos} data={d} current={false} onAccept={acceptOffer} onDecline={declineOffer} shown={lineShown} />;
      case 'website':
        if (d.website === undefined && !d.own) return null;
        return [says(id, words.websiteAsk), <ScriptAnswer key="website-answer" text={d.own ? words.websiteOwn : (d.website ?? d.social ?? words.websiteNone)} />];
      case 'paste':
        return d.pasted ? [says(id, words.pasteAsk), <ScriptAnswer key="paste-answer" text={d.pasted} />] : null;
      case 'business': {
        if (d.businessGiven === undefined) return null;
        const said = [d.about?.business, ...(d.own ? [] : [d.about?.sells, d.about?.customers])].filter(Boolean).join('\n');
        return [says(id, businessAsk(d)), <ScriptAnswer key="business-answer" text={d.businessGiven ? said : words.skip} />];
      }
      case 'logo':
        return d.logo === undefined ? null : [says(id, words.logoAsk), <ScriptAnswer key="logo-answer" text={d.logo ?? words.skip} />];
      case 'share':
        return d.published ? celebrated(d.published.url) : null;
      case 'brand':
        if (!d.brandChoice) return null;
        return [
          says(id, brandAsk(d), <BrandSummary m={words} choice={d.brandChoice} fontName={fontName} />),
          <ScriptAnswer key="brand-answer" text={hasBrand(d.brandChoice) ? words.brandConfirm : words.brandConfirmNone} />,
          d.brandFailed ? says('brand-failed', words.brandFailed) : null,
        ];
      default:
        return null;
    }
  };

  /** The line that celebrates the published form, with its link: it stays in the conversation once the steps go. */
  const celebrated = (url: string) => (
    <ScriptMessage key="share-celebrate" step="share-celebrate">
      <p className="text-base leading-[1.6] text-foreground" data-testid="dapti-after-celebrate">
        {words.after.celebrate}
      </p>
      <a href={url} target="_blank" rel="noopener noreferrer" className="mt-1 block truncate text-sm text-muted-foreground underline underline-offset-2">
        {url}
      </a>
    </ScriptMessage>
  );

  /** Dapti asked something after the form went live: its card is the one that waits. */
  const askedAfter = (s: DaptiScriptState) => Boolean(s.data.cardOpen) && (s.step === 'share' || s.step === 'badge' || s.step === 'connect');

  const onScreen = (s: DaptiScriptState): ReactNode => {
    // What is being typed is ahead of the last drawing (`keepDraft`).
    const drafts = stateRef.current?.data.drafts ?? {};
    const d = { ...s.data, drafts };
    if (askedAfter(s)) return s.step === 'share' && d.published ? celebrated(d.published.url) : null;
    switch (s.step) {
      case 'guide':
        return <RecursosGuideView m={words.recursos} data={d} part="question" current onRecs={answerRecs} onPdf={pdfDownloaded} shown={lineShown} />;
      case 'offer':
        return <RecursosOfferView m={words.recursos} data={d} current onAccept={acceptOffer} onDecline={declineOffer} shown={lineShown} />;
      case 'website':
        return says(
          'website',
          words.websiteAsk,
          <UrlInputBlock m={words} draft={drafts.website} onDraft={(v) => keepDraft({ website: v })} onSubmit={submitWebsite} onNone={noWebsite} onOwn={ownQuestions} />,
        );
      case 'paste':
        return says(
          'paste',
          words.pasteAsk,
          <QuestionsInputBlock m={words} draft={drafts.paste} onDraft={(v) => keepDraft({ paste: v })} onSubmit={submitPaste} onBack={leavePaste} />,
        );
      case 'reading':
        return (
          <ScriptMessage step="reading">
            <ScanProgressBlock m={words} website={d.website ?? ''} />
          </ScriptMessage>
        );
      case 'business':
        return says(
          'business',
          businessAsk(d),
          <BusinessBlock
            m={words}
            nameOnly={Boolean(d.own)}
            draft={drafts.business}
            onDraft={(v) => keepDraft({ business: v })}
            onSubmit={submitBusiness}
            onSkip={() => submitBusiness(null)}
          />,
        );
      case 'logo':
        return says(
          'logo',
          words.logoAsk,
          <LogoInputBlock m={words} draft={drafts.logo} onDraft={(v) => keepDraft({ logo: v })} onSubmit={submitLogo} onSkip={() => submitLogo(null)} />,
        );
      case 'brand':
        if (d.kit === undefined) return <ScriptTyping label={m.thinking} />;
        return says(
          'brand',
          brandAsk(d),
          <BrandBlock
            m={words}
            initial={brandStart(d)}
            fontName={fontName}
            pageNote={Boolean(d.pageLive)}
            saving={savingBrand}
            onDraft={(v) => keepDraft({ brand: v })}
            onConfirm={(choice) => void confirmBrand(choice)}
          />,
        );
      case 'questions':
        if (d.writing)
          return says(
            'questions',
            words.pasteAsk,
            <QuestionsInputBlock m={words} draft={drafts.paste} onDraft={(v) => keepDraft({ paste: v })} onSubmit={submitPaste} onBack={leavePaste} />,
          );
        if (d.questions?.length)
          return (
            <ScriptMessage step="questions">
              <QuestionsBlock
                m={words}
                questions={d.questions}
                failed={d.buildFailed}
                kept={d.questionsKept}
                draft={drafts.add ?? null}
                onDraft={(v) => keepDraft({ add: v ?? undefined })}
                onAdd={addOne}
                onRemove={removeOne}
                onApprove={approve}
              />
            </ScriptMessage>
          );
        return d.askFailed ? (
          <ScriptMessage step="questions">
            <QuestionsFailedBlock m={words} gate={d.askFailed === 'gate'} onRetry={() => ask()} onWrite={writeOwn} />
          </ScriptMessage>
        ) : null;
      case 'build':
        if (checking)
          return (
            <ScriptMessage step="build">
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="dapti-script-checking">
                <i aria-hidden className="pi pi-spinner pi-spin" style={{ fontSize: 12 }} />
                {words.buildChecking}
              </p>
            </ScriptMessage>
          );
        return d.partial && !d.cardOpen ? (
          <ScriptMessage step="build">
            <PartialBlock
              m={words}
              publishable={d.partial.publishable}
              status={next}
              later={later}
              onFinish={() => void build()}
              onPublish={() => void publish()}
              onLater={() => void finishLater()}
            />
          </ScriptMessage>
        ) : null;
      case 'next':
        return d.cardOpen ? null : (
          <NextStepsBlock
            m={m}
            data={d}
            status={next}
            later={later}
            onView={previewInSight ? null : onShowPreview}
            onPublish={() => void publish()}
            onLater={() => void finishLater()}
            onCopy={() => {
              const url = d.published?.url;
              if (url) void copy(url).then((ok) => setNext((n) => ({ ...n, copyFailed: !ok })));
            }}
            onChangeQuestions={() => request(words.changeQuestionsMessage)}
            onPanel={openPanel}
            onChoice={request}
          />
        );
      case 'share': {
        const pub = d.published;
        if (!pub) return null;
        return [
          <ScriptMessage key="share-celebrate" step="share-celebrate">
            <p className="text-base leading-[1.6] text-foreground" data-testid="dapti-after-celebrate">
              {words.after.celebrate}
            </p>
            {confetti ? <Confetti onDone={() => setConfetti(false)} /> : null}
          </ScriptMessage>,
          says(
            'share',
            words.after.shareAsk,
            <ShareBlock
              m={words}
              url={pub.url}
              formName={formName?.id === pub.formId ? formName.name : ''}
              onShared={shared}
              onSkip={() => afterDone('share')}
            />,
          ),
        ];
      }
      case 'badge':
        return badgeOffer ? (
          <ScriptMessage step="badge">
            <BadgeBlock m={words} lock={badgeOffer} onCopied={inviteCopied} onSkip={() => afterDone('badge')} />
          </ScriptMessage>
        ) : null;
      case 'connect':
        return d.formId
          ? says('connect', words.after.connectAsk, <ConnectBlock m={words} formId={d.formId} onOpen={connectOpened} onSkip={() => afterDone('connect')} />)
          : null;
      default:
        return null;
    }
  };

  const at = new Map<number, ReactNode>();
  if (state && owns) {
    const slots = new Map<number, ReactNode[]>();
    const put = (slot: number, views: ReactNode) => {
      if (views) slots.set(slot, [...(slots.get(slot) ?? []), views]);
    };
    if (state.trail.includes('guide')) {
      put(0, <RecursosGuideView key="guide" m={words.recursos} data={state.data} part="guide" onRecs={answerRecs} onPdf={pdfDownloaded} shown={lineShown} />);
    }
    for (const id of state.trail) {
      const place = state.anchors?.[id];
      if (id !== state.step || (!running && place !== undefined)) put(place ?? 0, answered(id, state.data));
    }
    const last = Math.max(...slots.keys());
    for (const [slot, views] of slots)
      at.set(
        slot,
        <div className="flex flex-col gap-6" data-testid={slot === 0 ? 'dapti-script-before' : 'dapti-script-between'}>
          {views}
          {!running && typingLine && slot === last ? <ScriptTyping label={m.thinking} /> : null}
        </div>,
      );
  }

  // While Dapti answers, the step steps aside: it comes back under the answer.
  const waits = state && owns && running && (checking || !state.turn) && !(state.step === 'recs');
  // A button that sends a turn while the chat takes none would do nothing: a line says why, until it is back.
  const held = waits && chatRecovering && !checking && (state.step === 'questions' || state.step === 'build');
  const card = held ? (
    <ScriptMessage step={state.step}>
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="dapti-script-held">
        <i aria-hidden className="pi pi-spinner pi-spin" style={{ fontSize: 12 }} />
        {m.script.waitingReply}
      </p>
    </ScriptMessage>
  ) : waits ? (
    onScreen(state)
  ) : null;
  // Two turns that failed, and no form yet: nobody is kept here.
  const stuck = waits && beforeBuild(state) && (state.data.failures ?? 0) >= 2;
  const after =
    card || (waits && typingLine) ? (
      <div
        // The card a turn ends on is brought into view with its buttons, above the docked composer.
        data-dapti-waiting=""
        data-testid="dapti-script-after"
        className="flex scroll-mb-[calc(var(--dapti-dock-h,0px)+0.75rem)] flex-col gap-6"
      >
        {card}
        {stuck ? (
          <div>
            <LaterButton m={words} state={later} onLater={() => void finishLater()} />
            <LaterFailed m={words} state={later} />
          </div>
        ) : null}
        {typingLine ? <ScriptTyping label={m.thinking} /> : null}
      </div>
    ) : null;

  const scriptedAnswer = useMemo<DaptiScriptedAnswer | null>(() => {
    // A running script with a pasted list asked Dapti for nothing, and still draws the only list.
    if (!state || !owns || (!running && !state.askTexts && !state.buildTexts)) return null;
    const asked = (question: string) => Boolean(state.askTexts?.includes(question));
    const typed = (question: string) => running && Boolean(state.typedTexts?.includes(question));
    const built = (question: string) => Boolean(state.buildTexts?.includes(question));
    const form = previewForm && previewForm.id === state.data.formId ? previewForm : null;
    return {
      steps: (message: DaptiChatMessage, question: string) => (built(question) ? <BuildProgressBlock m={m} message={message} form={form} /> : undefined),
      replaces: (select, question) => {
        if (select?.id === ONBOARDING_CLOSING_ID) return true;
        // A script left before the build has no card of its own for the list any more.
        if (select?.id === ONBOARDING_QUESTIONS_ID) return running || Boolean(state.buildTexts);
        // Words answer what they typed: the step they are on keeps the only card.
        if (typed(question)) return true;
        return !select?.id && ((asked(question) && running) || built(question));
      },
    };
  }, [state, owns, running, m, previewForm]);

  return {
    active: owns && (running || Boolean(state?.firstTurnAt) || (state ? declinedOnScreen(state) : false)),
    running,
    at,
    after,
    scriptedAnswer,
    onboardingFor,
    onQuestion,
    onFormCreated,
    onFormPublished,
    onConversation,
    onTurnEnd,
    leave,
    releaseConversation,
    sendingAlone: () => alone.current,
    building,
    buildFocus,
    holdPreview,
    onFormGone,
  };
}

/** The look read of the site, with the logo they gave. */
function brandLook(d: DaptiScriptData): DaptiScriptBrandChoice {
  return { logo: d.brand?.logo, primaryColor: d.brand?.primaryColor, fontFamily: d.brand?.fontFamily };
}
