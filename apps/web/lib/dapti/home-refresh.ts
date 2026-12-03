import type { DaptiStreamEvent } from './sse';
import { isDformsWriteTool } from './write-tools';

/**
 * When the home reads its page data again (`router.refresh()`): the FORMS and
 * TOTAL SUBMISSIONS figures and Recent activity come from the server page, so
 * after Dapti created, duplicated or deleted forms, or deleted responses, they
 * lag until a reload. The home refreshes once at the end of a turn with any
 * dForms write that went through, never in the middle of a stream. Pure, so
 * every event shape is tested without a browser.
 */

/** Whether a stream event is a dForms write that went through (a `tool_result` of the `WRITE` class). */
export function isDformsWriteResult(event: DaptiStreamEvent): boolean {
  if (event.type !== 'tool_result' || event.data?.success === false) return false;
  const name = event.data?.tool ?? event.data?.tool_name;
  return isDformsWriteTool(name);
}

/** Whether a stored answer (found again after a drop or a reload) ran a dForms write. */
export function replyWroteDforms(reply: { tools: readonly { name: string; status: string }[] }): boolean {
  return reply.tools.some((tool) => tool.status === 'done' && isDformsWriteTool(tool.name));
}
