import 'server-only';
import type { DaptiChatConfig } from './config';
import { DAPTI_DEVICES, type DaptiDevice } from './context';
import { DAPTI_MAX_QUESTION_CHARS } from './long-message';
import { parseOnboardingTurn, type DaptiOnboardingTurn } from './onboarding-context';
import { parseSuggestionTurn, type DaptiSuggestionTurn } from './suggestions';

/**
 * The request the dForms server sends to Dapti for one chat message, and the
 * check of what the browser asked for. Kept apart from the route so both are
 * tested without a server.
 */

/** What the browser may send: the message and where it is, never identity or context text. */
export interface DaptiChatInput {
  question: string;
  conversationId: string | null;
  formId: string | null;
  timezone: string | null;
  liteUpgradeAck: boolean;
  /** Which of the two "What is Dapta?" turns this is; absent on every other turn. */
  whatIsDapta?: 1 | 2;
  /**
   * The dForms workspace the tab shows (its account id): the route refuses the
   * turn when dForms is on another one now. Absent when the tab pinned none.
   */
  workspaceId?: string;
  /**
   * A turn of the scripted onboarding (`onboarding-context.ts`): typed and
   * validated fields the route writes into the context line. Absent on every
   * other turn.
   */
  onboarding?: DaptiOnboardingTurn;
  /**
   * A turn sent from a chip of the empty chat (`suggestions.ts`): which one,
   * and the language it was shown in. The route reads the full request from
   * the catalog into the context. Absent on every other turn.
   */
  suggestion?: DaptiSuggestionTurn;
  /** The screen it was sent from; anything but the two known values is dropped. */
  device?: DaptiDevice;
}

/** Long enough for a pasted brief; past it a message is refused, not cut (the composer counts to the same number). */
export const MAX_QUESTION_CHARS = DAPTI_MAX_QUESTION_CHARS;

const ID = /^[A-Za-z0-9_-]{1,100}$/;
const TIMEZONE = /^[A-Za-z0-9_+\-/]{1,64}$/;

function optionalId(v: unknown): string | null | undefined {
  if (v === undefined || v === null || v === '') return null;
  return typeof v === 'string' && ID.test(v) ? v : undefined;
}

/**
 * Whether the browser's body carries a question past the limit, trimmed as
 * `parseDaptiChatInput` reads it: the route answers 413 `TOO_LONG` for it,
 * not 400, so the chat can say why.
 */
export function isTooLongQuestion(body: unknown): boolean {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const question = (body as Record<string, unknown>).question;
  return typeof question === 'string' && question.trim().length > MAX_QUESTION_CHARS;
}

/** The browser's body as a chat input, or null when it is not one. */
export function parseDaptiChatInput(body: unknown): DaptiChatInput | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const question = typeof b.question === 'string' ? b.question.trim() : '';
  if (!question || question.length > MAX_QUESTION_CHARS) return null;
  const conversationId = optionalId(b.conversationId);
  const formId = optionalId(b.formId);
  const workspaceId = optionalId(b.workspaceId);
  if (conversationId === undefined || formId === undefined || workspaceId === undefined) return null;
  // Half a contract is no contract: a malformed onboarding refuses the turn.
  const onboarding = parseOnboardingTurn(b.onboarding);
  if (onboarding === undefined) return null;
  const suggestion = parseSuggestionTurn(b.suggestion);
  if (suggestion === undefined) return null;
  const timezone = typeof b.timezone === 'string' && TIMEZONE.test(b.timezone) ? b.timezone : null;
  const input: DaptiChatInput = { question, conversationId, formId, timezone, liteUpgradeAck: b.liteUpgradeAck === true };
  if (b.whatIsDapta === 1 || b.whatIsDapta === 2) input.whatIsDapta = b.whatIsDapta;
  if (workspaceId) input.workspaceId = workspaceId;
  if (onboarding) input.onboarding = onboarding;
  if (suggestion) input.suggestion = suggestion;
  const device = DAPTI_DEVICES.find((d) => d === b.device);
  if (device) input.device = device;
  return input;
}

export interface DaptiStreamRequest {
  url: string;
  init: { method: 'POST'; headers: Record<string, string>; body: string };
}

/**
 * Every dForms turn runs on the Lite tier. Dapti forces it server side for a
 * dForms turn whatever the request says; asking for it here too keeps a turn
 * on Lite even if that ever changes.
 */
export const DAPTI_MODEL_TIER = 'lite';

/**
 * The stream call: the person's own IAM token (absent on the local dev
 * provider, which has none, and Dapti then refuses the turn), the surface key
 * that makes the turn a dForms one, and the telemetry-only platform header.
 */
export function buildDaptiStreamRequest(p: {
  config: DaptiChatConfig;
  accessToken: string | null;
  workspaceId: string;
  input: DaptiChatInput;
  context: string;
}): DaptiStreamRequest {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'text/event-stream',
    'x-dforms-surface-key': p.config.surfaceKey,
    'x-client-platform': 'dforms',
  };
  if (p.accessToken) headers.authorization = `Bearer ${p.accessToken}`;
  const body: Record<string, unknown> = {
    question: p.input.question,
    agent: 'dapti',
    conversation_id: p.input.conversationId,
    context_injection: p.context,
    user_timezone: p.input.timezone,
    model_tier: DAPTI_MODEL_TIER,
  };
  if (p.input.liteUpgradeAck) body.lite_upgrade_ack = true;
  return {
    url: `${p.config.apiUrl}/dapti/workspaces/${encodeURIComponent(p.workspaceId)}/chat/stream`,
    init: { method: 'POST', headers, body: JSON.stringify(body) },
  };
}
