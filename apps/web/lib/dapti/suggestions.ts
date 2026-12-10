import { getMessages, type Locale } from '@quill/shared';

/**
 * The chips of the Dapti home's empty chat (`admin.home.dapti.suggestions`).
 * Each one has a short line the person reads and sends (their bubble, and the
 * stored conversation, say it) and a full request Dapti reads: what a good
 * form of that kind has (a cover, the brand, a background, options as cards
 * with an emoji or an image, a slider, a reveal, as the case asks), so a tap
 * gives a complete draft instead of a question back.
 *
 * The browser never sends the request's text: only the chip's id and the
 * language it was shown in. The route checks both here
 * (`parseSuggestionTurn`) and reads the request from the catalog on the
 * server (`suggestionContextLine`), so nothing the browser writes reaches the
 * turn's context.
 */

export const DAPTI_SUGGESTION_IDS = ['leads', 'feedback', 'quiz', 'insights'] as const;
export type DaptiSuggestionId = (typeof DAPTI_SUGGESTION_IDS)[number];

const LOCALES: readonly Locale[] = ['es', 'en'];

/** What a turn sent from a chip tells the server. */
export interface DaptiSuggestionTurn {
  id: DaptiSuggestionId;
  /** The language the chip was shown in: the request is read in it, so Dapti answers in it too. */
  locale: Locale;
}

/**
 * The browser's `suggestion` field as a turn's suggestion, or null when it is
 * absent. `undefined` when it is there but malformed: the route refuses the
 * turn (400), as it does a malformed onboarding.
 */
export function parseSuggestionTurn(raw: unknown): DaptiSuggestionTurn | null | undefined {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const b = raw as Record<string, unknown>;
  if (!(DAPTI_SUGGESTION_IDS as readonly unknown[]).includes(b.id)) return undefined;
  if (!(LOCALES as readonly unknown[]).includes(b.locale)) return undefined;
  return { id: b.id as DaptiSuggestionId, locale: b.locale as Locale };
}

/** The chip as the catalog has it in that language, or null when the catalog lacks it. */
export function daptiSuggestion(turn: DaptiSuggestionTurn): { id: DaptiSuggestionId; label: string; prompt: string } | null {
  const found = getMessages(turn.locale).admin.home.dapti.suggestions.find((s) => s.id === turn.id);
  return found ?? null;
}

/** One line: the catalog's text never breaks the context block. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * The line a turn sent from a chip adds to the `[dForms]` block (English, as
 * every instruction there): the person's message is the chip's short line;
 * this is the request it stands for, in the person's language. Null when the
 * catalog has no such chip.
 */
export function suggestionContextLine(turn: DaptiSuggestionTurn): string | null {
  const s = daptiSuggestion(turn);
  if (!s || !s.prompt.trim()) return null;
  return `- The user tapped the home suggestion "${oneLine(s.label)}" (language: ${turn.locale}). Treat their message as this full request and answer in that language: ${oneLine(s.prompt)}`;
}

/**
 * The chip a tap sends: its id and the language whose catalog shows that very
 * line. Read from the catalogs, not from the page's language setting, so the
 * request always matches the words the person saw. Null when no catalog has
 * that line for that id (the server then gets the short line alone).
 */
export function suggestionTurnFor(id: string, label: string): DaptiSuggestionTurn | null {
  if (!(DAPTI_SUGGESTION_IDS as readonly string[]).includes(id)) return null;
  for (const locale of LOCALES) {
    const s = daptiSuggestion({ id: id as DaptiSuggestionId, locale });
    if (s && s.label === label) return { id: id as DaptiSuggestionId, locale };
  }
  return null;
}
