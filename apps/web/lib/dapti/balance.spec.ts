import { describe, expect, it, vi } from 'vitest';
import { daptaBalanceConfig, fetchDaptaBalance } from './balance';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const config = { iamUrl: 'https://iam.example.com', backendUrl: 'https://backend.example.com' };
const TOKEN = 'iam-token';

describe('daptaBalanceConfig', () => {
  it('is off unless both the identity service and the Dapta backend are set', () => {
    expect(daptaBalanceConfig({})).toBeNull();
    expect(daptaBalanceConfig({ IAM_BASE_URL: 'https://iam.example.com' })).toBeNull();
    expect(daptaBalanceConfig({ DAPTA_BACKEND_URL: 'https://backend.example.com' })).toBeNull();
    expect(daptaBalanceConfig({ IAM_BASE_URL: 'ftp://x', DAPTA_BACKEND_URL: 'https://backend.example.com' })).toBeNull();
    expect(
      daptaBalanceConfig({ IAM_BASE_URL: 'https://iam.example.com/', DAPTA_BACKEND_URL: 'https://backend.example.com/' }),
    ).toEqual(config);
  });
});

describe('fetchDaptaBalance', () => {
  it('reads the workspace, then the balance of its account, with the person\'s own token', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url === 'https://iam.example.com/workspace/ws-1')
        return json({ id: 'ws-1', account_id: 'acc-9', account: { stripe_customer_id: 'cus_1' } });
      if (url === 'https://backend.example.com/billing/acc-9/balance?customer_id=cus_1')
        return json({ data: { available_credits_ledger: 6840 } });
      return json({}, 404);
    });
    const balance = await fetchDaptaBalance({ config, accessToken: TOKEN, workspaceId: 'ws-1', fetchImpl: fetchImpl as never });
    expect(balance).toBe(6840);
    for (const [, init] of fetchImpl.mock.calls as unknown as [string, RequestInit][]) {
      expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    }
  });

  it('asks for the account when the workspace does not nest its billing customer', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith('/workspace/ws-1')) return json({ data: { id: 'ws-1', account_id: 'acc-9' } });
      if (url.endsWith('/account/acc-9')) return json({ id: 'acc-9', stripe_customer_id: 'cus_2' });
      if (url.endsWith('/billing/acc-9/balance?customer_id=cus_2')) return json({ data: { available_credits_ledger: 0 } });
      return json({}, 404);
    });
    expect(await fetchDaptaBalance({ config, accessToken: TOKEN, workspaceId: 'ws-1', fetchImpl: fetchImpl as never })).toBe(0);
  });

  it('is null on any failure, never a throw', async () => {
    const down = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    expect(await fetchDaptaBalance({ config, accessToken: TOKEN, workspaceId: 'ws-1', fetchImpl: down as never })).toBeNull();
    const noAccount = vi.fn(async () => json({ id: 'ws-1' }));
    expect(await fetchDaptaBalance({ config, accessToken: TOKEN, workspaceId: 'ws-1', fetchImpl: noAccount as never })).toBeNull();
    const billingDown = vi.fn(async (url: string) =>
      url.includes('/workspace/') ? json({ account_id: 'acc-9', account: { stripe_customer_id: 'c' } }) : json({ error: 'x' }, 500),
    );
    expect(await fetchDaptaBalance({ config, accessToken: TOKEN, workspaceId: 'ws-1', fetchImpl: billingDown as never })).toBeNull();
  });
});
