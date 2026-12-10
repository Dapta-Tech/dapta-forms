'use client';

import Link from 'next/link';
import { t } from '@quill/shared';
import type { DaptiScriptData } from '@/lib/dapti/script';
import { RECURSOS_REC_CARDS, type RecursosContext, type RecursosOffer } from '@/lib/dapti/script-recursos';
import { playbookPdfHref } from '@/lib/playbooks';
import type { DaptiMessages } from './dapti-blocks';
import { DAPTI_ACTIONS, daptiButton } from './dapti-buttons';
import { ScriptAnswer, ScriptCard, ScriptMessage } from './dapti-script-parts';

/**
 * The views of the resource hub's script (`lib/dapti/script-recursos.ts`):
 * the guide the person came for with the recommendations, and the one offer.
 * The steps after the offer are the general script's (`dapti-script.tsx`).
 */

type RecursosMessages = DaptiMessages['script']['recursos'];

/** The playbook reader in the app (the gallery's own link). */
const playbookHref = (slug: string) => `/admin/playbooks/${encodeURIComponent(slug)}`;

/** Titles as one phrase: "«a», «b» y «c»". */
export function joinTitles(titles: readonly string[], m: RecursosMessages): string {
  const quoted = titles.map((title) => `«${title}»`);
  if (quoted.length <= 1) return quoted[0] ?? '';
  return `${quoted.slice(0, -1).join(m.listSeparator)}${m.listLast}${quoted[quoted.length - 1]}`;
}

/** The greeting, with whatever is known of the person and the guide's account. */
export function recursosGreeting(ctx: Pick<RecursosContext, 'name' | 'handle'>, m: RecursosMessages): string {
  if (ctx.name && ctx.handle) return t(m.greetingNameHandle, { name: ctx.name, handle: ctx.handle });
  if (ctx.name) return t(m.greetingName, { name: ctx.name });
  if (ctx.handle) return t(m.greetingHandle, { handle: ctx.handle });
  return m.greeting;
}

/**
 * Step `guide`: the greeting, the guide (its summary) with "Open the guide"
 * and "Download the PDF", then
 * the question about the other guides; with Yes, two of them and "See all
 * playbooks". Opening and downloading never move the script.
 */
export function RecursosGuideView({
  m,
  data,
  current,
  onRecs,
  onPdf,
}: {
  m: RecursosMessages;
  data: DaptiScriptData;
  /** The step is on screen and waits for Yes or No. */
  current: boolean;
  onRecs: (yes: boolean) => void;
  onPdf: () => void;
}) {
  const ctx = data.recursos;
  if (!ctx) return null;
  const { guide, recs } = ctx;
  const answered = typeof data.recsWanted === 'boolean';
  // The PDF asked for on the landing started by itself (`useDaptiScript`): a
  // page cannot tell whether the browser let it through (in-app browsers often
  // do not), so the button becomes a notice with a large one, as in the reader.
  const autoPdf = data.pdf === 'started';
  const pdfLink = (
    // The route answers an attachment with the session: the page stays.
    <a
      href={playbookPdfHref(guide.slug, guide.locale)}
      onClick={onPdf}
      className={autoPdf ? daptiButton('primary', 'h-12 w-full shrink-0 text-base sm:w-auto') : daptiButton('secondary')}
      data-testid="dapti-recursos-pdf"
    >
      <i aria-hidden className="pi pi-download" style={{ fontSize: autoPdf ? 16 : 12 }} />
      {autoPdf ? m.pdfNoticeButton : m.downloadPdf}
    </a>
  );
  return (
    <>
      <ScriptMessage step="guide">
        <p className="text-base leading-[1.6] text-foreground" data-testid="dapti-recursos-greeting">
          {recursosGreeting(ctx, m)}
        </p>
        <ScriptCard block="guide-summary">
          <p className="font-semibold text-foreground" data-testid="dapti-recursos-guide-title">
            {guide.title}
          </p>
          <p className="mt-1 text-sm leading-[1.6] text-muted-foreground" data-testid="dapti-recursos-guide-summary">
            {guide.summary}
          </p>
          {/* Always in the card, so a screen reader hears the notice arrive. */}
          <div role="status">
            {autoPdf ? (
              <div
                data-testid="dapti-recursos-pdf-notice"
                className="mt-4 flex flex-col gap-4 rounded-2xl border border-signal/40 bg-signal/[0.06] p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <p className="text-sm leading-6 text-muted-foreground">
                  <strong className="block text-base font-semibold text-foreground">{m.pdfNoticeTitle}</strong>
                  {m.pdfNoticeBody}
                </p>
                {pdfLink}
              </div>
            ) : null}
          </div>
          <div className={DAPTI_ACTIONS}>
            <Link
              href={playbookHref(guide.slug)}
              className={daptiButton(autoPdf ? 'secondary' : 'primary')}
              data-testid="dapti-recursos-open-guide"
            >
              <i aria-hidden className="pi pi-book" style={{ fontSize: 12 }} />
              {m.openGuide}
            </Link>
            {autoPdf ? null : pdfLink}
          </div>
        </ScriptCard>
      </ScriptMessage>
      {recs.length ? (
        <ScriptMessage step="guide-recs">
          <p className="text-base leading-[1.6] text-foreground" data-testid="dapti-recursos-recs-ask">
            {t(m.recsAsk, { titles: joinTitles(recs.map((r) => r.title), m) })}
          </p>
          {current && !answered ? (
            <div className={DAPTI_ACTIONS}>
              <button type="button" onClick={() => onRecs(true)} className={daptiButton('primary')} data-testid="dapti-recursos-recs-yes">
                {m.yes}
              </button>
              <button type="button" onClick={() => onRecs(false)} className={daptiButton('secondary')} data-testid="dapti-recursos-recs-no">
                {m.no}
              </button>
            </div>
          ) : null}
        </ScriptMessage>
      ) : null}
      {answered ? <ScriptAnswer text={data.recsWanted ? m.yes : m.no} /> : null}
      {data.recsWanted && recs.length ? (
        <ScriptMessage step="guide-recs-cards">
          <p className="text-base leading-[1.6] text-foreground">{m.recsTitle}</p>
          <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="dapti-recursos-recs">
            {recs.slice(0, RECURSOS_REC_CARDS).map((rec) => (
              <li key={rec.slug} className="flex min-w-0 flex-col gap-2 rounded-2xl border border-border bg-card p-4" data-testid="dapti-recursos-rec">
                <p className="font-semibold leading-snug text-foreground">{rec.title}</p>
                <p className="line-clamp-3 text-sm leading-[1.5] text-muted-foreground">{rec.summary}</p>
                <Link href={playbookHref(rec.slug)} className={daptiButton('secondary', 'mt-auto self-start')} data-testid="dapti-recursos-rec-open">
                  {m.openRec}
                </Link>
              </li>
            ))}
          </ul>
          <div className={DAPTI_ACTIONS}>
            <Link href="/admin/playbooks" className={daptiButton('secondary')} data-testid="dapti-recursos-all-playbooks">
              {m.allPlaybooks}
            </Link>
          </div>
        </ScriptMessage>
      ) : null}
    </>
  );
}

const OFFER_COPY: Record<RecursosOffer, { text: keyof RecursosMessages; cta: keyof RecursosMessages }> = {
  leads: { text: 'offerLeads', cta: 'offerLeadsCta' },
  feedback: { text: 'offerFeedback', cta: 'offerFeedbackCta' },
};

/** Step `offer`: one form offer, a button that goes on with the general script. */
export function RecursosOfferView({
  m,
  data,
  current,
  onAccept,
  pending = false,
  pendingText,
}: {
  m: RecursosMessages;
  data: DaptiScriptData;
  current: boolean;
  onAccept: () => void;
  /** The form taken is being prepared (its demo): the button waits and says so. */
  pending?: boolean;
  pendingText?: string;
}) {
  const ctx = data.recursos;
  if (!ctx) return null;
  const copy = OFFER_COPY[ctx.offer];
  const cta = m[copy.cta];
  return (
    <>
      <ScriptMessage step="offer">
        <p className="text-base leading-[1.6] text-foreground" data-testid="dapti-recursos-offer" data-offer={ctx.offer}>
          {m[copy.text]}
        </p>
        {current && !data.offerAccepted ? (
          <div className={DAPTI_ACTIONS}>
            <button type="button" onClick={onAccept} disabled={pending} aria-busy={pending || undefined} className={daptiButton('primary')} data-testid="dapti-recursos-accept">
              <i aria-hidden className={pending ? 'pi pi-spinner pi-spin' : 'pi pi-sparkles'} style={{ fontSize: 12 }} />
              {pending && pendingText ? pendingText : cta}
            </button>
          </div>
        ) : null}
      </ScriptMessage>
      {data.offerAccepted ? <ScriptAnswer text={cta} /> : null}
    </>
  );
}
