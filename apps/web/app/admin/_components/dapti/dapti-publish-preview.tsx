'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import type { FormConfig } from '@quill/engine';
import { resolveFormLabels, t, type Locale } from '@quill/shared';
import { clientLocale } from '@/lib/client-locale';
import { formDesignProps } from '@/lib/form-design';
import { fetchPreviewForm, type DaptiPreviewForm } from '@/lib/dapti/preview-form';
import { designChangeCount, firstScreen, wasPublished } from '@/lib/dapti/publish-preview';
import type { DaptiMessages } from './dapti-blocks';

/**
 * The publish card's two pictures: the form's first screen as it is live and
 * as the draft would publish it, each in that version's own design. Read
 * through the same route the live preview uses (`GET /api/dapti/forms/<id>`),
 * with the person's own session; nothing comes from Dapti but the form id.
 * A picture, not a form: nothing in it can be focused or typed in.
 */
export function PublishPreview({ formId, m }: { formId: string; m: DaptiMessages }) {
  const [form, setForm] = useState<DaptiPreviewForm | 'loading' | null>('loading');
  useEffect(() => {
    const controller = new AbortController();
    setForm('loading');
    void fetchPreviewForm(formId, controller.signal).then((result) => {
      if (!controller.signal.aborted) setForm(result === 'gone' ? null : result);
    });
    return () => controller.abort();
  }, [formId]);

  const r = m.renders;
  if (form === 'loading') {
    // The same boxes as the pictures (the count line, two captions, two 5:4
    // screens, side by side or stacked by the same rule), so the card has its
    // final height before the form arrives and does not jump when it does.
    return (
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
    );
  }
  // Nothing to publish any more (the draft went live or was thrown away
  // elsewhere), or the form could not be read: the card stays as Dapti wrote it.
  if (!form || !form.hasDraft) return null;
  const live = wasPublished(form.liveConfig) ? form.liveConfig! : null;
  const changes = live ? designChangeCount(live, form.config) : null;
  const locale = clientLocale();
  return (
    <div className="mt-3" data-testid="dapti-publish-preview">
      {changes !== null ? (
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
function FormThumbnail({
  config,
  label,
  m,
  locale,
  draft = false,
}: {
  config: FormConfig;
  label: string;
  m: DaptiMessages;
  locale: Locale;
  draft?: boolean;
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
    <figure className="m-0 min-w-0" data-testid="dapti-publish-thumb" data-state={draft ? 'draft' : 'published'}>
      <figcaption className="mb-1.5 flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground">
        <span aria-hidden className={draft ? 'h-2 w-2 rounded-full bg-signal' : 'h-2 w-2 rounded-full bg-muted-foreground/60'} />
        {label}
      </figcaption>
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
