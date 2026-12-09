/**
 * Which of the home's small cards (the agents card, the running announcement)
 * a person closed, per workspace, kept in a cookie so the server knows it.
 *
 * The cards used to read their close state from `localStorage` after the first
 * paint, so the home painted without them and then pushed the greeting up when
 * they appeared. Read on the server, they are in the first HTML, where they stay.
 * `localStorage` is still read once on the client, for a close stored before the
 * cookie existed; that close is then copied into the cookie.
 */

/** The cookie for one workspace. */
export function homeCardsCookie(accountId: string): string {
  return `dforms_home_cards_${accountId.replace(/[^A-Za-z0-9_-]/g, '_')}`;
}

/** At most this many closed cards are kept: old announcements fall out first. */
const MAX_KEYS = 12;
const SEP = '~';

export function parseHomeCards(value: string | undefined | null): string[] {
  if (!value) return [];
  let raw: string;
  try {
    raw = decodeURIComponent(value);
  } catch {
    return [];
  }
  return raw.split(SEP).filter(Boolean).slice(-MAX_KEYS);
}

export function formatHomeCards(keys: Iterable<string>): string {
  return encodeURIComponent([...new Set(keys)].slice(-MAX_KEYS).join(SEP));
}

/** Two years, as long as the referral browser id. */
export const HOME_CARDS_MAX_AGE = 60 * 60 * 24 * 365 * 2;
