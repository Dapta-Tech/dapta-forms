'use client';

import type { ReactNode } from 'react';
import { t } from '@quill/shared';
import { cn } from '@/lib/cn';
import type { DaptiScriptDemo, DemoCapability } from '@/lib/dapti/demo-tour';
import type { DaptiDemoAction, DaptiScriptData } from '@/lib/dapti/script';
import type { DaptiMessages } from './dapti-blocks';
import { DAPTI_ACTIONS, daptiButton } from './dapti-buttons';
import { ScriptAnswer, ScriptCard, ScriptMessage } from './dapti-script-parts';

/**
 * The views of the demo's steps of the onboarding script
 * (`lib/dapti/script-demo.ts`): Dapti "building" the demo form, naming what it
 * has one by one, then "Here is the form I built for you" with the walk through
 * it and the engine's three buttons. Drawn by the page alone: nothing here
 * reaches Dapti.
 */

type DemoMessages = DaptiMessages['script']['demo'];

/** The person asked the system for less motion. */
export function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/**
 * The build as the views draw it (`useDaptiScript`): `at` is -1 while Dapti
 * is still writing (the dots of a turn), then how many capabilities are built;
 * the one at `at` is in progress while `working`. The finished build (a reload,
 * reduced motion, a step behind) is `at` = the whole list, not working.
 */
export interface DemoBuildView {
  at: number;
  working: boolean;
}

/**
 * "Building your form": Dapti writes for a moment, then names what the demo
 * has one line at a time, read from its config: each line first in progress,
 * then done with its check, while the preview shows that screen built
 * (`useDaptiScript`). Every line is laid out from the start and the ones still
 * to come are kept invisible, so the card never grows while it builds.
 */
export function DemoBuildBlock({ m, thinking, demo, build }: { m: DemoMessages; thinking: string; demo: DaptiScriptDemo; build: DemoBuildView }) {
  const total = demo.capabilities.length;
  if (build.at < 0) {
    // The dots of a normal turn (`DaptiSteps`): Dapti is writing.
    return (
      <p className="flex min-h-6 flex-wrap items-center gap-x-2.5 gap-y-1 py-0.5 text-sm leading-6 text-muted-foreground" data-testid="dapti-demo-typing" role="status">
        <span>{thinking}</span>
        <span aria-hidden className="dapti-dots inline-flex translate-y-px items-center gap-1">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current [animation-delay:200ms]" />
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current [animation-delay:400ms]" />
        </span>
      </p>
    );
  }
  const at = Math.min(build.at, total);
  const working = build.working;
  return (
    <ScriptCard block="demo-build">
      <p className="flex items-center gap-2 text-sm font-semibold text-foreground" data-testid="dapti-demo-build-title">
        {working ? (
          <i aria-hidden className="pi pi-spinner pi-spin" style={{ fontSize: 12 }} />
        ) : (
          <i aria-hidden className="pi pi-check-circle text-signal" style={{ fontSize: 13 }} />
        )}
        {working ? m.buildTitle : m.buildDone}
      </p>
      <ul
        className="mt-2 flex flex-col gap-1.5"
        aria-label={m.buildTitle}
        data-testid="dapti-demo-capabilities"
        data-done={working ? undefined : ''}
      >
        {demo.capabilities.map((c, i) => {
          const state = i < at ? 'done' : i === at && working ? 'working' : 'later';
          return (
            <li
              key={c}
              // Still to come: in the layout, so the card keeps its height, but
              // neither seen nor read.
              aria-hidden={state === 'later' || undefined}
              data-testid={state === 'later' ? 'dapti-demo-capability-later' : 'dapti-demo-capability'}
              data-capability={c}
              data-state={state}
              className={cn(
                'flex items-center gap-2 text-sm transition-colors duration-300',
                state === 'later' ? 'invisible' : state === 'working' ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              <span aria-hidden className="inline-flex w-3 shrink-0 justify-center">
                {state === 'working' ? (
                  <i className="pi pi-spinner pi-spin text-muted-foreground" style={{ fontSize: 11 }} />
                ) : (
                  <i className="pi pi-check text-signal" style={{ fontSize: 11 }} />
                )}
              </span>
              <span className="min-w-0">{m.capabilities[c]}</span>
            </li>
          );
        })}
      </ul>
      {/* What changed, said once per line and not per tick of the card. */}
      <p className="sr-only" aria-live="polite" data-testid="dapti-demo-build-live">
        {working && at > 0 ? m.capabilities[demo.capabilities[at - 1]!] : ''}
      </p>
    </ScriptCard>
  );
}

/**
 * The row over the preview while the demo is built: what is being built now
 * and how far along it is. The same place and height as the walk's bar, so
 * the preview never moves between the two.
 */
export function DemoBuildBar({ m, demo, build }: { m: DemoMessages; demo: DaptiScriptDemo; build: DemoBuildView }) {
  const total = demo.capabilities.length;
  const at = Math.min(Math.max(build.at, 0), Math.max(total - 1, 0));
  const capability = demo.capabilities[at];
  return (
    <div
      role="status"
      data-testid="dapti-demo-build-bar"
      className="flex w-full items-center justify-between gap-2 rounded-full border border-border bg-background pl-3 pr-3 text-xs text-muted-foreground"
    >
      <span className="flex min-w-0 items-center gap-2">
        <i aria-hidden className="pi pi-spinner pi-spin shrink-0" style={{ fontSize: 10 }} />
        <span className="truncate font-medium text-foreground">
          {build.at < 0 || !capability ? m.previewBuilding : t(m.buildingLabel, { capability: m.capabilities[capability] })}
        </span>
      </span>
      {build.at >= 0 && total > 0 ? (
        <span className="shrink-0 tabular-nums">{t(m.tourPosition, { n: Math.min(build.at + 1, total), total })}</span>
      ) : null}
    </div>
  );
}

/**
 * What covers the preview before Dapti built anything: the form's screen
 * behind it is not shown yet. Lifted once the first capability is built.
 */
export function DemoBuildVeil({ text }: { text: string }) {
  return (
    <div
      data-testid="dapti-demo-build-veil"
      className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 rounded-3xl bg-card p-6 text-center"
    >
      <i aria-hidden className="pi pi-spinner pi-spin text-muted-foreground" style={{ fontSize: 18 }} />
      <p className="text-sm font-medium text-muted-foreground">{text}</p>
    </div>
  );
}

/** The walk as the views draw it. */
export interface DemoTourView {
  /** The walk is playing (or paused) now. */
  on: boolean;
  paused: boolean;
  /** The screen shown, from 0. */
  index: number;
  total: number;
  capability: DemoCapability | null;
}

/**
 * "Here is the form I built for you": while the walk plays by itself a line
 * says so; once it ends (or is cut, or on a phone where it never starts by
 * itself) the three buttons. On a phone, and wherever the preview is out of
 * sight, "See the tour" opens it; elsewhere, after it ran, "Replay the tour".
 */
export function DemoTourMessage({
  m,
  data,
  current,
  tour,
  canAutoplay,
  publishing,
  failed,
  publishFailedText,
  publishingText,
  onAction,
  onOpenTour,
  formCard = null,
}: {
  m: DemoMessages;
  data: DaptiScriptData;
  current: boolean;
  tour: DemoTourView;
  /** The preview is beside the chat (a desktop): the walk plays there by itself. */
  canAutoplay: boolean;
  publishing: boolean;
  failed: boolean;
  publishFailedText: string;
  publishingText: string;
  onAction: (action: DaptiDemoAction) => void;
  onOpenTour: () => void;
  /** The way to the form on a phone (`DaptiFormCard`). */
  formCard?: ReactNode;
}) {
  const playing = tour.on && !tour.paused;
  const stops = data.demo?.stops.length ?? 0;
  // The buttons wait for the walk only while it plays by itself.
  const showButtons = current && !playing;
  const chip = current && stops > 0 && !tour.on && (!canAutoplay ? true : data.tour !== undefined);
  return (
    <>
      {/* The next beat after the build: it fades in where it sits. */}
      <div className="dapti-fade-in" data-testid="dapti-demo-tour-message">
      <ScriptMessage step="tour">
        <p className="text-base leading-[1.6] text-foreground" data-testid="dapti-demo-shown">
          {m.shown}
        </p>
        {current && playing ? (
          <p className="mt-1 text-sm text-muted-foreground" data-testid="dapti-demo-touring">
            {m.touring}
          </p>
        ) : null}
        {current ? formCard : null}
        {showButtons ? (
          <div className={DAPTI_ACTIONS} data-testid="dapti-demo-actions">
            <button type="button" onClick={() => onAction('adapt')} disabled={publishing} data-testid="dapti-demo-adapt" className={daptiButton('primary')}>
              <i aria-hidden className="pi pi-sparkles" style={{ fontSize: 12 }} />
              {m.adapt}
            </button>
            <button type="button" onClick={() => onAction('change')} disabled={publishing} data-testid="dapti-demo-change" className={daptiButton('secondary')}>
              {m.change}
            </button>
            <button type="button" onClick={() => onAction('publish')} disabled={publishing} data-testid="dapti-demo-publish" className={daptiButton('secondary')}>
              {publishing ? <i aria-hidden className="pi pi-spinner pi-spin" style={{ fontSize: 12 }} /> : null}
              {publishing ? publishingText : m.publish}
            </button>
          </div>
        ) : null}
        {chip ? (
          <button
            type="button"
            onClick={onOpenTour}
            disabled={publishing}
            data-testid="dapti-demo-tour-open"
            className={cn(
              'mt-3 inline-flex min-h-9 items-center gap-1.5 rounded-full px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11',
            )}
          >
            <i aria-hidden className={cn('pi', canAutoplay ? 'pi-replay' : 'pi-play')} style={{ fontSize: 11 }} />
            {canAutoplay ? m.tourReplay : m.tourOpen}
          </button>
        ) : null}
        {current && failed ? (
          <p role="alert" className="mt-2 text-sm text-destructive" data-testid="dapti-demo-publish-failed">
            {publishFailedText}
          </p>
        ) : null}
      </ScriptMessage>
      </div>
      {data.demoAction === 'publish' ? <ScriptAnswer text={m.publish} /> : null}
    </>
  );
}

/**
 * The walk's bar over the preview: which screen it shows and what it is,
 * pause or resume, and close. One quiet row above the form, never over it.
 */
export function DemoTourBar({
  m,
  tour,
  onPause,
  onResume,
  onClose,
}: {
  m: DemoMessages;
  tour: DemoTourView;
  onPause: () => void;
  onResume: () => void;
  onClose: () => void;
}) {
  if (!tour.on) return null;
  const label = tour.capability ? m.capabilities[tour.capability] : m.tourLabel;
  return (
    <div
      role="status"
      data-testid="dapti-demo-tour-bar"
      data-paused={tour.paused || undefined}
      className="flex w-full shrink-0 items-center justify-between gap-2 rounded-full border border-border bg-background py-0.5 pl-3 pr-0.5 text-xs text-muted-foreground"
    >
      <span className="flex min-w-0 items-center gap-2">
        <span aria-hidden className={cn('h-1.5 w-1.5 shrink-0 rounded-full bg-signal', !tour.paused && 'animate-pulse')} />
        <span className="truncate font-medium text-foreground" data-testid="dapti-demo-tour-label">
          {label}
        </span>
        <span className="shrink-0 tabular-nums" data-testid="dapti-demo-tour-position">
          {t(m.tourPosition, { n: tour.index + 1, total: tour.total })}
        </span>
      </span>
      <span className="flex shrink-0 items-center">
        <button
          type="button"
          onClick={tour.paused ? onResume : onPause}
          aria-label={tour.paused ? m.tourPlay : m.tourPause}
          title={tour.paused ? m.tourPlay : m.tourPause}
          data-testid="dapti-demo-tour-pause"
          className="inline-flex h-8 w-8 items-center justify-center rounded-full hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:h-11 max-md:w-11"
        >
          <i aria-hidden className={cn('pi', tour.paused ? 'pi-play' : 'pi-pause')} style={{ fontSize: 10 }} />
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label={m.tourClose}
          title={m.tourClose}
          data-testid="dapti-demo-tour-close"
          className="inline-flex h-8 w-8 items-center justify-center rounded-full hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:h-11 max-md:w-11"
        >
          <i aria-hidden className="pi pi-times" style={{ fontSize: 10 }} />
        </button>
      </span>
    </div>
  );
}
