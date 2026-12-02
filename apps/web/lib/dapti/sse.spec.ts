import { describe, expect, it } from 'vitest';
import { parseSseChunk, readSseStream } from './sse';
import { CREDITS_OPTIN, USAGE_FREE, createFormTurn, sseText } from './fixtures';

describe('parseSseChunk', () => {
  it('reads typed payloads and keeps the trailing partial frame', () => {
    const { events, rest } = parseSseChunk('data: {"type":"llm_token","data":{"token":"Ho"}}\n\ndata: {"type":"llm');
    expect(events).toEqual([{ type: 'llm_token', data: { token: 'Ho' } }]);
    expect(rest).toBe('data: {"type":"llm');
  });

  it('takes the type from the event line when the payload has none (usage, consent)', () => {
    const { events } = parseSseChunk(sseText([USAGE_FREE, CREDITS_OPTIN]));
    expect(events).toEqual([
      { type: 'usage', mode: 'free', free_used: 12, free_limit: 25, balance: null },
      { type: 'credits_optin_required', free_limit: 25, balance: 6840 },
    ]);
  });

  it('keeps unknown event types and skips pings, comments and non JSON', () => {
    const text = ': keep-alive\n\nevent: ping\ndata: ping\n\ndata: [1,2]\n\nevent: brand_new\ndata: {"x":1}\n\n';
    expect(parseSseChunk(text).events).toEqual([{ type: 'brand_new', x: 1 }]);
  });

  it('accepts CRLF line endings and multi-line data', () => {
    const text = 'event: usage\r\ndata: {"mode":"free",\r\ndata: "free_used":1,"free_limit":25,"balance":null}\r\n\r\n';
    expect(parseSseChunk(text).events).toEqual([{ type: 'usage', mode: 'free', free_used: 1, free_limit: 25, balance: null }]);
  });
});

describe('readSseStream', () => {
  it('reads a whole turn split at arbitrary byte boundaries', async () => {
    const bytes = new TextEncoder().encode(sseText(createFormTurn()));
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
        controller.close();
      },
    });
    const types: string[] = [];
    for await (const event of readSseStream(body)) types.push(event.type);
    expect(types[0]).toBe('usage');
    expect(types).toContain('some_future_event');
    expect(types.slice(-2)).toEqual(['final_response', 'done']);
  });
});
