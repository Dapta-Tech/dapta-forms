'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { t } from '@quill/shared';
import {
  answerAfter,
  applyDaptiEvent,
  daptiEventMeta,
  settleMessage,
  type DaptiChatMessage,
  type DaptiUsage,
} from '@/lib/dapti/chat-state';
import { splitDaptiSegments } from '@/lib/dapti/dcb';
import { readSseStream, type DaptiStreamEvent } from '@/lib/dapti/sse';
import { cn } from '@/lib/cn';
import { DaptiBlockView, DaptiRawBlock, type DaptiMessages } from './dapti-blocks';
import { DaptiMarkdown } from './dapti-markdown';

/** The same-origin route that talks to Dapti for the browser. */
export const DAPTI_STREAM_PATH = '/api/dapti/stream';

interface SendOptions {
  liteUpgradeAck?: boolean;
}

let counter = 0;
const newId = () => `m${Date.now().toString(36)}${(counter++).toString(36)}`;

function browserTimezone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/**
 * The chat with Dapti on the home. Its whole conversation lives in this
 * component: the home mounts it keyed by workspace, so switching workspace
 * starts a new conversation, and nothing about one workspace's chat survives
 * into another's.
 *
 * Every message goes to `/api/dapti/stream` on this app's own origin. The
 * browser never holds a Dapta token, the surface key or the context Dapti
 * reads: the server adds them.
 */
export function DaptiChat({
  m,
  builderHref,
  daptaUrl,
  formId = null,
  initialConversationId = null,
  initialMessages,
  onQuestion,
  onStreamEvent,
  fill = false,
}: {
  m: DaptiMessages;
  /** Where "keep going in the builder" leads. */
  builderHref: string;
  /** The Dapta app, for the blocks only it can complete. */
  daptaUrl: string | null;
  /** The form the person has open, if any; the server reads its name and status. */
  formId?: string | null;
  /** A conversation resumed from the history: its id and its stored messages. */
  initialConversationId?: string | null;
  initialMessages?: DaptiChatMessage[];
  /** Each message the person sends, before it goes out. */
  onQuestion?: (question: string) => void;
  /** Each event of Dapti's stream, as it arrives (the live preview reads the tool results). */
  onStreamEvent?: (event: DaptiStreamEvent) => void;
  /** Fill the parent's height, the composer pinned to the bottom (the home's chat beside its preview). */
  fill?: boolean;
}) {
  const [messages, setMessages] = useState<DaptiChatMessage[]>(() => initialMessages ?? []);
  const [streaming, setStreaming] = useState(false);
  const [draft, setDraft] = useState('');
  const [usage, setUsage] = useState<DaptiUsage | null>(null);
  const [origin, setOrigin] = useState<string | undefined>(undefined);
  const conversationId = useRef<string | null>(initialConversationId);
  const liteAck = useRef(false);
  const abort = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => setOrigin(window.location.origin), []);
  useEffect(() => () => abort.current?.abort(), []);

  // Follow the answer as it streams in.
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const patch = useCallback((id: string, change: (msg: DaptiChatMessage) => DaptiChatMessage) => {
    setMessages((list) => list.map((msg) => (msg.id === id ? change(msg) : msg)));
  }, []);

  const send = useCallback(
    async (text: string, opts: SendOptions = {}) => {
      const question = text.trim();
      if (!question || abort.current) return;
      if (opts.liteUpgradeAck) liteAck.current = true;
      onQuestion?.(question);
      const assistantId = newId();
      setMessages((list) => [
        ...list,
        { id: newId(), role: 'user', text: question, tools: [], status: 'done' },
        { id: assistantId, role: 'assistant', text: '', tools: [], status: 'streaming' },
      ]);
      setDraft('');
      const controller = new AbortController();
      abort.current = controller;
      setStreaming(true);
      let finished = false;
      try {
        const res = await fetch(DAPTI_STREAM_PATH, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
          body: JSON.stringify({
            question,
            conversationId: conversationId.current,
            formId,
            timezone: browserTimezone(),
            liteUpgradeAck: liteAck.current,
          }),
          signal: controller.signal,
        });
        // The session ran out and could not be refreshed: the server sent the
        // browser to sign in again, as every other page does.
        if (res.redirected) {
          window.location.assign(res.url);
          return;
        }
        if (!res.ok || !res.body || !(res.headers.get('content-type') ?? '').startsWith('text/event-stream')) {
          patch(assistantId, (msg) => ({ ...msg, status: 'unavailable' }));
          return;
        }
        for await (const event of readSseStream(res.body)) {
          patch(assistantId, (msg) => applyDaptiEvent(msg, event).message);
          onStreamEvent?.(event);
          const meta = daptiEventMeta(event);
          if (meta.conversationId) conversationId.current = meta.conversationId;
          if (meta.usage) setUsage(meta.usage);
          finished = finished || meta.finished;
        }
        patch(assistantId, (msg) => settleMessage(msg, finished));
      } catch {
        if (controller.signal.aborted) {
          patch(assistantId, (msg) => settleMessage(msg, true));
        } else {
          patch(assistantId, (msg) =>
            msg.status === 'streaming' ? { ...msg, status: msg.text || msg.tools.length ? 'interrupted' : 'unavailable' } : msg,
          );
        }
      } finally {
        if (abort.current === controller) abort.current = null;
        setStreaming(false);
      }
    },
    [formId, patch, onQuestion, onStreamEvent],
  );

  const stop = () => abort.current?.abort();

  /** Send again the question a failed answer belonged to. */
  const retry = (assistantIndex: number) => {
    const question = messages[assistantIndex - 1];
    if (question?.role !== 'user' || streaming) return;
    setMessages((list) => list.slice(0, assistantIndex - 1));
    void send(question.text);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(draft);
    }
  };

  // Grow the composer with its text, up to a few lines.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [draft]);

  const empty = messages.length === 0;

  return (
    <section
      aria-label={m.label}
      data-testid="dapti-chat"
      data-free-used={usage?.freeUsed}
      data-free-limit={usage?.freeLimit}
      className={cn(
        'flex flex-col overflow-hidden rounded-3xl border border-border bg-card',
        fill ? 'h-full min-h-0' : 'mb-10',
      )}
    >
      <div
        ref={scroller}
        className={cn(
          'flex flex-col gap-4 overflow-y-auto px-4 py-5 sm:px-6',
          fill ? 'min-h-0 flex-1' : empty ? 'min-h-0' : 'max-h-[60vh] min-h-[280px] sm:max-h-[560px]',
        )}
        aria-live="polite"
        aria-busy={streaming}
      >
        {empty ? (
          <div className="flex flex-col gap-4 py-2 sm:py-4">
            <div>
              <h2 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">{m.title}</h2>
              <p className="mt-1 text-base text-muted-foreground">{m.subtitle}</p>
            </div>
            <div className="flex flex-wrap gap-2" data-testid="dapti-suggestions">
              {m.suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => void send(s)}
                  className="min-h-10 rounded-full border border-border bg-background px-4 py-2 text-left text-sm font-medium text-foreground transition-colors hover:border-signal-edge hover:bg-signal/10"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg, i) =>
            msg.role === 'user' ? (
              <div key={msg.id} className="flex justify-end" data-testid="dapti-user-message">
                <p className="sr-only">{m.you}</p>
                <p className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-muted px-4 py-2 text-[15px] leading-6 text-foreground">
                  {msg.text}
                </p>
              </div>
            ) : (
              <AssistantMessage
                key={msg.id}
                message={msg}
                m={m}
                answer={answerAfter(messages, i)}
                busy={streaming}
                onSend={(text, opts) => void send(text, opts)}
                onRetry={() => retry(i)}
                builderHref={builderHref}
                daptaUrl={daptaUrl}
                origin={origin}
              />
            ),
          )
        )}
      </div>
      <form
        className="flex items-end gap-2 border-t border-border bg-background/60 p-3 sm:p-4"
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft);
        }}
      >
        <textarea
          ref={input}
          rows={1}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={m.placeholder}
          aria-label={m.placeholder}
          data-testid="dapti-input"
          className="max-h-40 min-h-11 min-w-0 flex-1 resize-none rounded-2xl border border-border bg-background px-4 py-2.5 text-base leading-6 text-foreground placeholder:text-faint focus:border-foreground/40 focus:outline-none sm:text-[15px]"
        />
        {streaming ? (
          <button
            type="button"
            onClick={stop}
            aria-label={m.stop}
            title={m.stop}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border bg-background text-foreground hover:bg-accent"
          >
            <i aria-hidden className="pi pi-stop" style={{ fontSize: 14 }} />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!draft.trim()}
            aria-label={m.send}
            title={m.send}
            data-testid="dapti-send"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-signal text-signal-foreground disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none"
          >
            <i aria-hidden className="pi pi-arrow-up" style={{ fontSize: 16 }} />
          </button>
        )}
      </form>
    </section>
  );
}

function AssistantMessage({
  message,
  m,
  answer,
  busy,
  onSend,
  onRetry,
  builderHref,
  daptaUrl,
  origin,
}: {
  message: DaptiChatMessage;
  m: DaptiMessages;
  answer: string | null;
  busy: boolean;
  onSend: (text: string, opts?: SendOptions) => void;
  onRetry: () => void;
  builderHref: string;
  daptaUrl: string | null;
  origin?: string;
}) {
  const segments = splitDaptiSegments(message.text);
  const thinking = message.status === 'streaming' && !message.text.trim() && !message.tools.some((tool) => tool.status === 'running');
  return (
    <div className="flex max-w-full flex-col items-start gap-2" data-testid="dapti-assistant-message" data-status={message.status}>
      <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <span aria-hidden className="flex h-6 w-6 items-center justify-center rounded-full bg-signal text-signal-foreground">
          <i className="pi pi-sparkles" style={{ fontSize: 11 }} />
        </span>
        Dapti
      </span>
      {message.tools.length ? (
        <ul className="flex flex-wrap gap-1.5" data-testid="dapti-tools">
          {message.tools.map((tool, i) => (
            <li
              key={`${tool.name}-${i}`}
              data-testid="dapti-tool"
              data-tool-status={tool.status}
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground"
            >
              <i
                aria-hidden
                className={cn(
                  'pi',
                  tool.status === 'running' ? 'pi-spinner pi-spin' : tool.status === 'done' ? 'pi-check' : 'pi-exclamation-circle',
                )}
                style={{ fontSize: 11 }}
              />
              {t(tool.status === 'running' ? m.toolRunning : tool.status === 'done' ? m.toolDone : m.toolFailed, {
                tool: tool.label,
              })}
            </li>
          ))}
        </ul>
      ) : null}
      {thinking ? (
        <p className="flex items-center gap-1 text-sm text-muted-foreground" data-testid="dapti-thinking">
          {m.thinking}
          <span aria-hidden className="dapti-dots inline-flex gap-0.5">
            <span className="h-1 w-1 animate-pulse rounded-full bg-current" />
            <span className="h-1 w-1 animate-pulse rounded-full bg-current [animation-delay:150ms]" />
            <span className="h-1 w-1 animate-pulse rounded-full bg-current [animation-delay:300ms]" />
          </span>
        </p>
      ) : null}
      {segments.length ? (
        <div className="w-full max-w-[640px] min-w-0">
          {segments.map((seg, i) => {
            switch (seg.kind) {
              case 'markdown':
                return <DaptiMarkdown key={i} text={seg.text} />;
              case 'text':
                return <DaptiRawBlock key={i} type={seg.type} text={seg.text} />;
              case 'pending':
                return <div key={i} aria-hidden className="mt-3 h-16 animate-pulse rounded-2xl bg-muted first:mt-0" />;
              case 'block':
                return (
                  <DaptiBlockView
                    key={i}
                    block={seg.block}
                    m={m}
                    onSend={onSend}
                    answer={answer}
                    disabled={busy || answer !== null}
                    daptaUrl={daptaUrl}
                    origin={origin}
                  />
                );
            }
          })}
        </div>
      ) : null}
      {message.status === 'unavailable' ? (
        <div className="rounded-2xl border border-border bg-background p-4 text-sm text-foreground" data-testid="dapti-unavailable" role="alert">
          <p>{m.unavailable}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link
              href={builderHref}
              className="inline-flex h-9 items-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground"
            >
              {m.builderLink}
              <i aria-hidden className="pi pi-arrow-right" style={{ fontSize: 12 }} />
            </Link>
            <button
              type="button"
              onClick={onRetry}
              disabled={busy}
              className="inline-flex h-9 items-center rounded-full border border-border px-4 text-sm font-semibold hover:bg-accent disabled:opacity-60"
            >
              {m.retry}
            </button>
          </div>
        </div>
      ) : null}
      {message.status === 'error' || message.status === 'interrupted' ? (
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground" role="alert" data-testid="dapti-error">
          <i aria-hidden className="pi pi-exclamation-circle" style={{ fontSize: 12 }} />
          {message.status === 'error' ? m.error : m.interrupted}
          <button type="button" onClick={onRetry} disabled={busy} className="font-semibold text-foreground underline underline-offset-2 disabled:opacity-60">
            {m.retry}
          </button>
        </p>
      ) : null}
      {message.status === 'limit' ? (
        <p
          className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
          role={message.limitReason === 'credits' ? 'alert' : undefined}
          data-testid="dapti-limit"
          data-limit-reason={message.limitReason ?? 'free'}
        >
          {message.limitReason === 'credits' ? m.limitCredits : m.limit}
          {message.limitReason === 'credits' ? (
            <button type="button" onClick={onRetry} disabled={busy} className="font-semibold text-foreground underline underline-offset-2 disabled:opacity-60">
              {m.retry}
            </button>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
