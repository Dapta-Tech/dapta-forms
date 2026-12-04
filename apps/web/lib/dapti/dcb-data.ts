import type { DcbRecord, DcbValue } from './dcb';

/**
 * The two data blocks of the dForms chat, `dcb-metrics` and `dcb-responses`:
 * figures and answers Dapti already read with its tools, drawn as a card
 * instead of a paragraph. The web fetches nothing for them; everything they
 * show is in the block.
 *
 * Each body is checked against a small strict schema: only the keys below,
 * every value plain text within its length, lists within their size. A body
 * that does not pass is not drawn as a card at all: the chat shows its text,
 * as it does for any block it cannot draw. Nothing here is ever markup: the
 * renderer prints every value as text, and builds every link itself from ids.
 */

/** The ids dForms gives forms and responses. */
const ID = /^[A-Za-z0-9_-]{1,100}$/;
/** A count: digits, optionally grouped by thousands (`1240`, `1,240`, `1.240`). */
const COUNT = /^(\d{1,3}([.,\u00a0 ]\d{3})+|\d{1,12})$/;
/** A score: a whole number, possibly negative. */
const SCORE = /^[-\u2212]?\d{1,6}$/;

export interface DcbFigure {
  value: string;
  label: string;
  /** A change against the period before, as written ("+18%"); empty when absent. */
  delta: string;
}

export interface DcbBar {
  label: string;
  /** The count as written. */
  value: string;
  /** The same count as a number, for the bar's length. */
  amount: number;
}

export interface DcbAction {
  label: string;
  /** What the button sends, as if the person had typed it. */
  prompt: string;
}

export interface DcbMetrics {
  title: string;
  figures: DcbFigure[];
  bars: DcbBar[];
  note: string;
  actions: DcbAction[];
}

export interface DcbAnswer {
  label: string;
  value: string;
}

export interface DcbResponseRow {
  responseId: string;
  name: string;
  time: string;
  summary: string;
  /** Empty when the form has no scoring. */
  score: string;
  answers: DcbAnswer[];
}

export interface DcbResponses {
  title: string;
  formId: string;
  /** How many responses match in all, when Dapti said; null otherwise. */
  total: number | null;
  rows: DcbResponseRow[];
}

/** Limits, also documented for Dapti in the engine's `dcb-components.md`. */
export const DCB_DATA_LIMITS = {
  figures: 4,
  bars: 10,
  actions: 2,
  rows: 10,
  answers: 8,
} as const;

class Invalid extends Error {}

function fail(): never {
  throw new Invalid();
}

/** A text value: required ones must be present and non-empty; every one is trimmed and capped. */
function text(value: DcbValue | undefined, max: number, required = false): string {
  if (value === undefined) {
    if (required) fail();
    return '';
  }
  if (typeof value !== 'string') fail();
  const v = value.trim();
  if (required && !v) fail();
  if (v.length > max) fail();
  return v;
}

function only(record: Record<string, unknown>, allowed: ReadonlySet<string> | ((key: string) => boolean)) {
  const ok = typeof allowed === 'function' ? allowed : (k: string) => allowed.has(k);
  for (const key of Object.keys(record)) if (!ok(key)) fail();
}

/** A list of `- key: value` items, within `min` and `max`; absent is an empty list. */
function items(value: DcbValue | undefined, min: number, max: number): Record<string, string>[] {
  if (value === undefined) {
    if (min > 0) fail();
    return [];
  }
  if (!Array.isArray(value)) fail();
  if (value.length < min || value.length > max) fail();
  return value.map((v) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, string>) : fail()));
}

function count(value: string): number {
  if (!COUNT.test(value)) fail();
  return Number(value.replace(/[.,\u00a0 ]/g, ''));
}

const METRICS_KEYS = new Set(['id', 'title', 'figures', 'bars', 'note', 'actions']);
const FIGURE_KEYS = new Set(['value', 'label', 'delta']);
const BAR_KEYS = new Set(['label', 'value']);
const ACTION_KEYS = new Set(['label', 'prompt']);

/** The metrics card in a `dcb-metrics` body, or null when the body breaks the schema. */
export function toMetrics(data: DcbRecord): DcbMetrics | null {
  try {
    only(data, METRICS_KEYS);
    text(data.id, 100);
    const figures = items(data.figures, 0, DCB_DATA_LIMITS.figures).map((f) => {
      only(f, FIGURE_KEYS);
      return { value: text(f.value, 24, true), label: text(f.label, 48, true), delta: text(f.delta, 16) };
    });
    const bars = items(data.bars, 0, DCB_DATA_LIMITS.bars).map((b) => {
      only(b, BAR_KEYS);
      const value = text(b.value, 20, true);
      return { label: text(b.label, 200, true), value, amount: count(value) };
    });
    if (!figures.length && !bars.length) return null;
    const actions = items(data.actions, 0, DCB_DATA_LIMITS.actions).map((a) => {
      only(a, ACTION_KEYS);
      return { label: text(a.label, 40, true), prompt: text(a.prompt, 500, true) };
    });
    return { title: text(data.title, 120), figures, bars, note: text(data.note, 200), actions };
  } catch (e) {
    if (e instanceof Invalid) return null;
    throw e;
  }
}

const RESPONSES_KEYS = new Set(['id', 'title', 'form_id', 'total', 'rows']);
const ROW_KEYS = new Set(['response_id', 'name', 'time', 'summary', 'score']);
/** `q1`..`q8` (a question as the form shows it) and `a1`..`a8` (its answer). */
const PAIR_KEY = /^([qa])([1-8])$/;

/** The responses card in a `dcb-responses` body, or null when the body breaks the schema. */
export function toResponses(data: DcbRecord): DcbResponses | null {
  try {
    only(data, RESPONSES_KEYS);
    text(data.id, 100);
    const formId = text(data.form_id, 100, true);
    if (!ID.test(formId)) fail();
    const rows = items(data.rows, 1, DCB_DATA_LIMITS.rows).map((r) => {
      only(r, (k) => ROW_KEYS.has(k) || PAIR_KEY.test(k));
      const responseId = text(r.response_id, 100, true);
      if (!ID.test(responseId)) fail();
      const score = text(r.score, 8);
      if (score && !SCORE.test(score)) fail();
      const answers: DcbAnswer[] = [];
      for (let n = 1; n <= DCB_DATA_LIMITS.answers; n++) {
        const q = r[`q${n}`];
        const a = r[`a${n}`];
        if (q === undefined && a === undefined) continue;
        // A question needs its answer and an answer its question.
        answers.push({ label: text(q, 200, true), value: text(a, 1000, true) });
      }
      return {
        responseId,
        name: text(r.name, 120, true),
        time: text(r.time, 60),
        summary: text(r.summary, 200),
        score: score.replace('\u2212', '-'),
        answers,
      };
    });
    // Each row is one response: the same id twice is a contradiction.
    if (new Set(rows.map((r) => r.responseId)).size !== rows.length) fail();
    let total: number | null = null;
    const rawTotal = text(data.total, 20);
    if (rawTotal) {
      total = count(rawTotal);
      // Fewer in all than on the card is a contradiction, not a total.
      if (total < rows.length) fail();
    }
    return { title: text(data.title, 200), formId, total, rows };
  } catch (e) {
    if (e instanceof Invalid) return null;
    throw e;
  }
}

/** A row's one-line summary: Dapti's own, else its first answers. */
export function rowSummary(row: DcbResponseRow): string {
  if (row.summary) return row.summary;
  return row.answers
    .slice(0, 3)
    .map((a) => a.value)
    .join(' · ');
}

/** The form's Submissions, and one response there when `responseId` is given (built here, never taken from Dapti). */
export function submissionsPath(formId: string, responseId?: string): string {
  const base = `/admin/forms/${encodeURIComponent(formId)}/submissions`;
  return responseId ? `${base}?response=${encodeURIComponent(responseId)}` : base;
}

/** YAML block scalars (`|`, `>-`, ...): the flat parser keeps none of their lines. */
const BLOCK_SCALAR = /^[|>][-+]?$/;

/**
 * Whether a data block's body holds lines the flat parser would drop or cut:
 * a line that is neither `key: value` nor a `- ` item (the rest of a value
 * broken over lines), a YAML block scalar, or a quoted value that never
 * closes. Such a body is shown as its text, never as a card that silently
 * lost part of an answer.
 */
export function looseDataBody(body: string): boolean {
  for (const raw of body.split('\n')) {
    let line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line === '-') return true;
    if (line.startsWith('- ')) line = line.slice(2).trim();
    const m = /^[A-Za-z0-9_-]+\s*:(.*)$/.exec(line);
    if (!m) return true;
    const value = m[1]!.trim();
    if (BLOCK_SCALAR.test(value)) return true;
    const quote = value[0];
    if ((quote === '"' || quote === "'") && (value.length < 2 || value[value.length - 1] !== quote)) return true;
  }
  return false;
}

/** A delta that reads as a rise (`+18%`): drawn in the signal color; anything else stays quiet. */
export function deltaRises(delta: string): boolean {
  return /^\+/.test(delta.trim());
}
