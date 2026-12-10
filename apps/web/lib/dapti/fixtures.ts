/**
 * Recorded shapes of Dapti's chat stream, for the unit tests and the e2e mock
 * (`qa/dapti-mock.mjs` builds the same frames). The `usage` and
 * `credits_optin_required` payloads are the ones of the Dapti-in-dForms
 * contract; the rest follow what Dapti's backend sends on every turn.
 */

export interface SseFrame {
  event?: string;
  data: unknown;
}

export function sseText(frames: SseFrame[]): string {
  return frames.map((f) => `${f.event ? `event: ${f.event}\n` : ''}data: ${JSON.stringify(f.data)}\n\n`).join('');
}

export const USAGE_FREE: SseFrame = {
  event: 'usage',
  data: { mode: 'free', free_used: 12, free_limit: 25, balance: null },
};

export const USAGE_CREDITS: SseFrame = {
  event: 'usage',
  data: { mode: 'credits', free_used: 25, free_limit: 25, balance: 6840 },
};

export const CREDITS_OPTIN: SseFrame = {
  event: 'credits_optin_required',
  data: { free_limit: 25, balance: 6840 },
};

export const CREDITS_OPTIN_NO_BALANCE: SseFrame = {
  event: 'credits_optin_required',
  data: { free_limit: 25, balance: 0 },
};

export const CREATE_FORM_ANSWER = [
  'Listo, creé el form **Leads Q1** como borrador.',
  '',
  '```dcb-card',
  'title: Leads Q1',
  'subtitle: Borrador',
  'description: 4 preguntas de contacto y presupuesto',
  'link: /admin/forms/frm_01example/edit',
  'link_label: Abrir en el builder',
  '```',
  '',
  '```dcb-select',
  'question: ¿Qué hacemos ahora?',
  'options:',
  '  - label: Publicarlo',
  '  - label: Agregar una pregunta',
  '```',
].join('\n');

/** A whole turn: usage first, a tool call, the answer in tokens, then the final answer. */
export function createFormTurn(conversationId = 'conv-1'): SseFrame[] {
  const tokens = CREATE_FORM_ANSWER.match(/[\s\S]{1,24}/g) ?? [];
  return [
    USAGE_FREE,
    { data: { type: 'tool_started', conversation_id: conversationId, data: { tool: 'dforms_create_form' } } },
    { data: { type: 'tool_result', data: { tool: 'dforms_create_form', success: true } } },
    ...tokens.map((token) => ({ data: { type: 'llm_token', data: { token } } })),
    { data: { type: 'some_future_event', data: { anything: true } } },
    { data: { type: 'final_response', conversation_id: conversationId, content: CREATE_FORM_ANSWER } },
    { data: { type: 'done' } },
  ];
}

/*
 * The allowance events of the contract, one per state the chat draws
 * (fixtures `sse-usage.json` and `sse-credits-optin.json`).
 */

/** Message 26 of 27: the "What is Dapta?" bonus raised the day's limit. */
export const USAGE_FREE_BONUS: SseFrame = {
  event: 'usage',
  data: { mode: 'free', free_used: 26, free_limit: 27, balance: null },
};

/** Used up and no credits left: "come back tomorrow". */
export const CREDITS_OPTIN_NO_CREDITS: SseFrame = CREDITS_OPTIN_NO_BALANCE;

/** Credits are on but billing did not answer: the turn runs nothing (`sse-credits-optin.json`). */
export const CREDITS_EXHAUSTED_PAYWALL: SseFrame = {
  event: 'credits_exhausted',
  data: { stop_reason: 'paywall_unavailable' },
};

/** A turn that did not run: the gate event, then `done`, with no `usage` before it. */
export function gatedTurn(gate: SseFrame): SseFrame[] {
  return [gate, { data: { type: 'done' } }];
}

/** A short turn that runs, with its `usage` first. */
export function shortTurn(usage: SseFrame, text = 'Listo.', conversationId = 'conv-1'): SseFrame[] {
  return [
    usage,
    { data: { type: 'llm_token', data: { token: text } } },
    { data: { type: 'final_response', conversation_id: conversationId, content: text } },
    { data: { type: 'done' } },
  ];
}

/*
 * The message model of the QA fixes: the `usage` payloads with `billed` and
 * `exempt` (contract C5, fixture `sse-usage.json`), the early and the failed
 * tool events (`tool_pending`, `tool_error`), the files and reports of a
 * `final_response` (`research_docs`, the older `research_doc_data`,
 * `artifact_data`) and the `dcb-dapta-handoff` block (contract C9).
 */

/** A billed person, with both new keys written out. */
export const USAGE_BILLED: SseFrame = {
  event: 'usage',
  data: { mode: 'free', free_used: 12, free_limit: 25, balance: null, billed: true, exempt: null },
};

/** Dapta staff: not counted, never billed. */
export const USAGE_STAFF: SseFrame = {
  event: 'usage',
  data: { mode: 'free', free_used: 0, free_limit: 25, balance: null, billed: false, exempt: 'staff' },
};

/** A plan Dapti does not bill: not counted, never billed. */
export const USAGE_PLAN: SseFrame = {
  event: 'usage',
  data: { mode: 'free', free_used: 0, free_limit: 25, balance: null, billed: false, exempt: 'plan' },
};

/** The Dapta team on a Free or Pro plan, past the free messages: counted and capped, never charged. */
export const USAGE_TEAM_CREDITS: SseFrame = {
  event: 'usage',
  data: { mode: 'credits', free_used: 25, free_limit: 25, balance: null, billed: false, exempt: 'team' },
};

/** Dapti chose a tool and is still writing its input: the chip can show now. */
export function toolPending(tool: string, displayName?: string): SseFrame {
  return { data: { type: 'tool_pending', data: { tool, tool_name: tool, ...(displayName ? { display_name: displayName } : {}), status: 'pending' } } };
}

/** A tool that broke before it gave a result. */
export function toolError(tool: string): SseFrame {
  return { data: { type: 'tool_error', data: { tool, error: 'Dapti is not available right now.' } } };
}

/** `name,score` with two rows, in base64, as the backend sends a CSV file. */
export const CSV_FILE_BASE64 = 'bmFtZSxzY29yZQpBLDEwCkIsOAo=';

/** One CSV export of a `final_response`, with every key the backend sends for one. */
export const CSV_DOCUMENT = {
  file_base64: CSV_FILE_BASE64,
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

export const CSV_ANSWER = 'Listo, aquí tienes las respuestas de **Leads Q1** en CSV.';

/** A CSV export: the tools announced early, the answer, and the file in the final answer. */
export function csvExportTurn(conversationId = 'conv-1'): SseFrame[] {
  return [
    USAGE_FREE,
    toolPending('dforms_export_responses_csv'),
    { data: { type: 'tool_started', conversation_id: conversationId, data: { tool: 'dforms_export_responses_csv' } } },
    { data: { type: 'tool_result', data: { tool: 'dforms_export_responses_csv', success: true } } },
    toolPending('generate_csv'),
    { data: { type: 'tool_started', data: { tool: 'generate_csv' } } },
    { data: { type: 'tool_result', data: { tool: 'generate_csv', success: true } } },
    { data: { type: 'llm_token', data: { token: CSV_ANSWER } } },
    {
      data: {
        type: 'final_response',
        conversation_id: conversationId,
        content: CSV_ANSWER,
        research_docs: [CSV_DOCUMENT],
        research_doc_data: CSV_DOCUMENT,
      },
    },
    { data: { type: 'done' } },
  ];
}

/** A report Dapti saved as an artifact, and one it could not save. */
export const ARTIFACT_DATA = [
  {
    artifact_ref: 'art-ref-1',
    status: 'created',
    artifact_id: 'art-1',
    lineage_id: 'lin-1',
    version: 1,
    title: 'Summary of Leads Q1',
  },
  { artifact_ref: 'art-ref-2', status: 'failed', reason: 'disabled' },
];

/** A turn that ends with a report only Dapta can open. */
export function artifactTurn(conversationId = 'conv-1'): SseFrame[] {
  const text = 'Preparé un resumen de las respuestas.';
  return [
    USAGE_FREE,
    { data: { type: 'llm_token', data: { token: text } } },
    { data: { type: 'final_response', conversation_id: conversationId, content: text, artifact_data: ARTIFACT_DATA } },
    { data: { type: 'done' } },
  ];
}

/** A tool that fails mid turn, then Dapti answers anyway. */
export function failedToolTurn(conversationId = 'conv-1'): SseFrame[] {
  const text = 'No pude leer tus forms ahora.';
  return [
    USAGE_FREE,
    toolPending('dforms_list_forms'),
    { data: { type: 'tool_started', conversation_id: conversationId, data: { tool: 'dforms_list_forms' } } },
    toolError('dforms_list_forms'),
    { data: { type: 'llm_token', data: { token: text } } },
    { data: { type: 'final_response', conversation_id: conversationId, content: text } },
    { data: { type: 'done' } },
  ];
}

/** Something only Dapta does, handed over with the request already written (contract C9). */
export const HANDOFF_ANSWER = [
  'Eso lo hace Dapti en Dapta.',
  '',
  '```dcb-dapta-handoff',
  'title: Llamar a quienes respondan Leads Q1',
  'prompt: Crea un agente de voz que llame a quienes respondan el form Leads Q1',
  '```',
].join('\n');

export function handoffTurn(conversationId = 'conv-1'): SseFrame[] {
  return shortTurn(USAGE_FREE, HANDOFF_ANSWER, conversationId);
}

/**
 * The shapes of the onboarding demo forms (`packages/db/src/templates/onboarding-demo.ts`),
 * trimmed to what `lib/dapti/demo-tour.ts` reads: the leads one (cover, logo,
 * background, cards with emoji, a slider, contact, a reveal and outcomes) and
 * the feedback one (pictures as options, a long answer, no reveal).
 */
export const DEMO_LEADS_CONFIG = {
  version: 1 as const,
  language: 'es',
  layout: 'slides' as const,
  scoring: { enabled: true },
  branding: { logo: 'https://app.example.test/onboarding-demo/logo-es.png', backgroundImage: 'https://app.example.test/onboarding-demo/leads-bg.jpg' },
  cover: { enabled: true, headline: '¿Listo para conseguir más clientes?', logo: 'https://app.example.test/onboarding-demo/logo-es.png' },
  steps: [
    {
      key: 'servicio',
      type: 'multiple_choice' as const,
      question: '¿Qué necesitas resolver primero?',
      showIcons: true,
      options: [
        { icon: '🎯', label: 'Conseguir más leads', value: 'mas_leads' },
        { icon: '🔍', label: 'Calificar mejor', value: 'calificar' },
      ],
    },
    {
      key: 'equipo',
      type: 'multiple_choice' as const,
      question: '¿Cuántas personas hay en tu equipo comercial?',
      showIcons: true,
      options: [
        { icon: '🙋', label: 'Solo yo', value: 'solo' },
        { icon: '👥', label: '2 a 5', value: '2_5' },
      ],
    },
    { key: 'presupuesto', type: 'slider' as const, question: '¿Cuánto inviertes al mes?', min: 0, max: 10000, step: 500 },
    {
      key: 'urgencia',
      type: 'multiple_choice' as const,
      question: '¿Para cuándo?',
      options: [
        { label: 'Este mes', value: 'este_mes' },
        { label: 'Explorando', value: 'explorando' },
      ],
    },
    { key: 'nombre', type: 'name' as const, question: '¿Cómo te llamas?', screenGroup: 'contacto' },
    { key: 'email', type: 'email' as const, question: '¿Tu correo?', screenGroup: 'contacto' },
    { key: 'analizando', type: 'reveal' as const, reveal: { headline: 'Armando tu diagnóstico…' } },
  ],
  outcomes: [
    { id: 'explorando', label: 'Explorando', message: 'Gracias.', minScore: 0, maxScore: 8 },
    { id: 'listo', label: 'Listo', message: 'Listo.', minScore: 9, maxScore: 100 },
  ],
};

export const DEMO_FEEDBACK_CONFIG = {
  version: 1 as const,
  language: 'es',
  cover: { enabled: true, headline: '¿Cómo fue tu experiencia?' },
  steps: [
    {
      key: 'gusto',
      type: 'multiple_choice' as const,
      question: '¿Qué te gustó?',
      showIcons: true,
      options: [
        { icon: 'https://app.example.test/onboarding-demo/feedback-food.jpg', label: 'La comida', value: 'comida' },
        { icon: 'https://app.example.test/onboarding-demo/feedback-coffee.jpg', label: 'El café', value: 'cafe' },
      ],
    },
    { key: 'mejorar', type: 'textarea' as const, question: '¿Qué podemos mejorar?' },
    { key: 'email', type: 'email' as const, question: '¿Te escribimos?' },
  ],
};
