import type { DaptiChatMessage } from './chat-state';
import { daptiStepGroup, type DaptiStepGroup } from './tool-labels';

/**
 * Where a conversation with Dapti starts to hold what session recordings must
 * not show (`lib/replay-privacy.ts`): respondents' answers, webhook addresses
 * and delivery logs, and who gets the emails. Dapti retells those in its own
 * words, so no pattern finds them; what is known is which tool it read them
 * with.
 *
 * `forms` is the group of a dForms tool newer than the app's list: hidden
 * until somebody says what it reads.
 */
const PRIVATE_GROUPS: ReadonlySet<DaptiStepGroup> = new Set<DaptiStepGroup>([
  'readResponses',
  'deleteResponses',
  'exportResponses',
  'csvFile',
  'readDestinations',
  'changeDestinations',
  'testWebhook',
  'readNotifications',
  'changeNotifications',
  'forms',
]);

function readsPrivate(message: DaptiChatMessage): boolean {
  if (message.role !== 'assistant') return false;
  if (message.documents?.length || message.text.includes('dcb-responses')) return true;
  return message.tools.some((tool) => {
    const group = daptiStepGroup(tool.name);
    return group !== null && PRIVATE_GROUPS.has(group);
  });
}

/**
 * The index of the first message to hide, `Infinity` when there is none: the
 * question whose answer read something private, since it may name a respondent.
 * Every message after it is hidden too: a later question or answer may repeat
 * what was read without reading it again.
 *
 * It is known only once the answer reads, so a question is in clear in the
 * recording from the moment it is sent until then.
 */
export function privateTurnsFrom(messages: readonly DaptiChatMessage[]): number {
  const at = messages.findIndex(readsPrivate);
  if (at < 0) return Infinity;
  return messages[at - 1]?.role === 'user' ? at - 1 : at;
}
