/**
 * The website branding reader over fifteen real home pages of different trades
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

/** A PNG drawn like a logo: a mark in `accent`, lettering in `ink`, on `box` or on nothing. `round` leaves the box's sides clear. */
/** `clear` rounds the box's corners: a few clear pixels that still carry that colour, as icon exporters leave them. */
function logoPng({ ink, accent, box, round, clear }: { ink?: string; accent?: string; box?: string; round?: boolean; clear?: string }): Buffer {
  const [width, height] = [64, 32];
  const rows = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * (1 + width * 4) + 1 + x * 4;
      if (clear && Math.min(x, width - 1 - x) + Math.min(y, height - 1 - y) < 2) {
        rows.set([...rgb(clear), 0], at);
        continue;
      }
      const color = round && (x < 4 || x >= 60) ? undefined : y < 8 || y >= 24 || x >= 56 ? box : x < 24 ? (accent ?? ink) : (ink ?? accent);
      if (color) rows.set([...rgb(color), 255], at);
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
  {
    // Elementor, black and yellow: the icon library's stylesheets come first, and one button is black.
    name: 'cycling',
    logo: /\/logo-02\.webp$/,
    paint: { ink: '#ffffff' },
    tone: 'light',
    color: '#ffe900',
    font: { original: null, closest: null, fontFamily: null },
  },
  {
    // More of the page is painted in the slate of its text than in the blue of its logo.
    name: 'software',
    logo: /\/Logo_azul_9fdba69445\.svg$/,
    paint: { accent: '#009dff' },
    tone: 'dark',
    color: '#009dff',
    font: { original: null, closest: null, fontFamily: null },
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

describe('the colour a site declares', () => {
  const colors = async (html: string, logo: Parameters<typeof logoPng>[0] = { ink: '#777777' }) => {
    const fetch: WebsiteFetcher = async (url) => (/\.png$/.test(url) ? answer(url, 'image/png', logoPng(logo)) : answer(url, 'text/html', html));
    return (await readWebsiteBranding(new URL('https://acme.example/'), { fetch })).colors;
  };
  const body = (inner: string) => `<body>${inner}${'<p><span></span></p>'.repeat(20)}</body>`;

  it('puts the theme-color before a brand variable one rule paints', async () => {
    const b = await readWebsiteBranding(new URL('https://delivery.example/'), { fetch: saved('delivery', /touch-icon/, { accent: '#ff284e', box: '#ff284e' }) });
    expect(b.colors.primary).toBe('#ff441f');
    expect(b.colors.candidates.map((c) => c.value)).toContain('#34c85a');
  });

  it('puts a brand variable the page uses before one black button', async () => {
    const css = ':root{--brand:#ffe900}.price{color:var(--brand)}.btn{background:#000}';
    expect((await colors(`<style>${css}</style>${body('<a class="btn"></a><b class="price"></b>')}`)).primary).toBe('#ffe900');
    // With no colour of its own, the site is a black one.
    expect((await colors(`<style>.btn{background:#000}</style>${body('<a class="btn"></a>')}`)).primary).toBe('#000000');
  });

  it('weighs an icon that is not tied to the business below a button the page paints', async () => {
    const css = '.btn{background-color:#1a7f37}';
    const page = (logo: string) => `<head>${logo}<style>${css}</style></head>${body('<a class="btn"></a>')}`;
    const icon = { ink: '#ffffff', box: '#6a1b9a' };
    // A home screen icon may be a template's or a product's: it backs a colour, it does not decide it.
    expect((await colors(page('<link rel="apple-touch-icon" href="/icon.png">'), icon)).primary).toBe('#1a7f37');
    // The logo the header links home with is the business's own.
    const header = '<header><a href="/"><img class="logo" alt="Acme" src="/acme-logo.png"></a></header><a class="btn"></a>';
    expect((await colors(`<head><style>${css}</style></head>${body(header)}`, icon)).primary).toBe('#6a1b9a');
  });

  it("does not take a library's dark button for the brand's black", async () => {
    const css = '.btn-dark{background-color:#343a40}.btn{background-color:#212529}.hero{background-color:#f9e168}';
    expect((await colors(`<style>${css}</style>${body('<a class="btn btn-dark"></a><div class="hero"></div>')}`)).primary).toBe('#f9e168');
  });
});

describe('a hostile page', () => {
  const timed = async (html: string) => {
    const start = performance.now();
    await readWebsiteBranding(new URL('https://acme.example/'), { fetch: async (url) => answer(url, 'text/html', html) });
    return performance.now() - start;
  };
  // A regex that backtracks holds the API for seconds or minutes on these; linear, each takes milliseconds.
  it.each([
    ['a font-family value of spaces', `<style>body{font-family:a${' '.repeat(900_000)}b}</style>`],
    ['headings full of <', `<h1>${'<'.repeat(1990)}</h1>`.repeat(750)],
    ['a logo file of digits', `<header><img class="logo" src="/${'1'.repeat(1500)}a.png"></header>`],
    ['an endless title', `<title>${'verifica'.repeat(150_000)}</title>`],
  ])('reads %s without holding the process', async (_, html) => {
    expect(await timed(html)).toBeLessThan(1000);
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

  const bare = { url: 'https://acme.example/', title: '', html: '', hasPasswordField: false, hasTextField: false, linkCount: 0 };
  it.each([
    'Radware Captcha Page',
    'One moment, please...',
    'Robot Challenge Screen',
    'Human Verification',
    'Access to this page has been denied',
    'Robot or human?',
    'Vercel Security Checkpoint',
    'Verificando que eres humano',
    'Sucuri WebSite Firewall - Access Denied',
    'Just a moment...',
    'Acme | Verifica que no eres un robot',
    'Request Rejected',
    'Web Page Blocked!',
    'Please Wait... | Cloudflare',
    'Client Challenge',
    'Performing security verification',
    'Bot Detected',
    'Not Acceptable!',
    'Verificação de segurança',
  ])('refuses the block page titled "%s", on any site', (title) => {
    expect(unreadablePage({ ...bare, title })).toMatch(/check for robots/);
    // The same words over a whole site are the business's own.
    expect(unreadablePage({ ...bare, title, linkCount: 40 })).toBeNull();
  });

  it('reads a business whose name or page sounds like a login or a check', () => {
    const form = { ...bare, hasTextField: true, linkCount: 12 };
    expect(unreadablePage({ ...form, title: 'Entrar en forma | Gimnasio Acme' })).toBeNull();
    expect(unreadablePage({ ...form, title: 'Acceder con confianza - Acme Seguros' })).toBeNull();
    expect(unreadablePage({ ...bare, title: 'Security Checks Ltd | Background screening', linkCount: 40 })).toBeNull();
    expect(unreadablePage({ ...bare, title: 'Acme Dental', hasPasswordField: true, linkCount: 6 })).toBeNull();
    // A one page site whose home holds a login box, with a link or four.
    expect(unreadablePage({ ...bare, title: 'Acme Dental', hasPasswordField: true, linkCount: 4 })).toBeNull();
    expect(unreadablePage({ ...bare, title: 'Acme Dental', hasPasswordField: true, linkCount: 0, url: 'https://acme.example' })).toBeNull();
    // Away from the home, a box and hardly a link is still a login.
    expect(unreadablePage({ ...bare, title: 'Acme', hasPasswordField: true, linkCount: 2, url: 'https://acme.example/account' })).toMatch(/login page/);
    expect(unreadablePage({ ...bare, title: 'Acme', url: 'https://acme.example/auth/', linkCount: 60 })).toBeNull();
    expect(unreadablePage({ ...form, title: 'Acceder a tu cuenta | Acme' })).toMatch(/login page/);
    expect(unreadablePage({ ...form, title: 'Entrar' })).toMatch(/login page/);
    // A login a script draws has no fields in its markup.
    expect(unreadablePage({ ...bare, title: 'Acme', url: 'https://acme.example/login' })).toMatch(/login page/);
  });

  it.each([
    ['Roundcube Webmail :: Welcome to Roundcube Webmail', 'https://webmail.acme.example/'],
    ['Roundcube Webmail :: Welcome to Roundcube Webmail', 'https://mail.acme.example/'],
    ['Acme', 'https://login.acme.example/'],
    ['Acme', 'https://auth.acme.example/'],
    ['Acme', 'https://sso.acme.example/'],
    ['Zimbra Web Client Sign In', 'https://acme.example/'],
    ['cPanel Login', 'https://acme.example/'],
    ['Acme webmail: log in here', 'https://acme.example/'],
    ['Portal de clientes, iniciar sesión', 'https://acme.example/'],
    ['Login | Salesforce', 'https://login.salesforce.example/'],
    ['Roundcube Webmail :: Welcome to Roundcube Webmail', 'https://correo.acme.example/'],
    ['Roundcube Webmail :: Welcome to Roundcube Webmail', 'https://acme.example/'],
    ['Inicio de sesión de cPanel', 'https://acme.example/'],
  ])('refuses a home with a login box titled "%s" at %s', (title, url) => {
    expect(unreadablePage({ ...bare, title, url, hasPasswordField: true, linkCount: 3 })).toMatch(/login page/);
  });

  it('reads a one page site whose host or title only looks like a login', () => {
    const home = { ...bare, hasPasswordField: true, linkCount: 3, url: 'https://acme.example/' };
    expect(unreadablePage({ ...home, title: 'Mailbox Dental | Bloginator' })).toBeNull();
    expect(unreadablePage({ ...home, url: 'https://mailchimp-fans.example/', title: 'Acme' })).toBeNull();
    // The login words count on a home with a box and hardly a link, not over a whole site.
    expect(unreadablePage({ ...home, title: 'Acme: sign in for deals', hasPasswordField: false, linkCount: 40 })).toBeNull();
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

  it('takes the colour of a rounded icon from its box, never from a clear corner', () => {
    // A blue app icon whose clear corners hold a light blue nobody sees.
    expect(logoPaint(logoPng({ ink: '#ffffff', box: '#0068ff', clear: '#70e0ff' }))).toEqual({ tone: null, color: '#0068ff' });
    expect(logoPaint(logoPng({ ink: '#101010', box: '#ffffff', clear: '#000000' }))).toMatchObject({ tone: 'dark' });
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

  it('gives no tone to a badge, seen on any background', () => {
    // White lettering on a coloured shape with clear corners.
    expect(logoPaint(logoPng({ ink: '#ffffff', box: '#ff441f', round: true }))).toEqual({ tone: null, color: '#ff441f' });
    expect(logoPaint(logoPng({ ink: '#e05090', box: '#ffffff', round: true }))).toEqual({ tone: null, color: '#e05090' });
    const svg = (body: string) => logoPaint(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 20">${body}</svg>`));
    const word = `<path fill="white" d="M4 4${'h9v9z'.repeat(60)}"/>`;
    expect(svg(`<path d="M100 0H0V20H100V0Z" fill="#FC3554"/>${word}`)).toMatchObject({ tone: null });
    expect(svg(`<rect width="100" height="20" fill="#FC3554"/>${word}`)).toMatchObject({ tone: null });
    expect(svg(`<path d="M9 9c1 1 2 2 3 3z" fill="url(#g)"/>${word}`)).toMatchObject({ tone: null });
    // An app icon: a rounded square drawn with curves, white marks on it.
    const square = 'M52 8.75C52 3.9 48 0 43.2 0H8.8C3.9 0 0 3.9 0 8.8V43.2C0 48 3.9 52 8.8 52H43.2C48 52 52 48 52 43.2V8.75Z';
    const icon = (body: string) => logoPaint(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 52 52">${body}</svg>`));
    expect(icon(`<path d="${square}" fill="#FC4C02"/><path fill="white" d="M20 20${'h9v9z'.repeat(60)}"/>`)).toEqual({ tone: null, color: '#fc4c02' });
    // A small coloured mark beside the lettering backs nothing.
    expect(svg(`<rect width="10" height="10" fill="#FC3554"/>${word}`)).toMatchObject({ tone: 'light' });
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

describe('whose logo it is', () => {
  const read = (body: string) => readPage(`<title>Acme</title>${body}`, 'https://acme.example/').logos.map((l) => l.url);
  /** A header whose own logo is an SVG too large to store. */
  const drawn = `<header><a href="/" aria-label="Acme"><svg class="logo" viewBox="0 0 9 9"><path d="${'M0 0h9v9z'.repeat(1200)}"/></svg></a></header>`;

  it('leaves out the one of a sign in button', () => {
    expect(read(`${drawn}<main><img src="/img/microsoftLogo.svg" alt="Sign up with Microsoft"></main>`)).toEqual([]);
    expect(read('<main><img src="/img/microsoftLogo.svg"><img class="logo" src="/img/outlook.png"></main>')).toEqual([]);
  });

  it("leaves out one or two nobody vouches for when the header draws the business's own", () => {
    const partners = '<main><img class="logo" src="/a/globex-logo.png"><img class="logo" src="/a/initech-logo.png"></main>';
    expect(read(drawn + partners)).toEqual([]);
    expect(read(`${drawn}${partners}<footer><img src="/img/logo-white.png"></footer>`)).toEqual(['https://acme.example/img/logo-white.png']);
    expect(read(`${drawn}<main><img src="/a/acme-logo.png"></main>`)).toEqual(['https://acme.example/a/acme-logo.png']);
  });

  it('does not take the alt of a client that names the business for its own', () => {
    const clients = ['globex', 'initech', 'umbrella'].map((c) => `<img src="/a/${c}-logo.png" alt="${c}, cliente de Acme">`).join('');
    expect(read(`${drawn}<section class="clientes">${clients}</section>`)).toEqual([]);
    expect(read(`${drawn}<section>${clients}</section>`)).toEqual([]);
  });

  it("puts the business's own before the one in the header of a demo", async () => {
    const html =
      '<title>Acme</title><script type="application/ld+json">{"@type":"Organization","name":"Acme","logo":"/images/Acme.png"}</script>' +
      '<main><div class="store-header"><img class="store-logo" src="/mockup/terra-logo.svg" alt=""></div></main>';
    const fetch: WebsiteFetcher = async (url) => (/\.(?:png|svg)/.test(url) ? answer(url, 'image/png', logoPng({ ink: '#101010' })) : answer(url, 'text/html', html));
    const b = await readWebsiteBranding(new URL('https://acme.example/'), { fetch });
    expect(b.suggested.logo).toBe('https://acme.example/images/Acme.png');
    // With nothing but a place in a header to vouch for it, the other likely one stays listed.
    const other = await readWebsiteBranding(new URL('https://acme.example/'), {
      fetch: async (url) => (url.endsWith('/') ? answer(url, 'text/html', html.replace('Acme.png', 'brand-logo.png')) : fetch(url, {} as never)),
    });
    expect(other.logos.map((l) => l.url).sort()).toEqual(['https://acme.example/images/brand-logo.png', 'https://acme.example/mockup/terra-logo.svg']);
  });

  it("keeps a wide header logo whose class says icon, and not a menu's", () => {
    const svg = (attrs: string) => `<svg ${attrs} viewBox="0 0 9 9"><path d="M0 0h9v9z"/></svg>`;
    const header = (inner: string) => `<header><a class="acme-logo-link" href="/inicio-2" aria-label="Logo de Acme">${inner}</a></header>`;
    expect(read(header(svg('width="79" height="28" class="icon-gradient"')))).toHaveLength(1);
    expect(read(header(svg('width="24" height="24" class="icon"')))).toHaveLength(0);
    expect(read(header(svg('class="icon icon-menu"')))).toHaveLength(0);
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

  it("leaves an icon library's stylesheets for last, wherever they are served from", () => {
    const library = ['https://s.example/wp-content/uploads/font-awesome/v6/css/svg-with-js.css', 'https://use.fontawesome.com/releases/v6/css/all.css', 'https://use.fontawesome.com/releases/v6/css/v4-shims.css'];
    const own = [1, 2, 3, 4].map((n) => `https://s.example/wp-content/uploads/elementor/css/post-${n}.css`);
    expect(pickStylesheets([...library, ...own])).toEqual(own);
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
