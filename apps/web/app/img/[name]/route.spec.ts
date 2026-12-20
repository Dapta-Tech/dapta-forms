import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api-url', () => ({ serverApiUrl: 'http://api.internal:4000' }));

import { GET } from './route';

const NAME = '0f8fad5b-d9cb-469f-a165-70867728950e.png';
const SIGNED = `https://bucket.example/images/${NAME}?X-Amz-Signature=abc`;

const fetchMock = vi.fn();

function call(name: string, headers: Record<string, string> = {}): Promise<Response> {
  const req = new Request(`https://forms.example.com/img/${name}`, { headers });
  return GET(req, { params: Promise.resolve({ name }) });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GET /img/[name]', () => {
  it('redirects to the signed URL, cacheable for the time the API allows, with no referrer', async () => {
    fetchMock.mockResolvedValue(Response.json({ url: SIGNED, maxAgeSec: 150 }));
    const res = await call(NAME, {
      'x-forwarded-for': '203.0.113.7, 10.0.0.1',
    });

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(SIGNED);
    expect(res.headers.get('cache-control')).toBe('public, max-age=150');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');

    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe(`http://api.internal:4000/v1/public/images/${NAME}`);
    expect(init.cache).toBe('no-store');
    expect(init.headers).toEqual({
      'x-forwarded-for': '203.0.113.7, 10.0.0.1',
    });
  });

  it('does not cache a redirect when the API gives no usable max age, and caps a long one', async () => {
    fetchMock.mockResolvedValue(Response.json({ url: SIGNED }));
    expect((await call(NAME)).headers.get('cache-control')).toBe('no-store');
    fetchMock.mockResolvedValue(Response.json({ url: SIGNED, maxAgeSec: 99_999 }));
    expect((await call(NAME)).headers.get('cache-control')).toBe('public, max-age=1800');
  });

  it('answers 404 for a name that is not <uuid>.<image ext>, without calling the API', async () => {
    for (const junk of [
      'x.png',
      `${NAME.slice(0, -4)}.svg`,
      `${NAME.toUpperCase()}`,
      '..%2Fuploads%2Fa.png',
      '',
    ]) {
      const res = await call(junk);
      expect(res.status, junk).toBe(404);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers 404 when the API does, in the visitor language, never cached', async () => {
    fetchMock.mockResolvedValue(Response.json({ error: 'NOT_FOUND' }, { status: 404 }));
    const res = await call(NAME, { 'accept-language': 'es-CO,es;q=0.9' });
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.text()).toContain('No encontrado');
  });

  it('passes a rate limit through with its retry hint', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ error: 'RATE_LIMITED' }, { status: 429, headers: { 'retry-after': '7' } }),
    );
    const res = await call(NAME);
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('7');
  });

  it('answers 503 when the API is unreachable, fails, or returns something that is not a URL', async () => {
    fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    expect((await call(NAME)).status).toBe(503);
    fetchMock.mockResolvedValueOnce(
      Response.json({ error: 'UPLOAD_UNAVAILABLE' }, { status: 503 }),
    );
    expect((await call(NAME)).status).toBe(503);
    fetchMock.mockResolvedValueOnce(Response.json({ url: 'javascript:alert(1)', maxAgeSec: 150 }));
    expect((await call(NAME)).status).toBe(503);
  });
});
