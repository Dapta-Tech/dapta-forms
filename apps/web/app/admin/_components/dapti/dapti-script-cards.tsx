'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { t } from '@quill/shared';
import type { FormFont } from '@quill/engine';
import { cn } from '@/lib/cn';
import { formFontStack } from '@/lib/font-stacks';
import type { DaptiChatMessage, DaptiToolStatus } from '@/lib/dapti/chat-state';
import type { DaptiBlock } from '@/lib/dapti/dcb';
import { BUILD_STAGES, builtAtOnce, buildWrites, stagesDone } from '@/lib/dapti/build-stages';
import { FONT_DISPLAY_NAMES, fontForName, normalizeHex } from '@/lib/dapti/choice-preview';
import { MAX_QUESTIONS, MAX_QUESTION_LENGTH, type DaptiScriptQuestion } from '@/lib/dapti/onboarding-questions';
import { ONBOARDING_ABOUT_MAX } from '@/lib/dapti/onboarding-context';
import type { DaptiPreviewForm } from '@/lib/dapti/preview-form';
import type { DaptiScriptBrandChoice, DaptiScriptData, DaptiScriptDrafts } from '@/lib/dapti/script';
import { daptiProgressLine, daptiSteps, type DaptiStep } from '@/lib/dapti/tool-labels';
import { DaptiBlockView, type DaptiMessages } from './dapti-blocks';
import { DAPTI_ACTIONS, daptiButton } from './dapti-buttons';
import { ScriptCard, ScriptMessage } from './dapti-script-parts';
import { LOGO_BACKDROP, useLogoTone } from './logo-backdrop';

/**
 * The cards of the onboarding script's steps (`dapti-script.tsx`). Each keeps
 * what is being typed itself and hands it out on every change (`onDraft`), so
 * a reload or a message typed in between loses none of it.
 */

type ScriptMessages = DaptiMessages['script'];

// 16 px on a phone: a smaller field makes iOS zoom into it.
const FIELD = 'w-full min-w-0 rounded-xl border border-border bg-background px-3 text-base text-foreground sm:text-sm';

function FieldError({ id, children, testid }: { id: string; children: ReactNode; testid: string }) {
  return (
    <p id={id} role="alert" data-testid={testid} className="mt-2 text-sm text-destructive">
      {children}
    </p>
  );
}

/** "What is your website?", with the ways on without one. */
export function UrlInputBlock({
  m,
  draft = '',
  onDraft,
  onSubmit,
  onNone,
  onOwn,
}: {
  m: ScriptMessages;
  /** What the field starts with: what they were typing, or the domain of their company email. */
  draft?: string;
  onDraft?: (text: string) => void;
  /** Answers whether the text was taken (false: not a web address, the step asks again). */
  onSubmit: (text: string) => boolean;
  onNone: () => void;
  onOwn: () => void;
}) {
  const [value, setValue] = useState(draft);
  const [invalid, setInvalid] = useState(false);
  const errorId = useId();
  return (
    <ScriptCard block="url-input">
      <form
        noValidate
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) setInvalid(!onSubmit(value));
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
            onDraft?.(e.target.value);
          }}
          placeholder={m.websitePlaceholder}
          aria-label={m.websiteLabel}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
          data-testid="dapti-script-website"
          // `flex-1` only in the row: in a phone's column it took the height from `h-11`.
          className={cn(FIELD, 'h-11 shrink-0 sm:flex-1 sm:shrink')}
        />
        <button type="submit" disabled={!value.trim()} data-testid="dapti-script-website-submit" className={daptiButton('primary')}>
          {m.websiteSubmit}
        </button>
      </form>
      {invalid ? (
        <FieldError id={errorId} testid="dapti-script-website-invalid">
          {m.websiteInvalid}
        </FieldError>
      ) : null}
      <div className={DAPTI_ACTIONS}>
        <button type="button" onClick={onNone} data-testid="dapti-script-no-website" className={daptiButton('secondary')}>
          {m.websiteNone}
        </button>
        <button type="button" onClick={onOwn} data-testid="dapti-script-own-questions" className={daptiButton('secondary')}>
          {m.websiteOwn}
        </button>
      </div>
    </ScriptCard>
  );
}

/** Their own questions, pasted in one go. */
export function QuestionsInputBlock({
  m,
  draft = '',
  onDraft,
  onSubmit,
  onBack,
}: {
  m: ScriptMessages;
  draft?: string;
  onDraft?: (text: string) => void;
  /** Answers why the text was not taken, or null. */
  onSubmit: (text: string) => string | null;
  onBack: () => void;
}) {
  const [value, setValue] = useState(draft);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  return (
    <ScriptCard block="questions-input">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setError(onSubmit(value));
        }}
      >
        <textarea
          rows={6}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
            onDraft?.(e.target.value);
          }}
          placeholder={m.pastePlaceholder}
          aria-label={m.pasteLabel}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          data-testid="dapti-script-paste"
          className={cn(FIELD, 'max-h-[40vh] resize-y py-2.5 leading-6')}
        />
        {error ? (
          <FieldError id={errorId} testid="dapti-script-paste-error">
            {error}
          </FieldError>
        ) : null}
        <div className={DAPTI_ACTIONS}>
          <button type="submit" disabled={!value.trim()} data-testid="dapti-script-paste-submit" className={daptiButton('primary')}>
            {m.pasteSubmit}
          </button>
          <button type="button" onClick={onBack} data-testid="dapti-script-paste-back" className={daptiButton('secondary')}>
            {m.pasteBack}
          </button>
        </div>
      </form>
    </ScriptCard>
  );
}

export type BusinessAnswer = NonNullable<DaptiScriptDrafts['business']>;

/** The business in three short answers; with questions of their own, only its name, which they can skip. */
export function BusinessBlock({
  m,
  nameOnly = false,
  draft = {},
  onDraft,
  onSubmit,
  onSkip,
}: {
  m: ScriptMessages;
  nameOnly?: boolean;
  draft?: BusinessAnswer;
  onDraft?: (value: BusinessAnswer) => void;
  onSubmit: (value: BusinessAnswer) => void;
  onSkip: () => void;
}) {
  const [value, setValue] = useState<BusinessAnswer>(draft);
  const fields = nameOnly
    ? ([['business', m.businessName, m.businessNamePlaceholder]] as const)
    : ([
        ['business', m.businessName, m.businessNamePlaceholder],
        ['sells', m.businessSells, m.businessSellsPlaceholder],
        ['customers', m.businessCustomers, m.businessCustomersPlaceholder],
      ] as const);
  const complete = fields.every(([key]) => value[key]?.trim());
  return (
    <ScriptCard block="business">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (complete) onSubmit(value);
        }}
      >
        {fields.map(([key, label, placeholder]) => (
          <label key={key} className="flex flex-col gap-1.5 text-sm font-medium text-foreground">
            {label}
            <input
              type="text"
              value={value[key] ?? ''}
              maxLength={ONBOARDING_ABOUT_MAX}
              autoComplete={key === 'business' ? 'organization' : 'off'}
              placeholder={placeholder}
              onChange={(e) => {
                const next = { ...value, [key]: e.target.value };
                setValue(next);
                onDraft?.(next);
              }}
              data-testid={`dapti-script-${key}`}
              className={cn(FIELD, 'h-11 font-normal')}
            />
          </label>
        ))}
        <div className={cn(DAPTI_ACTIONS, 'mt-1')}>
          <button type="submit" disabled={!complete} data-testid="dapti-script-business-submit" className={daptiButton('primary')}>
            {m.businessSubmit}
          </button>
          {nameOnly ? (
            <button type="button" onClick={onSkip} data-testid="dapti-script-business-skip" className={daptiButton('secondary')}>
              {m.skip}
            </button>
          ) : null}
        </div>
      </form>
    </ScriptCard>
  );
}

/** The address of their logo, or none. */
export function LogoInputBlock({
  m,
  draft = '',
  onDraft,
  onSubmit,
  onSkip,
}: {
  m: ScriptMessages;
  draft?: string;
  onDraft?: (text: string) => void;
  /** False: not the https address of an image. */
  onSubmit: (text: string) => boolean;
  onSkip: () => void;
}) {
  const [value, setValue] = useState(draft);
  const [invalid, setInvalid] = useState(false);
  const errorId = useId();
  return (
    <ScriptCard block="logo-input">
      <form
        noValidate
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) setInvalid(!onSubmit(value));
        }}
      >
        <input
          type="text"
          inputMode="url"
          autoCapitalize="none"
          spellCheck={false}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setInvalid(false);
            onDraft?.(e.target.value);
          }}
          placeholder={m.logoPlaceholder}
          aria-label={m.logoLabel}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
          data-testid="dapti-script-logo"
          className={cn(FIELD, 'h-11 shrink-0 sm:flex-1 sm:shrink')}
        />
        <button type="submit" disabled={!value.trim()} data-testid="dapti-script-logo-submit" className={daptiButton('primary')}>
          {m.websiteSubmit}
        </button>
      </form>
      {invalid ? (
        <FieldError id={errorId} testid="dapti-script-logo-invalid">
          {m.logoInvalid}
        </FieldError>
      ) : null}
      <div className={DAPTI_ACTIONS}>
        <button type="button" onClick={onSkip} data-testid="dapti-script-logo-skip" className={daptiButton('secondary')}>
          {m.skip}
        </button>
      </div>
    </ScriptCard>
  );
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** Reading the brand of the web. */
export function ScanProgressBlock({ m, website }: { m: ScriptMessages; website: string }) {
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

/** The dark background proposed under a light logo. */
export const DARK_BACKGROUND = '#111111';

/** Whether there is anything in this look to save. */
export function hasBrand(choice: DaptiScriptBrandChoice): boolean {
  return Boolean(choice.logo || choice.primaryColor || choice.background || choice.fontFamily);
}

function fontLabelOf(font: string | undefined, named: string | undefined, m: ScriptMessages): string {
  if (!font) return m.brandFontAuto;
  return FONT_DISPLAY_NAMES[font as keyof typeof FONT_DISPLAY_NAMES] ?? named ?? font;
}

const TILE = 'flex h-12 min-w-0 items-center rounded-lg ring-1 ring-inset ring-black/10';

function LogoImage({ src, alt }: { src: string; alt: string }) {
  const tone = useLogoTone(src);
  return (
    <span className={cn('flex h-12 items-center justify-center rounded-lg p-1.5', LOGO_BACKDROP[tone])} data-logo-tone={tone}>
      {/* The site's own image, drawn as an image: never markup, never proxied. */}
      <img src={src} alt={alt} referrerPolicy="no-referrer" className="max-h-9 max-w-full object-contain" data-testid="dapti-script-brand-logo" />
    </span>
  );
}

function Swatch({ color, testid }: { color: string; testid: string }) {
  return (
    <span className={cn(TILE, 'items-end p-1.5')} style={{ background: color }} data-testid={testid}>
      <span className="truncate rounded bg-background/90 px-1 text-2xs font-semibold tabular-nums text-foreground">{color}</span>
    </span>
  );
}

/** The look the person confirmed, as it stays in the conversation. */
export function BrandSummary({ m, choice, fontName }: { m: ScriptMessages; choice: DaptiScriptBrandChoice; fontName?: string }) {
  if (!hasBrand(choice)) return null;
  const font = choice.fontFamily ? fontForName(choice.fontFamily) : null;
  const tiles: [string, ReactNode][] = [];
  if (choice.logo) tiles.push([m.brandLogo, <LogoImage key="logo" src={choice.logo} alt={m.brandLogo} />]);
  if (choice.primaryColor) tiles.push([m.brandColor, <Swatch key="color" color={choice.primaryColor} testid="dapti-script-brand-color" />]);
  if (choice.background) tiles.push([m.brandBackground, <Swatch key="background" color={choice.background} testid="dapti-script-brand-background" />]);
  if (choice.fontFamily)
    tiles.push([
      m.brandFont,
      <span key="font" className={cn(TILE, 'truncate bg-muted px-2 text-base text-foreground')} style={font ? { fontFamily: formFontStack(font) } : undefined} data-testid="dapti-script-brand-font">
        {fontLabelOf(choice.fontFamily, fontName, m)}
      </span>,
    ]);
  return (
    <ScriptCard block="brand">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="dapti-script-brand">
        {tiles.map(([label, tile]) => (
          <div key={label} className="flex min-w-0 flex-col gap-1">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="min-w-0">{tile}</dd>
          </div>
        ))}
      </dl>
    </ScriptCard>
  );
}

function ColorField({
  label,
  value,
  auto,
  testid,
  onChange,
}: {
  label: string;
  value: string | undefined;
  /** What no color reads as. */
  auto: string;
  testid: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
      {label}
      <span className="relative flex h-12 cursor-pointer items-center gap-2 rounded-lg border border-border bg-background px-2 focus-within:ring-2 focus-within:ring-ring">
        <span aria-hidden className="h-7 w-7 shrink-0 rounded-md ring-1 ring-inset ring-black/10" style={{ background: value ?? 'transparent' }} />
        <span className="truncate text-sm tabular-nums text-foreground">{value ?? auto}</span>
        <input
          type="color"
          value={normalizeHex(value) ?? '#000000'}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          data-testid={testid}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </span>
    </label>
  );
}

/**
 * The brand before anything is built: logo, color, background and font, each
 * one changed in place, and one button. A light logo gets a dark background
 * proposed, since it would vanish on the light one.
 */
export function BrandBlock({
  m,
  initial,
  fontName,
  pageNote = false,
  saving = false,
  onDraft,
  onConfirm,
}: {
  m: ScriptMessages;
  initial: DaptiScriptBrandChoice;
  /** The name of a font dForms does not list (the workspace's own). */
  fontName?: string;
  /** The public page wears the kit, and is live. */
  pageNote?: boolean;
  saving?: boolean;
  onDraft?: (choice: DaptiScriptBrandChoice) => void;
  onConfirm: (choice: DaptiScriptBrandChoice) => void;
}) {
  const [choice, setChoice] = useState(initial);
  const [logoOpen, setLogoOpen] = useState(false);
  const [logoText, setLogoText] = useState('');
  const [logoInvalid, setLogoInvalid] = useState(false);
  const logoError = useId();
  const tone = useLogoTone(choice.logo ?? null);
  const change = (patch: DaptiScriptBrandChoice) => {
    const next = { ...choice, ...patch };
    setChoice(next);
    onDraft?.(next);
  };
  const changeRef = useRef(change);
  changeRef.current = change;
  const darken = Boolean(choice.logo) && tone === 'light' && !choice.background;
  useEffect(() => {
    if (darken) changeRef.current({ background: DARK_BACKGROUND });
  }, [darken]);
  const submitLogo = () => {
    const url = logoAddress(logoText);
    setLogoInvalid(!url);
    if (!url) return;
    change({ logo: url });
    setLogoOpen(false);
    setLogoText('');
  };
  return (
    <ScriptCard block="brand">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="dapti-script-brand-edit">
        <div className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
          {m.brandLogo}
          <button
            type="button"
            onClick={() => setLogoOpen((o) => !o)}
            aria-expanded={logoOpen}
            aria-label={choice.logo ? m.brandLogoChange : m.brandLogoAdd}
            title={choice.logo ? m.brandLogoChange : m.brandLogoAdd}
            data-testid="dapti-script-brand-logo-edit"
            className="h-12 w-full rounded-lg border border-border text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&>span]:h-full"
          >
            {choice.logo ? <LogoImage src={choice.logo} alt="" /> : <span className="flex items-center justify-center px-1">{m.brandLogoAdd}</span>}
          </button>
        </div>
        <ColorField label={m.brandColor} value={choice.primaryColor} auto={m.brandBackgroundAuto} testid="dapti-script-brand-color" onChange={(primaryColor) => change({ primaryColor })} />
        <ColorField label={m.brandBackground} value={choice.background} auto={m.brandBackgroundAuto} testid="dapti-script-brand-background" onChange={(background) => change({ background })} />
        <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
          {m.brandFont}
          <select
            value={choice.fontFamily ?? ''}
            onChange={(e) => change({ fontFamily: e.target.value || undefined })}
            data-testid="dapti-script-brand-font"
            style={choice.fontFamily && fontForName(choice.fontFamily) ? { fontFamily: formFontStack(choice.fontFamily as Exclude<FormFont, 'custom'>) } : undefined}
            className="h-12 w-full min-w-0 truncate rounded-lg border border-border bg-background px-2 text-base text-foreground sm:text-sm"
          >
            <option value="">{m.brandFontAuto}</option>
            {choice.fontFamily && !(choice.fontFamily in FONT_DISPLAY_NAMES) ? (
              <option value={choice.fontFamily}>{fontLabelOf(choice.fontFamily, fontName, m)}</option>
            ) : null}
            {Object.entries(FONT_DISPLAY_NAMES).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {logoOpen ? (
        <form
          noValidate
          className="mt-3 flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            submitLogo();
          }}
        >
          <input
            type="text"
            inputMode="url"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus
            value={logoText}
            onChange={(e) => {
              setLogoText(e.target.value);
              setLogoInvalid(false);
            }}
            placeholder={m.logoPlaceholder}
            aria-label={m.logoLabel}
            aria-invalid={logoInvalid || undefined}
            aria-describedby={logoInvalid ? logoError : undefined}
            data-testid="dapti-script-brand-logo-url"
            className={cn(FIELD, 'h-11 shrink-0 sm:flex-1 sm:shrink')}
          />
          <button type="submit" disabled={!logoText.trim()} className={daptiButton('secondary')} data-testid="dapti-script-brand-logo-save">
            {choice.logo ? m.brandLogoChange : m.brandLogoAdd}
          </button>
          {choice.logo ? (
            <button
              type="button"
              className={daptiButton('secondary')}
              data-testid="dapti-script-brand-logo-remove"
              onClick={() => {
                change({ logo: undefined });
                setLogoOpen(false);
              }}
            >
              {m.brandLogoRemove}
            </button>
          ) : null}
        </form>
      ) : null}
      {logoInvalid ? (
        <FieldError id={logoError} testid="dapti-script-brand-logo-invalid">
          {m.logoInvalid}
        </FieldError>
      ) : null}
      {choice.logo && tone === 'light' && choice.background === DARK_BACKGROUND ? (
        <p className="mt-3 text-sm text-muted-foreground" data-testid="dapti-script-brand-dark">
          {m.brandDarkNote}
        </p>
      ) : null}
      {pageNote ? (
        <p className="mt-3 text-sm text-muted-foreground" data-testid="dapti-script-brand-page">
          {m.brandPageNote}
        </p>
      ) : null}
      <div className={DAPTI_ACTIONS}>
        <button type="button" onClick={() => onConfirm(choice)} disabled={saving} aria-busy={saving || undefined} data-testid="dapti-script-brand-confirm" className={daptiButton('primary')}>
          {saving ? <i aria-hidden className="pi pi-spinner pi-spin" style={{ fontSize: 12 }} /> : null}
          {saving ? m.brandSaving : hasBrand(choice) ? m.brandConfirm : m.brandConfirmNone}
        </button>
      </div>
    </ScriptCard>
  );
}

/** The https address of an image, as the brand kit keeps it, or null. */
export function logoAddress(text: string): string | null {
  const raw = text.trim();
  if (!raw || raw.length > 2048 || /\s/.test(raw)) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && url.hostname.includes('.') && !url.username ? url.href : null;
  } catch {
    return null;
  }
}

/** The questions the form will have: one card to approve, or add to. */
export function QuestionsBlock({
  m,
  questions,
  failed = false,
  kept = false,
  draft = null,
  onDraft,
  onAdd,
  onRemove,
  onApprove,
}: {
  m: ScriptMessages;
  questions: readonly DaptiScriptQuestion[];
  /** The last build left no form: the card says so over the list. */
  failed?: boolean;
  /** A change they asked Dapti for did not touch the list they pasted: the card says how to change it. */
  kept?: boolean;
  /** A question being typed (null: the field is closed). */
  draft?: string | null;
  onDraft?: (text: string | null) => void;
  /** False: it does not fit. */
  onAdd: (text: string) => boolean;
  onRemove: (index: number) => void;
  onApprove: () => void;
}) {
  const [text, setText] = useState(draft);
  const type = (next: string | null) => {
    setText(next);
    onDraft?.(next);
  };
  const full = questions.length >= MAX_QUESTIONS;
  return (
    <ScriptCard block="questions">
      {failed ? (
        <p role="alert" className="mb-2 text-sm text-destructive" data-testid="dapti-script-build-failed">
          {m.buildFailed}
        </p>
      ) : null}
      <p className="font-semibold text-foreground">{m.questionsTitle}</p>
      {kept ? (
        <p role="status" className="mt-1 text-sm text-muted-foreground" data-testid="dapti-script-questions-kept">
          {m.questionsKept}
        </p>
      ) : null}
      <ol className="mt-3 flex flex-col gap-2.5" data-testid="dapti-script-questions">
        {questions.map((q, i) => (
          <li key={`${i}-${q.label}`} className="flex items-start gap-2.5 text-sm" data-testid="dapti-script-question">
            <span aria-hidden className="w-5 shrink-0 text-right tabular-nums text-muted-foreground">
              {i + 1}.
            </span>
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <span className="text-foreground">{q.label}</span>
              {q.description ? <span className="block text-muted-foreground">{q.description}</span> : null}
            </span>
            {q.own && questions.length > 1 ? (
              <button
                type="button"
                onClick={() => onRemove(i)}
                aria-label={t(m.questionsRemove, { question: q.label })}
                data-testid="dapti-script-question-remove"
                className="-my-1.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:-my-3 max-md:h-11 max-md:w-11"
              >
                <i aria-hidden className="pi pi-times" style={{ fontSize: 11 }} />
              </button>
            ) : null}
          </li>
        ))}
      </ol>
      {text !== null && !full ? (
        <form
          className="mt-3 flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim() && onAdd(text)) type(null);
          }}
        >
          <input
            type="text"
            autoFocus
            value={text}
            maxLength={MAX_QUESTION_LENGTH}
            onChange={(e) => type(e.target.value)}
            aria-label={m.questionsAddLabel}
            placeholder={m.questionsAddLabel}
            data-testid="dapti-script-question-new"
            className={cn(FIELD, 'h-11 shrink-0 sm:flex-1 sm:shrink')}
          />
          <button type="submit" disabled={!text.trim()} data-testid="dapti-script-question-add" className={daptiButton('secondary')}>
            {m.questionsAddSubmit}
          </button>
        </form>
      ) : null}
      <div className={DAPTI_ACTIONS}>
        <button
          type="button"
          onClick={() => {
            // A question typed and never added goes with the list, or it would be lost without a word.
            if (text?.trim() && !full) {
              if (!onAdd(text)) return;
              type(null);
            }
            onApprove();
          }}
          data-testid="dapti-script-approve"
          className={daptiButton('primary')}
        >
          {m.questionsApprove}
        </button>
        {text === null && !full ? (
          <button type="button" onClick={() => type('')} data-testid="dapti-script-add-question" className={daptiButton('secondary')}>
            {m.questionsAdd}
          </button>
        ) : null}
      </div>
    </ScriptCard>
  );
}

/** The questions did not come: ask again, or write them. */
export function QuestionsFailedBlock({ m, gate, onRetry, onWrite }: { m: ScriptMessages; gate: boolean; onRetry: () => void; onWrite: () => void }) {
  return (
    <ScriptCard block="questions-failed">
      <p role="alert" className="text-sm text-foreground" data-testid="dapti-script-questions-failed">
        {gate ? m.questionsGate : m.questionsFailed}
      </p>
      <div className={DAPTI_ACTIONS}>
        <button type="button" onClick={onRetry} data-testid="dapti-script-questions-retry" className={daptiButton('primary')}>
          {m.questionsRetry}
        </button>
        <button type="button" onClick={onWrite} data-testid="dapti-script-questions-write" className={daptiButton('secondary')}>
          {m.questionsWrite}
        </button>
      </div>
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

const isWorking = (message: DaptiChatMessage) =>
  message.status === 'streaming' || message.status === 'still_working' || message.status === 'recovering';

/**
 * The build, as it goes: the four stages Dapti saves one by one (the preview
 * shows each), read from the draft (`form`, null with the preview closed) or
 * the writes that finished. A form that came whole in one write (an older
 * skill) has no stages: its steps show by name, as any answer's.
 */
export function BuildProgressBlock({ m, message, form = null }: { m: DaptiMessages; message: DaptiChatMessage; form?: DaptiPreviewForm | null }) {
  const s = m.script;
  const working = isWorking(message);
  const writes = buildWrites(message);
  const config = form?.config ?? null;
  const steps = daptiSteps(message.tools);
  if (!working && !steps.length) return null;
  const atOnce = builtAtOnce(config, writes);
  const done = stagesDone(writes ? config : null, writes);
  const whole = !working && (atOnce || done === BUILD_STAGES.length);
  const progress = daptiProgressLine(message);
  return (
    <div className="w-full rounded-2xl border border-border bg-card p-4" data-testid="dapti-block" data-script-block="build-progress" data-working={working || undefined}>
      <p className="flex items-center gap-2 text-sm font-semibold text-foreground" role="status">
        {working ? <i aria-hidden className="pi pi-spinner pi-spin" style={{ fontSize: 12 }} /> : whole ? <i aria-hidden className="pi pi-check-circle text-signal" style={{ fontSize: 13 }} /> : null}
        {working ? s.buildTitle : whole ? s.buildDone : writes ? s.partialTitle : s.buildFailed}
      </p>
      {atOnce ? (
        <ul className="mt-2 flex flex-col gap-1.5" aria-label={m.steps.label} data-testid="dapti-script-capabilities">
          {steps.map((step) => (
            <li key={step.group} data-testid="dapti-script-capability" data-tool-status={step.status} className="flex items-center gap-2 text-sm text-muted-foreground">
              <i aria-hidden className={cn('pi shrink-0', STEP_ICON[step.status], step.status === 'done' && 'text-signal')} style={{ fontSize: 11 }} />
              <span className="min-w-0">{stepPhrase(m, step)}</span>
            </li>
          ))}
        </ul>
      ) : working || writes ? (
        <ul className="mt-2 flex flex-col gap-1.5" aria-label={m.steps.label} data-testid="dapti-script-stages">
          {BUILD_STAGES.map((stage, i) => {
            const status = i < done ? 'done' : i === done && working ? 'running' : 'pending';
            return (
              <li key={stage} data-testid="dapti-script-stage" data-stage={stage} data-status={status} className={cn('flex items-center gap-2 text-sm', status === 'pending' ? 'text-muted-foreground/70' : 'text-muted-foreground')}>
                <i
                  aria-hidden
                  className={cn('pi shrink-0', status === 'done' ? 'pi-check text-signal' : status === 'running' ? 'pi-spinner pi-spin' : 'pi-circle')}
                  style={{ fontSize: 11 }}
                />
                <span className="min-w-0">{s.buildStages[stage]}</span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {atOnce && progress === 'writing' ? <p className="mt-2 text-xs text-muted-foreground">{m.steps.writing}</p> : null}
    </div>
  );
}

/** "I'll finish later", with what it says when it was not saved. */
export interface LaterState {
  saving: boolean;
  failed: boolean;
}

export function LaterButton({ m, state, onLater }: { m: ScriptMessages; state: LaterState; onLater: () => void }) {
  return (
    // `data-onboarding-exit`: the shell does not draw its own way out beside this one.
    <button type="button" onClick={onLater} disabled={state.saving} data-onboarding-exit="" data-testid="dapti-script-later" className={daptiButton('secondary')}>
      {m.later}
    </button>
  );
}

export function LaterFailed({ m, state }: { m: ScriptMessages; state: LaterState }) {
  return state.failed ? (
    <p role="alert" className="mt-2 text-sm text-destructive" data-testid="dapti-script-later-failed">
      {m.laterFailed}
    </p>
  ) : null;
}

export interface NextStepsState {
  publishing: boolean;
  failed: boolean;
  /** The browser refused to copy the link: it shows with a copy button. */
  copyFailed: boolean;
}

function PublishButton({ m, status, onPublish, look }: { m: ScriptMessages; status: NextStepsState; onPublish: () => void; look: 'primary' | 'secondary' }) {
  return (
    <button type="button" onClick={onPublish} disabled={status.publishing} data-testid="dapti-script-publish" className={daptiButton(look)}>
      <i aria-hidden className={status.publishing ? 'pi pi-spinner pi-spin' : 'pi pi-link'} style={{ fontSize: 12 }} />
      {status.publishing ? m.publishing : m.publish}
    </button>
  );
}

function PublishFailed({ m, status }: { m: ScriptMessages; status: NextStepsState }) {
  return status.failed ? (
    <p role="alert" className="mt-2 text-sm text-destructive" data-testid="dapti-script-publish-failed">
      {m.publishFailed}
    </p>
  ) : null;
}

/** The form's link, live. */
export function PublishedLink({ m, url, status, onCopy }: { m: ScriptMessages; url: string; status: NextStepsState; onCopy: () => void }) {
  return (
    <div className="mt-3 flex flex-col gap-2" role="status" data-testid="dapti-script-published">
      <p className="text-sm text-foreground">{status.copyFailed ? m.publishedCopyFailed : m.published}</p>
      <div className="flex min-w-0 items-center gap-2 rounded-xl border border-border bg-background py-1 pl-3 pr-1">
        <span className="min-w-0 flex-1 truncate text-sm text-foreground" data-testid="dapti-script-link">
          {url}
        </span>
        <button type="button" onClick={onCopy} className={daptiButton('secondary', 'min-h-9 px-3')} data-testid="dapti-script-copy">
          {m.copyLink}
        </button>
        <a href={url} target="_blank" rel="noopener noreferrer" className={daptiButton('secondary', 'min-h-9 px-3')}>
          {m.openLink}
        </a>
      </div>
    </div>
  );
}

/** A form left half built: finish it, leave it, or publish what there is. */
export function PartialBlock({
  m,
  publishable,
  status,
  later,
  onFinish,
  onPublish,
  onLater,
}: {
  m: ScriptMessages;
  publishable: boolean;
  status: NextStepsState;
  later: LaterState;
  onFinish: () => void;
  onPublish: () => void;
  onLater: () => void;
}) {
  return (
    <ScriptCard block="partial">
      <p className="font-semibold text-foreground">{m.partialTitle}</p>
      <p className="mt-1 text-sm text-muted-foreground">{m.partialBody}</p>
      <div className={DAPTI_ACTIONS}>
        <button type="button" onClick={onFinish} disabled={status.publishing} data-testid="dapti-script-finish" className={daptiButton('primary')}>
          {m.partialFinish}
        </button>
        {publishable ? <PublishButton m={m} status={status} onPublish={onPublish} look="secondary" /> : null}
        <LaterButton m={m} state={later} onLater={onLater} />
      </div>
      <PublishFailed m={m} status={status} />
      <LaterFailed m={m} state={later} />
    </ScriptCard>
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

/**
 * What to do with the form Dapti built: publish it or finish later, then the
 * changes people ask for (the questions, another format, another design). The
 * format and the design open choice cards with a picture of each option; a
 * pick goes to Dapti as the person's request.
 */
export function NextStepsBlock({
  m,
  data,
  status,
  later,
  onView = null,
  onPublish,
  onLater,
  onCopy,
  onChangeQuestions,
  onPanel,
  onChoice,
}: {
  m: DaptiMessages;
  data: DaptiScriptData;
  status: NextStepsState;
  later: LaterState;
  /** Brings the preview back where it is closed; null while it is in sight. */
  onView?: (() => void) | null;
  onPublish: () => void;
  onLater: () => void;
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
    <div data-testid="dapti-script-next">
      <ScriptMessage step="next">
        <ScriptCard block="next-steps">
          <p className="font-semibold text-foreground">{s.nextTitle}</p>
          {published ? <PublishedLink m={s} url={published.url} status={status} onCopy={onCopy} /> : null}
          <div className={DAPTI_ACTIONS}>
            {onView ? (
              <button type="button" onClick={onView} data-testid="dapti-script-view" className={daptiButton(published ? 'primary' : 'secondary')}>
                <i aria-hidden className="pi pi-eye" style={{ fontSize: 12 }} />
                {s.viewForm}
              </button>
            ) : null}
            {published ? null : (
              <>
                <PublishButton m={s} status={status} onPublish={onPublish} look="primary" />
                <LaterButton m={s} state={later} onLater={onLater} />
              </>
            )}
          </div>
          <PublishFailed m={s} status={status} />
          <LaterFailed m={s} state={later} />
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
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
