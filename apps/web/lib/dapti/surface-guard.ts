import { parseSseChunk, type DaptiStreamEvent } from './sse';

/**
 * The first data event of every dForms turn (contract C5). Dapti sends `usage`
 * before any token when the turn runs, and a gate event (or `error`) when it
 * does not. Anything else first means Dapti did not take the turn as a dForms
 * turn (a wrong or missing surface key), so it would run as a normal billed
 * Dapti turn with no counter: the chat must not show it.
 */
export const DFORMS_FIRST_EVENTS: ReadonlySet<string> = new Set(['usage', 'credits_optin_required', 'credits_exhausted', 'error']);

/**
 * The event this route adds when Dapti's stream fails after the turn started
 * (its connection to this server reset): the stream ends cleanly with it, so
 * the browser reads "Dapti's side ended the turn" instead of a network error
 * of its own. It carries nothing else.
 */
export const DFORMS_TURN_CUT = 'dforms_turn_cut';

/** What is sent for it. The blank line first ends any half frame already passed through. */
const TURN_CUT_FRAME = new TextEncoder().encode(`\n\ndata: {"type":"${DFORMS_TURN_CUT}"}\n\n`);

/** How much of the stream may arrive before its first data event (comments and pings only). */
const MAX_PREFIX_BYTES = 64 * 1024;

/**
 * Read Dapti's stream up to its first data event. When that event is one a
 * dForms turn starts with, answer a stream with every byte, the ones already
 * read included, in order. Otherwise (another event, no event at all, a read
 * that fails, too much before the first event) cancel the upstream body and
 * answer null. A read that fails after that ends the stream with
 * `DFORMS_TURN_CUT` instead of an error. The first event comes back beside
 * the stream, so the route can answer a turn that never ran (an `error`) in
 * its own words.
 */
export async function guardDformsTurn(
  body: ReadableStream<Uint8Array>,
): Promise<{ stream: ReadableStream<Uint8Array>; first: DaptiStreamEvent } | null> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const held: Uint8Array[] = [];
  let size = 0;
  let text = '';
  let first: DaptiStreamEvent | undefined;

  const refuse = async () => {
    await reader.cancel().catch(() => undefined);
    return null;
  };

  try {
    while (first === undefined) {
      const { done, value } = await reader.read();
      if (done) {
        first = parseSseChunk(`${text}${decoder.decode()}\n\n`).events[0];
        if (first === undefined) return refuse();
        break;
      }
      held.push(value);
      size += value.byteLength;
      text += decoder.decode(value, { stream: true });
      first = parseSseChunk(text).events[0];
      if (first === undefined && size > MAX_PREFIX_BYTES) return refuse();
    }
  } catch {
    return refuse();
  }

  if (!DFORMS_FIRST_EVENTS.has(first.type)) return refuse();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of held) controller.enqueue(chunk);
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch {
        controller.enqueue(TURN_CUT_FRAME);
        controller.close();
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
  return { stream, first };
}
