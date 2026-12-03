import { beforeEach, describe, expect, it, vi } from 'vitest';

const hostFetch = vi.fn();
vi.mock('@/lib/auth-session', () => ({
  hostFetch: (...a: unknown[]) => hostFetch(...a),
}));

import { GET } from './route';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/workspace/current', () => {
  it('answers the workspace dForms is on now, as the shared cookie says, and nothing else', async () => {
    hostFetch.mockResolvedValue(
      json({ accountId: 'acc-2', accountName: 'Acme', email: 'someone@example.com', daptaWorkspaceId: 'ws-iam-2', role: 'owner' }),
    );
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ accountId: 'acc-2', name: 'Acme' });
    expect(hostFetch).toHaveBeenCalledWith('/v1/me');
  });

  it('answers 502 when the dForms API fails or cannot be reached, never a crash', async () => {
    hostFetch.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect((await GET()).status).toBe(502);
    hostFetch.mockResolvedValueOnce(json({ error: 'x' }, 500));
    expect((await GET()).status).toBe(502);
    hostFetch.mockResolvedValueOnce(json({ accountName: 'No id' }));
    expect((await GET()).status).toBe(502);
  });
});
