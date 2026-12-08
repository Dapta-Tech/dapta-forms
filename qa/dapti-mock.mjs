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
 *                     runs with no `usage` first, as with a wrong surface key;
 *                     "csv": a CSV export, the file in the final answer;
 *                     "artifact": a report saved in Dapta (`artifact_data`);
 *                     "handoff": a `dcb-dapta-handoff` block; "toolerror": a
 *                     tool that fails mid turn (`tool_error`); "staff" and
 *                     "team": a person never billed, `billed: false` in usage;
 *                     "links": public form links of the app in a sentence, a
 *                     list, a table, alone on a line and in a confirm card;
 *                     `"origin"` names the app's origin, the links point there;
 *                     "slow": the usual answer, its tokens far apart, so a
 *                     turn is still streaming seconds after it starts)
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
// The web app's origin, for the public links of the "links" mode.
let origin = 'http://localhost:3410';

const FREE = 25;
function usageNow() {
  if (mode === 'staff') return { mode: 'free', free_used: 0, free_limit: FREE, balance: null, billed: false, exempt: 'staff' };
  if (mode === 'team') return { mode: 'credits', free_used: FREE, free_limit: FREE, balance: null, billed: false, exempt: 'team' };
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

// The frames of apps/web/lib/dapti/fixtures.ts (`csvExportTurn`, `artifactTurn`,
// `handoffTurn`, `failedToolTurn`), built the same way.
const CSV_ANSWER = 'Listo, aquí tienes las respuestas de **Leads Q1** en CSV.';
const CSV_DOCUMENT = {
  file_base64: 'bmFtZSxzY29yZQpBLDEwCkIsOAo=',
  file_name: 'leads-q1-responses.csv',
  query: 'Responses of Leads Q1',
  answer: '',
  source_count: 0,
  sources_preview: [],
  thinking_points: [],
  docx_file_base64: '',
  docx_file_name: '',
  document_id: 'doc-1',
  document_message_id: 'msg-doc-1',
  title: 'Responses of Leads Q1',
  row_count: 2,
  column_count: 2,
};
const ARTIFACT_DATA = [
  { artifact_ref: 'art-ref-1', status: 'created', artifact_id: 'art-1', lineage_id: 'lin-1', version: 1, title: 'Summary of Leads Q1' },
  { artifact_ref: 'art-ref-2', status: 'failed', reason: 'disabled' },
];
const HANDOFF = [
  'Eso lo hace Dapti en Dapta.',
  '',
  '```dcb-dapta-handoff',
  'title: Llamar a quienes respondan Leads Q1',
  'prompt: Crea un agente de voz que llame a quienes respondan el form Leads Q1',
  '```',
].join('\n');

/**
 * Public form links of the app wherever an answer can hold one: in a sentence,
 * in a list item, in a table, alone on a line, with a slug too long for a
 * phone, and in a confirm card.
 */
function linksAnswer(at) {
  const form = `${at}/ab12cd/f/qa-rr-s8-sim-evento`;
  const long = `${at}/ab12cd/f/registro-evento-anual-de-clientes-y-socios-estrategicos-latam-2026`;
  // Written as `[address](address)`: what a bare `https://` address becomes,
  // and the local app is served over http, which is never autolinked.
  const bare = (url) => `[${url}](${url})`;
  return [
    `The first form is QA-RR S8 Sim Evento, live at ${bare(form)}. Its current design is:`,
    '',
    `- Cover on, with your logo ([open it](${form}))`,
    `- The long one: ${bare(long)}`,
    '',
    '| Form | Link | Responses |',
    '| --- | --- | --- |',
    `| QA-RR S8 Sim Evento | ${bare(form)} | 12 |`,
    `| Registro anual | ${bare(long)} | 3 |`,
    '',
    bare(form),
    '',
    '```dcb-confirm',
    'title: Publish QA-RR S8 Sim Evento',
    'fields:',
    '  - label: Link',
    `    value: ${form}`,
    'confirm: Publish',
    'cancel: Cancel',
    '```',
  ].join('\n');
}

/** What each of these modes answers: its steps (`fail`: the tool errors), its text and the extra keys of its final answer. */
const TURNS = {
  csv: { steps: [{ tool: 'dforms_export_responses_csv' }, { tool: 'generate_csv' }], text: CSV_ANSWER, final: { research_docs: [CSV_DOCUMENT], research_doc_data: CSV_DOCUMENT } },
  artifact: { steps: [], text: 'Preparé un resumen de las respuestas.', final: { artifact_data: ARTIFACT_DATA } },
  handoff: { steps: [], text: HANDOFF, final: {} },
  toolerror: { steps: [{ tool: 'dforms_list_forms', fail: true }], text: 'No pude leer tus forms ahora.', final: {} },
};

/**
 * Turns that answer the click of a confirm card (issue #261): a card on the
 * first message, and on the protocol words (`Cancelo`, or the discard button's
 * `Descarta los cambios del borrador`) what Dapti answers to it. `publish-es-keep`
 * answers the discard as haiku did on dev: no tool, the draft stays.
 * `ghost` (issue #260) is a workspace Dapta does not know: one `error` event
 * with `workspace_not_found`, as Dapti's backend sends it.
 */
const DELETE_EN = [
  'This permanently deletes the form and its responses.',
  '',
  '```dcb-confirm',
  'title: Delete form',
  'description: "Delete \'QA-REL contacto\' for good. This cannot be undone."',
  'confirm: Delete form',
  'cancel: Cancel',
  'tone: danger',
  '```',
].join('\n');
const PUBLISH_ES = [
  'Guardé el cambio como borrador.',
  '',
  '```dcb-confirm',
  'title: Publicar QA-REL contacto',
  'description: "Descartar cambios borra el borrador; no se puede deshacer."',
  'confirm: Publicar',
  'cancel: Descartar cambios',
  '```',
].join('\n');
const CLICK_TURNS = {
  'delete-en': (q) => (q === 'Cancelo' ? { steps: [], text: 'OK, nothing was deleted.', final: {} } : { steps: [{ tool: 'dforms_list_forms' }], text: DELETE_EN, final: {} }),
  'publish-es': (q) =>
    q === 'Descarta los cambios del borrador'
      ? { steps: [{ tool: 'dforms_discard_draft' }], text: 'Listo, descarté el borrador. El form publicado no cambió.', final: {} }
      : { steps: [{ tool: 'dforms_update_form' }], text: PUBLISH_ES, final: {} },
  'publish-es-keep': (q) =>
    q === 'Descarta los cambios del borrador'
      ? { steps: [], text: 'Los cambios siguen en borrador y no se publicaron.', final: {} }
      : { steps: [{ tool: 'dforms_update_form' }], text: PUBLISH_ES, final: {} },
  // A Spanish question answered mostly with names: the steps follow the question.
  names: () => ({ steps: [{ tool: 'dforms_list_integrations' }], text: 'HubSpot, Salesforce, HighLevel, Calendly.', final: {} }),
};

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
    if (res.destroyed) return;
    res.write(frame({ type: 'llm_token', data: { token } }));
    await sleep(mode === 'slow' ? 250 : 15);
  }
  res.write(frame({ type: 'final_response', conversation_id: conversationId, content: text }));
  res.write(frame({ type: 'done' }));
  res.end();
}

/** A turn whose tools are announced early (`tool_pending`), as the backend does, then its answer. */
async function streamTurn(res, conversationId, turn) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
  res.write(frame(usageNow(), 'usage'));
  for (const step of turn.steps) {
    res.write(frame({ type: 'tool_pending', data: { tool: step.tool, tool_name: step.tool, status: 'pending' } }));
    await sleep(150);
    res.write(frame({ type: 'tool_started', conversation_id: conversationId, data: { tool: step.tool } }));
    await sleep(250);
    res.write(
      step.fail
        ? frame({ type: 'tool_error', data: { tool: step.tool, error: 'Dapti is not available right now.' } })
        : frame({ type: 'tool_result', data: { tool: step.tool, success: true } }),
    );
  }
  for (const token of turn.text.match(/[\s\S]{1,16}/g) ?? []) {
    res.write(frame({ type: 'llm_token', data: { token } }));
    await sleep(15);
  }
  res.write(frame({ type: 'final_response', conversation_id: conversationId, content: turn.text, ...turn.final }));
  res.write(frame({ type: 'done' }));
  res.end();
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  if (req.method === 'POST' && url.pathname === '/__mode') {
    const control = JSON.parse((await readBody(req)) || '{}');
    mode = control.mode ?? 'ok';
    usageDelayMs = Number(control.usageDelayMs) || 0;
    if (typeof control.origin === 'string') origin = control.origin;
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
    if (mode === 'ghost') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.end(frame({ error: 'workspace_not_found' }, 'error'));
      return;
    }
    if (CLICK_TURNS[mode]) await streamTurn(res, conversationId, CLICK_TURNS[mode](body?.question ?? ''));
    else if (mode === 'hologram') await stream(res, conversationId, HOLOGRAM, false);
    else if (mode === 'links') await streamTurn(res, conversationId, { steps: [], text: linksAnswer(origin), final: {} });
    else if (TURNS[mode]) await streamTurn(res, conversationId, TURNS[mode]);
    else await stream(res, conversationId, ANSWER, true);
    return;
  }
  res.writeHead(404).end();
}).listen(port, () => console.log(`dapti mock on :${port}`));
