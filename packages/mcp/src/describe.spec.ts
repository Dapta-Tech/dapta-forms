/**
 * The catalog as data (`describeTools`), argument checking for a host that
 * calls `execute` itself (`parseToolArgs`), and the `channel` such a call
 * carries to the audit line and the usage hook.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { bootHarness, type Harness } from './__tests__/harness';
import type { McpCaller } from './backend';
import { CATALOG } from './catalog';
import { describeTools, findTool, parseToolArgs, toolInputSchema } from './describe';
import type { McpToolCallEvent } from './server';

const open: Harness[] = [];
afterAll(async () => {
  await Promise.all(open.map((h) => h.close()));
});

describe('describeTools', () => {
  it('describes every catalog tool, in order, with the server annotations', () => {
    const tools = describeTools();
    expect(tools.map((t) => t.name)).toEqual(CATALOG.map((t) => t.name));
    for (const [i, t] of tools.entries()) {
      const def = CATALOG[i]!;
      expect(t).toMatchObject({ title: def.title, description: def.description, write: def.write, workspace: def.workspace });
      expect(t.annotations).toEqual({ title: def.title, ...def.annotations });
      expect(t.inputSchema.type).toBe('object');
      expect(t.inputSchema).toEqual(toolInputSchema(def));
    }
  });

  it('publishes the input schema the server lists in tools/list', async () => {
    const h = await bootHarness();
    open.push(h);
    const c = await h.connect(h.key());
    const { tools } = await c.listTools();
    const listed = new Map(tools.map((t) => [t.name, t.inputSchema]));
    for (const t of describeTools()) expect(t.inputSchema, t.name).toEqual(listed.get(t.name));
  });
});

describe('findTool', () => {
  it('finds a catalog tool by name, and nothing else', () => {
    expect(findTool('list_forms')?.name).toBe('list_forms');
    expect(findTool('nope')).toBeNull();
    expect(findTool('toString')).toBeNull();
  });
});

describe('parseToolArgs', () => {
  it('passes valid arguments through, with defaults applied', () => {
    const out = parseToolArgs(findTool('get_form')!, { form_id: 'form-1' });
    expect(out).toEqual({ ok: true, args: expect.objectContaining({ form_id: 'form-1' }) });
    expect(parseToolArgs(findTool('list_forms')!, undefined).ok).toBe(true);
  });

  it('refuses invalid arguments with every problem listed, path first', () => {
    const out = parseToolArgs(findTool('get_form')!, { form_id: 42 });
    if (out.ok) throw new Error('expected a refusal');
    expect(out.failure.code).toBe('VALIDATION_FAILED');
    expect(out.failure.render()).toMatch(/form_id/);
  });
});

describe('McpCall.channel', () => {
  it('reaches the audit line and the usage hook; absent, the hook says mcp', async () => {
    const events: McpToolCallEvent[] = [];
    const h = await bootHarness({ onToolCall: (e) => events.push(e) });
    open.push(h);
    const caller: McpCaller = {
      accountId: 'acct-1',
      workspaceName: 'Acme',
      memberId: 'member-owner',
      role: 'owner',
      credentialId: 'member:member-owner',
      label: 'dapti:person-1',
      personId: 'person-1',
      context: null,
    };
    const credential = { personId: 'person-1', email: null, label: 'dapti:person-1', workspaces: [caller] };
    const guide = findTool('get_form_guide')!;
    const res = await h.server.execute(guide, {}, { requestId: 'req-1', protocolVersion: 'internal', credential, channel: 'dapti' });
    expect(res.isError).toBeUndefined();
    expect(JSON.parse(h.audit.at(-1)!)).toMatchObject({ channel: 'dapti', tool: 'get_form_guide', requestId: 'req-1' });
    expect(events.at(-1)).toMatchObject({ channel: 'dapti', credentialType: 'oauth', personId: 'person-1' });

    const c = await h.connect(h.key());
    await c.callTool({ name: 'get_form_guide', arguments: {} });
    expect(Object.keys(JSON.parse(h.audit.at(-1)!) as object)).not.toContain('channel');
    expect(events.at(-1)).toMatchObject({ channel: 'mcp' });
  });
});
