'use client';

import Link from 'next/link';
import { getMessages, t, type Locale } from '@quill/shared';
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MutableRefObject,
  type ReactNode,
} from 'react';
import {
  answerAfter,
  answeredBlock,
  applyDaptiEvent,
  closeOpenTools,
  daptiConfirmChoices,
  daptiConfirmReplies,
  daptiConfirmStates,
  daptiEventMeta,
  settleMessage,
  type DaptiChatMessage,
  type DaptiConfirmReply,
  type DaptiConfirmState,
  type DaptiUsage,
} from '@/lib/dapti/chat-state';
import { splitDaptiSegments, waitingBlock, type DaptiBlock } from '@/lib/dapti/dcb';
import { DAPTI_MAX_QUESTION_CHARS, foldsUserMessage, isTooLong, questionLength, showsCharCount } from '@/lib/dapti/long-message';
import {
  DAPTI_RECOVERY_TIMING,
  DAPTI_STALL_TIMING,
  pollStoredReply,
  turnStillRunning,
  type DaptiRecovered,
  type DaptiRecoveryTarget,
} from '@/lib/dapti/recovery';
import { DaptiLiveTurn, keepLiveTurn, releaseLiveTurn, type DaptiTurnView } from '@/lib/dapti/live-turn';
import { markDaptiTurn } from '@/lib/dapti/turn-activity';
import { leavesForm } from '@/lib/dapti/preview-sync';
import { resumedChatMessages } from '@/lib/dapti/resume';
import type { DaptiOnboardingTurn } from '@/lib/dapti/onboarding-context';
import { nameInflight } from '@/lib/dapti/conversation-store';
import { readSseStream, type DaptiStreamEvent } from '@/lib/dapti/sse';
import {
  canAskWhatIsDapta,
  isPendingAllowance,
  readGate,
  usageFromView,
  wantsBalance,
  withBalance,
  type DaptiAllowance,
  type DaptiGate,
  type DaptiUsageSetup,
} from '@/lib/dapti/usage';
import { daptiFetch, isNotInWorkspace, readCurrentWorkspace, readWorkspaceChanged, type DaptiWorkspace } from '@/lib/dapti/workspace-pin';
import { cn } from '@/lib/cn';
import { PLATFORM_URL } from '@/lib/suite';
import {
  DaptiBlockView,
  DaptiPendingBlock,
  DaptiRawBlock,
  daptiCardLocale,
  daptiConfirmReplyText,
  daptiMessagesIn,
  type DaptiMessages,
} from './dapti-blocks';
import { answerWordsLocale, daptiConversationLocales } from '@/lib/dapti/block-locale';
import { DAPTI_ACTIONS, daptiButton } from './dapti-buttons';
import { DaptiAttachments } from './dapti-files';
import { DAPTI_COLUMN } from './dapti-layout';
import { DaptiMarkdown, type DaptiLinkChipSetup } from './dapti-markdown';
import { DaptiLinksProvider } from './dapti-public-link';
import { DaptiSteps } from './dapti-steps';
import type { PhoneKeyboard } from './phone-keyboard';
import { DaptiLimitScreen, DaptiMemoryNotice, DaptiUsageMeter, formatCount } from './dapti-usage';
import { DaptiWorkspaceChanged } from './dapti-workspace';
import { DaptiAvatar } from '@/components/brand/dapti-avatar';
import { suggestionTurnFor, type DaptiSuggestionTurn } from '@/lib/dapti/suggestions';
import { isEmptyAnswer, noteTurnEvent, NO_TURN_FACTS, type DaptiEmptyTurn, type DaptiTurnFacts } from '@/lib/dapti/empty-turn';
import { PRIVATE } from '@/lib/replay-privacy';
import { privateTurnsFrom } from '@/lib/dapti/private-turns';

/**
 * The side padding around the column, the same for the log and every row of
 * the composer so their edges line up: the card's own padding on a desktop,
 * the page's padding (`admin/page.tsx`) in the bar docked to a phone's screen.
 */
const SIDE = { card: 'px-4 sm:px-6', dock: 'px-4 sm:px-8' } as const;
/** What the upgrade card's Lite button sends, in every language: the chat's language may change after the click. */
const LITE_MESSAGES = [getMessages('en').admin.home.dapti.upgradeLiteMessage, getMessages('es').admin.home.dapti.upgradeLiteMessage];
/** The composer's one focus indicator (see the textarea). */
const COMPOSER_FOCUS =
  'focus-visible:outline-2! focus-visible:-outline-offset-2! focus-visible:outline-solid! focus-visible:outline-[var(--focus)]!';
/** The most the composer grows to, in px (`max-h-40`): past it, its text scrolls. */
/** How close to the end of the list still counts as "at the bottom". */
const PINNED_SLACK_PX = 32;
/** How long a question that waits stays in sight while it grows (a card's pictures loading). */
const WAITING_STICK_MS = 8000;
/** A scroll this soon after a wheel, a finger or a key in the list is the person's. */
const GESTURE_MS = 500;

const COMPOSER_MAX_PX = 160;

/** The same-origin route that talks to Dapti for the browser. */
export const DAPTI_STREAM_PATH = '/api/dapti/stream';

/** The workspace dForms is on now, read when the tab comes back into view. */
export const DAPTI_CURRENT_WORKSPACE_PATH = '/api/workspace/current';

/** The chat's `send`, as the onboarding script uses it. */
export type DaptiSend = (text: string, opts?: Pick<SendOptions, 'formId'>) => void;

interface SendOptions {
  liteUpgradeAck?: boolean;
  /** A chip of the empty chat: the server adds the full request it stands for (`lib/dapti/suggestions.ts`). */
  suggestion?: DaptiSuggestionTurn | null;
  /** The form the turn is about, even with the preview closed (the onboarding script's half built form). */
  formId?: string;
}

/** Where the limit screen sends people when the home handed no links. */
const CONNECT_GUIDE = '/admin/developers/connect';

/** A JSON POST to one of the chat's own allowance routes; null when it did not answer. */
async function postJson(path: string): Promise<Response | null> {
  return daptiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => null);
}

/** The chat's own allowance route: the counter, read again when it may have moved. */
export const DAPTI_USAGE_PATH = '/api/dapti/usage';

/** The counter as the usage route answers it now, or null when it did not answer. */
async function readUsageNow(): Promise<DaptiUsage | null> {
  try {
    const res = await daptiFetch(DAPTI_USAGE_PATH, { cache: 'no-store', headers: { accept: 'application/json' } });
    if (!res?.ok) return null;
    const body = (await res.json()) as { usage?: unknown } | null;
    return usageFromView(body?.usage);
  } catch {
    return null;
  }
}

/** The Dapta balance from the chat's usage route, or null. */
async function readBalance(): Promise<{ usage: ReturnType<typeof usageFromView> } | null> {
  const res = await daptiFetch('/api/dapti/usage?balance=1', { headers: { accept: 'application/json' } }).catch(() => null);
  if (!res?.ok) return null;
  const body = (await res.json().catch(() => null)) as { usage?: unknown } | null;
  return { usage: usageFromView(body?.usage) };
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
 * How a turn the person sent ended, for the home (`onTurnEnd`): `finished`
 * (Dapti closed it, a limit included), `cut` (the stream ended or dropped
 * with nothing left to look for), `stopped` (the person pressed Stop),
 * `refused` (the route answered with an error, or sent the person to sign
 * in), `dropped` (the connection dropped, or Dapti's side ended the stream
 * without its last event, and the chat looks for the stored reply;
 * `onRecovery` says how that ended) and `detached` (the turn was dropped
 * mid answer: "New conversation" or another conversation opened). Leaving
 * the home for another page of the dashboard ends nothing: the turn goes on
 * and the next chat on the home picks it up (`lib/dapti/live-turn.ts`).
 */
export type DaptiTurnOutcome = 'finished' | 'cut' | 'stopped' | 'refused' | 'dropped' | 'detached';

/** What else the home learns when a turn ends (`onTurnEnd`). */
export interface DaptiTurnEnd {
  /**
   * Dapti finished the turn on a question that waits for the person (a
   * select, a template pick or a confirm: `waitingBlock`). False for any turn
   * that did not finish.
   */
  waiting: boolean;
  /**
   * Dapti finished the turn with no text for the person (`isEmptyAnswer`),
   * with what the stream said about it; null for every other turn. The home
   * reports it (`forms_dapti_turn_empty`).
   */
  empty: DaptiEmptyTurn | null;
  /** The block the turn waits on, when there is one: the onboarding script reads it (`script.ts`). */
  closing: DaptiBlock | null;
  /** The turn hit the free messages' limit: Dapti did not run it. */
  gated: boolean;
}

/** A choice card of Dapti. */
export type DaptiSelect = Extract<DaptiBlock, { type: 'dcb-select' }>;

/**
 * How the onboarding script draws Dapti's answers in its conversation
 * (`DaptiChat`'s `scriptedAnswer`): `steps` draws the steps of the answer to
 * `question` (undefined: the chat's own), and a closing select that
 * `replaces` names is left out, the script's own card standing in for it.
 * While one streams its `id` is not known yet (null): `replaces` then says
 * whether that answer ends on one of those, so nothing shows and then goes.
 */
export interface DaptiScriptedAnswer {
  steps: (message: DaptiChatMessage, question: string) => ReactNode | undefined;
  replaces: (select: DaptiSelect | null, question: string) => boolean;
}

/** The person asked the system for less motion: scrolls jump instead of gliding. */
function reducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/**
 * Another tab moved dForms to `current` while this tab shows another
 * workspace: the card that names both, and what the person did with it.
 */
interface WorkspaceMove {
  current: DaptiWorkspace;
  /** The message the route refused for it, put back in the composer on "Stay". */
  question: string | null;
  /** The switch back is running. */
  busy: boolean;
  /** The switch back did not go through. */
  failed: boolean;
}

/** A turn to look for: the assistant message it fills and what to look for. */
interface Recovery extends DaptiRecoveryTarget {
  assistantId: string;
  /** A stored question with no answer in a resumed conversation, not a turn of this page. */
  old?: boolean;
}

/** How a turn ended, for the chat that shows its end (`ChatTurnView.end`). */
interface ChatTurnEnd {
  turn: ChatTurn;
  assistantId: string;
  outcome: DaptiTurnOutcome;
  waiting: boolean;
  /** The turn to look for in the stored conversation, if it was lost. */
  lost: Recovery | null;
  /** The turn finished with no text (`DaptiTurnEnd.empty`). */
  empty: DaptiEmptyTurn | null;
  /** `DaptiTurnEnd.closing`. */
  closing: DaptiBlock | null;
  /** `DaptiTurnEnd.gated`. */
  gated: boolean;
}

/**
 * What a turn tells the chat that shows it, besides its messages: the chat
 * on screen when it happens, or the next one on the home when the person
 * left it meanwhile (`lib/dapti/live-turn.ts`).
 */
interface ChatTurnView extends DaptiTurnView {
  onStreamEvent(event: DaptiStreamEvent): void;
  nameConversation(id: string): void;
  takeUsage(usage: DaptiUsage): void;
  setGate(gate: DaptiGate): void;
  quiet(assistantId: string, on: boolean): void;
  moved(move: WorkspaceMove): void;
  giveBack(question: string): void;
  end(end: ChatTurnEnd): void;
}

/** A turn of this chat, kept for the page's life (`DaptiLiveTurn`). */
export type DaptiChatTurn = DaptiLiveTurn<ChatTurnView>;
type ChatTurn = DaptiChatTurn;

/**
 * What the chat leaves behind for the next one in the same page load: "New
 * chat" and a resumed conversation mount a fresh chat, and the counter and the
 * once-per-person memory note must not go back to their first-paint values.
 * The home owns it and the chat writes it.
 */
export interface DaptiChatCarry {
  /** The newest counter any chat drew, ahead of the first-paint allowance. */
  usage: DaptiUsage | null;
  /** The memory note was already on screen (and stored as seen). */
  memoryNoticeShown: boolean;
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
  daptaHandoff = Boolean(PLATFORM_URL),
  formId = null,
  conversationFormId,
  initialConversationId = null,
  initialMessages,
  initialRecovery = null,
  liveTurn = null,
  onQuestion,
  onStreamEvent,
  onTurnEnd,
  onRecovery,
  onRecovering,
  fill = false,
  loading = false,
  onMessages,
  dock = false,
  collapsed = false,
  keyboard = null,
  formCard = null,
  onDockResize,
  allowance = null,
  carry,
  workspace = null,
  onStayInWorkspace,
  onReloadWorkspace,
  greeting,
  scriptAt,
  scriptAfter = null,
  sendRef,
  onboardingFor,
  scriptedAnswer = null,
}: {
  m: DaptiMessages;
  /**
   * The home's heading for the empty chat ("Hi, Alex, what are we building
   * today?"). Given, the empty chat reads like a start page: the greeting
   * alone, centred, and the suggestions under the composer (above the docked
   * one on a phone). Absent, the title, its subtitle and the suggestions.
   */
  greeting?: string;
  /** Where "keep going in the builder" leads. */
  builderHref: string;
  /** The Dapta app, for the blocks only it can complete. */
  daptaUrl: string | null;
  /**
   * "Do it with Dapti" opens the Dapta app with the request already sent.
   * On wherever the deployment names a Dapta app (`NEXT_PUBLIC_PLATFORM_URL`).
   */
  daptaHandoff?: boolean;
  /** The form the person has open, if any; the server reads its name and status. */
  formId?: string | null;
  /**
   * The conversation's form when it has exactly one (even with the preview put
   * aside): a publish card that names no form pictures this one's draft.
   */
  conversationFormId?: string | null;
  /** A conversation resumed from the history: its id and its stored messages. */
  initialConversationId?: string | null;
  initialMessages?: DaptiChatMessage[];
  /**
   * A turn the page lost on a reload: the last of `initialMessages` is its
   * `still_working` answer, and the chat looks for the stored reply.
   */
  initialRecovery?: DaptiRecoveryTarget | null;
  /**
   * A turn an earlier chat on the home left running when the person went to
   * another page (`lib/dapti/live-turn.ts`): this chat shows it from where it
   * is, still streaming or already over, and Stop still works on it.
   */
  liveTurn?: DaptiChatTurn | null;
  /** Each message the person sends, before it goes out. */
  onQuestion?: (question: string) => void;
  /** Each event of Dapti's stream, as it arrives (the live preview reads the tool results). */
  onStreamEvent?: (event: DaptiStreamEvent) => void;
  /** Each turn the person sent, once its stream is over (`DaptiTurnOutcome`, `DaptiTurnEnd`). */
  onTurnEnd?: (outcome: DaptiTurnOutcome, turn: DaptiTurnEnd) => void;
  /** A lost turn was found again (its stored reply), or not in time (null). */
  onRecovery?: (found: DaptiRecovered | null) => void;
  /** The chat looks for a lost turn's answer (true) or stopped looking (false): it takes no message meanwhile. */
  onRecovering?: (busy: boolean) => void;
  /** Fill the parent's height, the composer pinned to the bottom (the home's chat beside its preview). */
  fill?: boolean;
  /**
   * The conversation this tab keeps open is being read again (the home on a
   * reload): placeholders where its messages will be. A message sent
   * meanwhile starts its own conversation, as it always did (the home keeps it
   * over the stored one when that one answers).
   */
  loading?: boolean;
  /** The messages on screen, each time they change (the home keeps them for a return to it). */
  onMessages?: (messages: DaptiChatMessage[]) => void;
  /**
   * A phone: the composer and the counter sit in one bar fixed to the bottom
   * of the screen, above the safe area and the keyboard (the home sets
   * `--dapti-kb`). The bar's height goes to `onDockResize`.
   */
  dock?: boolean;
  /**
   * The conversation is out of sight (the phone's Preview tab): only the
   * composer stays, and it sends to the same conversation.
   */
  collapsed?: boolean;
  /**
   * The phone's keyboard is open for the composer (the bar keeps the box and
   * drops the notes under it) or for another field (the bar steps aside: the
   * room left is for that field, its question and its button).
   */
  keyboard?: PhoneKeyboard;
  /**
   * The way to the form from the chat, on a phone: drawn under the last answer
   * that made or changed one.
   */
  formCard?: ReactNode;
  /** The docked bar's height in px, each time it changes; 0 without a dock. */
  onDockResize?: (height: number) => void;
  /**
   * The counter, the links and the memory note (`lib/dapti/usage-server.ts`),
   * or their promise: the chat draws without them and adds them once they come.
   */
  allowance?: DaptiAllowance;
  /** The counter and the memory note across remounts (`DaptiChatCarry`). */
  carry?: DaptiChatCarry;
  /**
   * The dForms workspace this tab shows. Every message names it, and the chat
   * checks it again when the tab comes back into view: when another tab
   * switched dForms, the chat names both workspaces and sends nothing until
   * the person picks one. Null: no check (the chat on its own, in tests).
   */
  workspace?: DaptiWorkspace | null;
  /** "Stay on <this tab's workspace>": moves dForms back to it; true once done. */
  onStayInWorkspace?: () => Promise<boolean>;
  /** "Reload in <the other workspace>", given that workspace; a page reload unless told otherwise. */
  onReloadWorkspace?: (current: DaptiWorkspace) => void;
  /**
   * The scripted onboarding's steps the page draws by itself
   * (`lib/dapti/script.ts`), by where they go: `scriptAt` holds the answered
   * ones, each before the message it was answered ahead of (0: above the
   * conversation; past the last message: under it), and `scriptAfter` the one
   * on screen, under everything. The chat is not empty while there is any.
   */
  scriptAt?: ReadonlyMap<number, ReactNode>;
  scriptAfter?: ReactNode;
  /** Where the chat leaves its `send`, for the script's own turns (sent as if typed). */
  sendRef?: MutableRefObject<DaptiSend | null>;
  /** What a turn going out tells Dapti about the script (`DaptiOnboardingTurn`), read as it is sent. */
  onboardingFor?: (question: string) => DaptiOnboardingTurn | null;
  /** How the script draws Dapti's answers (`DaptiScriptedAnswer`). */
  scriptedAnswer?: DaptiScriptedAnswer | null;
}) {
  const [messages, setMessagesState] = useState<DaptiChatMessage[]>(() => liveTurn?.messages ?? initialMessages ?? []);
  /**
   * The messages with every change applied as it is made, not at the next
   * render: a turn the person leaves mid answer takes them with it, and a
   * change made just before the chat went away is never lost.
   */
  const messagesNow = useRef(messages);
  const setMessages = useCallback((update: DaptiChatMessage[] | ((list: DaptiChatMessage[]) => DaptiChatMessage[])) => {
    messagesNow.current = typeof update === 'function' ? update(messagesNow.current) : update;
    setMessagesState(messagesNow.current);
  }, []);
  const [streaming, setStreaming] = useState(() => liveTurn !== null);
  const [draft, setDraft] = useState('');
  const [setup, setSetup] = useState<DaptiUsageSetup | null>(() => (isPendingAllowance(allowance) ? null : (allowance ?? null)));
  const [usage, setUsage] = useState<DaptiUsage | null>(
    () => carry?.usage ?? (isPendingAllowance(allowance) ? null : (allowance?.usage ?? null)),
  );
  const [gate, setGate] = useState<DaptiGate | null>(null);
  const [askedWhatIsDapta, setAskedWhatIsDapta] = useState(false);
  const [whatIsDaptaNote, setWhatIsDaptaNote] = useState<'used' | 'failed' | null>(null);
  const [consentFailed, setConsentFailed] = useState(false);
  const [gateBusy, setGateBusy] = useState(false);
  const whatIsDaptaTurn = useRef<0 | 1 | 2>(0);
  const memoryReported = useRef(false);
  /** An earlier chat of this page already showed the memory note: this one does not. */
  const memoryShownBefore = useRef(carry?.memoryNoticeShown === true);
  const [origin, setOrigin] = useState<string | undefined>(undefined);
  const conversationId = useRef<string | null>(initialConversationId);
  const liteAck = useRef(false);
  const abort = useRef<AbortController | null>(null);
  /**
   * The turn this chat shows, sent here or picked up from an earlier chat
   * (`liveTurn`). Going away does not end it: it waits for the next chat.
   */
  const turnRef = useRef<ChatTurn | null>(liveTurn);
  /** The lost turns, by the id of their answer, to look for them again ("Check again"). */
  const recoveries = useRef(new Map<string, Recovery>());
  const recoveryAbort = useRef<AbortController | null>(null);
  const [recovering, setRecovering] = useState(false);
  // Looking for an answer that was cut off is Dapti still answering, for the
  // shell's pop-up (`lib/dapti/turn-activity.ts`).
  const recoveryKey = useId();
  useEffect(() => {
    markDaptiTurn(recoveryKey, recovering);
    return () => markDaptiTurn(recoveryKey, false);
  }, [recoveryKey, recovering]);
  // The script's buttons send through this chat: they wait while it looks.
  const onRecoveringRef = useRef(onRecovering);
  onRecoveringRef.current = onRecovering;
  useEffect(() => {
    if (!recovering) return;
    onRecoveringRef.current?.(true);
    return () => onRecoveringRef.current?.(false);
  }, [recovering]);
  /** The answer whose turn has sent nothing for a while (`DAPTI_STALL_TIMING.quietMs`). */
  const [quietId, setQuietId] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLTextAreaElement | null>(null);
  const dockRef = useRef<HTMLDivElement | null>(null);
  /** Goes up when a turn ends on a question that waits: it scrolls into view. */
  const [waitingScroll, setWaitingScroll] = useState(0);
  /** Another tab switched dForms away from this tab's workspace; nothing is sent until the person picks. */
  const [moved, setMoved] = useState<WorkspaceMove | null>(null);
  const movedRef = useRef(moved);
  movedRef.current = moved;
  /** The message refused for a switch, back on this tab's workspace: "send it again". */
  const [backOnTab, setBackOnTab] = useState<string | null>(null);
  /**
   * The counter as last drawn, and a stamp that goes up with every counter
   * the chat takes: a read of the usage route that started before a newer
   * counter (a turn's `usage` event) is dropped, never drawn over it.
   */
  const usageRef = useRef(usage);
  usageRef.current = usage;
  const usageStamp = useRef(0);
  const usageReading = useRef(false);
  const onboardingForRef = useRef(onboardingFor);
  onboardingForRef.current = onboardingFor;

  useEffect(() => setOrigin(window.location.origin), []);

  // Coming back to the tab: is dForms still on this tab's workspace? Another
  // tab may have switched it. The card shows before the next send, not after
  // it; a switch back in the other tab takes it away again.
  const tabWorkspaceId = workspace?.accountId ?? null;
  useEffect(() => {
    if (!tabWorkspaceId) return;
    let checking: AbortController | null = null;
    const check = () => {
      if (document.visibilityState === 'hidden') return;
      checking?.abort();
      const controller = new AbortController();
      checking = controller;
      void fetch(DAPTI_CURRENT_WORKSPACE_PATH, { cache: 'no-store', headers: { accept: 'application/json' }, signal: controller.signal })
        .then((res) => (res.ok ? res.json() : null))
        .then((body) => {
          if (controller.signal.aborted) return;
          const now = readCurrentWorkspace(body);
          if (!now) return;
          if (now.accountId === tabWorkspaceId) {
            setMoved((m) => (m && !m.busy ? null : m));
            return;
          }
          setMoved((m) => (m?.current.accountId === now.accountId ? m : { current: now, question: m?.question ?? null, busy: false, failed: false }));
        })
        .catch(() => undefined);
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      checking?.abort();
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [tabWorkspaceId]);

  // The home does not wait for Dapti: the allowance may still be on its way.
  // When it lands, the counter takes its figure unless a turn already sent a
  // newer one; a promise that fails just leaves the chat without a counter.
  useEffect(() => {
    if (!isPendingAllowance(allowance)) {
      setSetup(allowance ?? null);
      return;
    }
    let live = true;
    Promise.resolve(allowance).then(
      (loaded) => {
        if (!live) return;
        setSetup(loaded ?? null);
        if (loaded?.usage) setUsage((current) => current ?? loaded.usage);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [allowance]);
  // Going away stops the looks for a stored reply (the next chat looks
  // again), never the turn itself: that one is left for the next chat on the
  // home (the effect after `send`).
  useEffect(
    () => () => {
      recoveryAbort.current?.abort();
    },
    [],
  );
  useEffect(() => {
    if (carry && usage) carry.usage = usage;
  }, [carry, usage]);

  /**
   * Read the counter again: the free messages are per person and per day,
   * shared by every tab and every surface, so this tab's count goes stale
   * while another tab sends. Only once a counter is on screen (before that,
   * the allowance or the next turn brings it), never during a turn (its own
   * `usage` event is the newer one), one read at a time.
   */
  const refreshUsage = useCallback(async () => {
    if (!usageRef.current || usageReading.current || abort.current) return;
    usageReading.current = true;
    const stamp = usageStamp.current;
    const next = await readUsageNow().finally(() => {
      usageReading.current = false;
    });
    if (!next || stamp !== usageStamp.current || abort.current) return;
    usageStamp.current += 1;
    usageRef.current = next;
    setUsage(next);
  }, []);

  // Coming back to the tab: the counter catches up with what other tabs spent.
  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState !== 'hidden') void refreshUsage();
    };
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [refreshUsage]);

  // Whether the person is at the bottom of the list (`PINNED_SLACK_PX`). There,
  // the list follows what comes in: the answer as it streams, a card that
  // grows on its own after it is drawn (a publish card's pictures arriving, an
  // image loading), so the buttons of the newest card never end up under the
  // composer. Scrolled up to read, nothing moves: "New messages" appears and
  // takes them down when they want.
  const pinned = useRef(true);
  const [unseen, setUnseen] = useState(false);
  /** Until when the list is moving down by itself (a smooth scroll): the scroll events of the way down do not unpin it. */
  const autoUntil = useRef(0);
  /** The list's height when last seen, to tell content that came in from a box that only changed size. */
  const lastHeight = useRef(0);
  const toBottom = useCallback((smooth: boolean) => {
    const el = scroller.current;
    if (!el) return;
    pinned.current = true;
    setUnseen(false);
    if (smooth && !reducedMotion() && typeof el.scrollTo === 'function') {
      autoUntil.current = Date.now() + 800;
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    } else {
      el.scrollTop = el.scrollHeight;
    }
    lastHeight.current = el.scrollHeight;
  }, []);
  // Follow the answer as it streams in, only from the bottom.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (pinned.current) {
      el.scrollTop = el.scrollHeight;
    } else if (el.scrollHeight > lastHeight.current) {
      setUnseen(true);
    }
    lastHeight.current = el.scrollHeight;
  }, [messages]);
  /** Until when a question that waits is kept in sight as it grows (`waitingScroll`). */
  const stickUntil = useRef(0);
  const column = useRef<HTMLDivElement | null>(null);
  /** When the person last touched the list themselves (wheel, finger, key). */
  const gestureAt = useRef(0);
  const releaseStick = useCallback(() => {
    stickUntil.current = 0;
    gestureAt.current = Date.now();
  }, []);
  /** Where the list was at its last scroll, to tell the person going up from the list moving down. */
  const lastTop = useRef(0);
  const onListScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const up = el.scrollTop < lastTop.current - 2;
    lastTop.current = el.scrollTop;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= PINNED_SLACK_PX;
    // The content changed under the list and it did not follow yet (a card
    // landing right after the last words): nobody went up, so it stays pinned.
    if (!atBottom && pinned.current && el.scrollHeight !== lastHeight.current && Date.now() - gestureAt.current > GESTURE_MS) return;
    // On its own way down: only the arrival counts.
    if (!atBottom && !up && Date.now() < autoUntil.current) return;
    // Going up to read lets go of a question kept in sight too: nothing
    // takes them back down while they read.
    if (up) {
      stickUntil.current = 0;
      autoUntil.current = 0;
    }
    // A card that grew under a scroll to the end (`lastHeight` not told yet) does not leave it: only going up does.
    pinned.current = atBottom || (pinned.current && !up && el.scrollHeight !== lastHeight.current);
    if (atBottom) {
      autoUntil.current = 0;
      setUnseen(false);
    }
  }, []);
  useEffect(() => {
    const el = scroller.current;
    const inner = column.current;
    if (!el || !inner || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const grew = el.scrollHeight > lastHeight.current;
      lastHeight.current = el.scrollHeight;
      const waiting = Date.now() < stickUntil.current ? el.querySelector<HTMLElement>('[data-dapti-waiting]') : null;
      if (waiting) waiting.scrollIntoView({ block: 'end', behavior: 'auto' });
      else if (pinned.current) el.scrollTop = el.scrollHeight;
      else if (grew) setUnseen(true);
    });
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);
  // The keyboard (or the bar under the list) took part of the list: it stays
  // at its end, where the question is. A field of the list being typed in is
  // brought into view by the home instead (`revealField`).
  useEffect(() => {
    const el = scroller.current;
    if (!dock || !el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (pinned.current && !el.contains(document.activeElement)) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [dock]);

  const messagesOut = useRef(onMessages);
  messagesOut.current = onMessages;
  useEffect(() => {
    messagesOut.current?.(messages);
  }, [messages]);

  // A stored question with no stored answer (`resumedChatMessages`), at the
  // end of the conversation: "Check again" looks for its answer once more.
  useEffect(() => {
    const id = initialConversationId;
    const list = initialMessages ?? [];
    const last = list[list.length - 1];
    const asked = list[list.length - 2];
    if (!id || last?.role !== 'assistant' || last.lostBy !== 'history' || asked?.role !== 'user') return;
    recoveries.current.set(last.id, { assistantId: last.id, conversationId: id, question: asked.text, sentAt: 0, old: true });
  }, [initialConversationId, initialMessages]);

  // A turn ended on a question that waits: bring it, with its buttons, into
  // the window (the page too, not only the history box). Only at the end of
  // the turn, never while tokens stream. Its bottom edge, where the buttons
  // are: a card taller than the list (a publish card with its pictures, on a
  // phone) shows its buttons, not its title. For a while after, a card that
  // grows (its pictures arrive) is brought back the same way, until the
  // person scrolls, taps or types in the list themselves.
  useEffect(() => {
    if (!waitingScroll) return;
    const el = scroller.current?.querySelector<HTMLElement>('[data-dapti-waiting]');
    if (!el) return;
    // Scrolled up to read: they are not taken away from it, "New messages" says it is there.
    if (!pinned.current) {
      setUnseen(true);
      return;
    }
    stickUntil.current = Date.now() + WAITING_STICK_MS;
    autoUntil.current = Date.now() + 800;
    el.scrollIntoView({ block: 'end', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }, [waitingScroll]);

  // The docked bar's height, for the space the page keeps free under it.
  const dockResize = useRef(onDockResize);
  dockResize.current = onDockResize;
  useEffect(() => {
    const el = dockRef.current;
    if (!dock || !el) {
      dockResize.current?.(0);
      return;
    }
    const report = () => dockResize.current?.(Math.round(el.getBoundingClientRect().height));
    report();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => observer.disconnect();
  }, [dock]);

  const patch = useCallback((id: string, change: (msg: DaptiChatMessage) => DaptiChatMessage) => {
    setMessages((list) => list.map((msg) => (msg.id === id ? change(msg) : msg)));
  }, [setMessages]);

  /**
   * Look for the stored reply of a lost turn, for `windowMs` (0: once). Found,
   * it takes the place of the turn's answer, steps and files included; not
   * found, the turn says the request may still have run. Never sends the
   * question again.
   */
  const recover = useCallback(
    async (target: Recovery, windowMs: number) => {
      recoveries.current.set(target.assistantId, target);
      recoveryAbort.current?.abort();
      const controller = new AbortController();
      recoveryAbort.current = controller;
      setRecovering(true);
      const found = await pollStoredReply(target, { windowMs, pollMs: DAPTI_RECOVERY_TIMING.pollMs, signal: controller.signal });
      if (recoveryAbort.current !== controller) return;
      recoveryAbort.current = null;
      setRecovering(false);
      if (found) {
        conversationId.current = found.conversationId;
        recoveries.current.set(target.assistantId, { ...target, conversationId: found.conversationId });
        const [stored] = resumedChatMessages([found.reply]);
        patch(target.assistantId, (msg) => ({ ...stored!, id: msg.id, status: 'done' }));
        void refreshUsage();
      } else {
        patch(target.assistantId, (msg) => ({ ...msg, status: 'lost' }));
        // The turn may still have spent a message: the counter catches up.
        void refreshUsage();
      }
      // A stored question found answered after all is an old turn: the home's
      // end-of-turn work (its analytics, a jump to Preview) is not for it.
      if (!target.old) onRecovery?.(found);
    },
    [patch, onRecovery, refreshUsage],
  );

  // A reload found a turn still running: look for its reply as soon as the
  // chat is on screen, once. Taken down before it ended (a remount), it starts
  // again with the next mount.
  const startedRecovery = useRef(false);
  useEffect(() => {
    if (startedRecovery.current || !initialRecovery) return;
    const last = initialMessages?.[initialMessages.length - 1];
    if (last?.role !== 'assistant' || last.status !== 'still_working') return;
    startedRecovery.current = true;
    void recover({ ...initialRecovery, assistantId: last.id }, DAPTI_RECOVERY_TIMING.reloadWindowMs);
    return () => {
      const running = recoveryAbort.current;
      if (!running) return;
      recoveryAbort.current = null;
      running.abort();
      startedRecovery.current = false;
    };
  }, [initialRecovery, initialMessages, recover]);

  // A stored question with no answer, at the end of a conversation opened
  // from the history (or reopened by the home): Dapti may still be running
  // it (it finishes a turn the browser left), so it is not given up on at
  // once. A recent one (`still_working`, `resumedChatMessages`) is looked
  // for right away; an older one only when Dapti says the turn still runs.
  // Nothing found in the window leaves it `lost`, as before. Once per mount,
  // like the reload's look above.
  const lookedForHistory = useRef(false);
  useEffect(() => {
    const id = initialConversationId;
    const list = initialMessages ?? [];
    const last = list[list.length - 1];
    if (lookedForHistory.current || !id || last?.role !== 'assistant' || last.lostBy !== 'history') return;
    const target = recoveries.current.get(last.id);
    if (!target || (last.status !== 'still_working' && last.status !== 'lost' && last.status !== 'recovering')) return;
    lookedForHistory.current = true;
    const asking = new AbortController();
    /** Dapti answered whether the turn still runs (a recent question needs no answer). */
    let decided = false;
    let polling: AbortController | null = null;
    const wait = () => {
      patch(last.id, (msg) => (msg.status === 'lost' || msg.status === 'recovering' ? { ...msg, status: 'still_working' } : msg));
      void recover(target, DAPTI_RECOVERY_TIMING.reloadWindowMs);
      polling = recoveryAbort.current;
    };
    if (last.status === 'still_working') {
      decided = true;
      wait();
    } else {
      // Not "no saved answer" while Dapti is asked: Ask again there would send
      // the question a second time while the first turn may still be running.
      patch(last.id, (msg) => (msg.status === 'lost' ? { ...msg, status: 'recovering' } : msg));
      void turnStillRunning(id, asking.signal).then((running) => {
        if (asking.signal.aborted) return;
        decided = true;
        if (running) wait();
        else patch(last.id, (msg) => (msg.status === 'recovering' ? { ...msg, status: 'lost' } : msg));
      });
    }
    return () => {
      asking.abort();
      // Taken down before it ended (a remount): it starts again with the next mount.
      const look: AbortController | null = polling;
      if (look && recoveryAbort.current === look) {
        recoveryAbort.current = null;
        look.abort();
        lookedForHistory.current = false;
      } else if (!decided) {
        lookedForHistory.current = false;
      }
    };
  }, [initialConversationId, initialMessages, patch, recover]);

  /** "Check again" on a lost turn: one more look, never a resend. */
  const checkAgain = (assistantId: string) => {
    const target = recoveries.current.get(assistantId);
    if (!target || recovering) return;
    patch(assistantId, (msg) => ({ ...msg, status: msg.lostBy === 'reload' ? 'still_working' : 'recovering' }));
    void recover(target, 0);
  };

  /**
   * What a turn does to the chat that shows it (`ChatTurnView`), read at the
   * moment it happens: a turn sent from an earlier chat, picked up here,
   * reaches this chat's state and the home's callbacks of now.
   */
  const view = useRef<ChatTurnView>(null as unknown as ChatTurnView);
  view.current = {
    patch,
    onStreamEvent: (event) => onStreamEvent?.(event),
    nameConversation: (id) => {
      conversationId.current = id;
    },
    takeUsage: (next) => {
      usageStamp.current += 1;
      usageRef.current = next;
      setUsage(next);
    },
    setGate,
    quiet: (id, on) => setQuietId((current) => (on ? id : current === id ? null : current)),
    moved: setMoved,
    giveBack: (question) => setDraft((d) => (d.trim() ? d : question)),
    end: ({ turn, assistantId, outcome, waiting, lost, empty, closing, gated }) => {
      releaseLiveTurn(turn);
      if (turnRef.current === turn) turnRef.current = null;
      setQuietId((id) => (id === assistantId ? null : id));
      if (abort.current === turn.controller) abort.current = null;
      setStreaming(false);
      if (waiting) setWaitingScroll((n) => n + 1);
      // The one place a turn ends: the home clears or keeps its marker, and
      // decides the phone's tab, here.
      onTurnEnd?.(outcome, { waiting, empty, closing, gated });
      // The turn spent a message (or credits): the counter catches up with
      // the server, which also knows what other tabs spent meanwhile.
      if (outcome === 'finished' || outcome === 'cut' || outcome === 'stopped') void refreshUsage();
      if (lost) void recover(lost, DAPTI_RECOVERY_TIMING.dropWindowMs);
    },
  };

  const send = useCallback(
    async (text: string, opts: SendOptions = {}) => {
      const question = text.trim();
      // Dapti never works in a workspace the person did not pick: until they
      // answer the card, nothing goes out.
      if (!question || isTooLong(question.length) || abort.current || recoveryAbort.current || movedRef.current) return;
      setBackOnTab(null);
      if (opts.liteUpgradeAck) liteAck.current = true;
      const suggestion = opts.suggestion ?? null;
      // Read before `onQuestion`: the home moves the script when the person asks.
      const onboarding = onboardingForRef.current?.(question) ?? null;
      onQuestion?.(question);
      setGate(null);
      setWhatIsDaptaNote(null);
      // The two "What is Dapta?" turns carry their own instruction (added by the server).
      const whatIsDapta = whatIsDaptaTurn.current;
      whatIsDaptaTurn.current = whatIsDapta === 1 ? 2 : 0;
      const assistantId = newId();
      // The person's own message: the list goes down to it, wherever they were.
      pinned.current = true;
      setUnseen(false);
      setMessages((list) => [
        ...list,
        { id: newId(), role: 'user', text: question, tools: [], status: 'done', ...(suggestion ? { suggestion } : {}) },
        { id: assistantId, role: 'assistant', text: '', tools: [], status: 'streaming' },
      ]);
      setDraft('');
      const controller = new AbortController();
      abort.current = controller;
      // The turn outlives this chat: kept for the page's life, shown here
      // while the person stays, picked up by the next chat on the home when
      // they come back from another page (`lib/dapti/live-turn.ts`).
      const turn: ChatTurn = new DaptiLiveTurn<ChatTurnView>(workspace?.accountId ?? null, controller, conversationId.current);
      turnRef.current = turn;
      turn.attach(view);
      keepLiveTurn(turn);
      // Dapti is answering until the stream ends, here or on another page:
      // the shell's pop-up waits for it (`lib/dapti/turn-activity.ts`).
      markDaptiTurn(assistantId, true);
      setStreaming(true);
      const sentAt = Date.now();
      let finished = false;
      let outcome: DaptiTurnOutcome = 'cut';
      let lost: Recovery | null = null;
      // The answer as the stream folds it, to read how the turn ended.
      let answer: DaptiChatMessage = { id: assistantId, role: 'assistant', text: '', tools: [], status: 'streaming' };
      // What the stream said about the turn besides its text (the last tool, the agent), for an empty answer's report.
      let facts: DaptiTurnFacts = NO_TURN_FACTS;
      /**
       * The turn ended with no answer: the connection dropped (`drop`) or
       * Dapti's side closed the stream without its last event (`server`).
       * Either way Dapti may have run it and stored it: look for the stored
       * reply instead of offering to send the question again (a step still
       * open may have run upstream). Before Dapti named the conversation
       * there is nothing to look in: the retry stays, saying the request may
       * have run. Answers the turn to look for, if any.
       */
      const lose = (by: 'drop' | 'server' | 'stall'): Recovery | null => {
        if (turn.conversationId) {
          turn.patch(assistantId, (msg) =>
            msg.status === 'streaming' ? { ...msg, status: 'recovering', lostBy: by, tools: closeOpenTools(msg.tools, 'unknown') } : msg,
          );
          return { assistantId, conversationId: turn.conversationId, question, sentAt };
        }
        turn.patch(assistantId, (msg) =>
          msg.status === 'streaming'
            ? {
                ...msg,
                status: msg.text || msg.tools.length ? 'interrupted' : 'unavailable',
                lostBy: by,
                tools: closeOpenTools(msg.tools, 'unknown'),
              }
            : msg,
        );
        return null;
      };
      /**
       * The watchdog of a silent turn (`DAPTI_STALL_TIMING`): "taking longer
       * than usual" after a while, then the turn is given up on (`stalled`)
       * and the request aborted, which also cancels it upstream. Every event,
       * and the response itself, puts it back to zero.
       */
      let lastHeard = Date.now();
      let responded = false;
      /** Events heard so far: the first is the turn's opening counter. */
      let heardEvents = 0;
      let stalled = false;
      let quiet = false;
      const heard = () => {
        lastHeard = Date.now();
        if (quiet) {
          quiet = false;
          turn.run((v) => v.quiet(assistantId, false));
        }
      };
      const watchdog = setInterval(() => {
        const silent = Date.now() - lastHeard;
        if (!quiet && silent >= DAPTI_STALL_TIMING.quietMs) {
          quiet = true;
          turn.run((v) => v.quiet(assistantId, true));
        }
        const limit = finished
          ? DAPTI_STALL_TIMING.finishMs
          : !responded
            ? DAPTI_STALL_TIMING.connectMs
            : heardEvents < 2
              ? DAPTI_STALL_TIMING.firstEventMs
              : DAPTI_STALL_TIMING.idleMs;
        if (silent >= limit) {
          stalled = true;
          clearInterval(watchdog);
          controller.abort();
        }
      }, DAPTI_STALL_TIMING.tickMs);
      try {
        const res = await fetch(DAPTI_STREAM_PATH, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
          body: JSON.stringify({
            question,
            conversationId: conversationId.current,
            formId: opts.formId ?? formId,
            timezone: browserTimezone(),
            liteUpgradeAck: liteAck.current,
            device: dock ? 'phone' : 'desktop',
            ...(whatIsDapta ? { whatIsDapta } : {}),
            ...(workspace ? { workspaceId: workspace.accountId } : {}),
            ...(onboarding ? { onboarding } : {}),
            ...(suggestion ? { suggestion } : {}),
          }),
          signal: controller.signal,
        });
        responded = true;
        heard();
        // The session ran out and could not be refreshed: the server sent the
        // browser to sign in again, as every other page does.
        if (res.redirected) {
          outcome = 'refused';
          window.location.assign(res.url);
          return;
        }
        if (res.status === 409) {
          // Another tab switched dForms since this page loaded: nothing ran.
          // The card names both workspaces in place of the answer.
          const current = readWorkspaceChanged(await res.json().catch(() => null));
          if (current) {
            outcome = 'refused';
            turn.run((v) => v.moved({ current, question, busy: false, failed: false }));
            turn.patch(assistantId, (msg) => ({ ...msg, status: 'workspace_changed' }));
            return;
          }
        }
        if (res.status === 413) {
          // Refused for its length: nothing ran. Say why, and give the
          // message back to the composer to shorten it.
          outcome = 'refused';
          turn.patch(assistantId, (msg) => ({ ...msg, status: 'too_long' }));
          turn.run((v) => v.giveBack(question));
          return;
        }
        if (!res.ok || !res.body || !(res.headers.get('content-type') ?? '').startsWith('text/event-stream')) {
          outcome = 'refused';
          // This workspace has no Dapta workspace behind it: say that, not
          // "right now", since trying again will not change it.
          const here = !res.ok && isNotInWorkspace(await res.json().catch(() => null));
          turn.patch(assistantId, (msg) => ({ ...msg, status: 'unavailable', ...(here ? { unavailableReason: 'workspace' as const } : {}) }));
          return;
        }
        for await (const event of readSseStream(res.body)) {
          heardEvents += 1;
          heard();
          answer = applyDaptiEvent(answer, event).message;
          facts = noteTurnEvent(facts, event);
          turn.patch(assistantId, (msg) => applyDaptiEvent(msg, event).message);
          turn.run((v) => v.onStreamEvent(event));
          const meta = daptiEventMeta(event);
          const named = meta.conversationId;
          if (named) {
            turn.conversationId = named;
            turn.run((v) => v.nameConversation(named));
            // Out of sight, a first turn's marker learns its conversation
            // now: a reload before the person comes back looks for it there.
            if (!turn.shown && turn.workspace) nameInflight(turn.workspace, named);
          }
          const usageNow = meta.usage;
          if (usageNow) turn.run((v) => v.takeUsage(usageNow));
          const limitGate = readGate(event);
          if (limitGate) turn.run((v) => v.setGate(limitGate));
          finished = finished || meta.finished;
        }
        if (finished) {
          turn.patch(assistantId, (msg) => settleMessage(msg, true));
          outcome = 'finished';
        } else if (stalled) {
          // Nothing came from Dapti for too long: look for what it stored.
          lost = lose('stall');
          if (lost) outcome = 'dropped';
        } else if (controller.signal.aborted) {
          // Stop (or the turn being dropped) won the race with the stream's end.
          outcome = turn.stopped ? 'stopped' : 'detached';
          turn.patch(assistantId, (msg) => settleMessage(msg, true));
        } else {
          // The stream closed without Dapti's last event (or with this app's
          // `dforms_turn_cut`): Dapti's side ended the turn, not this
          // browser's connection. Same recovery, its own words.
          lost = lose('server');
          if (lost) outcome = 'dropped';
        }
      } catch {
        if (stalled && !finished) {
          lost = lose('stall');
          if (lost) outcome = 'dropped';
        } else if (finished && !turn.stopped) {
          // Dapti already closed the turn: only the tail of the stream was lost
          // (or never closed, and the watchdog gave up on it).
          outcome = 'finished';
          turn.patch(assistantId, (msg) => settleMessage(msg, true));
        } else if (controller.signal.aborted) {
          outcome = turn.stopped ? 'stopped' : 'detached';
          turn.patch(assistantId, (msg) => settleMessage(msg, true));
        } else {
          // The connection dropped, not Dapti.
          lost = lose('drop');
          if (lost) outcome = 'dropped';
        }
      } finally {
        clearInterval(watchdog);
        const settled = settleMessage(answer, true);
        const closing = outcome === 'finished' && settled.status === 'done' ? waitingBlock(answer.text) : null;
        const waiting = closing !== null;
        // Finished, and nothing to read: reported by the home, once.
        const empty: DaptiEmptyTurn | null =
          outcome === 'finished' && isEmptyAnswer(settled)
            ? {
                ...facts,
                conversationId: turn.conversationId ?? conversationId.current ?? null,
                hasFiles: Boolean(settled.documents?.length || settled.artifacts?.length),
              }
            : null;
        // The chat on screen ends the turn now; with none, the next chat on
        // the home does when it picks the turn up (`ChatTurnView.end`).
        turn.ended = true;
        markDaptiTurn(assistantId, false);
        const end: ChatTurnEnd = { turn, assistantId, outcome, waiting, lost, empty, closing, gated: settled.status === 'limit' };
        turn.run((v) => v.end(end));
      }
    },
    [formId, setMessages, onQuestion, view, workspace, dock],
  );

  // The script's own turns go out through the same `send` as a typed message.
  // A layout effect: it is in place before any effect of the home runs.
  useLayoutEffect(() => {
    if (!sendRef) return;
    sendRef.current = (text, opts) => void send(text, opts);
    return () => {
      sendRef.current = null;
    };
  }, [sendRef, send]);

  // A turn an earlier chat left running: shown here from where it is. And
  // going away leaves the turn this chat shows to the next chat on the home
  // instead of aborting it: only Stop, or the home dropping it ("New
  // conversation", another conversation), ends it from the browser.
  useEffect(() => {
    const adopted = turnRef.current;
    if (adopted) {
      messagesNow.current = adopted.messages;
      setMessagesState(adopted.messages);
      abort.current = adopted.controller;
      if (adopted.conversationId) conversationId.current = adopted.conversationId;
      setStreaming(true);
      adopted.attach(view);
    }
    return () => {
      turnRef.current?.detach(view, messagesNow.current);
    };
  }, [view]);

  /** "Stay on <tab>": dForms goes back to this tab's workspace; the refused message waits in the composer. */
  const stayInWorkspace = async () => {
    const move = movedRef.current;
    if (!move || move.busy || !onStayInWorkspace) return;
    setMoved({ ...move, busy: true, failed: false });
    const ok = await onStayInWorkspace().catch(() => false);
    if (!ok) {
      setMoved({ ...move, busy: false, failed: true });
      return;
    }
    setMoved(null);
    if (move.question) {
      setBackOnTab(move.question);
      setDraft((d) => (d.trim() ? d : move.question!));
    }
  };

  const reloadInWorkspace = () => {
    const current = movedRef.current?.current;
    if (onReloadWorkspace && current) onReloadWorkspace(current);
    else window.location.reload();
  };

  const stop = () => {
    // An abort that is the person's, not the turn being dropped.
    const turn = turnRef.current;
    if (turn) turn.stopped = true;
    abort.current?.abort();
  };

  // The screen that offers credits names the balance; when Dapti could not
  // read it, the server reads it from Dapta billing. Same for the counter.
  const needsGateBalance = gate?.kind === 'optin' && gate.balance === null;
  // Never for a person who is not billed (contract C5).
  const needsUsageBalance = wantsBalance(usage);
  useEffect(() => {
    if (!needsGateBalance && !needsUsageBalance) return;
    let live = true;
    void readBalance().then((r) => {
      const balance = r?.usage?.balance ?? null;
      if (!live || balance === null) return;
      if (needsGateBalance) setGate((g) => (g ? withBalance(g, balance) : g));
      if (needsUsageBalance) setUsage((u) => (u && wantsBalance(u) ? { ...u, balance } : u));
    });
    return () => {
      live = false;
    };
  }, [needsGateBalance, needsUsageBalance]);

  // The memory note shows once per person: stored as seen as soon as it is on screen.
  // It leaves by itself after a moment: the line it takes belongs to the chat.
  const [memoryNoticeGone, setMemoryNoticeGone] = useState(false);
  const showMemoryNotice = setup?.showMemoryNotice === true && !memoryShownBefore.current && !memoryNoticeGone;
  useEffect(() => {
    if (!showMemoryNotice || memoryReported.current) return;
    memoryReported.current = true;
    if (carry) carry.memoryNoticeShown = true;
    void postJson('/api/dapti/memory-notice');
  }, [showMemoryNotice, carry]);

  /** Send again the question a failed answer belonged to. */
  /** "Ask again" on a stored question with no answer: back in the composer, never sent by itself. */
  const askAgain = (assistantIndex: number) => {
    const question = messages[assistantIndex - 1];
    if (question?.role !== 'user') return;
    setDraft((d) => (d.trim() ? d : question.text));
    input.current?.focus();
  };

  const retry = (assistantIndex: number) => {
    const question = messages[assistantIndex - 1];
    if (question?.role !== 'user' || streaming) return;
    setMessages((list) => list.slice(0, assistantIndex - 1));
    void send(question.text, question.suggestion ? { suggestion: question.suggestion } : {});
  };

  /** Yes to Dapta credits (stored once per person), then the message that hit the limit runs again. */
  const continueWithCredits = async () => {
    setGateBusy(true);
    setConsentFailed(false);
    const res = await postJson('/api/dapti/credits-consent');
    setGateBusy(false);
    if (!res?.ok) {
      setConsentFailed(true);
      return;
    }
    setGate(null);
    retry(messages.length - 1);
  };

  /**
   * Two extra free turns for Dapti to explain Dapta, once a day. None given
   * says why on the limit screen: already taken today (the button goes), or
   * Dapti did not answer (the button stays, to try again).
   */
  const whatIsDapta = async () => {
    setAskedWhatIsDapta(true);
    setWhatIsDaptaNote(null);
    setGateBusy(true);
    const res = await postJson('/api/dapti/what-is-dapta');
    const body = res?.ok ? ((await res.json().catch(() => null)) as { extraTurns?: unknown } | null) : null;
    setGateBusy(false);
    if (typeof body?.extraTurns !== 'number') {
      setAskedWhatIsDapta(false);
      setWhatIsDaptaNote('failed');
      return;
    }
    if (body.extraTurns <= 0) {
      setWhatIsDaptaNote('used');
      return;
    }
    whatIsDaptaTurn.current = 1;
    void send(m.usage.whatIsDaptaQuestion);
  };

  // While the free messages are used up and nothing is chosen, the composer waits.
  const capped = gate?.kind === 'optin' || gate?.kind === 'no_credits';
  const lastIndex = messages.length - 1;
  const limitScreen =
    gate && messages[lastIndex]?.status === 'limit' ? (
      <DaptiLimitScreen
        gate={gate}
        m={m}
        locale={setup?.locale}
        links={setup?.links ?? { claude: CONNECT_GUIDE, chatgpt: CONNECT_GUIDE, memory: null }}
        showWhatIsDapta={canAskWhatIsDapta(gate, askedWhatIsDapta)}
        whatIsDaptaNote={whatIsDaptaNote}
        busy={streaming || gateBusy}
        consentFailed={consentFailed}
        onUseCredits={() => void continueWithCredits()}
        onWhatIsDapta={() => void whatIsDapta()}
        onRetry={() => retry(lastIndex)}
      />
    ) : null;

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(draft);
    }
  };

  // Grow the composer with its text, up to a few lines. The box is sized
  // border-box: its height is the text's (`scrollHeight`, padding included)
  // plus its borders, or one line already overflows by 2 px and draws a
  // scrollbar. The scrollbar only comes once the text is past the most it grows to.
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    const full = el.scrollHeight + (el.offsetHeight - el.clientHeight);
    el.style.height = `${Math.min(full, COMPOSER_MAX_PX)}px`;
    el.style.overflowY = full > COMPOSER_MAX_PX ? 'auto' : 'hidden';
  }, [draft]);
  // The column can change width under a draft (the preview opens, the rail
  // folds, the window resizes): its lines wrap again, so it is sized again.
  useEffect(() => {
    const el = input.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      el.style.height = 'auto';
      const full = el.scrollHeight + (el.offsetHeight - el.clientHeight);
      el.style.height = `${Math.min(full, COMPOSER_MAX_PX)}px`;
      el.style.overflowY = full > COMPOSER_MAX_PX ? 'auto' : 'hidden';
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // A conversation still loading is drawn as one (its placeholders), not as the empty chat.
  const scripting = Boolean(scriptAt?.size || scriptAfter);
  const restoringView = loading && messages.length === 0 && !scripting;
  const empty = messages.length === 0 && !loading && !scripting;
  // The script's steps answered past the last message (a stored conversation may come back shorter).
  const scriptLate = scriptAt ? [...scriptAt].filter(([at]) => at >= messages.length) : [];
  // The last answer that made or changed a form: the card to see it goes under it.
  const formAt = formCard
    ? messages.reduce((at, msg, i) => (msg.role === 'assistant' && msg.status === 'done' && msg.tools.some((x) => x.status === 'done' && leavesForm(x.name)) ? i : at), -1)
    : -1;
  // The composer counts like the server (trimmed): a counter from 2,000
  // characters, and past the limit Send is off with a line that says why.
  const draftLength = questionLength(draft);
  const draftTooLong = isTooLong(draftLength);
  const tooLongLine = t(m.polish.tooLong, { limit: formatCount(DAPTI_MAX_QUESTION_CHARS, setup?.locale) });
  const linkChips = useMemo<DaptiLinkChipSetup>(
    () => ({
      origin,
      open: m.polish.linkOpen,
      copy: m.polish.linkCopy,
      copied: m.polish.linkCopied,
      copyFailed: m.polish.linkCopyFailed,
      copyLink: m.polish.linkCopyLink,
      newTab: m.polish.linkNewTab,
    }),
    [origin, m.polish],
  );
  // A confirm card is answered by its own buttons only: typing something else
  // leaves it open until a newer card or a change made by Dapti replaces it.
  const confirmStates = useMemo(() => daptiConfirmStates(messages), [messages]);
  const privateFrom = privateTurnsFrom(messages, { pending: streaming || recovering });
  const confirmChoices = useMemo(() => daptiConfirmChoices(messages), [messages]);
  // A card's click is sent in fixed protocol words (`Cancelo`); its bubble
  // says what it did, in the card's language. Those clicks say nothing about
  // the conversation's language, which the words around each answer follow.
  const confirmReplies = useMemo(() => daptiConfirmReplies(messages), [messages]);
  const conversationLocales = useMemo(
    () => daptiConversationLocales(messages, (i) => confirmReplies[i] != null),
    [messages, confirmReplies],
  );
  const bubbleText = (i: number): string => {
    const msg = messages[i]!;
    const reply = confirmReplies[i];
    if (!reply) return msg.text;
    const card = messages[reply.card];
    const locale = daptiCardLocale(reply.block, card ? answerWordsLocale(card.text) : null, conversationLocales[reply.card]);
    return daptiConfirmReplyText(reply, daptiMessagesIn(locale, m));
  };

  // The composer and the counter: in the chat's card, or in the bar docked
  // to the bottom of a phone's screen. One of them only, never both.
  const lastRefused = messages[lastIndex]?.status === 'workspace_changed';
  const workspaceCard =
    moved && workspace ? (
      <DaptiWorkspaceChanged
        m={m}
        tab={workspace}
        current={moved.current}
        busy={moved.busy}
        failed={moved.failed}
        onReload={reloadInWorkspace}
        onStay={onStayInWorkspace ? () => void stayInWorkspace() : null}
      />
    ) : null;

  // The home's start page: the greeting alone, the suggestions under the
  // composer in the card (a phone keeps them above its docked composer).
  const starting = greeting !== undefined;
  const chipsBelow = starting && !dock && !collapsed;
  // The empty start page in the card reads as one block: the greeting, the
  // composer on the card's own surface (no band of its own, so nothing cuts
  // across the card) and the suggestions under it. The band comes back with
  // the first message.
  const bare = starting && empty && !dock;
  // The home on a tablet or a desktop: the chat is the page, not a card on
  // it. No frame, no band under the conversation: the composer floats at the
  // foot of the reading column, the send button inside its box.
  const frameless = starting && !dock;
  // Frameless, the column alone sets the width: the composer, the chips, the
  // banners and the conversations under them line up at every width.
  const side = dock ? SIDE.dock : frameless ? '' : SIDE.card;
  const band = bare || frameless ? '' : 'border-t border-border bg-muted';
  const bandBg = bare || frameless ? '' : 'bg-muted';
  const suggestions = (
    <div
      className={cn('flex flex-wrap gap-2', starting && cn(DAPTI_COLUMN, 'justify-center'))}
      data-testid="dapti-suggestions"
    >
      {m.suggestions.map((s) => (
        <button
          key={s.id}
          type="button"
          data-suggestion={s.id}
          // The bubble reads the short line; the full request rides with it.
          onClick={() => void send(s.label, { suggestion: suggestionTurnFor(s.id, s.label) })}
          className="min-h-11 rounded-full border border-border bg-background px-4 py-2 text-left text-sm font-medium text-foreground transition-colors hover:border-signal-edge hover:bg-signal/10 md:min-h-10"
        >
          {s.label}
        </button>
      ))}
    </div>
  );
  const composer = (
    <>
      {workspaceCard && !lastRefused ? (
        <div className={cn(band, 'py-3 sm:py-4', side)}>
          <div className={DAPTI_COLUMN}>{workspaceCard}</div>
        </div>
      ) : null}
      <form
        className={cn(band, bare ? 'py-2' : 'py-3 sm:py-4', side)}
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft);
        }}
      >
        <div className={cn(DAPTI_COLUMN, 'flex items-end gap-2', frameless && 'relative')} data-testid="dapti-composer">
          <textarea
            ref={input}
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            disabled={capped}
            placeholder={m.placeholder}
            aria-label={m.placeholder}
            data-testid="dapti-input"
            // One focus indicator, drawn inside the box: a 2 px outline in the
            // focus colour pulled in over the border (offset -2 px), so the grey
            // border never shows beside it and nothing is drawn outside the box
            // for the chat's clip boxes to cut. An outline, not a shadow, so it
            // stays in forced-colours mode. `!`, because the global
            // `:focus-visible` outline is unlayered and beats any plain utility:
            // left alone it drew a second ring 2 px outside the border. Kept
            // out of `cn`: tailwind-merge folds these four into one.
            className={`${cn(
              'max-h-40 min-w-0 flex-1 resize-none overflow-y-hidden border border-border text-base leading-6 text-foreground placeholder:text-faint',
              frameless
                ? 'min-h-14 rounded-3xl bg-card py-4 pl-5 pr-16 shadow-sm'
                : 'min-h-11 rounded-2xl bg-background px-4 py-2.5',
            )} ${COMPOSER_FOCUS}`}
          />
          {streaming ? (
            <button
              type="button"
              onClick={stop}
              aria-label={m.stop}
              title={m.stop}
              className={cn(
                'flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border bg-background text-foreground hover:bg-accent',
                frameless && 'absolute bottom-1.5 right-2',
              )}
            >
              <i aria-hidden className="pi pi-stop" style={{ fontSize: 14 }} />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!draft.trim() || draftTooLong || capped || recovering || moved !== null}
              aria-label={m.send}
              title={m.send}
              data-testid="dapti-send"
              className={cn(
                'flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-signal text-signal-foreground disabled:border disabled:border-border disabled:bg-background disabled:text-muted-foreground disabled:shadow-none',
                frameless && 'absolute bottom-1.5 right-2',
              )}
            >
              <i aria-hidden className="pi pi-arrow-up" style={{ fontSize: 16 }} />
            </button>
          )}
        </div>
      </form>
      {showsCharCount(draftLength) ? (
        <div className={cn(bandBg, 'pb-2 text-xs', side)}>
          <div className={cn(DAPTI_COLUMN, 'flex flex-wrap items-center justify-between gap-x-3 gap-y-1')}>
            {draftTooLong ? (
              <p role="alert" data-testid="dapti-too-long" className="font-medium text-destructive">
                {tooLongLine}
              </p>
            ) : null}
            <span
              data-testid="dapti-char-count"
              aria-live="polite"
              className={cn('ml-auto tabular-nums', draftTooLong ? 'font-semibold text-destructive' : 'text-foreground/80')}
            >
              {t(m.polish.charCount, {
                count: formatCount(draftLength, setup?.locale),
                limit: formatCount(DAPTI_MAX_QUESTION_CHARS, setup?.locale),
              })}
            </span>
          </div>
        </div>
      ) : null}
      {(usage || showMemoryNotice) && keyboard !== 'composer' ? (
        <div className={cn(bandBg, 'pb-3', side)} data-testid="dapti-footer">
          <div className={cn(DAPTI_COLUMN, 'flex flex-col gap-1.5')}>
            {usage ? <DaptiUsageMeter usage={usage} m={m} locale={setup?.locale} /> : null}
            {showMemoryNotice ? <DaptiMemoryNotice m={m} href={setup?.links.memory ?? null} onGone={() => setMemoryNoticeGone(true)} /> : null}
          </div>
        </div>
      ) : null}
    </>
  );

  return (
    <section
      aria-label={m.label}
      data-testid="dapti-chat"
      data-free-used={usage?.freeUsed}
      data-free-limit={usage?.freeLimit}
      data-collapsed={collapsed || undefined}
      className={cn(
        'flex flex-col overflow-hidden rounded-3xl',
        // Collapsed on a phone, only the docked composer is left: no empty card.
        // Docked on a phone, the conversation sits on the page itself, so the
        // text gets the screen's width inside the page's padding.
        collapsed || dock || frameless ? 'border-0' : 'border border-border bg-card',
        (dock || frameless) && 'rounded-none',
        fill && !collapsed ? 'h-full min-h-0' : !fill && !collapsed && !frameless && 'mb-10',
      )}
    >
      <div
        ref={scroller}
        hidden={collapsed}
        data-testid="dapti-log"
        className={cn(
          // Positioned: the absolutely placed pieces inside the messages (each
          // message's screen reader label is `sr-only`, i.e. absolute) take
          // this box as their containing block, so they scroll and clip with
          // it. Left unpositioned, a label further down than the window
          // escaped every scroll box above it and made the page itself taller.
          // Only up and down: nothing in a message is wider than the column
          // (long words wrap, tables scroll inside their own box), and the
          // list never draws a side-to-side scrollbar even if something is.
          'relative overflow-y-auto overflow-x-hidden',
          dock ? 'px-0 py-3' : frameless ? cn('px-0', empty ? 'pb-4 pt-0' : 'py-5') : cn(SIDE.card, bare ? 'pb-2 pt-10 sm:pt-12' : 'py-5'),
          fill ? 'min-h-0 flex-1' : empty ? 'min-h-0' : 'max-h-[60vh] min-h-[280px] sm:max-h-[560px]',
          // The phone's start page fills the room above the docked composer
          // (`DaptiHome`): the greeting and the suggestions sit in its middle.
          fill && starting && empty && 'flex flex-col',
        )}
        aria-live="polite"
        aria-busy={streaming}
        onScroll={onListScroll}
        onWheel={releaseStick}
        onTouchStart={releaseStick}
        onKeyDown={releaseStick}
      >
        <div
          ref={column}
          // `overflow-wrap: anywhere` is inherited: an address or a word longer
          // than the column breaks wherever it must, in a message, an option
          // of a card or a file name, instead of widening the list. Single
          // line labels that truncate are unaffected (they never wrap).
          className={cn(DAPTI_COLUMN, 'flex flex-col gap-6 [overflow-wrap:anywhere]', fill && starting && empty && 'my-auto')}
          data-testid="dapti-column"
        >
          {restoringView ? (
            <div className="flex flex-col gap-6" data-testid="dapti-loading" role="status">
              <span className="sr-only">{m.restoring}</span>
              <div aria-hidden className="ml-auto h-10 w-2/5 animate-pulse rounded-3xl bg-muted" />
              <div aria-hidden className="flex flex-col gap-2.5">
                <div className="h-6 w-24 animate-pulse rounded-full bg-muted" />
                <div className="h-4 w-11/12 animate-pulse rounded-full bg-muted" />
                <div className="h-4 w-3/4 animate-pulse rounded-full bg-muted" />
              </div>
            </div>
          ) : empty ? (
            <div className={cn('flex flex-col gap-4 py-2 sm:py-4', starting && 'items-center text-center')}>
              <div>
                <h2
                  className={cn(
                    'font-bold tracking-tight text-foreground',
                    frameless ? 'text-3xl sm:text-4xl' : 'text-2xl sm:text-3xl',
                  )}
                  data-testid="dapti-greeting"
                >
                  {greeting ?? m.title}
                </h2>
                {starting ? null : <p className="mt-1 text-base text-muted-foreground">{m.subtitle}</p>}
              </div>
              {chipsBelow ? null : suggestions}
            </div>
          ) : (
            <>
            {messages.map((msg, i) => (
              <Fragment key={msg.id}>
              {scriptAt?.get(i)}
              {msg.role === 'user' ? (
                // The label sits outside the row that pushes the bubble right:
                // an `sr-only` box placed at the end of a flex row stuck out
                // 1 px past the column (its -1 px margin), and that pixel gave
                // the whole message list a side-to-side scrollbar.
                // Keyed on the mark: the recorder masks a text when it first
                // records its node and never sends it again for a class taken
                // off, so a question shown in clear after its turn is a new node.
                <div key={i >= privateFrom ? 'private' : 'clear'} data-testid="dapti-user-message" className={i >= privateFrom ? PRIVATE : undefined}>
                  <p className="sr-only">{m.you}</p>
                  <div className="flex justify-end">
                    <UserBubble text={bubbleText(i)} m={m} />
                  </div>
                </div>
              ) : (
                <AssistantMessage
                  message={msg}
                  hidden={i >= privateFrom}
                  m={m}
                  answer={answerAfter(messages, i)}
                  confirmStates={confirmStates[i] ?? []}
                  confirmChoices={confirmChoices[i] ?? []}
                  conversationLocale={conversationLocales[i] ?? null}
                  busy={streaming || recovering}
                  onSend={(text, opts) => void send(text, opts)}
                  onRetry={() => retry(i)}
                  onCheckAgain={() => checkAgain(msg.id)}
                  onAskAgain={() => askAgain(i)}
                  quiet={quietId === msg.id}
                  checking={recovering}
                  builderHref={builderHref}
                  daptaUrl={daptaUrl}
                  daptaHandoff={daptaHandoff}
                  origin={origin}
                  conversationFormId={conversationFormId === undefined ? formId : conversationFormId}
                  linkChips={linkChips}
                  tooLongLine={tooLongLine}
                  limitScreen={i === lastIndex ? limitScreen : null}
                  last={i === lastIndex}
                  workspaceCard={i === lastIndex ? workspaceCard : null}
                  workspaceNote={
                    i === lastIndex && backOnTab !== null && workspace ? t(m.workspace.sendAgain, { tab: workspace.name }) : null
                  }
                  scripted={scriptedAnswer}
                  question={messages[i - 1]?.role === 'user' ? messages[i - 1]!.text : ''}
                  formCard={i === formAt ? formCard : null}
                />
              )}
              </Fragment>
            ))}
            {scriptLate.map(([at, views]) => (
              <Fragment key={at}>{views}</Fragment>
            ))}
            {scriptAfter}
            </>
          )}
        </div>
      </div>
      {unseen && !collapsed ? (
        // Over the bottom of the list, in a box of no height: nothing moves when it comes or goes.
        <div className="relative z-10 h-0" data-testid="dapti-new-messages-anchor">
          <button
            type="button"
            onClick={() => toBottom(true)}
            data-testid="dapti-new-messages"
            className="absolute bottom-3 left-1/2 inline-flex h-9 -translate-x-1/2 items-center gap-1.5 rounded-full border border-border bg-background px-3 text-xs font-semibold text-foreground shadow-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:h-11"
          >
            <i aria-hidden className="pi pi-arrow-down" style={{ fontSize: 11 }} />
            {m.newMessages}
          </button>
        </div>
      ) : null}
      {dock ? (
        <div
          ref={dockRef}
          data-testid="dapti-dock"
          // Fixed to the bottom of the screen: above the home indicator (safe
          // area) and, on iOS, above the keyboard (`--dapti-kb`, set by the
          // home). Under the mobile top bar and the navigation drawer. Opaque,
          // on its own surface, and drawn on down past the screen's edge: the
          // page under it never shows below the bar, whatever iOS reports
          // while its keyboard or toolbars move.
          className={cn('fixed inset-x-0 z-20 bg-muted pb-[env(safe-area-inset-bottom)]', keyboard === 'aside' && 'hidden')}
          style={{ bottom: 'var(--dapti-kb, 0px)' }}
        >
          <div aria-hidden data-testid="dapti-dock-cover" className="absolute inset-x-0 top-full h-[100dvh] bg-muted" />
          {composer}
        </div>
      ) : (
        composer
      )}
      {empty && chipsBelow ? (
        <div className={cn(frameless ? 'pb-2 pt-4' : 'pb-8 pt-3 sm:pb-10', side)}>{suggestions}</div>
      ) : null}
    </section>
  );
}

/**
 * A message of the person. Past 8 lines it folds, with "Show more" and "Show
 * less": a pasted brief does not push the conversation off the screen. The
 * whole text is always in the page; folding only clips how much shows.
 */
function UserBubble({ text, m }: { text: string; m: DaptiMessages }) {
  const folds = foldsUserMessage(text);
  const [open, setOpen] = useState(false);
  const textId = useId();
  return (
    <div className="flex max-w-[85%] flex-col items-end gap-1 md:max-w-[75%]">
      <p
        id={textId}
        data-testid="dapti-user-text"
        data-folded={folds ? String(!open) : undefined}
        className={cn(
          'max-w-full whitespace-pre-wrap [overflow-wrap:anywhere] rounded-[18px] bg-muted px-4 py-2.5 text-base leading-[1.6] text-foreground',
          folds && !open && 'line-clamp-8',
        )}
      >
        {text}
      </p>
      {folds ? (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={textId}
          data-testid="dapti-user-fold"
          className="inline-flex min-h-11 items-center rounded-full px-3 text-sm font-semibold text-foreground hover:bg-accent md:min-h-8"
        >
          {open ? m.polish.showLess : m.polish.showMore}
        </button>
      ) : null}
    </div>
  );
}

/** The index of the last segment that came from a fence (a block, raw or pending), or -1. */
function lastFenceIndex(segments: ReturnType<typeof splitDaptiSegments>): number {
  for (let i = segments.length - 1; i >= 0; i--) if (segments[i]!.kind !== 'markdown') return i;
  return -1;
}

function AssistantMessage({
  message,
  hidden = false,
  m: platformMessages,
  answer,
  confirmStates,
  confirmChoices = [],
  conversationLocale = null,
  busy,
  onSend,
  onRetry,
  onCheckAgain,
  onAskAgain,
  quiet = false,
  checking,
  builderHref,
  daptaUrl,
  daptaHandoff,
  origin,
  conversationFormId = null,
  linkChips,
  tooLongLine,
  limitScreen,
  last = false,
  workspaceCard = null,
  workspaceNote = null,
  scripted = null,
  question = '',
  formCard = null,
}: {
  message: DaptiChatMessage;
  /** The answer may repeat responses or credentials: hidden from session recordings (`privateTurnsFrom`). */
  hidden?: boolean;
  m: DaptiMessages;
  answer: string | null;
  /** The state of each confirm card of the message, in order (`daptiConfirmStates`). */
  confirmStates: DaptiConfirmState[];
  /** Which button answered each confirm card of the message (`daptiConfirmChoices`). */
  confirmChoices?: (DaptiConfirmReply['kind'] | null)[];
  /** The conversation's language at this answer, for what it does not say itself (`daptiConversationLocales`). */
  conversationLocale?: Locale | null;
  busy: boolean;
  onSend: (text: string, opts?: SendOptions) => void;
  onRetry: () => void;
  /** "Check again" on a lost turn: looks for the stored reply, never resends. */
  onCheckAgain: () => void;
  /** "Ask again" on a stored question with no answer: puts it back in the composer. */
  onAskAgain: () => void;
  /** Nothing has come from Dapti for a while in this turn. */
  quiet?: boolean;
  /** The chat is looking for a lost turn right now. */
  checking: boolean;
  builderHref: string;
  daptaUrl: string | null;
  daptaHandoff: boolean;
  origin?: string;
  /** The form the conversation is about, for a publish card that names none. */
  conversationFormId?: string | null;
  /** Public forms and pages of this app in the answer, drawn as chips. */
  linkChips: DaptiLinkChipSetup;
  /** What a turn refused for its length says. */
  tooLongLine: string;
  /** The limit screen, drawn in place of the plain limit line on the turn that hit it. */
  limitScreen?: ReactNode;
  /** The last message of the conversation: its closing question is marked to scroll to. */
  last?: boolean;
  /** The card naming both workspaces, drawn in place of a turn refused for a switch while it is open. */
  workspaceCard?: ReactNode;
  /** What a refused turn says once the person stayed on this tab's workspace. */
  workspaceNote?: string | null;
  /** How the script draws Dapti's answers (`DaptiChat`'s `scriptedAnswer`). */
  scripted?: DaptiScriptedAnswer | null;
  /** The message it answers. */
  question?: string;
  /** The way to the form this answer left (`DaptiChat`'s `formCard`). */
  formCard?: ReactNode;
}) {
  const all = splitDaptiSegments(message.text);
  // A closing card the script's own one stands in for. Left out while it
  // streams too (its "Preparing options" outline included), so the card that
  // stays is drawn once: never the choice first and the script's a moment later.
  const closing = scripted ? (message.status === 'done' ? lastFenceIndex(all) : all.length - 1) : -1;
  const closingSeg = closing >= 0 && closing === all.length - 1 ? all[closing]! : null;
  const closingSelect =
    closingSeg !== null &&
    ((closingSeg.kind === 'block' && closingSeg.block.type === 'dcb-select' && scripted!.replaces(closingSeg.block, question)) ||
      (closingSeg.kind === 'pending' && closingSeg.type === 'dcb-select' && scripted!.replaces(null, question)));
  const segments = closingSelect ? all.slice(0, closing) : all;
  // The script draws the steps of its build; undefined leaves the chat's own.
  const scriptedSteps = scripted ? scripted.steps(message, question) : undefined;
  // The language Dapti answered in, read from its text: the cards and files
  // that carry no words of their own (figures, rows, a CSV) speak it too.
  const answerLocale = answerWordsLocale(message.text);
  // Everything this app writes around the answer (a card still loading, the
  // files, a lost or unavailable answer) speaks that language too.
  // Before its first word (the steps, "Writing the answer"), or when its words
  // do not say, the language of the conversation: Dapti answers in the
  // language the person wrote, which may not be the platform's.
  const m = daptiMessagesIn(answerLocale ?? conversationLocale, platformMessages);
  // The text may still get more words: its last paragraph is not final yet.
  // (A turn being recovered is replaced whole when it comes back, never grown.)
  const growing = message.status === 'streaming';
  let confirmIndex = 0;
  // The person's next message answers one block at most: the one whose button
  // sent it, or the last that takes a typed answer. The rest stay unanswered,
  // and past the reply they can no longer be clicked.
  const blocks = segments.flatMap((seg) => (seg.kind === 'block' ? [seg.block] : []));
  const owner = answeredBlock(blocks, answer, LITE_MESSAGES);
  let blockIndex = 0;
  // The block the turn ends on, when it waits for the person: the chat scrolls
  // it into view at the end of the turn (`data-dapti-waiting`).
  const waitingAt =
    last && message.status === 'done' && waitingBlock(message.text) ? lastFenceIndex(segments) : -1;
  return (
    <div className="flex w-full min-w-0 flex-col items-start gap-2.5" data-testid="dapti-assistant-message" data-status={message.status}>
      <span className="flex items-center gap-2 text-[15px] font-semibold text-foreground">
        <DaptiAvatar size={24} className="shrink-0" />
        Dapti
      </span>
      {scriptedSteps !== undefined ? scriptedSteps : <DaptiSteps message={message} m={m} quiet={quiet} />}
      {segments.length ? (
        // The cards beside the text draw this app's public links as the text does.
        <DaptiLinksProvider value={linkChips}>
          {/* A new node when the mark comes off, for the recorder (see the question's). */}
          <div key={hidden ? 'private' : 'clear'} className={cn(hidden && PRIVATE, 'w-full min-w-0')}>
            {segments.map((seg, i) => {
              switch (seg.kind) {
                case 'markdown':
                  return <DaptiMarkdown key={i} text={seg.text} links={linkChips} growing={growing && i === segments.length - 1} />;
                case 'text':
                  return <DaptiRawBlock key={i} type={seg.type} text={seg.text} />;
                case 'pending':
                  return <DaptiPendingBlock key={i} type={seg.type} m={m} />;
                case 'block': {
                  // A confirm card has its own state; every other block is
                  // answered only when the next message is its answer.
                  const confirmChoice = seg.block.type === 'dcb-confirm' ? (confirmChoices[confirmIndex] ?? null) : null;
                  const confirmState = seg.block.type === 'dcb-confirm' ? (confirmStates[confirmIndex++] ?? 'stale') : undefined;
                  const own = blockIndex++ === owner ? answer : null;
                  const view = (
                    <DaptiBlockView
                      key={i}
                      block={seg.block}
                      m={m}
                      onSend={onSend}
                      answer={own}
                      confirmState={confirmState}
                      confirmChoice={confirmChoice}
                      disabled={busy || (confirmState ? confirmState !== 'open' : answer !== null)}
                      daptaUrl={daptaUrl}
                      daptaHandoff={daptaHandoff}
                      origin={origin}
                      conversationFormId={conversationFormId}
                      answerLocale={answerLocale}
                      conversationLocale={conversationLocale}
                    />
                  );
                  // On a phone the docked composer covers the bottom of the
                  // screen: the block stops above it. Every block sits in the
                  // same box, the one the turn waits on marked: a card that
                  // becomes (or stops being) the one that waits keeps its
                  // place in the tree, so it is never drawn again from the
                  // start (a publish card's pictures back to their outline).
                  return (
                    <Fragment key={i}>
                    {/* A question that waits stays last, its buttons at the bottom. */}
                    {i === waitingAt ? formCard : null}
                    <div
                      data-dapti-waiting={i === waitingAt ? '' : undefined}
                      className={cn('mt-3 first:mt-0 empty:hidden', i === waitingAt && 'scroll-mb-[calc(var(--dapti-dock-h,0px)+0.75rem)]')}
                    >
                      {view}
                    </div>
                    </Fragment>
                  );
                }
              }
            })}
          </div>
        </DaptiLinksProvider>
      ) : null}
      {formCard && waitingAt < 0 ? <div className="w-full">{formCard}</div> : null}
      <DaptiAttachments documents={message.documents} artifacts={message.artifacts} m={m} />
      {message.status === 'unavailable' ? (
        <div className="rounded-2xl border border-border bg-card p-4 text-sm text-foreground" data-testid="dapti-unavailable" role="alert">
          <p>
            {message.lostBy === 'drop'
              ? m.recovery.droppedMayHaveRun
              : message.lostBy === 'server'
                ? m.recovery.endedMayHaveRun
                : message.lostBy === 'stall'
                  ? m.recovery.stalledMayHaveRun
                  : message.unavailableReason === 'workspace'
                    ? m.unavailableWorkspace
                    : m.unavailable}
          </p>
          <div className={DAPTI_ACTIONS}>
            <Link
              href={builderHref}
              className={daptiButton('primary')}
            >
              {m.builderLink}
              <i aria-hidden className="pi pi-arrow-right" style={{ fontSize: 12 }} />
            </Link>
            {/* Dapti cannot run in this workspace: trying again would only say the same. */}
            {message.unavailableReason === 'workspace' && !message.lostBy ? null : (
              <button
                type="button"
                onClick={onRetry}
                disabled={busy}
                className={daptiButton('secondary')}
              >
                {m.retry}
              </button>
            )}
          </div>
        </div>
      ) : null}
      {message.status === 'error' || message.status === 'interrupted' ? (
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground" role="alert" data-testid="dapti-error">
          <i aria-hidden className="pi pi-exclamation-circle" style={{ fontSize: 12 }} />
          {message.status === 'error'
            ? m.error
            : message.lostBy === 'drop'
              ? m.recovery.droppedMayHaveRun
              : message.lostBy === 'server'
                ? m.recovery.endedMayHaveRun
                : message.lostBy === 'stall'
                  ? m.recovery.stalledMayHaveRun
                  : m.interrupted}
          <button type="button" onClick={onRetry} disabled={busy} className="font-semibold text-foreground underline underline-offset-2 disabled:opacity-60">
            {m.retry}
          </button>
        </p>
      ) : null}
      {message.status === 'recovering' || message.status === 'still_working' ? (
        <p
          className="flex items-center gap-2 text-sm text-muted-foreground"
          role="status"
          data-testid={message.status === 'recovering' ? 'dapti-recovering' : 'dapti-still-working'}
        >
          <i aria-hidden className="pi pi-spinner pi-spin" style={{ fontSize: 12 }} />
          {message.status === 'recovering'
            ? message.lostBy === 'server'
              ? m.recovery.checkingEnded
              : message.lostBy === 'stall'
                ? m.recovery.checkingStalled
                : m.recovery.checking
            : m.recovery.stillWorking}
        </p>
      ) : null}
      {message.status === 'lost' ? (
        <div
          className="rounded-2xl border border-border bg-card p-4 text-sm text-foreground"
          data-testid="dapti-lost"
          data-lost-by={message.lostBy}
          role={message.lostBy === 'history' ? undefined : 'alert'}
        >
          <p>
            {message.lostBy === 'reload'
              ? m.recovery.lostReload
              : message.lostBy === 'server'
                ? m.recovery.lostEnded
                : message.lostBy === 'stall'
                  ? m.recovery.lostStalled
                  : message.lostBy === 'history'
                    ? m.recovery.lostHistory
                    : m.recovery.lostDrop}
          </p>
          <div className={DAPTI_ACTIONS}>
            <Link
              href={builderHref}
              className={daptiButton('primary')}
            >
              {m.builderLink}
              <i aria-hidden className="pi pi-arrow-right" style={{ fontSize: 12 }} />
            </Link>
            {message.lostBy === 'history' || message.lostBy === 'stall' ? (
              <button
                type="button"
                onClick={onAskAgain}
                disabled={busy}
                data-testid="dapti-ask-again"
                className={daptiButton('secondary')}
              >
                {m.recovery.askAgain}
              </button>
            ) : null}
            <button
              type="button"
              onClick={onCheckAgain}
              disabled={busy || checking}
              data-testid="dapti-check-again"
              className={daptiButton('secondary')}
            >
              {m.recovery.checkAgain}
            </button>
          </div>
        </div>
      ) : null}
      {message.status === 'workspace_changed' ? (
        workspaceCard ?? (
          <p className="text-sm text-muted-foreground" data-testid="dapti-workspace-not-sent">
            {workspaceNote ?? m.workspace.notSent}
          </p>
        )
      ) : null}
      {message.status === 'too_long' ? (
        <p className="flex items-center gap-2 text-sm text-foreground" role="alert" data-testid="dapti-too-long-turn">
          <i aria-hidden className="pi pi-exclamation-circle" style={{ fontSize: 12 }} />
          {tooLongLine}
        </p>
      ) : null}
      {message.status === 'limit' && limitScreen ? limitScreen : null}
      {message.status === 'limit' && !limitScreen ? (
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
