/**
 * The dForms tools that write, by their bare name. Dapti's manifest calls them
 * the `WRITE` class (every tool of the MCP catalog with `write`), and the
 * chat's live preview refreshes after each one of them.
 *
 * Plain data so the browser never imports `@quill/mcp` (the server package).
 * `write-tools.spec.ts` holds it to the server's `CATALOG`: a tool that starts
 * or stops writing fails the spec until this list follows it.
 */
export const DFORMS_WRITE_TOOLS = [
  'create_form',
  'update_form',
  'publish_form',
  'revert_form',
  'discard_draft',
  'set_form_slug',
  'duplicate_form',
  'move_form',
  'delete_form',
  'create_folder',
  'rename_folder',
  'delete_folder',
  'update_brand_kit',
  'apply_brand_kit',
  'revert_brand_kit',
  'update_notification',
  'reset_notification',
  'update_form_notification',
  'reset_form_notification',
  'set_destinations',
  'ping_webhook',
  'delete_responses',
  'delete_response',
  'update_link_page',
  'create_link_page',
  'duplicate_link_page',
  'delete_link_page',
] as const;

export type DformsWriteTool = (typeof DFORMS_WRITE_TOOLS)[number];

const WRITES: ReadonlySet<string> = new Set(DFORMS_WRITE_TOOLS);

/** The prefix Dapti's engine gives every dForms tool (`dforms_create_form`, contract C3). */
export const DFORMS_TOOL_PREFIX = 'dforms_';

/** The bare dForms tool name of a stream tool name, or null when the tool is not one of dForms'. */
export function bareDformsTool(name: string | null | undefined): string | null {
  if (typeof name !== 'string' || !name.startsWith(DFORMS_TOOL_PREFIX)) return null;
  const bare = name.slice(DFORMS_TOOL_PREFIX.length);
  return bare || null;
}

/** Whether a stream tool name is a dForms tool of the `WRITE` class. */
export function isDformsWriteTool(name: string | null | undefined): boolean {
  const bare = bareDformsTool(name);
  return bare !== null && WRITES.has(bare);
}
