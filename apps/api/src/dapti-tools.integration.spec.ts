/**
 * The internal tool routes over the real app (`/internal/dapti/*`): off on a
 * fork, behind the service key when on, and every call run through the MCP
 * endpoint's own `execute` as the pinned workspace's active member, or, for
 * staff judged on the scope's verified email, through a staff access grant
 * (docs/adr/0007).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { listOutbox, recordPlaybookSeen, sql, upsertSubmission } from '@quill/db';
import { PLAYBOOK_CATALOG, isPlaybookPublished } from '@quill/shared/playbooks';
import { CATALOG } from '@quill/mcp';
import { bootHarness, type Harness } from './mcp-harness';
import type { DaptiManifest } from './dapti-tools';

const KEY = 'spec-service-key-0123456789abcdefghijklmnopqrstuv';
const IAM_WORKSPACE = '00000000-0000-4000-8000-000000000002';
const IAM_USER = '00000000-0000-4000-8000-000000000001';
const OTHER_IAM_WORKSPACE = '00000000-0000-4000-8000-0000000000ff';

const LEAD = {
  version: 1,
  steps: [
    { key: 'name', type: 'name', question: 'What is your name?', required: true },
    { key: 'email', type: 'email', question: 'What is your work email?', required: true },
  ],
};

const open: Harness[] = [];
async function boot(env: Parameters<typeof bootHarness>[0] = { DAPTI_SERVICE_KEY: KEY }) {
  const h = await bootHarness(env);
  open.push(h);
  // The seeded workspace as the identity service names it, and its owner as that person.
  await h.db.run(sql`UPDATE account SET external_id = ${IAM_WORKSPACE} WHERE id = ${h.accountId}`);
  await h.db.run(sql`UPDATE member SET external_id = ${IAM_USER} WHERE id = ${h.ownerId}`);
  await h.db.run(sql`UPDATE account SET external_id = ${OTHER_IAM_WORKSPACE} WHERE id = ${h.other.accountId}`);
  return h;
}
afterAll(async () => {
  await Promise.all(open.map((h) => h.close()));
});

const scope = { iam_user_id: IAM_USER, iam_workspace_id: IAM_WORKSPACE };

function getManifest(h: Harness, headers: Record<string, string> = { 'x-dapta-service-token': KEY }) {
  return fetch(`${h.base}/internal/dapti/tools`, { headers });
}

function callTool(h: Harness, name: string, body: unknown, headers: Record<string, string> = { 'x-dapta-service-token': KEY }) {
  return fetch(`${h.base}/internal/dapti/tools/${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }>; structuredContent?: Record<string, unknown> };

describe('a fork without DAPTI_SERVICE_KEY', () => {
  it('answers 404 on both routes, as if they did not exist, whatever the request carries', async () => {
    const h = await boot({});
    const list = await getManifest(h, { 'x-dapta-service-token': KEY });
    expect(list.status).toBe(404);
    expect(await list.json()).toEqual({ message: 'Cannot GET /internal/dapti/tools', error: 'Not Found', statusCode: 404 });
    const call = await callTool(h, 'list_forms', { args: {}, scope });
    expect(call.status).toBe(404);
    expect(h.audit).toHaveLength(0);
  });

  it('treats a blank key as unset', async () => {
    const h = await boot({ DAPTI_SERVICE_KEY: '   ' });
    expect((await getManifest(h, { 'x-dapta-service-token': '   ' })).status).toBe(404);
  });
});

describe('the service key', () => {
  it('is required on both routes: missing or wrong is a 401 and runs nothing', async () => {
    const h = await boot();
    const attempts: Array<Record<string, string>> = [{}, { 'x-dapta-service-token': 'wrong' }, { 'x-dapta-service-token': `${KEY}x` }];
    for (const headers of attempts) {
      const list = await getManifest(h, headers);
      expect(list.status).toBe(401);
      expect(await list.json()).toEqual({ error: { code: 'UNAUTHORIZED', message: 'Missing or invalid service token.' } });
      const call = await callTool(h, 'create_form', { args: { name: 'Nope', config: LEAD }, scope }, headers);
      expect(call.status).toBe(401);
    }
    // A bearer of any kind is not the service key either.
    expect((await getManifest(h, { authorization: `Bearer ${KEY}` })).status).toBe(401);
    expect(h.audit).toHaveLength(0);
    expect(await h.db.get(sql`SELECT id FROM form WHERE name = 'Nope'`)).toBeUndefined();
  });
});

describe('a request that did not come from inside the cluster', () => {
  // Express matches routes ignoring case, so `/INTERNAL/...` reaches the
  // handler while a case-sensitive edge rule for `/internal` lets it through.
  it('answers 404 to any path not spelled exactly in lowercase, even with the right key', async () => {
    const h = await boot();
    for (const path of ['/INTERNAL/dapti/tools', '/Internal/Dapti/Tools', '/internal/DAPTI/tools', '/internal/dapti/TOOLS']) {
      const list = await fetch(`${h.base}${path}`, { headers: { 'x-dapta-service-token': KEY } });
      expect(list.status, path).toBe(404);
      expect(await list.json(), path).toEqual({ message: `Cannot GET ${path}`, error: 'Not Found', statusCode: 404 });
    }
    const call = await fetch(`${h.base}/INTERNAL/dapti/tools/create_form`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-dapta-service-token': KEY },
      body: JSON.stringify({ args: { name: 'Shouted', config: LEAD }, scope }),
    });
    expect(call.status).toBe(404);
    expect(h.audit).toHaveLength(0);
    expect(await h.db.get(sql`SELECT id FROM form WHERE name = 'Shouted'`)).toBeUndefined();
  });

  it('answers 404 to a request a load balancer forwarded (x-amzn-trace-id), even with the right key', async () => {
    const h = await boot();
    const traced = { 'x-dapta-service-token': KEY, 'x-amzn-trace-id': 'Root=1-67891233-abcdef012345678912345678' };
    const list = await getManifest(h, traced);
    expect(list.status).toBe(404);
    expect(await list.json()).toEqual({ message: 'Cannot GET /internal/dapti/tools', error: 'Not Found', statusCode: 404 });
    const call = await callTool(h, 'create_form', { args: { name: 'Forwarded', config: LEAD }, scope }, traced);
    expect(call.status).toBe(404);
    expect(h.audit).toHaveLength(0);
    expect(await h.db.get(sql`SELECT id FROM form WHERE name = 'Forwarded'`)).toBeUndefined();
  });

  it('still serves the exact lowercase path without that header, with a query string too', async () => {
    const h = await boot();
    expect((await getManifest(h)).status).toBe(200);
    const res = await fetch(`${h.base}/internal/dapti/tools?x=1`, { headers: { 'x-dapta-service-token': KEY } });
    expect(res.status).toBe(200);
  });
});

describe('GET /internal/dapti/tools', () => {
  it('lists exactly the catalog, each tool with its schema, annotations and class', async () => {
    const h = await boot();
    const res = await getManifest(h);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const manifest = (await res.json()) as DaptiManifest;
    expect(manifest.version).toMatch(/^[0-9a-f]{64}$/);
    expect(manifest.tools.map((t) => t.name)).toEqual(CATALOG.map((t) => t.name));
    for (const t of manifest.tools) {
      expect(t.inputSchema.type, t.name).toBe('object');
      expect(Object.keys(t.inputSchema.properties as object), t.name).toContain('workspace_id');
      expect(Object.keys(t.annotations).sort(), t.name).toEqual(['destructiveHint', 'idempotentHint', 'openWorldHint', 'readOnlyHint', 'title']);
      expect(['WRITE', 'NOT_WRITE', 'READ'], t.name).toContain(t.dapti_class);
      expect(typeof t.reads_responses, t.name).toBe('boolean');
    }
  });

  it('publishes the same descriptions and input schemas as the public MCP tools/list', async () => {
    const h = await boot();
    const manifest = (await (await getManifest(h)).json()) as DaptiManifest;
    const c = await h.connect((await h.key()).key);
    const { tools } = await c.listTools();
    const byName = new Map(tools.map((t) => [t.name, t]));
    expect([...byName.keys()].sort()).toEqual(manifest.tools.map((t) => t.name).sort());
    for (const t of manifest.tools) {
      const pub = byName.get(t.name)!;
      expect(t.description, t.name).toBe(pub.description);
      expect(t.annotations, t.name).toEqual(pub.annotations);
      const publicProps = (pub.inputSchema.properties ?? {}) as Record<string, unknown>;
      if ('workspace_id' in publicProps) {
        expect(t.inputSchema, t.name).toEqual(pub.inputSchema);
      } else {
        // The two tools without a workspace get one for the scope pin, and nothing else changes.
        const { workspace_id: added, ...rest } = t.inputSchema.properties as Record<string, unknown>;
        expect(added, t.name).toMatchObject({ type: 'string' });
        expect({ ...t.inputSchema, properties: rest }, t.name).toEqual({ ...pub.inputSchema, properties: publicProps });
      }
    }
  });
});

describe('POST /internal/dapti/tools/:name', () => {
  it('refuses an unknown tool (404), a malformed body (400), an unknown workspace (404) and a non-member (403)', async () => {
    const h = await boot();
    const unknown = await callTool(h, 'drop_database', { args: {}, scope });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Unknown workspace or tool.' } });

    for (const body of [{}, { args: {} }, { args: [], scope }, { args: {}, scope: { iam_user_id: IAM_USER } }, { args: {}, scope: { iam_user_id: '', iam_workspace_id: IAM_WORKSPACE } }]) {
      const res = await callTool(h, 'list_forms', body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await res.json()).toEqual({ error: { code: 'BAD_REQUEST', message: 'Body failed validation.' } });
    }

    const noWorkspace = await callTool(h, 'list_forms', { args: {}, scope: { ...scope, iam_workspace_id: randomUUID() } });
    expect(noWorkspace.status).toBe(404);
    // A local-only account is never reachable by its external id.
    await h.db.run(sql`UPDATE account SET external_id = ${'local:acme'} WHERE id = ${h.other.accountId}`);
    expect((await callTool(h, 'list_forms', { args: {}, scope: { ...scope, iam_workspace_id: 'local:acme' } })).status).toBe(404);

    const stranger = await callTool(h, 'list_forms', { args: {}, scope: { ...scope, iam_user_id: randomUUID() } });
    expect(stranger.status).toBe(403);
    expect(await stranger.json()).toEqual({ error: { code: 'NOT_A_MEMBER', message: 'The user is not an active member of this workspace.' } });
    expect(h.audit).toHaveLength(0);
  });

  it('refuses a disabled member, an invitation and a staff access grant with 403 when the scope carries no staff email', async () => {
    const h = await boot();
    const person = randomUUID();
    const memberId = randomUUID();
    await h.db.run(
      sql`INSERT INTO member (id, account_id, handle, display_name, email, role, status, external_id, created_at)
          VALUES (${memberId}, ${h.accountId}, ${'gone'}, ${'Gone'}, ${'gone@example.com'}, ${'admin'}, ${'disabled'}, ${person}, ${Date.now()})`,
    );
    const as = { ...scope, iam_user_id: person };
    expect((await callTool(h, 'list_forms', { args: {}, scope: as })).status).toBe(403);
    await h.db.run(sql`UPDATE member SET status = 'invited' WHERE id = ${memberId}`);
    expect((await callTool(h, 'list_forms', { args: {}, scope: as })).status).toBe(403);
    await h.db.run(sql`UPDATE member SET status = 'active', access_grant = 'staff' WHERE id = ${memberId}`);
    expect((await callTool(h, 'list_forms', { args: {}, scope: as })).status).toBe(403);
    await h.db.run(sql`UPDATE member SET access_grant = NULL WHERE id = ${memberId}`);
    expect((await callTool(h, 'list_forms', { args: {}, scope: as })).status).toBe(200);
  });

  it('runs a read end to end and answers the MCP tool result unchanged', async () => {
    const h = await boot();
    const res = await callTool(h, 'list_forms', { args: {}, scope: { ...scope, iam_workspace_id: IAM_WORKSPACE.toUpperCase() }, trace_id: 'trace-0123456789' });
    expect(res.status).toBe(200);
    const result = (await res.json()) as ToolResult;
    expect(result.isError).toBeUndefined();
    expect(result.content).toHaveLength(2);
    expect(result.content[0]!.text).toMatch(/^In workspace "Acme Inc\." \(owner\):/);
    expect(JSON.parse(result.content[1]!.text)).toEqual(result.structuredContent);
    const forms = (result.structuredContent!.forms as Array<{ id: string }>).map((f) => f.id);
    expect(forms).toContain(h.formId);
    expect(forms).not.toContain(h.other.formId);
    // Named by the identity service's id, the one the caller pinned, in lower case.
    expect(result.structuredContent!.workspace).toEqual({ id: IAM_WORKSPACE, name: 'Acme Inc.', access: 'owner', staff: false });

    const line = JSON.parse(h.audit.at(-1)!) as Record<string, unknown>;
    expect(line).toMatchObject({
      msg: 'mcp.tool_call',
      channel: 'dapti',
      tool: 'list_forms',
      requestId: 'trace-0123456789',
      protocolVersion: 'internal',
      caller: `dapti:${IAM_USER}`,
      accountId: h.accountId,
      memberId: h.ownerId,
      personId: IAM_USER,
      result: 'ok',
    });
  });

  it('runs a write end to end in the pinned workspace, ignoring a workspace_id in args, and records created_via chat', async () => {
    const h = await boot({ DAPTI_SERVICE_KEY: KEY, PRODUCT_ANALYTICS_KEY: 'phc_spec_key' });
    for (const elsewhere of [OTHER_IAM_WORKSPACE, h.other.accountId]) {
      const res = await callTool(h, 'create_form', { args: { workspace_id: elsewhere, name: `Pinned ${elsewhere.slice(-4)}`, config: LEAD }, scope });
      expect(res.status).toBe(200);
      const result = (await res.json()) as ToolResult;
      expect(result.isError, result.content[0]?.text).toBeUndefined();
      const id = (result.structuredContent!.form as { id: string }).id;
      const row = await h.db.get<{ account_id: string; created_via: string; created_by: string }>(
        sql`SELECT account_id, created_via, created_by FROM form WHERE id = ${id}`,
      );
      expect(row).toEqual({ account_id: h.accountId, created_via: 'chat', created_by: h.ownerId });
    }
    expect(await h.db.get(sql`SELECT id FROM form WHERE account_id = ${h.other.accountId} AND name LIKE 'Pinned%'`)).toBeUndefined();

    const sent = async () =>
      (await listOutbox(h.db, { kind: 'analytics' }))
        .map((r) => JSON.parse(String(r.payload)) as { event: string; properties?: Record<string, unknown> })
        .filter((e) => e.event === '$mcp_tool_call');
    await vi.waitFor(async () => expect(await sent()).toHaveLength(2), { timeout: 5000 });
    for (const e of await sent()) expect(e.properties).toMatchObject({ channel: 'dapti', $mcp_tool_name: 'create_form', $mcp_client_name: 'dapti' });
    const created = (await listOutbox(h.db, { kind: 'analytics' }))
      .map((r) => JSON.parse(String(r.payload)) as { event: string; properties?: Record<string, unknown> })
      .filter((e) => e.event.endsWith('form_created'));
    expect(created).toHaveLength(2);
    expect(created.every((e) => e.properties?.via === 'chat')).toBe(true);
  });

  it('answers invalid arguments as a tool error the model can fix, and runs nothing', async () => {
    const h = await boot();
    const res = await callTool(h, 'get_form', { args: { form_id: 42 }, scope });
    expect(res.status).toBe(200);
    const result = (await res.json()) as ToolResult;
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toMatch(/^VALIDATION_FAILED: /);
    expect(h.audit).toHaveLength(0);
  });

  it('runs the tools that act in no workspace, scoped to the pinned one', async () => {
    const h = await boot();
    const guide = (await (await callTool(h, 'get_form_guide', { args: { workspace_id: IAM_WORKSPACE }, scope })).json()) as ToolResult;
    expect(guide.isError).toBeUndefined();
    const listed = (await (await callTool(h, 'list_my_workspaces', { args: { workspace_id: OTHER_IAM_WORKSPACE }, scope })).json()) as ToolResult;
    expect(listed.isError).toBeUndefined();
    expect(listed.structuredContent!.workspaces).toEqual([expect.objectContaining({ id: IAM_WORKSPACE, name: 'Acme Inc.' })]);
    expect(JSON.stringify(listed.structuredContent)).not.toContain(h.other.accountId);
    expect(JSON.stringify(listed.structuredContent)).not.toContain(OTHER_IAM_WORKSPACE);
  });

  it('lists and reads the playbooks for Dapti, with what the person already opened, and writes nothing', async () => {
    const h = await boot();
    const manifest = (await (await getManifest(h)).json()) as DaptiManifest;
    expect(manifest.tools.map((t) => t.name)).toEqual(expect.arrayContaining(['list_playbooks', 'get_playbook']));

    const published = PLAYBOOK_CATALOG.es.filter((p) => isPlaybookPublished(p, Date.now()));
    const first = published[0]!;
    // Opened in the gallery by this person (keyed by their identity id, as the gallery does).
    await recordPlaybookSeen(h.db, IAM_USER, first.slug, Date.now());

    const listed = (await (await callTool(h, 'list_playbooks', { args: { locale: 'en' }, scope })).json()) as ToolResult;
    expect(listed.isError, listed.content[0]?.text).toBeUndefined();
    const items = listed.structuredContent!.playbooks as Array<{ slug: string; read?: boolean; url: string | null }>;
    expect(items.map((p) => p.slug)).toEqual(published.map((p) => p.slug));
    expect(items.find((p) => p.slug === first.slug)!.read).toBe(true);
    expect(items.filter((p) => p.read === false)).toHaveLength(published.length - 1);

    const one = (await (await callTool(h, 'get_playbook', { args: { slug: first.slug }, scope })).json()) as ToolResult;
    expect(one.isError, one.content[0]?.text).toBeUndefined();
    expect(one.structuredContent).toMatchObject({ slug: first.slug, read: true });

    const missing = (await (await callTool(h, 'get_playbook', { args: { slug: 'no-such-guide' }, scope })).json()) as ToolResult;
    expect(missing.isError).toBe(true);
    expect(missing.content[0]!.text).toMatch(/^NOT_FOUND:/);
    const rows = await h.db.all<{ n: number }>(sql`SELECT COUNT(*) AS n FROM playbook_state`);
    expect(Number(rows[0]!.n)).toBe(1);
  });

  it('shares the write budget of the member, as an MCP connection does', async () => {
    const h = await boot({ DAPTI_SERVICE_KEY: KEY, MCP_WRITE_RATE_LIMIT_CAPACITY: '1', MCP_WRITE_RATE_LIMIT_REFILL_PER_SEC: '0.001' });
    const first = (await (await callTool(h, 'create_folder', { args: { name: 'One' }, scope })).json()) as ToolResult;
    expect(first.isError, first.content[0]?.text).toBeUndefined();
    const second = (await (await callTool(h, 'create_folder', { args: { name: 'Two' }, scope })).json()) as ToolResult;
    expect(second.isError).toBe(true);
    expect(second.content[0]!.text).toMatch(/^RATE_LIMITED: Too many writes by this member\./);
  });
});

// --- Staff of the deployment, judged on scope.iam_user_email (docs/adr/0007) ----

const STAFF_DOMAIN = 'staff.example.com';

/** Boot with staff on and the seeded workspace confirmed by the projection, as a customer's workspace. */
async function bootStaff(env: Parameters<typeof bootHarness>[0] = {}) {
  const h = await boot({ DAPTI_SERVICE_KEY: KEY, IAM_STAFF_DOMAINS: STAFF_DOMAIN, ...env });
  await h.db.run(sql`UPDATE account SET synced_at = ${Date.now()} WHERE id = ${h.accountId}`);
  return h;
}

function staffPerson() {
  const id = randomUUID();
  return { id, email: `ana.${id.slice(0, 8)}@${STAFF_DOMAIN}` };
}

const staffScope = (p: { id: string; email: string }, extra: Record<string, unknown> = {}) => ({
  iam_user_id: p.id,
  iam_workspace_id: IAM_WORKSPACE,
  iam_user_email: p.email,
  ...extra,
});

const rowsOf = (h: Harness, personId: string) =>
  h.db.all<{ id: string; account_id: string; role: string; status: string; access_grant: string | null; email: string | null }>(
    sql`SELECT id, account_id, role, status, access_grant, email FROM member WHERE external_id = ${personId} ORDER BY created_at ASC, id ASC`,
  );

const grantsOf = async (h: Harness, personId: string) => (await rowsOf(h, personId)).filter((r) => r.access_grant === 'staff');

/** The address dForms knows a staff person by, unlike the one their scope carries. */
const KNOWN_EMAIL = 'ana@known.example.com';

/** A membership of the person's own in the other workspace, under `email`. */
const ownMembershipElsewhere = (h: Harness, personId: string, email: string) =>
  h.db.run(
    sql`INSERT INTO member (id, account_id, handle, display_name, email, role, status, external_id, created_at)
        VALUES (${randomUUID()}, ${h.other.accountId}, ${'ana'}, ${'Ana'}, ${email}, ${'member'}, ${'active'}, ${personId}, ${Date.now()})`,
  );

const staffLines = (h: Harness) => h.staffLog.map((line) => JSON.parse(line) as Record<string, unknown>);

const toolCalls = async (h: Harness) =>
  (await listOutbox(h.db, { kind: 'analytics' }))
    .map((r) => JSON.parse(String(r.payload)) as { event: string; properties?: Record<string, unknown> })
    .filter((e) => e.event === '$mcp_tool_call');

describe('staff of the deployment on POST /internal/dapti/tools/:name', () => {
  it('enters a customer workspace through a new staff grant, audited as staff on the dapti channel, and reuses it next time', async () => {
    const h = await bootStaff({ PRODUCT_ANALYTICS_KEY: 'phc_spec_key' });
    const p = staffPerson();
    await ownMembershipElsewhere(h, p.id, KNOWN_EMAIL);

    const res = await callTool(h, 'list_forms', { args: {}, scope: staffScope(p) });
    expect(res.status).toBe(200);
    const result = (await res.json()) as ToolResult;
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(result.structuredContent!.workspace).toEqual({ id: IAM_WORKSPACE, name: 'Acme Inc.', access: 'staff', staff: true });
    expect((result.structuredContent!.forms as Array<{ id: string }>).map((f) => f.id)).toContain(h.formId);

    const rows = await grantsOf(h, p.id);
    // The email dForms holds for the person, never the scope's.
    expect(rows).toEqual([{ id: expect.any(String), account_id: h.accountId, role: 'admin', status: 'active', access_grant: 'staff', email: KNOWN_EMAIL }]);
    const grantId = rows[0]!.id;

    expect(JSON.parse(h.audit.at(-1)!)).toMatchObject({
      msg: 'mcp.tool_call',
      channel: 'dapti',
      via: 'staff_grant',
      tool: 'list_forms',
      caller: `dapti:${p.id}`,
      accountId: h.accountId,
      memberId: grantId,
      personId: p.id,
      result: 'ok',
    });
    expect(staffLines(h)).toEqual([
      {
        msg: 'mcp.staff_access',
        channel: 'dapti',
        via: 'staff_grant',
        personId: p.id,
        accountId: h.accountId,
        memberId: grantId,
        workspaceId: IAM_WORKSPACE,
        granted: true,
      },
    ]);
    await vi.waitFor(async () => expect(await toolCalls(h)).toHaveLength(1), { timeout: 5000 });
    expect((await toolCalls(h))[0]!.properties).toMatchObject({ channel: 'dapti', staff_access: true, $mcp_tool_name: 'list_forms' });

    // Again: the same row, reused, never a second one.
    expect((await callTool(h, 'list_forms', { args: {}, scope: staffScope(p) })).status).toBe(200);
    expect(await grantsOf(h, p.id)).toHaveLength(1);
    expect(staffLines(h).at(-1)).toMatchObject({ channel: 'dapti', memberId: grantId, granted: false });
    expect(JSON.parse(h.audit.at(-1)!)).toMatchObject({ via: 'staff_grant', channel: 'dapti', memberId: grantId });
  });

  it('writes in the pinned workspace only, whatever workspace_id the arguments name, and records created_via chat', async () => {
    const h = await bootStaff();
    await h.db.run(sql`UPDATE account SET synced_at = ${Date.now()} WHERE id = ${h.other.accountId}`);
    const p = staffPerson();
    for (const elsewhere of [OTHER_IAM_WORKSPACE, h.other.accountId]) {
      const res = await callTool(h, 'create_form', {
        args: { workspace_id: elsewhere, name: `Staff ${elsewhere.slice(-4)}`, config: LEAD },
        scope: staffScope(p),
      });
      expect(res.status).toBe(200);
      const result = (await res.json()) as ToolResult;
      expect(result.isError, result.content[0]?.text).toBeUndefined();
      const id = (result.structuredContent!.form as { id: string }).id;
      const grantId = (await rowsOf(h, p.id))[0]!.id;
      expect(await h.db.get(sql`SELECT account_id, created_via, created_by FROM form WHERE id = ${id}`)).toEqual({
        account_id: h.accountId,
        created_via: 'chat',
        created_by: grantId,
      });
    }
    expect(await h.db.get(sql`SELECT id FROM form WHERE account_id = ${h.other.accountId} AND name LIKE 'Staff%'`)).toBeUndefined();
    // Only the pinned workspace got a grant.
    expect((await rowsOf(h, p.id)).map((r) => r.account_id)).toEqual([h.accountId]);
  });

  it('runs whoami in the pinned workspace and the tools that act in no workspace', async () => {
    const h = await bootStaff();
    const p = staffPerson();
    const who = (await (await callTool(h, 'whoami', { args: { workspace_id: OTHER_IAM_WORKSPACE }, scope: staffScope(p) })).json()) as ToolResult;
    expect(who.isError, who.content[0]?.text).toBeUndefined();
    expect(who.structuredContent!.workspace).toMatchObject({ id: IAM_WORKSPACE, name: 'Acme Inc.', access: 'staff' });
    expect(JSON.stringify(who.structuredContent)).not.toContain(h.other.accountId);
    expect(JSON.stringify(who.structuredContent)).not.toContain(OTHER_IAM_WORKSPACE);
    for (const name of ['get_form_guide', 'list_my_workspaces']) {
      const res = (await (await callTool(h, name, { args: {}, scope: staffScope(p) })).json()) as ToolResult;
      expect(res.isError, `${name}: ${res.content[0]?.text}`).toBeUndefined();
    }
  });

  it('enters no grant for a tool that acts in no workspace, nor for invalid arguments', async () => {
    const h = await bootStaff();
    const p = staffPerson();
    for (const name of ['get_form_guide', 'list_my_workspaces']) {
      const res = (await (await callTool(h, name, { args: {}, scope: staffScope(p) })).json()) as ToolResult;
      expect(res.isError, `${name}: ${res.content[0]?.text}`).toBeUndefined();
    }
    const invalid = (await (await callTool(h, 'get_form', { args: { form_id: 42 }, scope: staffScope(p) })).json()) as ToolResult;
    expect(invalid.isError).toBe(true);
    expect(invalid.content[0]!.text).toMatch(/^VALIDATION_FAILED: /);
    expect(await rowsOf(h, p.id)).toHaveLength(0);
    expect(h.staffLog).toHaveLength(0);
    for (const line of h.audit.map((l) => JSON.parse(l) as Record<string, unknown>)) {
      expect(line.via, String(line.tool)).toBeUndefined();
      expect(line.memberId, String(line.tool)).toBeNull();
    }

    // A tool that acts in the workspace still enters, audited as staff on the dapti channel.
    const listed = (await (await callTool(h, 'list_forms', { args: {}, scope: staffScope(p) })).json()) as ToolResult;
    expect(listed.isError, listed.content[0]?.text).toBeUndefined();
    const rows = await rowsOf(h, p.id);
    expect(rows).toEqual([expect.objectContaining({ account_id: h.accountId, access_grant: 'staff', status: 'active' })]);
    expect(staffLines(h)).toEqual([expect.objectContaining({ msg: 'mcp.staff_access', channel: 'dapti', memberId: rows[0]!.id, granted: true })]);
    expect(JSON.parse(h.audit.at(-1)!)).toMatchObject({ tool: 'list_forms', via: 'staff_grant', channel: 'dapti', memberId: rows[0]!.id });
  });

  it('still refuses a workspace staff may not enter, or a membership that is not active, on a tool that acts in no workspace', async () => {
    const h = await bootStaff();
    const p = staffPerson();
    const unknown = await callTool(h, 'get_form_guide', { args: {}, scope: { ...staffScope(p), iam_workspace_id: OTHER_IAM_WORKSPACE } });
    expect(unknown.status).toBe(404);
    await h.db.run(
      sql`INSERT INTO member (id, account_id, handle, display_name, email, role, status, external_id, created_at)
          VALUES (${randomUUID()}, ${h.accountId}, ${'ana'}, ${'Ana'}, ${p.email}, ${'member'}, ${'disabled'}, ${p.id}, ${Date.now()})`,
    );
    expect((await callTool(h, 'list_my_workspaces', { args: {}, scope: staffScope(p) })).status).toBe(403);
    expect(h.staffLog).toHaveLength(0);
  });

  it('says staff in list_my_workspaces, and its search finds the pinned workspace only', async () => {
    const h = await bootStaff();
    await h.db.run(sql`UPDATE account SET synced_at = ${Date.now()} WHERE id = ${h.other.accountId}`);
    const p = staffPerson();
    const listed = (await (await callTool(h, 'list_my_workspaces', { args: {}, scope: staffScope(p) })).json()) as ToolResult;
    expect(listed.isError, listed.content[0]?.text).toBeUndefined();
    expect(listed.structuredContent!.staff).toBe(true);
    // Pinned to this one workspace: never told it can search the estate.
    expect(listed.structuredContent!.can_search).toBe(false);
    expect(String(listed.structuredContent!.next_step)).not.toMatch(/search=/);

    const found = (await (await callTool(h, 'list_my_workspaces', { args: { search: 'Acme' }, scope: staffScope(p) })).json()) as ToolResult;
    expect(found.isError, found.content[0]?.text).toBeUndefined();
    expect(found.structuredContent!.staff).toBe(true);
    expect(found.structuredContent!.workspaces).toEqual([expect.objectContaining({ name: 'Acme Inc.', role: 'admin', access: 'staff' })]);
    const elsewhere = (await (await callTool(h, 'list_my_workspaces', { args: { search: 'Globex' }, scope: staffScope(p) })).json()) as ToolResult;
    expect(elsewhere.structuredContent!.workspaces).toEqual([]);
    // Listing and searching enter nothing.
    expect(await rowsOf(h, p.id)).toHaveLength(0);
    expect(h.staffLog).toHaveLength(0);
    // whoami acts in the pinned workspace (it enters it) and never offers a search either.
    const first = (await (await callTool(h, 'whoami', { args: {}, scope: staffScope(p) })).json()) as ToolResult;
    expect(first.structuredContent!.staff).toBe(true);
    expect(String(first.structuredContent!.next_step)).not.toMatch(/search=/);

    // whoami, which acts in the workspace, says staff too.
    const who = (await (await callTool(h, 'whoami', { args: {}, scope: staffScope(p) })).json()) as ToolResult;
    expect(who.isError, who.content[0]?.text).toBeUndefined();
    expect(who.structuredContent!.staff).toBe(true);
  });

  it('keeps the email dForms holds for the person on the grant row, or none, never the scope email', async () => {
    const h = await bootStaff();
    const known = staffPerson();
    await ownMembershipElsewhere(h, known.id, KNOWN_EMAIL);
    expect((await callTool(h, 'list_forms', { args: {}, scope: staffScope(known) })).status).toBe(200);
    expect(await grantsOf(h, known.id)).toEqual([expect.objectContaining({ account_id: h.accountId, email: KNOWN_EMAIL })]);

    // dForms holds no email for this one: the row carries none.
    const unknown = staffPerson();
    expect((await callTool(h, 'list_forms', { args: {}, scope: staffScope(unknown) })).status).toBe(200);
    expect(await rowsOf(h, unknown.id)).toEqual([expect.objectContaining({ account_id: h.accountId, access_grant: 'staff', email: null })]);
  });

  it('acts as an active membership of their own, with no staff audit and no grant', async () => {
    const h = await bootStaff();
    const p = staffPerson();
    const memberId = randomUUID();
    await h.db.run(
      sql`INSERT INTO member (id, account_id, handle, display_name, email, role, status, external_id, created_at)
          VALUES (${memberId}, ${h.accountId}, ${'ana'}, ${'Ana'}, ${p.email}, ${'member'}, ${'active'}, ${p.id}, ${Date.now()})`,
    );
    const result = (await (await callTool(h, 'list_forms', { args: {}, scope: staffScope(p) })).json()) as ToolResult;
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    // Their own role there, and still staff of the deployment (no grant, no staff audit).
    expect(result.structuredContent!.workspace).toEqual({ id: IAM_WORKSPACE, name: 'Acme Inc.', access: 'member', staff: true });
    const line = JSON.parse(h.audit.at(-1)!) as Record<string, unknown>;
    expect(line).toMatchObject({ channel: 'dapti', memberId });
    expect(line.via).toBeUndefined();
    expect(h.staffLog).toHaveLength(0);
    expect(await rowsOf(h, p.id)).toHaveLength(1);
    const listed = (await (await callTool(h, 'list_my_workspaces', { args: {}, scope: staffScope(p) })).json()) as ToolResult;
    expect(listed.structuredContent).toMatchObject({ staff: true, can_search: false });
    // An owner reads as owner (it used to say member, and brand kit changes were refused).
    await h.db.run(sql`UPDATE member SET role = ${'owner'} WHERE id = ${memberId}`);
    const owned = (await (await callTool(h, 'get_brand_kit', { args: {}, scope: staffScope(p) })).json()) as ToolResult;
    expect(owned.isError, owned.content[0]?.text).toBeUndefined();
    expect(owned.structuredContent!.workspace).toEqual({ id: IAM_WORKSPACE, name: 'Acme Inc.', access: 'owner', staff: true });
  });

  it('never replaces a disabled membership or a pending invitation: 403 and nothing created', async () => {
    const h = await bootStaff();
    const p = staffPerson();
    const memberId = randomUUID();
    await h.db.run(
      sql`INSERT INTO member (id, account_id, handle, display_name, email, role, status, external_id, created_at)
          VALUES (${memberId}, ${h.accountId}, ${'ana'}, ${'Ana'}, ${p.email}, ${'member'}, ${'disabled'}, ${p.id}, ${Date.now()})`,
    );
    for (const status of ['disabled', 'invited']) {
      await h.db.run(sql`UPDATE member SET status = ${status} WHERE id = ${memberId}`);
      const res = await callTool(h, 'list_forms', { args: {}, scope: staffScope(p) });
      expect(res.status, status).toBe(403);
      expect(await res.json()).toEqual({ error: { code: 'NOT_A_MEMBER', message: 'The user is not an active member of this workspace.' } });
      expect(await rowsOf(h, p.id), status).toEqual([expect.objectContaining({ id: memberId, status, access_grant: null })]);
    }
    expect(h.audit).toHaveLength(0);
    expect(h.staffLog).toHaveLength(0);
  });

  it('loses access on the next call without a staff email, even with the grant row in place', async () => {
    const h = await bootStaff();
    const p = staffPerson();
    expect((await callTool(h, 'list_forms', { args: {}, scope: staffScope(p) })).status).toBe(200);
    for (const email of [undefined, `ana@example.com`]) {
      const res = await callTool(h, 'list_forms', { args: {}, scope: { iam_user_id: p.id, iam_workspace_id: IAM_WORKSPACE, ...(email ? { iam_user_email: email } : {}) } });
      expect(res.status, String(email)).toBe(403);
    }
    expect(await rowsOf(h, p.id)).toHaveLength(1);
  });

  it('refuses everyone who is not staff by the email, whatever else the scope or the arguments claim', async () => {
    const h = await bootStaff();
    const id = randomUUID();
    const scopes: Array<Record<string, unknown>> = [
      { iam_user_id: id, iam_workspace_id: IAM_WORKSPACE },
      { iam_user_id: id, iam_workspace_id: IAM_WORKSPACE, iam_user_email: 'someone@example.com' },
      { iam_user_id: id, iam_workspace_id: IAM_WORKSPACE, iam_user_email: `a@${STAFF_DOMAIN}.example.org` },
      { iam_user_id: id, iam_workspace_id: IAM_WORKSPACE, iam_user_email: `a@x@${STAFF_DOMAIN}` },
      { iam_user_id: id, iam_workspace_id: IAM_WORKSPACE, iam_user_email: `a@sub.${STAFF_DOMAIN}` },
      { iam_user_id: id, iam_workspace_id: IAM_WORKSPACE, iam_user_email: `a@not${STAFF_DOMAIN}` },
      { iam_user_id: id, iam_workspace_id: IAM_WORKSPACE, is_dapta_team: true },
      { iam_user_id: id, iam_workspace_id: IAM_WORKSPACE, staff: true, is_staff: true },
    ];
    for (const s of scopes) {
      const res = await callTool(h, 'list_forms', { args: {}, scope: s });
      expect(res.status, JSON.stringify(s)).toBe(403);
      expect(await res.json()).toEqual({ error: { code: 'NOT_A_MEMBER', message: 'The user is not an active member of this workspace.' } });
    }
    // A staff email inside the arguments is not the scope's.
    for (const args of [{ is_dapta_team: true }, { staff: true }, { iam_user_email: `a@${STAFF_DOMAIN}` }]) {
      const res = await callTool(h, 'list_forms', { args, scope: { iam_user_id: id, iam_workspace_id: IAM_WORKSPACE } });
      expect(res.status, JSON.stringify(args)).toBe(403);
    }
    expect(await rowsOf(h, id)).toHaveLength(0);
    expect(h.audit).toHaveLength(0);
    expect(h.staffLog).toHaveLength(0);
  });

  it('makes nobody staff with IAM_STAFF_DOMAINS unset', async () => {
    const h = await boot({ DAPTI_SERVICE_KEY: KEY });
    await h.db.run(sql`UPDATE account SET synced_at = ${Date.now()} WHERE id = ${h.accountId}`);
    const p = staffPerson();
    expect((await callTool(h, 'list_forms', { args: {}, scope: staffScope(p) })).status).toBe(403);
    expect(await rowsOf(h, p.id)).toHaveLength(0);
  });

  it('answers 401 to a missing or wrong service key with a staff email, and creates nothing', async () => {
    const h = await bootStaff();
    const p = staffPerson();
    for (const headers of [{}, { 'x-dapta-service-token': 'wrong' }] as Array<Record<string, string>>) {
      const res = await callTool(h, 'create_form', { args: { name: 'Keyless', config: LEAD }, scope: staffScope(p) }, headers);
      expect(res.status).toBe(401);
    }
    expect(await rowsOf(h, p.id)).toHaveLength(0);
    expect(await h.db.get(sql`SELECT id FROM form WHERE name = 'Keyless'`)).toBeUndefined();
  });

  it('answers 404 for an unknown, local-only or never projected workspace, and projects no account', async () => {
    const h = await bootStaff();
    const p = staffPerson();
    const accounts = async () => (await h.db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM account`))!.n;
    const before = await accounts();

    // Unknown to dForms.
    expect((await callTool(h, 'list_forms', { args: {}, scope: { ...staffScope(p), iam_workspace_id: randomUUID() } })).status).toBe(404);
    // Owned by the identity service but never confirmed by the projection.
    expect((await callTool(h, 'list_forms', { args: {}, scope: { ...staffScope(p), iam_workspace_id: OTHER_IAM_WORKSPACE } })).status).toBe(404);
    // Local-only ids, even confirmed.
    for (const local of ['dev:globex', 'local:globex', `legacy:${randomUUID()}`]) {
      await h.db.run(sql`UPDATE account SET external_id = ${local}, synced_at = ${Date.now()} WHERE id = ${h.other.accountId}`);
      expect((await callTool(h, 'list_forms', { args: {}, scope: { ...staffScope(p), iam_workspace_id: local } })).status, local).toBe(404);
    }
    expect(await accounts()).toBe(before);
    expect(await rowsOf(h, p.id)).toHaveLength(0);
    expect(h.staffLog).toHaveLength(0);
  });

  it('answers 404 with the gateway off, staff email or not', async () => {
    const h = await boot({ IAM_STAFF_DOMAINS: STAFF_DOMAIN });
    await h.db.run(sql`UPDATE account SET synced_at = ${Date.now()} WHERE id = ${h.accountId}`);
    const p = staffPerson();
    expect((await callTool(h, 'list_forms', { args: {}, scope: staffScope(p) })).status).toBe(404);
    expect(await rowsOf(h, p.id)).toHaveLength(0);
  });

  it('rejects an email longer than an address can be (400)', async () => {
    const h = await bootStaff();
    const p = staffPerson();
    const res = await callTool(h, 'list_forms', { args: {}, scope: staffScope(p, { iam_user_email: `${'a'.repeat(320)}@${STAFF_DOMAIN}` }) });
    expect(res.status).toBe(400);
  });

  it('shares the write budget of the grant row, as for any member', async () => {
    const h = await bootStaff({ MCP_WRITE_RATE_LIMIT_CAPACITY: '1', MCP_WRITE_RATE_LIMIT_REFILL_PER_SEC: '0.001' });
    const p = staffPerson();
    const first = (await (await callTool(h, 'create_folder', { args: { name: 'One' }, scope: staffScope(p) })).json()) as ToolResult;
    expect(first.isError, first.content[0]?.text).toBeUndefined();
    const second = (await (await callTool(h, 'create_folder', { args: { name: 'Two' }, scope: staffScope(p) })).json()) as ToolResult;
    expect(second.isError).toBe(true);
    expect(second.content[0]!.text).toMatch(/^RATE_LIMITED: Too many writes by this member\./);
    // The owner's own budget is untouched.
    const owner = (await (await callTool(h, 'create_folder', { args: { name: 'Three' }, scope })).json()) as ToolResult;
    expect(owner.isError, owner.content[0]?.text).toBeUndefined();
  });
});

// --- The workspace id the internal routes name ---------------------------------

type Who = {
  workspace: { id: string; name: string; access: string } | null;
  member: { id: string } | null;
  workspaces: Array<{ id: string; name: string }>;
};

type FullResponse = { id: string; respondent_supplied: { answers: Array<{ step_key: string | null; answer: unknown }> } };

/** An active member of the seeded workspace, under a person of their own, with no public page. */
async function plainMember(h: Harness) {
  const person = randomUUID();
  const memberId = randomUUID();
  await h.db.run(
    sql`INSERT INTO member (id, account_id, handle, display_name, email, role, status, external_id, created_at)
        VALUES (${memberId}, ${h.accountId}, ${`m-${memberId.slice(0, 8)}`}, ${'Mia'}, ${'mia@example.com'}, ${'member'}, ${'active'}, ${person}, ${Date.now()})`,
  );
  return { memberId, scope: { iam_user_id: person, iam_workspace_id: IAM_WORKSPACE } };
}

describe('the workspace id on POST /internal/dapti/tools/:name', () => {
  it('whoami names the pinned workspace by the identity service id for a member, whatever workspace_id the arguments name', async () => {
    const h = await boot();
    for (const args of [{}, { workspace_id: OTHER_IAM_WORKSPACE }, { workspace_id: h.other.accountId }, { workspace_id: h.accountId }]) {
      const res = (await (await callTool(h, 'whoami', { args, scope: { ...scope, iam_workspace_id: IAM_WORKSPACE.toUpperCase() } })).json()) as ToolResult;
      expect(res.isError, `${JSON.stringify(args)}: ${res.content[0]?.text}`).toBeUndefined();
      const who = res.structuredContent as unknown as Who;
      expect(who.workspace, JSON.stringify(args)).toMatchObject({ id: IAM_WORKSPACE, name: 'Acme Inc.', access: 'owner' });
      expect(who.member!.id).toBe(h.ownerId);
      // The one workspace, under the one id: never listed again as another workspace.
      expect(who.workspaces.map((w) => w.id)).toEqual([IAM_WORKSPACE]);
      expect(res.content[0]!.text).not.toMatch(/also act in/);
      expect(JSON.stringify(who)).not.toContain(h.accountId);
    }
  });

  it('echoes the identity service id on every workspace tool for a member, read or write, and acts in the pinned workspace', async () => {
    const h = await boot();
    const listed = (await (await callTool(h, 'list_forms', { args: { workspace_id: OTHER_IAM_WORKSPACE }, scope })).json()) as ToolResult;
    expect(listed.isError, listed.content[0]?.text).toBeUndefined();
    expect(listed.structuredContent!.workspace).toEqual({ id: IAM_WORKSPACE, name: 'Acme Inc.', access: 'owner', staff: false });
    expect((listed.structuredContent!.forms as Array<{ id: string }>).map((f) => f.id)).toContain(h.formId);

    const made = (await (await callTool(h, 'create_folder', { args: { name: 'Echoed', workspace_id: h.other.accountId }, scope })).json()) as ToolResult;
    expect(made.isError, made.content[0]?.text).toBeUndefined();
    expect(made.structuredContent!.workspace).toEqual({ id: IAM_WORKSPACE, name: 'Acme Inc.', access: 'owner', staff: false });
    expect(await h.db.get(sql`SELECT account_id FROM form_folder WHERE name = 'Echoed'`)).toEqual({ account_id: h.accountId });
  });

  it('echoes the identity service id for staff too, in whoami and on a write, and enters the pinned workspace only', async () => {
    const h = await bootStaff();
    await h.db.run(sql`UPDATE account SET synced_at = ${Date.now()} WHERE id = ${h.other.accountId}`);
    const p = staffPerson();
    const res = (await (await callTool(h, 'whoami', { args: {}, scope: staffScope(p) })).json()) as ToolResult;
    expect(res.isError, res.content[0]?.text).toBeUndefined();
    expect((res.structuredContent as unknown as Who).workspace).toMatchObject({ id: IAM_WORKSPACE, name: 'Acme Inc.', access: 'staff' });

    const made = (await (await callTool(h, 'create_folder', { args: { name: 'Staff echo', workspace_id: OTHER_IAM_WORKSPACE }, scope: staffScope(p) })).json()) as ToolResult;
    expect(made.isError, made.content[0]?.text).toBeUndefined();
    expect(made.structuredContent!.workspace).toEqual({ id: IAM_WORKSPACE, name: 'Acme Inc.', access: 'staff', staff: true });
    expect(await h.db.get(sql`SELECT account_id FROM form_folder WHERE name = 'Staff echo'`)).toEqual({ account_id: h.accountId });
    expect((await rowsOf(h, p.id)).map((r) => r.account_id)).toEqual([h.accountId]);
  });

  it('get_my_profile answers a member with no public page with profile null, in the named workspace, and staff through the grant', async () => {
    const h = await bootStaff();
    const m = await plainMember(h);
    const mine = (await (await callTool(h, 'get_my_profile', { args: {}, scope: m.scope })).json()) as ToolResult;
    expect(mine.isError, mine.content[0]?.text).toBeUndefined();
    expect(mine.structuredContent).toMatchObject({ profile: null, workspace: { id: IAM_WORKSPACE, name: 'Acme Inc.', access: 'member' } });
    expect(mine.content[0]!.text).toMatch(/^In workspace "Acme Inc\." \(member\): This member has no public page\./);

    const p = staffPerson();
    const staff = (await (await callTool(h, 'get_my_profile', { args: {}, scope: staffScope(p) })).json()) as ToolResult;
    expect(staff.isError, staff.content[0]?.text).toBeUndefined();
    expect(staff.structuredContent).toMatchObject({ profile: null, workspace: { id: IAM_WORKSPACE, access: 'staff' } });
  });

  it('get_response reads one response in full, answers under respondent_supplied, for a member and for staff', async () => {
    const h = await bootStaff();
    const id = await upsertSubmission(h.db, {
      formId: h.formId,
      sessionId: randomUUID(),
      data: { role: 'founder', team_size: 12, email: 'lead@example.org' },
      score: 18,
    }).then((row) => row.id);
    const m = await plainMember(h);
    const p = staffPerson();
    for (const as of [m.scope, staffScope(p)]) {
      const res = (await (await callTool(h, 'get_response', { args: { form_id: h.formId, response_id: id }, scope: as })).json()) as ToolResult;
      expect(res.isError, res.content[0]?.text).toBeUndefined();
      const one = res.structuredContent as unknown as FullResponse & { workspace: { id: string } };
      expect(one.id).toBe(id);
      expect(one.workspace.id).toBe(IAM_WORKSPACE);
      expect(one.respondent_supplied.answers.find((a) => a.step_key === 'email')).toMatchObject({ answer: 'lead@example.org' });
      expect(one.respondent_supplied.answers.find((a) => a.step_key === 'role')).toBeDefined();
    }
    // Another workspace's response is never reached through the pinned one.
    const elsewhere = await upsertSubmission(h.db, { formId: h.other.formId, sessionId: randomUUID(), data: { email: 'x@example.org' }, score: 0 }).then((r) => r.id);
    const miss = (await (await callTool(h, 'get_response', { args: { form_id: h.other.formId, response_id: elsewhere }, scope: m.scope })).json()) as ToolResult;
    expect(miss.isError).toBe(true);
    expect(miss.content[0]!.text).toMatch(/^NOT_FOUND: /);
  });
});

describe('reading many forms at once through the internal route', () => {
  type Tool = ToolResult & { structuredContent: Record<string, unknown> };
  async function run(h: Harness, name: string, args: Record<string, unknown>): Promise<Tool> {
    const res = await callTool(h, name, { args, scope });
    expect(res.status, name).toBe(200);
    const out = (await res.json()) as Tool;
    expect(out.isError, out.content[0]?.text).toBeUndefined();
    return out;
  }

  it('publishes the new arguments in the manifest', async () => {
    const h = await boot();
    const manifest = (await (await getManifest(h)).json()) as DaptiManifest;
    const props = (name: string) => Object.keys((manifest.tools.find((t) => t.name === name)!.inputSchema as { properties: object }).properties);
    expect(props('list_forms')).toEqual(expect.arrayContaining(['counts', 'from', 'to', 'time_zone', 'sort']));
    expect(props('get_form_analytics')).toEqual(expect.arrayContaining(['form_id', 'form_ids', 'folder_id', 'limit', 'offset']));
    expect(props('get_form_summary')).toEqual(expect.arrayContaining(['form_id', 'form_ids', 'folder_id', 'max_questions', 'max_options']));
  });

  it('ranks, compares and summarizes the workspace in one call each, and never reads another workspace', async () => {
    const h = await boot();
    const quiet = (await run(h, 'create_form', { name: 'Quiet form', config: LEAD })).structuredContent as { form: { id: string } };
    const quietId = quiet.form.id;
    for (const role of ['founder', 'founder', 'lead']) {
      await upsertSubmission(h.db, { formId: h.formId, sessionId: randomUUID(), data: { role, email: 'a@example.org' }, score: 0 });
    }
    await upsertSubmission(h.db, { formId: h.formId, sessionId: randomUUID(), data: { role: 'individual' }, score: 0, partial: true });
    // Another workspace's busy form: never counted here.
    for (let i = 0; i < 5; i++) {
      await upsertSubmission(h.db, { formId: h.other.formId, sessionId: randomUUID(), data: {}, score: 0 });
    }
    const today = new Date().toISOString().slice(0, 10);

    // list_forms: the ranking in one call.
    const ranked = (await run(h, 'list_forms', { sort: 'responses', from: today, to: today, time_zone: 'UTC', limit: 10 })).structuredContent as {
      forms: Array<{ id: string; responses: { total: number; completed: number; partial: number; in_window: { total: number } } }>;
    };
    expect(ranked.forms[0]!.id).toBe(h.formId);
    expect(ranked.forms[0]!.responses).toMatchObject({ total: 4, completed: 3, partial: 1, in_window: { total: 4 } });
    expect(ranked.forms.find((f) => f.id === quietId)!.responses).toMatchObject({ total: 0, in_window: { total: 0 } });
    expect(ranked.forms.some((f) => f.id === h.other.formId)).toBe(false);
    // Without any of the new arguments, the list is what it was.
    const plain = (await run(h, 'list_forms', {})).structuredContent as { forms: Array<Record<string, unknown>> };
    expect(plain.forms.every((f) => !('responses' in f))).toBe(true);

    // get_form_analytics over ids: another workspace's id is reported missing, never read.
    const compared = (await run(h, 'get_form_analytics', { form_ids: [h.formId, quietId, h.other.formId] })).structuredContent as {
      forms: Array<{ form_id: string; submissions: number; completion_rate: number | null }>;
      totals: { forms: number; submissions: number };
      missing_form_ids: string[];
    };
    expect(compared.forms.map((f) => f.form_id)).toEqual([h.formId, quietId]);
    expect(compared.forms[0]!.submissions).toBe(3);
    // A form with no traffic stays at zero, its rate null (nobody started), never 0.
    expect(compared.forms[1]).toMatchObject({ submissions: 0, completion_rate: null });
    expect(compared.totals).toMatchObject({ forms: 2, submissions: 3 });
    expect(compared.missing_form_ids).toEqual([h.other.formId]);

    // The whole workspace, no scope named.
    const whole = (await run(h, 'get_form_analytics', {})).structuredContent as { scope: { kind: string }; totals: { forms: number; submissions: number } };
    expect(whole.scope.kind).toBe('workspace');
    expect(whole.totals.submissions).toBe(3);

    // A folder: filed forms only; an empty folder is an empty list.
    const folder = (await run(h, 'create_folder', { name: 'Campaigns' })).structuredContent as { folder: { id: string } };
    const empty = (await run(h, 'create_folder', { name: 'Empty' })).structuredContent as { folder: { id: string } };
    await run(h, 'move_form', { form_id: h.formId, folder_id: folder.folder.id });
    const filed = (await run(h, 'get_form_summary', { folder_id: folder.folder.id })).structuredContent as {
      forms: Array<{ form_id: string; total: number; questions: Array<{ step_key: string; options: Array<{ value: string; count: number }> }> }>;
      totals: { total: number };
    };
    expect(filed.forms.map((f) => f.form_id)).toEqual([h.formId]);
    expect(filed.totals.total).toBe(4);
    const role = filed.forms[0]!.questions.find((q) => q.step_key === 'role')!;
    expect(role.options[0]).toMatchObject({ value: 'founder', count: 2 });
    const none = (await run(h, 'get_form_summary', { folder_id: empty.folder.id })).structuredContent as { forms: unknown[]; totals: { forms: number } };
    expect(none).toMatchObject({ forms: [], totals: { forms: 0 } });

    // Another workspace's folder is not found, like one that never existed.
    const theirs = await h.db.get<{ id: string }>(sql`SELECT id FROM form_folder WHERE account_id = ${h.accountId} LIMIT 1`);
    expect(theirs).toBeDefined();
    const foreignFolder = randomUUID();
    const now = Date.now();
    await h.db.run(
      sql`INSERT INTO form_folder (id, account_id, name, created_at, updated_at) VALUES (${foreignFolder}, ${h.other.accountId}, ${'Theirs'}, ${now}, ${now})`,
    );
    const miss = (await (await callTool(h, 'get_form_analytics', { args: { folder_id: foreignFolder }, scope })).json()) as ToolResult;
    expect(miss.isError).toBe(true);
    expect(miss.content[0]!.text).toMatch(/^NOT_FOUND: Folder not found/);
  });
});
