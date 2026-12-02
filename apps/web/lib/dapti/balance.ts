import 'server-only';

/**
 * The person's Dapta credit balance, read the way the Dapta app reads it, for
 * when Dapti's own answer carries `balance: null` (it could not reach billing).
 *
 * A private adapter, off unless the deployment sets both:
 *  - `IAM_BASE_URL`: the identity service (already set where sign-in is WorkOS);
 *  - `DAPTA_BACKEND_URL`: the Dapta backend that answers the balance.
 * A fork has neither, and the counter then reads "Dapta credits" with no figure.
 *
 * Three reads with the person's own IAM token: the workspace (its owning
 * account and that account's billing customer), the account when the
 * workspace does not nest it, then the balance. Any failure is null; nothing
 * here throws or blocks the chat for long.
 */

type Env = Record<string, string | undefined>;

export interface DaptaBalanceConfig {
  iamUrl: string;
  backendUrl: string;
}

function httpUrl(raw: string | undefined): string | null {
  const v = raw?.trim();
  if (!v) return null;
  try {
    const url = new URL(v);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString().replace(/\/+$/, '') : null;
  } catch {
    return null;
  }
}

export function daptaBalanceConfig(env: Env = process.env): DaptaBalanceConfig | null {
  const iamUrl = httpUrl(env.IAM_BASE_URL);
  const backendUrl = httpUrl(env.DAPTA_BACKEND_URL);
  return iamUrl && backendUrl ? { iamUrl, backendUrl } : null;
}

const TIMEOUT_MS = 4000;

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

async function getJson(fetchImpl: typeof fetch, url: string, token: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { accept: 'application/json', authorization: `Bearer ${token}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const body = (await res.json().catch(() => null)) as unknown;
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function unwrap(body: Record<string, unknown> | null): Record<string, unknown> | null {
  const data = body?.data;
  return data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : body;
}

export async function fetchDaptaBalance(p: {
  config: DaptaBalanceConfig;
  accessToken: string;
  workspaceId: string;
  fetchImpl?: typeof fetch;
}): Promise<number | null> {
  const f = p.fetchImpl ?? fetch;
  const ws = unwrap(await getJson(f, `${p.config.iamUrl}/workspace/${encodeURIComponent(p.workspaceId)}`, p.accessToken));
  const accountId = str(ws?.account_id);
  if (!accountId) return null;
  const nested = ws?.account && typeof ws.account === 'object' ? (ws.account as Record<string, unknown>) : null;
  let customer = str(nested?.stripe_customer_id);
  if (!customer) {
    const account = unwrap(await getJson(f, `${p.config.iamUrl}/account/${encodeURIComponent(accountId)}`, p.accessToken));
    customer = str(account?.stripe_customer_id);
  }
  // The Dapta app sends an empty customer when the account has none; so does this.
  const url = `${p.config.backendUrl}/billing/${encodeURIComponent(accountId)}/balance?customer_id=${encodeURIComponent(customer ?? '')}`;
  const balance = unwrap(await getJson(f, url, p.accessToken));
  const credits = balance?.available_credits_ledger;
  return typeof credits === 'number' && Number.isFinite(credits) ? credits : null;
}
