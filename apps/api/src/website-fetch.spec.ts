/**
 * The website fetch guard: which addresses count as public, which URLs are
 * refused before any request, and how a read behaves against a real local
 * server (redirects, deadline, body cap, compression). No live network: the
 * local server is reached through a test policy that allows 127.0.0.1 and
 * any port, and every other address still goes through `isPublicAddress`.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_POLICY,
  isPublicAddress,
  MAX_REDIRECTS,
  normalizeWebsiteUrl,
  safeFetch,
  WebsiteFetchError,
  type FetchPolicy,
  type Resolver,
} from './website-fetch';

describe('isPublicAddress', () => {
  it.each([
    ['93.184.216.34', true],
    ['8.8.8.8', true],
    ['2606:4700::1111', true],
    ['2a00:1450:4001:80b::200e', true],
  ])('lets a public address through: %s', (ip, ok) => expect(isPublicAddress(ip)).toBe(ok));

  it.each([
    '127.0.0.1',
    '127.255.0.9',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254', // cloud metadata
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '192.0.2.10',
    '198.18.0.1',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    'fec0::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1', // the same address, as Node's URL parser writes it
    '::ffff:a9fe:a9fe', // 169.254.169.254 mapped
    '::ffff:10.0.0.1',
    '::127.0.0.1',
    '64:ff9b::a9fe:a9fe', // NAT64 of the metadata address
    '64:ff9b::7f00:1',
    '2001:db8::1',
    '2001::1', // Teredo
    '2002:7f00:1::1', // 6to4 of 127.0.0.1
    'not-an-ip',
    '',
  ])('refuses %s', (ip) => expect(isPublicAddress(ip)).toBe(false));
});

describe('normalizeWebsiteUrl', () => {
  it('assumes https for a bare domain, and keeps an explicit scheme', () => {
    expect(normalizeWebsiteUrl('acme.com').toString()).toBe('https://acme.com/');
    expect(normalizeWebsiteUrl('  http://acme.com/about ').toString()).toBe('http://acme.com/about');
    expect(normalizeWebsiteUrl('acme.com:443/x').toString()).toBe('https://acme.com/x');
  });

  it.each([
    ['ftp://acme.com', /http and https/],
    ['javascript:alert(1)', /http and https/],
    ['file:///etc/passwd', /http and https/],
    // Built at run time: a literal user:password URL reads as a leaked credential to the secret scan.
    [['https://user', 'pass@acme.com'].join(':'), /user name or password/],
    ['https://acme.com:8443/', /standard ports/],
    ['http://acme.com:22/', /standard ports/],
    ['', /address of a website/],
    ['https://', /not a website address/],
  ])('refuses %s with URL_NOT_ALLOWED', (raw, message) => {
    let err: unknown;
    try {
      normalizeWebsiteUrl(raw);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(WebsiteFetchError);
    expect((err as WebsiteFetchError).code).toBe('URL_NOT_ALLOWED');
    expect((err as WebsiteFetchError).status).toBe(400);
    expect((err as Error).message).toMatch(message);
  });
});

// ── Against a local server ──────────────────────────────────────────────────

type Route = (req: IncomingMessage, res: ServerResponse) => void;

let server: Server;
let port = 0;
const routes = new Map<string, Route>();
const hits: string[] = [];

/** Names the specs use: `site.test` is the local server, `internal.test` a private address, `rebind.test` one public and one private. */
const ADDRESSES: Record<string, string[]> = {
  'site.test': ['127.0.0.1'],
  'internal.test': ['10.0.0.5'],
  'metadata.test': ['169.254.169.254'],
  'rebind.test': ['93.184.216.34', '10.0.0.5'],
};
const resolve: Resolver = async (host) => {
  const list = ADDRESSES[host];
  if (!list) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND' });
  return list.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
};
/** The local server is allowed; every other address is judged as in production. */
const POLICY: FetchPolicy = {
  isAllowedAddress: (ip) => ip === '127.0.0.1' || isPublicAddress(ip),
  allowedPorts: null,
  resolve,
};
/** Production's address rule, the test resolver: 127.0.0.1 is refused. */
const STRICT: FetchPolicy = { ...DEFAULT_POLICY, allowedPorts: null, resolve };

const opts = (over: Partial<Parameters<typeof safeFetch>[1]> = {}) => ({
  deadline: Date.now() + 3_000,
  maxBytes: 100_000,
  accept: 'text/html',
  policy: POLICY,
  ...over,
});
const site = (path: string) => `http://site.test:${port}${path}`;

async function failure(work: Promise<unknown>): Promise<WebsiteFetchError> {
  try {
    await work;
  } catch (e) {
    if (e instanceof WebsiteFetchError) return e;
    throw e;
  }
  throw new Error('expected the read to fail');
}

beforeAll(async () => {
  server = createServer((req, res) => {
    hits.push(req.url ?? '');
    const route = routes.get((req.url ?? '').split('?')[0]!);
    if (route) return route(req, res);
    res.writeHead(404).end('nope');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;

  routes.set('/page', (req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<title>Hi</title><p>${req.headers['user-agent']}</p>`);
  });
  routes.set('/hop', (_req, res) => res.writeHead(302, { location: '/page' }).end());
  routes.set('/loop', (_req, res) => res.writeHead(301, { location: '/loop' }).end());
  routes.set('/to-internal', (_req, res) => res.writeHead(302, { location: 'http://internal.test/admin' }).end());
  routes.set('/to-metadata-ip', (_req, res) => res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' }).end());
  routes.set('/to-mapped-ip', (_req, res) => res.writeHead(307, { location: 'http://[::ffff:127.0.0.1]/' }).end());
  routes.set('/to-ftp', (_req, res) => res.writeHead(302, { location: 'ftp://site.test/x' }).end());
  routes.set('/slow', () => {
    // Never answers.
  });
  routes.set('/big', (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html>' + 'x'.repeat(500_000));
  });
  routes.set('/bomb', (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' });
    res.end(gzipSync(Buffer.alloc(20_000_000, 'a')));
  });
  routes.set('/gzip', (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' });
    res.end(gzipSync('<title>Zipped</title>'));
  });
  routes.set('/error', (_req, res) => res.writeHead(503).end('down'));
  routes.set('/br', (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'br' });
    res.end(brotliCompressSync('<title>Brotli</title>'));
  });
  routes.set('/deflate', (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'deflate' });
    res.end(deflateSync('<title>Deflate</title>'));
  });
  routes.set('/stacked', (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip, br' });
    res.end(brotliCompressSync(gzipSync('<title>Twice</title>')));
  });
  routes.set('/exact', (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('x'.repeat(1000));
  });
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

describe('safeFetch', () => {
  it('reads a page with a browser User-Agent, and says where it came from', async () => {
    const res = await safeFetch(site('/page'), opts());
    expect(res.status).toBe(200);
    expect(res.contentType).toBe('text/html');
    expect(res.charset).toBe('utf-8');
    expect(res.body.toString()).toContain('Mozilla/5.0');
    expect(res.url).toBe(site('/page'));
    expect(res.truncated).toBe(false);
  });

  it('follows a redirect and reports the final URL', async () => {
    const res = await safeFetch(site('/hop'), opts());
    expect(res.url).toBe(site('/page'));
  });

  it(`gives up after ${MAX_REDIRECTS} redirects`, async () => {
    const err = await failure(safeFetch(site('/loop'), opts()));
    expect(err.code).toBe('WEBSITE_UNREADABLE');
    expect(err.message).toMatch(/redirected more than/);
  });

  it('refuses a redirect to a name that resolves to a private address, without connecting to it', async () => {
    const err = await failure(safeFetch(site('/to-internal'), opts()));
    expect(err.code).toBe('URL_NOT_ALLOWED');
    expect(err.status).toBe(400);
  });

  it('refuses a redirect to a metadata IP literal and to an IPv4-mapped loopback literal', async () => {
    expect((await failure(safeFetch(site('/to-metadata-ip'), opts()))).code).toBe('URL_NOT_ALLOWED');
    // POLICY lets exactly 127.0.0.1 through, so the first hop is served and
    // only the redirect to the same machine, written as IPv6, is refused.
    const before = hits.length;
    expect((await failure(safeFetch(site('/to-mapped-ip'), opts()))).code).toBe('URL_NOT_ALLOWED');
    expect(hits.slice(before)).toEqual(['/to-mapped-ip']);
  });

  it.each(['2130706433', '0x7f.1', '0177.0.0.1', '127.1', '0x7f000001'])(
    'refuses the loopback written as %s, before any request',
    async (host) => {
      const before = hits.length;
      expect((await failure(safeFetch(`http://${host}:${port}/page`, opts({ policy: STRICT })))).code).toBe('URL_NOT_ALLOWED');
      expect(hits.length).toBe(before);
    },
  );

  it('refuses a redirect to another scheme', async () => {
    expect((await failure(safeFetch(site('/to-ftp'), opts()))).code).toBe('URL_NOT_ALLOWED');
  });

  it('refuses loopback under the production rule, before any request reaches the server', async () => {
    const before = hits.length;
    expect((await failure(safeFetch(site('/page'), opts({ policy: STRICT })))).code).toBe('URL_NOT_ALLOWED');
    expect((await failure(safeFetch(`http://127.0.0.1:${port}/page`, opts({ policy: STRICT })))).code).toBe('URL_NOT_ALLOWED');
    expect(hits.length).toBe(before);
  });

  it('refuses a name when any of its addresses is private (a rebinding name answering two)', async () => {
    const before = hits.length;
    expect((await failure(safeFetch(`http://rebind.test:${port}/page`, opts()))).code).toBe('URL_NOT_ALLOWED');
    expect(hits.length).toBe(before);
  });

  it('refuses the metadata name and a port outside 80 and 443 under the default ports', async () => {
    expect((await failure(safeFetch('http://metadata.test/', opts()))).code).toBe('URL_NOT_ALLOWED');
    expect((await failure(safeFetch(site('/page'), opts({ policy: { ...POLICY, allowedPorts: new Set([80, 443]) } })))).code).toBe(
      'URL_NOT_ALLOWED',
    );
  });

  it('says so when no website answers at a name', async () => {
    const err = await failure(safeFetch('http://nowhere.test/', opts()));
    expect(err.code).toBe('WEBSITE_UNREADABLE');
    expect(err.status).toBe(422);
  });

  it('gives up at the deadline', async () => {
    const started = Date.now();
    const err = await failure(safeFetch(site('/slow'), opts({ deadline: Date.now() + 300 })));
    expect(err.code).toBe('WEBSITE_UNREADABLE');
    expect(err.message).toMatch(/too long/);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('cuts an oversized body at the cap and says it was cut', async () => {
    const res = await safeFetch(site('/big'), opts({ maxBytes: 10_000 }));
    expect(res.body.length).toBe(10_000);
    expect(res.truncated).toBe(true);
  });

  it('counts the cap after decompression, so a small gzip cannot inflate into memory', async () => {
    const res = await safeFetch(site('/bomb'), opts({ maxBytes: 50_000 }));
    expect(res.body.length).toBe(50_000);
    expect(res.truncated).toBe(true);
  });

  it('decompresses gzip', async () => {
    const res = await safeFetch(site('/gzip'), opts());
    expect(res.body.toString()).toBe('<title>Zipped</title>');
  });

  it('decompresses brotli and deflate, and refuses stacked encodings it cannot undo', async () => {
    expect((await safeFetch(site('/br'), opts())).body.toString()).toBe('<title>Brotli</title>');
    expect((await safeFetch(site('/deflate'), opts())).body.toString()).toBe('<title>Deflate</title>');
    expect((await failure(safeFetch(site('/stacked'), opts()))).code).toBe('WEBSITE_UNREADABLE');
  });

  it('does not call a body that ends exactly at the cap truncated', async () => {
    const res = await safeFetch(site('/exact'), opts({ maxBytes: 1000 }));
    expect(res.body.length).toBe(1000);
    expect(res.truncated).toBe(false);
  });

  it('reports the status of a page that is not there', async () => {
    const err = await failure(safeFetch(site('/error'), opts()));
    expect(err.code).toBe('WEBSITE_UNREADABLE');
    expect(err.message).toContain('503');
  });
});
