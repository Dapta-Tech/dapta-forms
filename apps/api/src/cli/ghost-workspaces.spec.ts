/**
 * The ghost-workspace cleanup's decision logic, against a fake identity
 * service: which accounts are candidates, what each answer means, what the
 * dry run and `--apply` write (and never write), and every refusal of
 * `--apply`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDb, migrate, sql, type Db } from '@quill/db';
import {
  assertApplyAllowed,
  GhostScriptError,
  ghostsToCsv,
  identityProbe,
  isDevIdentityHost,
  listGhostCandidates,
  looksLikeDevDatabase,
  looksLikeProductionDatabase,
  parkedExternalId,
  parseGhostArgs,
  runGhostWorkspaces,
  scanGhosts,
  type GhostArgs,
  type GhostProbe,
} from './ghost-workspaces';

const DEV_ENV = { iamBaseUrl: 'https://iam.example.dev/iam', databaseUrl: 'postgres://db-dev.internal:5432/forms' };
const DRY: GhostArgs = { apply: false, env: null, concurrency: 4 };
const APPLY: GhostArgs = { apply: true, env: 'dev', concurrency: 4 };

let db: Db;

async function account(id: string, externalId: string | null, opts: { synced?: boolean; name?: string; createdAt?: number } = {}) {
  await db.run(
    sql`INSERT INTO account (id, code, name, external_id, synced_at, created_at)
        VALUES (${id}, ${`c-${id}`}, ${opts.name ?? id}, ${externalId}, ${opts.synced === false ? null : 1}, ${opts.createdAt ?? 1_700_000_000_000})`,
  );
}

async function member(id: string, accountId: string, opts: { status?: string; grant?: boolean } = {}) {
  await db.run(
    sql`INSERT INTO member (id, account_id, external_id, email, role, status, access_grant, created_at)
        VALUES (${id}, ${accountId}, ${`sub-${id}`}, ${`${id}@example.com`}, 'admin', ${opts.status ?? 'active'},
          ${opts.grant ? 'staff' : null}, 1)`,
  );
}

async function form(id: string, accountId: string) {
  await db.run(
    sql`INSERT INTO form (id, account_id, name, slug, config, created_at, updated_at)
        VALUES (${id}, ${accountId}, ${id}, ${id}, '{}', 1, 1)`,
  );
}

/** A fake identity service: these workspace ids exist; `codes` overrides the answer for one id. */
function fakeIdentity(existing: string[], codes: Record<string, number> = {}) {
  const seen: Array<{ path: string; headers: Record<string, string> }> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    seen.push({ path: url.pathname, headers: (init?.headers ?? {}) as Record<string, string> });
    const id = decodeURIComponent(url.pathname.split('/').pop() ?? '');
    if (codes[id]) return new Response('x', { status: codes[id] });
    return existing.includes(id)
      ? new Response(JSON.stringify({ id, name: id, is_active: true }), { status: 200 })
      : new Response('not found', { status: 404 });
  };
  return { seen, probe: identityProbe({ baseUrl: 'https://iam.example.dev/iam/', apiKey: 'k', fetchImpl }) };
}

function captureIo() {
  const io = { stdout: '', stderr: '' };
  return { io, sink: { out: (t: string) => (io.stdout += t), err: (t: string) => (io.stderr += t) } };
}

beforeEach(async () => {
  db = await createDb('file::memory:');
  await migrate(db);
});

afterEach(async () => {
  await db.close?.();
});

describe('parseGhostArgs', () => {
  it('defaults to a dry run and reads --apply, --env and --concurrency', () => {
    expect(parseGhostArgs([])).toEqual({ apply: false, env: null, concurrency: 8 });
    expect(parseGhostArgs(['--', '--apply', '--env', 'dev', '--concurrency=3'])).toEqual({ apply: true, env: 'dev', concurrency: 3 });
    expect(parseGhostArgs(['--env=dev'])).toMatchObject({ env: 'dev', apply: false });
  });

  it('refuses an unknown flag or a silly concurrency instead of guessing', () => {
    expect(() => parseGhostArgs(['--aply'])).toThrow(GhostScriptError);
    expect(() => parseGhostArgs(['--concurrency', '0'])).toThrow(GhostScriptError);
    expect(() => parseGhostArgs(['--concurrency', 'x'])).toThrow(GhostScriptError);
  });
});

describe('the --apply guard', () => {
  it('lets a dry run through anywhere: it only reads', () => {
    expect(() => assertApplyAllowed(DRY, { iamBaseUrl: 'https://iam.example.com', databaseUrl: 'postgres://prod-db/x' })).not.toThrow();
  });

  it('needs --env dev, a development identity service and a database that does not name production', () => {
    expect(() => assertApplyAllowed({ ...APPLY, env: null }, DEV_ENV)).toThrow(/--env dev/);
    expect(() => assertApplyAllowed({ ...APPLY, env: 'prd' }, DEV_ENV)).toThrow(/--env dev/);
    expect(() => assertApplyAllowed(APPLY, { ...DEV_ENV, iamBaseUrl: 'https://iam.example.com/iam' })).toThrow(/development identity service/);
    expect(() => assertApplyAllowed(APPLY, { ...DEV_ENV, databaseUrl: 'postgres://forms-prd.internal/forms' })).toThrow(/production/);
    // Not saying `prd` is not enough: the database must positively be a development one.
    expect(() => assertApplyAllowed(APPLY, { ...DEV_ENV, databaseUrl: 'postgres://forms-db.internal:5432/forms' })).toThrow(
      /not a development database/,
    );
    expect(() => assertApplyAllowed(APPLY, DEV_ENV)).not.toThrow();
  });

  it('judges hosts and database urls strictly', () => {
    expect(isDevIdentityHost('https://iam.example.dev/iam')).toBe(true);
    expect(isDevIdentityHost('http://localhost:4100')).toBe(true);
    expect(isDevIdentityHost('https://iam.test')).toBe(true);
    expect(isDevIdentityHost('https://iam.example.dev.attacker.com')).toBe(false);
    expect(isDevIdentityHost('https://dev.example.com')).toBe(false);
    expect(isDevIdentityHost('not a url')).toBe(false);
    expect(looksLikeProductionDatabase('postgres://host/forms_prod')).toBe(true);
    expect(looksLikeProductionDatabase('postgres://prd-host/forms')).toBe(true);
    expect(looksLikeProductionDatabase('postgres://product-db/forms')).toBe(false);
    expect(looksLikeProductionDatabase('postgres://dev-host/forms')).toBe(false);
    expect(looksLikeDevDatabase('postgres://u:p@localhost:5433/quill')).toBe(true);
    expect(looksLikeDevDatabase('postgres://db.internal/forms_dev')).toBe(true);
    expect(looksLikeDevDatabase('file:./.data/dev.db')).toBe(true);
    expect(looksLikeDevDatabase('postgres://db.internal/forms')).toBe(false);
    expect(looksLikeDevDatabase('postgres://devices-db.internal/forms')).toBe(false);
  });

  it('refuses --apply before reading anything', async () => {
    const { seen, probe } = fakeIdentity([]);
    const { sink } = captureIo();
    await account('a1', 'ws-1');
    await expect(runGhostWorkspaces(db, { ...APPLY, env: null }, DEV_ENV, probe, sink)).rejects.toThrow(GhostScriptError);
    expect(seen).toEqual([]);
  });
});

describe('candidates', () => {
  it('are confirmed accounts under an upstream workspace id only, with their counts', async () => {
    await account('live', 'ws-live', { createdAt: 2 });
    await account('ghost', 'ws-ghost', { createdAt: 1 });
    await account('local', 'local:x');
    await account('dev', 'dev:x');
    await account('parked', 'legacy:ws-old');
    await account('none', null);
    await account('pre0015', 'acc-upstream-account', { synced: false });
    await member('m1', 'ghost');
    await member('m2', 'ghost', { status: 'disabled' });
    await member('m3', 'ghost', { grant: true });
    await form('f1', 'ghost');
    await form('f2', 'ghost');
    const c = await listGhostCandidates(db);
    expect(c.map((x) => x.accountId)).toEqual(['ghost', 'live']);
    expect(c[0]).toMatchObject({ workspaceId: 'ws-ghost', memberCount: 1, formCount: 2, accountCode: 'c-ghost' });
  });
});

describe('scanGhosts', () => {
  const cands = (ids: string[]) =>
    ids.map((id) => ({ accountId: `a-${id}`, name: id, accountCode: id, workspaceId: id, memberCount: 0, formCount: 0, createdAt: 0 }));

  it('a 404 is a ghost, a 200 exists, a 5xx or network failure is left alone', async () => {
    const { probe, seen } = fakeIdentity(['ws-a'], { 'ws-c': 503 });
    const scan = await scanGhosts(cands(['ws-a', 'ws-b', 'ws-c']), probe);
    expect(scan.ghosts.map((g) => g.workspaceId)).toEqual(['ws-b']);
    expect(scan.unknown.map((g) => g.workspaceId)).toEqual(['ws-c']);
    expect(scan.existing).toBe(1);
    // One read per workspace, with the service key and no trailing double slash.
    expect(seen.map((s) => s.path).sort()).toEqual(['/iam/workspace/ws-a', '/iam/workspace/ws-b', '/iam/workspace/ws-c']);
    expect(seen[0]!.headers['x-api-key']).toBe('k');
  });

  it('stops on a 401 or 403: a credential the identity service refuses makes every 404 untrustworthy', async () => {
    for (const code of [401, 403]) {
      const { probe } = fakeIdentity([], { 'ws-b': code });
      await expect(scanGhosts(cands(['ws-a', 'ws-b', 'ws-c']), probe, { concurrency: 1 })).rejects.toThrow(/refused the credential/);
    }
  });

  it('a probe that cannot connect is an error, never a ghost', async () => {
    const probe = identityProbe({
      baseUrl: 'https://iam.example.dev',
      bearer: 't',
      fetchImpl: async () => {
        throw new TypeError('fetch failed');
      },
    });
    expect(await probe('ws-a')).toBe<GhostProbe>('error');
  });
});

describe('runGhostWorkspaces', () => {
  async function estate() {
    await account('live', 'ws-live', { name: 'Live, Inc.' });
    await account('ghost', 'ws-ghost', { name: 'Carried "over"' });
    await account('local', 'local:keep');
    await member('owner', 'ghost');
    await member('invitee', 'ghost', { status: 'invited' });
    await member('grant', 'ghost', { grant: true });
    await member('liveowner', 'live');
    await member('localowner', 'local');
    await form('f-ghost', 'ghost');
    await db.run(
      sql`INSERT INTO submission (id, form_id, session_id, data, score, started_at)
          VALUES ('s-ghost', 'f-ghost', 'sess-1', '{}', 0, 1)`,
    );
  }

  it('dry run: prints the ghosts as CSV and changes nothing', async () => {
    await estate();
    const { probe } = fakeIdentity(['ws-live']);
    const { io, sink } = captureIo();
    const res = await runGhostWorkspaces(db, DRY, DEV_ENV, probe, sink);
    expect(res.parked).toEqual([]);
    expect(io.stdout).toBe(
      'account_id,name,account_code,workspace_id,member_count,form_count,created_at\n' +
        'ghost,"Carried ""over""",c-ghost,ws-ghost,1,1,2023-11-14T22:13:20.000Z\n',
    );
    expect(io.stderr).toMatch(/dry run: nothing changed/);
    const row = await db.get<{ external_id: string }>(sql`SELECT external_id FROM account WHERE id = 'ghost'`);
    expect(row?.external_id).toBe('ws-ghost');
    const active = await db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM member WHERE account_id = 'ghost' AND status = 'active'`);
    expect(Number(active?.n)).toBe(2);
  });

  it('--apply parks only the ghosts: legacy id, members disabled, keys revoked; forms and other accounts untouched', async () => {
    await estate();
    await db.run(
      sql`INSERT INTO api_key (id, account_id, member_id, name, prefix, last4, key_hash, created_at)
          VALUES ('k-ghost', 'ghost', 'owner', 'k', 'qk_ghost', 'abcd', 'h-ghost', 1)`,
    );
    const { probe } = fakeIdentity(['ws-live']);
    const { io, sink } = captureIo();
    const res = await runGhostWorkspaces(db, APPLY, DEV_ENV, probe, sink);
    expect(res.parked).toEqual(['ghost']);
    expect(io.stderr).toMatch(/parked 1 of 1/);
    const accounts = await db.all<{ id: string; external_id: string }>(sql`SELECT id, external_id FROM account ORDER BY id`);
    expect(Object.fromEntries(accounts.map((a) => [a.id, a.external_id]))).toEqual({
      ghost: parkedExternalId('ws-ghost'),
      live: 'ws-live',
      local: 'local:keep',
    });
    const members = await db.all<{ id: string; status: string }>(sql`SELECT id, status FROM member ORDER BY id`);
    expect(Object.fromEntries(members.map((m) => [m.id, m.status]))).toEqual({
      grant: 'disabled',
      invitee: 'disabled',
      liveowner: 'active',
      localowner: 'active',
      owner: 'disabled',
    });
    const forms = await db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM form WHERE account_id = 'ghost'`);
    expect(Number(forms?.n)).toBe(1);
    const subs = await db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM submission WHERE form_id = 'f-ghost'`);
    expect(Number(subs?.n)).toBe(1);
    const key = await db.get<{ revoked_at_ms: number | null }>(sql`SELECT revoked_at_ms FROM api_key WHERE id = 'k-ghost'`);
    expect(key?.revoked_at_ms).not.toBeNull();
    // Parked once: a second run finds nothing left to park.
    const again = await runGhostWorkspaces(db, APPLY, DEV_ENV, probe, captureIo().sink);
    expect(again.scan.ghosts).toEqual([]);
  });

  it('--apply parks nothing when no account exists upstream: the URL is probably the wrong identity service', async () => {
    await estate();
    const { probe } = fakeIdentity([]);
    await expect(runGhostWorkspaces(db, APPLY, DEV_ENV, probe, captureIo().sink)).rejects.toThrow(/wrong identity service/);
    const row = await db.get<{ external_id: string }>(sql`SELECT external_id FROM account WHERE id = 'ghost'`);
    expect(row?.external_id).toBe('ws-ghost');
  });

  it('a ghost that cannot be parked is reported and skipped; the rest of the run still parks', async () => {
    await estate();
    await account('ghost2', 'ws-ghost2');
    // An earlier park of ws-ghost already holds its legacy id.
    await account('old', parkedExternalId('ws-ghost'));
    const { probe } = fakeIdentity(['ws-live']);
    const { io, sink } = captureIo();
    const res = await runGhostWorkspaces(db, APPLY, DEV_ENV, probe, sink);
    expect(res.parked).toEqual(['ghost2']);
    expect(io.stderr).toMatch(/could not park \(left alone\): ghost ws-ghost/);
    const row = await db.get<{ external_id: string }>(sql`SELECT external_id FROM account WHERE id = 'ghost'`);
    expect(row?.external_id).toBe('ws-ghost');
    const owner = await db.get<{ status: string }>(sql`SELECT status FROM member WHERE id = 'owner'`);
    expect(owner?.status).toBe('active');
  });

  it('an account that could not be checked is listed apart and never parked', async () => {
    await estate();
    const { probe } = fakeIdentity(['ws-live'], { 'ws-ghost': 502 });
    const { io, sink } = captureIo();
    const res = await runGhostWorkspaces(db, APPLY, DEV_ENV, probe, sink);
    expect(res.parked).toEqual([]);
    expect(io.stderr).toMatch(/not checked \(left alone\): ghost ws-ghost/);
  });
});

describe('ghostsToCsv', () => {
  it('quotes fields with commas, quotes or line breaks', () => {
    const csv = ghostsToCsv([
      { accountId: 'a', name: 'x,\ny', accountCode: 'c', workspaceId: 'w', memberCount: 0, formCount: 0, createdAt: 0 },
    ]);
    expect(csv.split('\n')[1]).toBe('a,"x,');
  });

  it('writes a name a spreadsheet would run as a formula with a leading quote', () => {
    const csv = ghostsToCsv([
      { accountId: 'a', name: '=HYPERLINK("x")', accountCode: 'c', workspaceId: 'w', memberCount: 0, formCount: 0, createdAt: 0 },
      { accountId: 'b', name: '@cmd', accountCode: 'c', workspaceId: 'w', memberCount: 0, formCount: 0, createdAt: 0 },
    ]);
    const lines = csv.split('\n');
    expect(lines[1]).toBe('a,"\'=HYPERLINK(""x"")",c,w,0,0,1970-01-01T00:00:00.000Z');
    expect(lines[2]).toBe("b,'@cmd,c,w,0,0,1970-01-01T00:00:00.000Z");
  });
});
