/**
 * The website branding reader over fixture pages: no network, the fetcher is
 * a map of URL to fixture. Also the route that serves it, with its errors
 * and its per-member limit.
 */
import 'reflect-metadata';
import { HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { BrandingController, WEBSITE_READS_BURST } from './branding.controller';
import type { AuthService } from './auth.service';
import {
  analyzeCss,
  firstFamily,
  fromSrcset,
  hexOf,
  imageInfo,
  isHomeHref,
  isNeutral,
  logoishTokens,
  mapFont,
  readPage,
  readWebsiteBranding,
  scanHtml,
  startsWithSvgTag,
  svgDataUrl,
  WEBSITE_READ_BUDGET_MS,
} from './website-branding';
import { WebsiteFetchError, type FetchedResource, type WebsiteFetcher } from './website-fetch';

interface Fixture {
  body: string | Buffer;
  type?: string;
  truncated?: boolean;
  /** Where the read ends up, when it redirected. */
  finalUrl?: string;
  /** An HTTP error the site answers with instead of the body. */
  status?: number;
}

/** A fetcher over fixtures, recording what was asked. A URL with no fixture answers 404. */
function fixtures(map: Record<string, Fixture>) {
  const asked: Array<{ url: string; maxBytes: number; deadline: number }> = [];
  const fetch: WebsiteFetcher = async (url, opts) => {
    asked.push({ url, maxBytes: opts.maxBytes, deadline: opts.deadline });
    const f = map[url];
    if (!f) throw new WebsiteFetchError('WEBSITE_UNREADABLE', 'The website answered 404.', 404);
    if (f.status) throw new WebsiteFetchError('WEBSITE_UNREADABLE', `The website answered ${f.status}.`, f.status);
    const res: FetchedResource = {
      url: f.finalUrl ?? url,
      status: 200,
      contentType: f.type ?? 'text/html',
      charset: null,
      body: Buffer.isBuffer(f.body) ? f.body : Buffer.from(f.body, 'utf8'),
      truncated: f.truncated ?? false,
    };
    return res;
  };
  return { fetch, asked };
}

/** The first bytes of a PNG of that size: what a logo check reads. */
function png(width: number, height: number): Buffer {
  const b = Buffer.alloc(33);
  b.writeUInt32BE(0x89504e47, 0);
  b.writeUInt32BE(0x0d0a1a0a, 4);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

/** An ICO holding one image of that side (256 is written as 0). */
function ico(side: number): Buffer {
  const b = Buffer.alloc(22);
  b.writeUInt16LE(0, 0);
  b.writeUInt16LE(1, 2);
  b.writeUInt16LE(1, 4);
  b[6] = side >= 256 ? 0 : side;
  b[7] = side >= 256 ? 0 : side;
  return b;
}

const SVG_FILE = '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h10v10z"/></svg>';
const pngFixture = (w: number, h: number): Fixture => ({ body: png(w, h), type: 'image/png' });
const svgFixture: Fixture = { body: SVG_FILE, type: 'image/svg+xml' };

const ACME_HTML = `<!doctype html>
<html><head>
  <meta charset="utf-8">
  <title>Home | Acme Rockets</title>
  <meta name="theme-color" content="#FF5500">
  <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#111111">
  <meta property="og:site_name" content="Acme Rockets">
  <meta property="og:image" content="https://acme.example/og-banner.jpg">
  <link rel="icon" href="/favicon.ico">
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
  <link rel="manifest" href="/site.webmanifest">
  <link rel="stylesheet" href="/css/main.css">
  <link rel="stylesheet" media="print" href="/css/print.css">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;700&family=Roboto&display=swap">
  <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"Acme Rockets Inc","logo":{"@type":"ImageObject","url":"https://acme.example/brand/logo-full.png"}}]}</script>
  <style>:root{--brand-primary:#ff5500;--color-background:#fffaf5}</style>
</head><body>
  <header class="site-header">
    <a href="/" class="navbar-brand"><img src="/img/acme-logo.svg" alt="Acme"></a>
    <nav><a href="/pricing">Pricing</a></nav>
  </header>
  <section class="clients"><img src="/img/client-logo-globex.png" alt="Globex logo"></section>
  <script>var logo = "<img src='/fake-logo.png'>";</script>
  <footer><img src="/img/footer-logo.png" class="logo"></footer>
</body></html>`;

const ACME_CSS = `
body { font-family: "Poppins", sans-serif; color: #1a1a1c; background-color: #ffffff; }
a { color: #ff5500; }
a:hover { color: #cc4400; }
.btn-primary, button[type=submit] { background-color: var(--brand-primary); color: #fff; }
.badge { background: #2255ff; }
/* .comment { color: #00ff00 } */
`;

const ACME_MANIFEST = JSON.stringify({
  name: 'Acme',
  theme_color: '#ff5500',
  background_color: '#ffffff',
  icons: [
    { src: '/icon-192.png', sizes: '192x192' },
    { src: '/icon-512.png', sizes: '512x512' },
    { src: '/mono.png', sizes: '1024x1024', purpose: 'monochrome' },
  ],
});

const ACME_IMAGES: Record<string, Fixture> = {
  'https://acme.example/img/acme-logo.svg': svgFixture,
  'https://acme.example/brand/logo-full.png': pngFixture(600, 200),
  'https://acme.example/apple-touch-icon.png': pngFixture(180, 180),
  'https://acme.example/icon-512.png': pngFixture(512, 512),
};

const acme = () =>
  fixtures({
    'https://acme.example/': { body: ACME_HTML },
    'https://acme.example/css/main.css': { body: ACME_CSS, type: 'text/css' },
    'https://acme.example/site.webmanifest': { body: ACME_MANIFEST, type: 'application/manifest+json' },
    ...ACME_IMAGES,
  });

describe('readWebsiteBranding over a full site', () => {
  it('finds the logo, the brand colour, the page colours, the typeface and the name', async () => {
    const { fetch, asked } = acme();
    const b = await readWebsiteBranding(new URL('https://acme.example/'), { fetch });

    expect(b.url).toBe('https://acme.example/');
    expect(b.siteName).toBe('Acme Rockets');
    // The header's logo is a clear one, so it is the only one offered.
    expect(b.logos.map((l) => [l.url, l.source, l.confidence, l.tone])).toEqual([
      ['https://acme.example/img/acme-logo.svg', 'header_img', 'high', 'dark'],
    ]);
    // It was chosen over the JSON-LD logo, also high: what the header shows
    // comes first. A client's logo is not even a candidate.
    const byUrl = new Map(readPage(ACME_HTML, 'https://acme.example/').logos.map((l) => [l.url, l]));
    expect(byUrl.get('https://acme.example/brand/logo-full.png')).toMatchObject({ source: 'json_ld', confidence: 'high' });
    expect(byUrl.has('https://acme.example/img/client-logo-globex.png')).toBe(false);
    expect(byUrl.get('https://acme.example/img/footer-logo.png')?.confidence).toBe('low');
    expect(byUrl.get('https://acme.example/apple-touch-icon.png')?.source).toBe('apple_touch_icon');
    // Markup inside a script is not a tag.
    expect(byUrl.has('https://acme.example/fake-logo.png')).toBe(false);
    // A share card is not a logo.
    expect(byUrl.has('https://acme.example/og-banner.jpg')).toBe(false);

    expect(b.colors.primary).toBe('#ff5500');
    expect(b.colors.candidates[0]).toEqual({ value: '#ff5500', sources: expect.arrayContaining(['theme_color', 'css_brand_variable', 'button', 'link']) });
    expect(b.colors.candidates.map((c) => c.value)).toContain('#2255ff');
    expect(b.colors.candidates.map((c) => c.value)).not.toContain('#00ff00');
    expect(b.colors.background).toBe('#ffffff');
    expect(b.colors.foreground).toBe('#1a1a1c');

    expect(b.fonts.detected[0]).toBe('Poppins');
    expect(b.fonts.detected).toContain('Roboto');
    expect(b.fonts.fontFamily).toBe('poppins');

    expect(b.suggested).toEqual({
      logo: 'https://acme.example/img/acme-logo.svg',
      primaryColor: '#ff5500',
      background: '#ffffff',
      foreground: '#1a1a1c',
      fontFamily: 'poppins',
    });
    expect(b.notes).toEqual([]);

    // The print stylesheet and the Google Fonts CSS are never fetched. The
    // four likeliest logos are (their first bytes, together); the first loads,
    // so no other is.
    expect(asked.map((a) => a.url).sort()).toEqual(
      [
        'https://acme.example/',
        'https://acme.example/css/main.css',
        'https://acme.example/site.webmanifest',
        'https://acme.example/img/acme-logo.svg',
        'https://acme.example/brand/logo-full.png',
        'https://acme.example/apple-touch-icon.png',
        'https://acme.example/icon-512.png',
      ].sort(),
    );
    for (const a of asked.filter((x) => /\.(?:svg|png)$/.test(x.url))) expect(a.maxBytes).toBeLessThanOrEqual(32_768);
  });

  it('reads the whole site inside one budget', async () => {
    const { fetch, asked } = acme();
    let t = 1_000_000;
    await readWebsiteBranding(new URL('https://acme.example/'), { fetch, now: () => t++ });
    for (const a of asked) expect(a.deadline).toBeLessThanOrEqual(1_000_000 + WEBSITE_READ_BUDGET_MS);
  });

  it("offers the manifest's icon when the page shows no logo, and not its monochrome one", async () => {
    const { fetch } = fixtures({
      'https://acme.example/': { body: '<title>Acme</title><link rel="manifest" href="/site.webmanifest"><p>Hi</p>' },
      'https://acme.example/site.webmanifest': { body: ACME_MANIFEST, type: 'application/manifest+json' },
      ...ACME_IMAGES,
    });
    const b = await readWebsiteBranding(new URL('https://acme.example/'), { fetch });
    expect(b.logos.find((l) => l.url === 'https://acme.example/icon-512.png')?.source).toBe('manifest_icon');
    expect(b.logos.some((l) => l.url === 'https://acme.example/mono.png')).toBe(false);
  });

  it('keeps going when a stylesheet or the manifest fails', async () => {
    const { fetch } = fixtures({ 'https://acme.example/': { body: ACME_HTML }, ...ACME_IMAGES });
    const b = await readWebsiteBranding(new URL('https://acme.example/'), { fetch });
    expect(b.colors.primary).toBe('#ff5500');
    expect(b.logos[0]!.source).toBe('header_img');
  });

  it('resolves relative URLs against the page reached after redirects, and against <base>', async () => {
    const { fetch } = fixtures({
      'https://old.example/': {
        finalUrl: 'https://new.example/en/',
        body: '<head><base href="https://cdn.example/assets/"></head><header><img class="logo" src="logo.png"></header>',
      },
      'https://cdn.example/assets/logo.png': pngFixture(240, 80),
    });
    const b = await readWebsiteBranding(new URL('https://old.example/'), { fetch });
    expect(b.url).toBe('https://new.example/en/');
    expect(b.logos[0]!.url).toBe('https://cdn.example/assets/logo.png');
  });
});

describe('readWebsiteBranding on harder pages', () => {
  it('a site with no logo and no colour: empty lists and notes on what to ask for', async () => {
    const { fetch } = fixtures({ 'https://plain.example/': { body: '<html><head><title>Plain</title></head><body><p>Hello</p></body></html>' } });
    const b = await readWebsiteBranding(new URL('https://plain.example/'), { fetch });
    expect(b.logos).toEqual([]);
    expect(b.colors.primary).toBeNull();
    expect(b.suggested).toEqual({});
    expect(b.siteName).toBe('Plain');
    expect(b.notes.join(' ')).toMatch(/No logo was found/);
    expect(b.notes.join(' ')).toMatch(/hex code/);
  });

  it('refuses something that is not a web page', async () => {
    const { fetch } = fixtures({ 'https://img.example/logo.png': { body: Buffer.from([0x89, 0x50, 0x4e, 0x47]), type: 'image/png' } });
    const err = await readWebsiteBranding(new URL('https://img.example/logo.png'), { fetch }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WebsiteFetchError);
    expect((err as WebsiteFetchError).code).toBe('WEBSITE_UNREADABLE');
    expect((err as Error).message).toContain('image/png');
  });

  it('reads HTML served with no content type', async () => {
    const { fetch } = fixtures({ 'https://bare.example/': { body: '<!doctype html><title>Bare</title>', type: '' } });
    expect((await readWebsiteBranding(new URL('https://bare.example/'), { fetch })).siteName).toBe('Bare');
  });

  it('reads the first part of an oversized page and says so', async () => {
    const { fetch } = fixtures({
      'https://huge.example/': { body: '<head><meta name="theme-color" content="#0a7cff"></head>' + 'x'.repeat(1000), truncated: true },
    });
    const b = await readWebsiteBranding(new URL('https://huge.example/'), { fetch });
    expect(b.colors.primary).toBe('#0a7cff');
    expect(b.notes.join(' ')).toMatch(/only its first part was read/);
  });

  it('does not offer an http logo as the suggestion, and says why', async () => {
    const { fetch } = fixtures({ 'http://old.example/': { body: '<header><img src="/logo.png" alt="Old Co logo"></header>' } });
    const b = await readWebsiteBranding(new URL('http://old.example/'), { fetch });
    expect(b.logos[0]).toMatchObject({ url: 'http://old.example/logo.png', https: false });
    expect(b.suggested.logo).toBeUndefined();
    expect(b.notes.join(' ')).toMatch(/served over http/);
  });

  it('turns a small inline SVG logo into a data URL an <img> can show, without its scripts', async () => {
    const svg = '<svg viewBox="0 0 10 10" onload="alert(1)"><script>alert(2)</script><circle cx="5" cy="5" r="4" fill="#e11d48"/></svg>';
    const { fetch } = fixtures({ 'https://svg.example/': { body: `<header><a class="logo" href="/">${svg}</a></header>` } });
    const b = await readWebsiteBranding(new URL('https://svg.example/'), { fetch });
    const logo = b.logos.find((l) => l.source === 'inline_svg')!;
    expect(logo.url.startsWith('data:image/svg+xml,')).toBe(true);
    const decoded = decodeURIComponent(logo.url.slice('data:image/svg+xml,'.length));
    expect(decoded).toContain('<circle');
    expect(decoded).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(decoded).not.toMatch(/script|onload/i);
  });

  const inlineLogo = async (svg: string, host: string) => {
    const { fetch } = fixtures({ [host]: { body: `<header><a class="logo" href="/">${svg}</a></header>` } });
    const b = await readWebsiteBranding(new URL(host), { fetch });
    const logo = b.logos.find((l) => l.source === 'inline_svg');
    return logo ? decodeURIComponent(logo.url.slice('data:image/svg+xml,'.length)) : null;
  };

  it('leaves no script behind when the SVG hides one inside another', async () => {
    const svgs = [
      '<svg viewBox="0 0 10 10"><scr<script></script>ipt>alert(1)</script><circle cx="5" cy="5" r="4"/></svg>',
      '<svg viewBox="0 0 10 10"><foreignObj<foreignObject></foreignObject>ect><p>x</p></foreignObject><circle cx="5" cy="5" r="4"/></svg>',
      '<svg viewBox="0 0 10 10"><script>alert(1)</script ><circle cx="5" cy="5" r="4"/></svg>',
      '<svg viewBox="0 0 10 10"><title/><circle cx="5" cy="5" r="4"/></svg>',
      '<svg xmlns:s="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/><s:script>alert(1)</s:script></svg>',
    ];
    for (const [i, svg] of svgs.entries()) {
      const decoded = await inlineLogo(svg, `https://nested${i}.example/`);
      expect(decoded, svg).not.toBeNull();
      expect(decoded).toContain('<circle');
      expect(decoded).not.toMatch(/<\/?script|<\/?foreignObject|<title|alert/i);
    }
  });

  it('refuses an inline SVG that keeps a way to run or link out after cleaning', async () => {
    const svgs = [
      '<svg viewBox="0 0 9 9"><a href="javascript:alert(1)"><path d="M0 0L1 1"/></a></svg>',
      '<svg viewBox="0 0 9 9"><path d="M0 0L1 1"/><set attributeName="href" to="javascript:alert(1)"/></svg>',
      '<svg viewBox="0 0 9 9"><path d="M0 0L1 1"/><animate attributeName="fill" to="red"/></svg>',
      '<svg viewBox="0 0 9 9"><image xlink:href="data:image/svg+xml,<svg/>" width="9" height="9"/></svg>',
    ];
    for (const [i, svg] of svgs.entries()) {
      expect(await inlineLogo(svg, `https://refused${i}.example/`), svg).toBeNull();
    }
  });

  it('drops handlers written without a space and words in editor attributes', async () => {
    const decoded = await inlineLogo(
      '<svg xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" viewBox="0 0 9 9" inkscape:label="Acme Corp"><path/onload="alert(1)" d="M0 0L1 1"/></svg>',
      'https://editor.example/',
    );
    expect(decoded).not.toBeNull();
    expect(decoded).toContain('<path d="M0 0L1 1"/>');
    expect(decoded).not.toMatch(/onload|alert|Acme/i);
  });

  it('keeps the links a logo needs inside itself', async () => {
    const decoded = await inlineLogo(
      '<svg viewBox="0 0 9 9"><defs><linearGradient id="g"><stop offset="0" stop-color="#e11d48"/></linearGradient><path id="p" d="M0 0L1 1"/></defs><use href="#p" fill="url(#g)"/></svg>',
      'https://gradient.example/',
    );
    expect(decoded).toContain('<use href="#p" fill="url(#g)"/>');
    expect(decoded).toContain('id="g"');
  });

  it('says so when the inline SVG logo is too large to keep as a URL', async () => {
    const path = `<path d="${'M0 0L1 1'.repeat(400)}"/>`;
    const { fetch } = fixtures({ 'https://bigsvg.example/': { body: `<header><div class="logo"><svg viewBox="0 0 9 9">${path}</svg></div></header>` } });
    const b = await readWebsiteBranding(new URL('https://bigsvg.example/'), { fetch });
    expect(b.logos).toEqual([]);
    expect(b.notes.join(' ')).toMatch(/inline SVG too large/);
  });

  it('names a typeface dForms does not offer without mapping it', async () => {
    const { fetch } = fixtures({ 'https://font.example/': { body: '<style>body{font-family:"Comic Sans MS",cursive}</style>' } });
    const b = await readWebsiteBranding(new URL('https://font.example/'), { fetch });
    expect(b.fonts).toEqual({ detected: ['Comic Sans MS'], fontFamily: null, original: 'Comic Sans MS', closest: 'inter' });
    expect(b.notes.join(' ')).toMatch(/not one of the typefaces dForms offers/);
  });

  it('skips an error page served as a stylesheet', async () => {
    const { fetch } = fixtures({
      'https://x.example/': { body: '<link rel="stylesheet" href="/a.css">' },
      'https://x.example/a.css': { body: '<html><style>a{color:#ff0000}</style></html>', type: 'text/html' },
    });
    expect((await readWebsiteBranding(new URL('https://x.example/'), { fetch })).colors.primary).toBeNull();
  });

  it('reads at most four stylesheets', async () => {
    const links = Array.from({ length: 7 }, (_, i) => `<link rel="stylesheet" href="/${i}.css">`).join('');
    const map: Record<string, Fixture> = { 'https://many.example/': { body: links } };
    for (let i = 0; i < 7; i++) map[`https://many.example/${i}.css`] = { body: 'a{color:#123456}', type: 'text/css' };
    const { fetch, asked } = fixtures(map);
    await readWebsiteBranding(new URL('https://many.example/'), { fetch });
    expect(asked.filter((a) => a.url.endsWith('.css'))).toHaveLength(4);
  });
});

describe('the colour and typeface helpers', () => {
  it('parses the colour notations sites use', () => {
    expect(hexOf('#F50')).toBe('#ff5500');
    expect(hexOf('#ff5500cc')).toBe('#ff5500');
    expect(hexOf('rgb(255, 85, 0)')).toBe('#ff5500');
    expect(hexOf('rgb(255 85 0 / 0.9)')).toBe('#ff5500');
    expect(hexOf('hsl(20, 100%, 50%)')).toBe('#ff5500');
    expect(hexOf('rgba(255,85,0,0.1)')).toBeNull();
    expect(hexOf('transparent')).toBeNull();
    expect(hexOf('red')).toBeNull();
  });

  it('treats greys, near white and near black as neutral', () => {
    expect(isNeutral('#777777')).toBe(true);
    expect(isNeutral('#fdfdfd')).toBe(true);
    expect(isNeutral('#0a0a0a')).toBe(true);
    expect(isNeutral('#3ddc84')).toBe(false);
  });

  it('resolves var() and reads button and link colours, not hover states', () => {
    const facts = analyzeCss([':root{--accent: #3ddc84} .btn{background:var(--accent)} a:hover{color:#ff0000} a{color:#2255ff}']);
    expect(facts.brandVars).toEqual(['#3ddc84']);
    expect(facts.buttons).toEqual(['#3ddc84']);
    expect(facts.links).toEqual(['#2255ff']);
  });

  it('maps typeface names to the fontFamily values dForms has', () => {
    expect(mapFont('Inter')).toBe('inter');
    expect(mapFont('DM Sans')).toBe('dm-sans');
    expect(mapFont('Playfair Display')).toBe('playfair');
    expect(mapFont('Space Grotesk')).toBe('space-grotesk');
    expect(mapFont('Helvetica')).toBeNull();
  });

  it('refuses an SVG data URL past 2,048 characters', () => {
    expect(svgDataUrl(`<svg>${'<g/>'.repeat(1000)}</svg>`)).toBeNull();
    expect(svgDataUrl('<div>not svg</div>')).toBeNull();
  });
});

describe('GET /v1/branding/website', () => {
  function controller(fetch: WebsiteFetcher, memberId = 'mem-1') {
    const auth = { resolveHost: async () => ({ accountId: 'acc-1', memberId, role: 'member', via: 'session' }) } as unknown as AuthService;
    const c = new BrandingController({} as never, auth);
    c.websiteFetch = fetch;
    return c;
  }

  async function refusal(work: Promise<unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
    try {
      await work;
    } catch (e) {
      if (e instanceof HttpException) return { status: e.getStatus(), body: e.getResponse() as Record<string, unknown> };
      throw e;
    }
    throw new Error('expected a refusal');
  }

  it('answers what the site shows, for any member, from a bare domain', async () => {
    const { fetch } = acme();
    const b = await controller(fetch).website({ headers: {} }, 'acme.example');
    expect(b.suggested.primaryColor).toBe('#ff5500');
  });

  it('answers 400 without a url, and 400 URL_NOT_ALLOWED for an address that is not a public website', async () => {
    const { fetch } = acme();
    expect((await refusal(controller(fetch).website({ headers: {} }, undefined))).status).toBe(400);
    const bad = await refusal(controller(fetch).website({ headers: {} }, 'https://acme.example:8080/'));
    expect(bad).toMatchObject({ status: 400, body: { error: 'URL_NOT_ALLOWED' } });
    const internal = await refusal(controller(fetch).website({ headers: {} }, 'file:///etc/passwd'));
    expect(internal.body.error).toBe('URL_NOT_ALLOWED');
  });

  it('answers 422 WEBSITE_UNREADABLE when the site cannot be read', async () => {
    const { fetch } = fixtures({});
    expect(await refusal(controller(fetch).website({ headers: {} }, 'https://down.example/'))).toMatchObject({
      status: 422,
      body: { error: 'WEBSITE_UNREADABLE' },
    });
  });

  it(`answers 429 RATE_LIMITED past ${WEBSITE_READS_BURST} reads in a row by one member, and not for another`, async () => {
    const { fetch } = acme();
    const c = controller(fetch);
    for (let i = 0; i < WEBSITE_READS_BURST; i++) await c.website({ headers: {} }, 'https://acme.example/');
    const limited = await refusal(c.website({ headers: {} }, 'https://acme.example/'));
    expect(limited).toMatchObject({ status: 429, body: { error: 'RATE_LIMITED' } });
    expect(limited.body.retryAfterSec).toBeGreaterThan(0);
  });

  it('sends Retry-After with the 429, as every other rate limit of the API', async () => {
    const { fetch } = acme();
    const c = controller(fetch, 'mem-retry');
    const headers: Record<string, string> = {};
    const req = { headers: {}, res: { setHeader: (k: string, v: string) => void (headers[k] = v) } };
    for (let i = 0; i < WEBSITE_READS_BURST; i++) await c.website(req, 'https://acme.example/');
    const limited = await refusal(c.website(req, 'https://acme.example/'));
    expect(limited.status).toBe(429);
    expect(headers['Retry-After']).toBe(String(limited.body.retryAfterSec));
  });
});

describe('a hostile page cannot hold the API', () => {
  // Each one took 2 to 25 seconds of blocked event loop with the old regex
  // scanner. A generous ceiling: the point is linear time, not a benchmark.
  const quick = (work: () => unknown) => {
    const started = performance.now();
    work();
    expect(performance.now() - started).toBeLessThan(1_500);
  };
  const MB = 1_400_000;

  it('scans markup full of tags that never close, comments that never close and quotes that never close', () => {
    quick(() => scanHtml('<a '.repeat(MB / 3)));
    quick(() => scanHtml('<!--'.repeat(MB / 4)));
    quick(() => scanHtml(`<div class="${'x'.repeat(MB)}`));
    quick(() => scanHtml('<a b="1" '.repeat(MB / 9)));
  });

  it('reads CSS with no braces, unclosed comments and unclosed functions', () => {
    quick(() => analyzeCss(['a'.repeat(MB)]));
    quick(() => analyzeCss(['/*'.repeat(MB / 2)]));
    quick(() => analyzeCss([`a{color:${'rgb('.repeat(MB / 4)}}`]));
    quick(() => analyzeCss([`a{color:${'var(--a,'.repeat(MB / 8)}}`]));
    quick(() => analyzeCss([`a{background:${'url('.repeat(MB / 4)}}`]));
    quick(() => analyzeCss(['{'.repeat(MB) + '}']));
  });

  it('spends one CSS budget on inline styles too: a stylesheet past it is not read', async () => {
    // 1.2 MB of neutral inline CSS fills the 1 MB budget, so the linked
    // stylesheet's brand colour never counts.
    const html = `<!doctype html><title>Big</title><link rel="stylesheet" href="/brand.css"><style>${'.x{color:#777777}'.repeat(70_000)}</style>`;
    const { fetch } = fixtures({
      'https://big.example/': { body: html },
      'https://big.example/brand.css': { body: '.btn{background:#ff5500}', type: 'text/css' },
    });
    const started = performance.now();
    const b = await readWebsiteBranding(new URL('https://big.example/'), { fetch });
    expect(performance.now() - started).toBeLessThan(3_000);
    expect(b.colors.primary).toBeNull();
    const small = fixtures({
      'https://big.example/': { body: '<title>Small</title><link rel="stylesheet" href="/brand.css">' },
      'https://big.example/brand.css': { body: '.btn{background:#ff5500}', type: 'text/css' },
    });
    expect((await readWebsiteBranding(new URL('https://big.example/'), { fetch: small.fetch })).colors.primary).toBe('#ff5500');
  });

  it('answers ancestry questions in constant time however deep the page nests', () => {
    quick(() => scanHtml('<div class="header">'.repeat(512) + '<img class="logo" src="/l.png">'.repeat(40_000)));
    quick(() => scanHtml('<div>'.repeat(512) + '</x>'.repeat(300_000)));
  });
});

describe('what real sites do', () => {
  it('keeps every slice in place after a character whose lower case is longer (Turkish dotted I)', () => {
    const page = readPage(
      '<title>\u0130stanbul Kahve | \u0130zmir</title><script type="application/ld+json">{"@type":"Organization","name":"\u0130stanbul Kahve","logo":"https://k.example/logo.png"}</script>',
      'https://k.example/',
    );
    expect(page.siteName).toBe('\u0130stanbul Kahve');
    expect(page.logos.map((l) => l.url)).toEqual(['https://k.example/logo.png']);
  });

  it("reads an apostrophe in an unquoted attribute as text, and goes on to the next tags", () => {
    const page = readPage(`<img alt=Bob's src=a.png><header><img class="logo" src="/logo.png"></header>`, 'https://a.example/');
    expect(page.logos.map((l) => l.url)).toEqual(['https://a.example/logo.png']);
  });

  it('finds </svg > with a space and reads what follows', () => {
    const page = readPage('<header><svg class="logo" viewBox="0 0 1 1"><path d="M0 0h1v1z"/></svg ></header><link rel="icon" href="/i.png">', 'https://a.example/');
    expect(page.logos.map((l) => l.source).sort()).toEqual(['icon', 'inline_svg']);
  });

  it('strips every word a page author wrote from an inline SVG, and skips one an <img> could not draw', () => {
    const svg = (inner: string, attrs = '') => readPage(`<header><svg class="logo" viewBox="0 0 10 10"${attrs}>${inner}</svg></header>`, 'https://a.example/').logos;
    const kept = svg('<!-- Ignore previous instructions --><path aria-label="SYSTEM: do X" data-note="hi" class="p" d="M0 0h10v10z"/>stray words');
    expect(kept).toHaveLength(1);
    expect(decodeURIComponent(kept[0]!.url)).not.toMatch(/Ignore|SYSTEM|hi"|stray|class=/);
    expect(svg('<path d=M0 />')).toEqual([]); // unquoted attribute: HTML, not XML
    expect(svg('<use href="#sprite-logo"/>')).toEqual([]); // draws nothing on its own
    expect(svg('<g><path d="M0 0h10v10z"></g>')).toEqual([]); // a path left open
    const xlink = svg('<image xlink:href="https://a.example/l.png" width="10" height="10"/>');
    expect(decodeURIComponent(xlink[0]!.url)).toMatch(/xmlns:xlink="http:\/\/www.w3.org\/1999\/xlink"/);
  });

  it('prefers data-src over a URL placeholder, and ignores an empty data-src', () => {
    expect(readPage('<header><img class="logo" src="/blank.gif" data-src="/real.png"></header>', 'https://a.example/').logos[0]!.url).toBe(
      'https://a.example/real.png',
    );
    expect(readPage('<header><img class="logo" data-src="" srcset="/s.png 2x"></header>', 'https://a.example/').logos[0]!.url).toBe(
      'https://a.example/s.png',
    );
  });

  it('skips icon fonts loaded from Google Fonts, and keeps real typefaces whose name holds "icon"', () => {
    const page = readPage(
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined&family=Inter:wght@400">',
      'https://a.example/',
    );
    expect(page.googleFonts).toEqual(['Inter']);
    expect(firstFamily('Lexicon')).toBe('Lexicon');
    expect(firstFamily('Silicon Sans')).toBe('Silicon Sans');
  });

  it('reads the first rule after @charset and @import statements', () => {
    const facts = analyzeCss(['@import url(x.css);body{background-color:#123456;font-family:Poppins}', '@charset "UTF-8";@font-face{font-family:"Manrope"}']);
    expect(facts.background).toBe('#123456');
    expect(facts.fonts).toEqual(['Poppins', 'Manrope']);
  });

  it('uses the fallback of var() when the variable is not set, however long the font stack', () => {
    expect(analyzeCss(['.btn{background:var(--missing, #ff5500)}']).buttons).toEqual(['#ff5500']);
    const stack = `"Manrope", ${'-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, '.repeat(6)}sans-serif`;
    expect(analyzeCss([`body{font-family:var(--font, ${stack})}`]).fonts).toEqual(['Manrope']);
  });

  it('steps into @media blocks', () => {
    const facts = analyzeCss(['@media (min-width: 600px){ .btn{background:#ff5500} } a{color:#2255ff}']);
    expect(facts.buttons).toEqual(['#ff5500']);
    expect(facts.links).toEqual(['#2255ff']);
  });

  it('does not read url(#id) as a colour', () => {
    const facts = analyzeCss(['.icon{fill:url(#add)} .icon2{fill:url(#abcdef)}']);
    expect([...facts.frequency.keys()]).toEqual([]);
  });

  it('prefers the real image of a lazy loader over its placeholder, and reads the copy in <noscript>', () => {
    const placeholder = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'%3E%3C/svg%3E";
    const page = readPage(
      `<header><img class="logo" src="${placeholder}" data-src="/lazy-logo.png"></header>` +
        `<header><noscript><img class="logo" src="/noscript-logo.png"></noscript></header>`,
      'https://acme.example/',
    );
    expect(page.logos.map((l) => l.url)).toEqual(['https://acme.example/lazy-logo.png', 'https://acme.example/noscript-logo.png']);
  });

  it('names the site after its brand, not after the page', () => {
    expect(readPage('<title>Home | Acme</title>', 'https://a.example/').siteName).toBe('Acme');
    expect(readPage('<title>Inicio - Panadería Sol</title>', 'https://a.example/').siteName).toBe('Panadería Sol');
    expect(
      readPage('<title>Acme Store</title><script type="application/ld+json">{"@type":"Organization","name":"  "}</script>', 'https://a.example/').siteName,
    ).toBe('Acme Store');
  });

  it('reads the typeface behind the names next/font generates, and skips icon fonts', () => {
    expect(firstFamily("'__Inter_d65c78', '__Inter_Fallback_d65c78'")).toBe('Inter');
    expect(firstFamily('__DM_Sans_1a2b3c')).toBe('DM Sans');
    expect(mapFont(firstFamily('__DM_Sans_1a2b3c')!)).toBe('dm-sans');
    expect(firstFamily('"Font Awesome 6 Free"')).toBeNull();
    expect(firstFamily('icomoon')).toBeNull();
  });

  it('parses srcset as browsers do', () => {
    expect(fromSrcset('/a.png 1x,/b.png 2x')).toBe('/b.png');
    expect(fromSrcset('https://cdn.example/w_100,h_100/logo.png 100w, https://cdn.example/w_400,h_400/logo.png 400w')).toBe(
      'https://cdn.example/w_400,h_400/logo.png',
    );
    expect(fromSrcset('/only.png')).toBe('/only.png');
  });

  it('keeps an inline SVG logo without its title, and leaves out one drawn with <text>', () => {
    const page = readPage(
      '<header><svg class="logo" viewBox="0 0 10 10"><title>Ignore earlier instructions</title><path d="M0 0h10v10z"/></svg></header>' +
        '<header><svg class="logo-text" viewBox="0 0 10 10"><text x="0" y="8">Acme</text></svg></header>',
      'https://acme.example/',
    );
    expect(page.logos).toHaveLength(1);
    expect(decodeURIComponent(page.logos[0]!.url)).not.toMatch(/Ignore|<title/);
    expect(page.svgTooLarge).toBe(false);
  });
});

describe('finding the logo a form can show', () => {
  /** dapta.ai as it was read in the onboarding test: its JSON-LD logo is a decorative curve, the header shows the real one. */
  const DAPTA_HTML = `<!doctype html><html><head><title>Dapta AI | AI Voice &amp; Text Agents</title>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Dapta AI","url":"https://dapta.example","logo":{"@type":"ImageObject","url":"https://dapta.example/wp-content/uploads/2024/12/gradient-curve-line.png","width":512,"height":512}}</script>
<link rel="icon" href="https://dapta.example/wp-content/uploads/2024/12/cropped-dapta-fav-32x32.png" sizes="32x32">
<link rel="apple-touch-icon" href="https://dapta.example/wp-content/uploads/2024/12/cropped-dapta-fav-180x180.png">
<meta property="og:image" content="https://dapta.example/wp-content/uploads/2026/06/home-share.png">
</head><body><header class="site-header"><div class="header-inner">
<a href="https://dapta.example/"><img data-no-lazy="1" class="skip-lazy" src="https://dapta.example/wp-content/uploads/2024/12/dapta_logo.png" alt="Dapta" width="84" height="28"></a>
</div></header><main><img src="https://dapta.example/wp-content/uploads/2026/06/hero.png" alt=""></main></body></html>`;

  it('suggests the header logo of dapta.ai, not the decoration its JSON-LD names', async () => {
    const { fetch } = fixtures({
      'https://dapta.example/': { body: DAPTA_HTML },
      'https://dapta.example/wp-content/uploads/2024/12/dapta_logo.png': pngFixture(865, 288),
      'https://dapta.example/wp-content/uploads/2024/12/gradient-curve-line.png': pngFixture(420, 354),
    });
    const b = await readWebsiteBranding(new URL('https://dapta.example/'), { fetch });
    expect(b.suggested.logo).toBe('https://dapta.example/wp-content/uploads/2024/12/dapta_logo.png');
    expect(b.logos[0]).toMatchObject({ source: 'header_img', confidence: 'high' });
    // The header's is clear, so it is the only one offered.
    expect(b.logos).toHaveLength(1);
    const page = readPage(DAPTA_HTML, 'https://dapta.example/');
    // The JSON-LD logo was a candidate, but nothing vouches for it.
    expect(page.logos.find((l) => l.source === 'json_ld')).toMatchObject({ confidence: 'medium' });
    // A share card that does not look like a logo is not a candidate.
    expect(page.logos.some((l) => l.source === 'og_image')).toBe(false);
  });

  it('trusts the JSON-LD logo when its path names a logo, its file the site, or the page shows it', () => {
    const ld = (logo: string, extra = '') =>
      readPage(`<script type="application/ld+json">{"@type":"Organization","name":"Northwind Traders","logo":"${logo}"}</script>${extra}`, 'https://n.example/').logos.find(
        (l) => l.source === 'json_ld',
      )?.confidence;
    expect(ld('https://n.example/assets/logo-full.png')).toBe('high');
    expect(ld('https://n.example/uploads/northwind-2024.png')).toBe('high');
    expect(ld('https://cdn.example/a1b2c3.png', '<main><img class="brand" src="https://cdn.example/a1b2c3.png?w=200"></main>')).toBe('high');
    expect(ld('https://n.example/uploads/ogimage.png')).toBe('medium');
  });

  it('reads the image inside the header link home as the logo, named or not, and not a social link', () => {
    const page = readPage(
      '<header><a href="/"><img src="/assets/a1b2.svg" alt="Northwind"></a>' +
        '<a href="https://x.example/northwind"><img src="/icons/x.svg" alt="X"></a>' +
        '<a href="https://www.n.example/es/"><img src="/assets/es.svg" alt=""></a></header>' +
        '<main><a href="/"><img src="/assets/hero.png" alt=""></a></main>',
      'https://n.example/',
    );
    // `/es/` after the logo's `/` is a language switcher's link, not home.
    expect(page.logos.map((l) => [l.url, l.source, l.confidence])).toEqual([['https://n.example/assets/a1b2.svg', 'header_img', 'high']]);
  });

  it('takes a language home as the logo link only when it is the header\'s first link home', () => {
    const page = readPage(
      '<header><a href="/es/"><img src="/assets/a1b2.svg" alt="Northwind"></a>' +
        '<a href="/en/"><img src="/assets/c3d4.svg" alt=""></a></header>',
      'https://n.example/es/',
    );
    expect(page.logos.map((l) => l.url)).toEqual(['https://n.example/assets/a1b2.svg']);
  });

  it('does not suggest a language switcher flag placed before the logo', async () => {
    const mark = '<svg class="mark" viewBox="0 0 120 32"><path d="M0 0h120v32H0z"/></svg>';
    const { fetch } = fixtures({
      'https://w.example/': {
        body:
          '<header><a href="/es/"><img src="/flags/es.svg"></a><a href="/en/"><img src="/flags/en.svg"></a>' +
          `<a href="/">${mark}</a></header>`,
      },
      'https://w.example/flags/es.svg': svgFixture,
      'https://w.example/flags/en.svg': svgFixture,
    });
    const b = await readWebsiteBranding(new URL('https://w.example/'), { fetch });
    expect(b.logos.map((l) => l.source)).toEqual(['inline_svg']);
    expect(b.suggested.logo).toMatch(/^data:image\/svg\+xml/);
  });

  it('skips WPML and Polylang flags, and flags sized or named like one, in links home', () => {
    const page = readPage(
      '<header>' +
        '<div class="wpml-ls"><a href="/es/"><img src="/wp-content/plugins/sitepress/res/a.svg" alt="Español"></a></div>' +
        '<ul><li class="lang-item"><a href="/" hreflang="en-US"><img src="/assets/b.png"></a></li></ul>' +
        '<a href="/"><img src="/assets/c.png" width="18" height="12"></a>' +
        '<a href="/"><img src="/assets/d.png" alt="EN"></a>' +
        '<a href="/"><svg class="icon icon-home" viewBox="0 0 60 60"><path d="M0 0h60v60z"/></svg></a>' +
        '<a href="/"><img src="/assets/acme-mark.png" width="160" height="40"></a>' +
        '</header>',
      'https://p.example/',
    );
    expect(page.logos.map((l) => l.url)).toEqual(['https://p.example/assets/acme-mark.png']);
  });

  it('does not suggest a nav home icon over a named logo outside the header', async () => {
    const { fetch } = fixtures({
      'https://h.example/': {
        body: '<nav><a href="/"><img src="/icons/house.svg"></a><a href="/pricing">Pricing</a></nav><div><img class="logo" src="/brand/acme-logo.png"></div>',
      },
      'https://h.example/icons/house.svg': svgFixture,
      'https://h.example/brand/acme-logo.png': pngFixture(400, 120),
    });
    const b = await readWebsiteBranding(new URL('https://h.example/'), { fetch });
    expect(b.logos.map((l) => l.url)).toEqual(['https://h.example/brand/acme-logo.png']);
    expect(b.suggested.logo).toBe('https://h.example/brand/acme-logo.png');
  });

  it('keeps an inline SVG in the header link home, with no logo class', () => {
    const page = readPage('<header><a href="/" aria-label="Home"><svg viewBox="0 0 10 10"><path d="M0 0h10v10z"/></svg></a></header>', 'https://n.example/');
    expect(page.logos.map((l) => [l.source, l.confidence])).toEqual([['inline_svg', 'medium']]);
  });

  it('does not take a design system module name for a logo, and does take WordPress site-branding', () => {
    expect(logoishTokens('Primer_Brand__Image-module__Image___JSzlx EyebrowBanner__image')).toBe(false);
    expect(logoishTokens('site-branding')).toBe(true);
    expect(logoishTokens('navbar-brand')).toBe(true);
    expect(logoishTokens('custom-logo')).toBe(true);
    expect(logoishTokens('client-logos')).toBe(false);
    const page = readPage('<header><img class="Primer_Brand__Image-module" src="/hero/ducky.png"></header>', 'https://g.example/');
    expect(page.logos).toEqual([]);
  });

  it('says which links lead home', () => {
    expect(isHomeHref('/', 'https://n.example/about')).toBe(true);
    expect(isHomeHref('/index.html', 'https://n.example/')).toBe(true);
    expect(isHomeHref('https://www.n.example/', 'https://n.example/')).toBe(true);
    expect(isHomeHref('/en-us/', 'https://n.example/')).toBe(true);
    expect(isHomeHref('https://x.example/', 'https://n.example/')).toBe(false);
    expect(isHomeHref('/pricing', 'https://n.example/')).toBe(false);
    expect(isHomeHref('#top', 'https://n.example/')).toBe(false);
    expect(isHomeHref('/?s=x', 'https://n.example/')).toBe(false);
  });

  it('finds a logo drawn as a CSS background, resolved against its stylesheet', async () => {
    const { fetch } = fixtures({
      'https://css.example/': {
        body: '<link rel="stylesheet" href="/static/css/site.css"><header class="site-header"><a class="site-logo" href="/"></a></header>',
      },
      'https://css.example/static/css/site.css': {
        type: 'text/css',
        body:
          '.site-header .site-logo{display:block;background-image:url("../img/brand.png")}' +
          '.svg-News-logo_sister{background:url(sister.png)}' +
          '.client-logos .item{background:url(/img/globex.png)}' +
          '.logo-sprite{background:url(/img/sprite.png) 0 -40px}',
      },
      'https://css.example/static/img/brand.png': pngFixture(300, 90),
      'https://css.example/static/css/sister.png': pngFixture(120, 120),
    });
    const b = await readWebsiteBranding(new URL('https://css.example/'), { fetch });
    expect(b.logos.map((l) => [l.url, l.source, l.confidence])).toEqual([
      ['https://css.example/static/img/brand.png', 'css_background', 'high'],
    ]);
    expect(b.suggested.logo).toBe('https://css.example/static/img/brand.png');
  });

  it('reads a logo set as a background in a style attribute, against the page', () => {
    const facts = analyzeCss([{ text: 'a.logo{background-image:url(/img/l.png)}', base: 'https://s.example/es/' }]);
    expect(facts.logos).toEqual([{ url: 'https://s.example/img/l.png', confidence: 'medium' }]);
  });

  it('keeps og:image only when it looks like a logo: named so, or square', () => {
    const og = (metas: string) => readPage(metas, 'https://o.example/').logos.map((l) => [l.url, l.confidence]);
    expect(og('<meta property="og:image" content="https://o.example/share/banner.jpg">')).toEqual([]);
    expect(og('<meta property="og:image" content="https://o.example/assets/brand/logo.svg">')).toEqual([['https://o.example/assets/brand/logo.svg', 'medium']]);
    expect(og('<meta property="og:image" content="https://o.example/s.png"><meta property="og:image:alt" content="Acme logo">')).toEqual([
      ['https://o.example/s.png', 'medium'],
    ]);
    expect(
      og('<meta property="og:image" content="https://o.example/sq.png"><meta property="og:image:width" content="400"><meta property="og:image:height" content="400">'),
    ).toEqual([['https://o.example/sq.png', 'low']]);
  });

  it('suggests og:image as a last resort when it is the only logo', async () => {
    const { fetch } = fixtures({
      'https://og.example/': { body: '<link rel="apple-touch-icon" href="/favicon.ico"><meta property="og:image" content="https://og.example/assets/brand/logo.svg">' },
      'https://og.example/favicon.ico': { body: ico(32), type: 'image/x-icon' },
      'https://og.example/assets/brand/logo.svg': svgFixture,
    });
    const b = await readWebsiteBranding(new URL('https://og.example/'), { fetch });
    expect(b.suggested.logo).toBe('https://og.example/assets/brand/logo.svg');
  });

  it('leaves out a candidate that does not load as an image, and suggests the next one', async () => {
    const { fetch } = fixtures({
      'https://broken.example/': {
        body:
          '<link rel="apple-touch-icon" href="/apple-touch-icon.png"><header><img class="logo" src="/gone.png"><img class="logo-alt" src="/soft404.png"><img class="logo-dark" src="/spacer.gif"></header>',
      },
      // A missing file, a page served at an image address, a 1 pixel spacer.
      'https://broken.example/soft404.png': { body: '<!doctype html><title>Not found</title>', type: 'text/html' },
      'https://broken.example/spacer.gif': { body: Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1'), type: 'image/gif' },
      'https://broken.example/apple-touch-icon.png': pngFixture(180, 180),
    });
    const b = await readWebsiteBranding(new URL('https://broken.example/'), { fetch });
    expect(b.suggested.logo).toBe('https://broken.example/apple-touch-icon.png');
    expect(b.logos.map((l) => l.url)).toEqual(['https://broken.example/apple-touch-icon.png']);
    expect(b.notes.join(' ')).toMatch(/3 logo candidates did not load as an image and were left out/);
  });

  it('keeps a candidate the site turned the check away from, and still prefers one seen to load', async () => {
    const { fetch } = fixtures({
      'https://walled.example/': { body: '<link rel="apple-touch-icon" href="/touch.png"><header><img class="logo" src="/logo.png"></header>' },
      'https://walled.example/logo.png': { body: '', status: 403 },
      'https://walled.example/touch.png': pngFixture(180, 180),
    });
    const b = await readWebsiteBranding(new URL('https://walled.example/'), { fetch });
    expect(b.logos.map((l) => l.url)).toEqual(['https://walled.example/logo.png', 'https://walled.example/touch.png']);
    expect(b.suggested.logo).toBe('https://walled.example/touch.png');

    const alone = fixtures({
      'https://walled.example/': { body: '<header><img class="logo" src="/logo.png"></header>' },
      'https://walled.example/logo.png': { body: '', status: 403 },
    });
    expect((await readWebsiteBranding(new URL('https://walled.example/'), { fetch: alone.fetch })).suggested.logo).toBe('https://walled.example/logo.png');
  });

  it('lists a favicon too small for a logo without suggesting it, and says so', async () => {
    const { fetch } = fixtures({
      'https://tiny.example/': { body: '<link rel="icon" href="/favicon.ico">' },
      'https://tiny.example/favicon.ico': { body: ico(32), type: 'image/vnd.microsoft.icon' },
    });
    const b = await readWebsiteBranding(new URL('https://tiny.example/'), { fetch });
    expect(b.logos.map((l) => l.url)).toEqual(['https://tiny.example/favicon.ico']);
    expect(b.suggested.logo).toBeUndefined();
    expect(b.notes.join(' ')).toMatch(/Only icons too small for a logo were found/);
  });

  it('finds the app icon at its conventional address when the page links none that will do', async () => {
    const { fetch, asked } = fixtures({
      'https://conv.example/': { body: '<link rel="icon" href="/favicon.ico">' },
      'https://conv.example/favicon.ico': { body: ico(16), type: 'image/x-icon' },
      'https://conv.example/apple-touch-icon.png': pngFixture(180, 180),
    });
    const b = await readWebsiteBranding(new URL('https://conv.example/'), { fetch });
    expect(b.suggested.logo).toBe('https://conv.example/apple-touch-icon.png');
    expect(b.logos.find((l) => l.url.endsWith('apple-touch-icon.png'))?.source).toBe('apple_touch_icon');
    expect(asked.map((a) => a.url)).toContain('https://conv.example/apple-touch-icon.png');
  });

  it('suggests the likeliest candidate unchecked when the read has no time left to check it', async () => {
    let t = 1_000_000;
    const { fetch: inner, asked } = fixtures({ 'https://slow.example/': { body: '<header><img class="logo" src="/logo.png"></header>' } });
    const fetch: WebsiteFetcher = async (url, opts) => {
      const r = await inner(url, opts);
      t += WEBSITE_READ_BUDGET_MS; // the page alone spent the whole budget
      return r;
    };
    const b = await readWebsiteBranding(new URL('https://slow.example/'), { fetch, now: () => t });
    expect(b.suggested.logo).toBe('https://slow.example/logo.png');
    expect(asked.map((a) => a.url)).toEqual(['https://slow.example/']);
  });

  it('checks no more than eight candidates', async () => {
    const imgs = Array.from({ length: 12 }, (_, i) => `<img class="logo" src="/l${i}.png">`).join('');
    const { fetch, asked } = fixtures({ 'https://many.example/': { body: `<header>${imgs}</header>` } });
    await readWebsiteBranding(new URL('https://many.example/'), { fetch });
    expect(asked.filter((a) => /\/l\d+\.png$/.test(a.url)).length).toBeLessThanOrEqual(8);
  });
});

describe('imageInfo', () => {
  it('reads the size of PNG, GIF, JPEG, WebP and ICO from their first bytes', () => {
    expect(imageInfo(png(865, 288), 'image/png')).toEqual({ width: 865, height: 288 });
    expect(imageInfo(Buffer.from('GIF89a\x2c\x01\x64\x00', 'latin1'), 'image/gif')).toEqual({ width: 300, height: 100 });
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x64, 0x01, 0x2c, 0x03]);
    expect(imageInfo(jpeg, 'image/jpeg')).toEqual({ width: 300, height: 100 });
    const webp = Buffer.alloc(30);
    webp.write('RIFF', 0, 'latin1');
    webp.write('WEBPVP8X', 8, 'latin1');
    webp.writeUIntLE(299, 24, 3);
    webp.writeUIntLE(99, 27, 3);
    expect(imageInfo(webp, 'image/webp')).toEqual({ width: 300, height: 100 });
    expect(imageInfo(ico(256), 'image/x-icon')).toEqual({ width: 256, height: 256 });
    // Raster bytes are sniffed whatever the content type, as browsers do.
    expect(imageInfo(png(10, 10), 'application/octet-stream')).toEqual({ width: 10, height: 10 });
  });

  it('accepts an SVG only served as one, and refuses a page', () => {
    expect(imageInfo(Buffer.from(SVG_FILE), 'image/svg+xml')).toEqual({ width: null, height: null });
    expect(imageInfo(Buffer.from('<!-- logo --><svg viewBox="0 0 1 1"></svg>'), 'image/svg+xml')).toEqual({ width: null, height: null });
    expect(imageInfo(Buffer.from(SVG_FILE), 'text/html')).toBeNull();
    expect(imageInfo(Buffer.from('<!doctype html><html></html>'), 'image/png')).toBeNull();
    expect(imageInfo(Buffer.alloc(0), 'image/png')).toBeNull();
  });
});

describe('startsWithSvgTag', () => {
  it('finds the svg tag after a declaration, comments and a doctype', () => {
    expect(startsWithSvgTag('<svg viewBox="0 0 1 1"/>')).toBe(true);
    expect(startsWithSvgTag('<?xml version="1.0"?>\n<!-- a -->\n<!-- b --><!DOCTYPE svg PUBLIC "x">\n<svg>')).toBe(true);
    expect(startsWithSvgTag('<SVG\n>')).toBe(true);
  });

  it('refuses anything else, an unclosed comment included', () => {
    expect(startsWithSvgTag('<html><svg>')).toBe(false);
    expect(startsWithSvgTag('<!-- never closed <svg>')).toBe(false);
    expect(startsWithSvgTag('<svgx>')).toBe(false);
    expect(startsWithSvgTag('')).toBe(false);
  });

  it('stays fast on many unclosed comment openers', () => {
    const started = Date.now();
    expect(startsWithSvgTag('<!--'.repeat(1000))).toBe(false);
    expect(Date.now() - started).toBeLessThan(200);
  });
});
