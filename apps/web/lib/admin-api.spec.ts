/**
 * What `adminApi` sends to the API, where the body carries a decision: "No,
 * gracias" to a guide's offer reaches `/finish-later` as `declinedOffer`, and
 * a plain "Lo termino después" sends no body, as older clients do.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [] }),
  headers: async () => new Headers(),
}));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('./auth-session', () => ({
  getSession: async () => ({ provider: 'local', email: 'someone@example.com' }),
  getWorkspace: async () => 'acme',
  clearSession: vi.fn(),
  authProvider: () => 'local',
}));

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe('adminApi.finishOnboardingLater', () => {
  it('sends the declined offer in the body', async () => {
    const { adminApi } = await import('./admin-api');
    await adminApi.finishOnboardingLater({ declinedOffer: true });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toMatch(/\/v1\/account\/onboarding\/finish-later$/);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ declinedOffer: true });
    expect(init.headers['content-type']).toBe('application/json');
  });

  it('a plain "later" sends no body', async () => {
    const { adminApi } = await import('./admin-api');
    await adminApi.finishOnboardingLater();
    expect(fetchMock.mock.calls[0]![1].body).toBeUndefined();
  });
});
