/**
 * The list of questions of the onboarding's form, before Dapti builds it: the
 * ones Dapti proposed (its `dforms-onboarding-questions` card), the ones the
 * person pasted, and the ones they added. Pure: read, joined and written into
 * the message that asks for the build.
 */

/** The `id` of Dapti's card with the questions it proposes (contract shared with its dForms skill). */
export const ONBOARDING_QUESTIONS_ID = 'dforms-onboarding-questions';

export interface DaptiScriptQuestion {
  /** The question as a respondent reads it. */
  label: string;
  /** Its answer options, or the kind of answer. */
  description?: string;
  /** The person wrote it (pasted or added): a new proposal of Dapti never drops it. */
  own?: true;
}

export const MAX_QUESTIONS = 30;
/** Characters of one question, its options included. */
export const MAX_QUESTION_LENGTH = 200;

/** A question as one line of the message: `label (description)`. */
export function questionText(q: DaptiScriptQuestion): string {
  return q.description ? `${q.label} (${q.description})` : q.label;
}

export type PastedQuestions =
  | { ok: true; questions: DaptiScriptQuestion[] }
  /** `long`: the first question past the limit, by its number. Nothing is ever cut. */
  | { ok: false; reason: 'empty' | 'many' | 'long'; at?: number };

const BULLET = /^\s*[-*\u2022\u00b7\u25cf\u25aa\u25e6\u2013\u2014]\s+/;
const LETTER = /^\s*\(?[a-z][.)]\s+/i;
const NUMBER = /^\s*\(?\d{1,3}\s?(?:[.)](?!\d)|[-:](?=\s))\s*/;

const isQuestion = (text: string) => /[?]\s*$/.test(text) || text.startsWith('\u00bf');
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

interface PastedLine {
  text: string;
  mark: 'number' | 'bullet' | null;
  indent: number;
}

function readLine(raw: string): PastedLine {
  const mark = NUMBER.test(raw) ? NUMBER : BULLET.test(raw) ? BULLET : LETTER.test(raw) ? LETTER : null;
  return {
    text: oneLine(mark ? raw.replace(mark, '') : raw),
    mark: mark === NUMBER ? 'number' : mark ? 'bullet' : null,
    indent: raw.length - raw.trimStart().length,
  };
}

/**
 * The questions of a pasted text, one per line, without their numbers. The
 * bullets under a question are its answer options; a list that is all bullets
 * is a list of questions, and "My questions:" over a list is its title. Past
 * a limit it says so and takes nothing.
 */
export function parsePastedQuestions(text: string): PastedQuestions {
  const lines = text.split(/\r?\n/).map(readLine).filter((l) => l.text);
  const [first, ...rest] = lines;
  const titled =
    first && !first.mark && /:$/.test(first.text) && rest.length > 1 && (rest[0]!.mark === 'number' || rest.every((l) => l.mark));
  const found: (PastedLine & { options: string[] })[] = [];
  for (const line of titled ? rest : lines) {
    const above = found[found.length - 1];
    const option = line.mark === 'bullet' && above && !isQuestion(line.text) && (above.mark !== 'bullet' || line.indent > above.indent);
    if (option) above.options.push(line.text);
    else found.push({ ...line, options: [] });
  }
  const questions = found.map(
    (f): DaptiScriptQuestion => ({ label: f.text, ...(f.options.length ? { description: f.options.join(', ') } : {}), own: true }),
  );
  if (!questions.length) return { ok: false, reason: 'empty' };
  if (questions.length > MAX_QUESTIONS) return { ok: false, reason: 'many' };
  const long = questions.findIndex((q) => questionText(q).length > MAX_QUESTION_LENGTH);
  if (long >= 0) return { ok: false, reason: 'long', at: long + 1 };
  return { ok: true, questions };
}

/** One question the person adds under the list, or null when it does not fit. */
export function addQuestion(list: readonly DaptiScriptQuestion[], text: string): DaptiScriptQuestion[] | null {
  const label = oneLine(text);
  if (!label || label.length > MAX_QUESTION_LENGTH || list.length >= MAX_QUESTIONS) return null;
  return [...list, { label, own: true }];
}

const same = (a: string, b: string) => oneLine(a).toLowerCase() === oneLine(b).toLowerCase();

/**
 * The list on screen is the one they pasted. Dapti never saw it (it goes out
 * with the build), so what it proposes is no change of it: the list is only
 * changed on the card.
 */
export function isPastedList(pasted: string | undefined, list: readonly DaptiScriptQuestion[] | undefined): boolean {
  return Boolean(pasted && list?.length && list.every((q) => q.own));
}

/** A new proposal of Dapti over the list on screen: what the person wrote that it does not name stays, at the end. */
export function mergeQuestions(current: readonly DaptiScriptQuestion[] | undefined, proposed: readonly DaptiScriptQuestion[]): DaptiScriptQuestion[] {
  const kept = (current ?? []).filter((q) => q.own && !proposed.some((p) => same(p.label, q.label)));
  return [...proposed, ...kept].slice(0, MAX_QUESTIONS);
}

/** Dapti's card as the list: the options of its select, in order. */
export function proposedQuestions(options: readonly { label: string; description?: string }[]): DaptiScriptQuestion[] {
  return options
    .filter((o) => oneLine(o.label))
    .map((o) => ({ label: oneLine(o.label), ...(o.description && oneLine(o.description) ? { description: oneLine(o.description) } : {}) }));
}

/** The message that asks Dapti to build: `lead`, then the list, numbered. */
export function buildMessage(lead: string, questions: readonly DaptiScriptQuestion[]): string {
  return [lead, ...questions.map((q, i) => `${i + 1}. ${questionText(q)}`)].join('\n');
}
