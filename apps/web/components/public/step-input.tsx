'use client';

import { Fragment, useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import type { Answers, AnswerValue, FormOption, FormStep } from '@quill/engine';
import {
  nameFields,
  nameFieldLabels,
  isMultiSelect,
  sliderBounds,
  clampSliderValue,
  resolveOptionLayout,
  resolveOptionIcon,
  optionInitials,
  canonicalizeAnswer,
  checkboxText,
  isCheckboxChecked,
  parseInlineLinks,
  helperPlainText,
} from '@quill/engine';
import { getMessages } from '@quill/shared';
import { SearchableDropdown } from './searchable-dropdown';
import { StepDescription } from './rich-text';
import { PhoneInput } from './phone-input';
import { FileUploadInput, type RequestTicket } from './file-upload-input';

interface StepInputProps {
  step: FormStep;
  value: AnswerValue;
  answers: Answers;
  onChange: (value: AnswerValue) => void;
  onFieldChange: (field: string, value: AnswerValue) => void;
  /** Choice/dropdown selection auto-advances the form (single-select only). */
  onSelect: (value: string) => void;
  dropdownPlaceholder: string;
  dropdownEmpty: string;
  /** Active locale — drives the phone picker's default country + copy. */
  locale?: string;
  /**
   * Focus the (first) text input on mount. Default `true` — the slides layout
   * shows one question per screen, so focusing it is always right. The vertical
   * layout renders every question at once and passes `false`: multiple
   * autofocused inputs would fight, and the winner would scroll the page.
   */
  autoFocus?: boolean;
  /**
   * Whether a `phone` field focuses itself on mount. Apart from `autoFocus`
   * because a slide focuses its phone field even where other inputs do not. A
   * screen of several questions passes `false` for every question but its
   * first, or the phone would take focus from the one above it; the one-page
   * layout passes `false` for every question. Default `true`.
   */
  phoneAutoFocus?: boolean;
  /**
   * Paint a `name` step's `fieldLabels` as a visible label above each input.
   * Only the one-page (vertical) renderer passes `true`; slides never shows
   * them. Without labels configured the markup is today's either way.
   */
  showFieldLabels?: boolean;
  /**
   * Authorizes one file upload, for a `file` step. Supplied by the renderers,
   * which know the form's public coordinates; the input itself stays ignorant
   * of routing. Absent means the step renders nothing to upload with, which is
   * correct: a deployment with no storage cannot have published this question.
   */
  onRequestUpload?: (stepKey: string, file: Parameters<RequestTicket>[0]) => ReturnType<RequestTicket>;
  /** The deployment's per-file ceiling in MB, for the accepted-files line. */
  uploadMaxMb?: number;
  /**
   * `id` for a `checkbox` step's text, so a slides screen's `aria-labelledby`
   * still points at the question when the renderer paints no title for it.
   */
  labelId?: string;
  /** Paint the `*` after a `checkbox` step's text. Default `false`. */
  showRequiredMark?: boolean;
  /** The step currently shows an error (a `checkbox` and a `slider` set `aria-invalid`). */
  invalid?: boolean;
  /** Lets a `dropdown` take a text its list does not have. No form passes it: dForms' own wizard does. */
  dropdownFreeText?: ComponentProps<typeof SearchableDropdown>['freeText'];
  /**
   * Draws a card's icon in place of the option's own, when it answers one. No
   * form passes it: dForms' own wizard wears the app's icons.
   */
  optionIcon?: (option: FormOption) => ReactNode;
}

/** The current multi-select answer as a string[] (defensive against scalars). */
function asArray(value: AnswerValue): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (value == null || value === '') return [];
  return [String(value)];
}

/**
 * An option's icon. An emoji or initials are square glyphs, so they centre in a
 * circle; a logo has an arbitrary aspect ratio a circle would crop, so images
 * get a rectangle to letterbox into. `resolveOptionIcon` decides which — and
 * confines images to the card layout.
 *
 * A broken image URL falls back to the glyph rather than leaving a torn-image
 * box: the option must stay pickable whatever the icon does.
 *
 * An option with no icon draws nothing here (`none`): the card shows its text
 * alone. Callers check `hasOptionIcon` to style that card.
 */
function OptionIcon({
  option,
  layout,
}: {
  option: FormOption;
  layout: 'cards' | 'list';
}) {
  const [failed, setFailed] = useState(false);
  const resolved = resolveOptionIcon(option, layout);
  const base = layout === 'cards' ? 'pf-choice-icon' : 'pf-choice-list';
  if (resolved.kind === 'none') return null;

  if (resolved.kind === 'image' && !failed) {
    return (
      <span className={`${base}__img-wrap`} aria-hidden>
        <img
          src={resolved.src}
          alt=""
          className={`${base}__img`}
          onError={() => setFailed(true)}
        />
      </span>
    );
  }
  const glyph =
    resolved.kind === 'glyph' ? resolved.text : optionInitials(option.label);
  return (
    <span className={`${base}__circle`} aria-hidden>
      {glyph}
    </span>
  );
}

/** True when the option draws an icon on this layout (an emoji, letters or a logo). */
function hasOptionIcon(option: FormOption, layout: 'cards' | 'list'): boolean {
  return resolveOptionIcon(option, layout).kind !== 'none';
}

/**
 * A long-text input that carries length limits: the native cap, plus the live
 * counter that keeps the minimum from being an invisible wall. Without the
 * counter a respondent types, presses Continue, and is bounced without ever
 * having been told how much was missing.
 *
 * `maxLength` stops typing at the ceiling; the engine still checks it, because
 * a value can also arrive prefilled from the URL, and the API checks it again
 * on submit. The floor is browser-side only (same parity as `required`).
 *
 * Styling is inline on purpose: the public stylesheet is shared and this is two
 * elements. The colors come from the form design's own CSS variables, so the
 * counter follows the theme like everything else on the page.
 */
function LongTextInput({
  step,
  text,
  minChars,
  maxChars,
  onChange,
  locale,
  autoFocus,
}: {
  step: FormStep;
  text: string;
  minChars?: number;
  maxChars?: number;
  onChange: (value: AnswerValue) => void;
  locale: string;
  autoFocus: boolean;
}) {
  const m = getMessages(locale).renderer.charCounter;
  // The floor counts TRIMMED characters, matching the engine, so fifty spaces
  // never reads as a met minimum. The displayed count is the raw length, which
  // is what the ceiling it sits next to measures.
  const underMin = minChars != null && text.trim().length < minChars;
  const count =
    maxChars != null
      ? `${text.length} / ${maxChars}`
      : m.characters.replace('{count}', String(text.length));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <textarea
        className="pf-input pf-textarea"
        value={text}
        onChange={(e) => onChange(e.target.value)}
        placeholder={step.placeholder ?? ''}
        aria-label={step.question ?? step.key}
        rows={4}
        maxLength={maxChars}
        autoFocus={autoFocus}
      />
      <span
        data-testid="char-counter"
        aria-live="polite"
        style={{
          alignSelf: 'flex-end',
          fontSize: 12,
          lineHeight: 1.4,
          color: 'var(--muted-foreground)',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {count}
        {underMin ? ` \u00b7 ${m.minimum.replace('{min}', String(minChars))}` : ''}
      </span>
    </div>
  );
}

/** Renders the input for a single step. `message` renders info copy, no input. */
export function StepInput({
  step,
  value,
  answers,
  onChange,
  onFieldChange,
  onSelect,
  dropdownPlaceholder,
  dropdownEmpty,
  locale = 'en',
  autoFocus = true,
  phoneAutoFocus = true,
  showFieldLabels = false,
  onRequestUpload,
  uploadMaxMb,
  labelId,
  showRequiredMark = false,
  invalid = false,
  dropdownFreeText,
  optionIcon,
}: StepInputProps) {
  switch (step.type) {
    case 'checkbox': {
      // One native box; the step's text is its label and the only title it
      // has. Links open in a new tab and never toggle the box.
      // No text but a description: the description becomes the box's text.
      // Neither: a localized "I agree". Never the internal step key.
      // A checkbox's description is plain text: a markdown one (written by an
      // agent, or left from before the type changed) shows without its markup.
      const own = checkboxText(
        step.helperFormat === 'markdown'
          ? { ...step, helper: helperPlainText(step.helper, 'markdown') }
          : step,
      );
      const segments = parseInlineLinks(own.text ?? '');
      const text =
        segments.length > 0
          ? segments
          : [{ kind: 'text' as const, text: getMessages(locale).renderer.checkboxDefault }];
      const helper = own.helper?.trim();
      return (
        <div className="pf-checkbox-field">
          <label className="pf-checkbox">
            <input
              type="checkbox"
              className="pf-checkbox__box"
              checked={isCheckboxChecked(value)}
              onChange={(e) => onChange(e.target.checked ? true : undefined)}
              aria-required={step.required === true ? true : undefined}
              aria-invalid={invalid || undefined}
              autoFocus={autoFocus}
            />
            <span className="pf-checkbox__text" id={labelId}>
              {text.map((seg, i) =>
                seg.kind === 'link' ? (
                  <a
                    key={i}
                    className="pf-checkbox__link"
                    href={seg.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {seg.text}
                  </a>
                ) : (
                  <Fragment key={i}>{seg.text}</Fragment>
                ),
              )}
              {showRequiredMark ? (
                <span aria-hidden className="pf-v__required">
                  *
                </span>
              ) : null}
            </span>
          </label>
          {helper ? <p className="pf__helper pf-checkbox__helper">{own.helper}</p> : null}
        </div>
      );
    }

    case 'name': {
      const [firstField, secondField] = nameFields(step);
      // Positional fallback: a configured placeholder wins; an empty/unset one
      // falls back to the localized default so published inputs never render
      // placeholder-less. aria-labels reuse the same resolved copy (never the
      // raw field key).
      const nm = getMessages(locale).renderer.name;
      const firstLabel = (firstField && step.placeholders?.[firstField]) || nm.firstPlaceholder;
      const secondLabel = (secondField && step.placeholders?.[secondField]) || nm.lastPlaceholder;
      const fieldLabels = showFieldLabels ? nameFieldLabels(step) : null;
      if (fieldLabels) {
        // One page with labels: each input sits in its own <label>, which names
        // it, so the input drops its aria-label. The question title stays in
        // the document for screen readers (the renderer hides it visually).
        const visible = [fieldLabels[0] || nm.firstPlaceholder, fieldLabels[1] || nm.lastPlaceholder];
        const required = step.required ? (
          <span aria-hidden className="pf-v__required">
            *
          </span>
        ) : null;
        return (
          <div className="pf-name-fields pf-name-fields--labelled">
            {firstField && (
              <label className="pf-name-field">
                <span className="pf-name-field__label">
                  {visible[0]}
                  {required}
                </span>
                <input
                  type="text"
                  className="pf-input"
                  value={String(answers[firstField] ?? '')}
                  onChange={(e) => onFieldChange(firstField, e.target.value)}
                  placeholder={firstLabel}
                  autoFocus={autoFocus}
                />
              </label>
            )}
            {secondField && (
              <label className="pf-name-field">
                <span className="pf-name-field__label">
                  {visible[1]}
                  {required}
                </span>
                <input
                  type="text"
                  className="pf-input"
                  value={String(answers[secondField] ?? '')}
                  onChange={(e) => onFieldChange(secondField, e.target.value)}
                  placeholder={secondLabel}
                />
              </label>
            )}
          </div>
        );
      }
      return (
        <div className="pf-name-fields">
          {firstField && (
            <input
              type="text"
              className="pf-input"
              value={String(answers[firstField] ?? '')}
              onChange={(e) => onFieldChange(firstField, e.target.value)}
              placeholder={firstLabel}
              aria-label={firstLabel}
              autoFocus={autoFocus}
            />
          )}
          {secondField && (
            <input
              type="text"
              className="pf-input"
              value={String(answers[secondField] ?? '')}
              onChange={(e) => onFieldChange(secondField, e.target.value)}
              placeholder={secondLabel}
              aria-label={secondLabel}
            />
          )}
        </div>
      );
    }

    case 'phone':
      // Country-code selector + digits input; the answer is a single E.164
      // string ('+525512345678'), preserving the string onChange contract.
      return (
        <PhoneInput
          value={String(value ?? '')}
          onChange={onChange}
          locale={locale}
          ariaLabel={step.question ?? step.key}
          defaultCountry={step.phoneDefaultCountry ?? undefined}
          autoFocus={phoneAutoFocus}
          placeholder={step.placeholder}
        />
      );

    case 'text':
    case 'email':
      return (
        <input
          type={step.type === 'email' ? 'email' : 'text'}
          className="pf-input"
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value)}
          placeholder={step.placeholder ?? ''}
          aria-label={step.question ?? step.key}
          autoFocus={autoFocus}
        />
      );

    case 'url':
      // Native URL validation never fires (the renderers have no <form>), so the
      // engine's regex is the only gate. Blur normalizes the value the same way
      // the commit points do (`canonicalizeAnswer`) so the visitor sees the
      // stored shape (`https://acme.com`) before pressing Continue.
      return (
        <input
          type="url"
          inputMode="url"
          autoComplete="url"
          autoCapitalize="none"
          spellCheck={false}
          className="pf-input"
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value)}
          onBlur={(e) => {
            const raw = e.target.value;
            const next = canonicalizeAnswer(step, raw);
            if (next !== raw) onChange(next);
          }}
          placeholder={step.placeholder ?? ''}
          aria-label={step.question ?? step.key}
          autoFocus={autoFocus}
        />
      );

    case 'file':
      // No upload route means the deployment has no storage, and a form with
      // this question could not have been published there. Rendering nothing
      // beats rendering a control that would fail on the first click.
      if (!onRequestUpload) return null;
      return (
        <FileUploadInput
          step={step}
          value={value}
          onChange={onChange}
          requestTicket={(file) => onRequestUpload(step.key, file)}
          locale={locale}
          maxSizeMb={uploadMaxMb ?? 10}
        />
      );

    case 'textarea': {
      // A question with neither limit renders exactly the bare textarea it
      // always has: same element, same classes, no wrapper, no counter.
      const text = String(value ?? '');
      const { minChars, maxChars } = step;
      if (minChars == null && maxChars == null) {
        return (
          <textarea
            className="pf-input pf-textarea"
            value={text}
            onChange={(e) => onChange(e.target.value)}
            placeholder={step.placeholder ?? ''}
            aria-label={step.question ?? step.key}
            rows={4}
            autoFocus={autoFocus}
          />
        );
      }
      return (
        <LongTextInput
          step={step}
          text={text}
          minChars={minChars}
          maxChars={maxChars}
          onChange={onChange}
          locale={locale}
          autoFocus={autoFocus}
        />
      );
    }

    case 'dropdown':
      return (
        <SearchableDropdown
          options={step.options ?? []}
          value={String(value ?? '')}
          onSelect={onSelect}
          placeholder={step.placeholder ?? dropdownPlaceholder}
          emptyLabel={dropdownEmpty}
          freeText={dropdownFreeText}
        />
      );

    case 'multiple_choice': {
      // Layout and selection mode are independent axes: `resolveOptionLayout`
      // picks the markup (card grid vs rows) and `isMultiSelect` picks the
      // semantics (checkbox toggles + Continue vs radio + auto-advance). The
      // builder canvas already draws the card grid for multi-select steps, so
      // the public renderer honoring only one axis was a preview/public
      // disagreement, not a constraint.
      const multi = isMultiSelect(step);
      const picked = asArray(value);
      const toggle = (opt: FormOption) => {
        const on = picked.includes(opt.value);
        onChange(on ? picked.filter((v) => v !== opt.value) : [...picked, opt.value]);
      };
      if (resolveOptionLayout(step) === 'cards') {
        return (
          <div
            className="pf-choices--icons"
            role={multi ? 'group' : 'radiogroup'}
            aria-label={step.question ?? step.key}
          >
            {(step.options ?? []).map((opt) => {
              const on = multi ? picked.includes(opt.value) : value === opt.value;
              // Without an icon the card is its text alone, centred in the
              // card, so it sits level with icon cards beside it.
              const drawn = optionIcon?.(opt);
              const textOnly = !drawn && !hasOptionIcon(opt, 'cards');
              return (
                <button
                  key={opt.value}
                  type="button"
                  role={multi ? 'checkbox' : 'radio'}
                  aria-checked={on}
                  className={`pf-choice-icon${textOnly ? ' pf-choice-icon--text' : ''}${on ? ' pf-choice-icon--selected' : ''}`}
                  onClick={() => (multi ? toggle(opt) : onSelect(opt.value))}
                >
                  {drawn ? (
                    <span className="pf-choice-icon__circle" aria-hidden>
                      {drawn}
                    </span>
                  ) : (
                    <OptionIcon option={opt} layout="cards" />
                  )}
                  <span className="pf-choice-icon__label">{opt.label}</span>
                </button>
              );
            })}
          </div>
        );
      }
      if (multi) {
        return (
          <div className="pf-choices--list" role="group" aria-label={step.question ?? step.key}>
            {(step.options ?? []).map((opt) => {
              const on = picked.includes(opt.value);
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  className={`pf-choice-list pf-choice-list--multi${on ? ' pf-choice-list--selected' : ''}`}
                  onClick={() => toggle(opt)}
                >
                  <span className="pf-choice-list__check" aria-hidden="true" />
                  <span className="pf-choice-list__text">{opt.label}</span>
                </button>
              );
            })}
          </div>
        );
      }
      return (
        <div className="pf-choices--list" role="radiogroup" aria-label={step.question ?? step.key}>
          {(step.options ?? []).map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={value === opt.value}
              className={`pf-choice-list${value === opt.value ? ' pf-choice-list--selected' : ''}`}
              onClick={() => onSelect(opt.value)}
            >
              {hasOptionIcon(opt, 'list') ? (
                <OptionIcon option={opt} layout="list" />
              ) : (
                <span className="pf-choice-list__radio" aria-hidden="true" />
              )}
              <span className="pf-choice-list__text">{opt.label}</span>
            </button>
          ))}
        </div>
      );
    }

    case 'slider':
      return <SliderInput step={step} value={value} onChange={onChange} locale={locale} invalid={invalid} />;

    case 'message':
      return (
        <StepDescription
          step={step}
          className="pf-message__body"
          zoomLabel={getMessages(locale ?? 'en').renderer.imageZoom}
        />
      );

    default:
      return null;
  }
}

/** Keys a range input moves with, plus Space: what counts as choosing where the handle is. */
const SLIDER_KEYS = new Set([
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', ' ',
]);

/**
 * A range that is UNANSWERED until the person touches it. A native range always
 * holds a number, so the handle has to rest somewhere (`step.default`, else the
 * minimum); that place is where it starts, never an answer. Until it is touched
 * the number is not shown, the track has no fill and a screen reader hears the
 * prompt instead of a value.
 *
 * Touching it without moving it answers with the value under the handle: a
 * browser fires no change for that, and without it nobody could choose the
 * number the handle starts on (a 0, most of the time).
 */
function SliderInput({
  step,
  value,
  onChange,
  locale,
  invalid,
}: {
  step: FormStep;
  value: AnswerValue;
  onChange: (value: AnswerValue) => void;
  locale: string;
  invalid: boolean;
}) {
  const { min, max } = sliderBounds(step);
  const stepSize = step.step ?? 1;
  // A URL prefill that is no number (`?budget=abc`) answers nothing either.
  const saved = value != null && String(value).trim() !== '' && Number.isFinite(Number(value));
  // The number under a finger still down, shown but not yet an answer. Chrome
  // moves the handle and fires `input` as soon as a finger lands on the track,
  // before it knows whether that finger will scroll the page, and an answer is
  // acted on at once (a partial save, a question that opens): taking it back
  // when the scroll starts would be late.
  const [held, setHeld] = useState<number | null>(null);
  const answered = saved || held !== null;
  // Clamped so a config with an out-of-bounds default can't drive the fill past
  // 100% for real respondents (V5-A2).
  const current = clampSliderValue(step, held ?? (saved ? Number(value) : (step.default ?? min)));
  const ref = useRef<HTMLInputElement>(null);
  const pct = answered && max > min ? ((current - min) / (max - min)) * 100 : 0;
  const prompt = getMessages(locale).renderer.sliderPrompt;

  useEffect(() => {
    ref.current?.style.setProperty('--pf-progress', `${pct}%`);
  }, [pct]);

  // A tap on a range fires no click in Chrome, so the pointer answers too. A
  // finger or a stylus that turned into a scroll is cancelled, and answers
  // nothing: only a mouse never scrolls the page from here (`touch`).
  const pressed = useRef<'touch' | 'other' | null>(null);
  // The input's own value, not `current`: a drag has already moved it by the
  // time its release arrives.
  const choose = (input: HTMLInputElement) => {
    const v = Number(input.value);
    if (!saved || v !== Number(value)) onChange(v);
  };
  const release = (input: HTMLInputElement) => {
    if (!pressed.current) return;
    pressed.current = null;
    setHeld(null);
    choose(input);
  };

  return (
    <div className={`pf-slider${answered ? '' : ' pf-slider--empty'}`}>
      <div className="pf-slider__pill">
        {answered ? (
          <>
            <span className="pf-slider__pill-num">{current}</span>
            {step.sliderUnitLabel ? (
              <span className="pf-slider__pill-label">{step.sliderUnitLabel}</span>
            ) : null}
          </>
        ) : (
          <span className="pf-slider__prompt">{prompt}</span>
        )}
      </div>
      <input
        ref={ref}
        type="range"
        className="pf-slider__input"
        style={{ ['--pf-progress']: `${pct}%` } as React.CSSProperties}
        min={min}
        max={max}
        step={stepSize}
        value={current}
        aria-label={step.question ?? step.key}
        aria-valuetext={answered ? undefined : prompt}
        aria-invalid={invalid || undefined}
        onPointerDown={(e) => {
          pressed.current = e.button !== 0 ? null : e.pointerType === 'mouse' ? 'other' : 'touch';
        }}
        onPointerCancel={() => {
          pressed.current = null;
          setHeld(null);
        }}
        onPointerUp={(e) => release(e.currentTarget)}
        // For a browser that sends no pointerup; after one, or a cancel, it does nothing.
        onTouchEnd={(e) => release(e.currentTarget)}
        onClick={(e) => choose(e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === ' ') e.preventDefault(); // would scroll the page
        }}
        onKeyUp={(e) => {
          if (SLIDER_KEYS.has(e.key)) choose(e.currentTarget);
        }}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (pressed.current === 'touch') {
            setHeld(v);
            return;
          }
          e.target.style.setProperty('--pf-progress', `${max > min ? ((v - min) / (max - min)) * 100 : 0}%`);
          onChange(v);
        }}
      />
      <div className="pf-slider__scale" aria-hidden="true">
        <span>{min}</span>
        <span>{max}</span>
      </div>
    </div>
  );
}
