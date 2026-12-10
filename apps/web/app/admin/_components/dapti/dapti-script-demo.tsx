'use client';

import { useEffect, useRef, useState } from 'react';
import { t } from '@quill/shared';
import { cn } from '@/lib/cn';
import { demoBuildTiming, type DaptiScriptDemo, type DemoCapability } from '@/lib/dapti/demo-tour';
import type { DaptiDemoAction, DaptiScriptData } from '@/lib/dapti/script';
import type { DaptiMessages } from './dapti-blocks';
import { DAPTI_ACTIONS, daptiButton } from './dapti-buttons';
import { ScriptAnswer, ScriptCard, ScriptMessage } from './dapti-script-parts';
// The developers page's walkthrough already animates this way: every element
// written in its final state, the keyframes only say where it comes from, and
// reduced motion shows the end state (walkthrough.css).
import '../../developers/walkthrough.css';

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
 * "Building your form": what the demo has comes in one line at a time, about
 * 4 to 6 seconds in all (`demoBuildTiming`), read from its config. `animate`
 * is false on a reload (the list was seen) and with reduced motion: the whole
 * list at once. `onDone` is called once, when the list is complete.
 */
export function DemoBuildBlock({
  m,
  demo,
  animate,
  onDone,
}: {
  m: DemoMessages;
  demo: DaptiScriptDemo;
  animate: boolean;
  onDone?: () => void;
}) {
  const total = demo.capabilities.length;
  const [shown, setShown] = useState(() => (animate ? 0 : total));
  const [finished, setFinished] = useState(!animate);
  useEffect(() => {
    if (!animate || prefersReducedMotion() || total === 0) {
      setShown(total);
      setFinished(true);
      return;
    }
    const { itemMs, totalMs } = demoBuildTiming(total);
    const tick = window.setInterval(() => setShown((n) => Math.min(total, n + 1)), itemMs);
    const end = window.setTimeout(() => {
      window.clearInterval(tick);
      setShown(total);
      setFinished(true);
    }, totalMs);
    setShown(1);
    return () => {
      window.clearInterval(tick);
      window.clearTimeout(end);
    };
    // Once per mount: a new list is a new demo, drawn by a new block.
  }, []);
  // Reported once the list is complete and someone listens: the script hands
  // `onDone` only once it read what the tab kept (its mount effect runs after
  // this block's), so an arrival is never moved on before a reload is told apart.
  const reported = useRef(false);
  useEffect(() => {
    if (!finished || !onDone || reported.current) return;
    reported.current = true;
    onDone();
  }, [finished, onDone]);
  const working = shown < total || !finished;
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
        className="wt-stage mt-2 flex flex-col gap-1.5"
        aria-label={m.buildTitle}
        aria-live="polite"
        data-testid="dapti-demo-capabilities"
        data-done={working ? undefined : ''}
      >
        {demo.capabilities.slice(0, shown).map((c) => (
          <li key={c} data-testid="dapti-demo-capability" data-capability={c} className="wt-pop flex items-center gap-2 text-sm text-muted-foreground">
            <i aria-hidden className="pi pi-check shrink-0 text-signal" style={{ fontSize: 11 }} />
            <span className="min-w-0">{m.capabilities[c]}</span>
          </li>
        ))}
      </ul>
    </ScriptCard>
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
}) {
  const playing = tour.on && !tour.paused;
  const stops = data.demo?.stops.length ?? 0;
  // The buttons wait for the walk only while it plays by itself.
  const showButtons = current && !playing;
  const chip = current && stops > 0 && !tour.on && (!canAutoplay ? true : data.tour !== undefined);
  return (
    <>
      <ScriptMessage step="tour">
        <p className="text-base leading-[1.6] text-foreground" data-testid="dapti-demo-shown">
          {m.shown}
        </p>
        {current && playing ? (
          <p className="mt-1 text-sm text-muted-foreground" data-testid="dapti-demo-touring">
            {m.touring}
          </p>
        ) : null}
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
      className="flex shrink-0 items-center justify-between gap-2 rounded-full border border-border bg-background py-0.5 pl-3 pr-0.5 text-xs text-muted-foreground"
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
