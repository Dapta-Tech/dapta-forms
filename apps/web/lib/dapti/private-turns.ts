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
 * It is known only once the answer reads. So while a turn is in flight
 * (`pending`), its question is hidden too, from the moment it is sent: a
 * recording first sees it starred, and sees its words only once the answer
 * ended without reading anything private.
 */
export function privateTurnsFrom(messages: readonly DaptiChatMessage[], { pending = false }: { pending?: boolean } = {}): number {
  const at = messages.findIndex(readsPrivate);
  const from = at < 0 ? Infinity : messages[at - 1]?.role === 'user' ? at - 1 : at;
  if (!pending) return from;
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i]!.role === 'user') return Math.min(from, i);
  return from;
}
