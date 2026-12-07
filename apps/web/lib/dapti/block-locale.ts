import type { Locale } from '@quill/shared';
import { splitDaptiSegments, type DaptiBlock } from './dcb';

/**
 * The language a Dapti card is written in, so the words this app adds around
 * it ("Current", "Use this logo", "Cancel", the line an answered card leaves)
 * read in the conversation's language and not only in the platform's: Dapti
 * answers in the language the person writes, which may not be the one the
 * platform is set to. Pure, so every card shape is tested without a browser.
 *
 * Only a card that says it clearly moves away from the platform's language:
 * Spanish punctuation (`¿`, `¡`) or at least two everyday words of one
 * language and fewer of the other. A card of names alone ("Oliva suave
 * #6F7251", "Inter") keeps the platform's language.
 */

const ES_WORDS = new Set([
  'de', 'del', 'la', 'el', 'los', 'las', 'que', 'qué', 'cuál', 'cuáles', 'cómo', 'para', 'por', 'con', 'una', 'unos',
  'tu', 'tus', 'su', 'sus', 'mis', 'es', 'son', 'y', 'en', 'al', 'se', 'este', 'esta', 'estos', 'quieres', 'prefieres',
  'usar', 'puedes', 'está', 'más', 'sin', 'también', 'hay', 'nuevo', 'nueva', 'cambios', 'borrador',
  'muestra', 'muéstrame', 'borra', 'elimina', 'formularios', 'tengo', 'quiero', 'cuántos', 'cuántas',
]);

const EN_WORDS = new Set([
  'the', 'which', 'what', 'would', 'you', 'your', 'should', 'use', 'for', 'with', 'and', 'is', 'are', 'to', 'of',
  'this', 'these', 'do', 'want', 'how', 'it', 'on', 'in', 'from', 'that', 'will', 'can', 'new', 'changes', 'draft',
  'my', 'show', 'delete', 'list', 'all', 'please', 'give', 'many',
]);

/**
 * Keys whose values are not Dapti's own words: addresses, ids and codes, and
 * the form's data (a field's value, a bar's figure, the rows of responses
 * with their names and answers), which keep whatever language the form or
 * the people who answered it wrote in.
 */
const NOT_TEXT = new Set([
  'type', 'formId', 'link', 'route', 'image', 'color', 'font', 'responseId', 'source', 'lang',
  'value', 'rows', 'bars', 'figures',
]);

function collect(value: unknown, key: string, out: string[]) {
  if (NOT_TEXT.has(key)) return;
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const item of value) collect(item, '', out);
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) collect(v, k, out);
}

/**
 * Web addresses and the targets of markdown links: like a card's `link`, they
 * are not Dapti's words. A form's address carries its slug, and a slug such
 * as `encuesta-de-satisfaccion-en-la-tienda` would read as Spanish words in
 * an English answer.
 */
const ADDRESSES = /\]\([^)\s]*\)|\b(?:https?:\/\/|www\.)[^\s)>\]]+/gi;

/** The language a piece of text is clearly written in, or null when it does not say. */
export function textLocale(text: string): Locale | null {
  const words = text.replace(ADDRESSES, ' ');
  let es = /[¿¡]/.test(words) ? 2 : 0;
  let en = 0;
  for (const word of words.toLowerCase().match(/\p{L}+/gu) ?? []) {
    if (ES_WORDS.has(word)) es += 1;
    else if (EN_WORDS.has(word)) en += 1;
  }
  if (es >= 2 && es > en) return 'es';
  if (en >= 2 && en > es) return 'en';
  return null;
}

/** The language of a card's words: the one Dapti declared, else the one its text is clearly written in, else null (the platform's). */
export function blockLocale(block: DaptiBlock): Locale | null {
  if (block.type === 'dcb-upgrade' && block.lang) return block.lang;
  const texts: string[] = [];
  collect(block, '', texts);
  return textLocale(texts.join('\n'));
}

/** The language of an answer's own words (its text, not its cards), when they say it clearly. */
export function answerWordsLocale(text: string): Locale | null {
  return textLocale(splitDaptiSegments(text).flatMap((seg) => (seg.kind === 'markdown' ? [seg.text] : [])).join('\n'));
}

/**
 * The language an answer of Dapti is written in: its own words when they say
 * it clearly, else its first card that does. Null when neither says.
 */
export function answerTextLocale(text: string): Locale | null {
  const own = answerWordsLocale(text);
  if (own) return own;
  const segments = splitDaptiSegments(text);
  for (const seg of segments) {
    if (seg.kind !== 'block') continue;
    const locale = blockLocale(seg.block);
    if (locale) return locale;
  }
  return null;
}

/**
 * The language of the conversation at each message, for the words this app
 * draws around an answer (the steps, "Writing the answer", a card's buttons
 * and the line an answered card leaves) when the answer itself does not say
 * yet, or never does clearly: while it streams before its first word, or
 * when it is mostly a card of names and figures. Dapti answers in the
 * language of the person's message, so an answer that does not say speaks
 * the language of the question before it; a question that does not say ("ok",
 * a form's name) keeps the language the conversation had. Null until any
 * message says: the platform's language then. `skip` names the messages that
 * say nothing about the language (a card's click, sent in fixed words).
 */
export function daptiConversationLocales(
  messages: readonly { role: 'user' | 'assistant'; text: string }[],
  skip: (index: number) => boolean = () => false,
): (Locale | null)[] {
  let current: Locale | null = null;
  return messages.map((msg, i) => {
    if (skip(i)) return current;
    const own = msg.role === 'user' ? textLocale(msg.text) : answerTextLocale(msg.text);
    if (own) current = own;
    return current;
  });
}
