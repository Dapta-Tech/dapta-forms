/**
 * The internal tool routes' PORT: may a server-to-server assistant list the
 * MCP tools and run them as a member of a workspace?
 *
 * dForms ships an MCP server (`@quill/mcp`, mounted at `/mcp`) for any client a
 * person connects. A deployment can also host an assistant inside its own app
 * that calls the same tools server to server, with the workspace and the person
 * already verified on its side. Rather than copy the tools into that
 * assistant, forms-api exposes them on two internal routes
 * (`dapti-tools.controller.ts`) that run the SAME `FormsMcpServer.execute` the
 * MCP endpoint runs: same handlers, roles, write limiter, timeout, audit line
 * and untrusted-text marking.
 *
 * Open-core split (public port, private adapter), like `entitlements.provider.ts`:
 *   - OSS default: `DisabledDaptiToolGateway`. With `DAPTI_SERVICE_KEY` unset
 *     (every fork) the routes answer 404 exactly as a route that does not
 *     exist, before anything else is read.
 *   - Cloud: `ServiceKeyDaptiToolGateway`, which accepts a request only when
 *     its `x-dapta-service-token` header equals the key (constant time).
 *
 * Never expose these routes on a public host: the key is the only credential.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { ServerEnv } from '@quill/config/env';
import { describeTools, type ToolDescription } from '@quill/mcp';

/** The header the caller sends the service key in. */
export const DAPTI_SERVICE_TOKEN_HEADER = 'x-dapta-service-token';

export interface DaptiToolGateway {
  /** False on every fork: the routes then do not exist (404). */
  readonly enabled: boolean;
  /** True when `token` is the service key. Constant time; false when disabled. */
  authorize(token: string | undefined): boolean;
}

/** OSS default: no key, no routes. */
export class DisabledDaptiToolGateway implements DaptiToolGateway {
  readonly enabled = false;
  authorize(): boolean {
    return false;
  }
}

const digest = (value: string): Buffer => createHash('sha256').update(value, 'utf8').digest();

/** The routes are on, behind the shared service key. */
export class ServiceKeyDaptiToolGateway implements DaptiToolGateway {
  readonly enabled = true;
  /** Only the digest is kept, so both sides of the comparison have one fixed length. */
  private readonly keyDigest: Buffer;

  constructor(serviceKey: string) {
    if (!serviceKey.trim()) throw new Error('ServiceKeyDaptiToolGateway needs a non-empty key');
    this.keyDigest = digest(serviceKey.trim());
  }

  authorize(token: string | undefined): boolean {
    if (typeof token !== 'string' || token.length === 0) return false;
    return timingSafeEqual(digest(token.trim()), this.keyDigest);
  }
}

/** Env-driven selection: disabled unless `DAPTI_SERVICE_KEY` is set. */
export function resolveDaptiToolGateway(env: Pick<ServerEnv, 'DAPTI_SERVICE_KEY'>): DaptiToolGateway {
  const key = env.DAPTI_SERVICE_KEY?.trim();
  return key ? new ServiceKeyDaptiToolGateway(key) : new DisabledDaptiToolGateway();
}

// --- The manifest ----------------------------------------------------------------

/**
 * How the assistant's scope pin treats a tool: `WRITE` changes something
 * persistent, `READ` reads the workspace's data, `NOT_WRITE` neither writes
 * nor reads the workspace's data (the guide, who the caller is, which
 * workspaces they reach).
 */
export type DaptiClass = 'WRITE' | 'NOT_WRITE' | 'READ';

/**
 * The read-only tools that read no data of the workspace: the config guide,
 * the caller's own identity, the list of their workspaces, the branding of
 * a public website and the dForms guides (playbooks). Every other read-only tool is `READ`.
 */
export const NOT_WRITE_TOOLS: ReadonlySet<string> = new Set([
  'get_form_guide',
  'get_playbook',
  'get_website_branding',
  'list_my_workspaces',
  'list_playbooks',
  'whoami',
]);

/**
 * The tools whose result carries text a member of the public typed (answers,
 * files, delivery payloads, stored choice values), or that a third party's
 * website wrote (its name, typefaces and logo markup). The assistant skips its
 * memory extraction for a turn that called any of them.
 */
export const READS_RESPONSES_TOOLS: ReadonlySet<string> = new Set([
  'export_responses_csv',
  'get_form_summary',
  'get_response',
  'get_response_facets',
  'get_response_file',
  'get_website_branding',
  'list_deliveries',
  'list_responses',
  'search_answers',
]);

/** One tool as the manifest lists it. */
export interface DaptiManifestTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: ToolDescription['annotations'];
  dapti_class: DaptiClass;
  reads_responses: boolean;
}

export interface DaptiManifest {
  /** SHA-256 (hex) of the tool list sorted by name: changes whenever any tool does. */
  version: string;
  tools: DaptiManifestTool[];
}

/** `WRITE` for anything that writes (every destructive tool among them), then `NOT_WRITE` or `READ`. */
export function daptiClassOf(tool: Pick<ToolDescription, 'name' | 'write' | 'annotations'>): DaptiClass {
  if (tool.write || !tool.annotations.readOnlyHint) return 'WRITE';
  return NOT_WRITE_TOOLS.has(tool.name) ? 'NOT_WRITE' : 'READ';
}

/** The argument the scope pin stamps on every call. The routes ignore its value. */
const PINNED_WORKSPACE_ARG = {
  type: 'string',
  description: 'The workspace this call acts in. Set by the server; any value is ignored.',
} as const;

/**
 * The input schema with `workspace_id` present, so the caller's scope pin has
 * an argument to pin on every tool. The tools that act in a workspace already
 * declare it (kept as the public MCP publishes it); the two that do not
 * (`list_my_workspaces`, `get_form_guide`) get it as an optional string here
 * only. The public MCP is unchanged, and the call route drops the argument
 * whatever it says.
 */
function withPinnableWorkspace(schema: Record<string, unknown>): Record<string, unknown> {
  const properties = (schema.properties ?? {}) as Record<string, unknown>;
  if ('workspace_id' in properties) return schema;
  return { ...schema, properties: { ...properties, workspace_id: PINNED_WORKSPACE_ARG } };
}

/** The manifest for `tools` (the whole catalog by default). */
export function buildDaptiManifest(tools: readonly ToolDescription[] = describeTools()): DaptiManifest {
  const listed: DaptiManifestTool[] = tools.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: withPinnableWorkspace(t.inputSchema),
    annotations: t.annotations,
    dapti_class: daptiClassOf(t),
    reads_responses: READS_RESPONSES_TOOLS.has(t.name),
  }));
  const sorted = [...listed].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const version = createHash('sha256').update(JSON.stringify(sorted), 'utf8').digest('hex');
  return { version, tools: listed };
}

let cached: DaptiManifest | null = null;

/** The catalog's manifest, built once per process (the catalog never changes at runtime). */
export function daptiManifest(): DaptiManifest {
  cached ??= buildDaptiManifest();
  return cached;
}
