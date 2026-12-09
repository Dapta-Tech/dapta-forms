/**
 * What a person told one of the campaign forms (the character guides and
 * their communities) about their business, read the same way everywhere:
 * the onboarding's persona context in the API, and whatever screen or
 * assistant later reads it back. Two rules live here so they cannot drift:
 *
 *   - `websiteVerdict`: is a typed "website" a real site, a social profile
 *     (which means "no website"), or nothing at all ("notengo", "test.com").
 *   - `normalizeAdSpend`: the guide forms and the community forms ask the
 *     monthly ad spend with two different sets of option values; both land
 *     on one `AdSpend` bucket.
 *
 * Framework-free and side-effect free, so the web app may import it in a
 * client bundle too.
 */

/**
 * The WHATWG URL parser, a global in every runtime this package runs in
 * (Node and the browsers). Declared here, with only what is used, because the
 * package compiles with neither the DOM nor the Node types.
 */
declare const URL: new (input: string) => { protocol: string; hostname: string; toString(): string };

/** The monthly ad spend buckets, in USD, lowest first. The guide forms' option values. */
export const AD_SPEND_BUCKETS = ['none', 'under_500', '501_1500', '1500_3000', '3000_6000', 'over_6000'] as const;
export type AdSpend = (typeof AD_SPEND_BUCKETS)[number];

/**
 * Every option value either form family uses, to its bucket. The guide
 * forms (key `ad_spend`) use the buckets themselves; the community forms
 * (a dropdown, `dropdown_2`) use Spanish values.
 */
const AD_SPEND_ALIASES: Readonly<Record<string, AdSpend>> = {
  none: 'none',
  under_500: 'under_500',
  '501_1500': '501_1500',
  '1500_3000': '1500_3000',
  '3000_6000': '3000_6000',
  over_6000: 'over_6000',
  no_invierto_en_ads: 'none',
  menos_de_500_usd: 'under_500',
  entre_501_1500_usd: '501_1500',
  entre_1501_3000_usd: '1500_3000',
  entre_3000_6000_usd: '3000_6000',
  mas_de_6000_usd: 'over_6000',
};

/**
 * The bucket of one stored ad spend answer, or null when it is not one of
 * the known option values (an empty answer, another question's value).
 * Case and surrounding spaces are ignored.
 */
export function normalizeAdSpend(raw: unknown): AdSpend | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(AD_SPEND_ALIASES, key) ? AD_SPEND_ALIASES[key]! : null;
}

/**
 * True for an option value that can only be an ad spend answer. `none` is
 * left out: other questions use it too, so on its own it proves nothing.
 */
export function isDistinctAdSpendValue(raw: unknown): boolean {
  const bucket = normalizeAdSpend(raw);
  return bucket !== null && String(raw).trim().toLowerCase() !== 'none';
}

/** Social networks and link-in-bio hosts: a profile there is a person with no website of their own. */
const SOCIAL_HOSTS: ReadonlyArray<readonly [string, string]> = [
  ['instagram.com', 'instagram'],
  ['instagr.am', 'instagram'],
  ['facebook.com', 'facebook'],
  ['fb.com', 'facebook'],
  ['fb.me', 'facebook'],
  ['m.me', 'facebook'],
  ['tiktok.com', 'tiktok'],
  ['linkedin.com', 'linkedin'],
  ['lnkd.in', 'linkedin'],
  ['twitter.com', 'x'],
  ['x.com', 'x'],
  ['youtube.com', 'youtube'],
  ['youtu.be', 'youtube'],
  ['wa.me', 'whatsapp'],
  ['whatsapp.com', 'whatsapp'],
  ['t.me', 'telegram'],
  ['threads.net', 'threads'],
  ['pinterest.com', 'pinterest'],
  ['linktr.ee', 'linktree'],
  ['beacons.ai', 'linktree'],
];

/**
 * Hosts that are never a real business site: the reserved example and test
 * names, and placeholders people type to get past a required field.
 */
const FAKE_HOSTS = /(^|\.)(example\.(com|net|org)|test\.com|prueba\.com|ejemplo\.com|asdf\.com|aaa\.com|xxx\.com|sitio\.com|website\.com|misitio\.com|tusitio\.com|mipagina\.com|dominio\.com|localhost)$/;
const FAKE_TLDS = /\.(test|example|invalid|localhost|local)$/;

/**
 * What a "no" sounds like, once spaces, dots and accents are gone: «no
 * tengo», «ninguna», «N/A», «aún no», «todavía no», «none», «test».
 */
const NO_WEBSITE = /^(no|na|n\/?a|nada|ninguna?o?|notengo|nohay|noaplica|aunno|todaviano|todavianotengo|aunnotengo|sinweb|sinpagina|sinsitio|sinsitioweb|nohayweb|nolatengo|none|nope|null|nil|test|prueba|ejemplo|example|asdf|xxx|\.|-|0)$/;

export type WebsiteVerdict =
  /** A site of their own. `url` is normalized (https:// added when it was missing), `host` has no `www.`. */
  | { kind: 'website'; url: string; host: string }
  /** A profile on a social network or a link-in-bio page: they have no website. */
  | { kind: 'social'; network: string }
  /** Blank, a "no", a placeholder, or not a web address at all. */
  | { kind: 'none' };

function folded(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[\s_]+/g, '');
}

/**
 * Read a typed website the way the onboarding must: a real site, a social
 * profile (no website), or nothing. Never fetches anything, never throws.
 *
 * A value with no scheme gets `https://`; one with a scheme other than http
 * or https, spaces inside the host, or no dot in the host is not a website.
 * `@handle` alone is read as a social profile.
 */
export function websiteVerdict(raw: unknown): WebsiteVerdict {
  if (typeof raw !== 'string') return { kind: 'none' };
  const text = raw.trim();
  if (!text || text.length > 2048) return { kind: 'none' };
  const flat = folded(text).replace(/[.!¡¿?]+$/, '');
  if (NO_WEBSITE.test(flat) || /^no(tengo|hay|aplica)/.test(flat) || /^(aun|todavia)no/.test(flat) || flat.startsWith('ningun')) {
    return { kind: 'none' };
  }
  if (/^@[a-z0-9_.]{1,64}$/i.test(text)) return { kind: 'social', network: 'handle' };

  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  let url: InstanceType<typeof URL>;
  try {
    url = new URL(candidate);
  } catch {
    return { kind: 'none' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { kind: 'none' };
  const host = url.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  if (!host.includes('.') || /^[\d.]+$/.test(host) || host.startsWith('[')) return { kind: 'none' };
  const label = host.split('.')[0] ?? '';
  if (NO_WEBSITE.test(label) || /^no(tengo|hay)/.test(label)) return { kind: 'none' };
  if (FAKE_HOSTS.test(host) || FAKE_TLDS.test(host)) return { kind: 'none' };
  for (const [domain, network] of SOCIAL_HOSTS) {
    if (host === domain || host.endsWith(`.${domain}`)) return { kind: 'social', network };
  }
  return { kind: 'website', url: url.toString(), host };
}

/** The normalized URL of a real website, or null for a social profile, a "no" or junk. */
export function realWebsite(raw: unknown): string | null {
  const verdict = websiteVerdict(raw);
  return verdict.kind === 'website' ? verdict.url : null;
}
