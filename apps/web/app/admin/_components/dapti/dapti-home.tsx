'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormsMessages } from '@quill/shared';
import { cn } from '@/lib/cn';
import type { DaptiChatMessage } from '@/lib/dapti/chat-state';
import {
  claimOnboardingStart,
  forgetConversation,
  forgetOtherWorkspaces,
  readInflight,
  readStoredConversation,
  storeConversation,
  storeInflight,
} from '@/lib/dapti/conversation-store';
import type { DaptiPreviewForm } from '@/lib/dapti/preview-form';
import { previewChangeFor, toolAnalyticsFor } from '@/lib/dapti/preview-sync';
import { storedReplyFor, type DaptiRecovered, type DaptiRecoveryTarget } from '@/lib/dapti/recovery';
import { resumedChatMessages, resumedFormIds, type DaptiResumedConversation, type DaptiStoredAssistantMessage } from '@/lib/dapti/resume';
import type { DaptiStreamEvent } from '@/lib/dapti/sse';
import type { DaptiAllowance } from '@/lib/dapti/usage';
import { bareDformsTool } from '@/lib/dapti/write-tools';
import { captureEvent } from '@/lib/product-analytics';
import type { EditorMessages } from '../../forms/[id]/edit/_components/messages';
import { DaptiChat, type DaptiChatCarry, type DaptiTurnOutcome } from './dapti-chat';
import type { DaptiMessages } from './dapti-blocks';
import { DaptiHistory } from './dapti-history';
import { DaptiPreview, type TouchedForm } from './dapti-preview';

type HomeMessages = FormsMessages['admin']['home']['daptiHome'];

/**
 * Take the wizard's `?start=chat` out of the address once the home has read
 * it, so a reload does not arrive from the wizard again. `null` as the state,
 * like the builder's tabs: Next syncs its router to a replaceState only when
 * the state is not one of its own.
 */
function dropOnboardingParam(): void {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('start')) return;
    url.searchParams.delete('start');
    window.history.replaceState(null, '', url);
  } catch {
    // The address stays as it was: the one-time claim still holds.
  }
}

/** Below this width the chat and the preview are two tabs (Tailwind's `md`). */
export const DAPTI_TABS_QUERY = '(max-width: 767px)';

/** What every chat event carries, to slice it by device and cohort. */
export interface DaptiAnalyticsContext {
  /** The month the workspace finished its first-run wizard (`YYYY-MM`), or null. */
  signupCohort: string | null;
  /** The workspace had no form yet when the home loaded: its first form is born here. */
  firstForm: boolean;
  /** The person came straight from the wizard's "build it with Dapti". */
  fromOnboarding: boolean;
}

interface Resumed {
  /** Null only for a first turn the page lost before Dapti named its conversation. */
  conversationId: string | null;
  messages: DaptiChatMessage[];
  /** The forms the conversation touched, each once; the last one opens in the preview. */
  formIds: string[];
  /** A turn a reload caught mid answer: the chat looks for its stored reply. */
  recovery?: DaptiRecoveryTarget;
}

/** A stored conversation, or why there is none: `gone` when the history no longer has it. */
async function fetchConversation(id: string): Promise<DaptiResumedConversation | 'gone' | null> {
  try {
    const res = await fetch(`/api/dapti/conversations/${encodeURIComponent(id)}`, { cache: 'no-store' });
    if (res.status === 404) return 'gone';
    if (!res.ok) return null;
    const body = (await res.json()) as DaptiResumedConversation;
    return Array.isArray(body?.messages) ? body : null;
  } catch {
    return null;
  }
}

/** A stored conversation as the chat resumes it. */
function resumedFrom(body: DaptiResumedConversation): Resumed {
  return {
    conversationId: body.conversationId,
    // The steps, files and reports of each answer, and the forms it showed.
    messages: resumedChatMessages(body.messages),
    formIds: resumedFormIds(body.messages),
  };
}

/**
 * What the page shows when it comes back to a turn it lost (a reload, a back
 * navigation): the stored conversation up to the question, the question, and
 * Dapti still working on it, or the stored answer when it already landed.
 * `stored` is null when the conversation could not be read (or has no id).
 */
function resumedInFlight(flight: DaptiRecoveryTarget, stored: DaptiResumedConversation | null): Resumed {
  const found = stored ? storedReplyFor(stored.messages, flight.question, flight.sentAt) : ({ kind: 'missing' } as const);
  if (stored && found.kind === 'reply') return resumedFrom(stored);
  const before = stored ? (found.kind === 'pending' ? stored.messages.slice(0, found.index) : stored.messages) : [];
  return {
    conversationId: stored?.conversationId ?? flight.conversationId,
    messages: [
      ...resumedChatMessages(before),
      { id: 'flight-question', role: 'user', text: flight.question, tools: [], status: 'done' },
      { id: 'flight-answer', role: 'assistant', text: '', tools: [], status: 'still_working', lostBy: 'reload' },
    ],
    formIds: resumedFormIds(before),
    recovery: { ...flight, conversationId: stored?.conversationId ?? flight.conversationId },
  };
}

/**
 * Whether the screen is a phone's right now. Read from the query, not only
 * from the last render: a turn recovered on mount ends before the first
 * render has read it.
 */
function narrowNow(rendered: boolean): boolean {
  try {
    return window.matchMedia(DAPTI_TABS_QUERY).matches;
  } catch {
    return rendered;
  }
}

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const query = window.matchMedia(DAPTI_TABS_QUERY);
    const sync = () => setNarrow(query.matches);
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);
  return narrow;
}

/**
 * The home's chat with Dapti and everything around it:
 *
 *  - the live preview: after each dForms write (a `tool_result` of the
 *    `WRITE` class), the form's draft is read again and posted into the
 *    builder's preview frame, beside the chat on a desktop;
 *  - on a phone (under 768 px), two tabs, Chat and Preview, the composer at
 *    the bottom, and a jump to Preview when a turn changed a form;
 *  - "Open in the builder" on the form shown, and a switcher between the
 *    forms the conversation touched;
 *  - the history of the person's dForms conversations; opening one resumes it;
 *  - the open conversation kept in the tab (`conversation-store.ts`): a
 *    reload or a back navigation reopens it, and a turn the page lost mid
 *    answer shows "still working" until its stored reply lands;
 *  - `chat_started`, `form_created_in_chat` and `dapta_action_in_chat`, with
 *    the device and the cohort.
 *
 * Before the first message and with no form to show, the chat looks exactly as
 * it did alone: the tabs and the preview appear with the first form.
 */
export function DaptiHome({
  m,
  home,
  previewM,
  builderHref,
  daptaUrl,
  accountId,
  accountCode,
  locale,
  timeZone,
  showAttribution,
  analytics,
  allowance = null,
}: {
  m: DaptiMessages;
  home: HomeMessages;
  previewM: EditorMessages['preview'];
  builderHref: string;
  daptaUrl: string | null;
  /** The workspace's id: the tab keeps its chat under it (its code can change). */
  accountId: string;
  accountCode: string;
  locale: string;
  timeZone: string;
  showAttribution: boolean;
  analytics: DaptiAnalyticsContext;
  /** The counter, the links and the memory note, or their promise (`lib/dapti/usage-server.ts`). */
  allowance?: DaptiAllowance;
}) {
  const narrow = useNarrow();
  const [chatKey, setChatKey] = useState(0);
  const [resumed, setResumed] = useState<Resumed | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [touched, setTouched] = useState<TouchedForm[]>([]);
  const [activeFormId, setActiveFormId] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [tab, setTab] = useState<'chat' | 'preview'>('chat');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [resumeError, setResumeError] = useState(false);
  /** The tab's key for this workspace's chat (`conversation-store.ts`). */
  const workspace = accountId;
  /** The open conversation, for the in-flight marker written as a message goes out. */
  const conversationRef = useRef<string | null>(null);
  /** A turn of this conversation changed a form: Preview takes over on a phone when it ends. */
  const changedThisTurn = useRef(false);
  const narrowRef = useRef(narrow);
  narrowRef.current = narrow;
  /** `chat_started` goes once per new conversation, not per message nor per resumed one. */
  const announced = useRef(false);
  /**
   * The person already sent a message, opened a conversation or started a new
   * one: what the page restores on mount, if it answers later, must not
   * replace it (and abort a turn they are waiting for).
   */
  const acted = useRef(false);
  /**
   * The counter and the memory note outlive "New chat" and a resumed
   * conversation (each mounts a fresh chat); a new allowance from the server
   * starts them again.
   */
  const carryRef = useRef<{ allowance: DaptiAllowance; carry: DaptiChatCarry } | null>(null);
  if (carryRef.current?.allowance !== allowance) {
    carryRef.current = { allowance, carry: { usage: null, memoryNoticeShown: false } };
  }
  const carry = carryRef.current.carry;

  const props = useCallback(
    () => ({
      device: narrowNow(narrowRef.current) ? 'mobile' : 'desktop',
      signup_cohort: analytics.signupCohort,
      first_form: analytics.firstForm,
      from_onboarding: analytics.fromOnboarding,
    }),
    [analytics],
  );

  const showForm = useCallback((id: string) => {
    setTouched((list) => (list.some((f) => f.id === id) ? list : [...list, { id, name: null }]));
    setActiveFormId(id);
    setVersion((n) => n + 1);
  }, []);

  /** The conversation the chat is in, kept in the tab for a reload. */
  const keepConversation = useCallback(
    (id: string | null) => {
      conversationRef.current = id;
      setConversationId(id);
      storeConversation(workspace, id);
    },
    [workspace],
  );

  const onQuestion = useCallback((question: string) => {
    acted.current = true;
    // Until the turn ends, a reload knows a turn was running and what it asked.
    storeInflight(workspace, { conversationId: conversationRef.current, question, sentAt: Date.now() });
    setStarted(true);
    changedThisTurn.current = false;
    if (announced.current) return;
    announced.current = true;
    captureEvent('chat_started', props());
  }, [props, workspace]);

  const onStreamEvent = useCallback(
    (event: DaptiStreamEvent) => {
      const named = typeof event.conversation_id === 'string' ? event.conversation_id : '';
      if (named && named !== conversationRef.current) {
        keepConversation(named);
        // A first turn now has a conversation: a reload looks for it there.
        const flight = readInflight(workspace);
        if (flight && !flight.conversationId) storeInflight(workspace, { ...flight, conversationId: named });
      }
      if (event.type === 'final_response' || event.type === 'done') storeInflight(workspace, null);

      const change = previewChangeFor(event);
      if (change?.kind === 'form') {
        showForm(change.formId);
        changedThisTurn.current = true;
      } else if (change?.kind === 'refresh') {
        setVersion((n) => n + 1);
        changedThisTurn.current = true;
      } else if (change?.kind === 'deleted') {
        setTouched((list) => list.filter((f) => f.id !== change.formId));
        setActiveFormId((current) => (current === change.formId ? null : current));
      }

      const tool = toolAnalyticsFor(event);
      if (tool?.event === 'form_created_in_chat') {
        captureEvent('form_created_in_chat', { ...props(), form_id: tool.formId });
        // The answer found again after a drop or a reload does not report it twice.
        const flight = readInflight(workspace);
        if (flight) storeInflight(workspace, { ...flight, created: (flight.created ?? 0) + 1 });
      }
      if (tool?.event === 'dapta_action_in_chat') captureEvent('dapta_action_in_chat', { ...props(), tool: tool.tool });

      // The turn is over: on a phone, show what it changed.
      if ((event.type === 'final_response' || event.type === 'done') && changedThisTurn.current) {
        changedThisTurn.current = false;
        if (narrowRef.current) setTab('preview');
      }
    },
    [props, showForm, keepConversation, workspace],
  );

  // The turn's stream is over. A turn the chat still looks for (a dropped
  // connection) or that it left mid answer (the page went away) keeps its
  // marker; every other one is done with it.
  const onTurnEnd = useCallback(
    (outcome: DaptiTurnOutcome) => {
      if (outcome !== 'dropped' && outcome !== 'detached') storeInflight(workspace, null);
    },
    [workspace],
  );

  // A stored answer stands in for a turn whose stream was lost: what the
  // stream would have done when it ended. The forms it created that the page
  // did not report yet are reported, and a phone shows the form it touched.
  // The stored trace keeps no tool output: the form id is the answer's one
  // form when it has exactly one, and null otherwise.
  const endRecoveredTurn = useCallback(
    (reply: DaptiStoredAssistantMessage, reported: number) => {
      const created = reply.tools.filter((t) => t.status === 'done' && bareDformsTool(t.name) === 'create_form').length;
      const formId = reply.formIds.length === 1 ? reply.formIds[0]! : null;
      for (let i = reported; i < created; i++) captureEvent('form_created_in_chat', { ...props(), form_id: formId, recovered: true });
      changedThisTurn.current = false;
      if (reply.formIds.length && narrowNow(narrowRef.current)) setTab('preview');
    },
    [props],
  );

  // A lost turn was found again (or not in time): the marker goes, and the
  // forms the stored answer touched show in the preview.
  const onRecovery = useCallback(
    (found: DaptiRecovered | null) => {
      const reported = readInflight(workspace)?.created ?? 0;
      storeInflight(workspace, null);
      if (!found) return;
      if (found.conversationId !== conversationRef.current) keepConversation(found.conversationId);
      found.reply.formIds.forEach(showForm);
      endRecoveredTurn(found.reply, reported);
    },
    [workspace, keepConversation, showForm, endRecoveredTurn],
  );

  // A deleted form leaves the last other one on screen, if there is one.
  useEffect(() => {
    if (activeFormId === null && touched.length) setActiveFormId(touched[touched.length - 1]!.id);
  }, [activeFormId, touched]);

  const onLoaded = useCallback((form: DaptiPreviewForm) => {
    setTouched((list) => list.map((f) => (f.id === form.id && f.name !== form.name ? { ...f, name: form.name } : f)));
  }, []);

  const onGone = useCallback((id: string) => {
    setTouched((list) => list.filter((f) => f.id !== id));
    setActiveFormId((current) => (current === id ? null : current));
  }, []);

  const reset = (next: Resumed | null) => {
    // Only "New chat" resets to nothing; what the mount restores always has a conversation.
    if (!next) acted.current = true;
    setResumed(next);
    keepConversation(next?.conversationId ?? null);
    // A turn caught mid answer keeps its marker until its reply is found.
    if (!next?.recovery) storeInflight(workspace, null);
    setStarted(Boolean(next?.messages.length));
    // Each form once, where the conversation last showed it: the last one is shown.
    const ordered = next?.formIds ?? [];
    setTouched(ordered.map((id) => ({ id, name: null })));
    setActiveFormId(ordered[ordered.length - 1] ?? null);
    setVersion((n) => n + 1);
    setTab('chat');
    setHistoryOpen(false);
    setResumeError(false);
    changedThisTurn.current = false;
    announced.current = Boolean(next);
    setChatKey((n) => n + 1);
  };

  const openConversation = async (id: string) => {
    if (id === conversationId) {
      setHistoryOpen(false);
      return;
    }
    acted.current = true;
    try {
      const res = await fetch(`/api/dapti/conversations/${encodeURIComponent(id)}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      reset(resumedFrom((await res.json()) as DaptiResumedConversation));
    } catch {
      setResumeError(true);
    }
  };

  // On mount: reopen the conversation this tab had open in this workspace,
  // and a turn the page left mid answer. Coming from the onboarding wizard
  // starts empty, once: the arrival leaves the address, and a later mount that
  // still carries it (a back navigation restored from the router's cache)
  // reopens the chat like any other. What other workspaces left in the tab is
  // dropped.
  const resetRef = useRef(reset);
  resetRef.current = reset;
  const endRecoveredRef = useRef(endRecoveredTurn);
  endRecoveredRef.current = endRecoveredTurn;
  useEffect(() => {
    forgetOtherWorkspaces(workspace);
    if (analytics.fromOnboarding) {
      dropOnboardingParam();
      if (claimOnboardingStart(workspace)) {
        forgetConversation(workspace);
        return;
      }
    }
    const flight = readInflight(workspace);
    const id = flight ? flight.conversationId : readStoredConversation(workspace);
    if (!id && !flight) return;
    let live = true;
    void (async () => {
      const stored = id ? await fetchConversation(id) : null;
      // The person moved on while it loaded: their turn or their pick stays.
      if (!live || acted.current) return;
      if (!flight) {
        if (stored === 'gone') forgetConversation(workspace);
        else if (stored) resetRef.current(resumedFrom(stored));
        return;
      }
      // A turn in flight is looked for even when its conversation is not
      // listed yet: it may be too new for the history.
      const conversation = stored === 'gone' ? null : stored;
      resetRef.current(resumedInFlight(flight, conversation));
      // Its answer landed before the page came back: the turn ends here.
      const found = conversation ? storedReplyFor(conversation.messages, flight.question, flight.sentAt) : null;
      if (found?.kind === 'reply') endRecoveredRef.current(found.reply, flight.created ?? 0);
    })();
    return () => {
      live = false;
    };
    // Once per mount: the home is keyed by workspace.
  }, []);

  const hasPreview = activeFormId !== null;
  // Tall enough to work in once there is something in it; before that the chat
  // keeps its compact first look.
  const tall = started || hasPreview;
  const showTabs = hasPreview && narrow;

  return (
    <section data-testid="dapti-home" data-tab={showTabs ? tab : undefined} className="mb-10 flex flex-col gap-3">
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => setHistoryOpen((open) => !open)}
          aria-expanded={historyOpen}
          data-testid="dapti-history-toggle"
          className="inline-flex h-9 items-center gap-2 rounded-full border border-border bg-background px-3 text-sm font-medium text-foreground hover:bg-accent"
        >
          <i aria-hidden className="pi pi-history" style={{ fontSize: 13 }} />
          {home.history}
        </button>
        {started || resumed ? (
          <button
            type="button"
            onClick={() => reset(null)}
            data-testid="dapti-new-chat"
            className="inline-flex h-9 items-center gap-2 rounded-full border border-border bg-background px-3 text-sm font-medium text-foreground hover:bg-accent"
          >
            <i aria-hidden className="pi pi-plus" style={{ fontSize: 12 }} />
            {home.newChat}
          </button>
        ) : null}
      </div>
      {historyOpen ? (
        <DaptiHistory m={home} locale={locale} timeZone={timeZone} currentId={conversationId} onOpen={(id) => void openConversation(id)} />
      ) : null}
      {resumeError ? (
        <p className="text-sm text-muted-foreground" role="alert">
          {home.resumeError}
        </p>
      ) : null}

      {showTabs ? (
        <div role="tablist" aria-label={home.tabsLabel} className="grid grid-cols-2 gap-1 rounded-full border border-border bg-card p-1" data-testid="dapti-tabs">
          {(['chat', 'preview'] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`dapti-tab-${id}`}
              aria-selected={tab === id}
              aria-controls={`dapti-panel-${id}`}
              onClick={() => setTab(id)}
              data-testid={`dapti-tab-${id}`}
              className={cn(
                'h-9 rounded-full text-sm font-semibold transition-colors',
                tab === id ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {id === 'chat' ? home.tabChat : home.tabPreview}
            </button>
          ))}
        </div>
      ) : null}

      <div
        className={cn(
          hasPreview && 'md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:gap-4',
          // A phone: the panel fills the screen under the dashboard's top bar,
          // the buttons above the chat and, with a form, the tabs, so the
          // composer sits at the bottom of the screen.
          tall && (showTabs ? 'h-[calc(100dvh-13.5rem)]' : 'h-[calc(100dvh-10.5rem)]'),
          tall && 'min-h-[360px] md:h-[min(780px,calc(100dvh-11rem))] md:min-h-[520px]',
        )}
      >
        <div
          id="dapti-panel-chat"
          role={showTabs ? 'tabpanel' : undefined}
          aria-labelledby={showTabs ? 'dapti-tab-chat' : undefined}
          className={cn('min-h-0', tall && 'h-full', showTabs && tab !== 'chat' && 'hidden')}
        >
          <DaptiChat
            key={chatKey}
            m={m}
            builderHref={builderHref}
            daptaUrl={daptaUrl}
            formId={activeFormId}
            initialConversationId={resumed?.conversationId ?? null}
            initialMessages={resumed?.messages}
            initialRecovery={resumed?.recovery ?? null}
            onQuestion={onQuestion}
            onStreamEvent={onStreamEvent}
            onTurnEnd={onTurnEnd}
            onRecovery={onRecovery}
            fill={tall}
            allowance={allowance}
            carry={carry}
          />
        </div>
        {hasPreview ? (
          <div
            id="dapti-panel-preview"
            role={showTabs ? 'tabpanel' : undefined}
            aria-labelledby={showTabs ? 'dapti-tab-preview' : undefined}
            className={cn('h-full min-h-0', showTabs && tab !== 'preview' && 'hidden')}
          >
            <DaptiPreview
              formId={activeFormId}
              version={version}
              touched={touched}
              onSelect={(id) => {
                setActiveFormId(id);
                setVersion((n) => n + 1);
              }}
              onLoaded={onLoaded}
              onGone={onGone}
              accountCode={accountCode}
              locale={locale}
              showAttribution={showAttribution}
              narrow={narrow}
              m={home}
              previewM={previewM}
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}
