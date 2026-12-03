/**
 * How long a message to Dapti may be, and how the chat draws a long one. Pure,
 * so the browser and the server agree on one number and every edge is tested
 * without a DOM.
 *
 * The server refuses a question longer than `DAPTI_MAX_QUESTION_CHARS` once
 * trimmed (413 `TOO_LONG`); the composer counts the same way, so the counter,
 * the disabled Send and the server always agree.
 */

/** Long enough for a pasted brief; past it a message is refused, not cut. */
export const DAPTI_MAX_QUESTION_CHARS = 8000;

/** From this many characters the composer shows its counter. */
export const DAPTI_COUNTER_FROM_CHARS = 2000;

/** A message of the person longer than this many lines folds, with "Show more". */
export const DAPTI_FOLD_LINES = 8;

/**
 * About how many characters fit on one line of the person's bubble at its
 * widest: a long line without breaks counts as the lines it wraps into.
 */
const CHARS_PER_LINE = 70;

/** The length the server checks: the message as it would be sent. */
export function questionLength(draft: string): number {
  return draft.trim().length;
}

/** Whether the composer shows its counter for a message this long. */
export function showsCharCount(length: number): boolean {
  return length >= DAPTI_COUNTER_FROM_CHARS;
}

/** Whether a message this long cannot be sent. */
export function isTooLong(length: number): boolean {
  return length > DAPTI_MAX_QUESTION_CHARS;
}

/** About how many lines a message takes in its bubble (each line break, plus wraps). */
export function estimatedLines(text: string): number {
  return text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / CHARS_PER_LINE)), 0);
}

/** Whether the person's message folds after `DAPTI_FOLD_LINES` lines. */
export function foldsUserMessage(text: string): boolean {
  return estimatedLines(text) > DAPTI_FOLD_LINES;
}
