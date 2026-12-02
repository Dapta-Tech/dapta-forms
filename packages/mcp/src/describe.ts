import * as z from 'zod4';
import type { BackendIssue } from './backend';
import { CATALOG } from './catalog';
import { CONFIG_TOOLS, ToolFailure, validationFailure } from './support';
import type { ToolDef } from './tools';

/**
 * The catalog as data, for a host that runs the tools from a route of its own
 * instead of the MCP endpoint (a server-to-server caller that lists the tools
 * once and then calls `FormsMcpServer.execute`).
 *
 * Each entry says what the MCP server's `tools/list` says about the tool, in
 * the same words: the name, the title, the description, the input JSON
 * Schema (converted the way the SDK converts it) and the annotations, plus
 * the two facts the catalog keeps beside them (`write`, `workspace`).
 */
export interface ToolDescription {
  name: string;
  title: string;
  description: string;
  /** JSON Schema (draft 2020-12) of the arguments, as `tools/list` publishes it. */
  inputSchema: Record<string, unknown>;
  annotations: {
    title: string;
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
  /** Counts against the write bucket (`ToolDef.write`). */
  write: boolean;
  /** Whether the tool acts in a workspace (`ToolDef.workspace`). */
  workspace: ToolDef['workspace'];
}

/**
 * The input JSON Schema of one tool, exactly as the SDK builds it for
 * `tools/list`: `z.toJSONSchema` for draft 2020-12 on the input side, with
 * `type: "object"` at the root.
 */
export function toolInputSchema(def: ToolDef): Record<string, unknown> {
  const schema = z.toJSONSchema(def.input, { target: 'draft-2020-12', io: 'input' }) as Record<string, unknown>;
  return { type: 'object', ...schema };
}

/** Every tool of `catalog` (the whole `CATALOG` by default), in catalog order. */
export function describeTools(catalog: readonly ToolDef[] = CATALOG): ToolDescription[] {
  return catalog.map((def) => ({
    name: def.name,
    title: def.title,
    description: def.description,
    inputSchema: toolInputSchema(def),
    annotations: { title: def.title, ...def.annotations },
    write: def.write,
    workspace: def.workspace,
  }));
}

/** The tool of `CATALOG` with this name, or null. */
export function findTool(name: string): ToolDef | null {
  return CATALOG.find((def) => def.name === name) ?? null;
}

/**
 * `args` checked against the tool's input schema the way the SDK checks them
 * before a tool runs, with its defaults applied. On a failure, the refusal
 * the model reads: every problem at once, path first (`VALIDATION_FAILED`).
 * `execute` trusts its arguments, so a host that calls it directly runs this
 * first.
 */
export function parseToolArgs(def: ToolDef, args: unknown): { ok: true; args: unknown } | { ok: false; failure: ToolFailure } {
  const parsed = def.input.safeParse(args ?? {});
  if (parsed.success) return { ok: true, args: parsed.data };
  const issues: BackendIssue[] = parsed.error.issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
    code: issue.code,
  }));
  return { ok: false, failure: validationFailure(issues, undefined, { config: CONFIG_TOOLS.has(def.name) }) };
}
