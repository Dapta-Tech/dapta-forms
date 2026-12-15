'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { t } from '@quill/shared';
import type { DaptiUsage } from '@/lib/dapti/chat-state';
import { meterFraction, usageFooter, type DaptiGate, type DaptiUsageLinks } from '@/lib/dapti/usage';
import type { DaptiMessages } from './dapti-blocks';

/**
 * What the person spends on Dapti, drawn in the chat: the counter under the
 * composer, the screen once the free messages of the day are used up, and the
 * one-time note about Dapti's memory. The state and the calls live in
 * `dapti-chat.tsx`; these only draw it.
 */

/** A count in the person's number format (6.840 in Spanish, 6,840 in English). */
export function formatCount(n: number, locale: string | undefined): string {
  try {
    return new Intl.NumberFormat(locale === 'es' ? 'es-CO' : locale === 'en' ? 'en-US' : undefined).format(n);
  } catch {
    return String(n);
  }
}

/** A ring that fills as the free messages are used, like a usage meter. Free messages only. */
function Donut({ fraction }: { fraction: number }) {
  const r = 7;
  const c = 2 * Math.PI * r;
  return (
    <svg aria-hidden width="18" height="18" viewBox="0 0 18 18" className="shrink-0 -rotate-90" data-testid="dapti-usage-donut" data-fraction={fraction.toFixed(2)}>
      <circle cx="9" cy="9" r={r} fill="none" strokeWidth="2.5" className="stroke-border" />
      <circle
        cx="9"
        cy="9"
        r={r}
        fill="none"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - fraction)}
        className="stroke-signal transition-[stroke-dashoffset] duration-500"
      />
    </svg>
  );
}

/**
 * "You're using your free messages: 12 of 25 today" with its ring, or, once
 * on credits, "You're using Dapta credits: 6,840 left" with a credits icon
 * (no ring: it only measures free messages, so it would sit empty) and an
 * "i" that says the credits are Dapta's. Credits are never named while free
 * messages are left. A person who is never billed (contract C5, keyed on
 * `exempt`) reads "Dapta team: not billed" or "Included in your plan", with
 * no balance and no word about credits; with no reason the chat knows,
 * nothing at all. The text is `text-foreground/80`, AA in light and dark.
 */
export function DaptiUsageMeter({ usage, m, locale }: { usage: DaptiUsage; m: DaptiMessages; locale?: string }) {
  const [info, setInfo] = useState(false);
  const infoId = useId();
  const u = m.usage;
  const footer = usageFooter(usage);
  if (footer === 'none') return null;
  const credits = footer === 'credits';
  const text =
    footer === 'not_billed'
      ? m.polish.notBilled
      : footer === 'included'
        ? m.polish.includedInPlan
        : credits
          ? usage.balance === null
            ? u.creditsNoBalance
            : t(u.credits, { balance: formatCount(usage.balance, locale) })
          : t(u.free, { used: formatCount(usage.freeUsed, locale), limit: formatCount(usage.freeLimit, locale) });
  return (
    <div
      className="relative flex min-w-0 items-center gap-2 text-xs text-foreground/80"
      data-testid="dapti-usage"
      data-mode={usage.mode}
      data-footer={footer}
    >
      {footer === 'free' ? (
        <Donut fraction={meterFraction(usage)} />
      ) : credits ? (
        <i aria-hidden data-testid="dapti-usage-credits-icon" className="pi pi-wallet shrink-0" style={{ fontSize: 13 }} />
      ) : (
        <i aria-hidden data-testid="dapti-usage-exempt-icon" className="pi pi-check-circle shrink-0" style={{ fontSize: 13 }} />
      )}
      <span className="min-w-0" data-testid="dapti-usage-text">
        {text}
      </span>
      {credits ? (
        <>
          <button
            type="button"
            onClick={() => setInfo((v) => !v)}
            aria-label={u.creditsInfoLabel}
            aria-expanded={info}
            aria-controls={infoId}
            title={u.creditsInfo}
            data-testid="dapti-usage-info"
            // A phone: a 44x44 hit area around the same 24 px drawing; the
            // negative margin keeps the line as it was.
            className="group -m-2.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground/80 hover:text-foreground md:m-0 md:h-6 md:w-6"
          >
            <span aria-hidden className="flex h-6 w-6 items-center justify-center rounded-full group-hover:bg-accent">
              <i className="pi pi-info-circle" style={{ fontSize: 12 }} />
            </span>
          </button>
          {info ? (
            <p
              id={infoId}
              role="note"
              data-testid="dapti-usage-info-text"
              className="absolute bottom-full left-0 z-10 mb-2 max-w-[280px] rounded-xl border border-border bg-popover px-3 py-2 text-xs text-foreground shadow-md"
            >
              {u.creditsInfo}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

const PRIMARY = 'inline-flex min-h-10 w-full items-center justify-center rounded-full bg-primary px-4 py-2 text-center text-sm font-semibold text-primary-foreground disabled:opacity-60 sm:w-auto';
const SECONDARY =
  'inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-full border border-border px-4 py-2 text-center text-sm font-semibold text-foreground enabled:hover:bg-accent hover:bg-accent disabled:opacity-60 sm:w-auto';

/**
 * The screen a turn ends on when it did not run:
 *  - free messages used up, credits available: [Continue with my Dapta credits]
 *    (asks for the yes once), [What is Dapta?] (two extra turns, once a day),
 *    [Continue in Claude] [Continue in ChatGPT];
 *  - used up and no credits: "come back tomorrow", Claude and ChatGPT;
 *  - credits could not be charged: try again, Claude and ChatGPT.
 *
 * Language: the screen is chrome, so it follows the admin UI locale like the
 * rest of the dashboard, not the language of the person's last message. A
 * person who writes to Dapti in Spanish with the admin in English reads it in
 * English; Dapti's own answers follow the conversation. Decided on purpose:
 * one rule for every screen of the app, and no guess from a short message.
 */
export function DaptiLimitScreen({
  gate,
  m,
  locale,
  links,
  showWhatIsDapta,
  whatIsDaptaNote = null,
  busy,
  consentFailed,
  onUseCredits,
  onWhatIsDapta,
  onRetry,
}: {
  gate: DaptiGate;
  m: DaptiMessages;
  locale?: string;
  links: DaptiUsageLinks;
  showWhatIsDapta: boolean;
  /**
   * What became of "What is Dapta?" when it gave no extra turns: `used`, they
   * were already taken today; `failed`, Dapti did not answer (the button stays).
   */
  whatIsDaptaNote?: 'used' | 'failed' | null;
  busy: boolean;
  consentFailed: boolean;
  onUseCredits: () => void;
  onWhatIsDapta: () => void;
  onRetry: () => void;
}) {
  const u = m.usage;
  const limit = gate.kind === 'paywall_unavailable' ? null : gate.freeLimit;
  const title =
    gate.kind === 'paywall_unavailable'
      ? u.paywallUnavailable
      : limit === null
        ? m.limit
        : t(gate.kind === 'optin' ? u.capTitle : u.capTitleNoCredits, { limit: formatCount(limit, locale) });
  const body = gate.kind === 'optin' ? u.capBody : u.capBodyNoCredits;
  const external = (href: string) => (/^https?:\/\//.test(href) ? { target: '_blank', rel: 'noopener noreferrer' } : {});
  return (
    <div
      role="status"
      data-testid="dapti-limit-screen"
      data-gate={gate.kind}
      className="w-full rounded-2xl border border-border bg-background p-4 sm:p-5"
    >
      <p className="font-semibold text-foreground" data-testid="dapti-limit-title">
        {title}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">{body}</p>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {gate.kind === 'optin' ? (
          <button type="button" onClick={onUseCredits} disabled={busy} className={PRIMARY} data-testid="dapti-use-credits">
            {gate.balance === null ? u.useCreditsNoBalance : t(u.useCredits, { balance: formatCount(gate.balance, locale) })}
          </button>
        ) : null}
        {gate.kind === 'paywall_unavailable' ? (
          <button type="button" onClick={onRetry} disabled={busy} className={PRIMARY} data-testid="dapti-limit-retry">
            {m.retry}
          </button>
        ) : null}
        {showWhatIsDapta ? (
          <button type="button" onClick={onWhatIsDapta} disabled={busy} className={SECONDARY} data-testid="dapti-what-is-dapta">
            {u.whatIsDapta}
          </button>
        ) : null}
        <a href={links.claude} {...external(links.claude)} className={SECONDARY} data-testid="dapti-continue-claude">
          {u.continueClaude}
        </a>
        <a href={links.chatgpt} {...external(links.chatgpt)} className={SECONDARY} data-testid="dapti-continue-chatgpt">
          {u.continueChatgpt}
        </a>
      </div>
      {whatIsDaptaNote ? (
        <p className="mt-3 text-sm text-muted-foreground" role="alert" data-testid="dapti-what-is-dapta-note" data-note={whatIsDaptaNote}>
          {whatIsDaptaNote === 'used' ? u.whatIsDaptaUsed : u.whatIsDaptaFailed}
        </p>
      ) : null}
      {consentFailed ? (
        <p className="mt-3 text-sm text-muted-foreground" role="alert" data-testid="dapti-consent-failed">
          {u.consentFailed}
        </p>
      ) : null}
    </div>
  );
}

/** Long enough to read the two lines it takes on a phone. */
export const MEMORY_NOTICE_MS = 5000;
const MEMORY_NOTICE_FADE_MS = 300;

/**
 * One line, once per person: what Dapti remembers, and where to see it. It
 * leaves by itself, and waits while someone is pointing at it, on its link, or
 * has a dialog over it.
 */
export function DaptiMemoryNotice({ m, href, onGone }: { m: DaptiMessages; href: string | null; onGone: () => void }) {
  const [held, setHeld] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => {
    if (held) return;
    let timer = 0;
    const count = () => {
      timer = window.setTimeout(() => {
        // Behind an announcement or on another browser tab nobody read it: count again.
        if (document.hidden || document.querySelector('[aria-modal="true"], dialog[open]')) return count();
        setLeaving(true);
        timer = window.setTimeout(() => gone.current(), MEMORY_NOTICE_FADE_MS);
      }, MEMORY_NOTICE_MS);
    };
    count();
    return () => {
      window.clearTimeout(timer);
      setLeaving(false);
    };
  }, [held]);
  return (
    <p
      className={`flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground transition-opacity duration-300 motion-reduce:transition-none ${leaving ? 'opacity-0' : ''}`}
      data-testid="dapti-memory-notice"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <i aria-hidden className="pi pi-bookmark" style={{ fontSize: 11 }} />
      <span>{m.usage.memory}</span>
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className="font-semibold text-foreground underline underline-offset-2">
          {m.usage.memoryLink}
        </a>
      ) : null}
    </p>
  );
}
