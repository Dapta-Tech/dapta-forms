'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { t, type FormsMessages } from '@quill/shared';
import { cn } from '@/lib/cn';
import { historyStamp } from '@/lib/dapti/history-time';
import { daptiFetch } from '@/lib/dapti/workspace-pin';
import { PRIVATE } from '@/lib/replay-privacy';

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
 * first. Opening one resumes it in the chat.
 *
 * Read when the panel opens, and again while it is open: when the chat's
 * conversation changes (a first answer names it) and at the end of each turn
 * (`refreshKey`), so a conversation started a minute ago shows up without
 * closing the panel. The rows already drawn stay while it reads.
 *
 * Each row says when it was last used in the workspace zone: the time for
 * today and yesterday, the date before that.
 *
 * It floats over the chat instead of pushing it down: a popover under its
 * button on a desktop, a sheet from the bottom of the screen on a phone.
 * Escape, a click outside it (`anchor` holds the button and the panel) and
 * its close button close it.
 */
export function DaptiHistory({
  m,
  locale,
  timeZone,
  currentId,
  refreshKey = 0,
  anchor,
  onClose,
  onOpen,
}: {
  m: HomeMessages;
  locale: string;
  /** The workspace's zone, as every other date of the dashboard. */
  timeZone: string;
  /** The conversation the chat holds now, marked in the list. */
  currentId: string | null;
  /** Goes up when a turn ends: the list is read again. */
  refreshKey?: number;
  /** The element that holds the panel and its button: a click inside it is not "outside". */
  anchor?: RefObject<HTMLElement | null>;
  onClose?: () => void;
  onOpen: (conversationId: string) => void;
}) {
  const [rows, setRows] = useState<DaptiHistoryRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const panel = useRef<HTMLDivElement | null>(null);
  /** Rows were drawn once: a later failed read leaves them on screen. */
  const loaded = useRef(false);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const controller = new AbortController();
    daptiFetch(DAPTI_CONVERSATIONS_PATH, { cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { conversations?: DaptiHistoryRow[] };
        if (controller.signal.aborted) return;
        loaded.current = true;
        setRows(Array.isArray(body.conversations) ? body.conversations : []);
        setFailed(false);
      })
      .catch(() => {
        // A later read that fails keeps the rows already drawn.
        if (!controller.signal.aborted && !loaded.current) setFailed(true);
      });
    return () => controller.abort();
  }, [currentId, refreshKey]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current?.();
    };
    const onDown = (e: MouseEvent) => {
      const inside = (anchor?.current ?? panel.current)?.contains(e.target as Node);
      if (!inside) close.current?.();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [anchor]);

  const now = Date.now();
  const when = (at: number) => {
    const stamp = historyStamp(at, now, { locale, timeZone });
    return stamp.kind === 'today' ? stamp.time : stamp.kind === 'yesterday' ? t(m.rows.yesterday, { time: stamp.time }) : stamp.date;
  };

  return (
    <>
      {/* A phone: the page dims behind the sheet; a tap on it closes. */}
      <div aria-hidden className="fixed inset-0 z-30 bg-foreground/20 md:hidden" onClick={() => onClose?.()} />
      <div
        ref={panel}
        role="dialog"
        tabIndex={-1}
        aria-label={m.historyTitle}
        data-testid="dapti-history"
        className={cn(
          'z-40 flex flex-col border border-border bg-card p-2 shadow-lg outline-none',
          // A phone: a sheet from the bottom, above the docked composer.
          'fixed inset-x-0 bottom-0 max-h-[70dvh] rounded-t-2xl pb-[max(0.5rem,env(safe-area-inset-bottom))]',
          // A desktop: a popover under the button, over the chat.
          'md:absolute md:inset-x-auto md:bottom-auto md:right-0 md:top-full md:mt-2 md:max-h-none md:w-[min(26rem,calc(100vw-2rem))] md:rounded-2xl md:pb-2',
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="px-2 pb-1 pt-1 text-sm font-semibold text-foreground">{m.historyTitle}</h3>
          <button
            type="button"
            onClick={() => onClose?.()}
            aria-label={m.rows.close}
            data-testid="dapti-history-close"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground md:h-8 md:w-8"
          >
            <i aria-hidden className="pi pi-times" style={{ fontSize: 12 }} />
          </button>
        </div>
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
          <ul className="flex min-h-0 flex-col overflow-y-auto md:max-h-72">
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
                    <span className={`${PRIVATE} min-w-0 truncate text-sm text-foreground`}>{row.title ?? m.untitled}</span>
                    <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                      {current ? <span className="font-medium text-foreground">{m.current}</span> : null}
                      {row.updatedAt ? (
                        <span data-testid="dapti-history-when" className="tabular-nums">
                          {when(row.updatedAt)}
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}
