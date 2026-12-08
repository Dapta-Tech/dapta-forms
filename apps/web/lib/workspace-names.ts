/**
 * Telling workspaces with the same name apart in the switcher.
 *
 * Two workspaces can carry the same name (a person's own "dapta" and the one
 * they reach by the staff grant, say), and a list that shows only names makes
 * them look like one. For every row whose name repeats among the rows on
 * screen, this picks a second line that differs: the workspace's public link
 * code when it has one, else its member count. Rows with a unique name get
 * nothing, so the common case reads exactly as before.
 */

export interface NamedWorkspaceRow {
  key: string;
  name: string;
  /** The public link code, or null when the row has none (estate search rows). */
  code: string | null;
  memberCount: number;
}

export type WorkspaceNameDetail = { kind: 'code'; code: string } | { kind: 'members'; count: number };

/** The comparison key: case and accents ignored, outer spaces trimmed. */
export function sameNameKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .trim()
    .toLowerCase();
}

/** The second line for each row whose name is shared, keyed by `row.key`. */
export function disambiguate(rows: readonly NamedWorkspaceRow[]): Map<string, WorkspaceNameDetail> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const k = sameNameKey(row.name);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const out = new Map<string, WorkspaceNameDetail>();
  for (const row of rows) {
    if ((counts.get(sameNameKey(row.name)) ?? 0) < 2) continue;
    const code = row.code?.trim();
    out.set(row.key, code ? { kind: 'code', code } : { kind: 'members', count: row.memberCount });
  }
  return out;
}
