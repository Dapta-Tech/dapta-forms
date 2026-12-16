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
import { isDformsWriteTool } from '@/lib/dapti/write-tools';
import type { DaptiBlock } from '@/lib/dapti/dcb';
import { FONT_DISPLAY_NAMES, fontForName } from '@/lib/dapti/choice-preview';
import { LOGO_BACKDROP, useLogoTone } from './logo-backdrop';
import { onboardingStartFor, type DaptiOnboardingTurn } from '@/lib/dapti/onboarding-context';
import { DEMO_TOUR_STEP_MS, demoBuildScreen, demoBuildTiming, demoFromConfig, readDemo, type DaptiScriptDemo } from '@/lib/dapti/demo-tour';
import { normalizeOnboardingWebsite } from '@/lib/dapti/onboarding-website';
import { fetchPreviewForm, type DaptiPreviewForm } from '@/lib/dapti/preview-form';
import { readInflight, readStoredConversation, storeConversation } from '@/lib/dapti/conversation-store';
import {
  advanceScript,
  declinedOnScreen,
  demoTurn,
  dropDemo,
  endScript,
  failFirstTurn,
  markFirstTurn,
  nameScriptConversation,
  NO_CONVERSATION,
  patchScript,
  placeOf,
  readScript,
  SCRIPT_MAX_AGE_MS,
  scriptContextOwns,
  scriptOwns,
  scriptTurn,
  startScript,
  storeScript,
  type DaptiDemoAction,
  type DaptiScriptBrand,
  type DaptiScriptData,
  type DaptiScriptState,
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
  stepsAfterRecs,
  type RecursosArrival,
  type RecursosOffer,
} from '@/lib/dapti/script-recursos';
import { nextScriptLine, scriptTypingMs } from '@/lib/dapti/script-typing';
import { daptiProgressLine, daptiSteps, type DaptiStep } from '@/lib/dapti/tool-labels';
import { playbookPdfHref } from '@/lib/playbooks';
import { startDownload } from '@/components/playbooks/playbook-pdf';
import { publishFormAction } from '../../actions';
import { createOnboardingDemoAction, readOnboardingBrandAction } from '../../dapti-onboarding-actions';
import { DaptiBlockView, type DaptiMessages } from './dapti-blocks';
import type { DaptiScriptedAnswer } from './dapti-chat';
import { DAPTI_ACTIONS, daptiButton } from './dapti-buttons';
import { ScriptAnswer, ScriptCard, ScriptMessage } from './dapti-script-parts';
import { RecursosGuideView, RecursosOfferView, ScriptTyping, recursosLines } from './dapti-script-recursos';
import { DemoBuildBar, DemoBuildBlock, DemoTourBar, DemoTourMessage, prefersReducedMotion, type DemoBuildView, type DemoTourView } from './dapti-script-demo';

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
          // `flex-1` only in the row: in a phone's column it took the height from `h-11`.
          className="h-11 min-w-0 shrink-0 rounded-xl border border-border bg-background px-3 text-base sm:flex-1 sm:shrink sm:text-sm"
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
  // A light logo (white on transparent, like dapta.ai's) vanished on the light checkerboard.
  const logoTone = useLogoTone(brand?.logo ?? null);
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
            <dd className={cn('flex h-12 items-center justify-center rounded-lg p-1.5', LOGO_BACKDROP[logoTone])} data-logo-tone={logoTone}>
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
export function BuildProgressBlock({
  m,
  message,
  titles,
}: {
  m: DaptiMessages;
  message: DaptiChatMessage;
  /** The demo's "Adapting your form" in place of "Building your form". */
  titles?: { working: string; done: string };
}) {
  const steps = daptiSteps(message.tools);
  const progress = daptiProgressLine(message);
  const working = message.status === 'streaming' || message.status === 'still_working' || message.status === 'recovering';
  if (!working && !steps.length) return null;
  return (
    <div className="w-full rounded-2xl border border-border bg-card p-4" data-testid="dapti-block" data-script-block="build-progress" data-working={working || undefined}>
      <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
        {working ? <i aria-hidden className="pi pi-spinner pi-spin" style={{ fontSize: 12 }} /> : <i aria-hidden className="pi pi-check-circle text-signal" style={{ fontSize: 13 }} />}
        {working ? (titles?.working ?? m.script.buildTitle) : (titles?.done ?? m.script.buildDone)}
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
  /**
   * The script is in progress (from the first render of an arrival): the
   * shell holds back its interruptions meanwhile (`scriptOnScreen`).
   */
  running: boolean;
  /** Above the conversation: the steps before the first turn. */
  before: ReactNode;
  /**
   * Under the resource hub's recommendations (`recs`, Dapti's first answer in
   * the conversation): the steps that come after them, so they read in order.
   */
  between: ReactNode;
  /** Under the conversation: the next steps. */
  after: ReactNode;
  /** The first answer's view (`DaptiChat`'s `scriptedAnswer`). */
  scriptedAnswer: DaptiScriptedAnswer | null;
  /** `DaptiChat`'s `onboardingFor`: what a turn going out tells Dapti, and the cut. */
  onboardingFor: (question: string) => DaptiOnboardingTurn | null;
  /** The person sent a message (the chat's `onQuestion`). */
  onQuestion: (question: string) => void;
  /** A form was created in the running turn. */
  onFormCreated: (formId: string) => void;
  /** Dapti named the conversation. */
  onConversation: (conversationId: string) => void;
  /**
   * A turn ended: `finished`, or found again after a drop with the forms it
   * touched. Not finished: it failed, or was dropped and nothing was found.
   * `end` says whether it wrote to a dForms form and which select of Dapti's
   * skill it closed on (`closingId`), when the home knows.
   */
  onTurnEnd: (finished: boolean, formIds?: readonly string[], end?: DaptiScriptTurnEnd) => void;
  /** "New conversation", or another conversation opened: a running script ends there. */
  leave: () => void;
  /**
   * The demo form the script shows in the preview while nothing went to Dapti
   * yet (`lib/dapti/demo-tour.ts`), or null.
   */
  demoFormId: string | null;
  /** The walk through the demo: the screen the preview opens, a new `tick` per move. */
  tourFocus: { key: string; tick: number } | null;
  /** The walk's bar, drawn above the preview while it plays (and the build's row while Dapti builds the demo). */
  tourBar: ReactNode;
  /**
   * The script's demo is the form in the preview (or its build or walk is
   * ahead): the page keeps the bar's room over the preview the whole time,
   * through the three buttons and the steps after them, so the preview never
   * moves or changes its scale when the bar comes or goes.
   */
  tourBarSlot: boolean;
  /** The demo's buttons wait for the person in the chat (the walk is not playing): Preview says so on a phone. */
  waitsOnChat: boolean;
  /** The script is sending a turn by itself right now (no tap behind it): the page stays on the tab it is on. */
  sendingAlone: () => boolean;
  /**
   * Dapti is building the demo now (`demoBuildTiming`): the preview follows
   * the build, screen by screen, and is not the person's yet.
   */
  building: boolean;
  /** The screen the build last opened in the preview, a new `tick` per move; ticks are shared with `tourFocus`, the newer one wins. */
  buildFocus: { key: string; tick: number } | null;
  /** What covers the preview while nothing of the demo is built yet, or null. */
  previewVeil: string | null;
  /** The person touched the preview (or its frame took focus): the walk stops there. */
  onPreviewInteract: () => void;
  /** A form the preview found deleted: when it is the demo, the script goes on without it. */
  onFormGone: (formId: string) => void;
}

/** What the home knows of a turn that ended, for the script (`DaptiScriptHandle.onTurnEnd`). */
export interface DaptiScriptTurnEnd {
  /** The turn wrote to a dForms form. Absent: unknown, read as written. */
  wrote?: boolean;
  /** The `id` of the select it closed on (`DaptiTurnEnd.closingId`). */
  closingId?: string;
}

/**
 * The closing select of Dapti's first onboarding answer that the script's
 * next steps stand in for ("Publish and copy the link", "Change the
 * questions", "Use another format"). Any other closing select (the demo's
 * extras, `dforms-demo-extras`) stays in sight, and the next steps do not
 * show under it.
 */
export const ONBOARDING_CLOSING_ID = 'dforms-onboarding';

/** A message in which Dapti wrote to a dForms form (its draft, its brand). */
function wroteForm(message: DaptiChatMessage): boolean {
  return message.tools.some((tool) => tool.status === 'done' && isDformsWriteTool(tool.name));
}

/**
 * How the person arrived from the wizard: the general script for its use
 * case, or the resource hub's with what the server read on arrival
 * (`lib/dapti/recursos-server.ts`).
 */
export type DaptiScriptArrival =
  /** `demo`: the demo draft the wizard made (`?demo=<form id>`, read and checked by the server). */
  | { flow: 'general'; useCase: OnboardingUseCase; demo?: DaptiScriptDemo | null }
  | { flow: 'recursos'; useCase: OnboardingUseCase; recursos: RecursosArrival };

/** The script an arrival starts: with a demo, at the demo's own first step (`script-demo.ts`). */
export function arrivalScript(arrival: DaptiScriptArrival, now: number = Date.now()): DaptiScriptState {
  const start = onboardingStartFor(arrival.useCase);
  if (arrival.flow === 'recursos') return startRecursosScript(recursosData(start, arrival.recursos), now);
  const demo = arrival.demo ? readDemo(arrival.demo) : null;
  if (demo) return startScript(GENERAL_SCRIPT, { start, demo, formId: demo.formId }, now, 'demo');
  return startScript(GENERAL_SCRIPT, { start }, now);
}

/**
 * The demo for the resource hub's offer: made (or found) by the API, then read
 * as the preview reads it. Null when there is none: the script goes on as it
 * did before demos.
 */
async function recursosDemo(offer: RecursosOffer, workspace: string): Promise<DaptiScriptDemo | null> {
  // The API makes demos for these two; Dapti builds the others from the general steps.
  if (offer !== 'leads' && offer !== 'feedback') return null;
  const res = await callAction(() => createOnboardingDemoAction(offer, workspace), { timeoutMs: 20_000 });
  if (isTransportError(res) || !res.ok) return null;
  const form = await fetchPreviewForm(res.formId);
  return form && form !== 'gone' ? demoFromConfig(form.id, form.config) : null;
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
  phone = false,
  previewInSight = false,
  onShowPreview,
  formCard = null,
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
  /** The screen is a phone's: the demo's walk never starts by itself, "See the tour" opens it. */
  phone?: boolean;
  /** The preview is beside the chat now (a desktop with a form in it): the walk can play there by itself. */
  previewInSight?: boolean;
  /** Bring the preview into sight (`true`: the Preview tab on a phone, the preview again where it was closed) or go back to the chat. */
  onShowPreview?: (show: boolean) => void;
  /** The way to the form on a phone (`DaptiFormCard`), drawn where the script says it is ready. */
  formCard?: ReactNode;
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
        if (step === 'demo' && next.data.demo) {
          capture('onboarding_script_demo_shown', {
            form_id: next.data.demo.formId,
            capabilities: next.data.demo.capabilities,
            stops: next.data.demo.stops.length,
          });
        }
        const recursos = next.flow === 'recursos' ? RECURSOS_STEP_EVENTS[step] : undefined;
        if (recursos) {
          const ctx = next.data.recursos;
          captureEvent(recursos, {
            ...props.current(),
            guide: next.data.guide ?? null,
            ...(step === 'guide' ? { recs: ctx?.recs.length ?? 0, persona: Boolean(ctx?.handle) } : {}),
            ...(step === 'offer' ? { offer: ctx?.offer ?? null } : {}),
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
  // The demo's build animation plays only for an arrival drawn in this page
  // life: a reload finds it seen, and draws the whole list at once.
  const [animateBuild, setAnimateBuild] = useState(() => Boolean(arrival));
  // The mount effect ran: what the tab kept is read, the views' own effects may move the script on.
  const [ready, setReady] = useState(false);
  const conversationRef = useRef(conversationId);
  conversationRef.current = conversationId;
  useEffect(() => {
    mounted.current = true;
    setReady(true);
    const kept = keptScript(workspace);
    if (kept) {
      setAnimateBuild(false);
      // What the kept script had out shows at once; what comes after waits its dots.
      instantLines.current = true;
      const s = kept;
      if (s.status === 'running' && s.conversationId && !readStoredConversation(workspace) && !readInflight(workspace)) {
        storeConversation(workspace, s.conversationId);
      }
      // The recommendations went out and nothing of them is in flight any
      // more (answered while the page was away, or lost): on to the offer,
      // never a script stuck waiting for a turn that will not end here.
      if (s.status === 'running' && s.step === 'recs' && s.data.recsTurn === 'sent' && !readInflight(workspace)) {
        commit(recursosRecsDone(s));
        return;
      }
      // The same for the first turn: it stays on its step, and is kept as failed.
      const failed = readInflight(workspace) ? s : failFirstTurn(s);
      if (failed !== s) {
        commit(failed);
        return;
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

  // A demo's first turn is the button the person pressed, in the engine's own words.
  // With no website, the demo's "Adapt it to my business" says so in words:
  // the engine in production reads no `no_website=1` yet, and would ask again.
  const firstTurnText = state
    ? state.data.demo
      ? state.data.demoAction === 'change'
        ? m.script.demo.change
        : state.data.website === null
          ? m.script.demo.adaptNoWebsite
          : m.script.demo.adapt
      : m.script.firstTurn[state.data.start]
    : '';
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
      commit(recursosRecsAnswered(s, yes));
    },
    [commit, recursosEvent],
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
  // The form taken is made as the wizard's demo (`recursosDemo`), then shown
  // the same way; with none (an older API, a failure) the general steps follow.
  const [offerPending, setOfferPending] = useState(false);
  const offerPendingRef = useRef(false);
  const acceptOffer = useCallback(async () => {
    const s = stateRef.current;
    const offer = s?.data.recursos?.offer;
    if (!s || !offer || s.status !== 'running' || s.flow !== 'recursos' || s.step !== 'offer' || offerPendingRef.current) return;
    recursosEvent('onb_recursos_offer_accepted', { offer });
    offerPendingRef.current = true;
    setOfferPending(true);
    const demo = await recursosDemo(offer, workspace).catch(() => null);
    offerPendingRef.current = false;
    setOfferPending(false);
    const now = stateRef.current;
    if (!now || now.status !== 'running' || now.step !== 'offer') return;
    const next = recursosOfferAccepted(now, demo);
    if (next !== now) commit(next);
  }, [commit, recursosEvent, workspace]);
  // "No, thanks": the script ends there with Dapti's goodbye; the chat is free.
  const declineOffer = useCallback(() => {
    const s = stateRef.current;
    if (!s || s.status !== 'running' || s.flow !== 'recursos' || s.step !== 'offer' || offerPendingRef.current) return;
    recursosEvent('onb_recursos_offer_declined', { offer: s.data.recursos?.offer ?? null });
    const next = recursosOfferDeclined(s);
    if (next !== s) commit(next);
  }, [commit, recursosEvent]);

  // Dapti's messages of the resource hub's steps come one after another, each
  // after its dots (`scriptTypingMs`), never as a wall at once. Only what this
  // page life brings: a reload shows what was out already at once (`instant`),
  // and reduced motion never waits.
  const [reduced, setReduced] = useState(false);
  useEffect(() => setReduced(prefersReducedMotion()), []);
  const [linesShown, setLinesShown] = useState<ReadonlySet<string>>(() => new Set());
  const instantLines = useRef(false);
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
  const alone = useRef(false);
  const sendFirstTurn = useCallback((byItself = false) => {
    const s = stateRef.current;
    const send = sendRef.current;
    if (!s || s.status !== 'running' || s.step !== 'build' || !send) return;
    sentRef.current = false;
    commit(markFirstTurn(s));
    alone.current = byItself;
    send(firstTurnTextRef.current);
    alone.current = false;
    // Refused before it went out (another tab moved the workspace): the person sends it.
    setUnsent(!sentRef.current);
    if (!sentRef.current && stateRef.current) commit(failFirstTurn(stateRef.current));
  }, [sendRef, commit]);
  const firstTurnAt = state?.firstTurnAt;
  useEffect(() => {
    // Read from the ref: an effect run twice (strict mode) must not send it twice.
    if (step === 'build' && !firstTurnAt && !stateRef.current?.firstTurnAt) sendFirstTurn(true);
  }, [step, firstTurnAt, sendFirstTurn]);

  // The resource hub's recommendations (decision 5: Dapti writes them, with
  // its playbook tools): after the Yes, the page sends "Recommend me other
  // guides" for the person, once (marked and stored before it goes out, like
  // the first turn). Its end moves the script to the offer (`onTurnEnd`); a
  // send the chat refused goes straight there.
  const recsSentRef = useRef(false);
  const recsMessage = m.script.recursos.recsMessage;
  const recsMessageRef = useRef(recsMessage);
  recsMessageRef.current = recsMessage;
  const recsTurn = state?.data.recsTurn;
  useEffect(() => {
    const s = stateRef.current;
    if (!ready || step !== 'recs' || !s || s.step !== 'recs' || s.data.recsTurn !== 'pending') return;
    const send = sendRef.current;
    const sent = recursosRecsSent(s);
    commit(sent);
    if (!send) {
      commit(recursosRecsDone(sent));
      return;
    }
    recsSentRef.current = false;
    alone.current = true;
    send(recsMessageRef.current);
    alone.current = false;
    if (!recsSentRef.current) {
      const now = stateRef.current;
      if (now) commit(recursosRecsDone(now));
    }
  }, [ready, step, recsTurn, sendRef, commit]);

  const onboardingFor = useCallback(
    (question: string): DaptiOnboardingTurn | null => {
      const s = stateRef.current;
      // A demo's conversation names it on every turn, the website too once it
      // is known: the script's own, a message that cuts it, and every one after.
      if (s?.data.demo) {
        if (s.status !== 'running') return scriptContextOwns(s, conversationRef.current) ? demoTurn(s) : null;
        if (s.step === 'build' && question === firstTurnTextRef.current) return demoTurn(s);
        capture('onboarding_script_cut', { step: s.step });
        stopTourRef.current();
        commit({ ...endScript(s, 'cut'), firstTurnAt: s.firstTurnAt ?? Date.now() });
        return demoTurn(s);
      }
      if (!s || s.status !== 'running') {
        // The first message after "No, thanks": it carries the guide (Dapti
        // ties its answer to it), and its conversation keeps the script's
        // steps above it. After the recommendations, that conversation is
        // theirs already: the message goes on in it, with the guide too.
        if (
          s?.flow === 'recursos' &&
          declinedOnScreen(s) &&
          (conversationRef.current === null || (s.data.recsTurn !== undefined && scriptContextOwns(s, conversationRef.current)))
        ) {
          commit(markFirstTurn(s));
          return recursosRecsTurn(s);
        }
        return null;
      }
      // The recommendations' turn, sent by the page for the person.
      if (s.step === 'recs' && s.data.recsTurn === 'sent' && question === recsMessageRef.current) return recursosRecsTurn(s);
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
    if (question === recsMessageRef.current) recsSentRef.current = true;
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
      // The recommendations' turn starts the script's conversation too.
      if (!s || s.conversationId || (!s.firstTurnAt && s.data.recsTurn === undefined)) return;
      commit(nameScriptConversation(s, id));
    },
    [current, commit],
  );

  const onTurnEnd = useCallback(
    (finished: boolean, formIds: readonly string[] = [], end: DaptiScriptTurnEnd = {}) => {
      const s = current();
      // The recommendations ended, finished or not: the offer comes under them.
      if (s && s.status === 'running' && s.step === 'recs' && s.data.recsTurn === 'sent') {
        commit(recursosRecsDone(s));
        return;
      }
      if (!s || s.status !== 'running' || s.step !== 'build' || !s.firstTurnAt) return;
      if (!finished) {
        commit(failFirstTurn(s));
        return;
      }
      const formId = s.data.formId ?? formIds[0] ?? null;
      if (formId && !s.data.formId) capture('onboarding_script_form_created', { form_id: formId, recovered: true });
      if (!formId) {
        commit(endScript(s, 'no_form'));
        return;
      }
      // Dapti closed on a card of its own that the next steps do not replace
      // (the demo's extras): it stays in sight, alone, and the script ends.
      if (end.closingId && end.closingId !== ONBOARDING_CLOSING_ID) {
        capture('onboarding_script_engine_closing', { closing_id: end.closingId, form_id: formId });
        commit(endScript(patchScript(s, { formId }), 'finished'));
        return;
      }
      // "Adapt it to my business" answered with a question (no website, what
      // the business does): nothing was adapted yet, so no next steps under it.
      if (s.data.demo && s.data.demoAction === 'adapt' && end.wrote === false) {
        capture('onboarding_script_adapt_asked', { form_id: formId });
        commit(endScript(s, 'finished'));
        return;
      }
      commit(advanceScript(def, s, 'build', { formId }));
    },
    [def, current, commit, capture],
  );

  const leave = useCallback(() => {
    const s = stateRef.current;
    if (!s || (s.status !== 'running' && s.conversationId)) return;
    // A script left with no conversation of its own never shows in another one.
    commit({ ...endScript(s, 'left'), conversationId: s.conversationId ?? NO_CONVERSATION });
  }, [commit]);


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
  /** Publish a form with the builder's own action (no Dapti), its link copied. Null when it did not go live. */
  const publishLive = useCallback(
    async (formId: string): Promise<{ url: string | null; copied: boolean } | null> => {
      const res = await callAction(() => publishFormAction(formId));
      if (isTransportError(res) || !res.ok || !res.live) return null;
      const form = previewForm?.id === formId ? previewForm : await fetchPreviewForm(formId);
      const slug = form && form !== 'gone' ? form.slug : null;
      const url = slug ? `${window.location.origin}${publicFormPath(accountCode, slug)}` : null;
      const copied = url ? await copy(url) : false;
      return { url, copied };
    },
    [previewForm, accountCode, copy],
  );
  const publish = useCallback(async () => {
    const s = stateRef.current;
    const formId = s?.data.formId ?? activeFormId;
    if (!s || s.status !== 'running' || !formId) return;
    setNext({ publishing: true, failed: false, copyFailed: false });
    const done = await publishLive(formId);
    if (!done) {
      setNext({ publishing: false, failed: true, copyFailed: false });
      return;
    }
    const { url, copied } = done;
    setNext({ publishing: false, failed: false, copyFailed: !copied });
    capture('onboarding_script_published', { form_id: formId, copied });
    const now = stateRef.current;
    if (now && url) commit(patchScript(now, { published: { formId, url } }));
    onPublished(formId);
  }, [activeFormId, publishLive, commit, capture, onPublished]);

  /**
   * End the script on a message the next steps send for the person: it is
   * the conversation's first turn when nothing went to Dapti before ("Publish
   * as is", then "Change the questions"), so it is marked as one, and the
   * conversation it starts is the script's (a demo's context rides on it).
   */
  const endAndSend = useCallback(
    (message: string) => {
      const s = stateRef.current;
      if (s) commit({ ...endScript(s, 'finished'), firstTurnAt: s.firstTurnAt ?? Date.now() });
      sendRef.current?.(message);
    },
    [commit, sendRef],
  );
  const changeQuestions = useCallback(() => endAndSend(m.script.changeQuestionsMessage), [endAndSend, m.script.changeQuestionsMessage]);
  const openPanel = useCallback(
    (panel: 'layout' | 'design') => {
      const s = stateRef.current;
      if (!s) return;
      capture('onboarding_script_next_opened', { panel });
      commit(patchScript(s, { panel: s.data.panel === panel ? null : panel }));
    },
    [commit, capture],
  );
  const choose = endAndSend;

  // --- The demo (`script-demo.ts`) ---

  // The walk: one screen of the preview every `DEMO_TOUR_STEP_MS`, from the
  // cover to the reveal, once per demo (`data.tour`), stopped by any touch.
  const [tourIndex, setTourIndex] = useState<number | null>(null);
  const [tourPaused, setTourPaused] = useState(false);
  const [tourTick, setTourTick] = useState(0);
  // One count for every screen the preview is asked to open (the build's and
  // the walk's): the preview opens a request only if it is newer than the last.
  const focusTick = useRef(0);
  const nextTick = useCallback(() => ++focusTick.current, []);
  const tourIndexRef = useRef(tourIndex);
  tourIndexRef.current = tourIndex;
  const stops = state?.data.demo?.stops ?? [];
  const phoneRef = useRef(phone);
  phoneRef.current = phone;
  const inSightRef = useRef(previewInSight);
  inSightRef.current = previewInSight;
  const showPreviewRef = useRef(onShowPreview);
  showPreviewRef.current = onShowPreview;
  const owns = scriptOwns(state, conversationId);
  const running = state?.status === 'running';

  /**
   * The build is over: the script moves on to "Take a look at the form I
   * built for you". A build the person watched in the preview beside the chat
   * (a desktop) was the walk already, screen by screen: it is not played a
   * second time by itself (`data.tour`), "Replay the tour" stays.
   */
  const demoBuilt = useCallback(
    (animated: boolean) => {
      const s = stateRef.current;
      if (!s || s.status !== 'running' || s.step !== 'demo') return;
      const walked = animated && inSightRef.current && !phoneRef.current && (s.data.demo?.stops.length ?? 0) > 0;
      capture('onboarding_script_demo_build_animation_done', { form_id: s.data.demo?.formId ?? null, animated, walked });
      commit(advanceScript(def, s, 'demo', walked ? { tour: 'completed' } : {}));
    },
    [def, commit, capture],
  );
  const demoBuiltRef = useRef(demoBuilt);
  demoBuiltRef.current = demoBuilt;

  // The build: Dapti writes for a moment, then each capability of the demo is
  // in progress and then built, about a second each (`demoBuildTiming`), and
  // the preview opens the screen of each one as it is built, from an empty
  // preview to the whole form. Only for an arrival drawn in this page life
  // (`animateBuild`): a reload in the middle of it finds it seen and draws it
  // built at once, never twice; reduced motion too. No skip: the build is
  // Dapti making the form, and it is short.
  const animating = animateBuild && !reduced;
  const [buildAt, setBuildAt] = useState(-1);
  const [buildFocus, setBuildFocus] = useState<{ key: string; tick: number } | null>(null);
  const buildOn = Boolean(state && owns && running && state.step === 'demo' && state.data.demo);
  useEffect(() => {
    if (!ready || !buildOn) return;
    const demo = stateRef.current?.data.demo;
    if (!demo) return;
    const total = demo.capabilities.length;
    if (!animateBuild || prefersReducedMotion() || total === 0) {
      setBuildAt(total);
      demoBuiltRef.current(false);
      return;
    }
    const { typingMs, itemMs, settleMs } = demoBuildTiming(total);
    setBuildAt(-1);
    const timers: number[] = [];
    for (let k = 0; k <= total; k++) {
      timers.push(
        window.setTimeout(() => {
          setBuildAt(k);
          const built = k > 0 ? demo.capabilities[k - 1] : undefined;
          const key = built ? demoBuildScreen(demo, built) : null;
          if (key) setBuildFocus({ key, tick: nextTick() });
        }, typingMs + k * itemMs),
      );
    }
    timers.push(
      window.setTimeout(() => {
        // The form is whole: the preview rests on its first screen, for the person to go through.
        const first = demo.stops[0]?.key;
        if (first) setBuildFocus({ key: first, tick: nextTick() });
        demoBuiltRef.current(true);
      }, typingMs + total * itemMs + settleMs),
    );
    return () => timers.forEach((t) => window.clearTimeout(t));
    // Once per build: the timers read the demo the build started with.
  }, [ready, buildOn, animateBuild, nextTick]);
  const building = buildOn && animating;
  const buildView = (current: boolean, total: number): DemoBuildView =>
    current && animating ? { at: buildAt, working: true } : { at: total, working: current };

  const startTour = useCallback(
    (trigger: 'auto' | 'chip' | 'replay') => {
      const s = stateRef.current;
      const demo = s?.data.demo;
      if (!s || !demo || !demo.stops.length || s.status !== 'running' || s.step !== 'tour') return;
      if (!s.data.tour) commit(patchScript(s, { tour: 'started' }));
      setTourIndex(0);
      setTourPaused(false);
      setTourTick(nextTick());
      capture('onboarding_script_demo_tour_started', { form_id: demo.formId, trigger, stops: demo.stops.length });
    },
    [commit, capture, nextTick],
  );
  const endTour = useCallback(
    (how: 'completed' | 'stopped', by: 'interaction' | 'close' | 'action' | 'cut' | 'end') => {
      const index = tourIndexRef.current;
      if (index === null) return;
      tourIndexRef.current = null;
      setTourIndex(null);
      setTourPaused(false);
      const s = stateRef.current;
      if (s && s.status === 'running' && s.step === 'tour' && s.data.tour !== how) commit(patchScript(s, { tour: how }));
      capture(how === 'completed' ? 'onboarding_script_demo_tour_completed' : 'onboarding_script_demo_tour_stopped', {
        form_id: s?.data.demo?.formId ?? null,
        screen: index,
        by,
      });
      // Closed by the person on a phone: back to Chat, where the buttons are. A
      // walk that ends by itself leaves them on the form (`waitsOnChat` says so).
      if (phoneRef.current && by === 'close') showPreviewRef.current?.(false);
    },
    [commit, capture],
  );
  const stopTourRef = useRef(() => endTour('stopped', 'cut'));
  stopTourRef.current = () => endTour('stopped', 'cut');
  useEffect(() => {
    if (tourIndex === null || tourPaused) return;
    const timer = window.setTimeout(() => {
      if (tourIndex + 1 < stops.length) {
        setTourIndex(tourIndex + 1);
        setTourTick(nextTick());
      } else {
        endTour('completed', 'end');
      }
    }, DEMO_TOUR_STEP_MS);
    return () => window.clearTimeout(timer);
  }, [tourIndex, tourPaused, tourTick, stops.length, endTour, nextTick]);

  // Plays by itself once, where the preview is in sight beside the chat.
  const autoplay = Boolean(
    state && owns && running && state.step === 'tour' && stops.length && state.data.tour === undefined && previewInSight && !phone,
  );
  useEffect(() => {
    if (autoplay && tourIndexRef.current === null) startTour('auto');
  }, [autoplay, startTour]);

  const openTour = useCallback(() => {
    showPreviewRef.current?.(true);
    startTour(stateRef.current?.data.tour ? 'replay' : 'chip');
  }, [startTour]);
  const onPreviewInteract = useCallback(() => {
    if (tourIndexRef.current !== null) endTour('stopped', 'interaction');
  }, [endTour]);

  const [demoPublish, setDemoPublish] = useState({ publishing: false, failed: false });
  const demoAct = useCallback(
    async (action: DaptiDemoAction) => {
      const s = stateRef.current;
      const demo = s?.data.demo;
      if (!s || !demo || s.status !== 'running' || s.step !== 'tour' || demoPublish.publishing) return;
      if (tourIndexRef.current !== null) endTour('stopped', 'action');
      capture('onboarding_script_demo_action_clicked', { action, form_id: demo.formId });
      if (action !== 'publish') {
        commit(advanceScript(def, stateRef.current!, 'tour', { demoAction: action }));
        return;
      }
      setDemoPublish({ publishing: true, failed: false });
      const done = await publishLive(demo.formId);
      if (!done) {
        setDemoPublish({ publishing: false, failed: true });
        return;
      }
      setDemoPublish({ publishing: false, failed: false });
      setNext({ publishing: false, failed: false, copyFailed: !done.copied });
      capture('onboarding_script_demo_published', { form_id: demo.formId, copied: done.copied });
      const now = stateRef.current;
      if (now && now.status === 'running' && now.step === 'tour') {
        commit(
          advanceScript(def, now, 'tour', {
            demoAction: 'publish',
            ...(done.url ? { published: { formId: demo.formId, url: done.url } } : {}),
          }),
        );
      }
      onPublished(demo.formId);
    },
    [def, commit, capture, endTour, publishLive, onPublished, demoPublish.publishing],
  );

  const onFormGone = useCallback(
    (formId: string) => {
      const s = current();
      if (!s?.data.demo || s.data.demo.formId !== formId) return;
      if (tourIndexRef.current !== null) {
        tourIndexRef.current = null;
        setTourIndex(null);
      }
      capture('onboarding_script_demo_gone', { form_id: formId, step: s.step });
      const next = dropDemo(s);
      commit(next);
      if (next.status === 'running' && next.step !== s.step) capture('onboarding_script_step_shown', { step: next.step });
    },
    [current, commit, capture],
  );

  // --- What is drawn ---

  const tourView: DemoTourView = useMemo(() => {
    const stop = tourIndex !== null ? stops[tourIndex] : undefined;
    return { on: tourIndex !== null, paused: tourPaused, index: tourIndex ?? 0, total: stops.length, capability: stop?.capability ?? null };
  }, [tourIndex, tourPaused, stops]);

  // Above the conversation, and (after the resource hub's recommendations)
  // under Dapti's answer to them: the steps after `recs` read in order.
  const scriptViews = useMemo(() => {
    if (!state || !owns) return null;
    const early: ReactNode[] = [];
    const late: ReactNode[] = [];
    const afterRecs = stepsAfterRecs(state.trail);
    for (const id of state.trail) {
      if (placeOf(def, id) !== 'before') continue;
      const views = afterRecs.has(id) ? late : early;
      const current = running && state.step === id;
      if (id === 'demo' || id === 'tour') {
        const demo = state.data.demo;
        if (!demo) continue;
        if (id === 'demo') {
          views.push(
            <ScriptMessage key="demo" step="demo">
              <DemoBuildBlock m={m.script.demo} thinking={m.thinking} demo={demo} build={buildView(current, demo.capabilities.length)} />
            </ScriptMessage>,
          );
        } else {
          views.push(
            <DemoTourMessage
              key="tour"
              m={m.script.demo}
              data={state.data}
              current={current}
              tour={tourView}
              canAutoplay={previewInSight && !phone}
              publishing={demoPublish.publishing}
              failed={demoPublish.failed}
              publishFailedText={m.script.publishFailed}
              publishingText={m.script.publishing}
              onAction={(a) => void demoAct(a)}
              onOpenTour={openTour}
              formCard={formCard}
            />,
          );
        }
      } else if (id === 'guide') {
        views.push(
          <RecursosGuideView key="guide" m={m.script.recursos} data={state.data} current={current} onRecs={answerRecs} onPdf={pdfDownloaded} shown={lineShown} />,
        );
        if (typingLine && !state.trail.includes('offer')) views.push(<ScriptTyping key="typing" label={m.thinking} />);
      } else if (id === 'offer') {
        views.push(
          <RecursosOfferView
            key="offer"
            m={m.script.recursos}
            data={state.data}
            current={current}
            pending={offerPending}
            pendingText={m.script.demo.preparing}
            onAccept={() => void acceptOffer()}
            onDecline={declineOffer}
            shown={lineShown}
          />,
        );
        if (typingLine) views.push(<ScriptTyping key="typing" label={m.thinking} />);
      } else if (id === 'website') {
        const d = state.data;
        const answered = d.website !== undefined;
        views.push(
          <ScriptMessage key="website" step="website">
            <p className="text-base leading-[1.6] text-foreground">{d.demoAction === 'adapt' ? m.script.demo.websiteAsk : m.script.websiteAsk}</p>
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
      (afterRecs.size ? late : early).push(
        <ScriptMessage key="build-send" step="build">
          <div className={DAPTI_ACTIONS}>
            <button type="button" onClick={() => sendFirstTurn()} data-testid="dapti-script-send-first" className={daptiButton('primary')}>
              {m.script.buildSend}
            </button>
          </div>
        </ScriptMessage>,
      );
    }
    return {
      before: early.length ? <div className="flex flex-col gap-6" data-testid="dapti-script-before">{early}</div> : null,
      between: late.length ? <div className="flex flex-col gap-6" data-testid="dapti-script-between">{late}</div> : null,
    };
  }, [
    state,
    owns,
    running,
    def,
    m,
    submitWebsite,
    noWebsite,
    unsent,
    chatStarted,
    sendFirstTurn,
    answerRecs,
    pdfDownloaded,
    acceptOffer,
    declineOffer,
    offerPending,
    lineShown,
    typingLine,
    animating,
    buildAt,
    tourView,
    previewInSight,
    phone,
    demoPublish,
    demoAct,
    openTour,
    formCard,
  ]);

  const before = scriptViews?.before ?? null;
  const between = scriptViews?.between ?? null;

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

  // The first answer's checklist: the build, or the demo's adaptation. A demo
  // whose first turn only asked what to change (or came from the next steps)
  // has none: Dapti answers in its own words.
  const adapting = state?.data.demo ? state.data.demoAction === 'adapt' : false;
  const scriptedAnswer = useMemo<DaptiScriptedAnswer | null>(
    () =>
      state && owns && state.firstTurnAt && state.endedBy !== 'cut' && !state.data.offerDeclined && (!state.data.demo || adapting)
        ? {
            steps: (message: DaptiChatMessage) =>
              // An adaptation that wrote nothing was a question (the website,
              // the business): no "Your form is adapted" under it, the chat's
              // own steps instead.
              adapting && message.status === 'done' && !wroteForm(message) ? undefined : (
                <BuildProgressBlock
                  m={m}
                  message={message}
                  titles={adapting ? { working: m.script.demo.adaptTitle, done: m.script.demo.adaptDone } : undefined}
                />
              ),
            // From the first token of the turn that builds: its closing
            // choice ("Want to add anything?") would be replaced by the next
            // steps ("What do you want to do now?") as soon as it ends. A
            // build that makes no form ends the script, and the choice shows.
            // Only the closing they replace: the demo's extras stay.
            hideClosingSelect: running && (state.step === 'build' || state.step === 'next'),
            replacesSelectIds: [ONBOARDING_CLOSING_ID],
            // After the resource hub's recommendations, the build is Dapti's second answer.
            ...(state.data.recsTurn ? { answerIndex: 1 } : {}),
          }
        : null,
    [state, owns, running, m, adapting],
  );

  const demoFormId = state && owns && running && !state.firstTurnAt && state.data.demo ? state.data.demo.formId : null;
  const tourStop = tourIndex !== null ? stops[tourIndex] : undefined;
  const tourFocus = useMemo(() => (tourStop ? { key: tourStop.key, tick: tourTick } : null), [tourStop, tourTick]);
  // The bar's room stays for as long as the script's demo is the form in the
  // preview: from the build, through the walk, and on after any of the three
  // buttons (the website and brand steps, the turn that edits it, the next
  // steps) and after the script ends in that conversation. Dropping it at the
  // button would move the preview up and change the phone's scale right there.
  const demoInPreview = state?.data.demo ?? null;
  const tourBarSlot = Boolean(
    (demoFormId && state && (state.step === 'demo' || state.step === 'tour')) ||
      (owns && demoInPreview && activeFormId === demoInPreview.formId),
  );
  const tourBar = building && demoInPreview ? (
    <DemoBuildBar m={m.script.demo} demo={demoInPreview} build={{ at: buildAt, working: true }} />
  ) : tourView.on ? (
    <DemoTourBar
      m={m.script.demo}
      tour={tourView}
      onPause={() => setTourPaused(true)}
      onResume={() => setTourPaused(false)}
      onClose={() => endTour('stopped', 'close')}
    />
  ) : null;

  return {
    active: owns && (running || Boolean(state?.firstTurnAt) || (state ? declinedOnScreen(state) : false)),
    running,
    before,
    between,
    after,
    scriptedAnswer,
    onboardingFor,
    onQuestion,
    onFormCreated,
    onConversation,
    onTurnEnd,
    leave,
    demoFormId,
    tourFocus,
    tourBar,
    tourBarSlot,
    waitsOnChat: owns && running && state?.step === 'tour' && tourIndex === null,
    sendingAlone: () => alone.current,
    building,
    buildFocus,
    previewVeil: building && buildAt < 1 ? m.script.demo.previewBuilding : null,
    onPreviewInteract,
    onFormGone,
  };
}
