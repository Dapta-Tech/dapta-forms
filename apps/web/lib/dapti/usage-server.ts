import 'server-only';
import { adminApi } from '@/lib/admin-api';
import { getSession } from '@/lib/auth-session';
import { claudeDirectoryUrl } from '@/lib/developer-skill/mcp-connect';
import type { DaptiUsage } from './chat-state';
import { daptaBalanceConfig, fetchDaptaBalance } from './balance';
import { daptiChatConfig, type DaptiChatConfig } from './config';
import { usageFromJson, type DaptiUsageLinks, type DaptiUsageSetup } from './usage';
import { buildDaptiUsageRequest, type DaptiUsageCall } from './usage-upstream';

/**
 * The server half of the Dapti allowance: reading the counter, saying yes to
 * credits, the "What is Dapta?" bonus, and what the home hands the chat on
 * first paint. The person's token and the surface key stay here.
 */

const TIMEOUT_MS = 5000;

export type { DaptiUsageLinks, DaptiUsageSetup };

/** The connect guide is the fallback for both apps: it has a tab for each. */
const CONNECT_GUIDE = '/admin/developers/connect';

export function daptiUsageLinks(env: Record<string, string | undefined> = process.env): DaptiUsageLinks {
  let memory: string | null = null;
  const platform = env.NEXT_PUBLIC_PLATFORM_URL?.trim();
  if (platform) {
    try {
      const url = new URL(platform);
      if (url.protocol === 'https:' || url.protocol === 'http:') memory = new URL('/account-settings/dapti', url).toString();
    } catch {
      memory = null;
    }
  }
  return { claude: claudeDirectoryUrl(env) ?? CONNECT_GUIDE, chatgpt: CONNECT_GUIDE, memory };
}

/** The person's IAM token, when the session has one (the local dev provider has none). */
export async function daptiAccessToken(): Promise<string | null> {
  const session = await getSession();
  return session?.provider === 'workos' ? session.accessToken : null;
}

/** One allowance call to Dapti. Null when Dapti could not be reached at all. */
export async function callDaptiUsage(p: {
  config: DaptiChatConfig;
  accessToken: string | null;
  workspaceId: string;
  call: DaptiUsageCall;
}): Promise<Response | null> {
  const r = buildDaptiUsageRequest(p);
  return fetch(r.url, { ...r.init, cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
}

/**
 * The counter's data. On credits with no balance in Dapti's answer, the
 * balance is read from Dapta billing (`balance.ts`) when the deployment has it.
 * Free messages never mention credits, so no balance is read for them.
 */
export async function readDaptiUsage(p: {
  config: DaptiChatConfig;
  accessToken: string | null;
  workspaceId: string;
}): Promise<DaptiUsage | null> {
  const res = await callDaptiUsage({ ...p, call: 'usage' });
  if (!res?.ok) return null;
  const usage = usageFromJson(await res.json().catch(() => null));
  if (!usage) return null;
  return usage.mode === 'credits' && usage.balance === null
    ? { ...usage, balance: await fillBalance(p) }
    : usage;
}

/** The Dapta balance read directly, or null when it cannot be. */
export async function fillBalance(p: { accessToken: string | null; workspaceId: string }): Promise<number | null> {
  const config = daptaBalanceConfig();
  if (!config || !p.accessToken) return null;
  return fetchDaptaBalance({ config, accessToken: p.accessToken, workspaceId: p.workspaceId });
}

/**
 * Everything the chat needs on first paint, or null when the chat is off.
 * Each part fails on its own: no counter yet, or no memory note, never an
 * error on the home.
 *
 * Without a Dapta workspace there is no Dapti to remember anything: no
 * counter, and the memory note is neither read nor shown (so it is never
 * stored as seen either, and still shows once the workspace is linked).
 */
export async function loadDaptiUsageSetup(p: {
  workspaceId: string | null | undefined;
  locale: 'es' | 'en';
}): Promise<DaptiUsageSetup | null> {
  const config = daptiChatConfig();
  if (!config) return null;
  const links = daptiUsageLinks();
  const workspaceId = p.workspaceId;
  if (!workspaceId) return { usage: null, links, showMemoryNotice: false, locale: p.locale };
  const accessToken = await daptiAccessToken();
  const [usage, notice] = await Promise.all([
    readDaptiUsage({ config, accessToken, workspaceId }).catch(() => null),
    adminApi.notice('dapti-memory').catch(() => null),
  ]);
  return {
    usage,
    links,
    // Unread (the API failed): not shown, so a person is never shown it twice.
    showMemoryNotice: notice !== null && !notice.seen,
    locale: p.locale,
  };
}
