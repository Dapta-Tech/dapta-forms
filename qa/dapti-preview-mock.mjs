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
 *   GET  /__requests       every request received (method, path, query, headers)
 *   POST /__reset          forget everything
 *
 * Usage: node qa/dapti-preview-mock.mjs [port]   (default 4498)
 */
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? process.env.DAPTI_PREVIEW_MOCK_PORT ?? 4498);
let turns = [];
let conversations = { list: [], detail: {} };
let requests = [];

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
  if (req.method === 'POST' && url.pathname === '/__reset') {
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
