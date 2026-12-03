'use client';

import { useEffect, useState } from 'react';
import { formatDate, type FormsMessages } from '@quill/shared';
import { cn } from '@/lib/cn';
import { daptiFetch } from '@/lib/dapti/workspace-pin';

type HomeMessages = FormsMessages['admin']['home']['daptiHome'];

/** Where the browser reads the history (the server adds the token and the surface key). */
export const DAPTI_CONVERSATIONS_PATH = '/api/dapti/conversations';

/** One conversation of the history, as `/api/dapti/conversations` answers it. */
export interface DaptiHistoryRow {
  conversationId: string;
  title: string | null;
  updatedAt: number | null;
}

/**
 * The person's conversations with Dapti that were born in dForms, newest
 * first. Opening one resumes it in the chat. Read when the panel opens, so a
 * conversation started a minute ago is in it.
 */
export function DaptiHistory({
  m,
  locale,
  timeZone,
  currentId,
  onOpen,
}: {
  m: HomeMessages;
  locale: string;
  /** The workspace's zone, as every other date of the dashboard. */
  timeZone: string;
  /** The conversation the chat holds now, marked in the list. */
  currentId: string | null;
  onOpen: (conversationId: string) => void;
}) {
  const [rows, setRows] = useState<DaptiHistoryRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    daptiFetch(DAPTI_CONVERSATIONS_PATH, { cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { conversations?: DaptiHistoryRow[] };
        setRows(Array.isArray(body.conversations) ? body.conversations : []);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, []);

  return (
    <div data-testid="dapti-history" className="rounded-2xl border border-border bg-card p-2">
      <h3 className="px-2 pb-1 pt-1 text-sm font-semibold text-foreground">{m.historyTitle}</h3>
      {failed ? (
        <p className="px-2 py-3 text-sm text-muted-foreground" role="alert">
          {m.historyError}
        </p>
      ) : rows === null ? (
        <p className="px-2 py-3 text-sm text-muted-foreground" aria-busy>
          {m.historyLoading}
        </p>
      ) : rows.length === 0 ? (
        <p className="px-2 py-3 text-sm text-muted-foreground" data-testid="dapti-history-empty">
          {m.historyEmpty}
        </p>
      ) : (
        <ul className="flex max-h-72 flex-col overflow-y-auto">
          {rows.map((row) => {
            const current = row.conversationId === currentId;
            return (
              <li key={row.conversationId}>
                <button
                  type="button"
                  data-testid="dapti-history-row"
                  data-conversation-id={row.conversationId}
                  aria-current={current || undefined}
                  onClick={() => onOpen(row.conversationId)}
                  className={cn(
                    'flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-accent',
                    current && 'bg-muted',
                  )}
                >
                  <span className="min-w-0 truncate text-sm text-foreground">{row.title ?? m.untitled}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {current ? m.current : row.updatedAt ? formatDate(row.updatedAt, { locale, timeZone }) : ''}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
