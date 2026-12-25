'use client';

import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import type { FormConfig, FormStep } from '@quill/engine';
import {
  nameFields,
  nameFieldLabels,
  onePageRows,
  sliderBounds,
  clampSliderValue,
  resolveOptionLayout,
  resolveOptionIcon,
  resolveDesign,
  resolveFormLogos,
  resolveRevealPresentation,
  uniqueKey,
  checkboxText,
  parseInlineLinks,
} from '@quill/engine';
import { onAccent, DEFAULT_ACCENT, getMessages, resolveThemeMode } from '@quill/shared';
import { resolveFormLabels } from '@quill/shared';
import { clientLocale } from '@/lib/client-locale';
import { cn } from '@/lib/cn';
import { galleryIdForStep, iconForStep, hasOptions, newOptionLabel } from './question-types';
import { maxStepPoints } from './scoring-util';
import type { BuilderMessages } from './builder-messages';
import { tb } from './builder-messages';
import { RichDescriptionEditor } from './rich-description-editor';
import { TokenTextarea, recallTokenOptionsBefore, allTokenKeys } from './token-textarea';
import { SchedulerEmbedPreview } from './scheduler-embed-preview';

/** The reveal's play time when the card configures none (mirrors the renderer). */
const DEFAULT_REVEAL_MS = 2200;

/** A textarea that grows to fit its content (used for inline title/description). */
function AutoTextarea({
  value,
  onChange,
  placeholder,
  className,
  style,
  ariaLabel,
  autoFocus,
  rows = 1,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  className?: string;
  /** Inline overrides for values the canvas computes — the reveal's type scale. */
  style?: React.CSSProperties;
  ariaLabel: string;
  autoFocus?: boolean;
  rows?: number;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // Re-measure on the TYPE SCALE too, not just the text. The box is
  // `overflow-hidden`, so a font-size change with a stale height silently clips
  // the line — which is exactly what picking the reveal's "Large" text size did
  // to its headline.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value, style?.fontSize, style?.lineHeight]);
  useEffect(() => {
    if (autoFocus && ref.current) {
      const el = ref.current;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  }, [autoFocus]);
  return (
    <textarea
      ref={ref}
      rows={rows}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      aria-label={ariaLabel}
      style={style}
      className={cn(
        'w-full resize-none overflow-hidden bg-transparent outline-none placeholder:text-muted-foreground/50',
        className,
      )}
    />
  );
}

/**
 * The WYSIWYG canvas — the selected question rendered exactly as a respondent
 * sees it, but editable in place: the title and description are inline textareas
 * (dashed focus underline), choices are the real selectable rows with an inline
 * point chip and letter badge, and "+ Add option" is the last row. Styled with
 * the form's branding accent so the editor reflects the public surface.
 */
export function CanvasQuestion({
  config,
  step,
  index,
  position,
  total,
  device,
  onUpdate,
  onOptionLabel,
  m,
}: {
  config: FormConfig;
  step: FormStep;
  index: number;
  /**
   * Where the card sits in the respondent's progress, 0-based. Absent means
   * `index`: one question per screen. A form with screens (#200) counts them.
   */
  position?: number;
  total: number;
  device: 'desktop' | 'mobile';
  onUpdate: (patch: Partial<FormStep>) => void;
  /**
   * Write one option's label. Separate from `onUpdate` because the option's
   * VALUE may follow the label, and the value is referenced from outside this
   * step, which a step-scoped patch cannot reach. See `setOptionLabel`.
   */
  onOptionLabel: (optionIndex: number, label: string) => void;
  m: BuilderMessages;
}) {
  const chrome = canvasChrome(config, device);
  const at = position ?? index;
  const isLast = at + 1 >= total;

  // A reveal is not a question: it asks nothing, has no title, no description
  // and no Next button, and the respondent sees a spinner over the configured
  // copy. Rendering it through the question chrome below produced a card with a
  // "…" short-answer box and a Next button that never exist at runtime, so it
  // gets its own WYSIWYG card.
  if (step.type === 'reveal') {
    return (
      <RevealCanvas
        step={step}
        accent={chrome.accent}
        theme={chrome.theme}
        device={device}
        logo={resolveFormLogos(config).form}
        onUpdate={onUpdate}
        m={m}
      />
    );
  }

  return (
    <CanvasFrame chrome={chrome} tag={frameTag(step, index, m)}>
      <div data-theme={chrome.theme} className={cn(CARD, 'p-6 sm:p-8', chrome.cardRadius)}>
        <CanvasProgress chrome={chrome} index={at} total={total} />

        <QuestionEditableBody
          config={config}
          step={step}
          index={index}
          eyebrow={false}
          listCap={chrome.listCap}
          onUpdate={onUpdate}
          onOptionLabel={onOptionLabel}
          m={m}
        />

        {/* Respondent's Next button (label editable for message/content). A
            scheduler has none: booking IS the answer, so the public form
            advances itself, and showing a Submit here promised a button that
            never renders. */}
        {step.type !== 'dropdown' && step.type !== 'scheduler' ? (
          <CanvasButton chrome={chrome} label={step.buttonText || (isLast ? chrome.formLabels.submit : chrome.formLabels.next)} />
        ) : null}
      </div>
    </CanvasFrame>
  );
}

/** A card on the canvas: paper with a visible edge, never a shadow. The work
 *  surface behind it is `--panel`, so the border is what separates the two. */
const CARD = 'w-full border border-input bg-card text-foreground';

/** `01 · SHORT TEXT`: which question the frame is around, and what kind it is. */
function frameTag(step: FormStep, index: number, m: BuilderMessages): string {
  const kind = m.gallery.items[galleryIdForStep(step)]?.title ?? '';
  const n = String(index + 1).padStart(2, '0');
  return kind ? `${n} · ${kind}` : n;
}

/**
 * The selection frame: an ink outline standing a few pixels off the card, with
 * a tag naming the question. It says "this is the thing the panel on the right
 * is editing" without touching the card itself, which stays exactly what a
 * respondent sees. The frame is CHROME, so it takes the dashboard's colours;
 * the card inside pins the form's own scheme (see `chrome.theme`).
 */
function CanvasFrame({ chrome, tag, children }: { chrome: CanvasChrome; tag: string; children: ReactNode }) {
  return (
    <div className="flex justify-center pt-3">
      <div className={cn('relative w-full rounded-[26px] border-[1.5px] border-foreground p-2', chrome.frameWidth)}>
        <span
          data-testid="canvas-frame-tag"
          className="absolute -top-3 left-6 inline-flex h-6 max-w-[calc(100%-3rem)] items-center truncate rounded-full bg-foreground px-3 text-2xs font-semibold uppercase tracking-wider text-background"
        >
          {tag}
        </span>
        {children}
      </div>
    </div>
  );
}

/**
 * A SCREEN of several questions on the slides canvas (#200): the whole card as
 * a respondent sees it, every question on it editable in place, the one the
 * settings panel describes marked, ONE button at the end and the progress
 * counted in screens. The editor keys it by the screen's id, so selecting
 * another question of the same screen moves the mark rather than remounting
 * the card (and losing the caret).
 */
export function CanvasScreen({
  config,
  members,
  selected,
  position,
  total,
  device,
  onSelect,
  onUpdateStep,
  onOptionLabel,
  m,
}: {
  config: FormConfig;
  /** The screen's questions, as indexes into `config.steps`, in order. */
  members: number[];
  /** The selected question, one of `members`. */
  selected: number;
  /** The screen's 0-based place among the form's screens, and how many there are. */
  position: number;
  total: number;
  device: 'desktop' | 'mobile';
  onSelect: (index: number) => void;
  onUpdateStep: (index: number, patch: Partial<FormStep>) => void;
  /** Write one step's option label; the value may follow it. See `setOptionLabel`. */
  onOptionLabel: (stepIndex: number, optionIndex: number, label: string) => void;
  m: BuilderMessages;
}) {
  const chrome = canvasChrome(config, device);
  const blockRefs = useRef<Map<number, HTMLElement>>(new Map());
  // Selecting another question of the screen (spine, settings) brings its
  // block into view; a click inside one is already in view, so it stays put.
  useEffect(() => {
    blockRefs.current.get(selected)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [selected]);
  // The respondent's button: the last question's own text, else Next or
  // Submit, exactly as the public screen picks it.
  const last = config.steps[members[members.length - 1] as number];
  const isLast = position + 1 >= total;

  return (
    <CanvasFrame chrome={chrome} tag={tb(m.screens.chip, { n: position + 1, count: members.length })}>
      <div
        data-testid="canvas-screen"
        data-screen-size={members.length}
        data-theme={chrome.theme}
        className={cn(CARD, 'p-6 sm:p-8', chrome.cardRadius)}
      >
        <CanvasProgress chrome={chrome} index={position} total={total} />
        <div
          className={cn(
            '-mx-6 flex flex-col divide-y divide-border overflow-y-auto overscroll-contain sm:-mx-8',
            chrome.screenCap,
          )}
        >
          {members.map((i) => {
            const step = config.steps[i];
            if (!step) return null;
            return (
              <section
                key={step.key}
                ref={(el) => {
                  if (el) blockRefs.current.set(i, el);
                  else blockRefs.current.delete(i);
                }}
                data-testid={`screen-block-${i}`}
                aria-current={i === selected || undefined}
                // Focus or a click anywhere in a block selects it, so the
                // settings panel always describes the question under the caret.
                onMouseDownCapture={() => onSelect(i)}
                onFocusCapture={() => onSelect(i)}
                className={cn(
                  'scroll-my-16 px-6 py-6 transition-colors first:pt-2 sm:px-8',
                  // The same mark the one-page canvas uses for its selection.
                  i === selected ? 'bg-primary/5 shadow-[inset_0_0_0_1px_var(--primary-edge)]' : 'hover:bg-muted/40',
                )}
              >
                <QuestionEditableBody
                  config={config}
                  step={step}
                  index={i}
                  onUpdate={(patch) => onUpdateStep(i, patch)}
                  onOptionLabel={(optionIndex, label) => onOptionLabel(i, optionIndex, label)}
                  m={m}
                />
              </section>
            );
          })}
        </div>
        <CanvasButton chrome={chrome} label={last?.buttonText || (isLast ? chrome.formLabels.submit : chrome.formLabels.next)} />
      </div>
    </CanvasFrame>
  );
}

/** The design axes the slides canvas honours, shared by the question card and the screen card. */
type CanvasChrome = ReturnType<typeof canvasChrome>;

function canvasChrome(config: FormConfig, device: 'desktop' | 'mobile') {
  // The author's exact color, matching the renderer and the live preview. This
  // used to call `clampAccent` with no ground, so it corrected against the dark
  // canvas — which meant the canvas, the preview and the published page could
  // each show a different accent. Nothing corrects a chosen color any more.
  const accent = config.branding?.primaryColor?.trim() || DEFAULT_ACCENT;
  const accentText = onAccent(accent);

  // The canvas honours the design axes that change SHAPE — corner radius,
  // measure, alignment, and how the primary action and progress are drawn — so
  // the builder never contradicts the form about its structure.
  //
  // It deliberately does NOT take the palette or the typeface. This is an
  // EDITING surface: the title and description are inline textareas, options are
  // dragged and renamed, and there are point chips and delete controls layered
  // on top. A brand background, a decorative image or a display serif make that
  // work harder to do, and the editing affordances need admin contrast rather
  // than the author's. The real appearance lives in the preview beside it and in
  // the Preview modal, both of which render the form exactly as published.
  const design = resolveDesign(config.branding);
  // Mirrors `public-form.css`'s `data-pf-radius` block EXACTLY — card is
  // `--pf-radius`, button is `--pf-radius-btn`. Written as arbitrary values on
  // purpose: the admin's `rounded-*` ladder is the CHROME's scale and retuning it
  // must not silently move what the canvas claims a published form looks like.
  // These drifted (card soft showed 20px against the renderer's 16, button soft
  // 16px against 8) — a preview that rounds differently than the page is the one
  // thing this component exists to prevent.
  //
  // The same holds for this file's `text-[Npx]` values, and for the same reason:
  // 15px body, 28px headline, 26px reveal title and the 23px emoji are the
  // RENDERER's sizes (grep `font-size` in `public-form.css` — 15px appears nine
  // times), not the admin's. A sweep that pulls them onto the chrome's pinned
  // ladder makes the canvas lie about the published page. They are deliberately
  // off-ladder; leave them there.
  const cardRadius =
    design.radius === 'sharp' ? 'rounded-[2px]' : design.radius === 'round' ? 'rounded-[24px]' : 'rounded-[16px]';
  const btnRadius =
    design.radius === 'sharp' ? 'rounded-[2px]' : design.radius === 'round' ? 'rounded-full' : 'rounded-[8px]';
  const canvasWidth =
    device === 'mobile' ? 'max-w-[380px]' : design.contentWidth === 'wide' ? 'max-w-[760px]' : 'max-w-[640px]';
  // The selection frame stands 8px + 1.5px off the card on each side, so it is
  // the card's measure plus that, and the card inside keeps the width it claims.
  const frameWidth =
    device === 'mobile' ? 'max-w-[399px]' : design.contentWidth === 'wide' ? 'max-w-[779px]' : 'max-w-[659px]';
  // The scheme the CARD wears: the form's own when the author fixed a background,
  // else the product default (light). Not the dashboard's: an unbranded form is on
  // paper for every respondent, so its card stays on paper while the author works
  // in dark. Same rule `formDesignProps` applies to the public page.
  const theme = resolveThemeMode(config.branding?.background) ?? 'light';
  const centred = design.contentAlign === 'center';
  const btnStyle =
    design.buttonStyle === 'outline'
      ? { background: 'transparent', color: 'var(--foreground)', border: `1.5px solid ${accent}` }
      : design.buttonStyle === 'soft'
        ? {
            background: `color-mix(in srgb, ${accent} 18%, var(--card))`,
            color: 'var(--foreground)',
            border: `1px solid color-mix(in srgb, ${accent} 32%, transparent)`,
          }
        : { background: accent, color: config.branding?.buttonTextColor?.trim() || accentText };
  // The same resolver the public form and the preview use: the author's
  // overrides, else the stock copy of the FORM's language (not the editor's).
  const formLabels = resolveFormLabels(config, config.language ?? (clientLocale() === 'es' ? 'es' : 'en'));
  // The public slides card holds itself to the viewport and scrolls its option
  // list (or a screen's questions) so the button never drops below the fold
  // (`.pf--fit` in public-form.css). The canvas has no viewport to fit, so it
  // caps the same regions at what a common laptop (900px) or phone (667px)
  // leaves them, and the author sees the list scroll where the respondent will.
  const listCap = device === 'mobile' ? 'max-h-[344px]' : 'max-h-[434px]';
  const screenCap = device === 'mobile' ? 'max-h-[400px]' : 'max-h-[520px]';
  return {
    accent,
    design,
    cardRadius,
    btnRadius,
    canvasWidth,
    frameWidth,
    theme,
    centred,
    btnStyle,
    formLabels,
    listCap,
    screenCap,
  };
}

/**
 * Respondent progress, drawn the way the form draws it, so choosing dots or
 * hiding it entirely is visible while building.
 */
function CanvasProgress({ chrome, index, total }: { chrome: CanvasChrome; index: number; total: number }) {
  const { design, accent } = chrome;
  const progress = total > 0 ? Math.round(((index + 1) / total) * 100) : 0;
  return design.progressStyle === 'bar' ? (
    <div className="mb-6 h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <div className="h-full rounded-full transition-all" style={{ width: `${progress}%`, background: accent }} />
    </div>
  ) : design.progressStyle === 'dots' ? (
    <div className="mb-6 flex items-center justify-center gap-1.5">
      {Array.from({ length: Math.max(total, 1) }).map((_, i) => (
        <span
          key={i}
          className={cn('h-1.5 w-1.5 rounded-full transition-transform', i === index && 'scale-150')}
          style={{ background: i <= index ? accent : 'var(--muted)' }}
        />
      ))}
    </div>
  ) : design.progressStyle === 'steps' ? (
    <p className="mb-6 text-center text-[11px] font-semibold tabular-nums text-muted-foreground">
      {index + 1} / {total}
    </p>
  ) : null;
}

/** The respondent's primary button, static chrome in the author's button style. */
function CanvasButton({ chrome, label }: { chrome: CanvasChrome; label: string }) {
  const { design, centred, btnRadius, btnStyle } = chrome;
  return (
    <div className={cn('mt-7', centred && !design.buttonFullWidth && 'text-center')}>
      <button
        type="button"
        className={cn(
          'items-center justify-center gap-2 px-6 py-3 text-sm font-semibold',
          btnRadius,
          design.buttonFullWidth ? 'flex w-full' : 'inline-flex',
        )}
        style={btnStyle}
      >
        {label}
        <i aria-hidden className="pi pi-arrow-right" style={{ fontSize: 12 }} />
      </button>
    </div>
  );
}

/**
 * The editable heart of a question — eyebrow, inline title/description with the
 * @ token picker, and the type-specific body (options, slider, name fields…).
 * Shared verbatim by the slides card (`CanvasQuestion`) and the one-page canvas
 * (`CanvasPage`), so the two layouts can never drift on how editing works.
 */
function QuestionEditableBody({
  config,
  step,
  index,
  eyebrow = true,
  listCap,
  onePage = false,
  onUpdate,
  onOptionLabel,
  m,
}: {
  config: FormConfig;
  step: FormStep;
  index: number;
  /**
   * The one-page canvas: a `name` step's `fieldLabels` show above its inputs,
   * as the public one-page form shows them. Slides never passes it.
   */
  onePage?: boolean;
  /** "Question N" above the title. Off where a frame tag already says it. */
  eyebrow?: boolean;
  /**
   * Max-height class for the option list on a slides card, which scrolls past
   * it as the public card does. Absent (one-page canvas, a screen's members)
   * the list grows with its options.
   */
  listCap?: string;
  onUpdate: (patch: Partial<FormStep>) => void;
  onOptionLabel: (optionIndex: number, label: string) => void;
  m: BuilderMessages;
}) {
  const showsPoints =
    (config.scoring?.enabled ?? false) !== false && step.flowGroup !== 'lead_capture' && maxStepPoints(step) >= 0;
  const cardLayout = step.type === 'multiple_choice' && resolveOptionLayout(step) === 'cards';
  // Derived here rather than passed in, so the per-step card and the vertical
  // page canvas both pick up the shape axes from the one place that renders a
  // question. Colour and typeface are deliberately NOT taken — see CanvasQuestion.
  const design = resolveDesign(config.branding);
  // `.pf-choice-list` (the option row) reads `--pf-radius-sm`: 2 / 8 / 14px.
  const optionRadius =
    design.radius === 'sharp' ? 'rounded-[2px]' : design.radius === 'round' ? 'rounded-[14px]' : 'rounded-[8px]';
  const centred = design.contentAlign === 'center';
  // A name step with its own field labels hides its title on the one-page form.
  const nameLabels = onePage ? nameFieldLabels(step) : null;

  function addOption() {
    const n = (step.options ?? []).length + 1;
    // Deduped for the same reason as the settings panel's Add: `n` counts the
    // current options, so a delete-then-add mints a value a sibling still holds.
    const value = uniqueKey(`option_${n}`, new Set((step.options ?? []).map((o) => o.value)));
    onUpdate({ options: [...(step.options ?? []), { label: newOptionLabel(n, config.language), value, points: 0 }] });
  }
  function removeOption(i: number) {
    onUpdate({ options: (step.options ?? []).filter((_, oi) => oi !== i) });
  }

  return (
    <>
      {eyebrow ? (
        <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <i aria-hidden className={`pi ${iconForStep(step)}`} style={{ fontSize: 12 }} />
          {tb(m.canvas.questionN, { n: index + 1 })}
        </p>
      ) : null}

      {/* Inline editable title — with the @ recall-information picker. The
          engine interpolates `[key]` tokens in BOTH `question` and the
          description/`helper` from EARLIER answers (resolveStepDisplay), so
          both fields get the picker. */}
      {/* A checkbox's text is shown as written (no `[key]` tokens, so an
          inline `[text](https://...)` link is never read as one): a plain
          textarea at the size the box's text has on the form. */}
      {step.type === 'checkbox' ? (
        <>
          <AutoTextarea
            value={step.question ?? ''}
            onChange={(v) => onUpdate({ question: v })}
            placeholder={m.canvas.checkboxPlaceholder}
            ariaLabel={m.canvas.checkboxPlaceholder}
            className={cn('canvas-title text-[15px] leading-relaxed text-foreground', centred && 'text-center')}
          />
          {/* The example text reads like real text, so an empty field is easy to
              miss: say so, and what the form does meanwhile. */}
          {(step.question ?? '').trim() ? null : (
            <p
              data-testid="canvas-checkbox-text-empty"
              className={cn('mt-1 text-xs text-amber-700 dark:text-amber-400', centred && 'text-center')}
            >
              {m.canvas.checkboxTextEmpty}
            </p>
          )}
        </>
      ) : (
        <TokenTextarea
          value={step.question ?? ''}
          onChange={(v) => onUpdate({ question: v })}
          placeholder={m.canvas.titlePlaceholder}
          ariaLabel={m.canvas.titlePlaceholder}
          autoGrow
          tokens={recallTokenOptionsBefore(config.steps, index)}
          allKeys={allTokenKeys(config.steps)}
          m={m.tokens}
          hint={m.tokens.hint}
          testId="canvas-title-input"
          className={cn(
            'canvas-title text-2xl font-semibold tracking-tight text-foreground sm:text-[28px]',
            centred && 'text-center',
          )}
        />
      )}
      {/* Still editable: it names the response column and the field group for
          screen readers, even though the form shows the labels instead. */}
      {nameLabels ? (
        <p data-testid="canvas-name-labels-note" className={cn('mt-1 text-xs text-muted-foreground', centred && 'text-center')}>
          {m.canvas.nameLabelsTitleHidden}
        </p>
      ) : null}

      {/* Inline editable description — same @ picker as the title (tokens =
          fields captured before this step). Rich text (lists, links,
          screenshots) on every step but a checkbox, whose description stays
          plain like the box's own text. A message step's body is its
          description, edited below, so it gets no second field here. */}
      {step.type === 'message' ? null : step.type === 'checkbox' ? (
        <div className="mt-1.5">
          <TokenTextarea
            value={step.helper ?? ''}
            onChange={(v) => onUpdate({ helper: v || null })}
            placeholder={m.canvas.descriptionPlaceholder}
            ariaLabel={m.canvas.descriptionPlaceholder}
            autoGrow
            tokens={recallTokenOptionsBefore(config.steps, index)}
            allKeys={allTokenKeys(config.steps)}
            m={m.tokens}
            testId="canvas-description-input"
            className={cn('text-[15px] leading-relaxed text-muted-foreground', centred && 'text-center')}
          />
        </div>
      ) : (
        <div className="mt-1.5">
          <RichDescriptionEditor
            value={step.helper ?? ''}
            format={step.helperFormat}
            onChange={(md) => onUpdate({ helper: md, helperFormat: 'markdown' })}
            placeholder={m.canvas.descriptionPlaceholder}
            ariaLabel={m.canvas.descriptionPlaceholder}
            tokens={recallTokenOptionsBefore(config.steps, index)}
            allKeys={allTokenKeys(config.steps)}
            m={{ ...m.richText, tokens: m.tokens }}
            testId="canvas-description-input"
            className={cn('text-[15px] leading-relaxed text-muted-foreground', centred && 'text-center')}
          />
        </div>
      )}

      {/* Body: the real rendered input */}
      <div className="mt-6">
        {hasOptions(step.type) ? (
          // The canvas mirrors the CHOSEN layout — picking Cards and still
          // seeing a radio list here is the builder contradicting the form.
          // Both branches keep the label editable inline; only the shell and
          // the icon treatment differ, exactly as the public renderer does.
          <div
            className={cn(
              cardLayout ? 'flex flex-wrap justify-center gap-2.5' : 'flex flex-col gap-2.5',
              // Inset by 4px so a focused row's ring is not shaved by the scroll box.
              listCap && ['-m-1 overflow-y-auto overscroll-contain p-1', listCap],
            )}
          >
            {(step.options ?? []).map((opt, i) => {
              const icon = resolveOptionIcon(opt, cardLayout ? 'cards' : 'list');
              return cardLayout ? (
                <div
                  key={i}
                  data-testid="canvas-option-card"
                  data-text-only={icon.kind === 'none' ? 'true' : undefined}
                  className={cn(
                    'group relative flex min-h-[104px] w-[calc((100%-1.25rem)/3)] min-w-[132px] max-w-[220px] flex-col items-center gap-2 border border-input bg-background px-2 py-4 transition-colors focus-within:border-primary-edge/60 hover:border-muted-foreground/60',
                    // No icon: the text alone, centred, as the public card does.
                    icon.kind === 'none' && 'min-h-[108px] justify-center px-3',
                    optionRadius,
                  )}
                >
                  {icon.kind === 'none' ? null : icon.kind === 'image' ? (
                    // No plate behind a logo — it carries its own shape. The
                    // band is only reserved so cards keep one baseline.
                    <span className="flex h-[46px] w-full max-w-[96px] items-center justify-center overflow-hidden">
                      <img src={icon.src} alt="" className="max-h-full max-w-full object-contain" />
                    </span>
                  ) : (
                    <span className="flex h-[46px] w-[46px] items-center justify-center rounded-full bg-muted text-[23px] leading-none">
                      {icon.text}
                    </span>
                  )}
                  <input
                    value={opt.label}
                    onChange={(e) => onOptionLabel(i, e.target.value)}
                    placeholder={`${m.canvas.optionPlaceholder} ${i + 1}`}
                    aria-label={`${m.canvas.optionPlaceholder} ${i + 1}`}
                    className="w-full min-w-0 bg-transparent text-center text-sm font-medium text-foreground outline-none placeholder:text-muted-foreground/50"
                  />
                  {showsPoints ? (
                    <span className="rounded-full bg-score/15 px-2 py-0.5 text-[11px] font-semibold text-score-ink">
                      {tb(m.canvas.pts, { n: opt.points ?? 0 })}
                    </span>
                  ) : null}
                  <button
                    type="button"
                    aria-label={m.settings.delete}
                    onClick={() => removeOption(i)}
                    className="absolute right-1.5 top-1.5 text-muted-foreground/0 transition-colors group-hover:text-muted-foreground hover:!text-destructive focus-visible:!text-muted-foreground focus-visible:outline-none"
                  >
                    <i aria-hidden className="pi pi-times" style={{ fontSize: 12 }} />
                  </button>
                </div>
              ) : (
                <div
                  key={i}
                  className={cn(
                    'group flex items-center gap-3 border border-input bg-background px-4 py-3.5 transition-colors focus-within:border-primary-edge/60 hover:border-muted-foreground/60',
                    optionRadius,
                  )}
                >
                  <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border text-[11px] font-semibold text-muted-foreground">
                    {opt.icon && icon.kind === 'glyph' ? (
                      <span className="text-[13px] leading-none">{icon.text}</span>
                    ) : (
                      String.fromCharCode(65 + i)
                    )}
                  </span>
                  <input
                    value={opt.label}
                    onChange={(e) => onOptionLabel(i, e.target.value)}
                    placeholder={`${m.canvas.optionPlaceholder} ${i + 1}`}
                    aria-label={`${m.canvas.optionPlaceholder} ${i + 1}`}
                    className="min-w-0 flex-1 bg-transparent text-[15px] font-medium text-foreground outline-none placeholder:text-muted-foreground/50"
                  />
                  {showsPoints ? (
                    <span className="shrink-0 rounded-full bg-score/15 px-2.5 py-1 text-xs font-semibold text-score-ink">
                      {tb(m.canvas.pts, { n: opt.points ?? 0 })}
                    </span>
                  ) : null}
                  <button
                    type="button"
                    aria-label={m.settings.delete}
                    onClick={() => removeOption(i)}
                    className="shrink-0 text-muted-foreground/0 transition-colors group-hover:text-muted-foreground hover:!text-destructive focus-visible:!text-muted-foreground focus-visible:outline-none"
                  >
                    <i aria-hidden className="pi pi-times" style={{ fontSize: 12 }} />
                  </button>
                </div>
              );
            })}
            <button
              type="button"
              onClick={addOption}
              className={
                cardLayout
                  ? 'flex min-h-[104px] w-[calc((100%-1.25rem)/3)] min-w-[132px] max-w-[220px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border px-2 py-4 text-sm text-muted-foreground transition-colors hover:border-primary-edge/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
                  : 'flex items-center gap-3 rounded-xl border border-dashed border-border px-4 py-3.5 text-left text-[15px] text-muted-foreground transition-colors hover:border-primary-edge/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
              }
            >
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-dashed border-border">
                <i aria-hidden className="pi pi-plus" style={{ fontSize: 11 }} />
              </span>
              {m.canvas.addOption}
            </button>
          </div>
        ) : step.type === 'slider' ? (
          <SliderPreview step={step} prompt={getMessages(config.language ?? clientLocale()).renderer.sliderPrompt} />
        ) : step.type === 'message' ? (
          <RichDescriptionEditor
            value={step.helper ?? ''}
            format={step.helperFormat}
            onChange={(md) => onUpdate({ helper: md, helperFormat: 'markdown' })}
            placeholder={m.canvas.messagePlaceholder}
            ariaLabel={m.canvas.messagePlaceholder}
            tokens={recallTokenOptionsBefore(config.steps, index)}
            allKeys={allTokenKeys(config.steps)}
            m={{ ...m.richText, tokens: m.tokens }}
            testId="canvas-message-input"
            className="text-[15px] leading-relaxed text-foreground"
          />
        ) : step.type === 'textarea' ? (
          <div className="rounded-xl border border-input bg-background px-4 py-3 text-[15px] text-muted-foreground/60">
            {step.placeholder || m.canvas.messagePlaceholder}
          </div>
        ) : step.type === 'name' ? (
          <NamePreview step={step} labels={nameLabels} m={m} />
        ) : step.type === 'scheduler' ? (
          <SchedulerEmbedPreview step={step} m={m} />
        ) : step.type === 'file' ? (
          <FileDropPreview step={step} m={m} />
        ) : step.type === 'checkbox' ? (
          // One page reads every question from the left (public-form.css), so
          // the row is only centred on a slide.
          <CheckboxPreview step={step} centred={centred && !onePage} fallback={m.canvas.checkboxDefault} />
        ) : (
          <div className="rounded-xl border border-input bg-background px-4 py-3 text-[15px] text-muted-foreground/60">
            {step.placeholder ||
              (step.type === 'email'
                ? 'you@company.com'
                : step.type === 'phone'
                  ? '+1 555 000 0000'
                  : step.type === 'url'
                    ? 'https://example.com'
                    : '…')}
          </div>
        )}
      </div>
    </>
  );
}

/**
 * A checkbox step's row as the form draws it: an 18px box and its text, links
 * underlined but not followed (this is the editor), `*` when required.
 */
function CheckboxPreview({ step, centred, fallback }: { step: FormStep; centred: boolean; fallback: string }) {
  // Same rule as the form: an empty text takes the description, never the key.
  const segments = parseInlineLinks(checkboxText(step).text ?? '');
  return (
    <div
      data-testid="canvas-checkbox"
      className={cn('flex items-start gap-2.5 text-[15px] leading-[1.45] text-foreground', centred && 'justify-center')}
    >
      <span aria-hidden className="mt-0.5 h-[18px] w-[18px] shrink-0 rounded-[4px] border border-input bg-background" />
      <span className="text-left">
        {segments.length === 0
          ? fallback
          : segments.map((seg, i) =>
              seg.kind === 'link' ? (
                <span key={i} className="underline underline-offset-2">
                  {seg.text}
                </span>
              ) : (
                <span key={i}>{seg.text}</span>
              ),
            )}
        {step.required ? (
          <span aria-hidden className="ml-0.5 text-muted-foreground">
            *
          </span>
        ) : null}
      </span>
    </div>
  );
}

/**
 * The one-page WYSIWYG canvas (`layout = 'vertical'`): the WHOLE form as the
 * respondent sees it — every question stacked on one page, each editable in
 * place, one Submit at the end. No per-question card, progress bar or Next
 * button, because the published page has none. Selecting a question (spine,
 * mobile strip, or clicking a block) highlights it and scrolls it into view,
 * so switching questions FEELS like moving down one page — which is exactly
 * what it is.
 */
export function CanvasPage({
  config,
  selected,
  device,
  focusSignal = 0,
  onSelect,
  onUpdateStep,
  onOptionLabel,
  m,
}: {
  config: FormConfig;
  selected: number;
  device: 'desktop' | 'mobile';
  /** Increments when a question was just added — focus its title. */
  focusSignal?: number;
  onSelect: (index: number) => void;
  onUpdateStep: (index: number, patch: Partial<FormStep>) => void;
  /** Write one step's option label; the value may follow it. See `setOptionLabel`. */
  onOptionLabel: (stepIndex: number, optionIndex: number, label: string) => void;
  m: BuilderMessages;
}) {
  // The author's exact color, like every other surface — nothing corrects a
  // chosen color any more.
  const accent = config.branding?.primaryColor?.trim() || DEFAULT_ACCENT;
  const accentText = onAccent(accent);
  const blockRefs = useRef<Map<string, HTMLElement>>(new Map());

  // Selection navigates the page: scroll the picked block into view. Skipped
  // for plain in-page clicks (the block is already on screen — jumping would
  // yank the page under the author's cursor); a click's own scroll is a no-op
  // because the browser only scrolls to something out of view.
  const selectedKey = config.steps[selected]?.key;
  useEffect(() => {
    if (!selectedKey) return;
    blockRefs.current.get(selectedKey)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [selectedKey]);

  // A just-added question lands selected at the end — put the caret in its title.
  useEffect(() => {
    if (!focusSignal || !selectedKey) return;
    const el = blockRefs.current.get(selectedKey)?.querySelector('textarea');
    (el as HTMLTextAreaElement | null)?.focus();
  }, [focusSignal]);

  // Compact density drops the lines between questions and tightens each block,
  // as the public one-page form does.
  const pageDesign = resolveDesign(config.branding);
  const compact = pageDesign.density === 'compact';
  // The Submit stays a solid accent fill here whatever the style; only a solid
  // button takes the author's own label colour, as on the public form.
  const submitText =
    (pageDesign.buttonStyle === 'solid' && config.branding?.buttonTextColor?.trim()) || accentText;
  const renderBlock = (i: number) => {
    const step = config.steps[i]!;
    return (
      <section
        key={step.key}
        ref={(el) => {
          if (el) blockRefs.current.set(step.key, el);
          else blockRefs.current.delete(step.key);
        }}
        data-testid={`page-block-${i}`}
        aria-current={i === selected || undefined}
        // Focus/click anywhere in a block selects it, so the settings
        // panel always describes the question under the caret.
        onMouseDownCapture={() => onSelect(i)}
        onFocusCapture={() => onSelect(i)}
        className={cn(
          'relative isolate scroll-my-16 px-6 sm:px-8',
          compact ? 'py-3' : 'py-6',
          // The selection frame is a pseudo-element INSET from the block's
          // edges, with its own rounded corners. Drawn on the block itself it
          // was a square line inside the page's rounded corners: at the top
          // corners the line was cut against the curve, and down the sides it
          // sat on the page's own border, so the selected question read as a
          // dark seam along the edge. Inset, it never touches the page border
          // or the dividers between questions. Behind the content (`-z-10`
          // inside the block's own stacking context), so it never covers an
          // input.
          'before:pointer-events-none before:absolute before:inset-1.5 before:-z-10 before:rounded-[12px] before:transition-colors',
          // The accent EDGE at full alpha, not `ring-primary/40`: this is the
          // canvas's ONLY answer to "which question is the settings panel
          // describing", and the raw accent at 40% alpha flattened to well
          // under 3:1 over paper — the block you were editing looked exactly
          // like the ones you weren't. Full alpha on the edge token so the
          // mark clears 1.4.11 in both themes; the `bg-primary/5` wash keeps
          // the soft fill it always had.
          i === selected
            ? 'before:bg-primary/5 before:shadow-[inset_0_0_0_1px_var(--primary-edge)]'
            : 'hover:before:bg-muted/40',
        )}
      >
        {step.type === 'reveal' ? (
          <RevealPageBlock step={step} onUpdate={(patch) => onUpdateStep(i, patch)} m={m} />
        ) : (
          <QuestionEditableBody
            config={config}
            step={step}
            index={i}
            onUpdate={(patch) => onUpdateStep(i, patch)}
            onePage
            onOptionLabel={(optionIndex, label) => onOptionLabel(i, optionIndex, label)}
            m={m}
          />
        )}
      </section>
    );
  };

  return (
    <div className="flex justify-center">
      <div
        data-testid="canvas-page"
        data-theme={resolveThemeMode(config.branding?.background) ?? 'light'}
        className={cn(
          'w-full overflow-hidden rounded-2xl border border-input bg-card text-foreground',
          device === 'mobile' ? 'max-w-[400px]' : 'max-w-[720px]',
        )}
      >
        <div className={cn('flex flex-col', !compact && 'divide-y divide-border')}>
          {/* Rows over the AUTHORED steps, in order: the canvas shows hidden and
              conditional questions too, so a hidden step breaks a pair here.
              The public form pairs over its live walk (after logic) instead, so
              the two can differ while logic hides a question. Accepted. */}
          {onePageRows(config.steps).map((row) =>
            row.length === 1 ? (
              renderBlock(row[0]!)
            ) : (
              <div
                key={`row:${config.steps[row[0]!]!.key}`}
                data-testid={`page-row-${row[0]}`}
                className={cn('grid gap-x-4', device === 'mobile' ? 'grid-cols-1' : 'grid-cols-2')}
              >
                {row.map(renderBlock)}
              </div>
            ),
          )}

          {/* The page's ONE Submit — static chrome, exactly like the real form. */}
          <div className="px-6 py-6 sm:px-8">
            <button
              type="button"
              className="w-full rounded-xl px-6 py-3.5 text-sm font-semibold"
              style={{ background: accent, color: submitText }}
            >
              {m.canvas.submit}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * The end reveal as a block ON the page canvas: compact, editable in place,
 * clearly not a question. It sits last (the layout anchors it there) and the
 * note says when it actually plays — after Submit, before the result.
 */
function RevealPageBlock({
  step,
  onUpdate,
  m,
}: {
  step: FormStep;
  onUpdate: (patch: Partial<FormStep>) => void;
  m: BuilderMessages;
}) {
  return (
    <div data-testid="page-reveal-block">
      <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <i aria-hidden className="pi pi-sparkles" style={{ fontSize: 12 }} />
        {m.gallery.items.reveal.title}
      </p>
      <AutoTextarea
        value={step.reveal?.headline ?? ''}
        onChange={(v) => onUpdate({ reveal: { ...step.reveal, headline: v || null } })}
        placeholder={m.canvas.revealHeadlinePlaceholder}
        ariaLabel={m.canvas.revealHeadlinePlaceholder}
        className="canvas-title text-xl font-bold tracking-tight text-foreground"
      />
      <div className="mt-1">
        <AutoTextarea
          value={step.reveal?.subtitle ?? ''}
          onChange={(v) => onUpdate({ reveal: { ...step.reveal, subtitle: v || null } })}
          placeholder={m.canvas.revealSubtitlePlaceholder}
          ariaLabel={m.canvas.revealSubtitlePlaceholder}
          rows={1}
          className="text-sm leading-relaxed text-muted-foreground"
        />
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        <i aria-hidden className="pi pi-info-circle" style={{ fontSize: 11 }} /> {m.canvas.revealVerticalNote}
      </p>
    </div>
  );
}

/**
 * The canvas mirror of the public `--pf-reveal-*` scales.
 *
 * Those are `clamp()` ranges keyed off the VIEWPORT, which is the one thing the
 * canvas cannot reuse: this card is ~640px wide inside a much wider admin
 * window, so a `vw` unit here would resolve against the browser rather than the
 * form. Each step is therefore stored as its two ends, and the preview picks the
 * one matching the device toggle — the desktop ceiling, or the phone floor.
 */
const REVEAL_MARK_PX = {
  sm: { desktop: 40, mobile: 34 },
  // Flat in the stylesheet — the pinned historical default — so both ends match.
  md: { desktop: 52, mobile: 52 },
  lg: { desktop: 104, mobile: 64 },
  xl: { desktop: 168, mobile: 84 },
} as const;
const REVEAL_TEXT_PX = {
  sm: { desktop: { headline: 22, subtitle: 14 }, mobile: { headline: 18, subtitle: 14 } },
  md: { desktop: { headline: 28, subtitle: 15 }, mobile: { headline: 22, subtitle: 15 } },
  lg: { desktop: { headline: 40, subtitle: 18 }, mobile: { headline: 28, subtitle: 18 } },
  xl: { desktop: { headline: 54, subtitle: 20 }, mobile: { headline: 34, subtitle: 20 } },
} as const;

/**
 * The reveal card, rendered as the respondent will see it: the configured
 * loader, the headline and subtitle at their configured scale, and the progress
 * bar filling over the configured duration — looping, so the author can feel how
 * long `durationMs` actually is.
 *
 * The copy is edited IN PLACE (same inline-textarea idiom as a question title),
 * which is why this mirrors the public `.pf-reveal__*` markup by hand instead of
 * mounting `<RevealScreen>`: that component owns its own timer and renders the
 * copy as static text, so it could preview the screen or let you edit it, not
 * both. The cost of that choice is this file having to track the public scales —
 * hence the two tables above, which mirror `public-form.css` value for value.
 * Duration and pre-warm stay in the settings panel.
 */
function RevealCanvas({
  step,
  accent,
  theme,
  device,
  logo,
  onUpdate,
  m,
}: {
  step: FormStep;
  accent: string;
  /** The scheme the card wears: the form's, not the dashboard's. */
  theme: 'light' | 'dark';
  device: 'desktop' | 'mobile';
  /** The form's logo, mirrored from the published screen. Absent renders nothing. */
  logo?: string | null;
  onUpdate: (patch: Partial<FormStep>) => void;
  m: BuilderMessages;
}) {
  const durationMs = step.reveal?.durationMs ?? DEFAULT_REVEAL_MS;
  const { loader, loaderSize, textSize, accentBackground } = resolveRevealPresentation(step.reveal);
  // The RESPONDENT's fallbacks, not the editor's field labels. The canvas is a
  // preview of the published screen, so an unnamed side has to read the way it
  // will publish ("You"), never the way the input beside it is captioned
  // ("Your side's label") — that is the preview lying about the page.
  const r = getMessages(clientLocale()).renderer;
  // Same precedence as `resolveRevealCopy`: only an ABSENT value falls back, so
  // clearing the field previews the line actually disappearing.
  const versusStatus =
    step.reveal?.versusStatusLabel == null ? r.revealVersusStatus : step.reveal.versusStatusLabel;
  const mark = REVEAL_MARK_PX[loaderSize][device];
  // Clamped exactly as the stylesheet clamps it, so the biggest marks do not
  // preview with a halo the published page will not draw.
  const ring = Math.min(4, Math.max(1.5, mark * 0.025));
  const text = REVEAL_TEXT_PX[textSize][device];
  // `.pf-reveal__pct` is `calc(headline * 0.72)`; hardcoding it drifted from the
  // headline the moment the type scale gained a step.
  const pctPx = Math.round(text.headline * 0.72);
  // The accent flood makes the card its own surface, so the copy has to flip
  // with it — the same pairing the public stylesheet makes with
  // `--pf-primary-contrast`.
  const onAccentColor = onAccent(accent);
  const bar = accentBackground ? onAccentColor : accent;
  const bodyColor = accentBackground ? onAccentColor : undefined;
  return (
    <div className="flex justify-center">
      <div
        data-testid="canvas-reveal-preview"
        data-theme={theme}
        className={cn(
          'flex w-full flex-col items-center rounded-2xl border border-input px-6 py-14 text-foreground sm:px-8',
          accentBackground ? '' : 'bg-card',
          device === 'mobile' ? 'max-w-[380px]' : 'max-w-[640px]',
        )}
        style={accentBackground ? { background: accent, color: onAccentColor } : undefined}
      >
        {/* Above the mark, as the published screen draws it. Plain `img` and not
            `FormLogo`: the canvas mirrors the public markup by hand (see the note
            on this component), and a broken URL should just leave a gap here
            rather than print the form's internal name to its author. */}
        {logo ? (
          <img
            src={logo}
            alt=""
            data-testid="canvas-reveal-logo"
            className="mb-7 block h-[30px] w-auto max-w-[160px] object-contain"
          />
        ) : null}
        {loader === 'spinner' ? (
          <div
            aria-hidden
            data-testid="canvas-reveal-spinner"
            className="qb-reveal__spinner mb-7 rounded-full border-4 border-muted"
            style={{ width: mark, height: mark, borderTopColor: bar }}
          />
        ) : null}
        <AutoTextarea
          value={step.reveal?.headline ?? ''}
          onChange={(v) => onUpdate({ reveal: { ...step.reveal, headline: v || null } })}
          placeholder={m.canvas.revealHeadlinePlaceholder}
          ariaLabel={m.canvas.revealHeadlinePlaceholder}
          className="canvas-title max-w-[420px] text-center font-extrabold leading-tight tracking-tight text-foreground"
          style={{ fontSize: text.headline, color: bodyColor }}
        />
        <div className="mt-2 w-full max-w-[420px]">
          <AutoTextarea
            value={step.reveal?.subtitle ?? ''}
            onChange={(v) => onUpdate({ reveal: { ...step.reveal, subtitle: v || null } })}
            placeholder={m.canvas.revealSubtitlePlaceholder}
            ariaLabel={m.canvas.revealSubtitlePlaceholder}
            rows={2}
            className="text-center leading-relaxed text-muted-foreground"
            style={{ fontSize: text.subtitle, color: bodyColor }}
          />
        </div>
        {loader === 'spinner' || loader === 'bar' ? (
          <div className="mt-6 h-2 w-[260px] max-w-full overflow-hidden rounded-full bg-muted">
            <div
              className="qb-reveal__fill h-full rounded-full"
              style={{ background: bar, animationDuration: `${durationMs}ms` }}
            />
          </div>
        ) : null}
        {loader === 'versus' ? (
          <div
            aria-hidden
            data-testid="canvas-reveal-versus"
            className="mt-6 flex w-full items-start justify-center gap-5"
            // The same ink/paper poles the public stylesheet derives, so the
            // card previews the pairing that will publish rather than a
            // grey-on-grey approximation of it.
            style={
              {
                '--pf-mark-ink': `color-mix(in srgb, ${accent} 12%, #05070a)`,
                '--pf-mark-paper': `color-mix(in srgb, ${accent} 8%, #ffffff)`,
              } as React.CSSProperties
            }
          >
            <div className="flex flex-col items-center gap-3">
              <div
                className="flex items-center justify-center rounded-full"
                style={{
                  width: mark,
                  height: mark,
                  background: 'var(--pf-mark-ink)',
                  color: 'var(--pf-mark-paper)',
                  boxShadow: `0 0 0 ${ring}px color-mix(in srgb, var(--pf-mark-paper) 55%, transparent)`,
                }}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  style={{ width: '62%', height: '62%' }}
                  aria-hidden
                >
                  <circle cx="12" cy="8" r="3.6" />
                  <path d="M12 13.2c-3.6 0-6.4 2.1-6.4 4.7v1.3h12.8v-1.3c0-2.6-2.8-4.7-6.4-4.7Z" />
                </svg>
              </div>
              <span className="max-w-[12ch] text-center text-[14px] font-bold">
                {step.reveal?.versusYouLabel || r.revealVersusYou}
              </span>
            </div>
            <div
              className="flex max-w-[200px] flex-1 flex-col items-center gap-2.5"
              style={{ paddingTop: mark * 0.24 }}
            >
              <span
                className="font-extrabold leading-none tracking-tight"
                style={{ fontSize: pctPx }}
              >
                100<span className="align-[0.12em] text-[0.55em] font-bold">%</span>
              </span>
              <div
                className="h-2.5 w-full overflow-hidden rounded-full"
                style={{ background: 'color-mix(in srgb, var(--pf-mark-ink) 22%, transparent)' }}
              >
                <div
                  className="qb-reveal__fill h-full rounded-full"
                  style={{
                    background: `linear-gradient(90deg, var(--pf-mark-ink), ${bar})`,
                    animationDuration: `${durationMs}ms`,
                  }}
                />
              </div>
            </div>
            <div className="flex flex-col items-center gap-3">
              <div
                className="flex items-center justify-center rounded-full font-bold"
                style={{
                  width: mark,
                  height: mark,
                  fontSize: mark * 0.44,
                  background: 'var(--pf-mark-paper)',
                  color: 'var(--pf-mark-ink)',
                  boxShadow: `0 0 0 ${ring}px color-mix(in srgb, var(--pf-mark-paper) 55%, transparent)`,
                }}
              >
                ?
              </div>
              <span className="max-w-[12ch] text-center text-[14px] font-bold">
                {step.reveal?.versusMatchLabel || r.revealVersusMatch}
              </span>
              {versusStatus ? (
                <span
                  className="-mt-1.5 max-w-[14ch] text-center text-[13px]"
                  style={{ color: 'color-mix(in srgb, currentColor 55%, transparent)' }}
                >
                  {versusStatus}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
        <p className="mt-5 text-xs text-muted-foreground" style={{ color: bodyColor }}>
          {tb(m.canvas.revealPlays, { ms: durationMs })}
        </p>
      </div>
    </div>
  );
}

/**
 * Live name-step preview: the same `nameFields(step)` order and
 * `step.placeholders` fallbacks as the public renderer (configured placeholder,
 * else the localized default) — so typing a placeholder in the settings panel
 * updates the canvas immediately, exactly as it will publish.
 */
/**
 * What the visitor will see: the idle drop zone, not a text placeholder.
 *
 * The builder canvas is the only place an author checks their work before
 * publishing, so a file question that previewed as an empty input would be
 * lying about the question it is. The accepted types come from the step so
 * changing them in the settings panel is visible here immediately.
 */
function FileDropPreview({ step, m }: { step: FormStep; m: BuilderMessages }) {
  const types = (step.allowedTypes ?? []).map((t) => t.toUpperCase()).join(', ');
  return (
    <div className="flex flex-col items-center gap-1.5 rounded-xl border border-dashed border-border bg-background px-4 py-6 text-center">
      <i aria-hidden className="pi pi-paperclip text-muted-foreground/60" style={{ fontSize: 16 }} />
      <span className="text-[15px] text-muted-foreground/60">
        {step.placeholder || m.canvas.filePlaceholder}
      </span>
      {types ? <span className="text-xs text-muted-foreground/50">{types}</span> : null}
    </div>
  );
}

function NamePreview({
  step,
  labels,
  m,
}: {
  step: FormStep;
  /** One-page field labels (`nameFieldLabels`), or null to show none. */
  labels: [string, string] | null;
  m: BuilderMessages;
}) {
  const [firstField, secondField] = nameFields(step);
  const firstLabel = (firstField && step.placeholders?.[firstField]) || m.canvas.nameFirstPlaceholder;
  const secondLabel = (secondField && step.placeholders?.[secondField]) || m.canvas.nameLastPlaceholder;
  const boxClass =
    'w-full rounded-xl border border-input bg-background px-4 py-3 text-[15px] text-foreground outline-none placeholder:text-muted-foreground/60';
  if (labels) {
    const visible = [labels[0] || m.canvas.nameFirstPlaceholder, labels[1] || m.canvas.nameLastPlaceholder];
    const field = (key: string | undefined, i: 0 | 1, placeholder: string, testId: string) =>
      key ? (
        <label className="flex min-w-0 flex-col gap-1.5">
          <span data-testid={`canvas-name-label-${i}`} className="text-[15px] font-semibold text-foreground">
            {visible[i]}
            {step.required ? (
              <span aria-hidden className="ml-0.5 text-destructive">
                *
              </span>
            ) : null}
          </span>
          <input disabled placeholder={placeholder} data-testid={testId} className={boxClass} />
        </label>
      ) : null;
    return (
      <div className="grid grid-cols-2 gap-3">
        {field(firstField, 0, firstLabel, 'canvas-name-first')}
        {field(secondField, 1, secondLabel, 'canvas-name-second')}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-3">
      {firstField ? (
        <input
          disabled
          placeholder={firstLabel}
          aria-label={firstLabel}
          data-testid="canvas-name-first"
          className={boxClass}
        />
      ) : null}
      {secondField ? (
        <input
          disabled
          placeholder={secondLabel}
          aria-label={secondLabel}
          data-testid="canvas-name-second"
          className={boxClass}
        />
      ) : null}
    </div>
  );
}

/** The slider as a respondent finds it: not answered, the handle resting on its default. */
function SliderPreview({ step, prompt }: { step: FormStep; prompt: string }) {
  const { min, max } = sliderBounds(step);
  // Clamped: a stored default outside the bounds would otherwise drive `pct`
  // far past 100 and push the handle clean out of the card (V5-A2).
  const value = clampSliderValue(step, step.default ?? min);
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <div className="flex flex-col gap-3 py-2">
      <p className="text-center text-base font-semibold text-muted-foreground" data-testid="canvas-slider-prompt">
        {prompt}
      </p>
      <div className="relative h-2 w-full rounded-full bg-muted">
        <span
          className="absolute top-1/2 h-5 w-5 -translate-y-1/2 rounded-full border-2 border-muted-foreground bg-card shadow"
          style={{ left: `calc(${pct}% - 10px)` }}
        />
      </div>
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>{min}</span>
        <span>{max}</span>
      </div>
    </div>
  );
}
