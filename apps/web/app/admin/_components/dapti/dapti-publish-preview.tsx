'use client';

import { useEffect, useMemo, useState, type ReactNode, type RefObject } from 'react';
import dynamic from 'next/dynamic';
import { resolveEnding, type FormConfig } from '@quill/engine';
import { t, type Locale } from '@quill/shared';
import { clientLocale } from '@/lib/client-locale';
import { cn } from '@/lib/cn';
import { formDesignProps } from '@/lib/form-design';
import { fetchPreviewForm, type DaptiPreviewForm } from '@/lib/dapti/preview-form';
import { FONT_DISPLAY_NAMES } from '@/lib/dapti/choice-preview';
import { colorNameKey } from '@/lib/dapti/color-name';
import { askedCount, asksNothing, contentChanges, firstPicture, openableKey, type ContentChange, type PictureScreen } from '@/lib/dapti/form-change';
import { contentChanged, designDiff, wasPublished, type DesignDiff, type DiffFont } from '@/lib/dapti/publish-preview';
import { formFontStack } from '@/lib/font-stacks';
import type { DaptiMessages } from './dapti-blocks';
import { daptiButton } from './dapti-buttons';

/** The picture itself carries the public form's parts and stylesheet: loaded with the first card that draws one. */
const FormPicture = dynamic(() => import('./dapti-form-picture'), {
  ssr: false,
  loading: () => <span className="block aspect-square animate-pulse bg-muted" />,
});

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
 * The publish card's two pictures: the same screen of the form as it is live
 * and as the draft would publish it, each in that version's own design. The
 * screen is the one the draft changes (`contentChanges`), with a line that
 * says what changed in it; a draft that changes only the design, or a form
 * never published, shows the screen a respondent meets first. Read
 * through the same route the live preview uses (`GET /api/dapti/forms/<id>`),
 * with the person's own session; nothing comes from Dapti but the form id.
 * A picture, not a form: nothing in it can be focused or typed in. What can is
 * "See the form", a button that reaches over the pictures (`onOpen`) and opens
 * the real one.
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
export function PublishPreview({
  formId,
  m,
  description = null,
  onOpen = null,
  openAt,
  onGone,
}: {
  formId: string;
  m: DaptiMessages;
  description?: ReactNode;
  /** Open the form in the preview; null where there is none. */
  onOpen?: (() => void) | null;
  /** Told the step the pictures are about, so a tap anywhere on the card opens the form there. */
  openAt?: RefObject<string | null>;
  /** Told the form no longer exists, so the card stops offering it. */
  onGone?: () => void;
}) {
  // A card drawn again (the turn ended, the conversation's form was named
  // again, the chat came back) starts from what this page last read of the
  // form, and reads it again behind it: it never goes back to its outline, and
  // once it had pictures, a new read keeps them until the next one arrives.
  const [form, setForm] = useState<DaptiPreviewForm | 'loading' | 'gone' | null>(() => recentRead(formId) ?? 'loading');
  useEffect(() => {
    const controller = new AbortController();
    const kept = recentRead(formId);
    if (kept !== undefined) setForm(kept ?? 'gone');
    void fetchPreviewForm(formId, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      // A read that failed (null) does not take away pictures already drawn.
      if (result) READS.set(formId, { form: result === 'gone' ? null : result, at: Date.now() });
      setForm((now) => (result === null && now !== 'loading' ? now : result));
    });
    return () => controller.abort();
  }, [formId]);

  const { live, changes } = useMemo(() => {
    if (form === null || typeof form === 'string' || !wasPublished(form.liveConfig)) return { live: null, changes: [] };
    return { live: form.liveConfig!, changes: contentChanges(form.liveConfig!, form.config) };
  }, [form]);
  const change = changes[0] ?? null;
  // A question only some answers show opens the nearest one before it the preview can reach.
  const openKey = change?.openKey && form !== null && typeof form !== 'string' ? openableKey(form.config, change.openKey) : null;
  useEffect(() => {
    if (openAt) openAt.current = openKey;
  }, [openAt, openKey]);
  const gone = form === 'gone';
  useEffect(() => {
    if (gone) onGone?.();
  }, [gone, onGone]);

  const r = m.renders;
  if (form === 'loading') {
    // The same boxes as the pictures (a line for what changed, two captions, two
    // square screens, side by side or stacked by the same rule, and the line with
    // the count and the way to the form), so the card is close to its final height before the form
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
                <span className="block aspect-square animate-pulse rounded-xl bg-muted" />
              </span>
            ))}
          </div>
        </div>
        <span className="mt-3 flex min-h-11 items-center">
          <span className="block h-4 w-24 animate-pulse rounded-full bg-muted" />
        </span>
      </div>
      </>
    );
  }
  // Nothing to publish any more (the draft went live or was thrown away
  // elsewhere), or the form could not be read: the card stays as Dapti wrote
  // it, with the way to the form while there is one.
  if (form === null || form === 'gone' || !form.hasDraft) {
    return (
      <>
        {description}
        {form === 'gone' ? (
          <p className="mt-2 text-sm text-muted-foreground" data-testid="dapti-publish-gone">
            {r.formGone}
          </p>
        ) : null}
        {form !== 'gone' && onOpen ? <OpenFormButton label={r.openForm} onClick={onOpen} className="mt-3" /> : null}
      </>
    );
  }
  const diff = live ? designDiff(live, form.config) : null;
  const rows = diff !== null && (diff.color !== null || diff.font !== null || diff.logo !== null);
  const designChanges = diff ? diff.others + [diff.color, diff.font, diff.logo].filter(Boolean).length : null;
  // Rows for the design only: any other change is said in Dapti's words.
  const showDescription = !rows || (live !== null && contentChanged(live, form.config));
  const locale = clientLocale();
  const count = askedCount(form.config);
  // Without a change of its own to show, both pictures are of the first screen.
  const screens = { live: change ? change.live : live ? firstPicture(live) : null, draft: change ? change.draft : firstPicture(form.config) };
  return (
    <>
    {showDescription ? description : null}
    <div className="group/open relative mt-3" data-testid="dapti-publish-preview">
      {change ? (
        <p className="mb-2 text-sm font-medium text-foreground" data-testid="dapti-publish-content">
          {changeLine(change, changes.length - 1, r)}
        </p>
      ) : null}
      {rows && live ? (
        <DiffRows diff={diff!} live={live} draft={form.config} m={m} />
      ) : designChanges !== null && !(change && designChanges === 0) ? (
        <p className="mb-2 text-sm text-muted-foreground" data-testid="dapti-publish-changes">
          {designChanges === 0 ? r.designChangesNone : designChanges === 1 ? r.designChangesOne : t(r.designChangesOther, { count: designChanges })}
        </p>
      ) : null}
      <div role="group" aria-label={r.compareLabel} className="@container">
        {/* Two pictures side by side once each has room for its whole screen (a 320px phone stacks them); a lone draft keeps the width of one. */}
        <div className={live ? PICTURES_GRID : 'grid max-w-[18rem] grid-cols-1'}>
          {live ? (
            <FormThumbnail config={live} name={form.name} screen={screens.live} about={change} label={r.published} empty={r.notThereYet} m={m} locale={locale} />
          ) : null}
          <FormThumbnail config={form.config} name={form.name} screen={screens.draft} about={change} label={r.draft} empty={r.notThereAnymore} m={m} locale={locale} draft />
        </div>
      </div>
      <div className="mt-3 flex min-h-11 flex-wrap items-center justify-between gap-x-3">
        <span className="text-sm text-muted-foreground" data-testid="dapti-publish-count">
          {questionCount(count, m)}
        </span>
        {/* Its hit area is this whole block: a tap on a picture is a tap on it. */}
        {onOpen ? <OpenFormButton label={r.openForm} onClick={onOpen} className="after:absolute after:inset-0 after:rounded-xl" /> : null}
      </div>
    </div>
    </>
  );
}

/** "12 questions": what the form asks (`askedCount`). */
export const questionCount = (count: number, m: DaptiMessages) =>
  count === 1 ? m.renders.questionsOne : t(m.renders.questionsOther, { count });

/** What changed in the pictured screen, and how many other changes the draft has. */
function changeLine(change: ContentChange, more: number, r: DaptiMessages['renders']): string {
  const screenLine = change.screen && change.kind in r.contentChangeScreen ? r.contentChangeScreen[change.kind as keyof typeof r.contentChangeScreen] : null;
  const line = t(screenLine ?? r.contentChange[change.kind], { n: change.n ?? 0 });
  if (more <= 0) return line;
  return more === 1 ? t(r.contentMoreOne, { change: line }) : t(r.contentMoreOther, { change: line, count: more });
}

/** "See the form": the one way from a publish card to the form itself, a card's button like any other. */
export function OpenFormButton({ label, onClick, className }: { label: string; onClick: () => void; className?: string }) {
  return (
    <button type="button" onClick={onClick} data-testid="dapti-publish-open" className={daptiButton('secondary', className)}>
      {label}
      <i aria-hidden className="pi pi-arrow-right" style={{ fontSize: 12 }} />
    </button>
  );
}

/** The color a version's buttons are drawn in: its own, else the legacy lime a form with no colours keeps. */
function primaryOf(config: FormConfig): string {
  const vars = formDesignProps(config.branding).style as Record<string, string>;
  return vars['--pf-primary'] ?? LEGACY_PRIMARY;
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

/** The buttons' color of a form with no colours of its own: the pre-rebrand palette `public-form.css` keeps for it (`.pf.pf`). */
const LEGACY_PRIMARY = 'hsl(68 76% 61%)';

/** The words a screen is known by: its question, or the cover's headline. */
function screenText(config: FormConfig, screen: PictureScreen | null): string {
  if (screen?.kind === 'cover') return config.cover?.headline?.trim() ?? '';
  if (screen?.kind === 'ending') {
    const outcome = config.outcomes?.find((o) => o.id === screen.outcome) ?? null;
    return resolveEnding(config, outcome).headline?.trim() ?? '';
  }
  return (screen ? config.steps.find((s) => s.key === screen.key)?.question?.trim() : '') ?? '';
}

/**
 * One screen of one version of a form, in its own design, under a caption that
 * says which version it is and, when the picture is of a change, where in the
 * form. With no such screen in this version (a question the draft adds), a
 * dashed box says so.
 */
export function FormThumbnail({
  config,
  name,
  screen = firstPicture(config),
  about = null,
  label,
  empty = '',
  m,
  locale,
  draft = false,
  caption = true,
}: {
  config: FormConfig;
  name: string;
  /** The screen to draw; null when this version has none. Absent: the one a respondent meets first. */
  screen?: PictureScreen | null;
  /** The change the picture is about; null when it is only the form's first screen. */
  about?: ContentChange | null;
  label: string;
  /** What the box says when there is no screen to draw. */
  empty?: string;
  m: DaptiMessages;
  locale: Locale;
  draft?: boolean;
  /** Off where the host names the picture itself (the phone's form card). */
  caption?: boolean;
}) {
  const r = m.renders;
  const where = !about || !screen ? null : placeOf(config, screen, r);
  const question = screenText(config, screen);
  const alt = !screen
    ? `${label}: ${empty}`
    : where
      ? question
        ? t(r.thumbnailAltAt, { state: label, where, question })
        : `${label}: ${where}`
      : question
        ? t(r.thumbnailAlt, { state: label, question })
        : t(r.thumbnailAltEmpty, { state: label });

  return (
    <figure className="m-0 min-w-0" data-testid={caption ? 'dapti-publish-thumb' : undefined} data-state={draft ? 'draft' : 'published'}>
      {caption ? (
        <figcaption className="mb-1.5 flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground">
          <span aria-hidden className={cn('h-2 w-2 shrink-0 rounded-full', draft ? 'bg-signal' : 'bg-muted-foreground/60')} />
          <span className="truncate">{where ? `${label} · ${where}` : label}</span>
        </figcaption>
      ) : null}
      <div
        role="img"
        aria-label={alt}
        className={cn(
          'overflow-hidden rounded-xl border border-border transition-colors group-hover/open:border-muted-foreground/50',
          !screen && 'border-dashed',
        )}
      >
        {screen ? (
          <FormPicture config={config} name={name} screen={screen} locale={locale} />
        ) : (
          <span aria-hidden className="flex aspect-square items-center justify-center p-3 text-center text-sm text-muted-foreground">
            {empty}
          </span>
        )}
      </div>
    </figure>
  );
}

/** Where a pictured change is, in this version of the form: its question's own number here, the cover or the ending. */
function placeOf(config: FormConfig, screen: PictureScreen, r: DaptiMessages['renders']): string {
  if (screen.kind === 'cover') return r.atCover;
  if (screen.kind === 'ending') return r.atEnding;
  const i = config.steps.findIndex((s) => s.key === screen.key);
  const step = config.steps[i];
  return t(step && asksNothing(step) ? r.atScreen : r.atQuestion, { n: i + 1 });
}
