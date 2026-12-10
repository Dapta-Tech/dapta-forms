'use client';

import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { resolveDesign, type FormConfig, type FormFont } from '@quill/engine';
import { t, type Locale } from '@quill/shared';
import { cn } from '@/lib/cn';
import { formFontStack } from '@/lib/font-stacks';
import {
  imageHost,
  normalizeHex,
  type ChoiceOption,
  type MotionKind,
  type MotionVariant,
  type ResolvedChoice,
} from '@/lib/dapti/choice-preview';
import type { DaptiMessages } from './dapti-blocks';
import { DAPTI_ACTIONS, daptiButton } from './dapti-buttons';
import { LOGO_BACKDROP, useLogoTone } from './logo-backdrop';

/**
 * A choice card whose options are fonts, colors or logos, drawn as what each
 * one sets, every tile the same shape: a preview on top (the form's question
 * in the face, the color itself, the logo), then the name on one line and a
 * quiet line under it (what Dapti said of the font, the hex). Picked the same
 * way as any select (a tap on the tile sends the option's label), except a
 * logo, which is chosen in the grid and sent with "Use this logo".
 */

/** What a hover over an option draws in the live preview, for now: nothing is saved. */
export interface ChoicePreviewOverride {
  fontFamily?: FormFont;
  primaryColor?: string;
  /** The language of the card the option is on: the preview's "not saved" line speaks it too. */
  locale?: Locale | null;
}

/**
 * Where a hover's override lives between the chat and the live preview. A
 * store, not state of the Dapti home: only the preview reads it, so pointing
 * at an option redraws the preview alone, never the whole conversation.
 */
export interface ChoiceOverrideStore {
  get: () => ChoicePreviewOverride | null;
  set: (override: ChoicePreviewOverride | null) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createChoiceOverrideStore(): ChoiceOverrideStore {
  let value: ChoicePreviewOverride | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      const same = value?.fontFamily === next?.fontFamily && value?.primaryColor === next?.primaryColor && value?.locale === next?.locale;
      if (same) return;
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const noSubscribe = () => () => {};
const noOverride = () => null;

/** The override a store holds now (null without a store). */
export function useChoiceOverride(store: ChoiceOverrideStore | null): ChoicePreviewOverride | null {
  return useSyncExternalStore(store?.subscribe ?? noSubscribe, store?.get ?? noOverride, noOverride);
}

interface ChoiceContextValue {
  /** The form the live preview shows, or null when there is none. */
  form: FormConfig | null;
  /** Draws an option in the live preview (null puts the form back). Absent where there is no preview. */
  preview: ((override: ChoicePreviewOverride | null) => void) | null;
}

const ChoiceContext = createContext<ChoiceContextValue>({ form: null, preview: null });

/** Around the chat and its live preview (the Dapti home): the form on screen and a way to draw an option on it. */
export function DaptiChoiceProvider({
  form,
  preview,
  children,
}: {
  form: FormConfig | null;
  /** Null where the preview is not beside the chat (a phone, or no form on screen). */
  preview: ((override: ChoicePreviewOverride | null) => void) | null;
  children: ReactNode;
}) {
  const value = useMemo(() => ({ form, preview }), [form, preview]);
  return <ChoiceContext.Provider value={value}>{children}</ChoiceContext.Provider>;
}

/** The first question of the form on screen: the sample line under each font. */
function sampleLine(form: FormConfig | null): string | null {
  const step = form?.steps.find((s) => typeof s.question === 'string' && s.question.trim());
  const text = step?.question?.trim() ?? '';
  return text ? text.slice(0, 80) : null;
}

/**
 * The option that is the value in use: the one Dapti marked, or, on an open
 * card Dapti did not mark, the one matching the form on screen.
 */
function currentLabel(choice: ResolvedChoice, form: FormConfig | null, answered: boolean): string | null {
  const marked = choice.options.find((o) => o.current);
  if (marked) return marked.label;
  if (answered || !form) return null;
  if (choice.kind === 'font') {
    const font = resolveDesign(form.branding ?? null).font;
    return choice.options.find((o) => o.previewFont === font)?.label ?? null;
  }
  // Only a card Dapti named a color card is about the buttons' color; a hex in a label could be any color.
  if (choice.kind === 'color' && choice.explicit) {
    const color = normalizeHex(form.branding?.primaryColor ?? undefined);
    return color ? (choice.options.find((o) => o.previewColor === color)?.label ?? null) : null;
  }
  return null;
}

/**
 * The grid: 2 columns on a phone, more as the chat column widens (a container
 * query, not the screen's width). Every row as tall as the tallest tile
 * (`auto-rows-fr`), so tiles side by side line up whatever their names.
 */
function gridClass(kind: ResolvedChoice['kind'], count: number): string {
  const columns =
    kind === 'layout' || kind === 'cover'
      ? count === 1 ? 'grid-cols-1' : 'grid-cols-2'
      : count === 1
      ? 'grid-cols-1'
      : kind === 'font' && count > 3
        ? 'grid-cols-2 @lg:grid-cols-3 @2xl:grid-cols-4'
        : count === 2
          ? 'grid-cols-2'
          : 'grid-cols-2 @lg:grid-cols-3';
  return cn('grid auto-rows-fr gap-2', columns, count === 1 && 'max-w-[16rem]');
}

/**
 * A tile, the same for a font, a color and a logo: the whole tile is the
 * action. Ringed when chosen; once the card is answered the others fade;
 * while the chat is busy (nothing answered yet) they all dim a little. Plain
 * classes, not `enabled:` variants, because a logo tile is a label, not a button.
 */
function tileClass(selected: boolean, answered: boolean, disabled: boolean) {
  return cn(
    'relative flex h-full min-h-11 w-full min-w-0 flex-col gap-2 rounded-xl border p-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    selected
      ? 'border-signal-edge bg-signal/15 text-foreground shadow-[inset_0_0_0_1px_var(--signal-edge)]'
      : 'border-border bg-background text-foreground',
    disabled ? 'cursor-default' : cn('cursor-pointer', !selected && 'hover:border-foreground/40 hover:bg-accent'),
    !selected && (answered ? 'opacity-50' : disabled && 'opacity-60'),
  );
}

/** The top of every tile: what the option looks like, the same height in all three kinds. */
const PREVIEW = 'relative flex h-14 w-full shrink-0 items-center overflow-hidden rounded-lg';

/** "Current", beside the name of the option that is the value in use. */
function CurrentBadge({ m }: { m: DaptiMessages }) {
  return (
    <span
      data-testid="dapti-choice-current"
      className="shrink-0 rounded-full border border-border px-1.5 text-2xs font-semibold leading-4 text-muted-foreground"
    >
      {m.choice.current}
    </span>
  );
}

/**
 * Under the preview: the name on one line (cut with an ellipsis, whole on
 * hover) with "Current" and the chosen check beside it, then quiet lines.
 */
function TileText({
  name,
  secondary,
  font,
  hint,
  current,
  chosen,
  m,
}: {
  name: string;
  secondary: string;
  font?: string;
  hint: string;
  current: boolean;
  chosen: boolean;
  m: DaptiMessages;
}) {
  return (
    <span className="flex w-full min-w-0 flex-col px-1 pb-0.5">
      <span className="flex w-full min-w-0 items-center gap-1.5">
        <span
          data-testid="dapti-choice-label"
          title={name}
          className="block min-w-0 flex-1 truncate font-semibold leading-5 text-foreground"
          style={font ? { fontFamily: font } : undefined}
        >
          {name}
        </span>
        {current ? <CurrentBadge m={m} /> : null}
        {chosen ? <i aria-hidden className="pi pi-check shrink-0 text-foreground" style={{ fontSize: 12 }} /> : null}
      </span>
      {secondary ? (
        <span data-testid="dapti-choice-secondary" title={secondary} className="block truncate text-xs leading-4 text-muted-foreground">
          {secondary}
        </span>
      ) : null}
      {hint ? (
        <span data-testid="dapti-choice-hint" title={hint} className="mt-0.5 line-clamp-2 text-xs leading-4 text-muted-foreground">
          {hint}
        </span>
      ) : null}
    </span>
  );
}

function OptionBody({ option, kind, current, chosen, sample, m }: { option: ChoiceOption; kind: 'font' | 'color'; current: boolean; chosen: boolean; sample: string; m: DaptiMessages }) {
  const font = option.previewFont ? formFontStack(option.previewFont) : undefined;
  const color = option.previewColor;
  const hint = option.hint || option.description;
  if (kind === 'color') {
    return (
      <>
        {/* The color itself, large: no sample button, nothing in it reads as an action. */}
        <span
          aria-hidden
          data-testid="dapti-choice-swatch"
          className={cn(PREVIEW, 'ring-1 ring-inset ring-black/10 dark:ring-white/15', !color && 'bg-muted')}
          style={color ? { background: color } : undefined}
        />
        <TileText name={option.name} secondary={color && option.name !== color ? color : ''} hint={hint} current={current} chosen={chosen} m={m} />
      </>
    );
  }
  return (
    <>
      {/* The form's own first question, set in the face. Up to two lines, so
          a phone's narrow tile shows the whole question instead of "¿Cuál es
          tu no..."; the box keeps its height, so the tiles still line up. */}
      <span aria-hidden data-testid="dapti-choice-sample" className={cn(PREVIEW, 'bg-muted px-3 text-foreground')}>
        <span
          data-testid="dapti-choice-sample-text"
          className="line-clamp-2 min-w-0 text-sm leading-5 [overflow-wrap:anywhere] @lg:text-[15px] @lg:leading-6"
          style={font ? { fontFamily: font } : undefined}
        >
          {sample}
        </span>
      </span>
      <TileText name={option.name} secondary={option.detail} font={font} hint={hint} current={current} chosen={chosen} m={m} />
    </>
  );
}

/** A font or color card: one tap sends the option, as in the plain list. */
export function ChoiceGrid({
  choice,
  question,
  m,
  locale = null,
  onSend,
  answer,
  disabled,
}: {
  choice: ResolvedChoice & { kind: 'font' | 'color' };
  question: string;
  m: DaptiMessages;
  /** The language the card speaks (null: the platform's). */
  locale?: Locale | null;
  onSend: (text: string) => void;
  answer: string | null;
  disabled: boolean;
}) {
  const { form, preview } = useContext(ChoiceContext);
  const answered = answer !== null;
  const current = currentLabel(choice, form, answered);
  const sample = sampleLine(form) ?? m.choice.fontSample;
  // Only what the preview can draw for sure: a face, or the buttons' color on a card Dapti named a color card.
  const live = (o: ChoiceOption): ChoicePreviewOverride | null =>
    o.previewFont
      ? { fontFamily: o.previewFont, ...(locale ? { locale } : {}) }
      : o.previewColor && choice.explicit
        ? { primaryColor: o.previewColor, ...(locale ? { locale } : {}) }
        : null;
  const previewing = useRef(false);
  const show = (o: ChoiceOption | null) => {
    if (!preview) return;
    const override = o && !disabled ? live(o) : null;
    if (!override && !previewing.current) return;
    previewing.current = Boolean(override);
    preview(override);
  };
  // The card leaves the screen or gets answered while an option is drawn: the form goes back.
  useEffect(() => {
    if (disabled && previewing.current) {
      previewing.current = false;
      preview?.(null);
    }
  }, [disabled, preview]);
  useEffect(
    () => () => {
      if (previewing.current) preview?.(null);
    },
    [preview],
  );
  return (
    <div
      className="@container"
      onPointerLeave={(e) => {
        // The keyboard is on an option: it stays drawn.
        if (!e.currentTarget.contains(document.activeElement)) show(null);
      }}
    >
      <div
        role="group"
        aria-label={question || undefined}
        data-testid="dapti-choice-grid"
        data-choice-kind={choice.kind}
        className={gridClass(choice.kind, choice.options.length)}
      >
        {choice.options.map((o) => {
          const chosen = answer === o.label;
          return (
            <button
              key={o.label}
              type="button"
              disabled={disabled}
              aria-pressed={chosen}
              data-testid="dapti-choice-option"
              data-font={o.previewFont ?? undefined}
              data-color={o.previewColor ?? undefined}
              data-current={current === o.label ? '' : undefined}
              onClick={() => {
                show(null);
                onSend(o.label);
              }}
              onPointerEnter={(e) => {
                if (e.pointerType === 'mouse') show(o);
              }}
              onFocus={() => show(o)}
              onBlur={(e) => {
                // Tab to the next option: its focus draws it; clearing first would flash the form back.
                if (e.relatedTarget instanceof Node && e.currentTarget.parentElement?.contains(e.relatedTarget)) return;
                show(null);
              }}
              className={tileClass(chosen, answered, disabled)}
            >
              <OptionBody option={o} kind={choice.kind} current={current === o.label} chosen={chosen} sample={sample} m={m} />
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * One logo: its image on a checkerboard (transparency shows), a dark one when
 * the logo is light (`useLogoTone`: a white logo vanished on the light one),
 * or the site's name when it cannot be drawn.
 */
function LogoThumb({ option, m }: { option: ChoiceOption; m: DaptiMessages }) {
  const [broken, setBroken] = useState(false);
  const image = option.previewImage;
  const src = image && 'src' in image ? image.src : null;
  const host = image ? ('host' in image ? image.host : imageHost(image.src)) : '';
  const tone = useLogoTone(src && !broken ? src : null);
  const shown = src && !broken;
  return (
    <span
      aria-hidden
      data-testid="dapti-choice-thumb"
      data-tone={shown ? tone : undefined}
      className={cn(PREVIEW, 'justify-center', LOGO_BACKDROP[shown ? tone : 'dark'])}
    >
      {/* A third party's image, drawn as it is: an img, never markup and never proxied. */}
      {shown ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
          className="max-h-10 max-w-[80%] object-contain"
        />
      ) : (
        <span data-testid="dapti-choice-thumb-fallback" className="flex min-w-0 items-center gap-1.5 px-2 text-xs text-zinc-600">
          <i aria-hidden className="pi pi-image shrink-0" style={{ fontSize: host ? 12 : 18 }} />
          {host ? <span className="truncate">{t(m.choice.logoUnavailable, { host })}</span> : null}
        </span>
      )}
    </span>
  );
}

/**
 * A logo card: the logos as tiles, one of them chosen (radio buttons, so the
 * arrow keys and a screen reader work as they do anywhere), then "Use this
 * logo" sends it and "Another logo" asks Dapti for a different one.
 */
export function LogoChoice({
  choice,
  question,
  m,
  onSend,
  answer,
  disabled,
}: {
  choice: ResolvedChoice & { kind: 'logo' };
  question: string;
  m: DaptiMessages;
  onSend: (text: string) => void;
  answer: string | null;
  disabled: boolean;
}) {
  const answered = answer !== null;
  const first = choice.options.find((o) => o.current) ?? choice.options[0];
  const [picked, setPicked] = useState(first?.label ?? '');
  const chosen = answered ? answer : picked;
  const name = `dapti-logo-${useId()}`;
  return (
    <div className="@container">
      <div
        role="radiogroup"
        aria-label={question || undefined}
        data-testid="dapti-choice-grid"
        data-choice-kind="logo"
        className={gridClass('logo', choice.options.length)}
      >
        {choice.options.map((o) => {
          const selected = chosen === o.label;
          return (
            <label
              key={o.label}
              data-testid="dapti-choice-option"
              data-selected={selected ? '' : undefined}
              className={cn(tileClass(selected, answered, disabled), 'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring')}
            >
              <input
                type="radio"
                name={name}
                value={o.label}
                checked={selected}
                disabled={disabled}
                onChange={() => setPicked(o.label)}
                className="sr-only"
              />
              <LogoThumb option={o} m={m} />
              <TileText name={o.name} secondary="" hint={o.hint || o.description} current={Boolean(o.current)} chosen={answered && selected} m={m} />
            </label>
          );
        })}
      </div>
      {answered ? null : (
        <div className={DAPTI_ACTIONS}>
          <button
            type="button"
            disabled={disabled || !picked}
            data-testid="dapti-choice-use"
            onClick={() => onSend(picked)}
            className={daptiButton('primary')}
          >
            {m.choice.logoUse}
          </button>
          <button
            type="button"
            disabled={disabled}
            data-testid="dapti-choice-other"
            onClick={() => onSend(m.choice.logoOtherMessage)}
            className={daptiButton('secondary')}
          >
            {m.choice.logoOther}
          </button>
        </div>
      )}
    </div>
  );
}

// --- Format, background and cover cards ----------------------------------------

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

function subscribeReducedMotion(listener: () => void): () => void {
  try {
    const query = window.matchMedia(REDUCED_MOTION);
    query.addEventListener?.('change', listener);
    return () => query.removeEventListener?.('change', listener);
  } catch {
    return () => {};
  }
}

function reducedMotionNow(): boolean {
  try {
    return window.matchMedia(REDUCED_MOTION).matches;
  } catch {
    return false;
  }
}

/** Whether the person asked for less motion: the mini previews hold one still frame. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, reducedMotionNow, () => false);
}

/** The colors the mini previews are drawn in: the form's, or the dForms colours a new form is born with. */
export interface MiniColors {
  primary: string;
  bg: string;
  fg: string;
}

const NEW_FORM_COLORS: MiniColors = { primary: '#3DDC84', bg: '#FFFFFF', fg: '#111111' };

function miniColors(form: FormConfig | null): MiniColors {
  const b = form?.branding;
  return {
    primary: normalizeHex(b?.primaryColor ?? undefined) ?? NEW_FORM_COLORS.primary,
    bg: normalizeHex(b?.background ?? undefined) ?? NEW_FORM_COLORS.bg,
    fg: normalizeHex(b?.foreground ?? undefined) ?? NEW_FORM_COLORS.fg,
  };
}

/** Ink that reads on a color: black on a light one, white on a dark one. */
function inkOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#111111' : '#FFFFFF';
}

/** The variant the form on screen uses now, for "Current". */
function currentVariant(kind: MotionKind, form: FormConfig | null): MotionVariant | null {
  if (!form) return null;
  if (kind === 'layout') return form.layout === 'vertical' ? 'vertical' : 'slides';
  if (kind === 'cover') return form.cover && form.cover.enabled !== false ? 'with' : 'without';
  const style = resolveDesign(form.branding ?? null).backgroundStyle;
  return style === 'image' ? 'photo' : style === 'solid' ? 'solid' : 'gradient';
}

/** A line of text in the mini form. */
function Bar({ w, color, o = 1, h = 'h-1' }: { w: string; color: string; o?: number; h?: string }) {
  return <span className={cn('block shrink-0 rounded-full', h, w)} style={{ background: color, opacity: o }} />;
}

/** A question of the mini form: its line, a quieter line, the answer box. */
function MiniQuestion({ c, ink = c.fg }: { c: MiniColors; ink?: string }) {
  return (
    <span className="flex w-full flex-col gap-1">
      <Bar w="w-3/4" color={ink} />
      <Bar w="w-1/2" color={ink} o={0.45} />
      <span className="mt-0.5 block h-2.5 w-full rounded-sm border" style={{ borderColor: ink, opacity: 0.35 }} />
    </span>
  );
}

/**
 * The picture of one option, in the form's colors: the format (slides that
 * pass from question to question, a page that scrolls), the background (a
 * solid color, a photo with the color over it, a gradient) or the cover
 * (a welcome screen with its banner, or straight to the first question).
 */
export function MotionPreview({ kind, variant, colors }: { kind: MotionKind; variant: MotionVariant | null; colors: MiniColors }) {
  const c = colors;
  const frame = 'relative block h-20 w-full shrink-0 overflow-hidden rounded-lg ring-1 ring-inset ring-black/10 dark:ring-white/15';
  const card = (
    <span className="absolute inset-x-[22%] inset-y-[20%] flex flex-col justify-center gap-1 rounded-md px-2 shadow-sm" style={{ background: c.bg }}>
      <MiniQuestion c={c} />
    </span>
  );
  let body: ReactNode = null;
  if (kind === 'layout' && variant === 'slides') {
    body = (
      <>
        <span className="absolute inset-x-0 top-0 h-0.5" style={{ background: c.primary, opacity: 0.35 }} />
        <span className="dapti-mini-slides-track absolute inset-y-0 left-0 flex w-[300%]">
          {[0, 1, 2].map((i) => (
            <span key={i} className="flex h-full w-1/3 flex-col justify-center gap-1.5 px-[12%]">
              <MiniQuestion c={c} />
              <span className="block h-2 w-1/4 rounded-sm" style={{ background: c.primary }} />
            </span>
          ))}
        </span>
      </>
    );
  } else if (kind === 'layout') {
    body = (
      <span className="dapti-mini-scroll absolute inset-x-[16%] top-2 flex flex-col gap-2.5">
        {[0, 1, 2, 3, 4].map((i) => (
          <MiniQuestion key={i} c={c} />
        ))}
        <span className="block h-2 w-1/3 rounded-sm" style={{ background: c.primary }} />
      </span>
    );
  } else if (kind === 'background' && variant === 'solid') {
    body = (
      <>
        <span className="absolute inset-0" style={{ background: c.primary }} />
        {card}
      </>
    );
  } else if (kind === 'background' && variant === 'photo') {
    body = (
      <>
        {/* A landscape drawn in CSS (sun, sky, hills), not an image file. */}
        <span
          className="dapti-mini-pan absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at 28% 32%, #FFE3A3 0 9%, transparent 10%), linear-gradient(180deg, #8DB8DE 0%, #C9DDEE 48%, #6E9460 49%, #45683C 100%)',
          }}
        />
        <span className="absolute inset-0" style={{ background: c.primary, opacity: 0.45 }} />
        {card}
      </>
    );
  } else if (kind === 'background') {
    body = (
      <>
        <span className="dapti-mini-flow absolute inset-0" style={{ backgroundImage: `linear-gradient(135deg, ${c.primary}, ${c.bg}, ${c.primary})` }} />
        {card}
      </>
    );
  } else if (variant === 'with') {
    const ink = inkOn(c.primary);
    body = (
      <>
        <span className="absolute inset-x-0 top-0 flex h-3 items-center overflow-hidden" style={{ background: c.primary }}>
          <span className="dapti-mini-marquee flex w-[200%] gap-2 px-1">
            {Array.from({ length: 12 }, (_, i) => (
              <Bar key={i} w="w-6" color={ink} o={0.7} />
            ))}
          </span>
        </span>
        <span className="absolute inset-x-[18%] top-5 flex flex-col items-center gap-1.5">
          <Bar w="w-full" h="h-1.5" color={c.fg} />
          <Bar w="w-2/3" color={c.fg} o={0.45} />
          <span className="dapti-mini-breathe mt-1 block h-2.5 w-1/3 rounded-full" style={{ background: c.primary }} />
        </span>
      </>
    );
  } else {
    body = (
      <span className="absolute inset-x-[18%] top-3 flex flex-col gap-1.5">
        <Bar w="w-3/4" h="h-1.5" color={c.fg} />
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className={cn('block h-2.5 w-full rounded-sm border', i === 1 && 'dapti-mini-pick')}
            style={i === 1 ? { borderColor: c.primary, background: c.primary } : { borderColor: c.fg, opacity: 0.35 }}
          />
        ))}
      </span>
    );
  }
  return (
    <span aria-hidden data-testid="dapti-choice-motion" data-kind={kind} data-variant={variant ?? undefined} className={frame} style={{ background: c.bg }}>
      {body}
    </span>
  );
}

/**
 * A format, background or cover card: each option a small picture of the
 * form, in its colors, moving through what the option does (a still frame with
 * reduced motion). One tap sends the option's label, as any select does.
 */
export function MotionChoiceGrid({
  choice,
  question,
  m,
  onSend,
  answer,
  disabled,
}: {
  choice: ResolvedChoice & { kind: MotionKind };
  question: string;
  m: DaptiMessages;
  onSend: (text: string) => void;
  answer: string | null;
  disabled: boolean;
}) {
  const { form } = useContext(ChoiceContext);
  const still = useReducedMotion();
  const answered = answer !== null;
  const colors = miniColors(form);
  const marked = choice.options.find((o) => o.current)?.label ?? null;
  const inUse = answered || marked ? null : currentVariant(choice.kind, form);
  return (
    <div className="@container" data-motion={still ? 'still' : 'loop'} data-testid="dapti-choice-motion-grid">
      <div
        role="group"
        aria-label={question || undefined}
        data-testid="dapti-choice-grid"
        data-choice-kind={choice.kind}
        className={gridClass(choice.kind, choice.options.length)}
      >
        {choice.options.map((o) => {
          const chosen = answer === o.label;
          const current = marked ? marked === o.label : inUse !== null && o.previewVariant === inUse;
          return (
            <button
              key={o.label}
              type="button"
              disabled={disabled}
              aria-pressed={chosen}
              data-testid="dapti-choice-option"
              data-variant={o.previewVariant ?? undefined}
              data-current={current ? '' : undefined}
              onClick={() => onSend(o.label)}
              className={tileClass(chosen, answered, disabled)}
            >
              <MotionPreview kind={choice.kind} variant={o.previewVariant} colors={colors} />
              <TileText name={o.name} secondary="" hint={o.hint || o.description} current={current} chosen={chosen} m={m} />
            </button>
          );
        })}
      </div>
    </div>
  );
}
