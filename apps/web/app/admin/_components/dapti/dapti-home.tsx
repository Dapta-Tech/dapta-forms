'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import type { FormsMessages } from '@quill/shared';
import { MOBILE_TOP_BAR_ACTIONS_ID, MOBILE_TOP_BAR_TABS_ID } from '@/components/mobile-top-bar';
import { cn } from '@/lib/cn';
import type { DaptiChatMessage } from '@/lib/dapti/chat-state';
import { waitingBlock } from '@/lib/dapti/dcb';
import {
  claimOnboardingStart,
  forgetConversation,
  forgetOtherWorkspaces,
  hasConversationToRestore,
  readClosedForms,
  readInflight,
  readStoredConversation,
  RESTORING_CLASS,
  storeClosedForms,
  storeConversation,
  storeInflight,
} from '@/lib/dapti/conversation-store';
import { keepHomeSnapshot, readHomeSnapshot } from '@/lib/dapti/home-snapshot';
import { dropLiveTurn, dropOtherLiveTurns, liveTurnFor } from '@/lib/dapti/live-turn';
import { isDformsWriteResult, replyWroteDforms } from '@/lib/dapti/home-refresh';
import type { DaptiPreviewForm } from '@/lib/dapti/preview-form';
import { formReadBy, leavesForm, previewChangeFor, toolAnalyticsFor } from '@/lib/dapti/preview-sync';
import { storedReplyFor, type DaptiRecovered, type DaptiRecoveryTarget } from '@/lib/dapti/recovery';
import {
  resumedChatMessages,
  resumedFormIds,
  resumedPreviewAside,
  type DaptiResumedConversation,
  type DaptiStoredAssistantMessage,
} from '@/lib/dapti/resume';
import type { DaptiStreamEvent } from '@/lib/dapti/sse';
import type { DaptiAllowance } from '@/lib/dapti/usage';
import { bareDformsTool } from '@/lib/dapti/write-tools';
import { daptiFetch, pinDaptiWorkspace } from '@/lib/dapti/workspace-pin';
import { announceFormWrite } from '@/lib/form-write-signal';
import { captureEvent } from '@/lib/product-analytics';
import type { EditorMessages } from '../../forms/[id]/edit/_components/messages';
import { DaptiChat, type DaptiChatCarry, type DaptiChatTurn, type DaptiTurnEnd, type DaptiTurnOutcome } from './dapti-chat';
import type { DaptiMessages } from './dapti-blocks';
import { DaptiFormCard } from './dapti-form-card';
import { DaptiFormOpener } from './dapti-form-opener';
import { DaptiHistory } from './dapti-history';
import { DaptiInfoButton } from '@/components/announcement/dapti-info';
import { DaptiPreview, type TouchedForm } from './dapti-preview';
import { DaptiChoiceProvider, createChoiceOverrideStore } from './dapti-choice';
import { DaptiRecent } from './dapti-recent';
import { DAPTI_COLUMN } from './dapti-layout';
import { rearmRailAutoCollapse, setRailAutoCollapse } from '@/lib/rail-auto-collapse';
import { readDemo } from '@/lib/dapti/demo-tour';
import { useWorkspaceSwitch } from '@/components/workspace-switch';
import { DaptiAvatar } from '@/components/brand/dapti-avatar';
import { hasRunningScript } from '@/lib/dapti/script';
import { claimEmptyTurn, emptyTurnKey, emptyTurnProperties, NO_TURN_FACTS, type DaptiEmptyTurn } from '@/lib/dapti/empty-turn';
import { isTextEntry, revealField } from '@/lib/keyboard-reveal';
import { usePhoneKeyboard } from './phone-keyboard';
import { useDaptiScript, type DaptiScriptArrival, type DaptiScriptHandle } from './dapti-script';

type HomeMessages = FormsMessages['admin']['home']['daptiHome'];
type StartMessages = FormsMessages['admin']['home']['daptiStart'];

/**
 * How long a focus moving into the preview's frame still belongs to the
 * person's tap or key that came just before it (the focus follows the input
 * within the same task; this only covers a busy main thread).
 */
const INPUT_FOCUS_MS = 500;

/**
 * Take the wizard's `?start=chat` out of the address once the home has read
 * it, so a reload does not arrive from the wizard again. `null` as the state,
 * like the builder's tabs: Next syncs its router to a replaceState only when
 * the state is not one of its own.
 */
function dropOnboardingParam(): void {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('start') && !url.searchParams.has('use_case') && !url.searchParams.has('demo')) return;
    url.searchParams.delete('start');
    url.searchParams.delete('use_case');
    // The resource hub's arrival (`flow=recursos&guide=`): read once, by the server.
    url.searchParams.delete('flow');
    url.searchParams.delete('guide');
    url.searchParams.delete('pdf');
    // The wizard's demo draft (`demo=<form id>`): read by the server, kept with the script.
    url.searchParams.delete('demo');
    window.history.replaceState(null, '', url);
  } catch {
    // The address stays as it was: the one-time claim still holds.
  }
}

/** Marks the history entry an open Preview adds on a phone, in its state. */
const PREVIEW_ENTRY = 'daptiPreview';

/** Below this width the chat and the preview are two tabs (Tailwind's `md`). */
export const DAPTI_TABS_QUERY = '(max-width: 767px)';

/**
 * What sits above the chat panel on a phone, in px, so the panel fills the
 * rest of the screen down to the docked composer: the dashboard's mobile top
 * bar (a 44 px button, 8 px of padding above and below, a 1 px border), which
 * also carries the chat's icon buttons and the Chat and Preview tabs, and,
 * only on a phone page without that bar, the tabs in a row of their own
 * (44 px, 4 px of padding, 1 px borders, the 12 px gap).
 */
export const PHONE_TOP_BAR_PX = 61;
const PHONE_TABS_ROW_PX = 66;
/** The chat's buttons in a row of their own (44 px and the 12 px gap), only on a phone page without the top bar. */
const PHONE_ACTIONS_ROW_PX = 56;
/**
 * The page's spacing around the chat on a phone: the page's top and bottom
 * padding, `py-3` while the chat is the page (admin/page.tsx). Only the first
 * paint uses it: the chat measures the room it has (`usePhoneFit`).
 */
const PHONE_START_PAGE_SPACE_PX = 12 + 12;

/**
 * The chat's buttons (Show the form, Conversations, New conversation). On a
 * phone they sit in the dashboard's top bar, beside the title, as light 44x44
 * icons like the menu button there, each with its name for screen readers;
 * from `md` up they are labelled pills in a row above the chat.
 */
const ACTION_BUTTON =
  'inline-flex h-11 w-11 shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium text-foreground hover:bg-muted active:scale-[0.98] md:h-9 md:w-auto md:rounded-full md:border md:border-border md:bg-background md:px-3 md:hover:bg-accent md:active:scale-100';
const ACTION_LABEL = 'sr-only whitespace-nowrap md:not-sr-only';
/** The icons' size in the phone's top bar and in the desktop's pills. */
const ACTION_ICON = 'text-[17px] md:text-[13px]';

/**
 * From `md` up the home is one screen that never scrolls as a document
 * (`data-dapti-home` on the page, admin/page.tsx, read by the shell): the
 * conversation takes the box the page gives it with CSS alone (a column of
 * flex boxes down to the message list), so nothing above it (the referral
 * strip, a banner coming in late) can make the page taller than the window.
 * The panel used to be sized in JS from its measured top, and a preview
 * taller than that panel still pushed the document past the window.
 */
const DAPTI_HOME_SCROLL = '[data-dapti-home]';

/** `useSyncExternalStore` for a value read while rendering that nothing announces. */
const subscribeNever = () => () => {};

/** Whether a conversation ends on a question Dapti waits for (`waitingBlock`). */
function endsWaiting(messages: DaptiChatMessage[] | undefined): boolean {
  const last = messages?.[messages.length - 1];
  return last?.role === 'assistant' && last.status === 'done' && waitingBlock(last.text) !== null;
}

/**
 * The docked composer's height and the iOS keyboard's overlap, as CSS custom
 * properties on the document (`--dapti-dock-h`, `--dapti-kb`): the page keeps
 * that much free at its bottom, the composer sits above the keyboard, and a
 * question scrolled into view stops above the composer. Android Chrome shrinks
 * the page with the keyboard by itself (the home's `interactive-widget`);
 * iOS Safari does not, so its overlap is read from `visualViewport`.
 */
function useDockSpace(narrow: boolean): [number, (height: number) => void] {
  const [dockH, setDockH] = useState(0);
  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty('--dapti-dock-h', `${narrow ? dockH : 0}px`);
    return () => {
      root.removeProperty('--dapti-dock-h');
    };
  }, [narrow, dockH]);
  useEffect(() => {
    const root = document.documentElement.style;
    const vv = window.visualViewport;
    if (!narrow || !vv) return;
    const sync = () => {
      const overlap = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      root.setProperty('--dapti-kb', `${overlap}px`);
    };
    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
      root.removeProperty('--dapti-kb');
    };
  }, [narrow]);
  return [narrow ? dockH : 0, setDockH];
}

/**
 * Calls `onChange` whenever `el` may have moved down or up the page: one of
 * its ancestors (up to the body) or anything before one of them changes
 * height, or the page adds or removes an element outside `el` (a strip comes
 * in above it, then the list of watched elements is made again). What happens
 * inside `el` (a streamed answer, a tool chip) is ignored: it cannot move it.
 * Returns the cleanup.
 */
function observeWhatIsAbove(target: RefObject<HTMLElement | null>, onChange: () => void): () => void {
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onChange);
  let frame = 0;
  const watch = () => {
    if (!resize) return;
    resize.disconnect();
    for (let node = target.current?.parentElement ?? null; node && node !== document.body; node = node.parentElement) {
      resize.observe(node);
      for (let before = node.previousElementSibling; before; before = before.previousElementSibling) resize.observe(before);
    }
  };
  watch();
  const mutations =
    typeof MutationObserver === 'undefined'
      ? null
      : new MutationObserver((records) => {
          const el = target.current;
          if (el && records.every((r) => el.contains(r.target))) return;
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(() => {
            watch();
            onChange();
          });
        });
  mutations?.observe(document.body, { childList: true, subtree: true });
  return () => {
    cancelAnimationFrame(frame);
    resize?.disconnect();
    mutations?.disconnect();
  };
}

/** The class that keeps the document still on a phone's home (globals.css). */
export const PHONE_LOCK_CLASS = 'dapti-phone-lock';

/**
 * The phone's home is one screen that never scrolls as a page: the chat's
 * panel takes what is left of the visible screen between its own top and the
 * docked composer, measured, and the document stays at the top.
 *
 * iOS Safari does not resize the page for its keyboard: focusing the docked
 * composer made it scroll the document (or pan the visible part of it) to
 * bring the box into view, and the greeting and the top bar left the screen.
 * With the document locked and put back at the top whenever the visible
 * viewport moves, the panel is sized to `visualViewport.height` instead, so
 * the keyboard shortens the chat and nothing scrolls away. With the document
 * locked there is no floor: on a short screen with the keyboard up the panel
 * shrinks to what is visible and its log scrolls inside, since anything taller
 * would sit behind the composer, out of reach.
 *
 * Returns the panel's height in px, or null before it is measured (and off a
 * phone).
 */
function usePhoneFit(
  narrow: boolean,
  panels: RefObject<HTMLElement | null>,
  dockH: number,
  /** Changes whenever what sits above the panel may have changed. */
  layout: string,
): number | null {
  const [height, setHeight] = useState<number | null>(null);
  // Read when measuring, so a composer growing a line re-measures without
  // tearing the listeners and the lock down.
  const dockRef = useRef(dockH);
  const fitRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!narrow) {
      setHeight(null);
      return;
    }
    const html = document.documentElement;
    html.classList.add(PHONE_LOCK_CLASS);
    const vv = window.visualViewport;
    let frame = 0;
    const fit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (window.scrollY !== 0) window.scrollTo(0, 0);
        const el = panels.current;
        if (!el) return;
        const visible = vv ? vv.height : window.innerHeight;
        const top = el.getBoundingClientRect().top;
        setHeight(Math.max(0, Math.floor(visible - top - dockRef.current - PHONE_PANEL_GAP_PX)));
      });
    };
    fitRef.current = fit;
    fit();
    vv?.addEventListener('resize', fit);
    vv?.addEventListener('scroll', fit);
    window.addEventListener('resize', fit);
    window.addEventListener('scroll', fit, { passive: true });
    // What sits above the panel can change height (the referral strip comes
    // in after the first paint or closes, the tabs come with the first form):
    // its top moves with it. The body is pinned to the screen by the lock, so
    // it never resizes: what is above the panel is watched instead.
    const stop = observeWhatIsAbove(panels, fit);
    return () => {
      fitRef.current = null;
      cancelAnimationFrame(frame);
      vv?.removeEventListener('resize', fit);
      vv?.removeEventListener('scroll', fit);
      window.removeEventListener('resize', fit);
      window.removeEventListener('scroll', fit);
      stop();
      html.classList.remove(PHONE_LOCK_CLASS);
    };
  }, [narrow, panels, layout]);
  useEffect(() => {
    dockRef.current = dockH;
    fitRef.current?.();
  }, [dockH]);
  return narrow ? height : null;
}

/** Air between the panel and the docked composer. */
const PHONE_PANEL_GAP_PX = 8;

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
  /** Its last turn worked on a folder or a link page: the preview opens aside. */
  previewAside?: boolean;
  /** A turn a reload caught mid answer: the chat looks for its stored reply. */
  recovery?: DaptiRecoveryTarget;
}

/** How long the start page waits for a stored conversation before it shows anyway. */
const RESTORE_WAIT_MS = 3000;

/** A stored conversation, or why there is none: `gone` when the history no longer has it. */
async function fetchConversation(id: string): Promise<DaptiResumedConversation | 'gone' | null> {
  try {
    const res = await daptiFetch(`/api/dapti/conversations/${encodeURIComponent(id)}`, { cache: 'no-store' });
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
    // The steps, files and reports of each answer, and the forms it showed;
    // a question stored without its answer says so (`resumedChatMessages`).
    messages: resumedChatMessages(body.messages),
    formIds: resumedFormIds(body.messages),
    previewAside: resumedPreviewAside(body.messages),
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
      // The turn in flight follows: a stored copy of its question is not a
      // question left without an answer.
      ...resumedChatMessages(before).filter((m) => m.lostBy !== 'history'),
      { id: 'flight-question', role: 'user', text: flight.question, tools: [], status: 'done' },
      { id: 'flight-answer', role: 'assistant', text: '', tools: [], status: 'still_working', lostBy: 'reload' },
    ],
    formIds: resumedFormIds(before),
    previewAside: resumedPreviewAside(before),
    recovery: { ...flight, conversationId: stored?.conversationId ?? flight.conversationId },
  };
}

/**
 * What `switchWorkspaceAction` answers: `accountId` once the cookie names it,
 * `error` when refused. It no longer redirects; "Stay on" keeps this tab's
 * page and conversation as they are, since the tab never left its workspace.
 */
type SwitchResult = { error?: string; accountId?: string } | void | undefined;

/** A server action that redirected (an older build's answer; Next rejects the call with this). */
function isRedirect(e: unknown): boolean {
  const digest = (e as { digest?: unknown } | null)?.digest;
  return typeof digest === 'string' && digest.startsWith('NEXT_REDIRECT');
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

/**
 * The phone top bar's slot for the chat's buttons, while the screen is a
 * phone's. Read in the render: `narrow` is only true in the browser, after
 * the first paint, and the shell's bar is on the page by then.
 */
function topBarSlot(narrow: boolean): HTMLElement | null {
  return narrow ? document.getElementById(MOBILE_TOP_BAR_ACTIONS_ID) : null;
}

/** The phone top bar's slot for the Chat and Preview tabs, between the menu and the chat's buttons (same reading as `topBarSlot`). */
function topBarTabsSlot(narrow: boolean): HTMLElement | null {
  return narrow ? document.getElementById(MOBILE_TOP_BAR_TABS_ID) : null;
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
 *  - the history of the person's dForms conversations, floating over the
 *    chat; opening one resumes it, and it reads again while open;
 *  - the page's own figures (forms, submissions, Recent activity) read again
 *    (`router.refresh()`) at the end of a turn in which Dapti wrote;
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
  accountName,
  accountCode,
  locale,
  timeZone,
  showAttribution,
  analytics,
  allowance = null,
  switchWorkspace,
  start,
  greeting,
  startCards,
  onboardingArrival = null,
}: {
  m: DaptiMessages;
  home: HomeMessages;
  /**
   * The person just finished the wizard choosing Dapti (`?start=chat&use_case=`),
   * or signed up on their way to a playbook (`&flow=recursos&guide=`): it starts
   * that onboarding script (`dapti-script.tsx`), once per workspace.
   */
  onboardingArrival?: DaptiScriptArrival | null;
  /**
   * The home that is only the chat: the recent conversations under the empty
   * chat are drawn with this copy. Absent, they are not drawn.
   */
  start?: StartMessages;
  /** The empty chat's heading with the person's name; absent, the generic one. */
  greeting?: string;
  /** Under the empty chat, above the recent conversations: the start banners. */
  startCards?: ReactNode;
  previewM: EditorMessages['preview'];
  builderHref: string;
  daptaUrl: string | null;
  /**
   * The workspace's id: the tab keeps its chat under it (its code can change),
   * and pins it on every chat call, so a switch in another tab is refused and
   * named instead of followed (`lib/dapti/workspace-pin.ts`).
   */
  accountId: string;
  /** The workspace's name, for the card that names both workspaces after a switch elsewhere. */
  accountName?: string;
  accountCode: string;
  locale: string;
  timeZone: string;
  showAttribution: boolean;
  analytics: DaptiAnalyticsContext;
  /** The counter, the links and the memory note, or their promise (`lib/dapti/usage-server.ts`). */
  allowance?: DaptiAllowance;
  /** Moves dForms to a workspace (`switchWorkspaceAction`): "Stay on" after a switch in another tab. */
  switchWorkspace?: (accountId: string) => Promise<SwitchResult>;
}) {
  // Every chat call of this tab names its workspace. Pinned while rendering,
  // so the first calls of the chat, the history and the preview carry it too;
  // let go when the home leaves (another workspace's home pins its own).
  useState(() => pinDaptiWorkspace(accountId));
  useEffect(() => pinDaptiWorkspace(accountId), [accountId]);
  const tabWorkspace = useMemo(() => ({ accountId, name: accountName || accountCode }), [accountId, accountName, accountCode]);
  const stayInWorkspace = useCallback(async (): Promise<boolean> => {
    if (!switchWorkspace) return false;
    try {
      const res = await switchWorkspace(accountId);
      return !res?.error;
    } catch (e) {
      return isRedirect(e);
    }
  }, [switchWorkspace, accountId]);
  // "Reload in <the workspace another tab switched to>": the cookie already
  // names it, so this tab lands on its home the way every switch does (the
  // overlay, an empty chat, the page replaced), not a bare reload.
  const { land } = useWorkspaceSwitch();
  const reloadInWorkspace = useCallback((current: { accountId: string; name: string }) => land(current), [land]);
  const narrow = useNarrow();
  /**
   * Coming back to the home while the turn the person left is still running,
   * or over with no chat on screen to see it end (`lib/dapti/live-turn.ts`):
   * the conversation is drawn from that turn at once, and the chat picks it
   * up. Like the snapshot, never on the server nor on a reload.
   */
  const [leftTurn] = useState(() => (typeof window === 'undefined' ? null : (liveTurnFor(accountId) as DaptiChatTurn | null)));
  /**
   * Coming back to the home in the same page life (a client navigation): what
   * it showed of the open conversation, drawn at once (`home-snapshot.ts`).
   * Never on the server nor on a reload (the map starts empty), so the
   * hydration render agrees with the server's.
   */
  const [snapshot] = useState(() =>
    typeof window === 'undefined' || leftTurn || analytics.fromOnboarding || readInflight(accountId)
      ? null
      : readHomeSnapshot(accountId, readStoredConversation(accountId)),
  );
  /**
   * What the home draws at once: the live turn's conversation, else the
   * snapshot. With a live turn, the conversation is the one this tab stored:
   * a turn that named its conversation while the person was away names it to
   * this home too, when the chat hands it the events it missed.
   */
  const [first] = useState(() =>
    leftTurn
      ? {
          conversationId: readStoredConversation(accountId),
          messages: leftTurn.messages,
          formIds: leftTurn.preview?.formIds ?? [],
          previewAside: leftTurn.preview?.previewAside ?? false,
        }
      : snapshot,
  );
  const [chatKey, setChatKey] = useState(0);
  const [resumed, setResumed] = useState<Resumed | null>(() =>
    leftTurn
      ? { conversationId: leftTurn.conversationId, messages: leftTurn.messages, formIds: first!.formIds, previewAside: first!.previewAside }
      : snapshot
        ? { conversationId: snapshot.conversationId, messages: snapshot.messages, formIds: snapshot.formIds, previewAside: snapshot.previewAside }
        : null,
  );
  const [conversationId, setConversationId] = useState<string | null>(first?.conversationId ?? null);
  const [started, setStarted] = useState(Boolean(first));
  const startedRef = useRef(started);
  startedRef.current = started;
  const [touched, setTouched] = useState<TouchedForm[]>(() => (first?.formIds ?? []).map((id) => ({ id, name: null })));
  // The wizard's arrival with its demo: the preview is drawn with it from the
  // server's markup, the build's empty canvas first (`useDaptiScript`), so the
  // page does not change its columns once it runs.
  const [arrivalDemoId] = useState<string | null>(() =>
    !first && analytics.fromOnboarding && onboardingArrival?.flow === 'general' && onboardingArrival.demo
      ? (readDemo(onboardingArrival.demo)?.formId ?? null)
      : null,
  );
  const [activeFormId, setActiveFormId] = useState<string | null>(first?.formIds[first.formIds.length - 1] ?? arrivalDemoId);
  /** The form Dapti edited (not created) in the running turn: its first read opens on what the draft changed. */
  const [editedFormId, setEditedFormId] = useState<string | null>(null);
  const activeFormRef = useRef(activeFormId);
  activeFormRef.current = activeFormId;
  const touchedRef = useRef(touched);
  touchedRef.current = touched;
  /**
   * The turn worked on a folder or a link page, not on a form: the preview
   * steps aside (its forms stay in the switcher) until a form write or the
   * person brings it back.
   */
  const [previewAside, setPreviewAside] = useState(Boolean(first?.previewAside));
  const previewAsideRef = useRef(previewAside);
  previewAsideRef.current = previewAside;
  /** A write of this turn showed or refreshed a form: a folder write later in it keeps the preview. */
  const shownThisTurn = useRef(false);
  /**
   * The forms the person closed in the preview during this conversation:
   * Dapti writing to one, or the conversation turning to it again, never
   * opens it on its own. "Show preview" brings it back.
   */
  const [closedForms, setClosedForms] = useState<string[]>(() => readClosedForms(first?.conversationId ?? null));
  const closedRef = useRef(closedForms);
  closedRef.current = closedForms;
  /** The forms the running turn read, one by one (`formReadBy`): exactly one means it was about that form. */
  const readThisTurn = useRef(new Set<string>());
  /** On a phone, how many of Dapti's answers changed or opened the form since Preview was last open. */
  const [previewNews, setPreviewNews] = useState(0);
  const [version, setVersion] = useState(0);
  const [tab, setTab] = useState<'chat' | 'preview'>('chat');
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const [historyOpen, setHistoryOpen] = useState(false);
  /** Goes up at the end of each turn: the open Conversations panel reads again. */
  const [historyVersion, setHistoryVersion] = useState(0);
  const historyAnchor = useRef<HTMLDivElement | null>(null);
  const router = useRouter();
  /** A dForms write of the turn went through: the page's figures are read again when it ends. */
  const wroteThisTurn = useRef(false);
  const [resumeError, setResumeError] = useState(false);
  /** Dapti ended its last turn on a question and the person has not answered yet. */
  const [waiting, setWaiting] = useState(() => endsWaiting(first?.messages));
  const [dockH, onDockResize] = useDockSpace(narrow);
  const sectionRef = useRef<HTMLElement | null>(null);
  /** The tab's key for this workspace's chat (`conversation-store.ts`). */
  const workspace = accountId;
  /** The open conversation, for the in-flight marker written as a message goes out. */
  const conversationRef = useRef<string | null>(first?.conversationId ?? null);
  /** The script's handle, for the callbacks defined before it (`useDaptiScript`). */
  const scriptRef = useRef<DaptiScriptHandle | null>(null);
  /** A turn of this conversation changed a form: Preview takes over on a phone when it ends. */
  const changedThisTurn = useRef(false);
  const narrowRef = useRef(narrow);
  narrowRef.current = narrow;
  /** `chat_started` goes once per new conversation, not per message nor per resumed one. */
  const announced = useRef(Boolean(first));
  /**
   * The person already sent a message, opened a conversation or started a new
   * one: what the page restores on mount, if it answers later, must not
   * replace it (and abort a turn they are waiting for).
   */
  const acted = useRef(Boolean(leftTurn));
  /**
   * The mount is still looking for the conversation this tab had open: the
   * cards and the recent conversations under the empty chat wait, so they do
   * not flash before a restored conversation fills the chat.
   */
  const [restoring, setRestoring] = useState(!first);
  /**
   * This tab keeps a conversation the mount will look for: until the read
   * answers, the home draws it as a conversation that is loading, never the
   * empty start page. Read while rendering (the server, which cannot see the
   * tab's storage, says no; the browser corrects it as it hydrates, under the
   * layout's `restoreProbeScript`).
   */
  const restoreHint = useSyncExternalStore(
    subscribeNever,
    () => !analytics.fromOnboarding && hasConversationToRestore(workspace),
    () => false,
  );
  /** A script this workspace keeps running with no conversation yet (`hasRunningScript`). */
  const scriptHint = useSyncExternalStore(subscribeNever, () => hasRunningScript(workspace), () => false);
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

  /**
   * `forms_dapti_turn_empty`: a turn Dapti finished with no text. Once per
   * turn in this tab (`claimEmptyTurn`): a reload, or the same turn found
   * again after a drop, never reports it twice.
   */
  const reportEmptyTurn = useCallback(
    (empty: DaptiEmptyTurn, key: { messageId: string | null; at: number | null }, recovered: boolean) => {
      if (!claimEmptyTurn(emptyTurnKey({ conversationId: empty.conversationId, messageId: key.messageId, at: key.at }))) return;
      captureEvent('dapti_turn_empty', {
        ...props(),
        ...emptyTurnProperties(empty, { surface: 'home', inScript: scriptRef.current?.active === true, recovered }),
      });
    },
    [props],
  );

  /** On a phone, the person has Preview open: putting it aside would take them to Chat. */
  const lookingAtPreview = useCallback(() => narrowNow(narrowRef.current) && tabRef.current === 'preview', []);

  // The phone's tab changes here and nowhere else, and only for something the
  // person did: never at the end of a turn, of the walk or of a late read.
  //
  // Opening Preview adds one history entry, so the phone's own back closes it;
  // leaving it any other way takes that entry back out, or the next back would
  // do nothing. Same address, and `pushState` as Next's router patches it: the
  // page is not read again.
  const previewEntry = useRef(false);
  const goToPreview = useCallback(() => {
    setPreviewNews(0);
    if (!narrowNow(narrowRef.current)) return;
    setTab('preview');
    if (previewEntry.current) return;
    previewEntry.current = true;
    window.history.pushState({ [PREVIEW_ENTRY]: true }, '', window.location.href);
  }, []);
  const goToChat = useCallback(() => {
    setTab('chat');
    // The walk would go on behind the chat, holding its buttons back.
    if (tabRef.current === 'preview') scriptRef.current?.onPreviewInteract();
    if (!previewEntry.current) return;
    previewEntry.current = false;
    window.history.back();
  }, []);
  const spentEntry = useRef(false);
  useEffect(() => {
    // A page drawn again on that entry (a reload, back from the builder) opens
    // on Chat, so it leaves the entry (once): back does not stop on it.
    if (window.history.state?.[PREVIEW_ENTRY] && !spentEntry.current) {
      spentEntry.current = true;
      window.history.back();
    }
    // The entry the browser lands on says the tab: forward into the preview's
    // opens it again, and any other closes it.
    const onPop = (event: PopStateEvent) => {
      const onEntry = Boolean(event.state?.[PREVIEW_ENTRY]);
      if (onEntry === previewEntry.current) return;
      previewEntry.current = onEntry;
      if (onEntry) {
        setPreviewNews(0);
        setTab('preview');
        return;
      }
      if (tabRef.current === 'preview') scriptRef.current?.onPreviewInteract();
      setTab('chat');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  // The page read again after a write (`router.refresh`) writes the entry over
  // with the router's own state: it is marked again after that render. In a
  // task of its own: the router also renders in the middle of a `popstate`,
  // before `onPop` has run, and would get the chat's entry marked.
  useEffect(() => {
    if (!previewEntry.current) return;
    const timer = window.setTimeout(() => {
      if (!previewEntry.current || window.history.state?.[PREVIEW_ENTRY]) return;
      window.history.replaceState({ [PREVIEW_ENTRY]: true }, '', window.location.href);
    }, 0);
    return () => window.clearTimeout(timer);
  });

  /** Show a form in the preview; false when it stays out of sight (the person closed it). */
  const showForm = useCallback((id: string): boolean => {
    setTouched((list) => (list.some((f) => f.id === id) ? list : [...list, { id, name: null }]));
    // A form the person closed stays closed: only read again in place when it
    // is the one the preview keeps (so "Show preview" brings back its draft).
    if (closedRef.current.includes(id)) {
      if (activeFormRef.current === id) setVersion((n) => n + 1);
      return false;
    }
    setActiveFormId(id);
    setPreviewAside(false);
    setVersion((n) => n + 1);
    return true;
  }, []);

  /** The conversation the chat is in, kept in the tab for a reload. */
  const keepConversation = useCallback(
    (id: string | null) => {
      // A form closed before the first turn named its conversation goes with
      // it; another conversation (resumed, new) never inherits this list.
      const firstName = conversationRef.current === null && id !== null;
      conversationRef.current = id;
      setConversationId(id);
      storeConversation(workspace, id);
      if (id) scriptRef.current?.onConversation(id);
      if (firstName && closedRef.current.length) storeClosedForms(id, closedRef.current);
    },
    [workspace],
  );

  const onQuestion = useCallback((question: string) => {
    acted.current = true;
    scriptRef.current?.onQuestion(question);
    // Until the turn ends, a reload knows a turn was running and what it asked.
    storeInflight(workspace, { conversationId: conversationRef.current, question, sentAt: Date.now() });
    startedRef.current = true;
    setStarted(true);
    changedThisTurn.current = false;
    wroteThisTurn.current = false;
    shownThisTurn.current = false;
    readThisTurn.current = new Set();
    // Only a form this turn edits opens on what its draft changed.
    setEditedFormId(null);
    // Any message answers the question Dapti waited on; one the person sends
    // from Preview shows Dapti working on Chat. One the script sends by itself
    // leaves them where they are.
    setWaiting(false);
    if (!scriptRef.current?.sendingAlone()) goToChat();
    if (announced.current) return;
    announced.current = true;
    captureEvent('chat_started', props());
  }, [props, workspace, goToChat]);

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

      if (isDformsWriteResult(event)) wroteThisTurn.current = true;
      const read = formReadBy(event);
      if (read) readThisTurn.current.add(read);

      const change = previewChangeFor(event);
      if (change?.kind === 'form') {
        if (!change.created) setEditedFormId(change.formId);
        else scriptRef.current?.onFormCreated(change.formId);
        // A write to a form the person closed changes nothing in sight.
        if (showForm(change.formId)) {
          changedThisTurn.current = true;
          shownThisTurn.current = true;
        }
      } else if (change?.kind === 'refresh') {
        setVersion((n) => n + 1);
        changedThisTurn.current = true;
        shownThisTurn.current = true;
      } else if (change?.kind === 'quiet') {
        // Nothing to show for it: the form on screen is read again only when
        // the write was about it (its slug, its published state), in place.
        if (change.formId === null || change.formId === activeFormRef.current) setVersion((n) => n + 1);
      } else if (change?.kind === 'elsewhere') {
        // A folder or a link page: the form on screen is not what the turn is about.
        // On a phone with Preview open it stays: closing it would take the person to Chat.
        if (!shownThisTurn.current && !lookingAtPreview()) setPreviewAside(true);
      } else if (change?.kind === 'deleted') {
        // Read and then deleted in the same turn: nothing to open at its end.
        readThisTurn.current.delete(change.formId);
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

      // Every write that names a form (its content, its link, its removal):
      // a builder of that form open in another tab checks it at once and
      // names Dapti in what it shows. Same origin only, the form id only.
      if (change && 'formId' in change && change.formId) announceFormWrite(change.formId);
    },
    [props, showForm, keepConversation, workspace, lookingAtPreview],
  );

  // The turn's stream is over. A turn the chat still looks for (a dropped
  // connection) or that it left mid answer (the page went away) keeps its
  // marker; every other one is done with it.
  //
  // On a phone the tab stays as the person left it: Chat marks Preview as new
  // when the form changed, and Preview says when Dapti waits for an answer.
  const onTurnEnd = useCallback(
    (outcome: DaptiTurnOutcome, turn: DaptiTurnEnd) => {
      if (outcome === 'dropped' || outcome === 'detached') return;
      storeInflight(workspace, null);
      // Dapti finished with nothing to read (after a tool, often): reported
      // once, before the script moves on, so it says whether the script ran it.
      if (turn.empty) reportEmptyTurn(turn.empty, { messageId: turn.empty.messageId, at: null }, false);
      // Whether it wrote and which card it closed on: the script shows its
      // next steps only under a form Dapti really built or adapted, and never
      // over a closing card of the engine's own (the demo's extras).
      scriptRef.current?.onTurnEnd(outcome === 'finished', undefined, {
        wrote: wroteThisTurn.current,
        ...(turn.closingId ? { closingId: turn.closingId } : {}),
      });
      // The page's figures follow what Dapti wrote; the open history lists
      // the conversation it may have just started.
      if (wroteThisTurn.current) router.refresh();
      wroteThisTurn.current = false;
      setHistoryVersion((n) => n + 1);
      let changed = changedThisTurn.current;
      changedThisTurn.current = false;
      // A turn that wrote nothing to show and read exactly one form was about
      // that form: the preview opens on it (its draft, when one is pending).
      // A list-type question (no form, or several) opens nothing.
      const reads = [...readThisTurn.current];
      readThisTurn.current = new Set();
      if (outcome === 'finished' && !shownThisTurn.current && reads.length === 1 && !closedRef.current.includes(reads[0]!)) {
        changed = changed || activeFormRef.current !== reads[0] || previewAsideRef.current;
        showForm(reads[0]!);
      }
      setWaiting(turn.waiting);
      if (!narrowNow(narrowRef.current)) return;
      // A phone stays on the tab it is on. From Chat, Preview counts the
      // answers that changed or opened the form, and the person goes to it when they want.
      if (changed && outcome === 'finished' && tabRef.current === 'chat') setPreviewNews((n) => n + 1);
    },
    [workspace, router, showForm, reportEmptyTurn],
  );

  // A stored answer stands in for a turn whose stream was lost: what the
  // stream would have done when it ended, whether the chat found it
  // (`onRecovery`) or the page's mount did. The forms it created that the page
  // did not report yet are reported, and a phone shows the form it touched.
  // The stored trace keeps no tool output: the form id is the answer's one
  // form when it has exactly one, and null otherwise. `inPreview` is the form
  // the preview had before the answer (null: none, or it was aside).
  const endRecoveredTurn = useCallback(
    (reply: DaptiStoredAssistantMessage, reported: number, conversationId: string | null, inPreview: string | null) => {
      // A stored answer with no text, no files and no reports: the turn ended empty upstream.
      if (!reply.text.trim()) {
        const lastTool = reply.tools.length ? reply.tools[reply.tools.length - 1]!.name : null;
        reportEmptyTurn(
          {
            ...NO_TURN_FACTS,
            lastTool,
            conversationId,
            hasFiles: reply.documents.length > 0 || reply.artifacts.length > 0,
          },
          { messageId: null, at: reply.createdAt },
          true,
        );
      }
      const created = reply.tools.filter((t) => t.status === 'done' && bareDformsTool(t.name) === 'create_form').length;
      const formId = reply.formIds.length === 1 ? reply.formIds[0]! : null;
      for (let i = reported; i < created; i++) captureEvent('form_created_in_chat', { ...props(), form_id: formId, recovered: true });
      // The script's first turn ends here too, found late or on a reload: its next steps show.
      const closing = waitingBlock(reply.text);
      scriptRef.current?.onTurnEnd(true, reply.formIds, {
        wrote: wroteThisTurn.current || replyWroteDforms(reply),
        ...(closing?.type === 'dcb-select' && closing.id ? { closingId: closing.id } : {}),
      });
      const changedLive = changedThisTurn.current;
      changedThisTurn.current = false;
      // What the live stream would have done at its end: the page's figures
      // follow a write, and the open history reads again.
      if (wroteThisTurn.current || replyWroteDforms(reply)) router.refresh();
      wroteThisTurn.current = false;
      setHistoryVersion((n) => n + 1);
      const wroteForm = reply.tools.some((t) => t.status === 'done' && leavesForm(t.name));
      // A write that names no form (the brand kit) is about the one in the preview: read again, as live.
      const refreshed = wroteForm && !reply.formIds.length && inPreview !== null;
      if (refreshed) setVersion((n) => n + 1);
      // The same rule as a turn that ended live (`onTurnEnd`).
      const asks = closing !== null;
      setWaiting(asks);
      if (!narrowNow(narrowRef.current)) return;
      // An answer that only links to the form already in the preview changed nothing.
      const open = reply.formIds.filter((id) => !closedRef.current.includes(id));
      const changed = changedLive || refreshed || (open.length > 0 && (wroteForm || open[open.length - 1] !== inPreview));
      if (changed && tabRef.current === 'chat') setPreviewNews((n) => n + 1);
    },
    [props, router, reportEmptyTurn],
  );

  // A lost turn was found again (or not in time): the marker goes, and the
  // forms the stored answer touched show in the preview.
  const onRecovery = useCallback(
    (found: DaptiRecovered | null) => {
      const reported = readInflight(workspace)?.created ?? 0;
      storeInflight(workspace, null);
      if (!found) {
        // Nothing found in time: the turn is over for the script too.
        scriptRef.current?.onTurnEnd(false);
        // A write the stream already reported did run.
        if (wroteThisTurn.current) router.refresh();
        wroteThisTurn.current = false;
        return;
      }
      if (found.conversationId !== conversationRef.current) keepConversation(found.conversationId);
      const inPreview = previewAsideRef.current ? null : activeFormRef.current;
      found.reply.formIds.forEach(showForm);
      // The same rule as the live stream (`onStreamEvent`).
      if (found.reply.previewAside && !found.reply.formIds.length && !lookingAtPreview()) setPreviewAside(true);
      endRecoveredTurn(found.reply, reported, found.conversationId, inPreview);
    },
    [workspace, keepConversation, showForm, endRecoveredTurn, router, lookingAtPreview],
  );

  // A deleted form leaves the last other one on screen, if there is one.
  // One the person closed stays out of sight: "Show preview" brings it back.
  useEffect(() => {
    if (activeFormId !== null || !touched.length) return;
    const next = touched[touched.length - 1]!.id;
    setActiveFormId(next);
    if (closedRef.current.includes(next)) setPreviewAside(true);
  }, [activeFormId, touched]);

  // A tap on a publish card: its form in the preview, on the screen the card
  // pictures. One the person closed comes back, as with "Show preview".
  const [openAt, setOpenAt] = useState<{ formId: string; key: string | null } | null>(null);
  const onOpened = useCallback(() => setOpenAt(null), []);
  const openFromCard = useCallback(
    (formId: string, key: string | null) => {
      if (closedRef.current.includes(formId)) {
        closedRef.current = closedRef.current.filter((f) => f !== formId);
        setClosedForms(closedRef.current);
        storeClosedForms(conversationRef.current, closedRef.current);
      }
      setOpenAt({ formId, key });
      showForm(formId);
      goToPreview();
    },
    [showForm, goToPreview],
  );
  const formOpener = useMemo(() => ({ open: openFromCard, activeFormId }), [openFromCard, activeFormId]);

  // The form the live preview last read, for the choice cards in the chat (the
  // font or color in use, the sample line), and what a hover over one of
  // their options draws on it for now (`dapti-choice.tsx`): nothing is saved.
  const [loadedForm, setLoadedForm] = useState<DaptiPreviewForm | null>(null);
  const [choiceOverride] = useState(createChoiceOverrideStore);
  const onLoaded = useCallback((form: DaptiPreviewForm) => {
    setLoadedForm(form);
    setTouched((list) => list.map((f) => (f.id === form.id && f.name !== form.name ? { ...f, name: form.name } : f)));
  }, []);

  const onGone = useCallback((id: string) => {
    setTouched((list) => list.filter((f) => f.id !== id));
    setActiveFormId((current) => (current === id ? null : current));
    // The onboarding demo deleted meanwhile: the script goes on without it.
    scriptRef.current?.onFormGone(id);
  }, []);

  // The scripted onboarding (`dapti-script.tsx`). Called before the mount
  // effect below: its own mount may hand that one the script's conversation.
  const sendRef = useRef<((text: string) => void) | null>(null);
  const onScriptPublished = useCallback(
    (formId: string) => {
      if (activeFormRef.current === formId) setVersion((n) => n + 1);
      router.refresh();
      announceFormWrite(formId);
    },
    [router],
  );
  /**
   * The script's demo walk asks for the preview ("See the tour") or gives the
   * phone back to Chat when the person closes it. A demo the person closed comes back.
   */
  const demoShown = useRef<string | null>(null);
  const onScriptPreview = useCallback(
    (show: boolean) => {
      if (!show) {
        goToChat();
        return;
      }
      const id = scriptRef.current?.demoFormId ?? activeFormRef.current;
      if (id && closedRef.current.includes(id)) {
        const next = closedRef.current.filter((f) => f !== id);
        closedRef.current = next;
        setClosedForms(next);
        storeClosedForms(conversationRef.current, next);
      }
      if (id) showForm(id);
      goToPreview();
    },
    [showForm, goToPreview, goToChat],
  );
  // The form from the chat, in one tap: on a phone only, where it is a tab
  // away. Placed by the chat (under an answer) and by the script (its step).
  const openForm = useCallback(() => onScriptPreview(true), [onScriptPreview]);
  const formCard = useMemo(
    () =>
      narrow && activeFormId !== null ? (
        <DaptiFormCard form={loadedForm?.id === activeFormId ? loadedForm : null} label={home.viewForm} m={m} onOpen={openForm} />
      ) : null,
    [narrow, activeFormId, loadedForm, home.viewForm, m, openForm],
  );
  const script = useDaptiScript({
    workspace,
    accountCode,
    m,
    arrival: analytics.fromOnboarding ? onboardingArrival : null,
    conversationId,
    chatStarted: started || restoring,
    sendRef,
    previewForm: loadedForm,
    activeFormId,
    eventProps: props,
    onPublished: onScriptPublished,
    phone: narrow,
    previewInSight: !narrow && activeFormId !== null && !previewAside,
    onShowPreview: onScriptPreview,
    formCard,
  });
  scriptRef.current = script;

  // The onboarding demo opens in the preview, as a form Dapti made would, once
  // per demo in this page life (the person may close it; "See the tour" brings
  // it back). A phone marks Preview as new instead of leaving Chat.
  const scriptDemo = script.demoFormId;
  useEffect(() => {
    if (!scriptDemo || demoShown.current === scriptDemo) return;
    demoShown.current = scriptDemo;
    // Already drawn from the server's markup: it is not read a second time.
    const drawn = scriptDemo === arrivalDemoId && activeFormRef.current === scriptDemo;
    if (drawn) setTouched((list) => (list.some((f) => f.id === scriptDemo) ? list : [...list, { id: scriptDemo, name: null }]));
    if ((drawn || showForm(scriptDemo)) && narrowNow(narrowRef.current)) setPreviewNews((n) => Math.max(n, 1));
  }, [scriptDemo, showForm, arrivalDemoId]);

  // The person's hand inside the preview's frame stops the demo's walk. A tap
  // or a key in there never reaches this page (the frame is its own document),
  // so the home listens in the frame itself: it is same-origin (`/preview`),
  // and every load of it is a new document, so the listeners go on again at
  // each load. On iOS Safari a tap on a part of the form that takes no focus
  // may not blur this window at all, so the blur alone cannot tell.
  //
  // A focus moving into the frame with no tap or key behind it is the screen
  // the walk just opened focusing its own field (the contact step does): no
  // one's hand. While the walk plays, that focus goes back where it was.
  const previewBoxRef = useRef<HTMLDivElement | null>(null);
  const tourOnRef = useRef(false);
  tourOnRef.current = script.tourFocus !== null || script.building;
  useEffect(() => {
    let inputAt = 0;
    let frame = 0;
    let outside: HTMLElement | null = null;
    // Keyed by the frame's document: each load brings a new one.
    const hooked = new Map<Document, () => void>();
    const INPUTS = ['pointerdown', 'touchstart', 'keydown'] as const;
    const inPreview = (el: Element | null): el is HTMLIFrameElement =>
      el instanceof HTMLIFrameElement && Boolean(previewBoxRef.current?.contains(el));

    const hook = (el: HTMLIFrameElement) => {
      let doc: Document | null = null;
      try {
        // A frame of another origin throws here; the preview never is one.
        doc = el.contentDocument;
      } catch {
        return;
      }
      if (!doc || hooked.has(doc)) return;
      const onInput = () => {
        if (!previewBoxRef.current?.contains(el)) return;
        inputAt = Date.now();
        scriptRef.current?.onPreviewInteract();
      };
      for (const type of INPUTS) doc.addEventListener(type, onInput, { capture: true, passive: true });
      hooked.set(doc, () => {
        for (const type of INPUTS) doc.removeEventListener(type, onInput, { capture: true });
      });
    };
    const hookAll = () => {
      previewBoxRef.current?.querySelectorAll('iframe').forEach(hook);
    };
    // `load` does not bubble, but the capture phase still passes the document.
    const onLoad = (e: Event) => {
      if (inPreview(e.target as Element)) hook(e.target as HTMLIFrameElement);
    };
    // Tab from the page into the frame is the person too.
    const onPageKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') inputAt = Date.now();
    };
    // Where the focus was before the frame took it, to hand it back there.
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && !(el instanceof HTMLIFrameElement)) outside = el;
    };
    const onBlur = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const el = document.activeElement;
        if (!inPreview(el)) return;
        if (Date.now() - inputAt < INPUT_FOCUS_MS) {
          scriptRef.current?.onPreviewInteract();
          return;
        }
        if (!tourOnRef.current) return;
        if (outside?.isConnected) outside.focus({ preventScroll: true });
        else el.blur();
      });
    };

    hookAll();
    document.addEventListener('load', onLoad, true);
    document.addEventListener('focusin', onFocusIn);
    window.addEventListener('keydown', onPageKey, true);
    window.addEventListener('blur', onBlur);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('load', onLoad, true);
      document.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('keydown', onPageKey, true);
      window.removeEventListener('blur', onBlur);
      for (const off of hooked.values()) off();
      hooked.clear();
    };
  }, []);

  /** `byPerson`: they opened it or asked for a new one; a conversation the page read again keeps their tab. */
  const reset = (next: Resumed | null, byPerson = true) => {
    // Another conversation (or none): a turn still running in the one going
    // away ends here, as it did when the chat went away with it.
    dropLiveTurn(workspace);
    // Only "New chat" resets to nothing; what the mount restores always has a conversation.
    if (!next) {
      acted.current = true;
      // Nothing to restore any more: the empty start page shows at once.
      setRestoring(false);
      keepHomeSnapshot(workspace, null);
    }
    setResumed(next);
    // The forms closed in the conversation coming in, before anything reads
    // the list: never the ones of the conversation going away.
    const closed = readClosedForms(next?.conversationId ?? null);
    closedRef.current = closed;
    setClosedForms(closed);
    keepConversation(next?.conversationId ?? null);
    // A turn caught mid answer keeps its marker until its reply is found.
    if (!next?.recovery) storeInflight(workspace, null);
    setStarted(Boolean(next?.messages.length));
    // Each form once, where the conversation last showed it: the last one is shown.
    const ordered = next?.formIds ?? [];
    setTouched(ordered.map((id) => ({ id, name: null })));
    const last = ordered[ordered.length - 1] ?? null;
    setActiveFormId(last);
    setEditedFormId(null);
    // A form the person closed in it stays closed after a reload or a resume.
    // A conversation the page read again does not take the person off Preview.
    const aside = Boolean(next?.previewAside) && (byPerson || !lookingAtPreview());
    setPreviewAside(aside || (last !== null && closed.includes(last)));
    setPreviewNews(0);
    setVersion((n) => n + 1);
    if (byPerson) goToChat();
    // A resumed conversation that ended on a question still waits for it.
    setWaiting(endsWaiting(next?.messages));
    setHistoryOpen(false);
    setResumeError(false);
    changedThisTurn.current = false;
    wroteThisTurn.current = false;
    shownThisTurn.current = false;
    readThisTurn.current = new Set();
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
      const res = await daptiFetch(`/api/dapti/conversations/${encodeURIComponent(id)}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      // Another conversation: a running script ends here.
      scriptRef.current?.leave();
      reset(resumedFrom((await res.json()) as DaptiResumedConversation));
      // Another conversation over the one on screen: the rail rests collapsed
      // again even if the person opened it during the last one.
      rearmRailAutoCollapse();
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
    dropOtherLiveTurns(workspace);
    // The turn the person left is drawn already, and the chat picks it up.
    if (leftTurn) return;
    // Drawn at once from what the home showed before the person left it, then
    // read again behind it: the conversation may have gone on meanwhile (in
    // another tab, an answer stored late). Only a different conversation
    // replaces what is on screen, and never once the person acted.
    if (snapshot) {
      let live = true;
      void fetchConversation(snapshot.conversationId).then((stored) => {
        if (!live || acted.current || !stored || stored === 'gone') return;
        const next = resumedFrom(stored);
        const shown = snapshot.messages;
        const same =
          next.messages.length === shown.length &&
          next.messages.every((m, i) => m.role === shown[i]!.role && m.text === shown[i]!.text && m.status === shown[i]!.status);
        if (!same) resetRef.current(next, false);
      });
      return () => {
        live = false;
      };
    }
    if (analytics.fromOnboarding) {
      dropOnboardingParam();
      if (claimOnboardingStart(workspace)) {
        forgetConversation(workspace);
        setRestoring(false);
        return;
      }
    }
    const flight = readInflight(workspace);
    const id = flight ? flight.conversationId : readStoredConversation(workspace);
    if (!id && !flight) {
      setRestoring(false);
      return;
    }
    let live = true;
    // A read that hangs does not keep the start page away for the visit (the
    // server gives up on Dapti after 10 s): past this, the empty chat shows it.
    const cap = window.setTimeout(() => setRestoring(false), RESTORE_WAIT_MS);
    void (async () => {
      const stored = id ? await fetchConversation(id) : null;
      window.clearTimeout(cap);
      if (live) setRestoring(false);
      // The person moved on while it loaded: their turn or their pick stays.
      if (!live || acted.current) return;
      if (!flight) {
        if (stored === 'gone') forgetConversation(workspace);
        else if (stored) resetRef.current(resumedFrom(stored), false);
        return;
      }
      // A turn in flight is looked for even when its conversation is not
      // listed yet: it may be too new for the history.
      const conversation = stored === 'gone' ? null : stored;
      resetRef.current(resumedInFlight(flight, conversation), false);
      // Its answer landed before the page came back: the turn ends here.
      const found = conversation ? storedReplyFor(conversation.messages, flight.question, flight.sentAt) : null;
      if (!conversation || found?.kind !== 'reply') return;
      // The reset above already shows the answer's form: the one before it is read from the conversation.
      const before = conversation.messages.slice(0, conversation.messages.indexOf(found.reply));
      const inPreview = resumedPreviewAside(before) ? null : (resumedFormIds(before).pop() ?? null);
      endRecoveredRef.current(found.reply, flight.created ?? 0, conversation.conversationId ?? flight.conversationId ?? null, inPreview);
    })();
    return () => {
      live = false;
      window.clearTimeout(cap);
    };
    // Once per mount: the home is keyed by workspace.
  }, []);

  const panelsRef = useRef<HTMLDivElement | null>(null);
  const hasPreview = activeFormId !== null && !previewAside;
  /** The preview stepped aside and has a form to show again. */
  const canShowPreview = activeFormId !== null && previewAside;
  // Tall enough to work in once there is something in it; before that the chat
  // keeps its compact first look.
  // A conversation this tab keeps open is being read again: it is drawn as a
  // conversation (its bar, its composer, the messages loading), never as the
  // empty start page that the stored messages would replace a moment later.
  const loadingConversation = restoring && restoreHint && !resumed && !started;
  const tall = started || hasPreview || loadingConversation || script.active;
  // A tablet or a desktop in a conversation: the chat is the whole screen
  // and the rail rests collapsed (`lib/rail-auto-collapse.ts`), without
  // touching the person's saved choice; an empty chat ("New conversation")
  // and leaving the home give it back.
  const desktopFull = tall && !narrow;
  // The empty home: the greeting, the composer and the rest centred on the
  // screen (from `md`; a phone has its own start page).
  const startPage = !tall && !resumed && greeting !== undefined;
  const showTabs = hasPreview && narrow;
  // A hover draws on the preview only where both sit side by side; another form on screen drops it.
  const choicePreview = hasPreview && !showTabs ? choiceOverride.set : null;
  const choiceForm = hasPreview && loadedForm?.id === activeFormId ? loadedForm.config : null;
  useEffect(() => choiceOverride.set(null), [choiceOverride, activeFormId, hasPreview, showTabs]);
  const collapsed = showTabs && tab !== 'chat';
  // Dapti waits for an answer and the person is looking at the form instead.
  const waitingAside = waiting && showTabs && tab === 'preview';
  // The preview went away under the person (its form was deleted): the tab goes
  // with it, so the next form does not open by itself.
  useEffect(() => {
    if (narrow && !hasPreview && tab === 'preview') goToChat();
  }, [narrow, hasPreview, tab, goToChat]);

  // Between the start page and a conversation (the first message, one opened
  // or restored, "New conversation"), the home's box starts at its top: the
  // start page may have been scrolled down to its recent conversations, and
  // nothing else ever scrolls (`DAPTI_HOME_SCROLL`). A phone never scrolls
  // the page either: the chat already fills it (`usePhoneFit`).
  useLayoutEffect(() => {
    const box = sectionRef.current?.closest<HTMLElement>(DAPTI_HOME_SCROLL);
    if (box && box.scrollTop !== 0) box.scrollTop = 0;
  }, [desktopFull, chatKey]);

  // A reload drew the start page under the layout's `restoreProbeScript`,
  // hidden: it can show once the home knows what it draws. Not while the
  // render is still the server's (a conversation to restore, not read yet).
  useLayoutEffect(() => {
    const html = document.documentElement;
    if (!html.classList.contains(RESTORING_CLASS)) return;
    if (startPage && restoring && hasConversationToRestore(workspace)) return;
    // A script kept running before its first turn: its steps replace the start page once read.
    if (startPage && scriptHint && !script.active) return;
    html.classList.remove(RESTORING_CLASS);
  });

  // What the home shows, kept for a client navigation back to it (`home-snapshot.ts`).
  const chatMessages = useRef<DaptiChatMessage[]>(first?.messages ?? []);
  const saveSnapshot = useCallback(() => {
    const id = conversationRef.current;
    const forms = touchedRef.current.map((f) => f.id).filter((fid) => fid !== activeFormRef.current);
    if (activeFormRef.current) forms.push(activeFormRef.current);
    // A turn still running keeps what the preview shows beside it, for the
    // way back while it runs (the snapshot keeps only finished turns).
    const turn = liveTurnFor(workspace);
    if (turn) turn.preview = { formIds: forms, previewAside: previewAsideRef.current };
    keepHomeSnapshot(
      workspace,
      id ? { conversationId: id, messages: chatMessages.current, formIds: forms, previewAside: previewAsideRef.current } : null,
    );
  }, [workspace]);
  const onChatMessages = useCallback(
    (list: DaptiChatMessage[]) => {
      chatMessages.current = list;
      saveSnapshot();
    },
    [saveSnapshot],
  );
  useEffect(() => {
    if (!loadingConversation) saveSnapshot();
  }, [saveSnapshot, conversationId, touched, activeFormId, previewAside, loadingConversation]);

  // Layout effects: the rail folds and unfolds in the same frame as the
  // layout that asks for it, and leaving the home never paints the next page
  // with the rail still folded.
  // On a reload with a conversation kept in the tab, the hydration render is
  // the server's (no conversation yet): the rail is asked from here, in the
  // hydration commit and before its first paint, by reading the tab directly.
  // The wizard's arrival is asked for the same way from the hydration commit
  // (the server drew the rail collapsed for it, `lib/rail-arrival.ts`), until
  // the conversation it opens fills the screen and asks by itself.
  const arrivingRef = useRef(analytics.fromOnboarding);
  if (desktopFull) arrivingRef.current = false;
  useLayoutEffect(() => {
    const restoringNow =
      restoring && !resumed && !started && !analytics.fromOnboarding && !narrowNow(narrow) && hasConversationToRestore(workspace);
    const arrivingNow = arrivingRef.current && !narrowNow(narrow);
    setRailAutoCollapse(desktopFull || restoringNow || arrivingNow);
  }, [desktopFull, restoring]);
  useLayoutEffect(() => () => setRailAutoCollapse(false), []);

  // A phone, once the chat is going: the panel fills the screen between the
  // rows above it and the docked composer.
  // On a phone the buttons go up into the dashboard's top bar. Until the page
  // knows it is a phone (and on a desktop) they stay in their row, hidden
  // under `md` so nothing jumps on a phone's first paint; a phone page with no
  // top bar keeps the row.
  const actionsSlot = topBarSlot(narrow);
  const placeActions = (row: ReactNode) => (actionsSlot ? createPortal(row, actionsSlot) : row);
  // The tabs go up into the same bar, between the menu and those buttons, in
  // place of the wordmark; a phone page with no top bar keeps their own row.
  const tabsSlot = topBarTabsSlot(narrow);
  const tabsInBar = showTabs && tabsSlot !== null;
  const placeTabs = (tabs: ReactNode) => (tabsSlot ? createPortal(tabs, tabsSlot) : tabs);
  const phoneH = usePhoneFit(narrow, panelsRef, dockH, `${showTabs}:${tabsInBar}:${tall}:${Boolean(actionsSlot)}:${resumeError}`);

  const keyboard = usePhoneKeyboard(narrow, previewBoxRef);
  // A field of the list (the website, "Other" in a card) with the keyboard
  // open: the list moves until the field and its button show, once it has the
  // height the keyboard left it.
  useEffect(() => {
    if (keyboard !== 'aside') return;
    const log = panelsRef.current?.querySelector<HTMLElement>('[data-testid="dapti-log"]');
    const reveal = () => {
      const field = document.activeElement;
      if (!log || !isTextEntry(field) || !log.contains(field)) return;
      revealField(log, field, field.closest('form')?.querySelector('[type="submit"]') ?? null);
    };
    const frame = requestAnimationFrame(reveal);
    log?.addEventListener('focusin', reveal);
    return () => {
      cancelAnimationFrame(frame);
      log?.removeEventListener('focusin', reveal);
    };
  }, [keyboard, phoneH]);

  const phonePanel: CSSProperties | undefined =
    narrow && tall
      ? phoneH !== null
        ? { height: phoneH }
        : {
            height: `calc(100dvh - ${PHONE_TOP_BAR_PX + (actionsSlot ? 0 : PHONE_ACTIONS_ROW_PX) + (showTabs && !tabsInBar ? PHONE_TABS_ROW_PX : 0)}px - var(--dapti-dock-h, 0px))`,
            minHeight: 200,
          }
      : undefined;
  // A phone's start page (the home's empty chat): the chat takes the room
  // left between the top bar and the docked composer (and the keyboard, on
  // iOS), less the page's own spacing, so the greeting and the suggestions sit
  // in its middle instead of at the top of an empty screen.
  const phoneStart = narrow && !tall && !resumed && greeting !== undefined;
  const phoneStartPanel: CSSProperties | undefined = phoneStart
    ? phoneH !== null
      ? { height: phoneH }
      : {
          height: `calc(100dvh - ${PHONE_TOP_BAR_PX + (actionsSlot ? 0 : PHONE_ACTIONS_ROW_PX) + PHONE_START_PAGE_SPACE_PX}px - var(--dapti-dock-h, 0px) - var(--dapti-kb, 0px))`,
          minHeight: 240,
        }
    : undefined;

  // Dapti waits for the person on Chat while they look at the form.
  const waitingBar = (
    <div
      role="status"
      data-testid="dapti-waiting-bar"
      className="flex w-full shrink-0 items-center justify-between gap-2 rounded-2xl border border-signal-edge bg-signal/10 pl-4 pr-1 text-sm font-medium text-foreground"
    >
      <span className="min-w-0 truncate">{home.waiting.bar}</span>
      <button
        type="button"
        onClick={goToChat}
        data-testid="dapti-waiting-go"
        className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-foreground hover:bg-accent"
      >
        {home.waiting.goToChat}
        <i aria-hidden className="pi pi-arrow-right" style={{ fontSize: 12 }} />
      </button>
    </div>
  );

  return (
    <section
      ref={sectionRef}
      data-testid="dapti-home"
      data-tab={showTabs ? tab : undefined}
      // Read by the page around it (admin/page.tsx): a conversation on a
      // desktop, and a phone, each trim the page's padding to the chat's.
      data-dapti-full={desktopFull || undefined}
      data-dapti-phone={narrow || undefined}
      // The empty start page, hidden by globals.css while a reload restores a
      // conversation (`RESTORING_CLASS`).
      data-dapti-start-view={startPage || undefined}
      // The onboarding script in progress, from the first paint of an arrival
      // from the wizard: globals.css hides the shell's referral strip before
      // the script is stored and the shell reads it (`scriptOnScreen`).
      data-dapti-script-running={script.running || undefined}
      data-loading={loadingConversation || undefined}
      className={cn(
        'flex flex-col gap-3',
        // A conversation takes the home's whole box (admin/page.tsx), and only
        // its messages scroll; the start page fills it at least, centred (its
        // box scrolls when the start page is the taller one).
        narrow ? 'mb-0' : desktopFull ? 'md:min-h-0 md:flex-1' : 'mb-10',
        startPage && !narrow && 'md:mb-0 md:flex-1',
      )}
      style={narrow ? { scrollMarginTop: PHONE_TOP_BAR_PX } : undefined}
    >
      {placeActions(
      <div
        className={cn(
          'flex items-center justify-end',
          actionsSlot ? 'gap-1' : narrow ? 'gap-2' : 'hidden gap-2 md:flex',
          // In a conversation the row is the chat's own bar, pinned at the
          // top of the screen: edge to edge of the page, on the rail's surface
          // and closed by a line, so it reads apart from the messages under it.
          desktopFull && !actionsSlot && 'md:-mx-8 md:h-[52px] md:shrink-0 md:justify-between md:border-b md:border-border md:bg-sidebar md:px-8',
        )}
        data-testid="dapti-actions"
        data-bar={(desktopFull && !actionsSlot) || undefined}
      >
        {desktopFull && !actionsSlot ? (
          <span className="mr-auto flex min-w-0 items-center gap-2 text-sm font-semibold text-foreground" data-testid="dapti-bar-title">
            <DaptiAvatar size={24} className="shrink-0" />
            <span className="truncate">Dapti</span>
          </span>
        ) : null}
        {/* "What is Dapti?": the pop-up that introduces Dapti, on demand
            (the shell's, `DaptiInfoContext`; nothing outside the shell). */}
        <DaptiInfoButton />
        {canShowPreview ? (
          <button
            type="button"
            onClick={() => {
              // Brought back by the person: no longer closed.
              const id = activeFormRef.current;
              if (id && closedRef.current.includes(id)) {
                const next = closedRef.current.filter((f) => f !== id);
                setClosedForms(next);
                storeClosedForms(conversationRef.current, next);
              }
              setPreviewAside(false);
              setVersion((n) => n + 1);
              goToPreview();
            }}
            data-testid="dapti-preview-show"
            className={ACTION_BUTTON}
          >
            <i aria-hidden className={cn('pi pi-eye', ACTION_ICON)} />
            <span className={ACTION_LABEL}>{home.aside.show}</span>
          </button>
        ) : null}
        {/* The panel floats over the chat, anchored to its button: opening it
            never pushes the chat down. */}
        <div ref={historyAnchor} className="relative" data-testid="dapti-history-anchor">
          <button
            type="button"
            onClick={() => setHistoryOpen((open) => !open)}
            aria-expanded={historyOpen}
            aria-haspopup="dialog"
            data-testid="dapti-history-toggle"
            className={ACTION_BUTTON}
          >
            <i aria-hidden className={cn('pi pi-history', ACTION_ICON)} />
            <span className={ACTION_LABEL}>{home.history}</span>
          </button>
          {historyOpen ? (
            <DaptiHistory
              m={home}
              locale={locale}
              timeZone={timeZone}
              currentId={conversationId}
              refreshKey={historyVersion}
              anchor={historyAnchor}
              onClose={() => setHistoryOpen(false)}
              onOpen={(id) => void openConversation(id)}
            />
          ) : null}
        </div>
        {started || resumed || loadingConversation || script.active ? (
          <button
            type="button"
            onClick={() => {
              script.leave();
              reset(null);
            }}
            data-testid="dapti-new-chat"
            className={ACTION_BUTTON}
          >
            <i aria-hidden className={cn('pi pi-plus', ACTION_ICON)} />
            <span className={ACTION_LABEL}>{home.newChat}</span>
          </button>
        ) : null}
      </div>,
      )}
      {resumeError ? (
        <p className="text-sm text-muted-foreground" role="alert">
          {home.resumeError}
        </p>
      ) : null}

      {showTabs
        ? placeTabs(
            <div
              role="tablist"
              aria-label={home.tabsLabel}
              // In the top bar: a segmented control that fills the room between
              // the menu and the chat's buttons (the wordmark steps aside,
              // admin-shell.tsx). Each tab takes the width its words need and
              // the rest is shared, so "Vista previa" fits beside Chat at every
              // phone width (two equal halves cut it from 360 to 393 px). Its
              // count sits on the tab's corner, out of the row.
              data-top-bar-tabs={tabsInBar || undefined}
              className={cn(
                'rounded-full',
                tabsInBar ? 'flex h-11 w-full min-w-0 bg-muted' : 'grid grid-cols-2 gap-1 border border-border bg-card p-1',
              )}
              data-testid="dapti-tabs"
              data-in-bar={tabsInBar || undefined}
            >
              {(['chat', 'preview'] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  id={`dapti-tab-${id}`}
                  aria-selected={tab === id}
                  aria-controls={`dapti-panel-${id}`}
                  onClick={id === 'preview' ? goToPreview : goToChat}
                  data-testid={`dapti-tab-${id}`}
                  className={cn(
                    'relative inline-flex min-w-0 items-center justify-center gap-1.5 rounded-full text-sm font-semibold transition-colors',
                    // 44 px tall in the bar too: a thumb's target, the track's full height.
                    tabsInBar ? 'h-11 flex-auto px-3 max-[359px]:px-2' : 'h-11 md:h-9',
                    tab === id ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <span className="truncate">{id === 'chat' ? home.tabChat : home.tabPreview}</span>
                  {/* On the tab's corner, like a notification. */}
                  {id === 'preview' && previewNews > 0 && tab === 'chat' ? (
                    <span
                      role="img"
                      aria-label={`${home.previewUpdated}: ${previewNews}`}
                      data-testid="dapti-preview-dot"
                      className="absolute -right-0.5 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-xs font-bold leading-none text-destructive-foreground ring-2 ring-background"
                    >
                      {previewNews > 9 ? '9+' : previewNews}
                    </span>
                  ) : null}
                  {id === 'chat' && waitingAside ? (
                    <span
                      role="img"
                      aria-label={home.waiting.dot}
                      data-testid="dapti-waiting-dot"
                      className="h-2 w-2 shrink-0 rounded-full bg-signal"
                    />
                  ) : null}
                </button>
              ))}
            </div>,
          )
        : null}

      <DaptiChoiceProvider form={choiceForm} preview={choicePreview}>
      <div
        ref={panelsRef}
        data-testid="dapti-panels"
        className={cn(
          startPage && 'md:mt-auto',
          // One row that can never grow past the box: a tall preview or a long
          // answer scrolls inside its own column instead of making the page taller.
          hasPreview && 'md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)] md:gap-4',
          // A tablet or a desktop: what is left of the home's box under the
          // bar, so the composer and a whole reply stay on screen. A phone
          // takes its height from `phonePanel` instead.
          tall && 'md:min-h-0 md:flex-1',
        )}
        style={tall ? phonePanel : phoneStartPanel}
      >
        <div
          id="dapti-panel-chat"
          role={showTabs ? 'tabpanel' : undefined}
          aria-labelledby={showTabs ? 'dapti-tab-chat' : undefined}
          // In Preview only the docked composer of the chat stays, so the
          // person can ask for a change while looking at the form.
          className={cn('min-h-0', ((tall && !collapsed) || phoneStart) && 'h-full')}
        >
          <DaptiFormOpener.Provider value={formOpener}>
          <DaptiChat
            key={chatKey}
            m={m}
            builderHref={builderHref}
            daptaUrl={daptaUrl}
            // Aside, the person is not looking at a form: Dapti is not told one is open.
            formId={hasPreview ? activeFormId : null}
            // A publish card that names no form pictures the form this turn edited,
            // else the conversation's form when it has exactly one: with several,
            // the one in front may not be the card's.
            conversationFormId={editedFormId ?? (touched.length === 1 ? touched[0]!.id : null)}
            greeting={greeting}
            initialConversationId={resumed?.conversationId ?? null}
            initialMessages={resumed?.messages}
            initialRecovery={resumed?.recovery ?? null}
            // Only the chat the home first draws: "New conversation" or
            // another one dropped the turn (`reset`).
            liveTurn={chatKey === 0 ? leftTurn : null}
            onQuestion={onQuestion}
            onStreamEvent={onStreamEvent}
            onTurnEnd={onTurnEnd}
            onRecovery={onRecovery}
            fill={tall || phoneStart}
            loading={loadingConversation}
            onMessages={onChatMessages}
            dock={narrow}
            keyboard={keyboard}
            formCard={formCard}
            collapsed={collapsed}
            onDockResize={onDockResize}
            allowance={allowance}
            carry={carry}
            workspace={tabWorkspace}
            onStayInWorkspace={switchWorkspace ? stayInWorkspace : undefined}
            onReloadWorkspace={reloadInWorkspace}
            scriptBefore={script.before}
            scriptBetween={script.between}
            scriptAfter={script.after}
            sendRef={sendRef}
            onboardingFor={script.onboardingFor}
            scriptedAnswer={script.scriptedAnswer}
          />
          </DaptiFormOpener.Provider>
        </div>
        {hasPreview ? (
          <div
            id="dapti-panel-preview"
            role={showTabs ? 'tabpanel' : undefined}
            aria-labelledby={showTabs ? 'dapti-tab-preview' : undefined}
            className={cn('flex h-full min-h-0 flex-col gap-2', showTabs && tab !== 'preview' && 'hidden')}
          >
            {keyboard ? null : waitingAside ? waitingBar : null}
            {keyboard ? null : script.tourBarSlot ? (
              // The bar's room is kept while the script's demo is in the
              // preview (build, walk, the three buttons and what follows):
              // the preview under it never moves or changes its scale when the
              // bar comes or goes.
              <div className="flex h-[38px] shrink-0 max-md:h-[50px]" data-testid="dapti-demo-bar-slot">
                {script.tourBar ?? (showTabs && script.waitsOnChat ? waitingBar : null)}
              </div>
            ) : (
              script.tourBar
            )}
            <div
              ref={previewBoxRef}
              className="min-h-0 flex-1"
              // The person's own hand on the preview (its bar, its pager, the
              // form): the onboarding demo's walk stops and leaves it to them.
              onPointerDownCapture={script.onPreviewInteract}
              onKeyDownCapture={script.onPreviewInteract}
            >
              <DaptiPreview
              formId={activeFormId}
              version={version}
              tourFocus={newerFocus(script.tourFocus, script.buildFocus)}
              veil={script.previewVeil}
              locked={script.building}
              guided={Boolean(script.tourBar)}
              editedFormId={editedFormId}
              touched={touched}
              onSelect={(id) => {
                // Picked by the person: no longer closed.
                if (closedRef.current.includes(id)) {
                  const next = closedRef.current.filter((f) => f !== id);
                  setClosedForms(next);
                  storeClosedForms(conversationRef.current, next);
                }
                setPreviewNews(0);
                setActiveFormId(id);
                setVersion((n) => n + 1);
              }}
              onLoaded={onLoaded}
              onGone={onGone}
              openAt={openAt}
              onOpened={onOpened}
              onClose={() => {
                // Closed by the person: Dapti never opens this form again on
                // its own in this conversation.
                const id = activeFormRef.current;
                if (id && !closedRef.current.includes(id)) {
                  const next = [...closedRef.current, id];
                  setClosedForms(next);
                  storeClosedForms(conversationRef.current, next);
                }
                setPreviewAside(true);
                setPreviewNews(0);
                goToChat();
                // The button went with the panel: focus lands on "Show
                // preview", which brings it back, not on the page.
                requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid="dapti-preview-show"]')?.focus());
              }}
              accountCode={accountCode}
              locale={locale}
              showAttribution={showAttribution}
              narrow={narrow}
              bare={keyboard !== null}
              overrideStore={showTabs ? null : choiceOverride}
              m={home}
              previewM={previewM}
              />
            </div>
          </div>
        ) : null}
      </div>
      </DaptiChoiceProvider>
      {/* The empty chat only: once a conversation is on screen (sent, resumed
          or being restored) the chat has the page to itself. Never on a
          phone: there the home is the chat alone, so nothing of the page sits
          behind the docked composer or is scrolled to when the keyboard opens
          (the announcement keeps its pop-up and the rail its items, and the
          conversations are one tap away in Conversations). Drawn in the first
          paint: it waits only for a conversation this tab is known to keep
          (`restoreHint`), not for every mount's look for one, so the greeting
          does not jump up when the cards arrive. The phone is left out by CSS
          too, so the server's first paint (which cannot measure the screen)
          never shows them there. */}
      {!started && !resumed && !(restoring && restoreHint) && !script.active && !narrow && (startCards || start) ? (
        <div className={cn('flex flex-col gap-8 max-md:hidden', startPage && 'md:mb-auto')} data-testid="dapti-start">
          {/* The banners and the conversations share the chat's column. */}
          {startCards}
          {start ? (
            <div className={cn(DAPTI_COLUMN, 'empty:hidden')}>
            <DaptiRecent
              m={home}
              start={start}
              locale={locale}
              timeZone={timeZone}
              onOpen={(id) => void openConversation(id)}
              onViewAll={() => {
                // The panel opens under its button, at the top of the chat.
                historyAnchor.current?.scrollIntoView({ block: 'nearest' });
                setHistoryOpen(true);
                // Keyboard and screen reader users land in the panel.
                requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid="dapti-history"]')?.focus());
              }}
            />
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** Of the walk's and the build's requests to open a screen, the newer one (their ticks are counted together). */
function newerFocus(
  a: { key: string; tick: number } | null,
  b: { key: string; tick: number } | null,
): { key: string; tick: number } | null {
  if (!a) return b;
  if (!b) return a;
  return a.tick >= b.tick ? a : b;
}
