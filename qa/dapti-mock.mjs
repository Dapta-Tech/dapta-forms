#!/usr/bin/env node
/**
 * A stand-in for Dapti's chat stream, for qa/e2e/v22-dapti-chat.spec.ts. It
 * answers `POST /dapti/workspaces/:ws/chat/stream` with recorded event shapes,
 * so the chat is tested end to end without any real service.
 *
 * It also stands in for the allowance routes of the contract (usage,
 * credits-consent, what-is-dapta), for qa/e2e/v24-dapti-usage.spec.ts.
 *
 * Test controls, on the same port:
 *   POST /__mode      {"mode": "ok" | "down" | "hologram" | "credits" | "optin" | "nocredits" | "paywall",
 *                      "usageDelayMs"?: number}
 *                     what the next turns answer ("optin": the free messages are
 *                     used up until credits-consent; "nocredits": used up, balance 0;
 *                     "paywall": credits on, billing down; "nousage": the turn
                     runs with no `usage` first, as with a wrong surface key)
 *   GET  /__requests  every stream request received (headers and body)
 *   GET  /__rest      every allowance request received (method, path, headers)
 *   POST /__reset     forget the requests and the allowance state, back to "ok"
 *
 * Usage: node qa/dapti-mock.mjs [port]   (default 4499)
 */
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? process.env.DAPTI_MOCK_PORT ?? 4499);
let mode = 'ok';
let requests = [];
let rest = [];
// The allowance of the day, as the backend would keep it.
let consented = false;
let bonusTaken = false;
// How long the usage read waits before it answers (a slow Dapti), in ms.
let usageDelayMs = 0;

const FREE = 25;
function usageNow() {
  if (mode === 'credits' || (mode === 'optin' && consented)) return { mode: 'credits', free_used: FREE, free_limit: FREE, balance: 6840 };
  if (mode === 'optin' && bonusTaken) return { mode: 'free', free_used: FREE + 1, free_limit: FREE + 2, balance: null };
  if (mode === 'optin' || mode === 'nocredits' || mode === 'paywall') return { mode: 'free', free_used: FREE, free_limit: FREE, balance: null };
  return { mode: 'free', free_used: 3, free_limit: FREE, balance: null };
}

/** The gate event a turn stops on in this mode, or null when the turn runs. */
function gateNow() {
  if (mode === 'optin' && !consented && !bonusTaken) return ['credits_optin_required', { free_limit: FREE, balance: 6840 }];
  if (mode === 'nocredits') return ['credits_optin_required', { free_limit: FREE, balance: 0 }];
  if (mode === 'paywall') return ['credits_exhausted', { stop_reason: 'paywall_unavailable' }];
  return null;
}

const ANSWER = [
  'Listo, creé el form **Leads Q1** como borrador.',
  '',
  '```dcb-card',
  'title: Leads Q1',
  'subtitle: Borrador',
  'description: 4 preguntas de contacto y presupuesto',
  'link: /admin/forms',
  'link_label: Ver mis forms',
  '```',
  '',
  '```dcb-select',
  'question: ¿Qué hacemos ahora?',
  'options:',
  '  - label: Publicarlo',
  '  - label: Agregar una pregunta',
  '```',
].join('\n');

const HOLOGRAM = 'Te muestro algo nuevo:\n\n```dcb-hologram\ntitle: Un bloque que dForms no conoce\nsize: big\n```';

const frame = (data, event) => `${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(data)}\n\n`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

async function stream(res, conversationId, text, withTool) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
  if (mode !== 'nousage') res.write(frame(usageNow(), 'usage'));
  if (withTool) {
    res.write(frame({ type: 'tool_started', conversation_id: conversationId, data: { tool: 'dforms_create_form' } }));
    await sleep(400);
    res.write(frame({ type: 'tool_result', data: { tool: 'dforms_create_form', success: true } }));
  }
  res.write(': keep-alive\n\n');
  res.write(frame({ type: 'brand_new_event_type', data: { ignored: true } }));
  for (const token of text.match(/[\s\S]{1,16}/g) ?? []) {
    res.write(frame({ type: 'llm_token', data: { token } }));
    await sleep(15);
  }
  res.write(frame({ type: 'final_response', conversation_id: conversationId, content: text }));
  res.write(frame({ type: 'done' }));
  res.end();
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  if (req.method === 'POST' && url.pathname === '/__mode') {
    const control = JSON.parse((await readBody(req)) || '{}');
    mode = control.mode ?? 'ok';
    usageDelayMs = Number(control.usageDelayMs) || 0;
    res.writeHead(204).end();
    return;
  }
  if (req.method === 'POST' && url.pathname === '/__reset') {
    mode = 'ok';
    requests = [];
    rest = [];
    consented = false;
    bonusTaken = false;
    usageDelayMs = 0;
    res.writeHead(204).end();
    return;
  }
  if (req.method === 'GET' && url.pathname === '/__requests') {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(requests));
    return;
  }
  if (req.method === 'GET' && url.pathname === '/__rest') {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(rest));
    return;
  }
  const allowance = /^\/dapti\/workspaces\/([^/]+)\/(usage|credits-consent|usage\/what-is-dapta)$/.exec(url.pathname);
  if (allowance) {
    rest.push({ method: req.method, path: `${url.pathname}${url.search}`, headers: req.headers });
    const [, , what] = allowance;
    if (req.method === 'GET' && what === 'usage') {
      if (usageDelayMs) await sleep(usageDelayMs);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(usageNow()));
    } else if (req.method === 'POST' && what === 'credits-consent') {
      consented = true;
      res.writeHead(204).end();
    } else if (req.method === 'POST' && what === 'usage/what-is-dapta') {
      const extra = bonusTaken ? 0 : 2;
      bonusTaken = true;
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ extra_turns: extra }));
    } else {
      res.writeHead(405).end();
    }
    return;
  }
  const m = /^\/dapti\/workspaces\/([^/]+)\/chat\/stream$/.exec(url.pathname);
  if (req.method === 'POST' && m) {
    const raw = await readBody(req);
    let body = null;
    try {
      body = JSON.parse(raw);
    } catch {
      /* recorded as null */
    }
    requests.push({ workspace: decodeURIComponent(m[1]), headers: req.headers, body });
    if (mode === 'down') {
      res.writeHead(503, { 'content-type': 'application/json' }).end(JSON.stringify({ detail: 'down' }));
      return;
    }
    const conversationId = body?.conversation_id ?? 'conv-e2e-1';
    const gate = gateNow();
    if (gate) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write(frame(gate[1], gate[0]));
      res.end(frame({ type: 'done' }));
      return;
    }
    if (mode === 'hologram') await stream(res, conversationId, HOLOGRAM, false);
    else await stream(res, conversationId, ANSWER, true);
    return;
  }
  res.writeHead(404).end();
}).listen(port, () => console.log(`dapti mock on :${port}`));
