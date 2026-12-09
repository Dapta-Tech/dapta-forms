'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { publicFormPath, t } from '@quill/shared';
import type { FormFont } from '@quill/engine';
import type { OnboardingUseCase } from '@quill/types';
import { cn } from '@/lib/cn';
import { callAction, isTransportError } from '@/lib/call-action';
import { captureEvent } from '@/lib/product-analytics';
import { formFontStack } from '@/lib/font-stacks';
import type { DaptiChatMessage, DaptiToolStatus } from '@/lib/dapti/chat-state';
import type { DaptiBlock } from '@/lib/dapti/dcb';
import { FONT_DISPLAY_NAMES, fontForName } from '@/lib/dapti/choice-preview';
import { onboardingStartFor, type DaptiOnboardingTurn } from '@/lib/dapti/onboarding-context';
import { normalizeOnboardingWebsite } from '@/lib/dapti/onboarding-website';
import { fetchPreviewForm, type DaptiPreviewForm } from '@/lib/dapti/preview-form';
import { readInflight, readStoredConversation, storeConversation } from '@/lib/dapti/conversation-store';
import {
  advanceScript,
  endScript,
  markFirstTurn,
  nameScriptConversation,
  NO_CONVERSATION,
  patchScript,
  placeOf,
  readScript,
  SCRIPT_MAX_AGE_MS,
  scriptOwns,
  scriptTurn,
  startScript,
  storeScript,
  type DaptiScriptBrand,
  type DaptiScriptData,
  type DaptiScriptEnd,
  type DaptiScriptState,
} from '@/lib/dapti/script';
import { DAPTI_SCRIPTS, GENERAL_SCRIPT } from '@/lib/dapti/script-general';
import { recursosData, recursosOfferAccepted, startRecursosScript, type RecursosArrival } from '@/lib/dapti/script-recursos';
import { daptiProgressLine, daptiSteps, type DaptiStep } from '@/lib/dapti/tool-labels';
import { playbookPdfHref } from '@/lib/playbooks';
import { startDownload } from '@/components/playbooks/playbook-pdf';
import { publishFormAction } from '../../actions';
import { readOnboardingBrandAction } from '../../dapti-onboarding-actions';
import { DaptiBlockView, type DaptiMessages } from './dapti-blocks';
import { DAPTI_ACTIONS, daptiButton } from './dapti-buttons';
import { ScriptAnswer, ScriptCard, ScriptMessage } from './dapti-script-parts';
import { RecursosGuideView, RecursosOfferView } from './dapti-script-recursos';

/**
 * The scripted onboarding on the Dapti home (`lib/dapti/script.ts`): the views
 * of its steps, drawn as messages of Dapti with a block under each, and the
 * hook that runs a script beside the chat. Every step here is drawn by the
 * page alone: only the first turn (and what the person sends) reaches Dapti,
 * so the script spends none of the free messages of the day.
 */

type ScriptMessages = DaptiMessages['script'];

// --- Views -------------------------------------------------------------------------

/** "Pega tu web", with "No tengo web". */
export function UrlInputBlock({
  m,
  onSubmit,
  onNone,
}: {
  m: ScriptMessages;
  /** Answers whether the text was taken (false: not a web address, the step asks again). */
  onSubmit: (text: string) => boolean;
  onNone: () => void;
}) {
  const [value, setValue] = useState('');
  const [invalid, setInvalid] = useState(false);
  return (
    <ScriptCard block="url-input">
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!value.trim()) return;
          setInvalid(!onSubmit(value));
        }}
      >
        <input
          type="text"
          inputMode="url"
          autoComplete="url"
          autoCapitalize="none"
          spellCheck={false}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setInvalid(false);
          }}
          placeholder={m.websitePlaceholder}
          aria-label={m.websiteLabel}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? 'dapti-script-website-error' : undefined}
          data-testid="dapti-script-website"
          className="h-11 min-w-0 flex-1 rounded-xl border border-border bg-background px-3 text-base sm:text-sm"
        />
        <button type="submit" disabled={!value.trim()} data-testid="dapti-script-website-submit" className={daptiButton('primary')}>
          {m.websiteSubmit}
        </button>
      </form>
      {invalid ? (
        <p id="dapti-script-website-error" role="alert" data-testid="dapti-script-website-invalid" className="mt-2 text-sm text-destructive">
          {m.websiteInvalid}
        </p>
      ) : null}
      <div className={DAPTI_ACTIONS}>
        <button type="button" onClick={onNone} data-testid="dapti-script-no-website" className={daptiButton('secondary')}>
          {m.websiteNone}
        </button>
      </div>
    </ScriptCard>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** Reading the brand of the web, then what was found: logo, color and font. */
export function ScanProgressBlock({
  m,
  website,
  brand,
  applied,
}: {
  m: ScriptMessages;
  website: string;
  /** Undefined while reading; null when nothing could be read (the step shows nothing then). */
  brand: DaptiScriptBrand | null | undefined;
  applied: boolean;
}) {
  if (brand === undefined) {
    return (
      <ScriptCard block="scan-progress">
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="dapti-script-scanning">
          <i aria-hidden className="pi pi-spinner pi-spin" style={{ fontSize: 12 }} />
          {t(m.brandReading, { site: hostOf(website) })}
        </p>
        <span aria-hidden className="mt-3 block h-1 w-full overflow-hidden rounded-full bg-muted">
          <span className="block h-full w-1/3 animate-pulse rounded-full bg-signal" />
        </span>
      </ScriptCard>
    );
  }
  if (!brand) return null;
  const font = (brand.fontFamily ? fontForName(brand.fontFamily) : null) as Exclude<FormFont, 'custom'> | null;
  const fontLabel = font ? FONT_DISPLAY_NAMES[font] : (brand.fontName ?? null);
  return (
    <ScriptCard block="scan-progress">
      <p className="text-sm text-foreground" data-testid="dapti-script-brand-line">
        {applied ? m.brandApplied : m.brandFound}
      </p>
      <dl className="mt-3 grid grid-cols-3 gap-2" data-testid="dapti-script-brand">
        {brand.logo ? (
          <div className="flex min-w-0 flex-col gap-1">
            <dt className="text-xs text-muted-foreground">{m.brandLogo}</dt>
            <dd className="flex h-12 items-center justify-center rounded-lg bg-[repeating-conic-gradient(#d4d4d8_0_25%,#ffffff_0_50%)] bg-[length:12px_12px] p-1.5">
              {/* The site's own image, drawn as an image: never markup, never proxied. */}
              <img src={brand.logo} alt={brand.siteName ?? ''} referrerPolicy="no-referrer" className="max-h-9 max-w-full object-contain" data-testid="dapti-script-brand-logo" />
            </dd>
          </div>
        ) : null}
        {brand.primaryColor ? (
          <div className="flex min-w-0 flex-col gap-1">
            <dt className="text-xs text-muted-foreground">{m.brandColor}</dt>
            <dd className="flex h-12 items-end rounded-lg p-1.5 ring-1 ring-inset ring-black/10" style={{ background: brand.primaryColor }} data-testid="dapti-script-brand-color">
              <span className="rounded bg-background/90 px-1 text-2xs font-semibold tabular-nums text-foreground">{brand.primaryColor}</span>
            </dd>
          </div>
        ) : null}
        {fontLabel ? (
          <div className="flex min-w-0 flex-col gap-1">
            <dt className="text-xs text-muted-foreground">{m.brandFont}</dt>
            <dd
              className="flex h-12 items-center truncate rounded-lg bg-muted px-2 text-base text-foreground"
              style={font ? { fontFamily: formFontStack(font) } : undefined}
              data-testid="dapti-script-brand-font"
            >
              {fontLabel}
            </dd>
          </div>
        ) : null}
      </dl>
    </ScriptCard>
  );
}

const STEP_ICON: Record<DaptiToolStatus, string> = {
  running: 'pi-spinner pi-spin',
  done: 'pi-check',
  failed: 'pi-exclamation-circle',
  unknown: 'pi-question-circle',
};

function stepPhrase(m: DaptiMessages, step: DaptiStep): string {
  const phrases = m.steps.groups[step.group];
  if (step.status === 'running') return phrases.running;
  if (step.status === 'done') return phrases.done;
  if (step.status === 'unknown') return t(m.toolUnknown, { tool: phrases.running });
  return t(m.toolFailed, { tool: phrases.running });
}

/**
 * The first answer's steps, as a checklist that grows with each tool Dapti
 * calls (the same names the chat gives them, `lib/dapti/tool-labels.ts`): what
 * dForms is doing to build the form, while it does it.
 */
export function BuildProgressBlock({ m, message }: { m: DaptiMessages; message: DaptiChatMessage }) {
  const steps = daptiSteps(message.tools);
  const progress = daptiProgressLine(message);
  const working = message.status === 'streaming' || message.status === 'still_working' || message.status === 'recovering';
  if (!working && !steps.length) return null;
  return (
    <div className="w-full rounded-2xl border border-border bg-card p-4" data-testid="dapti-block" data-script-block="build-progress" data-working={working || undefined}>
      <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
        {working ? <i aria-hidden className="pi pi-spinner pi-spin" style={{ fontSize: 12 }} /> : <i aria-hidden className="pi pi-check-circle text-signal" style={{ fontSize: 13 }} />}
        {working ? m.script.buildTitle : m.script.buildDone}
      </p>
      <ul className="mt-2 flex flex-col gap-1.5" aria-label={m.steps.label} data-testid="dapti-script-capabilities">
        {steps.map((step) => (
          <li key={step.group} data-testid="dapti-script-capability" data-tool-status={step.status} className="flex items-center gap-2 text-sm text-muted-foreground">
            <i aria-hidden className={cn('pi shrink-0', STEP_ICON[step.status], step.status === 'done' && 'text-signal')} style={{ fontSize: 11 }} />
            <span className="min-w-0">{stepPhrase(m, step)}</span>
          </li>
        ))}
        {working && !steps.length ? (
          <li className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="dapti-script-starting">
            <i aria-hidden className="pi pi-spinner pi-spin shrink-0" style={{ fontSize: 11 }} />
            {m.script.buildStarting}
          </li>
        ) : null}
      </ul>
      {progress === 'writing' ? <p className="mt-2 text-xs text-muted-foreground">{m.steps.writing}</p> : null}
    </div>
  );
}

/** A synthetic choice card of the script, drawn by the same renderer as Dapti's. */
function scriptChoice(kind: 'layout' | 'background' | 'cover', m: DaptiMessages): Extract<DaptiBlock, { type: 'dcb-select' }> {
  const c = m.choice;
  const s = m.script;
  const options =
    kind === 'layout'
      ? [
          { label: c.layoutSlides, description: '', hint: s.layoutSlidesHint, layout: 'slides' },
          { label: c.layoutVertical, description: '', hint: s.layoutVerticalHint, layout: 'vertical' },
        ]
      : kind === 'background'
        ? [
            { label: c.backgroundSolid, description: '', hint: s.backgroundSolidHint, background: 'solid' },
            { label: c.backgroundPhoto, description: '', hint: s.backgroundPhotoHint, background: 'photo' },
            { label: c.backgroundGradient, description: '', hint: s.backgroundGradientHint, background: 'gradient' },
          ]
        : [
            { label: c.coverWith, description: '', hint: s.coverWithHint, cover: 'with' },
            { label: c.coverWithout, description: '', hint: s.coverWithoutHint, cover: 'without' },
          ];
  const question = kind === 'layout' ? s.layoutQuestion : kind === 'background' ? s.backgroundQuestion : s.coverQuestion;
  return { type: 'dcb-select', question, options, allowOther: false, kind };
}

/** What a tile of a scripted card sends, by its label: a whole request Dapti can act on. */
function scriptChoiceMessage(label: string, m: DaptiMessages): string {
  const c = m.choice;
  const s = m.script;
  const map: Record<string, string> = {
    [c.layoutSlides]: s.layoutSlidesMessage,
    [c.layoutVertical]: s.layoutVerticalMessage,
    [c.backgroundSolid]: s.backgroundSolidMessage,
    [c.backgroundPhoto]: s.backgroundPhotoMessage,
    [c.backgroundGradient]: s.backgroundGradientMessage,
    [c.coverWith]: s.coverWithMessage,
    [c.coverWithout]: s.coverWithoutMessage,
  };
  return map[label] ?? label;
}

export interface NextStepsState {
  publishing: boolean;
  failed: boolean;
  /** The browser refused to copy the link: it shows with a copy button. */
  copyFailed: boolean;
}

/**
 * What to do with the form Dapti built: "Publish and copy the link" first,
 * then change the questions, another format, another design. The format and
 * the design open choice cards with a picture of each option; a pick goes to
 * Dapti as the person's request.
 */
export function NextStepsBlock({
  m,
  data,
  status,
  onPublish,
  onCopy,
  onChangeQuestions,
  onPanel,
  onChoice,
}: {
  m: DaptiMessages;
  data: DaptiScriptData;
  status: NextStepsState;
  onPublish: () => void;
  onCopy: () => void;
  onChangeQuestions: () => void;
  onPanel: (panel: 'layout' | 'design') => void;
  onChoice: (message: string) => void;
}) {
  const s = m.script;
  const published = data.published && data.published.formId === data.formId ? data.published : null;
  const panel = data.panel ?? null;
  const cards = panel === 'layout' ? (['layout'] as const) : panel === 'design' ? (['background', 'cover'] as const) : [];
  return (
    <div data-dapti-waiting="" data-testid="dapti-script-next" className="scroll-mb-[calc(var(--dapti-dock-h,0px)+0.75rem)]">
      <ScriptMessage step="next">
        <ScriptCard block="next-steps">
          <p className="font-semibold text-foreground">{s.nextTitle}</p>
          {published ? (
            <div className="mt-3 flex flex-col gap-2" role="status" data-testid="dapti-script-published">
              <p className="text-sm text-foreground">{status.copyFailed ? s.publishedCopyFailed : s.published}</p>
              <div className="flex min-w-0 items-center gap-2 rounded-xl border border-border bg-background py-1 pl-3 pr-1">
                <span className="min-w-0 flex-1 truncate text-sm text-foreground" data-testid="dapti-script-link">
                  {published.url}
                </span>
                <button type="button" onClick={onCopy} className={daptiButton('secondary', 'min-h-9 px-3')} data-testid="dapti-script-copy">
                  {s.copyLink}
                </button>
                <a href={published.url} target="_blank" rel="noopener noreferrer" className={daptiButton('secondary', 'min-h-9 px-3')}>
                  {s.openLink}
                </a>
              </div>
            </div>
          ) : null}
          <div className={DAPTI_ACTIONS}>
            {published ? null : (
              <button
                type="button"
                onClick={onPublish}
                disabled={status.publishing}
                data-testid="dapti-script-publish"
                className={daptiButton('primary')}
              >
                {status.publishing ? <i aria-hidden className="pi pi-spinner pi-spin" style={{ fontSize: 12 }} /> : <i aria-hidden className="pi pi-link" style={{ fontSize: 12 }} />}
                {status.publishing ? s.publishing : s.publish}
              </button>
            )}
            <button type="button" onClick={onChangeQuestions} disabled={status.publishing} data-testid="dapti-script-change-questions" className={daptiButton('secondary')}>
              {s.changeQuestions}
            </button>
            <button
              type="button"
              onClick={() => onPanel('layout')}
              disabled={status.publishing}
              aria-pressed={panel === 'layout'}
              data-testid="dapti-script-other-format"
              className={daptiButton('secondary')}
            >
              {s.otherFormat}
            </button>
            <button
              type="button"
              onClick={() => onPanel('design')}
              disabled={status.publishing}
              aria-pressed={panel === 'design'}
              data-testid="dapti-script-design"
              className={daptiButton('secondary')}
            >
              {s.design}
            </button>
          </div>
          {status.failed ? (
            <p role="alert" className="mt-2 text-sm text-destructive" data-testid="dapti-script-publish-failed">
              {s.publishFailed}
            </p>
          ) : null}
        </ScriptCard>
        {cards.map((kind) => (
          <DaptiBlockView
            key={kind}
            block={scriptChoice(kind, m)}
            m={m}
            onSend={(label) => onChoice(scriptChoiceMessage(label, m))}
            answer={null}
            disabled={status.publishing}
            daptaUrl={null}
          />
        ))}
      </ScriptMessage>
    </div>
  );
}

// --- The hook ------------------------------------------------------------------------

/** The props every script event carries, to slice it like the chat's. */
type EventProps = () => Record<string, unknown>;

export interface DaptiScriptHandle {
  /** A script is on screen now (its views belong to the conversation shown). */
  active: boolean;
  /** Above the conversation: the steps before the first turn. */
  before: ReactNode;
  /** Under the conversation: the next steps. */
  after: ReactNode;
  /** The first answer's view (`DaptiChat`'s `scriptedAnswer`). */
  scriptedAnswer: { steps: (message: DaptiChatMessage) => ReactNode; hideClosingSelect: boolean } | null;
  /** `DaptiChat`'s `onboardingFor`: what a turn going out tells Dapti, and the cut. */
  onboardingFor: (question: string) => DaptiOnboardingTurn | null;
  /** The person sent a message (the chat's `onQuestion`). */
  onQuestion: (question: string) => void;
  /** A form was created in the running turn. */
  onFormCreated: (formId: string) => void;
  /** Dapti named the conversation. */
  onConversation: (conversationId: string) => void;
  /** A turn ended: `finished`, or found again after a drop with the forms it touched. */
  onTurnEnd: (finished: boolean, formIds?: readonly string[]) => void;
  /** "New conversation", or another conversation opened: a running script ends there. */
  leave: () => void;
}

/**
 * How the person arrived from the wizard: the general script for its use
 * case, or the resource hub's with what the server read on arrival
 * (`lib/dapti/recursos-server.ts`).
 */
export type DaptiScriptArrival =
  | { flow: 'general'; useCase: OnboardingUseCase }
  | { flow: 'recursos'; useCase: OnboardingUseCase; recursos: RecursosArrival };

/** The script an arrival starts. */
export function arrivalScript(arrival: DaptiScriptArrival, now: number = Date.now()): DaptiScriptState {
  const start = onboardingStartFor(arrival.useCase);
  if (arrival.flow === 'recursos') return startRecursosScript(recursosData(start, arrival.recursos), now);
  return startScript(GENERAL_SCRIPT, { start }, now);
}

/** The PostHog event of a `recursos` step shown for the first time (the general ones only have `onboarding_script_step_shown`). */
const RECURSOS_STEP_EVENTS: Readonly<Record<string, string>> = {
  guide: 'onb_recursos_guide_shown',
  offer: 'onb_recursos_offer_shown',
};

/** The workspace's kept script, closed (and stored so) when it ran too long. */
function keptScript(workspace: string): DaptiScriptState | null {
  const kept = readScript(workspace);
  if (kept?.status !== 'running' || Date.now() - kept.startedAt <= SCRIPT_MAX_AGE_MS) return kept;
  const s = endScript(kept, 'expired');
  storeScript(workspace, s);
  return s;
}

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
  conversationId,
  chatStarted,
  sendRef,
  previewForm,
  activeFormId,
  eventProps,
  onPublished,
}: {
  /** The workspace's account id: the script is kept under it. */
  workspace: string;
  accountCode: string;
  m: DaptiMessages;
  arrival: DaptiScriptArrival | null;
  conversationId: string | null;
  /** The chat has messages (a question went out or a conversation came back). */
  chatStarted: boolean;
  sendRef: MutableRefObject<((text: string) => void) | null>;
  /** The form the live preview last read, for the public link without another read. */
  previewForm: DaptiPreviewForm | null;
  activeFormId: string | null;
  eventProps: EventProps;
  /** A form was published from the next steps: the preview and the page's figures read again. */
  onPublished: (formId: string) => void;
}): DaptiScriptHandle {
  // An arrival is drawn at once (the server's render too): no empty start page first.
  const [state, setState] = useState<DaptiScriptState | null>(() => (arrival ? arrivalScript(arrival, 0) : null));
  const stateRef = useRef(state);
  stateRef.current = state;
  const props = useRef(eventProps);
  props.current = eventProps;
  // The kept script names its flow: a reload draws the resource hub's steps with no arrival.
  const flow = state?.flow ?? arrival?.flow ?? 'general';
  const def = DAPTI_SCRIPTS[flow];
  const capture = useCallback(
    (event: string, extra: Record<string, unknown> = {}) => captureEvent(event, { ...props.current(), flow, ...extra }),
    [flow],
  );

  /** Keep a new state: drawn, stored, and each step it shows for the first time reported. */
  const commit = useCallback(
    (next: DaptiScriptState | null) => {
      const prev = stateRef.current;
      stateRef.current = next;
      setState(next);
      if (!next || next === prev) return;
      storeScript(workspace, next);
      const shown = prev && prev.startedAt === next.startedAt ? prev.trail.length : 0;
      for (const step of next.trail.slice(shown)) {
        capture('onboarding_script_step_shown', { step });
        const recursos = next.flow === 'recursos' ? RECURSOS_STEP_EVENTS[step] : undefined;
        if (recursos) {
          const ctx = next.data.recursos;
          captureEvent(recursos, {
            ...props.current(),
            guide: next.data.guide ?? null,
            ...(step === 'guide' ? { recs: ctx?.recs.length ?? 0, highlights: Boolean(ctx?.guide.highlights.length), persona: Boolean(ctx?.handle) } : {}),
            ...(step === 'offer' ? { offer: ctx?.offer ?? null, ad_spend: next.data.adSpend ?? null } : {}),
          });
        }
      }
      if (prev?.status === 'running' && next.status === 'done') capture('onboarding_script_ended', { step: next.step, ended_by: next.endedBy });
    },
    [workspace, capture],
  );

  /**
   * The state the turn's callbacks act on. The chat is a child of the home, so
   * its effects run before this hook's mount effect: a turn the person left
   * running replays what it missed (the form it created, its end) in the
   * chat's own mount, when the state is still the first render's (null with
   * no arrival). Read from the tab then, as the mount effect will, so none of
   * it is lost. Never while rendering: the server's render has no storage.
   */
  const mounted = useRef(false);
  const current = useCallback((): DaptiScriptState | null => {
    if (!mounted.current && stateRef.current === null) {
      const kept = keptScript(workspace);
      if (kept) {
        stateRef.current = kept;
        setState(kept);
      }
    }
    return stateRef.current;
  }, [workspace]);

  // On mount: the kept script wins over an arrival (a script never starts
  // twice); a script that ran too long is closed; a running one whose first
  // turn started a conversation this tab does not keep reopens it (the home's
  // own mount reads it right after).
  useEffect(() => {
    mounted.current = true;
    const kept = keptScript(workspace);
    if (kept) {
      const s = kept;
      if (s.status === 'running' && s.conversationId && !readStoredConversation(workspace) && !readInflight(workspace)) {
        storeConversation(workspace, s.conversationId);
      }
      stateRef.current = s;
      setState(s);
      return;
    }
    if (!arrival) {
      stateRef.current = null;
      setState(null);
      return;
    }
    commit(arrivalScript(arrival));
    // Once per mount: the home is keyed by workspace.
  }, []);

  const firstTurnText = state ? m.script.firstTurn[state.data.start] : '';
  const firstTurnTextRef = useRef(firstTurnText);
  firstTurnTextRef.current = firstTurnText;

  // --- Steps ---

  const submitWebsite = useCallback(
    (text: string): boolean => {
      const s = stateRef.current;
      if (!s || s.status !== 'running' || s.step !== 'website') return true;
      const site = normalizeOnboardingWebsite(text);
      if (site.kind === 'invalid') return false;
      if (site.kind === 'website') {
        capture('onboarding_script_website_given');
        commit(advanceScript(def, s, 'website', { website: site.url }));
      } else {
        capture('onboarding_script_website_skipped', { reason: site.reason });
        commit(advanceScript(def, s, 'website', { website: null, noWebsite: site.reason }));
      }
      return true;
    },
    [def, commit, capture],
  );
  const noWebsite = useCallback(() => {
    const s = stateRef.current;
    if (!s || s.status !== 'running' || s.step !== 'website') return;
    capture('onboarding_script_website_skipped', { reason: 'skipped' });
    commit(advanceScript(def, s, 'website', { website: null, noWebsite: 'skipped' }));
  }, [def, commit, capture]);

  // --- The resource hub's steps (`script-recursos.ts`) ---

  const recursosEvent = useCallback(
    (event: string, extra: Record<string, unknown> = {}) =>
      captureEvent(event, { ...props.current(), guide: stateRef.current?.data.guide ?? null, ...extra }),
    [],
  );
  const answerRecs = useCallback(
    (yes: boolean) => {
      const s = stateRef.current;
      if (!s || s.status !== 'running' || s.flow !== 'recursos' || s.step !== 'guide') return;
      recursosEvent('onb_recursos_recs_answered', { answer: yes ? 'yes' : 'no', recs: s.data.recursos?.recs.length ?? 0 });
      commit(advanceScript(def, s, 'guide', { recsWanted: yes }));
    },
    [def, commit, recursosEvent],
  );
  const pdfDownloaded = useCallback(() => recursosEvent('onb_recursos_pdf_downloaded', { trigger: 'button' }), [recursosEvent]);
  // The PDF asked for on the landing (`?pdf=1`): its download starts once, as
  // the playbook's reader would have started it. Marked (and stored) before
  // the click, like the first turn, so a reload or a second mount never starts
  // it again. Read from the ref: on mount a kept script replaces the arrival's
  // first render, and the kept one says whether it already started.
  const pdfPending = state?.flow === 'recursos' && state.data.pdf === 'pending' && scriptOwns(state, conversationId);
  useEffect(() => {
    if (!pdfPending || !mounted.current) return;
    const s = stateRef.current;
    const guide = s?.data.recursos?.guide;
    if (!s || s.status !== 'running' || s.flow !== 'recursos' || s.data.pdf !== 'pending' || !guide) return;
    commit(patchScript(s, { pdf: 'started' }));
    recursosEvent('onb_recursos_pdf_downloaded', { trigger: 'auto' });
    startDownload(playbookPdfHref(guide.slug, guide.locale));
  }, [pdfPending, commit, recursosEvent]);
  const acceptOffer = useCallback(() => {
    const s = stateRef.current;
    if (!s || s.status !== 'running' || s.flow !== 'recursos' || s.step !== 'offer') return;
    const next = recursosOfferAccepted(s);
    if (next === s) return;
    recursosEvent('onb_recursos_offer_accepted', { offer: s.data.recursos?.offer ?? null, website: Boolean(s.data.website) });
    commit(next);
  }, [commit, recursosEvent]);
  const voiceClicked = useCallback(() => {
    const s = stateRef.current;
    if (!s || s.status !== 'running' || s.flow !== 'recursos' || s.step !== 'offer') return;
    // Every click counts as a click to Dapta; the offer counts as taken once.
    if (!s.data.voiceClicked) recursosEvent('onb_recursos_offer_accepted', { offer: 'voice' });
    recursosEvent('dapta_voice_clicked', { ad_spend: s.data.adSpend ?? null });
    commit(patchScript(s, { voiceClicked: true }));
  }, [commit, recursosEvent]);

  // The brand step reads the web once per visit to it; a reload in the middle reads it again.
  const reading = useRef(false);
  const step = state?.status === 'running' ? state.step : null;
  const website = state?.data.website ?? null;
  useEffect(() => {
    if (step !== 'brand' || !website || reading.current) return;
    reading.current = true;
    void (async () => {
      const res = await callAction(() => readOnboardingBrandAction(website, workspace), { timeoutMs: 20_000 });
      reading.current = false;
      const s = stateRef.current;
      if (!s || s.status !== 'running' || s.step !== 'brand') return;
      const ok = !isTransportError(res) && res.ok;
      const brand = ok ? res.brand : null;
      const applied = ok ? res.applied : false;
      capture('onboarding_script_brand_read', {
        ok,
        applied,
        logo: Boolean(brand?.logo),
        color: Boolean(brand?.primaryColor),
        font: Boolean(brand?.fontFamily),
      });
      commit(advanceScript(def, s, 'brand', { brand, brandApplied: applied }));
    })();
  }, [step, website, workspace, def, commit, capture]);

  // The first turn goes out by itself as soon as the build step is on screen,
  // once: it is marked (and stored) before it is sent, so a reload never sends
  // it again. Sent like a typed message, so everything a turn does (the
  // in-flight marker, the preview, the counter) works the same.
  const sentRef = useRef(false);
  const [unsent, setUnsent] = useState(false);
  const sendFirstTurn = useCallback(() => {
    const s = stateRef.current;
    const send = sendRef.current;
    if (!s || s.status !== 'running' || s.step !== 'build' || !send) return;
    sentRef.current = false;
    commit(markFirstTurn(s));
    send(firstTurnTextRef.current);
    // Refused before it went out (another tab moved the workspace): the person sends it.
    setUnsent(!sentRef.current);
  }, [sendRef, commit]);
  const firstTurnAt = state?.firstTurnAt;
  useEffect(() => {
    // Read from the ref: an effect run twice (strict mode) must not send it twice.
    if (step === 'build' && !firstTurnAt && !stateRef.current?.firstTurnAt) sendFirstTurn();
  }, [step, firstTurnAt, sendFirstTurn]);

  const onboardingFor = useCallback(
    (question: string): DaptiOnboardingTurn | null => {
      const s = stateRef.current;
      if (!s || s.status !== 'running') return null;
      // The script's own first turn (or the person sending it again after it was refused).
      if (s.step === 'build' && question === firstTurnTextRef.current) return scriptTurn(s, 'first');
      // A message of their own: it cuts the script. Before the first answer it
      // carries what the script gathered; after, the context is in the thread.
      const before = s.step !== 'next';
      capture('onboarding_script_cut', { step: s.step });
      commit({ ...endScript(s, 'cut'), firstTurnAt: s.firstTurnAt ?? Date.now() });
      return before ? scriptTurn(s, 'cut') : null;
    },
    [commit, capture],
  );

  const onQuestion = useCallback((question: string) => {
    if (question === firstTurnTextRef.current) sentRef.current = true;
    setUnsent(false);
  }, []);

  const onFormCreated = useCallback(
    (formId: string) => {
      const s = current();
      if (!s || s.status !== 'running' || s.step !== 'build' || s.data.formId) return;
      capture('onboarding_script_form_created', { form_id: formId });
      commit(patchScript(s, { formId }));
    },
    [current, commit, capture],
  );

  const onConversation = useCallback(
    (id: string) => {
      const s = current();
      if (!s || s.conversationId || !s.firstTurnAt) return;
      commit(nameScriptConversation(s, id));
    },
    [current, commit],
  );

  const onTurnEnd = useCallback(
    (finished: boolean, formIds: readonly string[] = []) => {
      const s = current();
      if (!s || s.status !== 'running' || s.step !== 'build' || !s.firstTurnAt || !finished) return;
      const formId = s.data.formId ?? formIds[0] ?? null;
      if (formId && !s.data.formId) capture('onboarding_script_form_created', { form_id: formId, recovered: true });
      commit(formId ? advanceScript(def, s, 'build', { formId }) : endScript(s, 'no_form'));
    },
    [def, current, commit, capture],
  );

  const leave = useCallback(() => {
    const s = stateRef.current;
    if (!s || (s.status !== 'running' && s.conversationId)) return;
    // A script left with no conversation of its own never shows in another one.
    commit({ ...endScript(s, 'left'), conversationId: s.conversationId ?? NO_CONVERSATION });
  }, [commit]);

  const end = useCallback(
    (by: DaptiScriptEnd) => {
      const s = stateRef.current;
      if (s) commit(endScript(s, by));
    },
    [commit],
  );

  // --- Next steps ---

  const [next, setNext] = useState<NextStepsState>({ publishing: false, failed: false, copyFailed: false });
  const copy = useCallback(async (url: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(url);
      return true;
    } catch {
      return false;
    }
  }, []);
  const publish = useCallback(async () => {
    const s = stateRef.current;
    const formId = s?.data.formId ?? activeFormId;
    if (!s || s.status !== 'running' || !formId) return;
    setNext({ publishing: true, failed: false, copyFailed: false });
    const res = await callAction(() => publishFormAction(formId));
    if (isTransportError(res) || !res.ok || !res.live) {
      setNext({ publishing: false, failed: true, copyFailed: false });
      return;
    }
    const form = previewForm?.id === formId ? previewForm : await fetchPreviewForm(formId);
    const slug = form && form !== 'gone' ? form.slug : null;
    const url = slug ? `${window.location.origin}${publicFormPath(accountCode, slug)}` : null;
    const copied = url ? await copy(url) : false;
    setNext({ publishing: false, failed: false, copyFailed: !copied });
    capture('onboarding_script_published', { form_id: formId, copied });
    const now = stateRef.current;
    if (now && url) commit(patchScript(now, { published: { formId, url } }));
    onPublished(formId);
  }, [activeFormId, previewForm, accountCode, copy, commit, capture, onPublished]);

  const changeQuestions = useCallback(() => {
    end('finished');
    sendRef.current?.(m.script.changeQuestionsMessage);
  }, [end, sendRef, m.script.changeQuestionsMessage]);
  const openPanel = useCallback(
    (panel: 'layout' | 'design') => {
      const s = stateRef.current;
      if (!s) return;
      capture('onboarding_script_next_opened', { panel });
      commit(patchScript(s, { panel: s.data.panel === panel ? null : panel }));
    },
    [commit, capture],
  );
  const choose = useCallback(
    (message: string) => {
      end('finished');
      sendRef.current?.(message);
    },
    [end, sendRef],
  );

  // --- What is drawn ---

  const owns = scriptOwns(state, conversationId);
  const running = state?.status === 'running';
  const before = useMemo(() => {
    if (!state || !owns) return null;
    const views: ReactNode[] = [];
    for (const id of state.trail) {
      if (placeOf(def, id) !== 'before') continue;
      const current = running && state.step === id;
      if (id === 'guide') {
        views.push(<RecursosGuideView key="guide" m={m.script.recursos} data={state.data} current={current} onRecs={answerRecs} onPdf={pdfDownloaded} />);
      } else if (id === 'offer') {
        views.push(<RecursosOfferView key="offer" m={m.script.recursos} data={state.data} current={current} onAccept={acceptOffer} onVoice={voiceClicked} />);
      } else if (id === 'website') {
        const d = state.data;
        const answered = d.website !== undefined;
        views.push(
          <ScriptMessage key="website" step="website">
            <p className="text-base leading-[1.6] text-foreground">{state.flow === 'recursos' ? m.script.recursos.websiteAsk : m.script.websiteAsk}</p>
            {current ? <UrlInputBlock m={m.script} onSubmit={submitWebsite} onNone={noWebsite} /> : null}
          </ScriptMessage>,
        );
        if (answered) views.push(<ScriptAnswer key="website-answer" text={d.website ?? m.script.websiteNone} />);
      } else if (id === 'brand' && state.data.website) {
        const brand = state.data.brand;
        // Nothing could be read: the script goes on without a brand, and says nothing of it.
        if (brand === null) continue;
        // A script cut while reading never shows a read that will not come.
        if (brand === undefined && !current) continue;
        views.push(
          <ScriptMessage key="brand" step="brand">
            <ScanProgressBlock m={m.script} website={state.data.website} brand={brand} applied={Boolean(state.data.brandApplied)} />
          </ScriptMessage>,
        );
      }
    }
    // The first turn did not go out (or the chat lost it before it showed): the person sends it.
    if (running && state.step === 'build' && state.firstTurnAt && (unsent || !chatStarted)) {
      views.push(
        <ScriptMessage key="build-send" step="build">
          <div className={DAPTI_ACTIONS}>
            <button type="button" onClick={sendFirstTurn} data-testid="dapti-script-send-first" className={daptiButton('primary')}>
              {m.script.buildSend}
            </button>
          </div>
        </ScriptMessage>,
      );
    }
    return views.length ? <div className="flex flex-col gap-6" data-testid="dapti-script-before">{views}</div> : null;
  }, [state, owns, running, def, m, submitWebsite, noWebsite, unsent, chatStarted, sendFirstTurn, answerRecs, pdfDownloaded, acceptOffer, voiceClicked]);

  const after =
    state && owns && running && state.step === 'next' ? (
      <NextStepsBlock
        m={m}
        data={state.data}
        status={next}
        onPublish={() => void publish()}
        onCopy={() => {
          const url = state.data.published?.url;
          if (url) void copy(url).then((ok) => setNext((n) => ({ ...n, copyFailed: !ok })));
        }}
        onChangeQuestions={changeQuestions}
        onPanel={openPanel}
        onChoice={choose}
      />
    ) : null;

  const scriptedAnswer = useMemo(
    () =>
      state && owns && state.firstTurnAt && state.endedBy !== 'cut'
        ? {
            steps: (message: DaptiChatMessage) => <BuildProgressBlock m={m} message={message} />,
            hideClosingSelect: running && state.step === 'next',
          }
        : null,
    [state, owns, running, m],
  );

  return {
    active: owns && (running || Boolean(state?.firstTurnAt)),
    before,
    after,
    scriptedAnswer,
    onboardingFor,
    onQuestion,
    onFormCreated,
    onConversation,
    onTurnEnd,
    leave,
  };
}
