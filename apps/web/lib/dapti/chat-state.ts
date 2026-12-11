import { multiSelectLabels, splitDaptiSegments, type DaptiBlock } from './dcb';
import type { DaptiStreamEvent } from './sse';
import type { DaptiSuggestionTurn } from './suggestions';
import { usageFromJson } from './usage';
import { isNotInWorkspaceEvent } from './workspace-pin';
import { bareDformsTool, isDformsWriteTool } from './write-tools';
import { segmentJoin, withoutJoins } from './answer-text';

/**
 * The chat's state, as plain data, and how each stream event changes it. Pure,
 * so the whole conversation logic is tested without a browser.
 */

/**
 * Where a tool chip stands. `failed`: the engine said the call failed
 * (`tool_error`, `tool_result` with `success: false`) or closed its own turn
 * with the call still open. `unknown`: the chat stopped listening first (the
 * person pressed Stop, or the connection dropped), so it cannot know whether
 * the call ran upstream; a write may well have.
 */
export type DaptiToolStatus = 'running' | 'done' | 'failed' | 'unknown';

export interface DaptiTool {
  name: string;
  label: string;
  status: DaptiToolStatus;
  /**
   * When the chat first saw the tool (`tool_pending`, or `tool_started` when
   * no pending came first), in ms since the epoch. Kept through the later
   * events of the same call, for the elapsed time of a long step.
   */
  startedAt?: number;
}

/**
 * Where an assistant message stands. `limit`: the turn ran nothing because of
 * the allowance, either the free messages of the day are used up or the Dapta
 * credits could not be used (`limitReason`; the counter and the limit screen
 * are drawn elsewhere, `dapti-usage.tsx`); `interrupted`: the stream ended
 * before Dapti said it was done; `unavailable`: Dapti could not be reached at
 * all.
 *
 * The recovery and refusal paths, set by the chat itself, never by a stream
 * event: `recovering`: the connection dropped mid answer and the chat is
 * looking for the stored reply; `still_working`: a reload found the turn
 * still running; `lost`: no reply turned up in time, the request may still
 * have run; `workspace_changed`: the route refused the turn because another
 * tab switched workspace (409); `too_long`: the route refused the question
 * for its length (413). None of them is ever settled by `settleMessage`.
 */
export type DaptiMessageStatus =
  | 'streaming'
  | 'done'
  | 'error'
  | 'interrupted'
  | 'limit'
  | 'unavailable'
  | 'recovering'
  | 'still_working'
  | 'lost'
  | 'workspace_changed'
  | 'too_long';

/**
 * Why a `limit` turn ran nothing: `credits` when Dapti stopped it with
 * `credits_exhausted` (credits are on but could not be charged). Absent: the
 * free messages of the day are used up (`credits_optin_required`).
 */
export type DaptiLimitReason = 'credits';

/**
 * A file Dapti made in the turn (a CSV export), from the `research_docs` of
 * the final answer. The file itself stays in memory as base64: the browser
 * builds the download from it and never draws it as text.
 */
export interface DaptiDocument {
  fileName: string;
  fileBase64: string;
  /** `csv` when the file is a CSV (rows and columns apply), else `file`. */
  kind: 'csv' | 'file';
  title: string;
  rowCount: number | null;
  columnCount: number | null;
}

/** A report Dapti saved in Dapta during the turn (`artifact_data`); dForms only names it. */
export interface DaptiArtifact {
  id: string;
  title: string;
}

export interface DaptiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  tools: DaptiTool[];
  status: DaptiMessageStatus;
  limitReason?: DaptiLimitReason;
  /** The files of the turn, only when it made any. */
  documents?: DaptiDocument[];
  /** The reports of the turn, only when it saved any. */
  artifacts?: DaptiArtifact[];
  /**
   * How the chat lost sight of the turn, when it did: the connection dropped
   * (`drop`), Dapti's side ended the stream without its last event (`server`),
   * nothing came from Dapti for too long and the chat stopped waiting
   * (`stall`), or the page reloaded mid answer (`reload`). `history`: a
   * stored conversation holds the question and no answer to it (the turn
   * never ended, upstream). It picks the words of the `recovering`, `lost`,
   * `unavailable` and `interrupted` views.
   */
  lostBy?: 'drop' | 'server' | 'stall' | 'reload' | 'history';
  /**
   * The answer of a stored question with no answer (`lostBy: 'history'`):
   * when Dapti stored that question, in ms since the epoch, when it said.
   * A recent one may still be running upstream, so the chat waits for it.
   */
  askedAt?: number;
  /**
   * Why an `unavailable` turn could not reach Dapti, when the route said:
   * `workspace`, this workspace has no Dapta workspace behind it
   * (`DAPTI_NOT_IN_WORKSPACE`), so retrying will not help. Absent: any other
   * failure ("not available right now").
   */
  unavailableReason?: 'workspace';
  /**
   * A question sent from a chip of the empty chat (`lib/dapti/suggestions.ts`):
   * which one, so sending it again (Try again, credits) still carries the
   * full request. Never set on an answer, nor on a stored conversation.
   */
  suggestion?: DaptiSuggestionTurn;
  /**
   * While the answer streams: a tool ran since the last word, so the next
   * word starts a new piece of the text (`segmentJoin`).
   */
  segmentBreak?: boolean;
  /** While the answer streams: where a paragraph break was put between two pieces (`withoutJoins`). */
  joins?: number[];
}

/** Why a person is never charged on dForms (contract C5): staff, a plan Dapti does not bill, or the Dapta team. */
export type DaptiExempt = 'staff' | 'plan' | 'team';

/** The `usage` event of a dForms turn: free messages used today, or credits. */
export interface DaptiUsage {
  mode: 'free' | 'credits';
  freeUsed: number;
  freeLimit: number;
  balance: number | null;
  /**
   * Whether this person is ever charged on dForms. Absent when the payload
   * did not say, which reads as billed (`isBilled`), as before the key.
   */
  billed?: boolean;
  /** Why `billed` is false, when the payload names a known reason. Never set on a billed person. */
  exempt?: DaptiExempt;
}

/** Whether the person is charged on dForms: only an explicit `billed: false` says no. */
export function isBilled(usage: DaptiUsage): boolean {
  return usage.billed !== false;
}

export interface DaptiEventResult {
  message: DaptiChatMessage;
  /** The event closes the turn (Dapti will send nothing more that matters). */
  finished: boolean;
  conversationId?: string;
  usage?: DaptiUsage;
}

/**
 * The keys of a `final_response` the chat draws: the answer, its files (every
 * one in `research_docs`, the last one alone in the older
 * `research_doc_data`) and its saved reports. A check outside this repo
 * compares it with what Dapti sends, to flag a new key nobody draws.
 */
export const DAPTI_FINAL_RESPONSE_KEYS = Object.freeze(['content', 'research_docs', 'research_doc_data', 'artifact_data'] as const);

/** The prefix the engine gives every dForms tool (`dforms_create_form`). */
const DFORMS_TOOL_PREFIX = 'dforms_';

/** A tool's name as a person reads it: `dforms_create_form` is "create form". */
export function toolLabel(name: string, displayName?: string): string {
  if (displayName && displayName.trim()) return displayName.trim();
  const bare = name.startsWith(DFORMS_TOOL_PREFIX) ? name.slice(DFORMS_TOOL_PREFIX.length) : name;
  return bare.replace(/[_-]+/g, ' ').trim() || name;
}

/**
 * The chip of one tool call. A call is announced by `tool_pending` (Dapti is
 * still writing its input, and may repeat it), runs with `tool_started` and
 * ends with `tool_result` (or `tool_error`, should the engine ever send one):
 * every event of it lands on the one running chip of that tool, so the chip
 * shows early and is never doubled. A call with no closing event is closed
 * with its turn (`closeOpenTools`).
 */
function upsertTool(tools: DaptiTool[], event: DaptiStreamEvent, status: DaptiToolStatus, now: number): DaptiTool[] {
  const name = event.data?.tool ?? event.data?.tool_name;
  if (!name) return tools;
  const label = toolLabel(name, event.data?.display_name);
  const running = tools.findIndex((t) => t.name === name && t.status === 'running');
  if (running === -1) return [...tools, { name, label, status, startedAt: now }];
  return tools.map((t, i) => (i === running ? { ...t, label: event.data?.display_name ? label : t.label, status } : t));
}

/**
 * Close every chip still open when the turn closes, so none spins forever. A
 * call can stop short of `tool_result` or `tool_error`. When the engine
 * itself ended the turn (`final_response`, `done`, `error`, a limit) it
 * dropped the call: `failed`. When the chat stopped listening (Stop, a cut
 * stream) the call may still have run upstream: `unknown`, never `failed`,
 * so nobody retries a write that went through. Returns the same array when
 * nothing was open.
 */
export function closeOpenTools(tools: DaptiTool[], status: 'failed' | 'unknown' = 'failed'): DaptiTool[] {
  if (!tools.some((t) => t.status === 'running')) return tools;
  return tools.map((t) => (t.status === 'running' ? { ...t, status } : t));
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function record(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/**
 * The files of a `final_response` (`research_docs`, or the older single
 * `research_doc_data`), or of a stored document message. An item without its
 * file is dropped: there would be nothing to download.
 */
export function readDaptiDocuments(raw: unknown): DaptiDocument[] {
  const items = Array.isArray(raw) ? raw : record(raw) ? [raw] : [];
  const docs: DaptiDocument[] = [];
  for (const item of items) {
    const doc = record(item);
    const fileBase64 = typeof doc?.file_base64 === 'string' ? doc.file_base64 : '';
    if (!doc || !fileBase64) continue;
    const fileName = text(doc.file_name) || 'download';
    docs.push({
      fileName,
      fileBase64,
      kind: /\.csv$/i.test(fileName) ? 'csv' : 'file',
      title: text(doc.title),
      rowCount: num(doc.row_count),
      columnCount: num(doc.column_count),
    });
  }
  return docs;
}

/** The reports of a `final_response` (`artifact_data`) that Dapti saved, by title. */
export function readDaptiArtifacts(raw: unknown): DaptiArtifact[] {
  if (!Array.isArray(raw)) return [];
  const artifacts: DaptiArtifact[] = [];
  for (const item of raw) {
    const a = record(item);
    const id = text(a?.artifact_id);
    const title = text(a?.title);
    if (a?.status === 'created' && id && title) artifacts.push({ id, title });
  }
  return artifacts;
}

/** The `usage` payload, or null when it does not have the contract's shape. */
export function readUsage(event: DaptiStreamEvent): DaptiUsage | null {
  return usageFromJson(event);
}

/** A tool ran: the next word of the answer starts a new piece of it (only once there is text before). */
function withSegmentBreak(message: DaptiChatMessage): DaptiChatMessage {
  return message.text && !message.segmentBreak ? { ...message, segmentBreak: true } : message;
}

/**
 * Apply one stream event to the assistant message it belongs to. Unknown
 * types change nothing. `now` stamps the start of a new tool chip.
 */
export function applyDaptiEvent(message: DaptiChatMessage, event: DaptiStreamEvent, now: number = Date.now()): DaptiEventResult {
  const conversationId =
    typeof event.conversation_id === 'string' && event.conversation_id ? event.conversation_id : undefined;
  const base = { conversationId };
  switch (event.type) {
    case 'llm_token': {
      const token = event.data?.token ?? '';
      // The first word after a tool starts a new piece: a paragraph of its
      // own when it would touch the text before ("draft.I added").
      const join = message.segmentBreak && token ? segmentJoin(message.text, token) : '';
      const { segmentBreak: _break, ...rest } = message;
      const next: DaptiChatMessage = token ? rest : message;
      return {
        ...base,
        message: {
          ...next,
          text: message.text + join + token,
          ...(join ? { joins: [...(message.joins ?? []), message.text.length] } : {}),
        },
        finished: false,
      };
    }
    case 'tool_pending':
    case 'tool_started':
      return { ...base, message: { ...withSegmentBreak(message), tools: upsertTool(message.tools, event, 'running', now) }, finished: false };
    case 'tool_result':
      return {
        ...base,
        message: { ...withSegmentBreak(message), tools: upsertTool(message.tools, event, event.data?.success === false ? 'failed' : 'done', now) },
        finished: false,
      };
    case 'tool_error':
      return { ...base, message: { ...withSegmentBreak(message), tools: upsertTool(message.tools, event, 'failed', now) }, finished: false };
    case 'final_response': {
      const { segmentBreak: _b, joins, ...settled } = message;
      const streamed = message.text;
      // The final text is the streamed one without its breaks (upstream glues
      // the pieces): keep the streamed one, so the answer does not change as
      // it ends. Any other text is drawn as sent (`separateGlued` at render).
      const sent = typeof event.content === 'string' && event.content ? event.content : null;
      const content = sent === null || sent === withoutJoins(streamed, joins) ? streamed : sent;
      const docs = Array.isArray(event.research_docs) && event.research_docs.length ? event.research_docs : event.research_doc_data;
      const documents = readDaptiDocuments(docs);
      const artifacts = readDaptiArtifacts(event.artifact_data);
      return {
        ...base,
        message: {
          ...settled,
          text: content,
          status: 'done',
          tools: closeOpenTools(message.tools),
          ...(documents.length ? { documents } : {}),
          ...(artifacts.length ? { artifacts } : {}),
        },
        finished: true,
      };
    }
    case 'error':
      // Dapti cannot run in this workspace at all (the route answers these
      // before the stream; this keeps any that reach the chat honest): say
      // so, never "a problem with this answer, try again".
      if (isNotInWorkspaceEvent(event)) {
        return {
          ...base,
          message: { ...message, status: 'unavailable', unavailableReason: 'workspace', tools: closeOpenTools(message.tools) },
          finished: true,
        };
      }
      return { ...base, message: { ...message, status: 'error', tools: closeOpenTools(message.tools) }, finished: true };
    case 'credits_optin_required':
      return { ...base, message: { ...message, status: 'limit', tools: closeOpenTools(message.tools) }, finished: true };
    case 'credits_exhausted':
      return {
        ...base,
        message: { ...message, status: 'limit', limitReason: 'credits', tools: closeOpenTools(message.tools) },
        finished: true,
      };
    case 'done': {
      const tools = closeOpenTools(message.tools);
      const settled = tools === message.tools ? message : { ...message, tools };
      return {
        ...base,
        message: settled.status === 'streaming' ? { ...settled, status: 'done' } : settled,
        finished: true,
      };
    }
    case 'usage': {
      const usage = readUsage(event);
      return { ...base, message, finished: false, ...(usage ? { usage } : {}) };
    }
    default:
      return { ...base, message, finished: false };
  }
}

const BLANK: DaptiChatMessage = { id: '', role: 'assistant', text: '', tools: [], status: 'streaming' };

/** What an event says about the turn itself, whatever message it lands on. */
export function daptiEventMeta(event: DaptiStreamEvent): Omit<DaptiEventResult, 'message'> {
  const r = applyDaptiEvent(BLANK, event);
  return {
    finished: r.finished,
    ...(r.conversationId ? { conversationId: r.conversationId } : {}),
    ...(r.usage ? { usage: r.usage } : {}),
  };
}

/**
 * Close a turn whose stream ended (or that the person stopped): one that never
 * finished was cut off. Its open tool chips close with it as `unknown`: the
 * engine never said how they ended.
 */
export function settleMessage(message: DaptiChatMessage, finished: boolean): DaptiChatMessage {
  if (message.status !== 'streaming') return message;
  return { ...message, status: finished ? 'done' : 'interrupted', tools: closeOpenTools(message.tools, 'unknown') };
}

/**
 * The person's answer to a block in an assistant message: the text of the user
 * message right after it, or null while it is still the last word. A block
 * that has an answer is drawn as answered and can no longer be clicked.
 */
export function answerAfter(messages: DaptiChatMessage[], index: number): string | null {
  const next = messages[index + 1];
  return next?.role === 'user' ? next.text : null;
}

/** A phone number as the phone card sends it: the dial code and the digits. */
const SENT_PHONE = /^\+\d{6,18}$/;
/** A phone number as a person types it. */
const TYPED_PHONE = /^\+?[\d\s().-]{6,24}$/;

/**
 * Which block of an assistant message the person's next message answers, as
 * an index into its blocks (in order), or null for none. Only that block is
 * drawn as answered: the others of the message never borrow the reply (a
 * phone card never shows "Confirmo: ..." from the confirm card beside it).
 *
 * A block's own button wins: an option label of a select or a template pick,
 * the number a phone card sends, the message the upgrade card's Lite button
 * sends (`liteMessages`: its default words). The protocol words of a confirm
 * card answer only that card, which keeps its own state. Anything else was
 * typed: a number goes to the last phone card, anything else (or a number
 * with no phone card) to the last block that takes a typed answer, a select
 * or a template pick. The upgrade card is answered only by its own button.
 */
export function answeredBlock(blocks: readonly DaptiBlock[], reply: string | null, liteMessages: readonly string[]): number | null {
  if (reply === null) return null;
  const v = reply.trim();
  const confirms = blocks.filter((b) => b.type === 'dcb-confirm');
  if (confirms.length && confirmAnswer(v, true, confirms.some((b) => confirmNoKind(b) === 'discard'))) return null;
  const own = (b: DaptiBlock): boolean => {
    switch (b.type) {
      case 'dcb-select':
        // A card that takes several: its confirm button sends their labels joined.
        return b.options.some((o) => o.label === v) || (b.multiple === true && multiSelectLabels(b.options, v) !== null);
      case 'dcb-template-select':
        return b.options.some((o) => o.label === v);
      case 'dcb-phone-input':
        return SENT_PHONE.test(v);
      case 'dcb-upgrade':
        return v === b.continueMessage.trim() || liteMessages.some((msg) => msg.trim() === v);
      default:
        return false;
    }
  };
  const typedPhone = (b: DaptiBlock): boolean => b.type === 'dcb-phone-input' && TYPED_PHONE.test(v);
  const typed = (b: DaptiBlock): boolean => b.type === 'dcb-select' || b.type === 'dcb-template-select';
  for (const test of [own, typedPhone, typed]) {
    for (let i = blocks.length - 1; i >= 0; i--) if (test(blocks[i]!)) return i;
  }
  return null;
}

/**
 * What the buttons of a `dcb-confirm` send. Dapti's skills key on these exact
 * words in every language (they are part of its block protocol, not copy), so
 * they are never translated on the wire. `Cancelo` is the Cancel of a confirm
 * card, sent only by dForms; `Quiero editar` stays for a card that asks for an
 * edit option, and is what Cancel sent before `Cancelo` existed. The person
 * never reads them as sent: the bubble says what the click did, in the card's
 * language (`daptiConfirmReplies`).
 *
 * The discard button of a publish card (`Descartar cambios`) sends its own
 * words instead (`DISCARD_MESSAGES`, issue #261): a bare `Cancelo` there read
 * to some models as "do nothing", so the draft stayed. Stored conversations
 * still hold `Cancelo` after a publish card, which still answers it.
 */
export const CONFIRM_PREFIX = 'Confirmo: ';
export const CANCEL_MESSAGE = 'Cancelo';
export const EDIT_MESSAGE = 'Quiero editar';

/**
 * What the discard button of a publish card sends, in the card's language: an
 * order no model reads as "cancel". Protocol words too: the dforms-support
 * skill reads exactly these, right after the publish card, as that button.
 */
export const DISCARD_MESSAGES: Readonly<Record<'es' | 'en', string>> = {
  es: 'Descarta los cambios del borrador',
  en: 'Discard the draft changes',
};

/** What a card's discard button sends for a card in `locale`. */
export function discardMessageFor(locale: 'es' | 'en'): string {
  return DISCARD_MESSAGES[locale];
}

function isDiscardMessage(text: string): boolean {
  return text === DISCARD_MESSAGES.es || text === DISCARD_MESSAGES.en;
}

/**
 * Where a confirm card stands. `confirmed` and `cancelled`: the person
 * answered it with one of its buttons (or typed the same protocol words).
 * `open`: no answer yet, and it can still run. `stale`: no answer, and it can
 * no longer run: a newer card replaced it, or a later turn already ran a
 * dForms change. After a yes, the turn that answers it decides what the card
 * says: `running` while it works (no reply yet, streaming, or being checked
 * after a lost connection), `confirmed` once it finished or its change ran,
 * `uncertain` when it stopped while its change may have run (a write the
 * chat lost track of), `failed` when it stopped and ran no change. A "no" on
 * a publish card is not a plain cancel: `discarded` when its other button
 * (`Descartar cambios` / `Discard changes`) answered and the turn after it ran
 * `dforms_discard_draft`; `failed` when the discard ran and failed; `answered`
 * when that turn finished without running it (the model read the click another way):
 * the card claims nothing and Dapti's answer says what happened; `kept` when
 * it left a form never published as a draft (`Dejar en borrador` / `Keep as
 * draft`).
 */
export type DaptiConfirmState =
  | 'open'
  | 'confirmed'
  | 'cancelled'
  | 'discarded'
  | 'answered'
  | 'kept'
  | 'stale'
  | 'running'
  | 'uncertain'
  | 'failed';

/** What the second button of a confirm card does, read from its label: cancel, discard the draft, or keep it a draft. */
export type DaptiConfirmNo = 'cancel' | 'discard' | 'keep';

// Anchored: "No descartar" or "Don't discard" is not a discard.
const DISCARD_LABEL = /^(descartar|descarta|discard)\b/i;
const KEEP_DRAFT_LABEL = /^(dejar en borrador|dejarlo en borrador|keep as (a )?draft|keep (it )?as (a )?draft|keep draft)\b/i;

/** What a confirm card's Cancel does, from the label Dapti gave it. */
export function confirmNoKind(block: DaptiBlock): DaptiConfirmNo {
  if (block.type !== 'dcb-confirm') return 'cancel';
  const label = block.cancel.trim();
  if (DISCARD_LABEL.test(label)) return 'discard';
  if (KEEP_DRAFT_LABEL.test(label)) return 'keep';
  return 'cancel';
}

/** The turn ran `dforms_discard_draft`, and it worked. */
function discardedIn(reply: DaptiChatMessage | undefined): boolean {
  return !!reply && reply.role === 'assistant' && reply.tools.some((tool) => tool.status === 'done' && bareDformsTool(tool.name) === 'discard_draft');
}

/** The turn ran `dforms_discard_draft` and it failed. */
function discardFailedIn(reply: DaptiChatMessage | undefined): boolean {
  return !!reply && reply.role === 'assistant' && reply.tools.some((tool) => tool.status === 'failed' && bareDformsTool(tool.name) === 'discard_draft');
}

/**
 * What a card says after its "no". Cancel and Keep as draft run nothing, so
 * they are settled at the click. Discard runs `dforms_discard_draft`: like a
 * yes, the turn that answers it decides (`running`, `uncertain`, `failed`),
 * and only one that ran the discard says the changes were discarded. A turn
 * that ended without it (issue #261: the model kept the draft) is `answered`:
 * the card promises nothing it did not see.
 */
function afterNo(kind: DaptiConfirmNo, reply: DaptiChatMessage | undefined): DaptiConfirmState {
  if (kind === 'cancel') return 'cancelled';
  if (kind === 'keep') return 'kept';
  const state = afterYes(reply);
  if (state !== 'confirmed') return state;
  if (discardedIn(reply)) return 'discarded';
  // The discard ran and failed: say so, as a failed yes does.
  return discardFailedIn(reply) ? 'failed' : 'answered';
}

/**
 * A person's message that is the click of a confirm card, as the bubble says
 * it: `confirm` with the label after `Confirmo: `, or the card's "no"
 * (`cancel`, `discard`, `keep`). `card` is the index of the assistant message
 * the card is in, and `block` the card itself, so the bubble can speak the
 * card's language.
 */
export interface DaptiConfirmReply {
  kind: 'confirm' | DaptiConfirmNo;
  label: string;
  card: number;
  block: DaptiBlock;
}

/** How a turn ends when it did not finish what it was asked: a confirmed card is not "done" after one. */
const UNFINISHED: ReadonlySet<DaptiMessageStatus> = new Set([
  'error',
  'interrupted',
  'unavailable',
  'lost',
  'limit',
  'workspace_changed',
  'too_long',
]);

/**
 * What a person's message says to a confirm card, or null when it says
 * nothing to it. The legacy `Quiero editar` counts only right after the card,
 * where the old Cancel put it. The discard words answer only a card whose
 * "no" discards (`discards`); after any other card they are a typed message.
 */
function confirmAnswer(text: string, first: boolean, discards: boolean): 'confirmed' | 'cancelled' | null {
  const v = text.trim();
  if (v.startsWith(CONFIRM_PREFIX.trim())) return 'confirmed';
  if (v === CANCEL_MESSAGE) return 'cancelled';
  if (discards && isDiscardMessage(v)) return 'cancelled';
  if (first && v === EDIT_MESSAGE) return 'cancelled';
  return null;
}

/** A turn ran a dForms change, or may have (the chat stopped listening while it ran). */
function ranWrite(message: DaptiChatMessage): boolean {
  return message.tools.some((tool) => (tool.status === 'done' || tool.status === 'unknown') && isDformsWriteTool(tool.name));
}

/** A reply still working: nothing is known about the change yet. */
const WORKING: ReadonlySet<DaptiMessageStatus> = new Set(['streaming', 'recovering', 'still_working']);

/** What a confirmed card says, from the turn that answered its yes. */
function afterYes(reply: DaptiChatMessage | undefined): DaptiConfirmState {
  if (!reply || (reply.role === 'assistant' && WORKING.has(reply.status))) return 'running';
  // The person spoke again with no reply in between (a stored conversation
  // keeps a question whose turn never ended): nobody knows what ran.
  if (reply.role !== 'assistant') return 'uncertain';
  if (!UNFINISHED.has(reply.status)) return 'confirmed';
  const writes = reply.tools.filter((tool) => isDformsWriteTool(tool.name));
  // It stopped while a change may have run: say so, never "not finished" nor
  // "done" (a retry could run it twice). It stopped after every change ran: done.
  if (writes.some((tool) => tool.status === 'unknown' || tool.status === 'running')) return 'uncertain';
  if (writes.some((tool) => tool.status === 'done')) return 'confirmed';
  return 'failed';
}

/** Every confirm card of a conversation and the person's message that answered it, if one did. */
function confirmAnswers(messages: DaptiChatMessage[]) {
  const cards: { message: number; card: number; block: DaptiBlock }[] = [];
  const counts = messages.map((msg, i) => {
    if (msg.role !== 'assistant') return 0;
    let count = 0;
    for (const seg of splitDaptiSegments(msg.text)) {
      if (seg.kind === 'block' && seg.block.type === 'dcb-confirm') cards.push({ message: i, card: count++, block: seg.block });
    }
    return count;
  });
  const answers = cards.map(({ message, block }, k) => {
    const discards = confirmNoKind(block) === 'discard';
    const next = cards[k + 1];
    const end = next ? next.message : messages.length;
    let first = true;
    let wrote = false;
    for (let j = message + 1; j < end; j++) {
      const msg = messages[j]!;
      if (msg.role === 'user') {
        const answer = confirmAnswer(msg.text, first, discards);
        first = false;
        if (answer) return { answer, at: j, wrote, last: !next };
      } else if (ranWrite(msg)) {
        wrote = true;
      }
    }
    return { answer: null, at: -1, wrote, last: !next };
  });
  return { cards, counts, answers };
}

/**
 * The state of every confirm card in a conversation, one array per message
 * (in the order its cards appear; empty for a message without any). Typing
 * something else never answers a card: its answer is the first protocol
 * message after it and before the next card. Only the newest card can stay
 * open, and only while no later turn changed anything. A card still
 * streaming in has no state yet. Works the same on a live chat and on a
 * resumed one.
 */
export function daptiConfirmStates(messages: DaptiChatMessage[]): DaptiConfirmState[][] {
  const { cards, counts, answers } = confirmAnswers(messages);
  const states: DaptiConfirmState[][] = counts.map((count) => new Array<DaptiConfirmState>(count).fill('stale'));
  cards.forEach(({ message, card, block }, k) => {
    const { answer, at, wrote, last } = answers[k]!;
    states[message]![card] =
      answer === 'confirmed'
        ? afterYes(messages[at + 1])
        : answer === 'cancelled'
          ? afterNo(confirmNoKind(block), messages[at + 1])
          : last && !wrote
            ? 'open'
            : 'stale';
  });
  return states;
}

/**
 * Which button answered each confirm card, in the shape of
 * `daptiConfirmStates` (null: none yet), so a card still working on a
 * discard names its Discard button, not its Publish one.
 */
export function daptiConfirmChoices(messages: DaptiChatMessage[]): (DaptiConfirmReply['kind'] | null)[][] {
  const { cards, counts, answers } = confirmAnswers(messages);
  const choices: (DaptiConfirmReply['kind'] | null)[][] = counts.map((count) => new Array(count).fill(null));
  cards.forEach(({ message, card, block }, k) => {
    const { answer } = answers[k]!;
    if (answer) choices[message]![card] = answer === 'confirmed' ? 'confirm' : confirmNoKind(block);
  });
  return choices;
}

/**
 * The person's messages that are clicks of a confirm card, one entry per
 * message (null for every other message): what the bubble says in place of
 * the protocol words. Works the same on a stored conversation, whose
 * messages hold the words as they were sent.
 */
export function daptiConfirmReplies(messages: DaptiChatMessage[]): (DaptiConfirmReply | null)[] {
  const { cards, answers } = confirmAnswers(messages);
  const replies: (DaptiConfirmReply | null)[] = messages.map(() => null);
  cards.forEach(({ message, block }, k) => {
    const { answer, at } = answers[k]!;
    if (!answer) return;
    const text = messages[at]!.text.trim();
    replies[at] =
      answer === 'confirmed'
        ? { kind: 'confirm', label: text.slice(CONFIRM_PREFIX.trim().length).trim(), card: message, block }
        : { kind: confirmNoKind(block), label: '', card: message, block };
  });
  return replies;
}
