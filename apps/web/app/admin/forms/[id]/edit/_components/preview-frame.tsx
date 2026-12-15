'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Answers, FormConfig, FormLayout } from '@quill/engine';
import { publicTitle, runtimeScreens } from '@quill/engine';
import { t } from '@quill/shared';
import { cn } from '@/lib/cn';
import {
  PREVIEW_CHANNEL,
  PREVIEW_ROUTE,
  readPreviewMessage,
  type PreviewConfigMessage,
} from '@/app/preview/protocol';
import { getPreviewExtras, type EditorMessages } from './messages';
import { DEMO_COVER_KEY as PREVIEW_COVER_KEY } from '@/lib/dapti/demo-tour';

export type PreviewDevice = 'mobile' | 'tablet' | 'desktop';

/**
 * The three widths the public stylesheet actually produces — measured, not
 * guessed:
 *
 * | width | `max-480` | `min-769` | `.pf__body` padding | alignment | `.pf__inner` |
 * |-------|-----------|-----------|---------------------|-----------|--------------|
 * | 390   | ✓         | —         | `24px 16px`         | top       | fluid 358px  |
 * | 768   | —         | —         | `32px 20px 28px`    | top       | fluid 540px  |
 * | 1280  | —         | ✓         | `40px 40px 36px`    | centred   | fixed 478px  |
 *
 * Tablet is **768**, not an iPad's 834: at 834 the form is already in the
 * desktop band, so an 834 preset would show desktop twice and leave the
 * 481–768px band — a real third rendering — visible from nowhere in the product.
 *
 * The heights are real pixels rather than `h-full` because `100dvh` inside the
 * frame resolves to the FRAME's height: a stretched frame would move the fold.
 */
export const PREVIEW_VIEWPORTS: Record<PreviewDevice, { width: number; height: number }> = {
  mobile: { width: 390, height: 844 },
  tablet: { width: 768, height: 1024 },
  desktop: { width: 1280, height: 800 },
};

const DEVICES: PreviewDevice[] = ['mobile', 'tablet', 'desktop'];

/**
 * Where the preview stands, counted in SCREENS (#200): a screen of several
 * questions is one stop. The frame is still asked to start on a STEP index
 * (the preview protocol is unchanged), always the first of a screen; a form
 * without screens has one step per screen, so its numbers are exactly the
 * step numbers they always were.
 *
 * Clamped as a DERIVED value, never in an effect: deleting steps (or switching
 * the cover off) mid-preview must correct the very render that observes it,
 * and the stored state may legitimately point past the new end until the next
 * click.
 */
export function previewNav(screens: readonly (readonly unknown[])[], screen: number | 'cover', hasCover: boolean) {
  const starts: number[] = [];
  let at = 0;
  for (const members of screens) {
    starts.push(at);
    at += members.length;
  }
  const total = screens.length;
  /** The screen holding step `index`; past the end, the last one. */
  const screenAt = (index: number): number => {
    let found = 0;
    starts.forEach((start, i) => {
      if (start <= index) found = i;
    });
    return found;
  };
  const effectiveScreen: number | 'cover' =
    screen === 'cover' || total === 0 ? (hasCover ? 'cover' : 0) : (starts[screenAt(screen)] as number);
  const position = effectiveScreen === 'cover' ? -1 : screenAt(effectiveScreen);
  return {
    total,
    effectiveScreen,
    position,
    canPrev: position > (hasCover ? -1 : 0),
    canNext: position < total - 1,
    /** The screen `delta` stops away from the one shown, as the frame asks for it. */
    target(delta: number): number | 'cover' {
      const next = position + delta;
      if (next < 0 || total === 0) return hasCover ? 'cover' : 0;
      return starts[Math.min(next, total - 1)] as number;
    },
  };
}

/**
 * The step index the frame is asked to start on so that the step `key` is on
 * screen: the first step of the screen that holds it, counted over the screens
 * of an empty walk (`runtimeScreens` with no answers). Null when the key is not
 * on that default path (unknown, or hidden by logic): the caller keeps the
 * screen it shows rather than opening a wrong one.
 */
export function stepIndexForKey(screens: readonly (readonly { key: string }[])[], key: string): number | null {
  let at = 0;
  for (const members of screens) {
    if (members.some((step) => step.key === key)) return at;
    at += members.length;
  }
  return null;
}

/**
 * How the frame sits in its panel.
 *  - `device` (default): the preset width (390 / 768 / 1280) scaled to fit,
 *    inside a device bezel. The builder and the desktop chat.
 *  - `panel`: the form at the panel's own size and scale 1, no bezel, no stage
 *    padding, no address bar. The chat's Preview tab on a phone, where the
 *    panel IS a phone screen: a phone drawn inside it read at 6 or 7 px.
 */
export type PreviewFit = 'device' | 'panel';

/**
 * What the frame hands a host that draws its own one-row bar (`bar`): the
 * pager, ready to place, and the two other controls of the toolbar it
 * replaces, for the host to put where it fits (an overflow menu).
 */
export interface PreviewBarParts {
  /** Previous, the position and Next; null where there are no screens to step through (one page, an empty form). */
  pager: ReactNode | null;
  /** Back to the start of the form (its cover, else its first screen), as "Restart preview" does. */
  restart: () => void;
  /** The note that nothing is submitted from the preview (`preview.inert`). */
  inert: string;
  /** "Restart preview", in the frame's language. */
  restartLabel: string;
}

/**
 * A 44x44 hit area around a control that is drawn smaller, for the phone fit:
 * the button is the hit area and the inner mark keeps the drawing.
 */
const HIT_44 = 'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

const DEVICE_ICON: Record<PreviewDevice, string> = {
  mobile: 'pi pi-mobile',
  tablet: 'pi pi-tablet',
  desktop: 'pi pi-desktop',
};

/**
 * The device frame around the preview: an address bar showing the form's real
 * public URL, a mobile/tablet/desktop switch, and a same-origin IFRAME the real
 * public renderer draws into at that exact width.
 *
 * The iframe is the whole point. The preview used to be a DOM subtree of the
 * admin document, so the form's `@media` queries resolved against the browser
 * window: at a 390px "mobile" frame on a 1440px monitor, `(max-width: 480px)`
 * was false and `(min-width: 769px)` was TRUE — the mobile preview was the
 * desktop layout in a phone-shaped box, down to the 28px question title that
 * should have been 21px. A frame with its own browsing context gets its own
 * viewport, so media queries, `dvh` and `vw` are all correct by construction and
 * the public stylesheet needs no preview-only rules at all.
 *
 * Two consequences follow, and both are load-bearing:
 *  - **Scale, never narrow.** When 1280 does not fit the panel the iframe is
 *    `transform: scale()`d. Its viewport stays 1280, so every query still
 *    resolves there; only the picture shrinks. Narrowing it would change the
 *    rendering, which is the bug this replaces.
 *  - **The document suppresses its own scrollbars** (see `preview-document.tsx`),
 *    so a 390px frame is 390px of usable width rather than 380.
 *
 * The address bar is here rather than only in the editor header because the URL
 * is part of what an author is designing, and because a bare rectangle at 390px
 * does not read as a phone — nothing else would tell you which width you are on.
 */
export function PreviewFrame({
  device,
  onDeviceChange,
  publicPath,
  config,
  name,
  locale,
  formLocale,
  layout,
  hideAddressBar = false,
  endSlot,
  showAttribution = true,
  deviceSwitch = true,
  fit = 'device',
  compactToolbar = false,
  focus,
  live = true,
  bar,
  hidePosition = false,
  m,
}: {
  device: PreviewDevice;
  onDeviceChange: (device: PreviewDevice) => void;
  publicPath: string;
  /** The LIVE editor config — posted into the frame, never fetched by it. */
  config: FormConfig;
  /** The form's dashboard name; the public title is resolved here. */
  name: string;
  /** This frame's own strings (the editor's language). */
  locale: string;
  /**
   * The language the FORM renders in (its `language`, else the editor's), so
   * the preview shows what a visitor will see rather than the author's own
   * dashboard preference. Absent = `locale`.
   */
  formLocale?: string;
  layout: FormLayout;
  /**
   * Drop the address bar. The Preview modal already sits above the editor
   * header, which carries Copy link and Open form — repeating the URL there
   * would be chrome about chrome.
   */
  hideAddressBar?: boolean;
  /** Rendered at the toolbar's right end — the modal parks its Close here. */
  endSlot?: ReactNode;
  /**
   * The workspace's "Made with dForms" setting (`/v1/me`), posted with the
   * config so the frame shows the badge exactly when the public form will.
   */
  showAttribution?: boolean;
  /**
   * Show the mobile/tablet/desktop switch and the viewport size. Off where the
   * frame is itself on a phone (the chat's Preview tab): there the one useful
   * width is the phone's, and the switch would not fit beside the navigation.
   */
  deviceSwitch?: boolean;
  /** See {@link PreviewFit}. Absent = `device`, the framed preview. */
  fit?: PreviewFit;
  /**
   * The toolbar gives way when its row is narrow (a container query): the
   * viewport numbers first, then the device names (the icons stay, named for
   * screen readers and on hover). The home's chat, where the preview sits
   * beside the conversation on a tablet; the builder keeps its full toolbar.
   */
  compactToolbar?: boolean;
  /**
   * Open the screen that holds step `key` (`PREVIEW_COVER_KEY`: the cover).
   * Read when `tick` changes, so the same key can be focused twice (two edits
   * of the same question). A key off the default path keeps the screen shown.
   */
  focus?: { key: string; tick: number };
  /**
   * False while the form was never published: the address bar says so beside
   * its link, which until then shows only a not published notice.
   */
  live?: boolean;
  /**
   * The host's own bar in place of the toolbar: the phone's Preview tab draws
   * one row (status, name, actions, pager) and is handed the pager and the
   * other controls here. Absent, the frame draws its toolbar.
   */
  bar?: (parts: PreviewBarParts) => ReactNode;
  /**
   * Keep the pager's position ("Step 2 of 6", "2/6", "Cover") out of sight,
   * its room kept so nothing moves when it comes back: the host shows its own
   * position over the preview (the onboarding demo's build and walk, which
   * count capabilities and stops, never screens), and two counters that count
   * different things read as one of them being wrong. Absent = shown.
   */
  hidePosition?: boolean;
  m: EditorMessages['preview'];
}) {
  const panel = fit === 'panel';
  const x = getPreviewExtras(locale);
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState('');
  const [revision, setRevision] = useState(0);
  // The screen the frame is asked to START on. Survives a device switch on
  // purpose — comparing widths mid-form is the whole point of the presets.
  const [screen, setScreen] = useState<number | 'cover'>('cover');
  // Counts DOCUMENT loads, not booleans: a frame that reloads (dev HMR, a
  // navigation) re-announces itself, and the config has to be posted again.
  const [readyTick, setReadyTick] = useState(0);
  const frameRef = useRef<HTMLIFrameElement | null>(null);

  // Resolved client-side: `publicPath` is a server-stable path, and the real
  // origin is whatever host the author is actually on.
  useEffect(() => setOrigin(window.location.origin), []);

  const preset = PREVIEW_VIEWPORTS[device];
  const { stageRef, scale: fitScale, stage } = useFitScale(preset.width, preset.height);
  // In the panel fit the frame's own viewport IS the stage: at a phone's panel
  // width it falls in the public stylesheet's phone band by itself, so the
  // form renders exactly as a respondent on that phone sees it. The stage is
  // still sized by the panel alone (the framed box stays out of flow), so the
  // frame follows the stage and never the other way round.
  const { width, height } = panel && stage ? stage : preset;
  const scale = panel ? 1 : fitScale;

  // Same gate as the renderer's `coverScreen` (`config.cover && enabled !==
  // false`): an ABSENT cover object means no cover screen — `?.` alone would
  // read absence as `true` and the toolbar would announce a "Cover" position
  // the renderer never shows (every fresh form starts with no cover object).
  const hasCover = config.cover != null && config.cover.enabled !== false;
  // Empty answers: the navigation walks the default branch — the path a
  // respondent who has answered nothing yet would see. Same call the old
  // modal's stepper made, split into screens (see `previewNav`).
  const screens = useMemo(
    () => runtimeScreens(config as unknown as Parameters<typeof runtimeScreens>[0], {} as Answers),
    [config],
  );

  // A new focus tick moves the frame, adjusted DURING the render that receives
  // it (not in an effect): the new config and its screen then go out in one
  // post, so the frame never shows the new form on the old screen first. A
  // focus present when the frame mounts counts too (the chat's first read of
  // a form Dapti edited).
  const [focusTick, setFocusTick] = useState<number | undefined>(undefined);
  if (focus && focus.tick !== focusTick) {
    setFocusTick(focus.tick);
    if (focus.key === PREVIEW_COVER_KEY) {
      setScreen(hasCover ? 'cover' : 0);
    } else {
      const index = stepIndexForKey(screens, focus.key);
      if (index !== null) setScreen(index);
    }
  }

  const nav = previewNav(screens, screen, hasCover);
  const { total, effectiveScreen, position, canPrev, canNext } = nav;

  const rendererLocale = (formLocale ?? locale) === 'es' ? 'es' : 'en';
  const payload = useMemo<Omit<PreviewConfigMessage, 'channel' | 'type'>>(
    () => ({
      revision,
      config,
      name: publicTitle(config, name),
      locale: rendererLocale,
      layout,
      screen: effectiveScreen,
      showAttribution,
    }),
    [revision, config, name, rendererLocale, layout, effectiveScreen, showAttribution],
  );

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      const message = readPreviewMessage(event, frameRef.current?.contentWindow, window.location.origin);
      if (message?.type === 'ready') setReadyTick((n) => n + 1);
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Until the frame has said `ready`, keep asking. Its one announcement can
  // arrive before this component hydrates (the iframe is in the server HTML
  // and starts loading first), and a lost `ready` left the preview blank until
  // a reload. Bounded: a frame that never answers stops being asked after ~15s.
  useEffect(() => {
    if (readyTick > 0) return;
    let tries = 0;
    const timer = window.setInterval(() => {
      tries += 1;
      if (tries > 60) {
        window.clearInterval(timer);
        return;
      }
      try {
        frameRef.current?.contentWindow?.postMessage({ channel: PREVIEW_CHANNEL, type: 'ping' }, window.location.origin);
      } catch {
        // The frame is mid-navigation; the next tick tries again.
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [readyTick]);

  // Re-posted on every editor change, which is what makes the preview show the
  // IN-MEMORY draft: no 900ms autosave wait, no publish. Addressed to this exact
  // origin — never '*', which would hand a draft config to any embedder.
  useEffect(() => {
    if (readyTick === 0) return;
    try {
      frameRef.current?.contentWindow?.postMessage(
        { channel: PREVIEW_CHANNEL, type: 'config', ...payload },
        window.location.origin,
      );
    } catch {
      // `postMessage` structured-clones its payload. A config is plain JSON by
      // contract, but a clone failure here would otherwise throw out of an
      // effect and take the whole editor down with it — a stale preview is a
      // far smaller problem than a blank Design tab.
      console.warn('[forms] preview config could not be posted to the frame');
    }
  }, [readyTick, payload]);

  const fullUrl = origin ? `${origin}${publicPath}` : publicPath;
  const displayUrl = fullUrl.replace(/^https?:\/\//, '');
  const percent = Math.round(scale * 100);
  const positionLabel = `${m.step} ${position + 1} ${m.of} ${total}`;
  const viewportLabel =
    t(x.viewport, { width, height }) + (percent < 100 ? `: ${t(x.scaled, { percent })}` : '');

  async function copy() {
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked — no-op */
    }
  }

  // Stepping is over `effectiveScreen`, not the raw state: after steps shrink,
  // "next from here" must mean next from the screen actually shown.
  function go(delta: number) {
    setScreen(nav.target(delta));
  }

  function restart() {
    setScreen(hasCover ? 'cover' : 0);
    setRevision((n) => n + 1);
  }

  const steppable = !(layout === 'vertical' || (total === 0 && !hasCover));
  const barNode = bar
    ? bar({
        pager: steppable ? (
          <span className="inline-flex shrink-0 items-center" data-testid="preview-pager">
            <button
              type="button"
              onClick={() => go(-1)}
              disabled={!canPrev}
              title={m.previous}
              aria-label={m.previous}
              data-testid="preview-prev"
              className={COMPACT_BUTTON}
            >
              <i aria-hidden className="pi pi-chevron-left" style={{ fontSize: 12 }} />
            </button>
            <span
              className={cn(
                'inline-flex h-8 shrink-0 items-center whitespace-nowrap text-xs tabular-nums text-muted-foreground',
                hidePosition && 'invisible',
              )}
              aria-hidden={hidePosition || undefined}
              aria-label={effectiveScreen !== 'cover' ? positionLabel : undefined}
              title={effectiveScreen !== 'cover' ? positionLabel : undefined}
              data-testid="preview-position"
            >
              {effectiveScreen === 'cover' ? m.coverTitle : `${position + 1}/${total}`}
            </span>
            <button
              type="button"
              onClick={() => go(1)}
              disabled={!canNext}
              title={m.next}
              aria-label={m.next}
              data-testid="preview-next"
              className={COMPACT_BUTTON}
            >
              <i aria-hidden className="pi pi-chevron-right" style={{ fontSize: 12 }} />
            </button>
          </span>
        ) : null,
        restart,
        inert: m.inert,
        restartLabel: x.restart,
      })
    : null;

  return (
    <div className={cn('flex h-full min-h-0 flex-col', bar ? 'gap-0' : 'gap-2')}>
      {barNode}
      {bar ? null : (
      <>
      {/* One row, three zones. The outer 1fr columns keep the device switch
          truly centred whatever the side clusters weigh; every control shares
          the same 32px height so nothing sits visually off the line. */}
      {/* `compactToolbar`: a container, so the row can give way when narrow. */}
      <div className={cn('grid grid-cols-[1fr_auto_1fr] items-center gap-2', compactToolbar && '@container')}>
        <div className="flex min-w-0 items-center gap-2">
          {layout === 'vertical' || (total === 0 && !hasCover) ? (
            /* One page has no screens to step through, and an empty slides
               form has nothing to count ("Step 1 of 0") — the note gets the
               space the nav cluster would have used. */
            <p className="truncate text-xs text-muted-foreground">{m.inert}</p>
          ) : (
            <>
              <button
                type="button"
                onClick={() => go(-1)}
                disabled={!canPrev}
                title={m.previous}
                aria-label={m.previous}
                data-testid="preview-prev"
                className={panel ? cn(HIT_44, 'group disabled:opacity-40') : CIRCLE_BUTTON}
              >
                <CircleMark panel={panel}>
                  <i aria-hidden className="pi pi-chevron-left" style={{ fontSize: 11 }} />
                </CircleMark>
              </button>
              {/* On a phone the long "Step 5 of 5" did not fit between the
                  arrows and was cut to "Step": the short form keeps its width,
                  and the long one stays the accessible name. */}
              <span
                className={cn(
                  'inline-flex h-8 items-center text-xs tabular-nums text-muted-foreground',
                  panel ? 'shrink-0 whitespace-nowrap' : 'min-w-0 truncate',
                  hidePosition && 'invisible',
                )}
                aria-hidden={hidePosition || undefined}
                aria-label={panel && effectiveScreen !== 'cover' ? positionLabel : undefined}
                title={panel && effectiveScreen !== 'cover' ? positionLabel : undefined}
                data-testid="preview-position"
              >
                {effectiveScreen === 'cover' ? m.coverTitle : panel ? `${position + 1}/${total}` : positionLabel}
              </span>
              <button
                type="button"
                onClick={() => go(1)}
                disabled={!canNext}
                title={m.next}
                aria-label={m.next}
                data-testid="preview-next"
                className={panel ? cn(HIT_44, 'group disabled:opacity-40') : CIRCLE_BUTTON}
              >
                <CircleMark panel={panel}>
                  <i aria-hidden className="pi pi-chevron-right" style={{ fontSize: 11 }} />
                </CircleMark>
              </button>
            </>
          )}
        </div>
        {/* The panel fit has no device to switch: the panel is the device. */}
        {panel ? (
          <div />
        ) : (
          <div
            role="radiogroup"
            aria-label={m.device}
            className={cn(
              'h-8 items-center gap-0.5 rounded-full border border-input bg-card p-0.5',
              deviceSwitch ? 'inline-flex' : 'hidden',
            )}
          >
            {DEVICES.map((d) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={device === d}
                onClick={() => onDeviceChange(d)}
                data-testid={`preview-device-${d}`}
                title={compactToolbar ? (d === 'mobile' ? m.mobile : d === 'tablet' ? x.tablet : m.desktop) : undefined}
                className={cn(
                  'inline-flex h-full items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  // Same mark as the Build canvas's own device toggle
                  // (editor-toolbar.tsx): two renderings of one control.
                  device === d
                    ? 'bg-foreground text-background'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <i aria-hidden className={DEVICE_ICON[d]} style={{ fontSize: 12 }} />
                {/* A compact toolbar under 24rem: the icons alone, their names
                    kept for screen readers and on hover (`title`). */}
                <span className={compactToolbar ? '@max-[24rem]:sr-only' : undefined}>{d === 'mobile' ? m.mobile : d === 'tablet' ? x.tablet : m.desktop}</span>
              </button>
            ))}
          </div>
        )}
        <div className="flex items-center gap-2 justify-self-end">
          {/* The real numbers, so "scaled to fit" can never be mistaken for
              "rendered narrower": the viewport is 1280 either way. */}
          {panel ? null : (
            <span
              title={viewportLabel}
              aria-label={viewportLabel}
              data-testid="preview-viewport"
              className={cn(
                'h-8 shrink-0 items-center whitespace-nowrap text-2xs tabular-nums text-muted-foreground/70',
                deviceSwitch ? 'inline-flex' : 'hidden',
                compactToolbar && '@max-[28rem]:sr-only',
              )}
            >
              {width} × {height}
              {percent < 100 ? ` · ${percent}%` : ''}
            </span>
          )}
          <button
            type="button"
            onClick={restart}
            title={x.restart}
            aria-label={x.restart}
            data-testid="preview-restart"
            className={cn(
              'inline-flex shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              panel ? 'h-11 w-11' : 'h-8 w-8',
            )}
          >
            <i aria-hidden className="pi pi-replay" style={{ fontSize: 12 }} />
          </button>
          {layout === 'vertical' ? null : (
            /* The "nothing is submitted" note, folded behind an icon — as a
               sentence it dominated the row without earning the space.

               NOT a button: it carries a tooltip and does nothing else, so a
               <button> put a stop in the tab order that led nowhere and
               announced an action that does not exist. `role="img"` with a
               name is the honest markup — the copy still reaches assistive
               tech, and `title` still shows it on hover. */
            <span
              role="img"
              title={m.inert}
              aria-label={m.inert}
              data-testid="preview-inert"
              className={cn(
                'inline-flex shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground',
                panel ? 'h-11 w-11' : 'h-8 w-8',
              )}
            >
              <i aria-hidden className="pi pi-info-circle" style={{ fontSize: 12 }} />
            </span>
          )}
          {endSlot}
        </div>
      </div>
      </>
      )}

      {/* Under the host's own bar the form fills the card edge to edge: the
          card is the frame, so a second border inside it would be chrome
          about chrome. */}
      <div className={cn('flex min-h-0 flex-1 flex-col overflow-hidden bg-card', bar ? null : 'rounded-xl border border-input')}>
        {/* Address bar: the form's real public URL. The panel fit has none
            (its host carries Copy link and Open beside the preview). */}
        {panel ? null : (
          <div
            className={cn(
              'shrink-0 items-center gap-1.5 border-b border-border bg-card px-2.5 py-2',
              hideAddressBar ? 'hidden' : 'flex',
            )}
          >
            <span aria-hidden className="flex shrink-0 gap-1">
              <span className="h-2 w-2 rounded-full bg-border" />
              <span className="h-2 w-2 rounded-full bg-border" />
              <span className="h-2 w-2 rounded-full bg-border" />
            </span>
            <span
              className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md bg-background px-2 py-1"
              title={fullUrl}
            >
              <i aria-hidden className="pi pi-lock shrink-0 text-muted-foreground" style={{ fontSize: 9 }} />
              <span className="truncate text-xs text-muted-foreground">
                <span className="sr-only">{m.urlLabel}: </span>
                {displayUrl}
              </span>
            </span>
            {live ? null : (
              <span
                data-testid="preview-not-live"
                title={m.notLiveHint}
                className="shrink-0 rounded-full bg-warning/20 px-2 py-0.5 text-[11px] font-medium text-foreground"
              >
                {m.notLive}
                <span className="sr-only">. {m.notLiveHint}</span>
              </span>
            )}
            <button
              type="button"
              onClick={copy}
              title={copied ? m.copied : m.copyLink}
              aria-label={copied ? m.copied : m.copyLink}
              data-testid="preview-copy-link"
              className="shrink-0 rounded-sm p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <i aria-hidden className={`pi ${copied ? 'pi-check' : 'pi-copy'}`} style={{ fontSize: 12 }} />
            </button>
            <a
              href={publicPath}
              target="_blank"
              rel="noreferrer"
              title={m.openForm}
              aria-label={m.openForm}
              className="shrink-0 rounded-sm p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <i aria-hidden className="pi pi-external-link" style={{ fontSize: 12 }} />
            </a>
          </div>
        )}

        {/* `min-h` rather than `min-h-0`: on a narrow admin window this column
            has no definite height, and a stage of zero height would compute a
            scale of nothing. Not for the panel fit on a phone: with the
            keyboard open its room is far less than that floor. */}
        <div className={cn('flex min-h-[420px] flex-1 overflow-hidden bg-panel', panel ? 'p-0 max-md:min-h-0' : 'p-3')}>
          {/* The stage is sized by the PANEL and never by the frame it holds —
              the framed box is taken OUT OF FLOW for exactly that reason. In
              flow, shrinking the frame would shrink the stage that measured it,
              which would shrink the frame again: a scale that converges on
              zero. */}
          <div ref={stageRef} className="relative w-full flex-1">
            <div
              className={cn(
                'absolute inset-x-0 top-0 mx-auto overflow-hidden bg-background',
                // No bezel in the panel fit: the form gets the whole panel.
                panel ? null : 'border border-border shadow-sm',
                panel ? null : device === 'mobile' ? 'rounded-[28px]' : 'rounded-lg',
              )}
              // content-box so the 1px chrome border cannot clip 2px off the
              // rendering it is framing.
              style={{ width: width * scale, height: height * scale, boxSizing: 'content-box' }}
            >
              <iframe
                ref={frameRef}
                src={PREVIEW_ROUTE}
                title={m.title}
                data-testid="preview-iframe"
                // The frame's INTERNAL size is the preset; `scale` only changes
                // the picture. This is what keeps `@media`, `dvh` and `vw`
                // resolving at 390 / 768 / 1280 whatever the panel's width. The
                // panel fit is the one exception: there it is the stage's size.
                style={{
                  width,
                  height,
                  border: 0,
                  display: 'block',
                  transform: `scale(${scale})`,
                  transformOrigin: 'top left',
                }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Previous and Next in a host's one-row bar: 32 px wide and the bar's 44 px
 * tall, so three icons and the pager fit beside a form's name on a phone.
 */
const COMPACT_BUTTON =
  'inline-flex h-11 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40 disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Previous and Next as drawn in the framed preview: a 32px circle that is the button. */
const CIRCLE_BUTTON =
  'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-input bg-card text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/**
 * The 32px circle of Previous and Next. In the panel fit it is drawn inside a
 * 44x44 button (the hit area); in the device fit the button is the circle and
 * this adds nothing.
 */
function CircleMark({ panel, children }: { panel: boolean; children: ReactNode }) {
  if (!panel) return <>{children}</>;
  return (
    <span className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-input bg-card text-muted-foreground transition-colors group-hover:text-foreground">
      {children}
    </span>
  );
}

/**
 * The largest scale (never above 1) at which `width × height` fits the stage.
 *
 * Measured with a ResizeObserver rather than a breakpoint guess because the
 * Design tab's preview column and the Preview modal are different sizes, and
 * both change with the window.
 */
function useFitScale(width: number, height: number) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  // The stage's own size, whole pixels, for the panel fit. Null until measured.
  const [stage, setStage] = useState<{ width: number; height: number } | null>(null);

  const measure = useCallback(() => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const next = Math.min(1, rect.width / width, rect.height / height);
    // Snapping kills the observe → resize → observe loop a raw setState invites.
    setScale((prev) => (Math.abs(prev - next) < 0.005 ? prev : next));
    const size = { width: Math.floor(rect.width), height: Math.floor(rect.height) };
    setStage((prev) => (prev && prev.width === size.width && prev.height === size.height ? prev : size));
  }, [width, height]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure]);

  return { stageRef, scale, stage };
}
