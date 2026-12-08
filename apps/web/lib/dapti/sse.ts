/**
 * One event of Dapti's chat stream, as the backend writes it. Every field but
 * `type` is optional: the stream carries several shapes (tokens, tool calls,
 * the final answer, usage), and a type this app does not know is kept and
 * ignored by the reducer rather than breaking the parse.
 */
export interface DaptiStreamEvent {
  type: string;
  conversation_id?: string | null;
  content?: string;
  message?: string;
  data?: {
    token?: string;
    tool?: string;
    tool_name?: string;
    display_name?: string;
    success?: boolean;
    message?: string;
    /** `tool_pending` says `pending`, `tool_started` says `running`. */
    status?: string;
    /** Why a `tool_error` or a failed `tool_result` failed, already worded for a person. */
    error?: string;
  };
  /** `final_response`: every file the turn made (read by `readDaptiDocuments`). */
  research_docs?: unknown;
  /** `final_response`: the last file alone, for older clients. */
  research_doc_data?: unknown;
  /** `final_response`: the reports the turn saved (read by `readDaptiArtifacts`). */
  artifact_data?: unknown;
  [key: string]: unknown;
}

/**
 * Split buffered SSE text into complete events. Returns the events and the
 * trailing partial frame, which the caller prepends to the next chunk.
 *
 * The type is the payload's own `type` when it has one, else the `event:`
 * line (`usage` and `credits_optin_required` carry only the line). Frames
 * without data, comments, pings and anything that is not a JSON object are
 * skipped: keep-alives are expected and must never end a turn.
 */
export function parseSseChunk(buffer: string): { events: DaptiStreamEvent[]; rest: string } {
  const frames = buffer.replace(/\r\n?/g, '\n').split('\n\n');
  const rest = frames.pop() ?? '';
  const events: DaptiStreamEvent[] = [];

  for (const frame of frames) {
    let eventName: string | undefined;
    const dataLines: string[] = [];
    for (const line of frame.split('\n')) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
    }
    if (!dataLines.length) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(dataLines.join('\n'));
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
    const record = parsed as Record<string, unknown>;
    const type = typeof record.type === 'string' && record.type ? record.type : eventName;
    if (type) events.push({ ...record, type } as DaptiStreamEvent);
  }

  return { events, rest };
}

/** Read a streamed SSE body to the end, one parsed event at a time. */
export async function* readSseStream(body: ReadableStream<Uint8Array>): AsyncGenerator<DaptiStreamEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const { events, rest } = parseSseChunk(buffer + decoder.decode(value, { stream: true }));
      buffer = rest;
      yield* events;
    }
    yield* parseSseChunk(buffer + decoder.decode() + '\n\n').events;
  } finally {
    reader.releaseLock();
  }
}
