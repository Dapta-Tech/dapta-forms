'use client';

import { t } from '@quill/shared';
import type { DaptiBlock } from '@/lib/dapti/dcb';
import { deltaRises, rowSummary, submissionsPath } from '@/lib/dapti/dcb-data';
import { cn } from '@/lib/cn';
import { clientLocale } from '@/lib/client-locale';
import type { DaptiMessages } from './dapti-blocks';

/**
 * The bodies of the two data cards (`dcb-metrics`, `dcb-responses`), drawn
 * inside the chat's card frame by `DaptiBlockView`. Every value is printed as
 * text; the only links are built here from ids.
 */

const PILL =
  'inline-flex min-h-11 items-center gap-2 rounded-full border border-border px-4 text-sm font-semibold text-foreground enabled:hover:bg-accent disabled:opacity-60';

/** One column per figure up to three; four sit two by two until the card is wide. */
const FIGURE_COLUMNS = ['grid-cols-1', 'grid-cols-2', 'grid-cols-3', 'grid-cols-2 @lg:grid-cols-4'];

/** A count grouped the way the person reads numbers (1.240, 1,240). */
function formatCount(n: number): string {
  return new Intl.NumberFormat(clientLocale()).format(n);
}

/** A delta's first word (its signed number) never breaks; the rest wraps between words. */
function Delta({ text }: { text: string }) {
  const space = text.search(/\s/);
  if (space < 0) return <>{text}</>;
  return (
    <>
      <span className="whitespace-nowrap">{text.slice(0, space)}</span>
      {text.slice(space)}
    </>
  );
}

export function MetricsBody({
  block,
  m,
  onSend,
  disabled,
}: {
  block: Extract<DaptiBlock, { type: 'dcb-metrics' }>;
  m: DaptiMessages;
  onSend: (text: string) => void;
  disabled: boolean;
}) {
  const top = Math.max(0, ...block.bars.map((b) => b.amount));
  return (
    <div role="group" aria-label={block.title || m.renders.metricsLabel} className="@container" data-testid="dapti-metrics">
      {block.title ? <p className="mb-3 font-semibold text-foreground [overflow-wrap:anywhere]">{block.title}</p> : null}
      {block.figures.length ? (
        <dl className={cn('grid gap-2', FIGURE_COLUMNS[block.figures.length - 1])} data-testid="dapti-metrics-figures">
          {block.figures.map((f, i) => (
            <div key={i} className="flex min-w-0 flex-col rounded-xl bg-muted px-3 py-2.5">
              <dt className="order-2 text-[13px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">
                {f.label}
                {f.delta ? (
                  // Its own line, so a long one ("+12 vs. ayer") wraps inside the
                  // figure, between words only: the sign stays with its number.
                  <span
                    className={cn(
                      'block font-semibold',
                      !/\s/.test(f.delta) && 'whitespace-nowrap',
                      deltaRises(f.delta) ? 'text-signal-ink' : 'text-muted-foreground',
                    )}
                  >
                    <Delta text={f.delta} />
                  </span>
                ) : null}
              </dt>
              <dd className="order-1 text-xl font-bold leading-tight tabular-nums text-foreground [overflow-wrap:anywhere] @sm:text-2xl">
                {f.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {block.bars.length ? (
        <ol
          aria-label={m.renders.rankingLabel}
          className={cn('flex flex-col gap-2.5', block.figures.length && 'mt-4')}
          data-testid="dapti-metrics-bars"
        >
          {block.bars.map((b, i) => (
            <li key={i} className="min-w-0 text-sm">
              <div className="mb-1 flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-foreground" title={b.label}>
                  {b.label}
                </span>
                <span className="shrink-0 tabular-nums text-foreground">{b.value}</span>
              </div>
              <div aria-hidden className="h-2.5 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-signal"
                  style={{ width: `${top > 0 && b.amount > 0 ? Math.max(2, (b.amount / top) * 100) : 0}%` }}
                />
              </div>
            </li>
          ))}
        </ol>
      ) : null}
      {block.note ? <p className="mt-3 text-[13px] text-muted-foreground [overflow-wrap:anywhere]">{block.note}</p> : null}
      {block.actions.length ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {block.actions.map((a, i) => (
            <button
              key={i}
              type="button"
              disabled={disabled}
              onClick={() => onSend(a.prompt)}
              // What the button sends, before it is sent.
              title={a.prompt}
              data-testid="dapti-metrics-action"
              className={PILL}
            >
              {a.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function ResponsesBody({ block, m }: { block: Extract<DaptiBlock, { type: 'dcb-responses' }>; m: DaptiMessages }) {
  const r = m.renders;
  const partial = block.total !== null && block.total > block.rows.length;
  return (
    <div data-testid="dapti-responses">
      {block.title ? <p className="mb-1 font-semibold text-foreground [overflow-wrap:anywhere]">{block.title}</p> : null}
      <ul aria-label={block.title || r.responsesLabel} className="flex flex-col gap-2">
        {block.rows.map((row, i) => {
          const summary = rowSummary(row);
          const line = [row.time, summary].filter(Boolean).join(' · ');
          return (
            <li key={row.responseId}>
              {/* The first row opens by default; each opens and closes on its own. */}
              <details open={i === 0} className="group rounded-xl border border-border bg-background" data-testid="dapti-response-row">
                <summary className="grid min-h-11 cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl px-3 py-2.5 [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-foreground">{row.name}</span>
                    {line ? <span className="block truncate text-sm text-muted-foreground">{line}</span> : null}
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    {row.score ? (
                      <span
                        className="rounded-full bg-signal/15 px-2.5 py-1 text-[13px] font-bold tabular-nums text-signal-ink"
                        data-testid="dapti-response-score"
                      >
                        {/* A plain span cannot carry a name: the number is shown, the words are read. */}
                        <span aria-hidden>{row.score}</span>
                        <span className="sr-only">{t(r.score, { score: row.score })}</span>
                      </span>
                    ) : null}
                    <i aria-hidden className="pi pi-chevron-down text-muted-foreground transition-transform group-open:rotate-180" style={{ fontSize: 12 }} />
                  </span>
                </summary>
                <div className="border-t border-border px-3 pb-3 pt-2.5">
                  {row.answers.length ? (
                    <dl className="flex flex-col gap-2.5">
                      {row.answers.map((a, j) => (
                        <div key={j} className="min-w-0">
                          <dt className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">{a.label}</dt>
                          <dd className="whitespace-pre-wrap text-sm text-foreground [overflow-wrap:anywhere]">{a.value}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                  <a
                    href={submissionsPath(block.formId, row.responseId)}
                    data-testid="dapti-response-open"
                    className="mt-2 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-signal-ink underline decoration-signal-ink/40 underline-offset-2 hover:decoration-signal-ink"
                  >
                    {r.responseOpen}
                    <i aria-hidden className="pi pi-arrow-right" style={{ fontSize: 12 }} />
                  </a>
                </div>
              </details>
            </li>
          );
        })}
      </ul>
      {partial ? (
        <p className="mt-3 text-[13px] text-muted-foreground" data-testid="dapti-responses-count">
          {t(r.responsesCount, { shown: formatCount(block.rows.length), total: formatCount(block.total!) })}
        </p>
      ) : null}
      <a href={submissionsPath(block.formId)} data-testid="dapti-responses-all" className={cn(PILL, 'mt-3')}>
        {r.responsesAll}
        <i aria-hidden className="pi pi-arrow-right" style={{ fontSize: 12 }} />
      </a>
    </div>
  );
}
