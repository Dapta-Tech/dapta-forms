/**
 * PERSONA CONTEXT: the response a person sent to one of the deployment's own
 * campaign forms (the character guides and their communities) before they
 * signed up, read back for their onboarding.
 *
 * This is the one read in the product that crosses tenants on purpose: the
 * person is a member of THEIR workspace, the forms belong to the deployment's
 * marketing workspace. So it is fenced three ways, and none of them may be
 * dropped:
 *
 *   1. Only the forms in `scope.formIds` (a deployment setting, never "every
 *      form of a workspace"), and only when they belong to `scope.accountCode`
 *      when one is given. An empty list reads nothing.
 *   2. Only completed responses since `scope.since` (90 days, by the caller).
 *   3. Only a response whose `email` answer IS the signed-in person's own: a
 *      response id is a hint (`account.attribution.responseId`), and the email
 *      check is what makes it safe to use. The caller compares, see
 *      `sameEmail`.
 *
 * Cost: every query is bounded by `form_id IN (...)` and `completed_at >=`,
 * which `submission_form_completed_idx (form_id, completed_at)` serves; the
 * email is then compared on that small window only.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { Db } from './client';
import { parseJsonColumn } from './forms';

/** Where the read may look. */
export interface PersonaScope {
  /** The campaign forms, by `form.id`. Empty: nothing is read. */
  formIds: readonly string[];
  /** When set, a listed form must also belong to the account with this `account.code`. */
  accountCode?: string | null;
  /** Epoch ms: older completions are ignored. */
  since: number;
}

/** One campaign response, with the live config of its form (to read its redirect). */
export interface PersonaResponseRow {
  id: string;
  formId: string;
  data: Record<string, unknown>;
  completedAt: number;
  formConfig: unknown;
}

/** Emails compare trimmed and lowercased. Anything that is not a non-empty string matches nothing. */
export function sameEmail(a: unknown, b: unknown): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = a.trim().toLowerCase();
  return x !== '' && x === b.trim().toLowerCase();
}

/** The `email` answer, lowercased, as SQL. */
function emailAnswer(db: Db): SQL {
  return db.dialect === 'postgres' ? sql`lower(s.data ->> 'email')` : sql`lower(json_extract(s.data, '$.email'))`;
}

function scoped(scope: PersonaScope): SQL {
  const ids = sql.join(
    scope.formIds.map((id) => sql`${id}`),
    sql`, `,
  );
  const account = scope.accountCode ? sql` AND a.code = ${scope.accountCode}` : sql``;
  return sql`FROM submission s
    JOIN form f ON f.id = s.form_id
    JOIN account a ON a.id = f.account_id${account}
    WHERE s.form_id IN (${ids})
      AND s.completed_at IS NOT NULL
      AND s.completed_at >= ${scope.since}`;
}

function mapRow(r: Record<string, unknown>): PersonaResponseRow {
  const data = parseJsonColumn<unknown>(r.data, {});
  return {
    id: String(r.id),
    formId: String(r.form_id),
    data: data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {},
    completedAt: Number(r.completed_at),
    formConfig: parseJsonColumn<unknown>(r.config, null),
  };
}

/**
 * The campaign response with this id, inside the scope, or null. The caller
 * must still check its email (`sameEmail`) before using a word of it.
 */
export async function personaResponseById(db: Db, scope: PersonaScope, responseId: string): Promise<PersonaResponseRow | null> {
  if (scope.formIds.length === 0 || !responseId) return null;
  const row = await db.get<Record<string, unknown>>(
    sql`SELECT s.id, s.form_id, s.data, s.completed_at, f.config ${scoped(scope)} AND s.id = ${responseId} LIMIT 1`,
  );
  return row ? mapRow(row) : null;
}

/** The newest campaign response inside the scope whose `email` answer is `email`, or null. */
export async function latestPersonaResponseByEmail(db: Db, scope: PersonaScope, email: string): Promise<PersonaResponseRow | null> {
  const wanted = email.trim().toLowerCase();
  if (scope.formIds.length === 0 || !wanted) return null;
  const row = await db.get<Record<string, unknown>>(
    sql`SELECT s.id, s.form_id, s.data, s.completed_at, f.config ${scoped(scope)}
          AND ${emailAnswer(db)} = ${wanted}
        ORDER BY s.completed_at DESC, s.id ASC
        LIMIT 1`,
  );
  return row ? mapRow(row) : null;
}

/** The response id the account's first-touch attribution carries (`?resp=`), or null. */
export async function accountResponseIdHint(db: Db, accountId: string): Promise<string | null> {
  const row = await db.get<{ attribution: unknown }>(sql`SELECT attribution FROM account WHERE id = ${accountId}`);
  const blob = parseJsonColumn<unknown>(row?.attribution, null);
  const id = blob && typeof blob === 'object' ? (blob as { responseId?: unknown }).responseId : undefined;
  return typeof id === 'string' && id ? id : null;
}

/** The email of a member row (what the identity token carried at their sign-in), or null. */
export async function memberEmail(db: Db, accountId: string, memberId: string): Promise<string | null> {
  const row = await db.get<{ email: string | null }>(
    sql`SELECT email FROM member WHERE id = ${memberId} AND account_id = ${accountId}`,
  );
  return typeof row?.email === 'string' && row.email.trim() ? row.email.trim() : null;
}
