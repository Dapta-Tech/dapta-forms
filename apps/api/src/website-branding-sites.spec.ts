/**
 * The website branding reader over twelve real home pages of different trades
 * (Elementor, Astra, Blocksy, WPBakery, Shopify, Wix, Bootstrap, Brizy,
 * Astro), saved and trimmed to the markup and CSS that decide the answer, with
 * the businesses' names changed. The colour and logo expected of each were
 * read off the page by eye. No network: `__fixtures__/websites` holds them.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { pickStylesheets, readPage, readWebsiteBranding } from './website-branding';
import { closestFont } from './website-fonts';
import { logoPaint } from './website-logo-paint';
import { isProfileHost, unreadablePage } from './website-unreadable';
import { WebsiteFetchError, type WebsiteFetcher } from './website-fetch';

const DIR = join(__dirname, '__fixtures__', 'websites');

type Rgb = [number, number, number];
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

/** A PNG drawn like a logo: a mark in `accent`, lettering in `ink`, on `box` or on nothing. */
function logoPng({ ink, accent, box }: { ink?: string; accent?: string; box?: string }): Buffer {
  const [width, height] = [64, 32];
  const rows = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const color = y < 8 || y >= 24 || x >= 56 ? box : x < 24 ? (accent ?? ink) : (ink ?? accent);
      if (color) rows.set([...rgb(color), 255], y * (1 + width * 4) + 1 + x * 4);
    }
  }
  const chunk = (name: string, data: Buffer) => {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0);
    b.write(name, 4, 'latin1');
    data.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)) >>> 0, 8 + data.length);
    return b;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  head[9] = 6;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

const answer = (url: string, contentType: string, body: string | Buffer) => ({
  url,
  status: 200,
  contentType,
  charset: 'utf-8',
  truncated: false,
  body: Buffer.from(body),
});

/** Serves a saved site: its page, its stylesheets, its logo, and a plain grey image for any other. */
function saved(name: string, logo: RegExp, paint: Parameters<typeof logoPng>[0]): WebsiteFetcher {
  const html = readFileSync(join(DIR, `${name}.html`), 'utf8');
  const sheets = new Map<string, string>();
  let css = '';
  try {
    css = readFileSync(join(DIR, `${name}.css`), 'utf8');
  } catch {
    // Its CSS is all in the page.
  }
  for (const part of css.split('/* file: ').slice(1)) {
    const end = part.indexOf(' */\n');
    sheets.set(new URL(part.slice(0, end), `https://${name}.example/`).href, part.slice(end + 4));
  }
  return async (url) => {
    if (url === `https://${name}.example/`) return answer(url, 'text/html', html);
    if (sheets.has(url)) return answer(url, 'text/css', sheets.get(url)!);
    if (/\.css$|fonts\.googleapis/.test(url)) return answer(url, 'text/css', '');
    return answer(url, 'image/png', logoPng(logo.test(url) ? paint : { ink: '#777777' }));
  };
}

interface Site {
  name: string;
  logo: RegExp;
  paint: Parameters<typeof logoPng>[0];
  tone: 'light' | 'dark';
  color: string;
  background?: string;
  font: { original: string | null; closest: string | null; fontFamily: string | null };
}

const SITES: Site[] = [
  {
    // Elementor: black and yellow, with the theme's default pink on every link and a wall of clients' logos.
    name: 'agency',
    logo: /\/Logo-Blanco-Website-1024x283\.png$/,
    paint: { ink: '#ffffff', accent: '#ffce00' },
    tone: 'light',
    color: '#ffce00',
    background: '#000000',
    font: { original: 'Visby CF', closest: 'poppins', fontFamily: null },
  },
  {
    // WooCommerce: the icons of its header are no logo, and its font picker loads forty typefaces.
    name: 'fashion',
    logo: /\/Logo-Nombre-Gris-WEB-SVG-200x80-1\.svg$/,
    paint: { ink: '#4a4a49' },
    tone: 'dark',
    color: '#b82c3c',
    background: '#ffffff',
    font: { original: 'Fira Sans', closest: 'inter', fontFamily: null },
  },
  {
    // Wix: its JSON-LD logo is a photo of a building.
    name: 'law-wix',
    logo: /\/nordica-Abogados-Estudio-Juridico-Chil\.png$/,
    paint: { ink: '#555555', accent: '#6ba5d6' },
    tone: 'dark',
    color: '#6ba5d6',
    font: { original: 'Arial', closest: 'inter', fontFamily: null },
  },
  {
    name: 'law-wordpress',
    logo: /\/Logo-robledo_web-bl\.png$/,
    paint: { ink: '#ffffff' },
    tone: 'light',
    color: '#bf9e59',
    background: '#ffffff',
    font: { original: null, closest: null, fontFamily: 'poppins' },
  },
  {
    name: 'pets',
    logo: /\/Huellas-logo-navy\.svg$/,
    paint: { accent: '#0f2f40' },
    tone: 'dark',
    color: '#0f2f40',
    background: '#fffcf6',
    font: { original: 'Fredoka', closest: 'poppins', fontFamily: null },
  },
  {
    // Bootstrap: its blue is in the CSS more than the brand's green, and the clients' logos sit by the page's own.
    name: 'garden',
    logo: /\/images\/pradera-logo\.png$/,
    paint: { ink: '#1c2f1f', accent: '#9bcb3c', box: '#ffffff' },
    tone: 'dark',
    color: '#0f2a1c',
    background: '#ffffff',
    font: { original: 'Bricolage Grotesque', closest: 'figtree', fontFamily: 'figtree' },
  },
  {
    // The only place its red is written is the logo.
    name: 'gym',
    logo: /\/img3\/Logo\.png$/,
    paint: { ink: '#ffffff', accent: '#fe0000' },
    tone: 'light',
    color: '#fe0000',
    font: { original: null, closest: null, fontFamily: null },
  },
  {
    // The green of its chat bubble is WhatsApp's.
    name: 'real-estate',
    logo: /\/images\/LOGO%20U-01\.png$/,
    paint: { ink: '#1b2436', accent: '#e5133c' },
    tone: 'dark',
    color: '#d31a2a',
    font: { original: 'Multicolore', closest: 'inter', fontFamily: null },
  },
  {
    name: 'clinic',
    logo: /\/img\/brand\/alba-logo\.png$/,
    paint: { ink: '#7c8488', accent: '#1ebbc3' },
    tone: 'dark',
    color: '#1ebbc3',
    font: { original: null, closest: null, fontFamily: 'inter' },
  },
  {
    name: 'dental',
    logo: /\/logo-color-molar\.png$/,
    paint: { ink: '#021691', accent: '#fd671a' },
    tone: 'dark',
    color: '#fd671a',
    background: '#fafafa',
    font: { original: 'Montserrat', closest: 'poppins', fontFamily: null },
  },
  {
    // Shopify: the blue is the express checkout's.
    name: 'coffee',
    logo: /\/Altura_LOGO_Nuevo\.png$/,
    paint: { ink: '#111111', accent: '#ee3124', box: '#ffffff' },
    tone: 'dark',
    color: '#ee3124',
    background: '#ffffff',
    font: { original: null, closest: null, fontFamily: null },
  },
  {
    // A black and white brand: its colour is the black of its buttons.
    name: 'roaster',
    logo: /\/encabezado_copia_90x\.png$/,
    paint: { ink: '#ffffff' },
    tone: 'light',
    color: '#121212',
    background: '#ffffff',
    font: { original: 'Assistant', closest: 'inter', fontFamily: null },
  },
];

describe('the brand of real websites', () => {
  it.each(SITES)('$name: its own colour, its only logo and its typeface', async ({ name, logo, paint, tone, color, background, font }) => {
    const b = await readWebsiteBranding(new URL(`https://${name}.example/`), { fetch: saved(name, logo, paint) });
    expect(b.suggested.primaryColor).toBe(color);
    expect(b.colors.primary).toBe(color);
    expect(b.suggested.background).toBe(background);
    expect(b.suggested.logo).toMatch(logo);
    expect(b.logos).toHaveLength(1);
    expect(b.logos[0]).toMatchObject({ url: b.suggested.logo, confidence: 'high', tone });
    expect(b.fonts).toMatchObject(font);
    expect(b.notes.some((n) => /needs a dark background/.test(n))).toBe(tone === 'light');
    if (font.original) expect(b.notes.join(' ')).toContain(`${font.original}, which is not one of the typefaces dForms offers. The closest one is ${font.closest}`);
  });
});

describe('a page that is not the business website', () => {
  const read = async (url: string, pages: Record<string, { body: string; at?: string }>) => {
    const asked: string[] = [];
    const fetch: WebsiteFetcher = async (u) => {
      asked.push(u);
      const page = pages[u];
      if (!page) throw new WebsiteFetchError('WEBSITE_UNREADABLE', 'HTTP 404', 404);
      return answer(page.at ?? u, 'text/html', page.body);
    };
    const error = await readWebsiteBranding(new URL(url), { fetch }).then(
      () => null,
      (e: unknown) => e as WebsiteFetchError,
    );
    return { error, asked };
  };

  it('refuses a profile on a social network or a link-in-bio page without asking for it', async () => {
    for (const url of ['https://www.instagram.com/acme/', 'https://m.facebook.com/acme', 'https://linktr.ee/acme', 'https://x.com/acme']) {
      const { error, asked } = await read(url, {});
      expect(error, url).toMatchObject({ code: 'WEBSITE_UNREADABLE', status: 422 });
      expect(error!.message).toMatch(/could not be read/);
      expect(asked).toEqual([]);
    }
    expect(isProfileHost('notinstagram.com')).toBe(false);
    expect(isProfileHost('netflix.com')).toBe(false);
    expect(isProfileHost('instagram.com.example')).toBe(false);
  });

  it('refuses a site that forwards to a profile', async () => {
    const { error } = await read('https://acme.example/', { 'https://acme.example/': { body: '<title>Acme</title>', at: 'https://www.instagram.com/accounts/login/' } });
    expect(error).toMatchObject({ code: 'WEBSITE_UNREADABLE' });
  });

  it('refuses a login page and a check for robots, whatever the site', async () => {
    const login =
      '<title>Iniciar sesión</title><header><a href="/"><img class="logo" src="/logo.png"></a></header><form><input type="email"><input type="password"></form>';
    const pages = {
      'https://app.example/': { body: login, at: 'https://app.example/login?next=%2F' },
      'https://plain.example/': { body: login },
      'https://check.example/': { body: '<title>Just a moment...</title><div id="challenge-form"></div>' },
    };
    expect((await read('https://app.example/', pages)).error?.message).toMatch(/login page/);
    expect((await read('https://plain.example/', pages)).error?.message).toMatch(/login page/);
    expect((await read('https://check.example/', pages)).error?.message).toMatch(/check for robots/);
  });

  it('still reads a shop whose home has a login box, and a page that only talks about access', () => {
    const signs = { url: 'https://shop.example/', title: 'Acme | Tienda', html: '', hasPasswordField: true, hasTextField: true, linkCount: 40 };
    expect(unreadablePage(signs)).toBeNull();
    expect(unreadablePage({ ...signs, title: 'Cómo acceder a un subsidio | Acme', hasPasswordField: false, linkCount: 6 })).toBeNull();
    expect(unreadablePage({ ...signs, title: 'Un momento de calma | Spa', hasPasswordField: false })).toBeNull();
    expect(unreadablePage({ ...signs, title: 'Log in to Acme', hasPasswordField: false, linkCount: 6 })).toMatch(/login page/);
  });
});

describe('what a logo is painted with', () => {
  it('tells a light logo from a dark one, and its colour, in a PNG', () => {
    expect(logoPaint(logoPng({ ink: '#ffffff' }))).toEqual({ tone: 'light', color: null });
    expect(logoPaint(logoPng({ ink: '#ffffff', accent: '#ffce00' }))).toEqual({ tone: 'light', color: '#ffce00' });
    expect(logoPaint(logoPng({ ink: '#101010', accent: '#ffce00' }))).toEqual({ tone: 'dark', color: '#ffce00' });
    // It brings its own background: white reads on white, black on black.
    expect(logoPaint(logoPng({ ink: '#101010', box: '#ffffff' }))).toMatchObject({ tone: 'dark' });
    expect(logoPaint(logoPng({ ink: '#ffffff', box: '#000000' }))).toMatchObject({ tone: 'light' });
    expect(logoPaint(logoPng({ ink: '#ffffff', box: '#d31a2a' }))).toEqual({ tone: null, color: '#d31a2a' });
  });

  it('reads an SVG, its classes and groups included', () => {
    const svg = (body: string) => logoPaint(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9">${body}</svg>`));
    expect(svg('<path fill="#fff" d="M0 0h9v9z"/>')).toEqual({ tone: 'light', color: null });
    expect(svg('<style>.a{fill:#ffffff}</style><path class="a" d="M0 0h9v9z"/>')).toEqual({ tone: 'light', color: null });
    expect(svg('<g fill="#0f2f40"><path d="M0 0h9v9z"/></g>')).toEqual({ tone: 'dark', color: '#0f2f40' });
    expect(svg('<path d="M0 0h9v9z"/>')).toEqual({ tone: 'dark', color: null });
    // A clip path is not drawn.
    expect(svg('<defs><clipPath id="c"><path fill="#f00" d="M0 0h9v9z"/></clipPath></defs><path fill="#fff" d="M0 0h9v9z"/>')).toMatchObject({ color: null });
  });

  it('guesses nothing from a broken image or a format it does not decode', () => {
    const whole = logoPng({ ink: '#ffffff' });
    expect(logoPaint(whole.subarray(0, 40))).toBeNull();
    expect(logoPaint(Buffer.from('RIFF....WEBPVP8 '))).toBeNull();
    expect(logoPaint(Buffer.alloc(0))).toBeNull();
  });

  it('refuses to inflate an image far larger than its bytes', () => {
    const bomb = logoPng({ ink: '#ffffff' });
    const data = deflateSync(Buffer.alloc(40_000_000), { level: 9 });
    const head = bomb.subarray(0, 33);
    const idat = Buffer.alloc(8);
    idat.writeUInt32BE(data.length, 0);
    idat.write('IDAT', 4, 'latin1');
    expect(logoPaint(Buffer.concat([head, idat, data]))).toBeNull();
  });
});

describe('other companies on the page', () => {
  it('leaves out payment methods, integrations and a wall of logos, named or not', () => {
    const page = readPage(
      '<title>Acme</title><header><a href="/"><img src="/img/acme-logo.png" alt="Acme"></a></header>' +
        '<main><img class="logo" src="/img/shopify-logo.png" alt="Shopify"><img class="logo" src="/img/mercado-pago-logo.png" alt="Mercado Pago"></main>' +
        '<main><img class="logo" src="/a/globex-logo.png"><img class="logo" src="/a/initech-logo.png"><img class="logo" src="/a/umbrella-logo.png"></main>',
      'https://acme.example/',
    );
    expect(page.logos.map((l) => l.url)).toEqual(['https://acme.example/img/acme-logo.png']);
  });
});

describe('the stylesheets and the typefaces', () => {
  it("reads the site's own stylesheets when there are more than it can, keeping their order", () => {
    const stock = Array.from({ length: 20 }, (_, i) => `https://s.example/wp-content/plugins/p${i}/style.css`);
    const own = ['https://s.example/wp-content/uploads/elementor/css/post-5.css', 'https://s.example/css/brand.css'];
    const picked = pickStylesheets([...stock, ...own]);
    expect(picked.slice(-2)).toEqual(own);
    expect(picked.length).toBeLessThan(stock.length);
    expect(picked[0]).toBe(stock[0]);
  });

  it('names the typeface dForms offers that looks most like another', () => {
    expect(closestFont('Montserrat')).toBe('poppins');
    expect(closestFont('Roboto')).toBe('inter');
    expect(closestFont('Roboto Slab')).toBe('fraunces');
    expect(closestFont('Bodoni Moda')).toBe('playfair');
    expect(closestFont('JetBrains Mono')).toBe('space-grotesk');
    expect(closestFont('Some Unknown Serif')).toBe('fraunces');
    expect(closestFont('Something Else')).toBe('inter');
  });
});
