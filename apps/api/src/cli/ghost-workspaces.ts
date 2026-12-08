/**
 * Ghost workspaces: projected accounts whose upstream workspace the identity
 * service this database now answers to does not know (404).
 *
 * How they happen: a deployment pointed at one identity service projects the
 * workspaces people open into local accounts; pointed at another one later,
 * every account projected before is unknown upstream, but still matched by
 * the staff search (by name, member email or form name), still listed for the
 * people who held rows there, and entering one fails (and Dapti with it).
 *
 *   pnpm --filter @quill/api ghosts:workspaces            # dry run: list, change nothing
 *   pnpm --filter @quill/api ghosts:workspaces --apply --env dev
 *
 * Reads `DATABASE_URL`, `IAM_BASE_URL` and `IAM_API_KEY` (sent as `x-api-key`)
 * or `IAM_BEARER` (a staff person's session token, sent as a bearer). Every
 * candidate is read with `GET {IAM_BASE_URL}/workspace/{id}`:
 *
 *   - 200: exists, left alone;
 *   - 404: a ghost;
 *   - 401/403: the credential is not accepted there: the run stops, because
 *     nothing it would conclude could be trusted;
 *   - anything else (5xx, a timeout): unknown, listed apart, never changed.
 *
 * Candidates are accounts the projection confirmed at least once
 * (`synced_at`) under an upstream workspace id: never a local-only account
 * (no id, or a `local:`/`dev:`/`legacy:` one), and never a pre-0015 row that
 * still carries an upstream ACCOUNT id (it has no `synced_at`; its owner's
 * next login rebinds it, see `rebindLegacyAccount`).
 *
 * Dry run (the default) prints the ghosts as CSV on stdout (a summary goes to
 * stderr) and writes nothing. `--apply` parks each ghost the way the codebase
 * already parks an account that is not a live workspace (`rebindLegacyAccount`):
 * `external_id` becomes `legacy:ghost:<workspace id>` (so no surface treats it
 * as an upstream workspace again: search, staff entry, Dapti, MCP), its member
 * rows are set `disabled` (it leaves everyone's list) and their API keys are
 * revoked with them (a key follows its member). Nothing is deleted; forms,
 * responses and every other row stay as they are. The account table has no
 * status column, so this is the soft status the schema has.
 *
 * `--apply` refuses to run unless `--env dev` is passed, the identity service
 * is a development host (a `.dev` domain, or a local one), the database URL
 * is a development one (local, or naming `dev`) and does not name
 * production, and at least one candidate answered 200 (proof
 * the URL and credential reach the right identity service: pointed at the
 * wrong one, every account would read as a ghost).
 */
import { pathToFileURL } from 'node:url';
import { createDb, revokeKeysOfInactiveMembersSql, runAtomically, sql, type Db } from '@quill/db';
import { upstreamWorkspaceIdOf } from '../staff';

/** A projected account, as a candidate. */
export interface GhostCandidate {
  accountId: string;
  name: string;
  accountCode: string;
  workspaceId: string;
  /** Active real members (staff grants excluded), as the switcher counts them. */
  memberCount: number;
  formCount: number;
  createdAt: number;
}

export type GhostProbe = 'exists' | 'gone' | 'denied' | 'error';

export interface GhostScan {
  ghosts: GhostCandidate[];
  /** Candidates the identity service could not answer for: never changed. */
  unknown: GhostCandidate[];
  /** How many candidates answered 200. */
  existing: number;
  /** How many candidates were read. */
  checked: number;
}

export interface GhostArgs {
  apply: boolean;
  env: string | null;
  concurrency: number;
}

export class GhostScriptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GhostScriptError';
  }
}

/** The command line, strictly: an unknown flag is refused rather than ignored. */
export function parseGhostArgs(argv: readonly string[]): GhostArgs {
  const out: GhostArgs = { apply: false, env: null, concurrency: 8 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--') continue;
    if (a === '--apply') out.apply = true;
    else if (a === '--env') out.env = argv[++i] ?? '';
    else if (a.startsWith('--env=')) out.env = a.slice('--env='.length);
    else if (a === '--concurrency') out.concurrency = Number(argv[++i]);
    else if (a.startsWith('--concurrency=')) out.concurrency = Number(a.slice('--concurrency='.length));
    else throw new GhostScriptError(`unknown argument: ${a}`);
  }
  if (!Number.isInteger(out.concurrency) || out.concurrency < 1 || out.concurrency > 32) {
    throw new GhostScriptError('--concurrency must be an integer from 1 to 32');
  }
  return out;
}

/** A host a development identity service runs on: a `.dev` domain, or a local one. */
export function isDevIdentityHost(baseUrl: string): boolean {
  let host: string;
  try {
    host = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return false;
  }
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '[::1]' ||
    host.endsWith('.localhost') ||
    host.endsWith('.test') ||
    host.endsWith('.dev')
  );
}

/** The database URL names production (a `prd`/`prod`/`production` token anywhere in it). */
export function looksLikeProductionDatabase(databaseUrl: string): boolean {
  return /(^|[^a-z0-9])(prd|prod|production)([^a-z0-9]|$)/i.test(databaseUrl);
}

/**
 * The database URL is positively a development one: a local SQLite file, a
 * Postgres on a local host, or a URL that names `dev`/`development` (host or
 * database). An allowlist, like the identity host's: a production URL that
 * happens not to say `prd` is still refused.
 */
export function looksLikeDevDatabase(databaseUrl: string): boolean {
  if (!/^postgres(ql)?:\/\//i.test(databaseUrl)) return databaseUrl.trim() !== '';
  if (/(^|[^a-z0-9])(dev|development)([^a-z0-9]|$)/i.test(databaseUrl)) return true;
  let host: string;
  try {
    host = new URL(databaseUrl).hostname.toLowerCase();
  } catch {
    return false;
  }
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '[::1]' ||
    host.endsWith('.localhost') ||
    host.endsWith('.test')
  );
}

/**
 * The guard `--apply` must pass BEFORE anything is read. A dry run reads
 * only, so it is allowed anywhere.
 */
export function assertApplyAllowed(args: GhostArgs, env: { iamBaseUrl: string; databaseUrl: string }): void {
  if (!args.apply) return;
  if (args.env !== 'dev') {
    throw new GhostScriptError('--apply only runs with an explicit --env dev');
  }
  if (!isDevIdentityHost(env.iamBaseUrl)) {
    throw new GhostScriptError('--apply refused: IAM_BASE_URL is not a development identity service (a .dev or local host)');
  }
  if (looksLikeProductionDatabase(env.databaseUrl)) {
    throw new GhostScriptError('--apply refused: DATABASE_URL names a production database');
  }
  if (!looksLikeDevDatabase(env.databaseUrl)) {
    throw new GhostScriptError(
      '--apply refused: DATABASE_URL is not a development database (a local one, or one whose URL names dev)',
    );
  }
}

/** Every account the projection confirmed under an upstream workspace id, oldest first. */
export async function listGhostCandidates(db: Db): Promise<GhostCandidate[]> {
  const rows = await db.all<{
    id: string;
    name: string;
    code: string;
    external_id: string | null;
    created_at: number | string;
    member_count: number | string;
    form_count: number | string;
  }>(
    sql`SELECT a.id, a.name, a.code, a.external_id, a.created_at,
               (SELECT COUNT(*) FROM member m
                 WHERE m.account_id = a.id AND m.status = 'active' AND m.access_grant IS NULL) AS member_count,
               (SELECT COUNT(*) FROM form f WHERE f.account_id = a.id) AS form_count
        FROM account a
        WHERE a.external_id IS NOT NULL AND a.synced_at IS NOT NULL
        ORDER BY a.created_at ASC, a.id ASC`,
  );
  const out: GhostCandidate[] = [];
  for (const r of rows) {
    const workspaceId = upstreamWorkspaceIdOf(r.external_id);
    if (!workspaceId) continue;
    out.push({
      accountId: r.id,
      name: r.name,
      accountCode: r.code,
      workspaceId,
      memberCount: Number(r.member_count ?? 0),
      formCount: Number(r.form_count ?? 0),
      createdAt: Number(r.created_at),
    });
  }
  return out;
}

export interface IdentityProbeOptions {
  baseUrl: string;
  apiKey?: string | null;
  bearer?: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** `GET {base}/workspace/{id}`, as one verdict. Never throws. */
export function identityProbe(opts: IdentityProbeOptions): (workspaceId: string) => Promise<GhostProbe> {
  const base = opts.baseUrl.replace(/\/+$/, '');
  const fetchImpl = opts.fetchImpl ?? fetch;
  const headers: Record<string, string> = { accept: 'application/json' };
  if (opts.apiKey) headers['x-api-key'] = opts.apiKey;
  if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
  return async (workspaceId) => {
    let res: Response;
    try {
      res = await fetchImpl(`${base}/workspace/${encodeURIComponent(workspaceId)}`, {
        headers,
        signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
      });
    } catch {
      return 'error';
    }
    await res.body?.cancel().catch(() => undefined);
    if (res.status === 404) return 'gone';
    if (res.status === 401 || res.status === 403) return 'denied';
    if (res.ok) return 'exists';
    return 'error';
  };
}

/**
 * Read every candidate upstream (`concurrency` at a time) and sort them. A
 * single 401/403 stops the scan: the credential is not accepted, so a 404
 * elsewhere could not be trusted either.
 */
export async function scanGhosts(
  candidates: readonly GhostCandidate[],
  probe: (workspaceId: string) => Promise<GhostProbe>,
  opts: { concurrency?: number } = {},
): Promise<GhostScan> {
  const verdicts = new Array<GhostProbe>(candidates.length);
  let next = 0;
  let denied = false;
  const worker = async () => {
    while (!denied && next < candidates.length) {
      const i = next++;
      const verdict = await probe(candidates[i]!.workspaceId);
      verdicts[i] = verdict;
      if (verdict === 'denied') denied = true;
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 8) }, worker));
  if (denied) {
    throw new GhostScriptError(
      'the identity service refused the credential (401/403); set IAM_API_KEY or IAM_BEARER to one it accepts for GET /workspace/{id}',
    );
  }
  const scan: GhostScan = { ghosts: [], unknown: [], existing: 0, checked: candidates.length };
  candidates.forEach((c, i) => {
    const v = verdicts[i];
    if (v === 'gone') scan.ghosts.push(c);
    else if (v === 'exists') scan.existing += 1;
    else scan.unknown.push(c);
  });
  return scan;
}

/** `external_id` a parked ghost carries: a `legacy:` id, which nothing treats as an upstream workspace. */
export function parkedExternalId(workspaceId: string): string {
  return `legacy:ghost:${workspaceId}`;
}

/**
 * One CSV field, quoted when it needs to be. A text field that a spreadsheet
 * would read as a formula (an account name is whatever its owner typed) is
 * prefixed with `'`, so opening the list never runs it.
 */
function csvField(v: string | number): string {
  let s = String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function ghostsToCsv(ghosts: readonly GhostCandidate[]): string {
  const header = ['account_id', 'name', 'account_code', 'workspace_id', 'member_count', 'form_count', 'created_at'];
  const lines = [header.join(',')];
  for (const g of ghosts) {
    lines.push(
      [g.accountId, g.name, g.accountCode, g.workspaceId, g.memberCount, g.formCount, new Date(g.createdAt).toISOString()]
        .map(csvField)
        .join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Park every ghost (see the file docblock). Each one in its own transaction,
 * and only while its `external_id` is still the workspace id that read as a
 * ghost: a row that changed since the scan is left alone. One that cannot be
 * parked (its `legacy:ghost:` id already taken by an earlier park of the same
 * workspace) is reported through `onFailure` and skipped, never the end of
 * the run. Returns the ids parked.
 */
export async function parkGhosts(
  db: Db,
  ghosts: readonly GhostCandidate[],
  now: number = Date.now(),
  onFailure: (ghost: GhostCandidate, err: unknown) => void = () => {},
): Promise<string[]> {
  const parked: string[] = [];
  for (const g of ghosts) {
    const target = parkedExternalId(g.workspaceId);
    try {
      await runAtomically(db, [
        sql`UPDATE account SET external_id = ${target}
            WHERE id = ${g.accountId} AND external_id = ${g.workspaceId}`,
        sql`UPDATE member SET status = 'disabled'
            WHERE account_id = ${g.accountId} AND status IN ('active', 'invited')
              AND EXISTS (SELECT 1 FROM account a WHERE a.id = ${g.accountId} AND a.external_id = ${target})`,
        revokeKeysOfInactiveMembersSql(g.accountId, now),
      ]);
    } catch (err) {
      onFailure(g, err);
      continue;
    }
    const row = await db.get<{ external_id: string | null }>(
      sql`SELECT external_id FROM account WHERE id = ${g.accountId} LIMIT 1`,
    );
    if (row?.external_id === target) parked.push(g.accountId);
  }
  return parked;
}

export interface GhostRunIo {
  out: (text: string) => void;
  err: (text: string) => void;
}

/** The whole run, minus process wiring (so a spec can drive it). */
export async function runGhostWorkspaces(
  db: Db,
  args: GhostArgs,
  env: { iamBaseUrl: string; databaseUrl: string },
  probe: (workspaceId: string) => Promise<GhostProbe>,
  io: GhostRunIo,
): Promise<{ scan: GhostScan; parked: string[] }> {
  assertApplyAllowed(args, env);
  const candidates = await listGhostCandidates(db);
  const scan = await scanGhosts(candidates, probe, { concurrency: args.concurrency });
  io.err(
    `[ghosts] checked ${scan.checked} projected accounts: ${scan.existing} exist upstream, ` +
      `${scan.ghosts.length} unknown upstream (404), ${scan.unknown.length} could not be checked\n`,
  );
  for (const u of scan.unknown) io.err(`[ghosts] not checked (left alone): ${u.accountId} ${u.workspaceId}\n`);
  io.out(ghostsToCsv(scan.ghosts));
  if (!args.apply) {
    io.err('[ghosts] dry run: nothing changed. Re-run with --apply --env dev to park them.\n');
    return { scan, parked: [] };
  }
  if (scan.existing === 0 && scan.ghosts.length > 0) {
    throw new GhostScriptError(
      '--apply refused: no projected account exists upstream, so IAM_BASE_URL is probably the wrong identity service',
    );
  }
  const parked = await parkGhosts(db, scan.ghosts, Date.now(), (g, err) =>
    io.err(
      `[ghosts] could not park (left alone): ${g.accountId} ${g.workspaceId}: ${err instanceof Error ? err.message : String(err)}\n`,
    ),
  );
  io.err(`[ghosts] parked ${parked.length} of ${scan.ghosts.length} ghost accounts (forms and responses untouched)\n`);
  return { scan, parked };
}

async function main(): Promise<void> {
  const args = parseGhostArgs(process.argv.slice(2));
  const databaseUrl = process.env.DATABASE_URL ?? '';
  const iamBaseUrl = process.env.IAM_BASE_URL ?? '';
  const apiKey = process.env.IAM_API_KEY || null;
  const bearer = process.env.IAM_BEARER || null;
  if (!databaseUrl) throw new GhostScriptError('DATABASE_URL is required');
  if (!iamBaseUrl) throw new GhostScriptError('IAM_BASE_URL is required');
  if (!apiKey && !bearer) throw new GhostScriptError('IAM_API_KEY or IAM_BEARER is required');
  // Refused before the database is even opened.
  assertApplyAllowed(args, { iamBaseUrl, databaseUrl });
  const db = await createDb(databaseUrl);
  try {
    await runGhostWorkspaces(db, args, { iamBaseUrl, databaseUrl }, identityProbe({ baseUrl: iamBaseUrl, apiKey, bearer }), {
      out: (t) => process.stdout.write(t),
      err: (t) => process.stderr.write(t),
    });
  } finally {
    await db.close?.();
  }
}

const invokedDirectly = (() => {
  try {
    return !!process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
  } catch {
    return false;
  }
})();

if (invokedDirectly) {
  main().catch((err: unknown) => {
    process.stderr.write(`[ghosts] ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
