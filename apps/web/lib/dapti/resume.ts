import {
  readDaptiArtifacts,
  readDaptiDocuments,
  toolLabel,
  type DaptiArtifact,
  type DaptiChatMessage,
  type DaptiDocument,
  type DaptiToolStatus,
} from './chat-state';
import { formIdsInText, previewChangeFor } from './preview-sync';
import { DFORMS_TOOL_PREFIX } from './write-tools';

/**
 * A resumed conversation: what the resume route (`GET
 * /api/dapti/conversations/{id}`) reads from Dapti's stored messages, and how
 * the chat turns it back into its own messages. Pure, so the server and the
 * browser share it and every stored shape is tested without either.
 *
 * Privacy: Dapti stores each answer with its trace (tool inputs, outputs,
 * costs, reasoning). Only tool names, their statuses and form ids leave the
 * route, plus the turn's files and the titles of its reports. Tool inputs and
 * outputs can carry respondent answers: they never reach the browser.
 */

/** One tool step of a stored answer, by its stream name (`dforms_create_form`). */
export interface DaptiStoredTool {
  name: string;
  status: DaptiToolStatus;
}

export interface DaptiStoredUserMessage {
  role: 'user';
  text: string;
  /** When Dapti stored it, in ms since the epoch; null when it sent no readable date. */
  createdAt: number | null;
}

export interface DaptiStoredAssistantMessage {
  role: 'assistant';
  text: string;
  createdAt: number | null;
  /** The dForms steps of the turn (and its CSV step), in the order they ran. */
  tools: DaptiStoredTool[];
  /**
   * The forms the turn showed in the live preview, oldest first, with the
   * ones a later turn deleted taken out. From the stored trace, as the live
   * preview reads the stream; from the builder links of the text when the
   * trace names none.
   */
  formIds: string[];
  /**
   * The turn wrote a folder or a link page and showed no form: the live
   * preview put the form aside (`elsewhere` in `preview-sync.ts`). Only
   * present when true.
   */
  previewAside?: true;
  /** The files of the turn (stored as separate document messages after it). */
  documents: DaptiDocument[];
  /** The reports the turn saved in Dapta, by title. */
  artifacts: DaptiArtifact[];
}

export type DaptiStoredMessage = DaptiStoredUserMessage | DaptiStoredAssistantMessage;

/** The resume route's answer. */
export interface DaptiResumedConversation {
  conversationId: string;
  messages: DaptiStoredMessage[];
}

/** A tool name the chat may show: the engine's are plain identifiers. */
const TOOL_NAME = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * The tools that are not dForms' but whose step the chat shows: the CSV a
 * dForms export becomes. Every other tool (skills, Dapta's own MCPs, the
 * engine's helpers) stays out of a dForms conversation, as it does live.
 */
const SHOWN_OTHER_TOOLS: ReadonlySet<string> = new Set(['generate_csv']);

function record(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function dateOf(m: Record<string, unknown>): number | null {
  const raw = typeof m.created_at === 'string' ? m.created_at : typeof m.timestamp === 'string' ? m.timestamp : null;
  const at = raw ? Date.parse(raw) : NaN;
  return Number.isFinite(at) ? at : null;
}

/**
 * The stream name of a stored tool call, or null when the chat does not show
 * it. The stored trace keeps the bare name plus `mcp_server = "dforms"`
 * (contract C6); the stream calls the same tool `dforms_<tool>`.
 */
function streamToolName(call: Record<string, unknown>): string | null {
  const tool = call.tool;
  if (typeof tool !== 'string' || !TOOL_NAME.test(tool)) return null;
  if (call.mcp_server === 'dforms') return `${DFORMS_TOOL_PREFIX}${tool}`;
  return SHOWN_OTHER_TOOLS.has(tool) ? tool : null;
}

/**
 * A stored status as a chip reads it. A stored trace belongs to a finished
 * turn: a call still pending or running there was dropped by the engine, as
 * the live chat closes it when the turn ends.
 */
function toolStatus(raw: unknown): DaptiToolStatus {
  const status = typeof raw === 'string' ? raw.toLowerCase() : '';
  if (status === 'completed' || status === 'success' || status === 'done') return 'done';
  if (status === 'error' || status === 'failed' || status === 'pending' || status === 'running') return 'failed';
  return 'unknown';
}

/**
 * Whether a stored output says its call failed, the reading Dapti's backend
 * gives the live stream's `success`: an MCP tool that fails still completes,
 * and says so in its result (`isError`, `error`, `success: false`, or a text
 * that starts with `Error:`). The output may be stored as a JSON string.
 */
function outputFailed(output: unknown): boolean {
  if (typeof output === 'string') {
    if (output.trimStart().startsWith('Error:')) return true;
    try {
      const parsed: unknown = JSON.parse(output);
      return typeof parsed === 'object' && parsed !== null && outputFailed(parsed);
    } catch {
      return false;
    }
  }
  const out = record(output);
  if (!out) return false;
  return Boolean(out.isError) || (out.error != null && out.error !== false && out.error !== '') || out.success === false;
}

interface ReadTurn {
  tools: DaptiStoredTool[];
  /** The forms the turn showed, in order; null when the message has no trace. */
  shown: string[] | null;
  deleted: string[];
  /** It wrote a folder or a link page and showed no form, nor refreshed one. */
  aside: boolean;
}

/** The steps of one stored answer and what they did to the preview. */
function readTrace(trace: unknown): ReadTurn {
  const calls = record(trace)?.tool_calls;
  if (!Array.isArray(calls)) return { tools: [], shown: null, deleted: [], aside: false };
  const tools: DaptiStoredTool[] = [];
  const shown: string[] = [];
  const deleted: string[] = [];
  let elsewhere = false;
  let refreshed = false;
  for (const raw of calls) {
    const call = record(raw);
    if (!call) continue;
    const name = streamToolName(call);
    if (!name) continue;
    const stored = toolStatus(call.status);
    const status = stored === 'done' && outputFailed(call.output) ? 'failed' : stored;
    tools.push({ name, status });
    // The same reading as the live preview, on the stored call as the stream
    // would have sent its result. The input and output stay on the server.
    // (`DaptiStreamEvent` does not type `input` and `output`; the preview reads them as unknown.)
    const data = { tool: name, success: status === 'done', input: call.input, output: call.output };
    const change = previewChangeFor({ type: 'tool_result', data });
    if (change?.kind === 'form') shown.push(change.formId);
    else if (change?.kind === 'deleted') deleted.push(change.formId);
    else if (change?.kind === 'elsewhere') elsewhere = true;
    else if (change?.kind === 'refresh') refreshed = true;
  }
  return { tools, shown, deleted, aside: elsewhere && !refreshed && !shown.length };
}

/**
 * The messages of a stored conversation as the resume route answers them: the
 * person's and Dapti's, in order. Document messages become file cards on the
 * answer before them, never text. An answer with no text is kept when it has
 * steps, files or reports to show.
 */
export function readConversationMessages(body: unknown): DaptiStoredMessage[] {
  const list = record(body)?.messages;
  if (!Array.isArray(list)) return [];
  const out: DaptiStoredMessage[] = [];
  const deleted = new Set<string>();
  for (const raw of list) {
    const m = record(raw);
    if (!m) continue;
    if (m.role === 'assistant' && m.content_type === 'document') {
      const documents = readDaptiDocuments(m.attachments);
      if (!documents.length) continue;
      const last = out[out.length - 1];
      if (last?.role === 'assistant') last.documents.push(...documents);
      else out.push({ role: 'assistant', text: '', createdAt: dateOf(m), tools: [], formIds: [], documents, artifacts: [] });
      continue;
    }
    const text = typeof m.content === 'string' ? m.content : '';
    if (m.role === 'user') {
      if (text.trim()) out.push({ role: 'user', text, createdAt: dateOf(m) });
      continue;
    }
    if (m.role !== 'assistant') continue;
    const turn = readTrace(m.trace);
    const artifacts = readDaptiArtifacts(record(m.metadata)?.artifact_data);
    if (!text.trim() && !turn.tools.length && !artifacts.length) continue;
    turn.deleted.forEach((id) => deleted.add(id));
    out.push({
      role: 'assistant',
      text,
      createdAt: dateOf(m),
      tools: turn.tools,
      formIds: turn.shown?.length ? turn.shown : formIdsInText(text),
      ...(turn.aside ? { previewAside: true as const } : {}),
      documents: [],
      artifacts,
    });
  }
  // A form deleted later in the conversation is not shown again on resume.
  if (deleted.size) {
    for (const msg of out) if (msg.role === 'assistant') msg.formIds = msg.formIds.filter((id) => !deleted.has(id));
  }
  return out;
}

/**
 * How long a stored question with no answer may still be a turn Dapti is
 * running: Dapti finishes a turn the browser left for up to 300 s, so a
 * question younger than this is waited for, not given up on.
 */
export const DAPTI_RECENT_QUESTION_MS = 5 * 60_000;

/**
 * The chat's own messages for a resumed conversation, every one finished.
 *
 * A conversation that ENDS on a question with no stored answer is a turn that
 * never ended upstream: Dapti saved the question and nothing else. It gets an
 * answer of its own, `lost` with `lostBy: 'history'`, so the conversation says
 * so (with "Check again" and "Ask again") instead of showing a question
 * nobody answered. One stored less than `DAPTI_RECENT_QUESTION_MS` before
 * `now` may still be running: its answer is `still_working` instead, and the
 * chat looks for the reply before it says there is none (`askedAt` carries
 * when it was stored). A question in the middle with no answer after it is
 * left as it is: a turn the person stopped, or one a limit screen refused,
 * may store only its question, and nothing can be done about it there.
 */
export function resumedChatMessages(messages: DaptiStoredMessage[], { now = Date.now() }: { now?: number } = {}): DaptiChatMessage[] {
  const out: DaptiChatMessage[] = [];
  messages.forEach((msg, i) => {
    const base: DaptiChatMessage = { id: `h${i}`, role: msg.role, text: msg.text, tools: [], status: 'done' };
    if (msg.role !== 'assistant') {
      out.push(base);
      if (i === messages.length - 1) {
        const askedAt = typeof msg.createdAt === 'number' && Number.isFinite(msg.createdAt) ? msg.createdAt : null;
        const recent = askedAt !== null && now - askedAt < DAPTI_RECENT_QUESTION_MS;
        out.push({
          id: `h${i}-unanswered`,
          role: 'assistant',
          text: '',
          tools: [],
          status: recent ? 'still_working' : 'lost',
          lostBy: 'history',
          ...(askedAt !== null ? { askedAt } : {}),
        });
      }
      return;
    }
    const tools = (msg.tools ?? []).map((t) => ({ name: t.name, label: toolLabel(t.name), status: t.status }));
    out.push({
      ...base,
      tools,
      ...(msg.documents?.length ? { documents: msg.documents } : {}),
      ...(msg.artifacts?.length ? { artifacts: msg.artifacts } : {}),
    });
  });
  return out;
}

/**
 * The forms a resumed conversation touched, each once, ordered by the last
 * answer that showed it: the last one is the one the preview opens on. An
 * answer without `formIds` falls back to the builder links of its text.
 */
export function resumedFormIds(messages: DaptiStoredMessage[]): string[] {
  const ids = messages.flatMap((msg) =>
    msg.role === 'assistant' ? (Array.isArray(msg.formIds) ? msg.formIds : formIdsInText(msg.text)) : [],
  );
  return ids.filter((id, i) => ids.lastIndexOf(id) === i);
}

/**
 * Whether a resumed conversation opens with its preview aside: the last
 * answer that moved the preview wrote a folder or a link page and showed no
 * form, as the live chat left it.
 */
export function resumedPreviewAside(messages: DaptiStoredMessage[]): boolean {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]!;
    if (msg.role !== 'assistant') continue;
    const ids = Array.isArray(msg.formIds) ? msg.formIds : formIdsInText(msg.text);
    if (ids.length) return false;
    if (msg.previewAside) return true;
  }
  return false;
}
