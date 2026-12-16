import type { DaptiStreamEvent } from './sse';
import { bareDformsTool, isDformsWriteTool } from './write-tools';

/**
 * What one stream event means for the live preview beside the chat, and for
 * the chat's analytics. Pure, so every shape Dapti can send is tested without
 * a browser.
 *
 * A `tool_result` of Dapti's backend carries the tool's `input` (its
 * arguments) and, for small results, its `output` (the MCP result, or a
 * preview of it cut at 800 characters). The form a write touched is read from
 * the input (`form_id`) or, for a tool that makes a new form, from the output.
 */

/** What the preview does after one event. */
export type PreviewChange =
  /** Show this form (fetch its draft again even when it is the one on screen). */
  | { kind: 'form'; formId: string; created: boolean }
  /** This form is gone: stop showing it. */
  | { kind: 'deleted'; formId: string }
  /** A write that names no form (the brand kit): read the form on screen again. */
  | { kind: 'refresh' }
  /**
   * A write that changes nothing the form draws (its notifications, where
   * its responses go, its folder, its link, its responses): nothing opens,
   * and the form on screen is read again only when it is this one (`formId`
   * null: a write of the workspace, such as its own notifications).
   */
  | { kind: 'quiet'; formId: string | null }
  /** A folder or a link page: the form on screen is not what the turn is about. */
  | { kind: 'elsewhere' };

/** The ids dForms gives forms, as the chat route accepts them. */
const FORM_ID = /^[A-Za-z0-9_-]{1,100}$/;

/** The tools whose result names a form that did not exist before the call. */
const CREATES = new Set(['create_form', 'duplicate_form']);

/**
 * Writes that leave what a respondent sees as it was: the preview has
 * nothing to show for them, so they never open it nor take a phone to it.
 * (A slug or a published state is read again with the form if it is open.)
 */
const QUIET: ReadonlySet<string> = new Set([
  'update_form_notification',
  'reset_form_notification',
  'update_notification',
  'reset_notification',
  'set_destinations',
  'move_form',
  'ping_webhook',
  'set_form_slug',
  'delete_response',
  'delete_responses',
]);

/** Writes about a folder or a link page, never about a form on screen. */
const ELSEWHERE: ReadonlySet<string> = new Set([
  'create_folder',
  'rename_folder',
  'delete_folder',
  'create_link_page',
  'update_link_page',
  'duplicate_link_page',
  'delete_link_page',
]);

function record(v: unknown): Record<string, unknown> | null {
  if (typeof v === 'string') {
    try {
      return record(JSON.parse(v));
    } catch {
      return null;
    }
  }
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function formId(v: unknown): string | null {
  return typeof v === 'string' && FORM_ID.test(v) ? v : null;
}

/**
 * The new form's id in a create result, whatever wrapper it arrives in: the
 * structured result (`{ form: { id } }`), a JSON string of it, the MCP
 * content list, or the text summary (`Created "Leads Q1" (frm_01).`), which
 * comes first and so survives the 800 character cut. A structured id wins
 * over the summary, whose name is not escaped.
 */
export function createdFormId(output: unknown, depth = 0): string | null {
  if (output == null || depth > 3) return null;
  if (Array.isArray(output)) {
    for (const item of output) {
      const found = createdFormId(record(item)?.text ?? item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const obj = record(output);
  if (obj) {
    const form = record(obj.form);
    const direct = formId(form?.id);
    if (direct) return direct;
    const structured = record(obj.structuredContent);
    if (structured) return createdFormId(structured, depth + 1);
    if (Array.isArray(obj.content)) return createdFormId(obj.content, depth + 1);
    return null;
  }
  if (typeof output !== 'string') return null;
  // The structured form first: unlike the summary, a name cannot fake it.
  // Also inside a JSON string that was itself serialized (`\"form\"`).
  const json = /\\?"form\\?"\s*:\s*\{[^{}]*?\\?"id\\?"\s*:\s*\\?"([A-Za-z0-9_-]{1,100})\\?"/.exec(output);
  if (json?.[1]) return json[1];
  // The name is not escaped (`Created "Encuesta "NPS" (2026)" (frm_01).`): the
  // id is the parenthesis the summary's `.` or `, a copy of` follows (or the
  // end, when the cut fell right there).
  const summary = /Created "[\s\S]*?" \(([A-Za-z0-9_-]{1,100})\)(?:\.|, a copy of |$)/.exec(output);
  return summary?.[1] ?? null;
}

/** The tool name of a tool event, as the stream names it. */
export function toolNameOf(event: DaptiStreamEvent): string | null {
  const name = event.data?.tool ?? event.data?.tool_name;
  return typeof name === 'string' && name ? name : null;
}

/** The preview change one stream event asks for, or null when it changes nothing. */
export function previewChangeFor(event: DaptiStreamEvent): PreviewChange | null {
  if (event.type !== 'tool_result') return null;
  const name = toolNameOf(event);
  if (!isDformsWriteTool(name) || event.data?.success === false) return null;
  const bare = bareDformsTool(name) as string;
  const data = event.data as Record<string, unknown>;
  const input = record(data.input);
  if (CREATES.has(bare)) {
    const id = createdFormId(data.output);
    return id ? { kind: 'form', formId: id, created: true } : { kind: 'refresh' };
  }
  if (ELSEWHERE.has(bare)) return { kind: 'elsewhere' };
  const id = formId(input?.form_id);
  if (QUIET.has(bare)) return { kind: 'quiet', formId: id };
  if (bare === 'delete_form') return id ? { kind: 'deleted', formId: id } : null;
  return id ? { kind: 'form', formId: id, created: false } : { kind: 'refresh' };
}

/**
 * Whether a finished step of an answer left a form to look at (`previewChangeFor`
 * said from the tool's name alone, all a stored answer keeps): made or changed
 * one, not its notifications, its link, a folder or a removal.
 */
export function leavesForm(tool: string | null | undefined): boolean {
  const bare = bareDformsTool(tool);
  return bare !== null && isDformsWriteTool(tool) && !QUIET.has(bare) && !ELSEWHERE.has(bare) && bare !== 'delete_form';
}

/** The form a finished `publish_form` made live, or null (with nothing to publish it made nothing live). */
export function publishedFormIn(event: DaptiStreamEvent): string | null {
  if (event.type !== 'tool_result' || event.data?.success === false || bareDformsTool(toolNameOf(event)) !== 'publish_form') return null;
  const data = event.data as Record<string, unknown>;
  if (/"nothing_published\\?"\s*:\s*true/.test(JSON.stringify(data.output ?? ''))) return null;
  return formId(record(data.input)?.form_id);
}

/**
 * The one form a dForms tool that only reads was about (`get_form`,
 * `list_responses`, `get_form_analytics` with a `form_id`...), or null. A read
 * of several forms (`form_ids`, a `folder_id`) or of none (`list_forms`, the
 * whole workspace) is a list-type question: it names no form to show.
 */
export function formReadBy(event: DaptiStreamEvent): string | null {
  if (event.type !== 'tool_result' || event.data?.success === false) return null;
  const name = toolNameOf(event);
  if (bareDformsTool(name) === null || isDformsWriteTool(name)) return null;
  const input = record((event.data as Record<string, unknown>).input);
  if (!input || input.form_ids != null || input.folder_id != null) return null;
  return formId(input.form_id);
}

/**
 * The forms an earlier answer of Dapti points at, through the builder links of
 * its cards (`/admin/forms/<id>/edit`), oldest first. Used when a conversation
 * is resumed, to show the last form it worked on.
 */
export function formIdsInText(text: string): string[] {
  const ids: string[] = [];
  for (const match of text.matchAll(/\/admin\/forms\/([A-Za-z0-9_-]{1,100})\/edit\b/g)) {
    if (match[1]) ids.push(match[1]);
  }
  return ids;
}

/** What a finished tool call means for the chat's analytics. */
export type ToolAnalytics =
  | { event: 'form_created_in_chat'; formId: string | null }
  | { event: 'dapta_action_in_chat'; tool: string }
  | null;

/**
 * `form_created_in_chat` for a successful `dforms_create_form`;
 * `dapta_action_in_chat` for a successful tool that is not a dForms one (Dapti
 * reached into the rest of Dapta from here). Only on `tool_result`, so a tool
 * is counted once, when it finished.
 */
export function toolAnalyticsFor(event: DaptiStreamEvent): ToolAnalytics {
  if (event.type !== 'tool_result' || event.data?.success === false) return null;
  const name = toolNameOf(event);
  if (!name) return null;
  const bare = bareDformsTool(name);
  if (bare === 'create_form') {
    return { event: 'form_created_in_chat', formId: createdFormId((event.data as Record<string, unknown>).output) };
  }
  if (bare === null) return { event: 'dapta_action_in_chat', tool: name };
  return null;
}
