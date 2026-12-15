'use client';

import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import type { FormConfig } from '@quill/engine';
import { resolveFormLabels, t, type Locale } from '@quill/shared';
import { clientLocale } from '@/lib/client-locale';
import { formDesignProps } from '@/lib/form-design';
import { fetchPreviewForm, type DaptiPreviewForm } from '@/lib/dapti/preview-form';
import { FONT_DISPLAY_NAMES } from '@/lib/dapti/choice-preview';
import { colorNameKey } from '@/lib/dapti/color-name';
import { contentChanged, designDiff, firstScreen, wasPublished, type DesignDiff, type DiffFont } from '@/lib/dapti/publish-preview';
import { formFontStack } from '@/lib/font-stacks';
import type { DaptiMessages } from './dapti-blocks';

/** What this page last read of each form for a publish card, and when. */
const READS = new Map<string, { form: DaptiPreviewForm | null; at: number }>();
/** How long a read stands in for the form while it is read again. */
const READ_FRESH_MS = 60_000;

/** The form as last read for a card, if that was recent; undefined when there is none. */
function recentRead(formId: string): DaptiPreviewForm | null | undefined {
  const r = READS.get(formId);
  return r && Date.now() - r.at < READ_FRESH_MS ? r.form : undefined;
}

/** Tests only: forget every read. */
export function forgetPublishPreviewReads(): void {
  READS.clear();
}

/**
 * The publish card's two pictures: the form's first screen as it is live and
 * as the draft would publish it, each in that version's own design. Read
 * through the same route the live preview uses (`GET /api/dapti/forms/<id>`),
 * with the person's own session; nothing comes from Dapti but the form id.
 * A picture, not a form: nothing in it can be focused or typed in.
 *
 * Above the pictures, what the draft changes in the design as rows (the
 * buttons' color as two swatches and their names, the typeface as two names
 * each drawn in its face, the logo), read from the two configs. Dapti's own
 * words (`description`) stand in for them when the form cannot be read and
 * whenever the draft changes nothing those rows draw (a radius): an older card
 * reads exactly as it did. They stay under the rows too when the draft also
 * changes something that is not design (a question, a text), which the rows
 * do not say. While the form loads, a skeleton holds the place of both.
 */
export function PublishPreview({ formId, m, description = null }: { formId: string; m: DaptiMessages; description?: ReactNode }) {
  // A card drawn again (the turn ended, the conversation's form was named
  // again, the chat came back) starts from what this page last read of the
  // form, and reads it again behind it: it never goes back to its outline, and
  // once it had pictures, a new read keeps them until the next one arrives.
  const [form, setForm] = useState<DaptiPreviewForm | 'loading' | null>(() => recentRead(formId) ?? 'loading');
  useEffect(() => {
    const controller = new AbortController();
    const kept = recentRead(formId);
    if (kept !== undefined) setForm(kept);
    void fetchPreviewForm(formId, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      const read = result === 'gone' ? null : result;
      // A read that failed (null) does not take away pictures already drawn.
      if (read || result === 'gone') READS.set(formId, { form: read, at: Date.now() });
      setForm((now) => (read === null && result !== 'gone' && now !== 'loading' && now !== null ? now : read));
    });
    return () => controller.abort();
  }, [formId]);

  const r = m.renders;
  if (form === 'loading') {
    // The same boxes as the pictures (a line for the rows or Dapti's words,
    // the count line, two captions, two 5:4 screens, side by side or stacked by
    // the same rule), so the card is close to its final height before the form
    // arrives. Dapti's words wait for it: shown now and dropped for the rows a
    // moment later, they made the card jump.
    return (
      <>
      {description ? <span aria-hidden className="mt-1.5 block h-4 w-4/5 animate-pulse rounded-full bg-muted" /> : null}
      <div aria-hidden className="mt-3" data-testid="dapti-publish-preview-loading">
        <span className="mb-2 block h-5 w-36 animate-pulse rounded-full bg-muted" />
        <div className="@container">
          <div className={PICTURES_GRID}>
            {[0, 1].map((i) => (
              <span key={i} className="block min-w-0">
                <span className="mb-1.5 block h-5 w-20 animate-pulse rounded-full bg-muted" />
                <span className="block aspect-[5/4] animate-pulse rounded-xl bg-muted" />
              </span>
            ))}
          </div>
        </div>
      </div>
      </>
    );
  }
  // Nothing to publish any more (the draft went live or was thrown away
  // elsewhere), or the form could not be read: the card stays as Dapti wrote it.
  if (!form || !form.hasDraft) return <>{description}</>;
  const live = wasPublished(form.liveConfig) ? form.liveConfig! : null;
  const diff = live ? designDiff(live, form.config) : null;
  const rows = diff !== null && (diff.color !== null || diff.font !== null || diff.logo !== null);
  const changes = diff ? diff.others + [diff.color, diff.font, diff.logo].filter(Boolean).length : null;
  // Rows for the design only: any other change is said in Dapti's words.
  const showDescription = !rows || (live !== null && contentChanged(live, form.config));
  const locale = clientLocale();
  return (
    <>
    {showDescription ? description : null}
    <div className="mt-3" data-testid="dapti-publish-preview">
      {rows && live ? (
        <DiffRows diff={diff!} live={live} draft={form.config} m={m} />
      ) : changes !== null ? (
        <p className="mb-2 text-sm text-muted-foreground" data-testid="dapti-publish-changes">
          {changes === 0 ? r.designChangesNone : changes === 1 ? r.designChangesOne : t(r.designChangesOther, { count: changes })}
        </p>
      ) : null}
      <div role="group" aria-label={r.compareLabel} className="@container">
        {/* Two pictures side by side once each has room for its whole screen (a 320px phone stacks them); a lone draft keeps the width of one. */}
        <div className={live ? PICTURES_GRID : 'grid max-w-[18rem] grid-cols-1'}>
          {live ? <FormThumbnail config={live} label={r.published} m={m} locale={locale} /> : null}
          <FormThumbnail config={form.config} label={r.draft} m={m} locale={locale} draft />
        </div>
      </div>
    </div>
    </>
  );
}

/** The color a version's buttons are drawn in: its own, else the legacy lime a form with no colours keeps. */
function primaryOf(config: FormConfig): string {
  const vars = formDesignProps(config.branding).style as Record<string, string>;
  return vars['--pf-primary'] ?? LEGACY.primary;
}

/** "Red to purple": the catalog's words, the first one capitalized. */
const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

/** A typeface's name as a person reads it, and the stack that draws it. */
function fontFace(f: DiffFont): { name: string; stack: string } {
  const name = f.font === 'custom' ? (f.customName ?? '') : FONT_DISPLAY_NAMES[f.font];
  return { name, stack: formFontStack(f.font, f.customName) };
}

const ROW_LABEL = 'text-sm text-muted-foreground';
const ROW_VALUE = 'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1';
const ARROW = <i aria-hidden className="pi pi-arrow-right shrink-0 text-muted-foreground" style={{ fontSize: 11 }} />;

/** A color as a small square, its value on hover. */
function Swatch({ color }: { color: string }) {
  return <span aria-hidden title={color} className="h-5 w-5 shrink-0 rounded-md border border-border" style={{ background: color }} data-testid="dapti-publish-swatch" />;
}

/** A logo as a small picture, the size of a line of text; its name in words when it cannot load. */
function LogoChip({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <span className="text-sm text-muted-foreground">{alt}</span>;
  return (
    <span className="inline-flex h-7 max-w-[5rem] shrink-0 items-center rounded-md border border-border bg-background px-1">
      <img src={src} alt={alt} className="max-h-5 max-w-full object-contain" onError={() => setFailed(true)} />
    </span>
  );
}

/**
 * The rows of what the draft changes in the design: Color, Font, Logo, each
 * only when it changes, and a line for the other settings that change too.
 */
function DiffRows({ diff, live, draft, m }: { diff: DesignDiff; live: FormConfig; draft: FormConfig; m: DaptiMessages }) {
  const r = m.renders;
  let colorWords: ReactNode = null;
  if (diff.color) {
    const fromKey = diff.color.from ? colorNameKey(diff.color.from) : null;
    const toKey = diff.color.to ? colorNameKey(diff.color.to) : null;
    const fromName = diff.color.from ? (fromKey ? r.colorNames[fromKey] : null) : r.colorDefault;
    const toName = diff.color.to ? (toKey ? r.colorNames[toKey] : null) : r.colorDefault;
    // Two names that tell the colors apart; else the values themselves, small.
    colorWords =
      fromName && toName && fromName !== toName ? (
        <span className="text-sm text-muted-foreground" data-testid="dapti-publish-color-names">
          {capitalize(t(r.colorPair, { from: fromName, to: toName }))}
        </span>
      ) : (
        <span className="text-xs tabular-nums text-muted-foreground" data-testid="dapti-publish-color-values">
          {t(r.colorPair, { from: diff.color.from ?? r.colorDefault, to: diff.color.to ?? r.colorDefault })}
        </span>
      );
  }
  const fonts = diff.font ? { from: fontFace(diff.font.from), to: fontFace(diff.font.to) } : null;
  return (
    <div role="group" aria-label={r.diffLabel} className="mb-3" data-testid="dapti-publish-diff">
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2">
        {diff.color ? (
          <>
            <span className={ROW_LABEL}>{r.diffColor}</span>
            <span className={ROW_VALUE} data-testid="dapti-publish-diff-color">
              <Swatch color={primaryOf(live)} />
              {ARROW}
              <Swatch color={primaryOf(draft)} />
              {colorWords}
            </span>
          </>
        ) : null}
        {fonts ? (
          <>
            <span className={ROW_LABEL}>{r.diffFont}</span>
            <span className={ROW_VALUE} data-testid="dapti-publish-diff-font">
              {fonts.from.name === fonts.to.name ? (
                // The same custom face loaded from another file: one name, and what changed.
                <>
                  <span className="min-w-0 truncate text-[17px] text-foreground" style={{ fontFamily: fonts.to.stack }} data-testid="dapti-publish-font-to">
                    {fonts.to.name}
                  </span>
                  <span className="text-sm text-muted-foreground" data-testid="dapti-publish-font-file">
                    {r.fontFileChanged}
                  </span>
                </>
              ) : (
                <>
                  <span className="min-w-0 truncate text-[15px] text-muted-foreground" style={{ fontFamily: fonts.from.stack }} data-testid="dapti-publish-font-from">
                    {fonts.from.name}
                  </span>
                  {ARROW}
                  <span className="sr-only"> {r.diffTo} </span>
                  <span className="min-w-0 truncate text-[17px] text-foreground" style={{ fontFamily: fonts.to.stack }} data-testid="dapti-publish-font-to">
                    {fonts.to.name}
                  </span>
                </>
              )}
            </span>
          </>
        ) : null}
        {diff.logo ? (
          <>
            <span className={ROW_LABEL}>{r.diffLogo}</span>
            <span className={ROW_VALUE} data-testid="dapti-publish-diff-logo">
              {diff.logo.from ? <LogoChip src={diff.logo.from} alt={r.logoFrom} /> : null}
              {diff.logo.from && diff.logo.to ? (
                <>
                  {ARROW}
                  <span className="sr-only"> {r.diffTo} </span>
                </>
              ) : null}
              {diff.logo.to ? <LogoChip src={diff.logo.to} alt={r.logoTo} /> : null}
              {!diff.logo.from || !diff.logo.to ? (
                <span className="text-sm text-muted-foreground">{diff.logo.to ? r.logoAdded : r.logoRemoved}</span>
              ) : null}
            </span>
          </>
        ) : null}
      </div>
      {diff.others > 0 ? (
        <p className="mt-2 text-sm text-muted-foreground" data-testid="dapti-publish-diff-more">
          {diff.others === 1 ? r.diffMoreOne : t(r.diffMoreOther, { count: diff.others })}
        </p>
      ) : null}
    </div>
  );
}

/** Two pictures side by side once each has room for its whole screen, else one below the other. */
const PICTURES_GRID = 'grid grid-cols-1 gap-2 @[19rem]:grid-cols-2 @lg:gap-3';

/**
 * The ground a form with no colours of its own is drawn on: the pre-rebrand
 * dark palette `public-form.css` keeps for it (`.pf.pf`), so an old form's
 * picture matches its page.
 */
const LEGACY = {
  background: '#0a0c0e',
  foreground: '#e8edf2',
  input: 'rgba(148, 170, 190, 0.58)',
  primary: 'hsl(68 76% 61%)',
  onPrimary: '#0c0e07',
} as const;

// `public-form.css` radius roles (`--pf-radius`, `--pf-radius-sm`, `--pf-radius-btn`), in em
// of the picture's type: a `round` form has pill buttons but 14px fields, never pill fields.
const CARD_RADIUS = { sharp: '0.12em', soft: '1em', round: '1.5em' } as const;
const INPUT_RADIUS = { sharp: '0.12em', soft: '0.5em', round: '0.9em' } as const;
const BUTTON_RADIUS = { sharp: '0.12em', soft: '0.5em', round: '999px' } as const;

/** One version's first screen: logo, first question, two fields and the button, in its own colours, font and shapes. */
export function FormThumbnail({
  config,
  label,
  m,
  locale,
  draft = false,
  caption = true,
}: {
  config: FormConfig;
  label: string;
  m: DaptiMessages;
  locale: Locale;
  draft?: boolean;
  /** Off where the host names the picture itself (the phone's form card). */
  caption?: boolean;
}) {
  const props = formDesignProps(config.branding);
  const vars = props.style as Record<string, string>;
  const design = props.design;
  const screen = firstScreen(config);
  const labels = resolveFormLabels(config, config.language ?? locale);
  const button = screen.buttonText ?? (screen.single ? labels.submit : labels.next);
  const [logoFailed, setLogoFailed] = useState(false);

  const background = vars['--background'] ?? LEGACY.background;
  const foreground = vars['--foreground'] ?? LEGACY.foreground;
  const input = vars['--input'] ?? LEGACY.input;
  const primary = vars['--pf-primary'] ?? LEGACY.primary;
  const onPrimary = vars['--pf-btn-text'] ?? vars['--pf-primary-contrast'] ?? LEGACY.onPrimary;
  const centred = design.contentAlign === 'center';

  // The four grounds of `public-form.css` (`data-pf-bg`), painted on the picture.
  const ground: CSSProperties =
    design.backgroundStyle === 'image' && vars['--pf-bg-image']
      ? {
          backgroundImage: `linear-gradient(color-mix(in srgb, ${background} ${design.backgroundOverlay}%, transparent), color-mix(in srgb, ${background} ${design.backgroundOverlay}%, transparent)), ${vars['--pf-bg-image']}`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
          backgroundColor: background,
        }
      : design.backgroundStyle === 'gradient'
        ? { background: `linear-gradient(165deg, color-mix(in srgb, ${primary} 16%, ${background}) 0%, ${background} 58%)` }
        : design.backgroundStyle === 'glow'
          ? { background: `radial-gradient(70% 50% at 50% 0%, color-mix(in srgb, ${primary} 22%, transparent) 0%, transparent 70%), ${background}` }
          : { background };

  const buttonStyle: CSSProperties =
    design.buttonStyle === 'outline'
      ? { background: 'transparent', color: foreground, border: `0.1em solid ${primary}` }
      : design.buttonStyle === 'soft'
        ? {
            background: `color-mix(in srgb, ${primary} 18%, ${background})`,
            color: foreground,
            border: `0.07em solid color-mix(in srgb, ${primary} 32%, transparent)`,
          }
        : { background: primary, color: onPrimary };

  const alt = screen.question
    ? t(m.renders.thumbnailAlt, { state: label, question: screen.question })
    : t(m.renders.thumbnailAltEmpty, { state: label });

  return (
    <figure className="m-0 min-w-0" data-testid={caption ? 'dapti-publish-thumb' : undefined} data-state={draft ? 'draft' : 'published'}>
      {caption ? (
        <figcaption className="mb-1.5 flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground">
          <span aria-hidden className={draft ? 'h-2 w-2 rounded-full bg-signal' : 'h-2 w-2 rounded-full bg-muted-foreground/60'} />
          {label}
        </figcaption>
      ) : null}
      {props.fontFace ? <style>{props.fontFace}</style> : null}
      <div
        role="img"
        aria-label={alt}
        className="overflow-hidden rounded-xl border border-border"
        style={{ containerType: 'inline-size' }}
      >
        <div
          aria-hidden
          className="flex aspect-[5/4] flex-col justify-center gap-[0.55em] overflow-hidden p-[1.1em]"
          style={{
            ...ground,
            color: foreground,
            fontFamily: vars['--pf-font'],
            fontSize: 'clamp(8px, 5.4cqw, 15px)',
            borderRadius: CARD_RADIUS[design.radius],
            alignItems: centred ? 'center' : 'stretch',
            textAlign: centred ? 'center' : 'left',
          }}
        >
          {screen.logo && !logoFailed ? (
            <img
              src={screen.logo}
              alt=""
              className="max-w-[55%] object-contain"
              style={{ height: '1.7em', alignSelf: centred ? 'center' : 'flex-start' }}
              onError={() => setLogoFailed(true)}
            />
          ) : null}
          <p className="m-0 line-clamp-2 font-bold leading-[1.2] [overflow-wrap:anywhere]" style={{ fontSize: '1.08em' }}>
            {screen.question}
          </p>
          <span className="block w-full shrink-0" style={{ height: '1.9em', border: `0.08em solid ${input}`, borderRadius: INPUT_RADIUS[design.radius], background }} />
          <span className="block w-full shrink-0" style={{ height: '1.9em', border: `0.08em solid ${input}`, borderRadius: INPUT_RADIUS[design.radius], background }} />
          <span
            className="flex shrink-0 items-center justify-center truncate px-[1em] font-semibold"
            style={{
              ...buttonStyle,
              height: '2.1em',
              fontSize: '0.9em',
              borderRadius: BUTTON_RADIUS[design.radius],
              width: design.buttonFullWidth ? '100%' : 'auto',
              alignSelf: design.buttonFullWidth ? 'stretch' : centred ? 'center' : 'flex-start',
              maxWidth: '100%',
            }}
          >
            {button}
          </span>
        </div>
      </div>
    </figure>
  );
}
