'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { t } from '@quill/shared';
import { IS_DAPTA_BRAND } from '@/components/brand/brand';
import { ReferralLinkField } from '@/components/referral/referral-link-field';
import { cn } from '@/lib/cn';
import { connectionHref, embedSnippet, slugOfPublicUrl, type DaptiConnectKind } from '@/lib/dapti/after-publish';
import { saveBlob, svgDataUrl, svgToPngBlob } from '@/lib/download-blob';
import { QR_EXPORT_PX, qrFilename, qrSvg } from '@/lib/qr-code';
import type { ReferralLock } from '@/lib/referral-lock';
import type { DaptiMessages } from './dapti-blocks';
import { DAPTI_ACTIONS, daptiButton } from './dapti-buttons';
import { ScriptCard } from './dapti-script-parts';
import './dapti-confetti.css';

/**
 * The cards of the steps after the form is published (`dapti-script.tsx`,
 * `lib/dapti/after-publish.ts`): where it goes, the badge, the connections,
 * and the confetti of the first one. All drawn by the page: nothing here
 * sends a message to Dapti.
 */

type ScriptMessages = DaptiMessages['script'];
export type ShareVia = 'link' | 'embed' | 'qr_png' | 'qr_svg';

// --- Confetti --------------------------------------------------------------------

const COLORS = ['var(--signal)', '#f59e0b', '#3b82f6', '#ec4899', '#8b5cf6', '#10b981'];
const PIECES = 48;
/** The longest a piece takes, with its delay: then the layer leaves. */
const CONFETTI_MS = 3_200;

/**
 * A burst of paper over the page, once, then gone. A few spans and one CSS
 * animation (dapti-confetti.css), no library. The caller never draws it with
 * reduced motion; the stylesheet hides it then too.
 */
export function Confetti({ onDone }: { onDone: () => void }) {
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const timer = window.setTimeout(() => done.current(), CONFETTI_MS);
    return () => window.clearTimeout(timer);
  }, []);
  // Spread by the index, the same on every render.
  const pieces = useMemo(
    () =>
      Array.from({ length: PIECES }, (_, i) => {
        const r = (n: number) => ((i * 9301 + n * 49297) % 233280) / 233280;
        return {
          left: `${Math.round(r(1) * 100)}%`,
          background: COLORS[i % COLORS.length],
          '--delay': `${(r(2) * 0.6).toFixed(2)}s`,
          '--fall': `${(1.8 + r(3) * 0.8).toFixed(2)}s`,
          '--drift': `${Math.round((r(4) - 0.5) * 160)}px`,
          '--spin': `${Math.round(360 + r(5) * 540)}deg`,
        } as CSSProperties;
      }),
    [],
  );
  return (
    <div aria-hidden className="dapti-confetti" data-testid="dapti-confetti">
      {pieces.map((style, i) => (
        <span key={i} className="dapti-confetti__piece" style={style} />
      ))}
    </div>
  );
}

// --- Where it goes ---------------------------------------------------------------

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** The button that ends a step: "Skip" until the person used it, then "Next" (or "Done" on the last one). */
export function AfterSkip({ m, used, last = false, onSkip }: { m: ScriptMessages; used: boolean; last?: boolean; onSkip: () => void }) {
  return (
    <button type="button" onClick={onSkip} data-testid="dapti-after-skip" className={daptiButton(used ? 'primary' : 'secondary')}>
      {used ? (last ? m.after.done : m.after.next) : m.after.skip}
    </button>
  );
}

/** `autos-ejemplo` as `Autos ejemplo`. */
function titleOfSlug(slug: string): string {
  const words = slug.replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * "Where will you share it?": the link, the embed code or the QR, each
 * copied or downloaded right here, on a phone as on a desktop.
 */
export function ShareBlock({
  m,
  url,
  formName,
  onShared,
  onSkip,
}: {
  m: ScriptMessages;
  url: string;
  formName: string;
  onShared: (via: ShareVia) => void;
  onSkip: () => void;
}) {
  const a = m.after;
  const [tab, setTab] = useState<'link' | 'embed' | 'qr'>('link');
  const [used, setUsed] = useState(false);
  const [copied, setCopied] = useState<'link' | 'embed' | null>(null);
  const [failed, setFailed] = useState(false);
  const shared = (via: ShareVia) => {
    setUsed(true);
    onShared(via);
  };
  const copy = async (what: 'link' | 'embed', text: string) => {
    const ok = await copyText(text);
    setFailed(!ok);
    setCopied(ok ? what : null);
    if (ok) shared(what);
  };
  const tabs = [
    { id: 'link', label: a.tabLink, icon: 'pi-link' },
    { id: 'embed', label: a.tabEmbed, icon: 'pi-code' },
    { id: 'qr', label: a.tabQr, icon: 'pi-qrcode' },
  ] as const;
  // Copied before the form's name was read, the frame is still named: after its link, which the name made.
  const snippet = embedSnippet({ url, title: formName || titleOfSlug(slugOfPublicUrl(url)) });
  return (
    <ScriptCard block="share">
      <div role="tablist" aria-label={a.shareAsk} className="flex flex-wrap gap-2">
        {tabs.map((x) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            aria-selected={tab === x.id}
            onClick={() => {
              setTab(x.id);
              setFailed(false);
            }}
            data-testid={`dapti-after-tab-${x.id}`}
            className={daptiButton(tab === x.id ? 'primary' : 'secondary')}
          >
            <i aria-hidden className={`pi ${x.icon}`} style={{ fontSize: 12 }} />
            {x.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="mt-3 flex flex-col gap-2">
        {tab === 'link' ? (
          <div data-testid="dapti-script-published" className="flex flex-col gap-2">
            <p className="text-sm text-muted-foreground">{a.linkHint}</p>
            <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-border bg-background py-1 pl-3 pr-1">
              <span className="min-w-0 flex-1 truncate text-sm text-foreground" data-testid="dapti-script-link">
                {url}
              </span>
              <button type="button" onClick={() => void copy('link', url)} className={daptiButton('secondary', 'min-h-9 px-3')} data-testid="dapti-script-copy">
                {copied === 'link' ? m.copied : m.copyLink}
              </button>
              <a href={url} target="_blank" rel="noopener noreferrer" onClick={() => shared('link')} className={daptiButton('secondary', 'min-h-9 px-3')}>
                {m.openLink}
              </a>
            </div>
          </div>
        ) : tab === 'embed' ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-muted-foreground">{a.embedHint}</p>
            <pre
              data-testid="dapti-after-embed-code"
              tabIndex={0}
              className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-border bg-background p-3 font-mono text-xs text-foreground"
            >
              {snippet}
            </pre>
            <div>
              <button type="button" onClick={() => void copy('embed', snippet)} data-testid="dapti-after-embed-copy" className={daptiButton('secondary')}>
                <i aria-hidden className={cn('pi', copied === 'embed' ? 'pi-check' : 'pi-copy')} style={{ fontSize: 12 }} />
                {copied === 'embed' ? a.embedCopied : a.copyEmbed}
              </button>
            </div>
          </div>
        ) : (
          <QrPanel m={m} url={url} onSaved={shared} />
        )}
        {failed ? (
          <p role="alert" className="text-sm text-destructive" data-testid="dapti-after-copy-failed">
            {a.copyFailed}
          </p>
        ) : null}
      </div>
      <div className={DAPTI_ACTIONS}>
        <AfterSkip m={m} used={used} onSkip={onSkip} />
      </div>
    </ScriptCard>
  );
}

/** The QR of the public link, from the builder's own generator, saved as PNG or SVG. */
function QrPanel({ m, url, onSaved }: { m: ScriptMessages; url: string; onSaved: (via: ShareVia) => void }) {
  const a = m.after;
  // The mark in the centre only on a build that carries the product's own brand, as in the builder.
  const svg = useMemo(() => qrSvg(url, QR_EXPORT_PX, { logo: IS_DAPTA_BRAND }), [url]);
  const slug = slugOfPublicUrl(url);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const png = async () => {
    setBusy(true);
    setFailed(false);
    try {
      saveBlob(await svgToPngBlob(svg, QR_EXPORT_PX), qrFilename(slug, 'png'));
      onSaved('qr_png');
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const svgFile = () => {
    saveBlob(new Blob([svg], { type: 'image/svg+xml' }), qrFilename(slug, 'svg'));
    onSaved('qr_svg');
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">{a.qrHint}</p>
      {/* A white tile in both themes: scanners expect dark modules on a light ground. */}
      <div className="self-start rounded-lg border border-border bg-white p-2">
        <img src={svgDataUrl(svg)} alt={a.qrAlt} width={176} height={176} className="block h-44 w-44" data-testid="dapti-after-qr" />
      </div>
      {failed ? (
        <p role="alert" className="text-sm text-destructive" data-testid="dapti-after-qr-failed">
          {a.qrPngFailed}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void png()} disabled={busy} data-testid="dapti-after-qr-png" className={daptiButton('secondary')}>
          <i aria-hidden className={busy ? 'pi pi-spinner pi-spin' : 'pi pi-download'} style={{ fontSize: 12 }} />
          {a.qrDownloadPng}
        </button>
        <button type="button" onClick={svgFile} data-testid="dapti-after-qr-svg" className={daptiButton('secondary')}>
          <i aria-hidden className="pi pi-download" style={{ fontSize: 12 }} />
          {a.qrDownloadSvg}
        </button>
      </div>
    </div>
  );
}

// --- The badge -------------------------------------------------------------------

/**
 * "Remove the badge by inviting 5 friends", in full Signal Green: the
 * referral program as it is (its link, its progress and its goal), with the
 * link ready to copy on the card's own ground under the green band.
 */
export function BadgeBlock({
  m,
  lock,
  onCopied,
  onSkip,
}: {
  m: ScriptMessages;
  lock: ReferralLock;
  /** The link was copied (the clipboard took it). */
  onCopied?: () => void;
  onSkip: () => void;
}) {
  const a = m.after;
  const [used, setUsed] = useState(false);
  const shown = Math.min(lock.count, lock.goal);
  const progress = t(a.badgeProgress, { count: shown, goal: lock.goal });
  return (
    <div data-testid="dapti-block" data-script-block="badge" className="mt-3 overflow-hidden rounded-2xl border border-border bg-card first:mt-0">
      <div className="bg-signal p-4 text-signal-foreground">
        <p className="font-semibold" data-testid="dapti-after-badge-title">
          {t(a.badgeTitle, { goal: lock.goal })}
        </p>
        <p className="mt-1 text-sm">{t(a.badgeBody, { goal: lock.goal })}</p>
        <div className="mt-3 flex items-center gap-2">
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={lock.goal}
            aria-valuenow={shown}
            aria-label={progress}
            className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-signal-foreground/15"
          >
            <div className="h-full rounded-full bg-signal-foreground" style={{ width: `${Math.round((shown / Math.max(lock.goal, 1)) * 100)}%` }} />
          </div>
          <span className="shrink-0 text-xs font-semibold tabular-nums" data-testid="dapti-after-badge-progress">
            {progress}
          </span>
        </div>
      </div>
      {/* Copying counts as using the step. */}
      <div className="p-4" onClickCapture={(e) => (e.target as HTMLElement).closest('[data-testid="referral-copy"]') && setUsed(true)}>
        <ReferralLinkField
          link={lock.link}
          label={a.badgeLinkLabel}
          copy={a.badgeCopy}
          copied={a.badgeCopied}
          inputId="dapti-after-referral-link"
          surface="onboarding"
          onCopied={onCopied}
        />
        <div className={DAPTI_ACTIONS}>
          <AfterSkip m={m} used={used} onSkip={onSkip} />
        </div>
      </div>
    </div>
  );
}

// --- The connections -------------------------------------------------------------

/** CRM, email or calendar: each button opens that exact card (`connectionHref`). */
export function ConnectBlock({
  m,
  formId,
  onOpen,
  onSkip,
}: {
  m: ScriptMessages;
  formId: string;
  onOpen: (kind: DaptiConnectKind) => void;
  onSkip: () => void;
}) {
  const a = m.after;
  const [used, setUsed] = useState(false);
  const items: { kind: DaptiConnectKind; label: string; hint: string; icon: string }[] = [
    { kind: 'crm', label: a.connectCrm, hint: a.connectCrmHint, icon: 'pi-users' },
    { kind: 'email', label: a.connectEmail, hint: a.connectEmailHint, icon: 'pi-envelope' },
    { kind: 'calendar', label: a.connectCalendar, hint: a.connectCalendarHint, icon: 'pi-calendar' },
  ];
  return (
    <ScriptCard block="connect">
      <div className="grid gap-2 sm:grid-cols-3">
        {items.map((x) => (
          <a
            key={x.kind}
            href={connectionHref(x.kind, formId)}
            onClick={() => {
              setUsed(true);
              onOpen(x.kind);
            }}
            data-testid={`dapti-after-connect-${x.kind}`}
            className="flex min-h-11 items-start gap-3 rounded-xl border border-border bg-background p-3 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <i aria-hidden className={`pi ${x.icon} mt-0.5 text-foreground`} style={{ fontSize: 14 }} />
            <span className="flex min-w-0 flex-col">
              <span className="text-sm font-semibold text-foreground">{x.label}</span>
              <span className="text-xs text-muted-foreground">{x.hint}</span>
            </span>
          </a>
        ))}
      </div>
      <div className={DAPTI_ACTIONS}>
        <AfterSkip m={m} used={used} last onSkip={onSkip} />
      </div>
    </ScriptCard>
  );
}
