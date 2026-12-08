/**
 * `/v1/me` names the identity service's id of the workspace (`daptaWorkspaceId`),
 * which the dashboard server needs to reach services keyed by it. A workspace
 * that has none (local, dev or legacy rows) answers null, never a fake id.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, migrate, sql, type Db } from '@quill/db';
import { AdminService } from './admin.service';

let db: Db;

async function seed(accountId: string, externalId: string | null): Promise<void> {
  await db.run(
    sql`INSERT INTO account (id, code, name, created_at, external_id)
        VALUES (${accountId}, ${accountId}, ${accountId}, 1000, ${externalId})`,
  );
  await db.run(
    sql`INSERT INTO member (id, account_id, email, role, status, created_at)
        VALUES (${`m-${accountId}`}, ${accountId}, ${`${accountId}@test.local`}, 'owner', 'active', 1000)`,
  );
}

const principal = (accountId: string) =>
  ({ accountId, memberId: `m-${accountId}`, role: 'owner' }) as Parameters<AdminService['me']>[0];

beforeEach(async () => {
  db = await createDb('file::memory:');
  await migrate(db);
});

describe('AdminService.me daptaWorkspaceId', () => {
  it('is the account external id when it is an upstream workspace', async () => {
    await seed('acc-1', '3b2c0000-0000-4000-8000-000000000001');
    const me = await new AdminService(db).me(principal('acc-1'));
    expect(me?.daptaWorkspaceId).toBe('3b2c0000-0000-4000-8000-000000000001');
  });

  it.each([
    ['no external id', null],
    ['a local id', 'local:acme'],
    ['a dev id', 'dev:acme'],
    ['a legacy id', 'legacy:acme'],
  ])('is null for %s', async (_name, externalId) => {
    await seed('acc-2', externalId);
    const me = await new AdminService(db).me(principal('acc-2'));
    expect(me).not.toBeNull();
    expect(me?.daptaWorkspaceId).toBeNull();
  });
});
