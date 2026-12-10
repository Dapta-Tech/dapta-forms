/**
 * Reading a page of someone else's website, safely, for the website branding
 * reader (`website-branding.ts`).
 *
 * The URL comes from a member of a workspace (or from their agent), and the
 * API runs inside the deployment's network, so an unguarded fetch is a
 * server-side request forgery primitive: `http://169.254.169.254/` (cloud
 * metadata), `http://10.0.0.5/`, a cluster hostname, or a public name that
 * resolves, or redirects, to any of those. The guard:
 *
 *   - only `http:` and `https:`, only ports 80 and 443, no credentials in the
 *     URL;
 *   - every address a host resolves to must be a public unicast address
 *     (`isPublicAddress`): one private, loopback, link-local, metadata,
 *     reserved, multicast or IPv4-embedding IPv6 address refuses the host;
 *   - the check runs INSIDE the connection's own DNS lookup (`lookup` on the
 *     request), so the address that was checked is the address connected to:
 *     a name cannot answer a public address to a check and a private one to
 *     the connection (DNS rebinding). An IP literal, which Node never looks
 *     up, is checked before the request;
 *   - redirects are followed by hand, at most `MAX_REDIRECTS`, each hop
 *     checked again by the same rules;
 *   - one deadline for the whole read, a body cap counted after
 *     decompression (a small gzip cannot inflate into memory), and no cookies;
 *   - agents of its own, without keep-alive and without any proxy, so no
 *     socket is reused past the lookup and no proxy resolves the host for us
 *     (the global agent may follow `NODE_USE_ENV_PROXY`).
 *
 * Nothing read is stored. Tests inject `policy` (which addresses and ports
 * pass) and a resolver; production uses the defaults.
 */
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { Agent as HttpAgent, request as httpRequest, type IncomingMessage } from 'node:http';
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import type { Readable } from 'node:stream';

/** How many redirects a read follows before it gives up. */
export const MAX_REDIRECTS = 5;

/** A browser's User-Agent: many sites answer a bare client with a challenge page instead of their HTML. */
export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export type WebsiteErrorCode = 'URL_NOT_ALLOWED' | 'WEBSITE_UNREADABLE';

/** Why a website could not be read. `URL_NOT_ALLOWED` is the caller's URL (400); the rest is the site (422). */
export class WebsiteFetchError extends Error {
  constructor(
    readonly code: WebsiteErrorCode,
    message: string,
    /** The HTTP status the website answered with, when it answered one that is not a success. */
    readonly upstreamStatus?: number,
  ) {
    super(message);
    this.name = 'WebsiteFetchError';
  }

  get status(): 400 | 422 {
    return this.code === 'URL_NOT_ALLOWED' ? 400 : 422;
  }
}

const notAllowed = (message: string) => new WebsiteFetchError('URL_NOT_ALLOWED', message);
const unreadable = (message: string, upstreamStatus?: number) => new WebsiteFetchError('WEBSITE_UNREADABLE', message, upstreamStatus);

// --- Which addresses are public --------------------------------------------------

/** IPv4 ranges that are never a public website: [first octets as a number, prefix length]. */
const V4_BLOCKED: ReadonlyArray<[string, number]> = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, cloud metadata (169.254.169.254)
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, broadcast
];

function v4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

const V4_BLOCKED_INT = V4_BLOCKED.map(([base, bits]) => {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return { base: (v4ToInt(base)! & mask) >>> 0, mask };
});

function isPublicV4(n: number): boolean {
  return !V4_BLOCKED_INT.some(({ base, mask }) => ((n & mask) >>> 0) === base);
}

/** An IPv6 address as its 16 bytes, or null. Accepts `::` and a trailing dotted IPv4. */
function v6Bytes(ip: string): number[] | null {
  let s = ip.toLowerCase();
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  let tail: number[] = [];
  const dotted = s.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (dotted) {
    const n = v4ToInt(dotted[2]!);
    if (n === null) return null;
    tail = [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    s = dotted[1]!.endsWith('::') ? dotted[1]! : dotted[1]!.slice(0, -1);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const words = (part: string) => (part === '' ? [] : part.split(':'));
  const head = words(halves[0]!);
  const rest = halves.length === 2 ? words(halves[1]!) : [];
  const groups = 8 - tail.length / 2;
  const missing = groups - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 0) return null;
  const all = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  const bytes: number[] = [];
  for (const w of all) {
    if (!/^[0-9a-f]{1,4}$/.test(w)) return null;
    const v = parseInt(w, 16);
    bytes.push(v >> 8, v & 255);
  }
  bytes.push(...tail);
  return bytes.length === 16 ? bytes : null;
}

const v4Of = (b: number[], at: number) => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;

function isPublicV6(b: number[]): boolean {
  const zeros = (from: number, to: number) => b.slice(from, to).every((x) => x === 0);
  // ::ffff:a.b.c.d (IPv4-mapped) and ::a.b.c.d (IPv4-compatible, :: and ::1 among them): judge the IPv4.
  if (zeros(0, 10) && b[10] === 0xff && b[11] === 0xff) return isPublicV4(v4Of(b, 12));
  if (zeros(0, 12)) return false;
  // 64:ff9b::/96 (NAT64) carries an IPv4 a gateway would reach for us.
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && zeros(4, 12)) return isPublicV4(v4Of(b, 12));
  // Only global unicast (2000::/3) is a website; that leaves out ULA fc00::/7,
  // link-local fe80::/10, site-local fec0::/10, multicast ff00::/8, 64:ff9b:1::/48.
  if ((b[0]! & 0xe0) !== 0x20) return false;
  const word0 = (b[0]! << 8) | b[1]!;
  const word1 = (b[2]! << 8) | b[3]!;
  if (word0 === 0x2001 && word1 === 0x0db8) return false; // documentation
  if (word0 === 0x2001 && word1 < 0x0200) return false; // 2001::/23 IETF: Teredo, ORCHID, benchmarking
  if (word0 === 0x2002) return false; // 6to4 embeds any IPv4
  return true;
}

/** True only for a public unicast address: anything a website on the internet may answer from. */
export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) {
    const n = v4ToInt(ip);
    return n !== null && isPublicV4(n);
  }
  if (kind === 6) {
    const b = v6Bytes(ip);
    return b !== null && isPublicV6(b);
  }
  return false;
}

// --- Policy -----------------------------------------------------------------------

export type Resolver = (hostname: string) => Promise<LookupAddress[]>;

export interface FetchPolicy {
  /** Whether a resolved (or literal) address may be connected to. */
  isAllowedAddress: (ip: string) => boolean;
  /** Ports a URL may name. `null` allows any (tests only). */
  allowedPorts: ReadonlySet<number> | null;
  /** The DNS lookup. */
  resolve: Resolver;
}

const systemResolver: Resolver = (hostname) =>
  new Promise((resolve, reject) => {
    dnsLookup(hostname, { all: true, verbatim: true }, (err, addresses) => (err ? reject(err) : resolve(addresses)));
  });

export const DEFAULT_POLICY: FetchPolicy = {
  isAllowedAddress: isPublicAddress,
  allowedPorts: new Set([80, 443]),
  resolve: systemResolver,
};

/** Marks the lookup's own refusal, so the request's error handler can tell it from a network failure. */
class BlockedAddress extends Error {}

/**
 * The URL a member typed, made absolute: a bare `example.com` becomes
 * `https://example.com/`. Refuses anything that is not a plain public web
 * address before any request is made.
 */
export function normalizeWebsiteUrl(raw: string, policy: Pick<FetchPolicy, 'allowedPorts'> = DEFAULT_POLICY): URL {
  const text = raw.trim();
  if (!text) throw notAllowed('Send the address of a website, such as https://example.com.');
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^/:]+:\d+(?:[/?#]|$)/.test(text) ? text : `https://${text.replace(/^\/+/, '')}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw notAllowed('That is not a website address. Send one such as https://example.com.');
  }
  checkUrl(url, policy);
  return url;
}

function checkUrl(url: URL, policy: Pick<FetchPolicy, 'allowedPorts'>): void {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw notAllowed('Only http and https websites can be read.');
  if (url.username || url.password) throw notAllowed('A website address with a user name or password cannot be read.');
  if (!url.hostname) throw notAllowed('That is not a website address. Send one such as https://example.com.');
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
  if (policy.allowedPorts && !policy.allowedPorts.has(port)) throw notAllowed('Only websites on the standard ports (80 and 443) can be read.');
}

const hostOf = (url: URL) => url.hostname.replace(/^\[|\]$/g, '');

/** The connection's lookup: resolves, refuses the host when ANY address is not allowed, and connects to an address it checked. */
function guardedLookup(policy: FetchPolicy): LookupFunction {
  return ((hostname: string, options: { all?: boolean } | number | undefined, callback: (...args: unknown[]) => void) => {
    const all = typeof options === 'object' && options !== null && options.all === true;
    policy.resolve(hostname).then(
      (addresses) => {
        if (addresses.length === 0) return callback(Object.assign(new Error(`${hostname} has no address`), { code: 'ENOTFOUND' }));
        if (addresses.some((a) => !policy.isAllowedAddress(a.address))) return callback(new BlockedAddress(hostname));
        if (all) return callback(null, addresses);
        return callback(null, addresses[0]!.address, addresses[0]!.family);
      },
      (err: unknown) => callback(err),
    );
  }) as unknown as LookupFunction;
}

// --- Reading ------------------------------------------------------------------------

export interface FetchOptions {
  /** The moment (epoch ms) the read gives up, redirects included. */
  deadline: number;
  /** Body bytes kept, after decompression. More is cut, and `truncated` says so. */
  maxBytes: number;
  /** What the `Accept` header asks for. */
  accept: string;
  policy?: FetchPolicy;
  now?: () => number;
}

export interface FetchedResource {
  /** Where the body came from, after redirects. */
  url: string;
  status: number;
  /** The `Content-Type` media type, lower case, without parameters. Empty when absent. */
  contentType: string;
  /** The `charset` of `Content-Type`, when it names one. */
  charset: string | null;
  body: Buffer;
  truncated: boolean;
}

/** The function the branding reader fetches with. The default is `safeFetch`; specs pass a fake. */
export type WebsiteFetcher = (url: string, opts: FetchOptions) => Promise<FetchedResource>;

/** Read one URL under the guard, following redirects by hand. */
export const safeFetch: WebsiteFetcher = async (rawUrl, opts) => {
  const policy = opts.policy ?? DEFAULT_POLICY;
  const now = opts.now ?? Date.now;
  let url = new URL(rawUrl);
  for (let hop = 0; ; hop++) {
    checkUrl(url, policy);
    const host = hostOf(url);
    if (isIP(host) && !policy.isAllowedAddress(host)) throw notAllowed('That address is not a public website.');
    const remaining = opts.deadline - now();
    if (remaining <= 0) throw unreadable('The website took too long to answer.');
    const res = await once(url, opts, policy, remaining);
    if (res.redirect) {
      if (hop >= MAX_REDIRECTS) throw unreadable(`The website redirected more than ${MAX_REDIRECTS} times.`);
      try {
        url = new URL(res.redirect, url);
      } catch {
        throw unreadable('The website redirected to an address that is not valid.');
      }
      continue;
    }
    return res.resource!;
  }
};

interface Hop {
  redirect?: string;
  resource?: FetchedResource;
}

/** Fresh connections only: every request goes through the guarded lookup, and never through a proxy. */
const HTTP_AGENT = new HttpAgent({ keepAlive: false });
const HTTPS_AGENT = new HttpsAgent({ keepAlive: false });

/** The body stream, decompressed; null for an encoding it cannot undo (one it never asked for, or several stacked). */
function decoded(res: IncomingMessage): Readable | null {
  const enc = String(res.headers['content-encoding'] ?? '').trim().toLowerCase();
  if (enc === '' || enc === 'identity') return res;
  if (enc === 'gzip' || enc === 'x-gzip') return res.pipe(createGunzip());
  if (enc === 'deflate') return res.pipe(createInflate());
  if (enc === 'br') return res.pipe(createBrotliDecompress());
  return null;
}

function once(url: URL, opts: FetchOptions, policy: FetchPolicy, timeoutMs: number): Promise<Hop> {
  return new Promise<Hop>((resolve, reject) => {
    let settled = false;
    let body: Readable | null = null;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    /** Stops the socket AND the decompressor, which would otherwise keep inflating what it buffered. */
    const stop = () => {
      req.destroy();
      if (body && !body.destroyed) body.destroy();
    };
    const https = url.protocol === 'https:';
    const send = https ? httpsRequest : httpRequest;
    const req = send(
      url,
      {
        method: 'GET',
        agent: https ? HTTPS_AGENT : HTTP_AGENT,
        lookup: guardedLookup(policy),
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: opts.accept,
          'Accept-Language': 'en,es;q=0.8',
          'Accept-Encoding': 'gzip, deflate, br',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const location = res.headers.location;
        if (status >= 300 && status < 400 && typeof location === 'string' && location) {
          res.resume();
          req.destroy();
          return finish(() => resolve({ redirect: location }));
        }
        if (status < 200 || status >= 300) {
          res.resume();
          req.destroy();
          return finish(() => reject(unreadable(`The website answered ${status}.`, status)));
        }
        const [type = '', ...params] = String(res.headers['content-type'] ?? '').split(';');
        const charsetParam = params.map((p) => p.trim()).find((p) => /^charset=/i.test(p));
        const charset = charsetParam ? charsetParam.slice(8).replace(/["']/g, '').trim() || null : null;
        const chunks: Buffer[] = [];
        let size = 0;
        let truncated = false;
        body = decoded(res);
        if (!body) {
          res.resume();
          req.destroy();
          return finish(() => reject(unreadable('The website sent its page in an encoding that cannot be read.')));
        }
        const done = () =>
          finish(() =>
            resolve({
              resource: { url: url.toString(), status, contentType: type.trim().toLowerCase(), charset, body: Buffer.concat(chunks), truncated },
            }),
          );
        body.on('data', (chunk: Buffer) => {
          if (settled) return;
          const room = opts.maxBytes - size;
          if (chunk.length > room) {
            if (room > 0) chunks.push(chunk.subarray(0, room));
            size = opts.maxBytes;
            truncated = true;
            done();
            stop();
            return;
          }
          chunks.push(chunk);
          size += chunk.length;
        });
        body.on('end', done);
        body.on('error', () => finish(() => reject(unreadable('The website sent a body that could not be decoded.'))));
        res.on('error', () => finish(() => reject(unreadable('The connection to the website broke.'))));
      },
    );
    const timer = setTimeout(() => {
      finish(() => reject(unreadable('The website took too long to answer.')));
      stop();
    }, timeoutMs);
    req.on('error', (err) => {
      if (err instanceof BlockedAddress) return finish(() => reject(notAllowed('That address is not a public website.')));
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return finish(() => reject(unreadable('No website answers at that address.')));
      finish(() => reject(unreadable('The website could not be reached.')));
    });
    req.end();
  });
}

/** The body as text, in the charset the server (or the page itself) names; UTF-8 otherwise. */
export function bodyText(res: FetchedResource): string {
  let charset = res.charset;
  if (!charset) {
    const head = res.body.subarray(0, 2048).toString('latin1');
    charset = head.match(/<meta[^>]+charset\s*=\s*["']?([\w-]+)/i)?.[1] ?? null;
  }
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(res.body);
  } catch {
    return new TextDecoder('utf-8').decode(res.body);
  }
}
