'use client';

import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { resolveDesign, type FormConfig, type FormFont } from '@quill/engine';
import { readableOn, t } from '@quill/shared';
import { cn } from '@/lib/cn';
import { formFontStack } from '@/lib/font-stacks';
import { imageHost, normalizeHex, type ChoiceOption, type ResolvedChoice } from '@/lib/dapti/choice-preview';
import type { DaptiMessages } from './dapti-blocks';

/**
 * A choice card whose options are fonts, colors or logos, drawn as what each
 * one sets: a font in its face with a sample line, a color as a swatch and a
 * sample button, a logo as its image. Picked the same way as any select (the
 * click sends the option's label), except a logo, which is chosen in the grid
 * and sent with "Use this logo".
 */

/** What a hover over an option draws in the live preview, for now: nothing is saved. */
export interface ChoicePreviewOverride {
  fontFamily?: FormFont;
  primaryColor?: string;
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
      const same = value?.fontFamily === next?.fontFamily && value?.primaryColor === next?.primaryColor;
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

/** The grid: 2 columns on a phone, more as the chat column widens (a container query, not the screen's width). */
function gridClass(kind: ResolvedChoice['kind'], count: number): string {
  if (count === 1) return 'grid-cols-1';
  if (kind === 'font' && count > 3) return 'grid-cols-2 @lg:grid-cols-3 @2xl:grid-cols-4';
  return count === 2 ? 'grid-cols-2' : 'grid-cols-2 @lg:grid-cols-3';
}

/**
 * A tile: ringed when chosen; once the card is answered the others fade; while
 * the chat is busy (nothing answered yet) they all dim a little. Plain classes,
 * not `disabled:` variants, because a logo tile is a label, not a button.
 */
function tileClass(selected: boolean, answered: boolean, disabled: boolean) {
  return cn(
    'relative flex min-h-11 w-full min-w-0 flex-col rounded-xl border p-3 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    selected
      ? 'border-signal-edge bg-signal/15 text-foreground shadow-[inset_0_0_0_1px_var(--signal-edge)]'
      : 'border-border bg-background text-foreground enabled:hover:border-foreground/40 enabled:hover:bg-accent disabled:cursor-default',
    !selected && (answered ? 'opacity-50' : disabled && 'opacity-60'),
  );
}

function CurrentBadge({ m }: { m: DaptiMessages }) {
  return (
    <span
      data-testid="dapti-choice-current"
      className="shrink-0 rounded-full border border-border px-1.5 py-px text-2xs font-medium leading-4 text-faint"
    >
      {m.choice.current}
    </span>
  );
}

function OptionBody({ option, kind, current, chosen, sample, m }: { option: ChoiceOption; kind: 'font' | 'color'; current: boolean; chosen: boolean; sample: string; m: DaptiMessages }) {
  const font = option.previewFont ? formFontStack(option.previewFont) : undefined;
  const color = option.previewColor;
  // The label already names the hex most of the time; when it does not, the hex goes under it.
  const hexShown = color && !option.label.toUpperCase().includes(color) ? color : null;
  return (
    <>
      <span className="flex w-full min-w-0 items-start gap-2">
        {kind === 'color' && color ? (
          <span aria-hidden data-testid="dapti-choice-swatch" className="mt-px h-5 w-5 shrink-0 rounded-full ring-1 ring-inset ring-black/15 dark:ring-white/20" style={{ background: color }} />
        ) : null}
        <span
          data-testid="dapti-choice-label"
          className={cn('min-w-0 flex-1 [overflow-wrap:anywhere]', kind === 'font' ? 'text-base font-semibold leading-snug' : 'font-medium')}
          style={font ? { fontFamily: font } : undefined}
        >
          {option.label}
        </span>
        {chosen ? <i aria-hidden className="pi pi-check mt-1 shrink-0" style={{ fontSize: 12 }} /> : null}
      </span>
      {/* On a line of its own: beside the label it would leave a narrow tile too little room for a hex. */}
      {current ? (
        <span className="mt-1 flex">
          <CurrentBadge m={m} />
        </span>
      ) : null}
      {hexShown ? <span className="mt-0.5 text-xs text-muted-foreground">{hexShown}</span> : null}
      {kind === 'font' && font ? (
        <span aria-hidden className="mt-1 block w-full truncate text-sm text-muted-foreground" style={{ fontFamily: font }}>
          {sample}
        </span>
      ) : null}
      {kind === 'color' && color ? (
        <span
          aria-hidden
          data-testid="dapti-choice-button"
          className="mt-2 inline-flex h-7 max-w-full items-center self-start rounded-md px-3 text-xs font-semibold ring-1 ring-inset ring-black/10 dark:ring-white/15"
          style={{ background: color, color: readableOn(color) }}
        >
          <span className="truncate">{m.choice.colorButton}</span>
        </span>
      ) : null}
      {option.hint || option.description ? (
        <span className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">{option.hint || option.description}</span>
      ) : null}
    </>
  );
}

/** A font or color card: one tap sends the option, as in the plain list. */
export function ChoiceGrid({
  choice,
  question,
  m,
  onSend,
  answer,
  disabled,
}: {
  choice: ResolvedChoice & { kind: 'font' | 'color' };
  question: string;
  m: DaptiMessages;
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
    o.previewFont ? { fontFamily: o.previewFont } : o.previewColor && choice.explicit ? { primaryColor: o.previewColor } : null;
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
        className={cn('grid gap-2', gridClass(choice.kind, choice.options.length))}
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

/** One logo: its image on a checkerboard (transparent and light logos show), or the site's name when it cannot be drawn. */
function LogoThumb({ option, m }: { option: ChoiceOption; m: DaptiMessages }) {
  const [broken, setBroken] = useState(false);
  const image = option.previewImage;
  const src = image && 'src' in image ? image.src : null;
  const host = image ? ('host' in image ? image.host : imageHost(image.src)) : '';
  return (
    <span
      aria-hidden
      data-testid="dapti-choice-thumb"
      className="mb-2 flex h-16 w-full items-center justify-center overflow-hidden rounded-lg bg-[repeating-conic-gradient(#d4d4d8_0_25%,#ffffff_0_50%)] bg-[length:12px_12px]"
    >
      {/* A third party's image, drawn as it is: an img, never markup and never proxied. */}
      {src && !broken ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
          className="max-h-12 max-w-[80%] object-contain"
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
        className={cn('grid gap-2', gridClass('logo', choice.options.length))}
      >
        {choice.options.map((o) => {
          const selected = chosen === o.label;
          return (
            <label
              key={o.label}
              data-testid="dapti-choice-option"
              data-selected={selected ? '' : undefined}
              className={cn(
                tileClass(selected, answered, disabled),
                'items-center text-center has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                disabled ? 'cursor-default' : 'cursor-pointer hover:border-foreground/40',
              )}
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
              <span className="flex w-full min-w-0 items-start justify-center gap-1.5">
                <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{o.label}</span>
                {o.current ? <CurrentBadge m={m} /> : null}
              </span>
              {o.hint || o.description ? (
                <span className="w-full text-xs text-muted-foreground [overflow-wrap:anywhere]">{o.hint || o.description}</span>
              ) : null}
            </label>
          );
        })}
      </div>
      {answered ? null : (
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={disabled || !picked}
            data-testid="dapti-choice-use"
            onClick={() => onSend(picked)}
            className="inline-flex h-11 items-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:bg-muted disabled:text-muted-foreground"
          >
            {m.choice.logoUse}
          </button>
          <button
            type="button"
            disabled={disabled}
            data-testid="dapti-choice-other"
            onClick={() => onSend(m.choice.logoOtherMessage)}
            className="inline-flex h-11 items-center gap-2 rounded-full border border-border px-4 text-sm font-semibold text-foreground enabled:hover:bg-accent disabled:opacity-60"
          >
            {m.choice.logoOther}
          </button>
        </div>
      )}
    </div>
  );
}
