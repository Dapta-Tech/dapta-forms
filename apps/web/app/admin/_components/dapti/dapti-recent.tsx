'use client';

import { useEffect, useState } from 'react';
import { t, type FormsMessages } from '@quill/shared';
import { historyStamp } from '@/lib/dapti/history-time';
import { daptiFetch } from '@/lib/dapti/workspace-pin';
import { PRIVATE } from '@/lib/replay-privacy';
import { DAPTI_CONVERSATIONS_PATH, type DaptiHistoryRow } from './dapti-history';

type HomeMessages = FormsMessages['admin']['home']['daptiHome'];
type StartMessages = FormsMessages['admin']['home']['daptiStart'];

/** How many conversations the empty home lists. */
export const RECENT_CONVERSATIONS = 4;

/**
 * The last few conversations with Dapti, under the empty chat of the home:
 * the same list the Conversations panel reads (`/api/dapti/conversations`),
 * newest first. A row opens its conversation; "View all" opens the panel.
 *
 * Quiet on purpose: while it reads, when it fails and when there is nothing
 * yet, it draws nothing, so a new workspace sees the chat alone.
 */
export function DaptiRecent({
  m,
  start,
  locale,
  timeZone,
  onOpen,
  onViewAll,
}: {
  m: HomeMessages;
  start: StartMessages;
  locale: string;
  timeZone: string;
  onOpen: (conversationId: string) => void;
  onViewAll: () => void;
}) {
  const [rows, setRows] = useState<DaptiHistoryRow[] | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    daptiFetch(DAPTI_CONVERSATIONS_PATH, { cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { conversations?: DaptiHistoryRow[] };
        if (!controller.signal.aborted) setRows(Array.isArray(body.conversations) ? body.conversations : []);
      })
      .catch(() => {
        if (!controller.signal.aborted) setRows([]);
      });
    return () => controller.abort();
  }, []);

  if (!rows?.length) return null;
  const now = Date.now();
  const when = (at: number) => {
    const stamp = historyStamp(at, now, { locale, timeZone });
    return stamp.kind === 'today' ? stamp.time : stamp.kind === 'yesterday' ? t(m.rows.yesterday, { time: stamp.time }) : stamp.date;
  };

  return (
    <section aria-labelledby="dapti-recent-title" data-testid="dapti-recent" className="flex flex-col">
      <div className="flex items-center justify-between gap-3 pb-1">
        <h2 id="dapti-recent-title" className="text-sm font-medium text-muted-foreground">
          {start.recentTitle}
        </h2>
        <button
          type="button"
          onClick={onViewAll}
          data-testid="dapti-recent-all"
          className="inline-flex min-h-11 items-center rounded-full px-3 text-sm font-medium text-foreground hover:bg-accent lg:min-h-8"
        >
          {start.viewAll}
        </button>
      </div>
      <ul className="flex flex-col">
        {rows.slice(0, RECENT_CONVERSATIONS).map((row) => (
          <li key={row.conversationId} className="border-t border-border">
            <button
              type="button"
              data-testid="dapti-recent-row"
              data-conversation-id={row.conversationId}
              onClick={() => onOpen(row.conversationId)}
              className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-2 py-2.5 text-left transition-colors hover:bg-accent"
            >
              <span className={`${PRIVATE} min-w-0 truncate text-sm text-foreground`}>{row.title ?? m.untitled}</span>
              {row.updatedAt ? (
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{when(row.updatedAt)}</span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
