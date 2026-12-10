/**
 * How long Dapti "writes" before a message the onboarding script draws by
 * itself shows (`dapti-script-recursos.tsx`): one message after another, each
 * after its dots, so a step never lands as a wall of text at once. Longer
 * messages wait longer, within `SCRIPT_TYPING_MIN_MS` and `SCRIPT_TYPING_MAX_MS`.
 * Reduced motion skips the wait (the views decide that, not this).
 */

export const SCRIPT_TYPING_MIN_MS = 600;
export const SCRIPT_TYPING_MAX_MS = 1200;
/** What each character of the message adds to the wait. */
const MS_PER_CHAR = 4;

/** The wait before a message of `length` characters shows. */
export function scriptTypingMs(length: number): number {
  const n = Number.isFinite(length) ? Math.max(0, length) : 0;
  return Math.min(SCRIPT_TYPING_MAX_MS, Math.round(SCRIPT_TYPING_MIN_MS + n * MS_PER_CHAR));
}

/** A message the script shows after its dots: `key` names it in the views, `length` sets the wait. */
export interface ScriptLine {
  key: string;
  length: number;
}

/** The first line not shown yet, the one Dapti is "writing" now; null when every line is shown. */
export function nextScriptLine(lines: readonly ScriptLine[], shown: ReadonlySet<string>): ScriptLine | null {
  return lines.find((l) => !shown.has(l.key)) ?? null;
}
