#!/usr/bin/env node
/**
 * A stand-in for Dapti for qa/e2e/v23-dapti-preview.spec.ts: the chat stream,
 * where each turn can end in a dForms write, and the conversation list and
 * detail, following the Dapti in dForms contract (C4, C7).
 *
 * Test controls, on the same port:
 *   POST /__turns          [{ "tool": "dforms_update_form", "input": {...}, "output": "...", "usage": {...}, "final": {...} }, ...]
 *                          the next turns, one per chat message (a turn with no tool only answers;
 *                          `usage` replaces the turn's counter event; `final` adds keys to the
 *                          final answer, e.g. `research_docs` or `artifact_data`)
 *   POST /__conversations  { "list": [...rows as Dapti sends them], "detail": { "<id>": [...messages] }, "detailDelayMs": 0 }
 *                          (`detailDelayMs` holds each conversation's detail that long, as a real Dapti may)
 *   POST /__onboarding     { "api": "http://localhost:4420", "headers": {...}, "faults": [...], "stageMs": 900 }
 *                          from here on the turns are answered as Dapti does in the scripted
 *                          onboarding (qa/dapti-onboarding-engine.mjs), the form really saved
 *                          through the API with those headers, and the conversations kept
 *   GET  /__requests       every request received (method, path, query, headers)
 *   POST /__reset          forget everything
 *
 * Usage: node qa/dapti-preview-mock.mjs [port]   (default 4498)
 */
import { createServer } from 'node:http';
import { onboardingEngine } from './dapti-onboarding-engine.mjs';

const port = Number(process.argv[2] ?? process.env.DAPTI_PREVIEW_MOCK_PORT ?? 4498);
let turns = [];
let conversations = { list: [], detail: {} };
let requests = [];
let engine = null;
/** The conversations with a turn running now. */
const running = new Set();
let started = 0;

const frame = (data, event) => `${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(data)}\n\n`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

async function stream(res, conversationId, turn) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
  // A turn may carry its own counter (`usage`), e.g. the credits mode.
  res.write(frame(turn?.usage ?? { mode: 'free', free_used: 1, free_limit: 25, balance: null }, 'usage'));
  if (turn?.tool) {
    res.write(frame({ type: 'tool_started', conversation_id: conversationId, data: { tool: turn.tool, input: turn.input } }));
    await sleep(150);
    res.write(
      frame({
        type: 'tool_result',
        conversation_id: conversationId,
        data: { tool: turn.tool, tool_name: turn.tool, display_name: turn.tool, success: true, status: 'completed', input: turn.input, output: turn.output },
      }),
    );
  }
  const text = turn?.answer ?? 'Listo.';
  for (const token of text.match(/[\s\S]{1,12}/g) ?? []) {
    res.write(frame({ type: 'llm_token', data: { token } }));
    await sleep(10);
  }
  res.write(frame({ type: 'final_response', conversation_id: conversationId, content: text, ...(turn?.final ?? {}) }));
  res.write(frame({ type: 'done' }));
  res.end();
}

/** One turn of the scripted onboarding, streamed as Dapti does and stored when it ends. */
async function onboardingTurn(res, conversationId, body) {
  const kept = (conversations.detail[conversationId] ??= []);
  // Listed from its first message on: the page only opens a conversation the history lists.
  let row = conversations.list.find((r) => r.conversation_id === conversationId);
  if (!row) conversations.list.unshift((row = { conversation_id: conversationId, title: body.question.slice(0, 60), agent_type: 'dapti', channel: 'dforms' }));
  kept.push({ id: `u${kept.length}`, role: 'user', content: body.question, created_at: new Date().toISOString() });
  Object.assign(row, { updated_at: new Date().toISOString(), message_count: kept.length });
  running.add(conversationId);
  const write = (chunk) => void (res.writableEnded || res.destroyed || res.write(chunk));
  let gated = false;
  let open = false;
  // The counter goes first; a gate takes its place.
  const start = () => {
    if (open) return;
    open = true;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    if (gated) return;
    write(frame({ mode: 'free', free_used: 1, free_limit: 25, balance: null }, 'usage'));
    write(frame({ type: 'conversation_id', conversation_id: conversationId }));
  };
  try {
    const stored = await engine({
      question: body.question,
      context: body.context_injection,
      emit: async (tool, input, output) => {
        start();
        write(frame({ type: 'tool_started', conversation_id: conversationId, data: { tool, input } }));
        write(frame({ type: 'tool_result', conversation_id: conversationId, data: { tool, tool_name: tool, display_name: tool, success: true, status: 'completed', input, output } }));
      },
      say: async (text) => {
        start();
        for (const token of text.match(/[\s\S]{1,12}/g) ?? []) {
          write(frame({ type: 'llm_token', data: { token } }));
          await sleep(10);
        }
        write(frame({ type: 'final_response', conversation_id: conversationId, content: text }));
        write(frame({ type: 'done' }));
      },
      cut: async () => {
        start();
        // What was written gets there first: destroying the socket at once would drop it.
        await sleep(300);
        res.destroy();
      },
      gate: () => {
        gated = true;
        start();
        write(frame({ free_limit: 25, balance: 0 }, 'credits_optin_required'));
        write(frame({ type: 'done' }));
        return null;
      },
    });
    if (stored?.text) {
      const tool_calls = stored.tools.map((t) => ({ mcp_server: 'dforms', tool: t.tool.replace('dforms_', ''), status: 'completed', input: t.input, output: t.output }));
      kept.push({ id: `a${kept.length}`, role: 'assistant', content: stored.text, created_at: new Date().toISOString(), trace: { tool_calls } });
    }
  } catch (e) {
    console.error('onboarding turn', e);
  }
  running.delete(conversationId);
  if (!res.writableEnded && !res.destroyed) res.end();
}

const json = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  if (req.method === 'POST' && url.pathname === '/__turns') {
    turns = JSON.parse((await readBody(req)) || '[]');
    res.writeHead(204).end();
    return;
  }
  if (req.method === 'POST' && url.pathname === '/__conversations') {
    conversations = JSON.parse((await readBody(req)) || '{}');
    res.writeHead(204).end();
    return;
  }
  if (req.method === 'POST' && url.pathname === '/__onboarding') {
    engine = onboardingEngine(JSON.parse(await readBody(req)));
    res.writeHead(204).end();
    return;
  }
  if (req.method === 'POST' && url.pathname === '/__reset') {
    engine = null;
    turns = [];
    conversations = { list: [], detail: {} };
    requests = [];
    res.writeHead(204).end();
    return;
  }
  if (req.method === 'GET' && url.pathname === '/__requests') {
    json(res, 200, requests);
    return;
  }

  requests.push({ method: req.method, path: url.pathname, query: url.search, headers: req.headers });

  const streamPath = /^\/dapti\/workspaces\/([^/]+)\/chat\/stream$/.exec(url.pathname);
  if (req.method === 'POST' && streamPath) {
    let body = null;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      /* null */
    }
    requests[requests.length - 1].body = body;
    if (engine && body) {
      // As Dapti: a person who leaves does not stop the turn.
      res.on('error', () => undefined);
      await onboardingTurn(res, body.conversation_id ?? `conv-onboarding-${(started += 1)}`, body);
      return;
    }
    await stream(res, body?.conversation_id ?? 'conv-preview-1', turns.shift());
    return;
  }
  const listPath = /^\/dapti\/workspaces\/([^/]+)\/conversations$/.exec(url.pathname);
  if (req.method === 'GET' && listPath) {
    const surface = url.searchParams.get('surface');
    if (surface && surface !== 'dforms') return json(res, 422, { detail: 'surface' });
    const rows = conversations.list.filter((row) => !surface || row.channel === surface);
    json(res, 200, { conversations: rows });
    return;
  }
  const statusPath = /^\/dapti\/workspaces\/([^/]+)\/conversations\/([^/]+)\/status$/.exec(url.pathname);
  if (req.method === 'GET' && statusPath) {
    json(res, 200, { streaming: running.has(decodeURIComponent(statusPath[2])) });
    return;
  }
  const onePath = /^\/dapti\/workspaces\/([^/]+)\/conversations\/([^/]+)$/.exec(url.pathname);
  if (req.method === 'GET' && onePath) {
    const id = decodeURIComponent(onePath[2]);
    const messages = conversations.detail[id];
    if (conversations.detailDelayMs) await sleep(conversations.detailDelayMs);
    if (!messages) return json(res, 404, { detail: 'Conversation not found' });
    json(res, 200, { id, created_at: '2026-12-01T14:50:00Z', updated_at: '2026-12-01T15:00:00Z', messages });
    return;
  }
  res.writeHead(404).end();
}).listen(port, () => console.log(`dapti preview mock on :${port}`));
