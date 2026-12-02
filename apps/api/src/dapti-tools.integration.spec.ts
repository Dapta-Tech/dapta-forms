/**
 * The internal tool routes over the real app (`/internal/dapti/*`): off on a
 * fork, behind the service key when on, and every call run through the MCP
 * endpoint's own `execute` as the pinned workspace's active member.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { listOutbox, sql } from '@quill/db';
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

  it('refuses a disabled member, an invitation and a staff access grant with 403', async () => {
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
    expect(result.content[0]!.text).toMatch(/^In workspace "Acme Inc\.":/);
    expect(JSON.parse(result.content[1]!.text)).toEqual(result.structuredContent);
    const forms = (result.structuredContent!.forms as Array<{ id: string }>).map((f) => f.id);
    expect(forms).toContain(h.formId);
    expect(forms).not.toContain(h.other.formId);
    expect(result.structuredContent!.workspace).toEqual({ id: h.accountId, name: 'Acme Inc.', access: 'member' });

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
    expect(JSON.stringify(listed.structuredContent)).toContain(h.accountId);
    expect(JSON.stringify(listed.structuredContent)).not.toContain(h.other.accountId);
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
