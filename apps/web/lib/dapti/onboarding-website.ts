/**
 * What the onboarding script makes of the web a person pastes ("Pega tu
 * web"). Pure, shared by the browser (the step decides where to go next) and
 * the stream route (it only ever writes a website it validated itself).
 *
 * Three answers:
 *  - `website`: a real site, normalized to `https://host/path` (no query, no
 *    fragment, no credentials, no port), the brand is read from it;
 *  - `none`: no site to read. `social`: a profile on a social network or a
 *    link-in-bio page (Instagram, Linktree...), the script goes on by asking
 *    about the business. `placeholder`: an answer written instead of a site
 *    ("no tengo", "test", example.com, notengositio.com), the step asks again;
 *  - `invalid`: something that is not an address at all ("hola"); the step
 *    asks again.
 */

export type OnboardingWebsite =
  | { kind: 'website'; url: string }
  | { kind: 'none'; reason: 'placeholder' | 'social' }
  | { kind: 'invalid' };

/** Answers that mean "I have none", written instead of a site (accents and spaces removed first). */
const PLACEHOLDER_WORDS = new Set([
  'no',
  'na',
  'n/a',
  'none',
  'nada',
  'ninguna',
  'ninguno',
  'notengo',
  'notengoweb',
  'notengopagina',
  'sinweb',
  'sinpagina',
  'nohay',
  'aunno',
  'todaviano',
  'nothave',
  'nowebsite',
  'idonthaveone',
  'nositeyet',
  'notyet',
  'test',
  'testing',
  'prueba',
  'ejemplo',
  'example',
  'asdf',
  'qwerty',
  'xxx',
  'www',
  'http',
  'https',
  'web',
  'website',
  'pagina',
  'sitio',
]);

/** Domains whose name says it is not a real site (`example.com`, `test.co`, `misitio.com`...). */
const PLACEHOLDER_LABELS = new Set([
  'example',
  'ejemplo',
  'test',
  'testing',
  'prueba',
  'pruebas',
  'demo',
  'asdf',
  'qwerty',
  'xxx',
  'abc',
  'notengo',
  'ninguna',
  'ninguno',
  'misitio',
  'mipagina',
  'miweb',
  'tuweb',
  'tusitio',
  'yoursite',
  'mysite',
  'mywebsite',
  'yourwebsite',
  'website',
  'dominio',
  'domain',
  'localhost',
]);

/** How a made-up address that means "I have none" starts (`notengositio.com`), whatever follows. */
const PLACEHOLDER_STARTS = ['notengo', 'notieneweb', 'sinweb', 'sinpagina'];

/** Whether a name of the address says there is no site behind it. */
function isPlaceholderLabel(label: string): boolean {
  const bare = label.replace(/-/g, '');
  return PLACEHOLDER_LABELS.has(bare) || PLACEHOLDER_STARTS.some((start) => bare.startsWith(start));
}

/** Top-level domains reserved for examples and tests (RFC 2606, RFC 6761). */
const RESERVED_TLDS = new Set(['test', 'example', 'invalid', 'localhost', 'local']);

/** Profiles and link-in-bio pages: the person has no site of their own. */
const SOCIAL_HOSTS = [
  'instagram.com',
  'instagr.am',
  'facebook.com',
  'fb.com',
  'fb.me',
  'm.me',
  'tiktok.com',
  'twitter.com',
  'x.com',
  'threads.net',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'pinterest.com',
  'wa.me',
  'whatsapp.com',
  'api.whatsapp.com',
  't.me',
  'telegram.me',
  'linktr.ee',
  'linktree.com',
  'beacons.ai',
  'bio.link',
  'lnk.bio',
  'campsite.bio',
  'taplink.cc',
  'carrd.co',
  'msha.ke',
];

/** The text without accents, lower case, without spaces, dots or dashes: "No tengo." is "notengo". */
function squash(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[\s.\-_!¡¿?,;:'"]+/g, '');
}

function isSocial(host: string): boolean {
  return SOCIAL_HOSTS.some((s) => host === s || host.endsWith(`.${s}`));
}

const HOST_LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
/** A top-level domain of letters (or an IDN `xn--`), at least two. */
const TLD = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/** Read a pasted web. Anything that is not text is no answer at all. */
export function normalizeOnboardingWebsite(input: unknown): OnboardingWebsite {
  if (typeof input !== 'string') return { kind: 'invalid' };
  const raw = input.trim();
  if (!raw || raw.length > 2048) return { kind: 'invalid' };
  if (PLACEHOLDER_WORDS.has(squash(raw))) return { kind: 'none', reason: 'placeholder' };
  // An "@handle" is a social profile, not a site.
  if (/^@[\w.]{1,60}$/.test(raw)) return { kind: 'none', reason: 'social' };
  if (/\s/.test(raw)) return { kind: 'invalid' };
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw.replace(/^\/\//, '')}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return { kind: 'invalid' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { kind: 'invalid' };
  if (url.username || url.password || url.port) return { kind: 'invalid' };
  const host = url.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  const labels = host.split('.');
  if (labels.length < 2 || !labels.every((l) => HOST_LABEL.test(l))) return { kind: 'invalid' };
  const tld = labels[labels.length - 1]!;
  // An IP address, or a name with no real top-level domain.
  if (!TLD.test(tld)) return { kind: 'invalid' };
  if (RESERVED_TLDS.has(tld)) return { kind: 'none', reason: 'placeholder' };
  if (isSocial(host)) return { kind: 'none', reason: 'social' };
  if (labels.slice(0, -1).some(isPlaceholderLabel)) return { kind: 'none', reason: 'placeholder' };
  const path = url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, '');
  return { kind: 'website', url: `https://${url.hostname.toLowerCase()}${path}` };
}

/** The endings a bare address in a sentence may have: `carros.Vendemos` is two sentences, not a site. */
const SENTENCE_TLD = /\.(?:com|net|org|info|biz|app|dev|shop|store|online|site|tech|agency|[a-z]{2})(?:\/|$)/i;

/** Words right before an address that reject it: "not acme.com", "no es acme.com", "instead of acme.com". */
const REJECTED_BEFORE =
  /(?:^|[^\p{L}])(?:not|no|never|nunca|isn['’]t|wasn['’]t|don['’]t|instead of|rather than|en vez de|en lugar de)(?:\s+(?:es|era|is|was|it['’]s|use|uses|usar|the|el|la|my|mi))*\s+["'(<]*$/iu;
/** Words right after an address that reject it: "acme.com is not my site", "acme.com ya no es". */
const REJECTED_AFTER = /^["')>]*\s+(?:is not|isn['’]t|is no longer|was not|wasn['’]t|no es|no era|ya no)(?=[^\p{L}]|$)/iu;

/**
 * The website named in a message ("my site is acme.co, not acme.com"), or
 * null. An address the person rejects is left out, and with two left nobody
 * can tell which one is theirs: null, so the website already stored stays. An
 * email is no website.
 */
export function websiteInText(text: string): string | null {
  const found = new Set<string>();
  for (const match of text.matchAll(/[^\s,;()<>"']+/g)) {
    const word = match[0].replace(/[.:!?¡¿]+$/, '');
    if (!/^(?:https?:\/\/|www\.)/i.test(word) && !SENTENCE_TLD.test(word)) continue;
    const site = normalizeOnboardingWebsite(word);
    if (site.kind !== 'website') continue;
    const after = match[0] === word ? text.slice(match.index + word.length) : '';
    if (REJECTED_BEFORE.test(text.slice(0, match.index)) || REJECTED_AFTER.test(after)) continue;
    found.add(site.url);
  }
  return found.size === 1 ? [...found][0]! : null;
}

/**
 * The logo of a website read, as the brand kit keeps it and every form page
 * draws it: an https image, or the `data:image/` URL the reader makes of an
 * inline SVG logo (stripped to what draws by apps/api/src/website-branding.ts,
 * at most 2,048 characters like any stored image URL). An http image is
 * blocked on the https form page, so it is no logo; nor is anything else.
 */
export function brandLogoUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  if (/^data:image\/(?:svg\+xml|png|jpe?g|gif|webp)[;,]/i.test(url)) return url.length <= 2048 ? url : undefined;
  try {
    return new URL(url).protocol === 'https:' ? url : undefined;
  } catch {
    return undefined;
  }
}
