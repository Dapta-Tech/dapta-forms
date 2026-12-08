import { describe, expect, it } from 'vitest';
import { CREDITS_EXHAUSTED_PAYWALL, CREDITS_OPTIN, createFormTurn, gatedTurn, sseText, USAGE_FREE } from './fixtures';
import { parseSseChunk } from './sse';
import { DFORMS_TURN_CUT, guardDformsTurn } from './surface-guard';

const encoder = new TextEncoder();

/** A body that hands out `chunks` one read at a time and records whether it was cancelled. */
function body(chunks: string[]) {
  const state = { cancelled: false };
  let i = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < chunks.length) controller.enqueue(encoder.encode(chunks[i++]!));
      else controller.close();
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { stream, state };
}

async function readAll(stream: ReadableStream<Uint8Array>): Promise<string> {
  return new Response(stream).text();
}

describe('guardDformsTurn', () => {
  it('passes a turn that starts with usage through, byte for byte', async () => {
    const text = sseText(createFormTurn());
    const { stream, state } = body([text.slice(0, 7), text.slice(7, 60), text.slice(60)]);
    const guarded = await guardDformsTurn(stream);
    expect(guarded).not.toBeNull();
    expect(await readAll(guarded!.stream)).toBe(text);
    expect(guarded!.first.type).toBe('usage');
    expect(state.cancelled).toBe(false);
  });

  it('passes keep-alives before the first event', async () => {
    const text = `: keep-alive\n\n${sseText([USAGE_FREE, { data: { type: 'done' } }])}`;
    const guarded = await guardDformsTurn(body([text]).stream);
    expect(await readAll(guarded!.stream)).toBe(text);
  });

  it.each([
    ['credits_optin_required', gatedTurn(CREDITS_OPTIN)],
    ['credits_exhausted', gatedTurn(CREDITS_EXHAUSTED_PAYWALL)],
    ['error', [{ data: { type: 'error', message: 'boom' } }, { data: { type: 'done' } }]],
  ])('passes a turn that starts with %s', async (_name, frames) => {
    const text = sseText(frames);
    const guarded = await guardDformsTurn(body([text]).stream);
    expect(await readAll(guarded!.stream)).toBe(text);
  });

  it('hands back the first event with its payload, for the route to read', async () => {
    const text = 'event: error\ndata: {"error": "workspace_not_found"}\n\n';
    const guarded = await guardDformsTurn(body([text]).stream);
    expect(guarded!.first).toEqual({ type: 'error', error: 'workspace_not_found' });
  });

  it('refuses and cancels a turn that starts with anything else', async () => {
    const { stream, state } = body([sseText([{ data: { type: 'llm_token', data: { token: 'Hola' } } }]), 'data: {"type":"done"}\n\n']);
    expect(await guardDformsTurn(stream)).toBeNull();
    expect(state.cancelled).toBe(true);
  });

  it('refuses a turn whose usage comes after another event', async () => {
    const text = sseText([{ data: { type: 'tool_started', data: { tool: 'x' } } }, USAGE_FREE]);
    expect(await guardDformsTurn(body([text]).stream)).toBeNull();
  });

  it('refuses a stream that ends with no event', async () => {
    expect(await guardDformsTurn(body([': keep-alive\n\n']).stream)).toBeNull();
    expect(await guardDformsTurn(body([]).stream)).toBeNull();
  });

  it('refuses a stream that sends too much before its first event', async () => {
    const { stream, state } = body(Array.from({ length: 80 }, () => `: ${'x'.repeat(1024)}\n\n`));
    expect(await guardDformsTurn(stream)).toBeNull();
    expect(state.cancelled).toBe(true);
  });

  it('refuses a stream that fails before its first event', async () => {
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error('reset'));
      },
    });
    expect(await guardDformsTurn(stream)).toBeNull();
  });

  it('ends a turn whose upstream read fails after the first event with its own cut event, never a stream error', async () => {
    const text = sseText([USAGE_FREE, { data: { type: 'conversation_id', conversation_id: 'conv-1' } }]);
    let sent = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!sent) {
          sent = true;
          // Half a frame, then the upstream connection resets.
          controller.enqueue(encoder.encode(`${text}data: {"type":"llm_to`));
        } else controller.error(new Error('reset'));
      },
    });
    const guarded = await guardDformsTurn(stream);
    const out = await readAll(guarded!.stream);
    expect(out.startsWith(text)).toBe(true);
    const events = parseSseChunk(out).events.map((e) => e.type);
    expect(events).toEqual(['usage', 'conversation_id', DFORMS_TURN_CUT]);
  });
});
