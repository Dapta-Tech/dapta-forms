/**
 * Whether the form open in the builder is still the one the server holds.
 *
 * The editor learns the row's stamp from its own writes only. When the form
 * changes somewhere else (another tab, a teammate, Dapti), the builder reads
 * it again on focus, on becoming visible and on a timer, and this decides what
 * that read means for the screen:
 *
 * - `none`: the stamp did not move (or the read failed). Nothing to do.
 * - `adopt-stamp`: the stamp moved but the content is what this editor last
 *   saved (its own slug rename, a Connect mapping, a brand kit with nothing
 *   visible). Take the stamp quietly so the next save is not refused.
 * - `load`: someone else changed the content and this editor has no unsaved
 *   edits. Put the new version on screen.
 * - `conflict`: someone else changed the content while this editor has edits
 *   the server does not hold yet. Only a person can pick, so show the banner
 *   now instead of after the next save is refused.
 */
import { sameSavedContent, type SavedContent } from './stale-save';

export type FreshnessDecision = 'none' | 'adopt-stamp' | 'load' | 'conflict';

export interface FreshnessLocal {
  /** The row's stamp as this editor last saw it. */
  stamp: number | undefined;
  /** What this editor last got the server to hold (its canonical copy). */
  lastSaved: SavedContent;
  /** Edits on screen that the server does not hold. */
  dirty: boolean;
}

export interface FreshnessServer {
  updatedAt: number;
  saved: SavedContent;
}

export function decideFreshness(
  local: FreshnessLocal,
  server: FreshnessServer | null,
): FreshnessDecision {
  if (!server) return 'none';
  if (local.stamp != null && server.updatedAt <= local.stamp) return 'none';
  if (sameSavedContent(server.saved, local.lastSaved)) return 'adopt-stamp';
  return local.dirty ? 'conflict' : 'load';
}
