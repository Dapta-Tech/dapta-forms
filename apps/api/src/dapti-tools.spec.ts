/**
 * The internal tool routes' port and manifest, without the app: the switch,
 * the key comparison, and how every catalog tool is classed.
 */
import { describe, expect, it } from 'vitest';
import { CATALOG, describeTools } from '@quill/mcp';
import {
  DisabledDaptiToolGateway,
  NOT_WRITE_TOOLS,
  READS_RESPONSES_TOOLS,
  ServiceKeyDaptiToolGateway,
  buildDaptiManifest,
  daptiManifest,
  resolveDaptiToolGateway,
} from './dapti-tools';

const KEY = 'k'.repeat(40);

describe('resolveDaptiToolGateway', () => {
  it('is off without a key, so a fork has no internal routes', () => {
    expect(resolveDaptiToolGateway({ DAPTI_SERVICE_KEY: undefined })).toBeInstanceOf(DisabledDaptiToolGateway);
    expect(resolveDaptiToolGateway({ DAPTI_SERVICE_KEY: '  ' })).toBeInstanceOf(DisabledDaptiToolGateway);
    expect(new DisabledDaptiToolGateway().authorize()).toBe(false);
  });

  it('accepts exactly the key', () => {
    const gateway = resolveDaptiToolGateway({ DAPTI_SERVICE_KEY: KEY });
    expect(gateway.enabled).toBe(true);
    expect(gateway.authorize(KEY)).toBe(true);
    for (const token of [undefined, '', 'k', `${KEY}k`, KEY.slice(1), KEY.toUpperCase()]) expect(gateway.authorize(token)).toBe(false);
  });

  it('refuses to be built without a key', () => {
    expect(() => new ServiceKeyDaptiToolGateway(' ')).toThrow();
  });
});

/**
 * The class of every tool, by name. A new tool fails this spec until it is
 * placed here: WRITE (writes something persistent, every destructive tool
 * included), NOT_WRITE (reads no data of the workspace) or READ.
 */
const CLASSES: Record<string, 'WRITE' | 'NOT_WRITE' | 'READ'> = {
  whoami: 'NOT_WRITE',
  list_my_workspaces: 'NOT_WRITE',
  get_form_guide: 'NOT_WRITE',
  get_website_branding: 'NOT_WRITE',
  list_playbooks: 'NOT_WRITE',
  get_playbook: 'NOT_WRITE',
  list_forms: 'READ',
  get_form: 'READ',
  list_responses: 'READ',
  get_form_analytics: 'READ',
  list_folders: 'READ',
  get_response: 'READ',
  get_response_file: 'READ',
  export_responses_csv: 'READ',
  list_deliveries: 'READ',
  get_form_summary: 'READ',
  get_response_facets: 'READ',
  search_answers: 'READ',
  get_brand_kit: 'READ',
  list_link_pages: 'READ',
  get_link_page: 'READ',
  list_notifications: 'READ',
  list_form_notifications: 'READ',
  list_integrations: 'READ',
  list_webhooks: 'READ',
  list_hubspot_properties: 'READ',
  list_gohighlevel_fields: 'READ',
  list_event_types: 'READ',
  list_calendly_event_types: 'READ',
  get_my_profile: 'READ',
  get_workspace_link_code: 'READ',
  create_form: 'WRITE',
  update_form: 'WRITE',
  publish_form: 'WRITE',
  revert_form: 'WRITE',
  discard_draft: 'WRITE',
  set_form_slug: 'WRITE',
  duplicate_form: 'WRITE',
  move_form: 'WRITE',
  delete_form: 'WRITE',
  create_folder: 'WRITE',
  rename_folder: 'WRITE',
  delete_folder: 'WRITE',
  set_destinations: 'WRITE',
  ping_webhook: 'WRITE',
  delete_responses: 'WRITE',
  delete_response: 'WRITE',
  update_brand_kit: 'WRITE',
  apply_brand_kit: 'WRITE',
  revert_brand_kit: 'WRITE',
  create_link_page: 'WRITE',
  update_link_page: 'WRITE',
  duplicate_link_page: 'WRITE',
  delete_link_page: 'WRITE',
  update_notification: 'WRITE',
  reset_notification: 'WRITE',
  update_form_notification: 'WRITE',
  reset_form_notification: 'WRITE',
};

describe('the manifest', () => {
  const manifest = daptiManifest();

  it('lists exactly the tools of CATALOG, in its order', () => {
    expect(manifest.tools.map((t) => t.name)).toEqual(CATALOG.map((t) => t.name));
  });

  it('lists the playbook tools for Dapti, read only, with an optional locale and the slug get_playbook needs', () => {
    const byName = new Map(manifest.tools.map((t) => [t.name, t]));
    for (const name of ['list_playbooks', 'get_playbook']) {
      const t = byName.get(name)!;
      expect(t, name).toBeDefined();
      expect(t.dapti_class).toBe('NOT_WRITE');
      expect(t.reads_responses).toBe(false);
      expect(t.annotations.readOnlyHint).toBe(true);
      expect(Object.keys((t.inputSchema.properties ?? {}) as object)).toEqual(expect.arrayContaining(['locale', 'workspace_id']));
    }
    expect((byName.get('get_playbook')!.inputSchema as { required?: string[] }).required).toEqual(['slug']);
  });

  it('classes every tool as the table says', () => {
    expect(Object.fromEntries(manifest.tools.map((t) => [t.name, t.dapti_class]))).toEqual(CLASSES);
  });

  it('classes every tool that writes, and every destructive one, as WRITE', () => {
    for (const def of CATALOG) {
      const t = manifest.tools.find((m) => m.name === def.name)!;
      if (def.write || def.annotations.destructiveHint || def.name === 'publish_form') expect(t.dapti_class, def.name).toBe('WRITE');
      else expect(t.dapti_class, def.name).not.toBe('WRITE');
    }
  });

  it('marks the tools that return text from respondents', () => {
    expect(manifest.tools.filter((t) => t.reads_responses).map((t) => t.name).sort()).toEqual([...READS_RESPONSES_TOOLS].sort());
    for (const name of [...READS_RESPONSES_TOOLS, ...NOT_WRITE_TOOLS]) expect(CATALOG.map((t) => t.name), name).toContain(name);
  });

  it('gives every tool a workspace_id the scope pin can set', () => {
    for (const t of manifest.tools) expect(Object.keys((t.inputSchema.properties ?? {}) as object), t.name).toContain('workspace_id');
  });

  it('carries the fields of the contract and nothing else', () => {
    expect(Object.keys(manifest).sort()).toEqual(['tools', 'version']);
    for (const t of manifest.tools)
      expect(Object.keys(t).sort(), t.name).toEqual(['annotations', 'dapti_class', 'description', 'inputSchema', 'name', 'reads_responses']);
  });

  it('has a version that is stable and changes with any tool', () => {
    const tools = describeTools();
    expect(buildDaptiManifest(tools).version).toBe(manifest.version);
    expect(buildDaptiManifest([...tools].reverse()).version).toBe(manifest.version);
    const changed = tools.map((t) => (t.name === 'list_forms' ? { ...t, description: `${t.description} More.` } : t));
    expect(buildDaptiManifest(changed).version).not.toBe(manifest.version);
  });
});
