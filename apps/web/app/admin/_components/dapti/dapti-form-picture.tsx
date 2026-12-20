'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { isMultiSelect, publicTitle, resolveEnding, resolveFormLogos, type FormConfig, type FormStep } from '@quill/engine';
import { getMessages, resolveFormLabels, type Locale } from '@quill/shared';
import { DoneScreen, PhaseShell } from '@/app/[accountCode]/[handle]/[slug]/renderer-shared';
import { FormLogo } from '@/components/public/form-logo';
import { RevealScreen, revealShellProps } from '@/components/public/reveal-screen';
import { StepInput } from '@/components/public/step-input';
import { StepDescription } from '@/components/public/rich-text';
import { pictureSteps, type PictureScreen } from '@/lib/dapti/form-change';
import { formDesignProps } from '@/lib/form-design';
import '@/app/[accountCode]/[handle]/[slug]/public-form.css';
import './dapti-form-picture.css';

/** The side of the square a screen is laid out on, in the form's own pixels. */
const SIDE = 360;
/** How much larger the square may get for a long screen to fit, before it is cut at the bottom. */
const ROOMS = [1, 1.15, 1.3, 1.5];

const noop = () => {};
const noUpload = async () => ({ ok: false, message: '' }) as const;

/**
 * One screen of a form as a still picture: the cover, a question (with the
 * others of its screen) or the ending. Drawn with the parts the public form is
 * made of (`StepInput`, `RevealScreen`, `DoneScreen`, its stylesheet), so a
 * question type looks here as it does there, today and after it changes. The
 * one thing drawn apart is a scheduler's calendar, which is another site.
 *
 * `inert`: nothing in it is clicked, focused, typed in or read aloud; the host
 * names the picture. Default export: the card loads it when it has a form to
 * draw (`FormThumbnail`), so the chat does not carry the public form.
 */
export default function FormPicture({
  config,
  name,
  screen,
  locale,
}: {
  config: FormConfig;
  /** The form's name in the dashboard, for a cover that has no headline. */
  name: string;
  screen: PictureScreen;
  locale: Locale;
}) {
  const box = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const zoom = () => {
      if (el.offsetWidth > 0) el.style.setProperty('--pic-zoom', String(el.offsetWidth / SIDE));
    };
    const fit = () => {
      const main = el.querySelector('.pf__main');
      for (const room of ROOMS) {
        el.style.setProperty('--pic-room', String(room));
        if (!main || main.scrollHeight <= main.clientHeight + 1) return;
      }
    };
    zoom();
    fit();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(zoom);
    observer?.observe(el);
    // A logo, an option's image or the form's typeface arrives later, at its own size.
    el.addEventListener('load', fit, true);
    let gone = false;
    void document.fonts?.ready?.then(() => {
      if (!gone) fit();
    });
    return () => {
      gone = true;
      observer?.disconnect();
      el.removeEventListener('load', fit, true);
    };
  }, [config, screen]);

  return (
    <div ref={box} className="pf-pic" inert aria-hidden="true">
      <div className="pf-pic__stage">
        <Screen config={config} name={name} screen={screen} lang={config.language ?? locale} />
      </div>
    </div>
  );
}

function Screen({ config, name, screen, lang }: { config: FormConfig; name: string; screen: PictureScreen; lang: Locale }) {
  const m = getMessages(lang).renderer;
  const labels = resolveFormLabels(config, lang);
  const design = formDesignProps(config.branding);
  const logos = resolveFormLogos(config);
  const title = publicTitle(config, name);

  if (screen.kind === 'ending') {
    const outcome = config.outcomes?.find((o) => o.id === screen.outcome) ?? null;
    return (
      <DoneScreen ending={resolveEnding(config, outcome)} answers={{}} m={m} accountCode="" cover={config.cover} design={design} showAttribution={false} />
    );
  }
  if (screen.kind === 'cover') {
    const cover = config.cover ?? {};
    return (
      <PhaseShell className="pf pf--cover" design={design} cover={config.cover} isCover>
        <div className="pf-pic__body pf-pic__body--cover">
          <FormLogo key={logos.cover} src={logos.cover} name={title} fallback="none" />
          <div className="pf__cover-content">
            {cover.eyebrow || cover.badge ? <p className="pf__badge">{cover.eyebrow ?? cover.badge}</p> : null}
            <p className="pf__title">{cover.headline ?? title}</p>
            {cover.subheadline ? <p className="pf__subheadline">{cover.subheadline}</p> : null}
          </div>
          <Button>{labels.start}</Button>
        </div>
      </PhaseShell>
    );
  }

  const steps = pictureSteps(config, screen.key);
  // One page reads every question from the left, whatever the alignment.
  const page = config.layout === 'vertical' ? { ...design, attrs: { ...design.attrs, 'data-pf-align': 'left' } } : design;
  const step = steps[0];
  if (!step) return null;
  if (step.type === 'reveal') {
    return (
      <PhaseShell className="pf pf--reveal" design={design} cover={config.cover} {...revealShellProps(step.reveal)}>
        <div className="pf-pic__body">
          <RevealScreen
            reveal={step.reveal ?? { enabled: true }}
            answers={{}}
            messages={{
              headline: m.revealHeadline,
              subtitle: m.revealSubtitle,
              versusYou: m.revealVersusYou,
              versusMatch: m.revealVersusMatch,
              versusStatus: m.revealVersusStatus,
            }}
            logo={logos.form}
            name={title}
          />
        </div>
      </PhaseShell>
    );
  }

  const last = steps[steps.length - 1]!;
  const isLast = config.steps[config.steps.length - 1]?.key === last.key;
  // One pick (and a booking) moves on by itself: the form shows no button there.
  const alone = steps.length === 1 && config.layout !== 'vertical';
  const movesOn = alone && (step.type === 'dropdown' || step.type === 'scheduler' || (step.type === 'multiple_choice' && !isMultiSelect(step)));
  return (
    <PhaseShell className="pf" design={page} cover={config.cover}>
      <div className="pf-pic__body">
        <FormLogo key={logos.form} src={logos.form} name={title} fallback="none" />
        <div className="pf-s" data-pf-screen-size={steps.length}>
          {steps.map((s) => (
            <Question key={s.key} step={s} lang={lang} />
          ))}
        </div>
        {movesOn ? null : <Button>{last.buttonText?.trim() || (isLast ? labels.submit : labels.next)}</Button>}
      </div>
    </PhaseShell>
  );
}

/** A button of the form as a span: the picture sits among the card's own buttons, and is none of them. */
function Button({ children }: { children: ReactNode }) {
  return <span className="pf__btn pf__btn--inline">{children}</span>;
}

/** Days with a time free in the drawn calendar, and the one picked. */
const FREE = new Set([3, 4, 8, 9, 10, 15, 17, 18]);
const PICKED = 10;

/** A question and its field, as a screen of the public form draws them. */
function Question({ step, lang }: { step: FormStep; lang: Locale }) {
  const m = getMessages(lang).renderer;
  return (
    <div className={step.type === 'message' ? 'pf-s__member pf-s__member--message' : 'pf-s__member'}>
      {/* A checkbox's text sits beside its box (`StepInput` paints it). */}
      {step.type === 'checkbox' ? null : (
        <div className="pf__question-wrap">
          <p className="pf__question">{step.question ?? step.key}</p>
          {step.type !== 'message' ? <StepDescription step={step} className="pf__helper" zoomLabel={m.imageZoom} /> : null}
        </div>
      )}
      <div className="pf__fields">
        {step.type === 'scheduler' ? (
          <div className="pf-pic__calendar">
            {Array.from({ length: 21 }, (_, i) => (
              <i key={i} data-free={FREE.has(i) ? '' : undefined} data-picked={i === PICKED ? '' : undefined} />
            ))}
          </div>
        ) : (
          <StepInput
            step={step}
            value={undefined}
            answers={{}}
            onChange={noop}
            onFieldChange={noop}
            onSelect={noop}
            dropdownPlaceholder={m.dropdownPlaceholder}
            dropdownEmpty={m.dropdownEmpty}
            locale={lang}
            autoFocus={false}
            phoneAutoFocus={false}
            onRequestUpload={noUpload}
          />
        )}
      </div>
    </div>
  );
}
