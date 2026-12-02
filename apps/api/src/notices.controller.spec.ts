/**
 * One-time notices through the REAL controller on in-memory SQLite, with the
 * local auth provider resolving real member rows (the announcements' harness).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { createDb, migrate, seed, sql, type Db } from '@quill/db';
import { NoticesController, noticeStateId } from './notices.controller';
import { AuthService } from './auth.service';
import { LocalAuthProvider, type ReqLike } from './auth.provider';

let db: Db;
let auth: AuthService;

const asOwner = (): ReqLike => ({ headers: {} });
const asMember = (account: string, member: string): ReqLike => ({
  headers: { 'x-quill-account': account, 'x-quill-member': member },
});

async function addAccount(): Promise<string> {
  const id = randomUUID();
  await db.run(
    sql`INSERT INTO account (id, code, name, created_at) VALUES (${id}, ${`a${id.slice(0, 7)}`}, ${'Other'}, ${Date.now()})`,
  );
  return id;
}

async function addMember(account: string, email: string, externalId: string | null): Promise<string> {
  const id = randomUUID();
  await db.run(
    sql`INSERT INTO member (id, account_id, external_id, display_name, email, role, status, created_at)
        VALUES (${id}, ${account}, ${externalId}, ${'Mate'}, ${email}, ${'member'}, ${'active'}, ${Date.now()})`,
  );
  return id;
}

beforeEach(async () => {
  db = await createDb('file::memory:');
  await migrate(db);
  await seed(db);
  const provider = new LocalAuthProvider(db, {
    NODE_ENV: 'test',
    DEV_LOGIN_EMAIL: undefined,
    AUTH_LOCAL_STRICT: undefined,
    SEED_DEMO_FORM: false,
    ONBOARDING_WIZARD: false,
  });
  auth = new AuthService(db, provider);
});

afterEach(async () => {
  await db.close();
});

describe('GET + POST /v1/me/notices/:id', () => {
  it('is unseen until the person is shown it, then seen for good', async () => {
    const c = new NoticesController(db, auth);
    expect(await c.state(asOwner(), 'dapti-memory')).toEqual({ seen: false });
    expect(await c.seen(asOwner(), 'dapti-memory')).toEqual({ ok: true });
    expect(await c.state(asOwner(), 'dapti-memory')).toEqual({ seen: true });
    // A second report keeps the first moment.
    const [first] = await db.all<{ seen_at: number | string }>(sql`SELECT seen_at FROM announcement_state`);
    await c.seen(asOwner(), 'dapti-memory');
    const rows = await db.all<{ announcement_id: string; seen_at: number | string }>(
      sql`SELECT announcement_id, seen_at FROM announcement_state`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.announcement_id).toBe(noticeStateId('dapti-memory'));
    expect(Number(rows[0]!.seen_at)).toBe(Number(first!.seen_at));
  });

  it('follows the person into another workspace', async () => {
    const a1 = await addAccount();
    const a2 = await addAccount();
    const m1 = await addMember(a1, 'ana@example.com', 'iam-user-ana');
    const m2 = await addMember(a2, 'ana@example.com', 'iam-user-ana');
    const other = await addMember(a2, 'leo@example.com', 'iam-user-leo');
    const c = new NoticesController(db, auth);
    await c.seen(asMember(a1, m1), 'dapti-memory');
    expect(await c.state(asMember(a2, m2), 'dapti-memory')).toEqual({ seen: true });
    expect(await c.state(asMember(a2, other), 'dapti-memory')).toEqual({ seen: false });
  });

  it('knows only its own notices', async () => {
    const c = new NoticesController(db, auth);
    await expect(c.state(asOwner(), 'integrations-2026-11')).rejects.toBeInstanceOf(NotFoundException);
    await expect(c.seen(asOwner(), 'anything')).rejects.toBeInstanceOf(NotFoundException);
    expect(await db.all(sql`SELECT * FROM announcement_state`)).toHaveLength(0);
  });

  it('refuses an API key or an MCP connection', async () => {
    for (const via of ['api_key', 'mcp_connection'] as const) {
      const agentAuth = {
        resolveHost: async (req: ReqLike) => ({ ...(await auth.resolveHost(req)), via }),
      } as unknown as AuthService;
      const c = new NoticesController(db, agentAuth);
      await expect(c.state(asOwner(), 'dapti-memory')).rejects.toBeInstanceOf(ForbiddenException);
      await expect(c.seen(asOwner(), 'dapti-memory')).rejects.toBeInstanceOf(ForbiddenException);
    }
  });
});
