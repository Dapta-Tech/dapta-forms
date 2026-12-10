'use client';

import Link from 'next/link';
import { t } from '@quill/shared';
import type { DaptiScriptData } from '@/lib/dapti/script';
import { recsTopics, recsToShow, type RecursosContext, type RecursosOffer } from '@/lib/dapti/script-recursos';
import type { ScriptLine } from '@/lib/dapti/script-typing';
import { playbookPdfHref } from '@/lib/playbooks';
import type { DaptiMessages } from './dapti-blocks';
import { DAPTI_ACTIONS, daptiButton } from './dapti-buttons';
import { ScriptAnswer, ScriptCard, ScriptMessage } from './dapti-script-parts';

/**
 * The views of the resource hub's script (`lib/dapti/script-recursos.ts`):
 * the guide the person came for with the recommendations, and the one offer.
 * The steps after the offer are the general script's (`dapti-script.tsx`).
 *
 * Dapti's messages here show one after another, each after its dots
 * (`recursosLines`, `useDaptiScript`): a view draws a message only once
 * `shown` says so. The person's answers show at once.
 */

type RecursosMessages = DaptiMessages['script']['recursos'];

/** The playbook reader in the app (the gallery's own link). */
const playbookHref = (slug: string) => `/admin/playbooks/${encodeURIComponent(slug)}`;

/** Words as one phrase: "a, b y c". */
export function joinList(words: readonly string[], m: RecursosMessages): string {
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(m.listSeparator)}${m.listLast}${words[words.length - 1]}`;
}

/**
 * "I also have guides on ads and sales": the topics of the guides the cards
 * would show, never their titles (the cards after a Yes would only repeat
 * them). A script kept from before knows no topics: the question names none.
 */
export function recsAsk(ctx: Pick<RecursosContext, 'recs' | 'guide'>, m: RecursosMessages): string {
  const topics = recsTopics(recsToShow(ctx))
    .map((c) => (c in m.topics ? m.topics[c as keyof RecursosMessages['topics']] : null))
    .filter((w): w is string => Boolean(w));
  return topics.length ? t(m.recsAskTopics, { topics: joinList(topics, m) }) : m.recsAskOther;
}

const OFFER_TEXT: Record<RecursosOffer, 'offerLeads' | 'offerFeedback' | 'offerEvent' | 'offerApplications'> = {
  leads: 'offerLeads',
  feedback: 'offerFeedback',
  event: 'offerEvent',
  applications: 'offerApplications',
};

/**
 * Dapti's messages of the script so far, in order, for the dots before each
 * (`scriptTypingMs` reads the length). Keys match what the views gate on.
 */
export function recursosLines(data: DaptiScriptData, trail: readonly string[], m: RecursosMessages): ScriptLine[] {
  const ctx = data.recursos;
  if (!ctx) return [];
  const lines: ScriptLine[] = [];
  if (trail.includes('guide')) {
    lines.push({ key: 'guide', length: recursosGreeting(ctx, m).length + ctx.guide.summary.length });
    if (recsToShow(ctx).length) lines.push({ key: 'guide-recs', length: recsAsk(ctx, m).length });
    // A script kept from before Dapti wrote the recommendations still shows the two cards.
    if (data.recsWanted && !data.recsTurn && recsToShow(ctx).length) lines.push({ key: 'guide-recs-cards', length: m.recsTitle.length + 120 });
  }
  if (trail.includes('offer')) {
    lines.push({ key: 'offer', length: m[OFFER_TEXT[ctx.offer] ?? 'offerLeads'].length });
    if (data.offerDeclined) lines.push({ key: 'offer-declined', length: m.offerDeclined.length });
  }
  return lines;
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
 * and "Download the PDF", then the question about the other guides. A Yes
 * goes to Dapti as the person's own message ("Recommend me other guides",
 * the `recs` step), so it shows in the conversation, not here; a script kept
 * from before that turn shows two guide cards and "See all playbooks"
 * instead. Opening and downloading never move the script.
 */
export function RecursosGuideView({
  m,
  data,
  current,
  onRecs,
  onPdf,
  shown = () => true,
}: {
  m: RecursosMessages;
  data: DaptiScriptData;
  /** The step is on screen and waits for Yes or No. */
  current: boolean;
  onRecs: (yes: boolean) => void;
  onPdf: () => void;
  /** Whether Dapti's message of this key is out (`recursosLines`); all of them when absent. */
  shown?: (key: string) => boolean;
}) {
  const ctx = data.recursos;
  if (!ctx) return null;
  const { guide } = ctx;
  const cards = recsToShow(ctx);
  const answered = typeof data.recsWanted === 'boolean';
  // Dapti writes the recommendations: the Yes is the message the chat shows.
  const toDapti = Boolean(data.recsWanted && data.recsTurn);
  if (!shown('guide')) return null;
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
      {cards.length && shown('guide-recs') ? (
        <ScriptMessage step="guide-recs">
          <p className="text-base leading-[1.6] text-foreground" data-testid="dapti-recursos-recs-ask">
            {recsAsk(ctx, m)}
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
      {answered && cards.length && !toDapti ? <ScriptAnswer text={data.recsWanted ? m.yes : m.no} /> : null}
      {data.recsWanted && !toDapti && cards.length && shown('guide-recs-cards') ? (
        <ScriptMessage step="guide-recs-cards">
          <p className="text-base leading-[1.6] text-foreground">{m.recsTitle}</p>
          <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="dapti-recursos-recs">
            {cards.map((rec) => (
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

/**
 * Step `offer`: one form offer with "Yes, build it" (on with the demo or the
 * general script) and "No, thanks" (the script ends with Dapti's goodbye, and
 * the chat is free).
 */
export function RecursosOfferView({
  m,
  data,
  current,
  onAccept,
  onDecline,
  pending = false,
  pendingText,
  shown = () => true,
}: {
  m: RecursosMessages;
  data: DaptiScriptData;
  current: boolean;
  onAccept: () => void;
  onDecline: () => void;
  /** The form taken is being prepared (its demo): the button waits and says so. */
  pending?: boolean;
  pendingText?: string;
  /** Whether Dapti's message of this key is out (`recursosLines`); all of them when absent. */
  shown?: (key: string) => boolean;
}) {
  const ctx = data.recursos;
  if (!ctx || !shown('offer')) return null;
  const answered = data.offerAccepted || data.offerDeclined;
  return (
    <>
      <ScriptMessage step="offer">
        <p className="text-base leading-[1.6] text-foreground" data-testid="dapti-recursos-offer" data-offer={ctx.offer}>
          {m[OFFER_TEXT[ctx.offer] ?? 'offerLeads']}
        </p>
        {current && !answered ? (
          <div className={DAPTI_ACTIONS}>
            <button type="button" onClick={onAccept} disabled={pending} aria-busy={pending || undefined} className={daptiButton('primary')} data-testid="dapti-recursos-accept">
              <i aria-hidden className={pending ? 'pi pi-spinner pi-spin' : 'pi pi-sparkles'} style={{ fontSize: 12 }} />
              {pending && pendingText ? pendingText : m.offerYes}
            </button>
            <button type="button" onClick={onDecline} disabled={pending} className={daptiButton('secondary')} data-testid="dapti-recursos-decline">
              {m.offerNo}
            </button>
          </div>
        ) : null}
      </ScriptMessage>
      {data.offerAccepted ? <ScriptAnswer text={m.offerYes} /> : null}
      {data.offerDeclined ? <ScriptAnswer text={m.offerNo} /> : null}
      {data.offerDeclined && shown('offer-declined') ? (
        <ScriptMessage step="offer-declined">
          <p className="text-base leading-[1.6] text-foreground" data-testid="dapti-recursos-declined">
            {m.offerDeclined}
          </p>
        </ScriptMessage>
      ) : null}
    </>
  );
}

/** Dapti writing the script's next message: the dots of a turn. */
export function ScriptTyping({ label }: { label: string }) {
  return (
    <ScriptMessage step="typing">
      <p className="flex min-h-6 items-center gap-2.5 py-0.5 text-sm leading-6 text-muted-foreground" role="status" data-testid="dapti-script-typing">
        <span className="sr-only">{label}</span>
        <span aria-hidden className="dapti-dots inline-flex translate-y-px items-center gap-1">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current [animation-delay:200ms]" />
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current [animation-delay:400ms]" />
        </span>
      </p>
    </ScriptMessage>
  );
}
