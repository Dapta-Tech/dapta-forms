import { DAPTA_HANDOFF_DCB_TYPES, isSupportedDcbType, type DcbType } from './dcb-types';
import { looseDataBody, toMetrics, toResponses, type DcbMetrics, type DcbResponses } from './dcb-data';

/**
 * Dapti's answers carry interactive blocks (DCB) as fenced code with a
 * `dcb-<type>` tag and a flat YAML body. This splits an answer into markdown
 * runs and blocks, and turns each block's YAML into the typed shape its
 * renderer draws. Pure: no DOM, no fetch, so it runs the same on the server,
 * in the browser and in tests.
 */

type Scalar = string | boolean;
export type DcbValue = Scalar | Scalar[] | Record<string, string>[] | Record<string, string>;
export type DcbRecord = Record<string, DcbValue>;

export interface DcbOption {
  label: string;
  description: string;
  /**
   * Optional preview hints of a `dcb-select` option, as Dapti wrote them
   * (`lib/dapti/choice-preview.ts` reads them): the font family it sets, the
   * hex it sets, the image it shows, a short line under it, and whether it is
   * the value in use. Present only when written: a card without them parses
   * exactly as before.
   */
  font?: string;
  color?: string;
  image?: string;
  hint?: string;
  current?: boolean;
}

export interface DcbField {
  label: string;
  value: string;
}

export type DaptiBlock =
  | {
      type: 'dcb-select';
      question: string;
      options: DcbOption[];
      allowOther: boolean;
      /** What the options are (`font`, `color`, `logo`), as Dapti wrote it; absent when not written. */
      kind?: string;
    }
  | { type: 'dcb-template-select'; question: string; options: DcbOption[] }
  | {
      type: 'dcb-confirm';
      title: string;
      description: string;
      fields: DcbField[];
      confirm: string;
      cancel: string;
      /**
       * `danger` for a destructive action (delete, discard, revert): the
       * confirm button takes the destructive color and Cancel goes first.
       * Absent for any other value, or none.
       */
      tone?: 'danger';
      /** The form a publish card is about (`form_id`), when Dapti named it (dForms only). */
      formId?: string;
    }
  | {
      type: 'dcb-card';
      title: string;
      subtitle: string;
      description: string;
      fields: DcbField[];
      link: string;
      linkLabel: string;
    }
  | { type: 'dcb-phone-input'; label: string; allowedCountries: string[] }
  | { type: 'dcb-context-panel'; label: string; route: string; loading: boolean }
  | { type: 'dcb-upgrade'; lang: 'es' | 'en' | null; continueMessage: string }
  | { type: 'dapta-handoff'; source: DcbType; name: string }
  /** Something only Dapta does, with the request Dapti in Dapta starts from (dForms only). */
  | { type: 'dcb-dapta-handoff'; title: string; prompt: string }
  /** Figures and a ranking Dapti read (dForms only). */
  | ({ type: 'dcb-metrics' } & DcbMetrics)
  /** Responses Dapti read, one row each (dForms only). */
  | ({ type: 'dcb-responses' } & DcbResponses);

export type DaptiSegment =
  | { kind: 'markdown'; text: string }
  | { kind: 'block'; block: DaptiBlock }
  /** A block this app does not draw, or one too malformed to draw: shown as its text. */
  | { kind: 'text'; type: string; text: string }
  /** A block still streaming in: its YAML is hidden until the fence closes. */
  | { kind: 'pending'; type: string };

/** Unclosed fences are kept out of the text too, so half-streamed YAML never flashes on screen. */
const DCB_FENCE = /```(dcb-[a-z0-9-]+)[ \t]*\n([\s\S]*?)(```|$)/g;

function unquote(value: string): string {
  const v = value.trim();
  return /^(["']).*\1$/.test(v) ? v.slice(1, -1) : v;
}

function scalar(value: string, plain = false): Scalar | Scalar[] {
  const v = value.trim();
  // Text only: a title like `[Q4] resumen` or a quoted `"true"` stays as written.
  if (plain) return unquote(v);
  // An inline list: `allowed_countries: [US, MX, CO]`.
  if (/^\[.*\]$/.test(v)) {
    return v
      .slice(1, -1)
      .split(',')
      .map((s) => unquote(s))
      .filter(Boolean);
  }
  const u = unquote(v);
  if (u === 'true') return true;
  if (u === 'false') return false;
  return u;
}

/** The first `:` that separates a key from its value (a URL's `https:` is not one: it never follows a key). */
function splitKey(line: string): [string, string] | null {
  const m = /^([A-Za-z0-9_-]+)\s*:(.*)$/.exec(line);
  // A key that names an object's own machinery is never a field: `__proto__`
  // would set the record's prototype and slip its keys past a strict schema.
  if (!m || RESERVED_KEYS.has(m[1]!)) return null;
  return [m[1]!, m[2]!];
}

const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * DCB bodies are flat YAML: `key: value`, plus one level of either a list of
 * `- key: value` items, a list of `- scalar`, or a map of `key: value`.
 * `plain` keeps every top-level value as text (no inline lists, no booleans),
 * for the data blocks, whose values are all text.
 */
export function parseDcbYaml(body: string, { plain = false }: { plain?: boolean } = {}): DcbRecord {
  const out: DcbRecord = {};
  let openKey: string | null = null;
  let item: Record<string, string> | null = null;

  for (const raw of body.split('\n')) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const indented = /^\s/.test(raw);
    const line = raw.trim();
    const isItem = line.startsWith('- ') || line === '-';

    if (!indented && !isItem) {
      const kv = splitKey(line);
      if (!kv) {
        openKey = null;
        continue;
      }
      const [key, value] = kv;
      item = null;
      if (value.trim()) {
        out[key] = scalar(value, plain);
        openKey = null;
      } else {
        openKey = key;
        out[key] = [];
      }
      continue;
    }
    if (!openKey) continue;
    const current = out[openKey];

    if (isItem) {
      if (!Array.isArray(current)) continue;
      const rest = line.slice(1).trim();
      const kv = splitKey(rest);
      if (kv) {
        item = { [kv[0]]: unquote(kv[1]) };
        (current as Record<string, string>[]).push(item);
      } else {
        item = null;
        (current as Scalar[]).push(unquote(rest));
      }
      continue;
    }
    // An indented `key: value`: a field of the current item, or of a map.
    const kv = splitKey(line);
    if (!kv) continue;
    if (item) {
      item[kv[0]] = unquote(kv[1]);
    } else if (Array.isArray(current) && current.length === 0) {
      out[openKey] = { [kv[0]]: unquote(kv[1]) };
    } else if (current && typeof current === 'object' && !Array.isArray(current)) {
      (current as Record<string, string>)[kv[0]] = unquote(kv[1]);
    }
  }
  return out;
}

function str(value: DcbValue | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

function records(value: DcbValue | undefined): Record<string, string>[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is Record<string, string> => typeof v === 'object' && v !== null);
}

/** The preview hints an option may carry; each is kept only when it has a value. */
const OPTION_HINTS = ['font', 'color', 'image', 'hint'] as const;

function options(value: DcbValue | undefined): DcbOption[] {
  return records(value)
    .map((o) => {
      const option: DcbOption = { label: (o.label ?? '').trim(), description: (o.description ?? '').trim() };
      for (const key of OPTION_HINTS) {
        const v = typeof o[key] === 'string' ? o[key].trim() : '';
        if (v) option[key] = v;
      }
      if ((o.current ?? '').trim().toLowerCase() === 'true') option.current = true;
      return option;
    })
    .filter((o) => o.label);
}

function fields(value: DcbValue | undefined): DcbField[] {
  return records(value)
    .map((f) => ({ label: (f.label ?? '').trim(), value: (f.value ?? '').trim() }))
    .filter((f) => f.label || f.value);
}

function stringList(value: DcbValue | undefined): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string' && Boolean(v.trim()));
  if (typeof value === 'string' && value.trim()) return value.split(',').map((s) => s.trim()).filter(Boolean);
  return [];
}

/**
 * The typed block for one fenced DCB, or null when its type is unknown here or
 * it lacks what its renderer needs (a select without options, a confirm
 * without a button). Null blocks are shown as text, never dropped.
 *
 * Labels default to empty: the renderer fills them from the catalog in the
 * person's language, so no copy lives here.
 */
export function toDaptiBlock(type: string, data: DcbRecord): DaptiBlock | null {
  if (!isSupportedDcbType(type)) return null;
  switch (type) {
    case 'dcb-select': {
      const opts = options(data.options);
      if (!opts.length) return null;
      const kind = str(data.kind).toLowerCase();
      return { type, question: str(data.question), options: opts, allowOther: data.allow_other !== false, ...(kind ? { kind } : {}) };
    }
    case 'dcb-template-select': {
      const opts = options(data.options);
      if (!opts.length) return null;
      return { type, question: str(data.question), options: opts };
    }
    case 'dcb-confirm': {
      const title = str(data.title);
      if (!title) return null;
      return {
        type,
        title,
        description: str(data.description),
        fields: fields(data.fields),
        confirm: str(data.confirm),
        cancel: str(data.cancel),
        ...(confirmTone(data.tone) ? { tone: 'danger' as const } : {}),
        ...(FORM_ID.test(str(data.form_id)) ? { formId: str(data.form_id) } : {}),
      };
    }
    case 'dcb-card': {
      const title = str(data.title);
      if (!title) return null;
      return {
        type,
        title,
        subtitle: str(data.subtitle),
        description: str(data.description),
        fields: fields(data.fields),
        link: str(data.link),
        linkLabel: str(data.link_label),
      };
    }
    case 'dcb-phone-input':
      return { type, label: str(data.label), allowedCountries: stringList(data.allowed_countries).map((c) => c.toUpperCase()) };
    case 'dcb-context-panel': {
      const label = str(data.label);
      const loading = data.loading === true;
      const route = str(data.route);
      if (!label || (!loading && !route)) return null;
      return { type, label, route, loading };
    }
    case 'dcb-upgrade': {
      const lang = str(data.lang);
      return { type, lang: lang === 'es' || lang === 'en' ? lang : null, continueMessage: str(data.continue_message) };
    }
    case 'dcb-dapta-handoff': {
      // Both are required: a card with no request would open an empty Dapti.
      const title = str(data.title);
      const prompt = str(data.prompt);
      if (!title || !prompt) return null;
      return { type, title, prompt };
    }
    case 'dcb-metrics': {
      const metrics = toMetrics(data);
      return metrics ? { type, ...metrics } : null;
    }
    case 'dcb-responses': {
      const responses = toResponses(data);
      return responses ? { type, ...responses } : null;
    }
    default:
      if (DAPTA_HANDOFF_DCB_TYPES.includes(type)) {
        return { type: 'dapta-handoff', source: type, name: str(data.agent_name) };
      }
      return null;
  }
}

/** The ids dForms gives forms. */
const FORM_ID = /^[A-Za-z0-9_-]{1,100}$/;

/** Whether a `dcb-confirm` asks for the destructive look: only `tone: danger`, in any case. */
function confirmTone(value: DcbValue | undefined): boolean {
  return str(value).toLowerCase() === 'danger';
}

/** The blocks whose every value is text (`dcb-data.ts`). */
const DATA_BLOCK_TYPES: ReadonlySet<string> = new Set(['dcb-metrics', 'dcb-responses']);

/** Split an assistant answer into markdown and the blocks the chat draws. */
export function splitDaptiSegments(text: string): DaptiSegment[] {
  const segments: DaptiSegment[] = [];
  let last = 0;
  const pushMarkdown = (md: string) => {
    if (md.trim()) segments.push({ kind: 'markdown', text: md });
  };

  for (const match of text.matchAll(DCB_FENCE)) {
    pushMarkdown(text.slice(last, match.index));
    last = (match.index ?? 0) + match[0].length;
    const type = match[1]!;
    const body = match[2] ?? '';
    if (match[3] !== '```') {
      segments.push({ kind: 'pending', type });
      continue;
    }
    // The data blocks are all text: read without YAML's coercions, and only
    // when every line was read (a value broken over lines falls back to text).
    const data = DATA_BLOCK_TYPES.has(type) ? (looseDataBody(body) ? null : parseDcbYaml(body, { plain: true })) : parseDcbYaml(body);
    const block = data ? toDaptiBlock(type, data) : null;
    segments.push(block ? { kind: 'block', block } : { kind: 'text', type, text: body.trim() });
  }
  pushMarkdown(text.slice(last));
  return segments;
}

/** The blocks that ask the person something and wait for the answer: the turn ends on them. */
export const WAITING_BLOCK_TYPES = ['dcb-select', 'dcb-template-select', 'dcb-confirm'] as const;

export type DaptiWaitingBlock = Extract<DaptiBlock, { type: (typeof WAITING_BLOCK_TYPES)[number] }>;

/**
 * The block an answer ends on when it waits for the person (a select, a
 * template pick or a confirm), else null. "Ends on" is the last block of the
 * answer, markdown after it included; a block still streaming in (an unclosed
 * fence) or one this app cannot draw never counts.
 */
export function waitingBlock(text: string): DaptiWaitingBlock | null {
  const fences = splitDaptiSegments(text).filter((seg) => seg.kind !== 'markdown');
  const last = fences[fences.length - 1];
  if (last?.kind !== 'block') return null;
  const block = last.block;
  return (WAITING_BLOCK_TYPES as readonly string[]).includes(block.type) ? (block as DaptiWaitingBlock) : null;
}

/**
 * A link a block may open: a path of this app, or an absolute URL on this
 * app's own origin (turned into its path). Anything else is dropped: a block
 * must never send the person to an arbitrary site.
 */
export function inAppPath(link: string, origin?: string): string | null {
  const v = link.trim();
  // A browser drops tabs and newlines inside a URL (`/\t/evil.com` is
  // `//evil.com`), so a link with any control character is never trusted.
  // eslint-disable-next-line no-control-regex
  if (!v || /[\u0000-\u001f\u007f]/.test(v)) return null;
  if (/^\/(?![/\\])/.test(v)) {
    // Resolved the way the browser will, it must stay on the same origin.
    try {
      const url = new URL(v, IN_APP_BASE);
      return url.origin === IN_APP_BASE ? appPath(url) : null;
    } catch {
      return null;
    }
  }
  if (!origin) return null;
  try {
    const url = new URL(v);
    if (url.origin !== origin) return null;
    return appPath(url);
  } catch {
    return null;
  }
}

/**
 * The path of a same-origin URL, or null when its normalized path would leave
 * the site: `/.//evil.com` and `/a/..//evil.com` normalize to `//evil.com`,
 * which a browser reads as another host.
 */
function appPath(url: URL): string | null {
  const path = `${url.pathname}${url.search}${url.hash}`;
  return /^\/(?![/\\])/.test(path) ? path : null;
}

/** A placeholder origin to resolve app paths against; only its sameness matters. */
const IN_APP_BASE = 'https://in-app.invalid';
