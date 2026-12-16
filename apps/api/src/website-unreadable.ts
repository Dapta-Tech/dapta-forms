/**
 * Pages that are not the business's website, for the website branding reader:
 * a profile on a social network, a link-in-bio page, a login and a check for
 * robots. Their logo and colours are the service's, so the reader refuses them
 * ("could not be read") instead of reporting that service's brand.
 */

/** Social networks and link-in-bio pages: what they show a visitor is their own brand. */
const PROFILE_HOSTS = [
  'instagram.com', 'instagr.am', 'facebook.com', 'fb.com', 'fb.me', 'm.me', 'messenger.com', 'threads.net', 'threads.com', 'tiktok.com',
  'twitter.com', 'x.com', 'linkedin.com', 'lnkd.in', 'youtube.com', 'youtu.be', 'pinterest.com', 'snapchat.com', 'wa.me', 'whatsapp.com',
  't.me', 'telegram.me', 'linktr.ee', 'linktree.com', 'beacons.ai', 'bio.link', 'lnk.bio', 'campsite.bio', 'taplink.cc', 'msha.ke',
];

/** True for an address on a social network or a link-in-bio service. */
export function isProfileHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return PROFILE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

/**
 * Titles of the pages that check a visitor is not a robot, or turn one away,
 * as the usual services write them. Words a business could use too, so they
 * count only on a page with hardly any links.
 */
const WALL_TITLE = new RegExp(
  [
    String.raw`captcha|(?:just a moment|un momento)\s*(?:\.{3}|…)|(?:one moment,? please|un momento,? por favor)`,
    String.raw`attention required|access denied|acceso (?:denegado|bloqueado)|access to this page has been (?:denied|blocked)|you have been blocked|request blocked|403 forbidden`,
    String.raw`verifying your connection|verify(?:ing)? (?:that )?you are (?:not )?(?:a )?(?:human|robot)|confirm you are (?:a )?human|are you (?:a )?(?:human|robot)`,
    String.raw`(?:human|bot|robot) (?:verification|challenge|check)|robot or human|human or robot|verifica(?:ci[oó]n|ção) (?:humana|de (?:seguridad|segurança))`,
    String.raw`request rejected|web page blocked|please wait\s*(?:\.{3}|…)|^client challenge$|performing security verification|^bot detected|^not acceptable!?$`,
    String.raw`(?:verifica\w*|comprob\w*|confirm\w*|demuestr\w*) que (?:no )?(?:eres|es|seas|sea) (?:un |una )?(?:persona|human[oa]|robot)|(?:no )?eres un robot`,
    String.raw`checking your browser|(?:comprobando|verificando) (?:tu|su) navegador|security check(?:point)?\b|pardon our interruption|ddos-guard|website firewall`,
  ].join('|'),
  'i',
);
/** A page that turns a visitor away links to a help page or two, never a menu. */
const WALL_MAX_LINKS = 10;
const WALL_MARKUP = /\/cdn-cgi\/challenge-platform\/[^"'\s]{0,80}\/orchestrate\/|id=["'](?:challenge-form|cf-challenge|sec-if-cpt-container|px-captcha)["']|_Incapsula_Resource/i;

/**
 * A part of a title that only says "log in". `Acceder` and `entrar` say more
 * than that ("Acceder a un crédito", "Entrar en forma"): they need an account after them.
 */
const LOGIN_TITLE =
  /^(?:(?:log ?in|log ?on|sign ?in|iniciar sesi[oó]n|inicia sesi[oó]n|inicio de sesi[oó]n)(?:\s+(?:to|into|with|a|en|con)\b.*)?|(?:ingresar|acceder|entrar)(?:\s+(?:a|al|en|con)\s+(?:(?:tu|su|mi|la|el)\s+)?(?:cuenta|usuario|perfil|panel|portal|plataforma|correo|contrase[nñ]a|google|facebook)\b.*)?)$/i;
/** Hosts that serve a login (`login.`, `webmail.`, `sso.` …), and the words that say one anywhere in a title. */
const LOGIN_HOST = /^(?:login|webmail|mail|correo|auth|sso)\./i;
const LOGIN_WORDS = /\b(?:log ?in|sign ?in|webmail|inici(?:ar|o de) sesi[oó]n)\b/i;
const saysLogin = (title: string | null) => !!title && title.split(/\s*[|\u00b7\u2022\u2039\u203a\u2013\u2014]\s*|\s-\s/).some((part) => LOGIN_TITLE.test(part.trim()));
const LOGIN_PATH = /\/(?:login|log-in|signin|sign-in|iniciar-sesion|inicio-sesion|wp-login\.php|accounts\/login|users\/sign_in|auth)(?:[/.?]|$)/i;

export interface PageSigns {
  /** Where the read ended, after redirects. */
  url: string;
  title: string | null;
  /** The page's markup, for the robot checks. */
  html: string;
  hasPasswordField: boolean;
  /** Fields for text (an email, a user name), search boxes aside. */
  hasTextField: boolean;
  /** Links on the page: a site's home has a menu, a login has almost none. */
  linkCount: number;
}

/** Why a page that did load says nothing about the business's brand, or null for a page that does. */
export function unreadablePage(p: PageSigns): string | null {
  // A title can be as long as the page: its start says what it is.
  const title = p.title?.slice(0, 300) ?? null;
  if ((p.linkCount < WALL_MAX_LINKS && WALL_TITLE.test(title ?? '')) || (p.linkCount < 5 && WALL_MARKUP.test(p.html))) {
    return 'The website answered with a check for robots instead of its page, so it could not be read.';
  }
  let path = '';
  let host = '';
  try {
    ({ pathname: path, hostname: host } = new URL(p.url));
  } catch {
    // Judged by the rest.
  }
  // A shop's home may hold a login box: alone it makes no login page. The
  // page's address or its title has to say so, or there is nothing else on it.
  // A home with a box and few links is a one page site (a clinic, a members'
  // club): its own brand, so only a page away from the home counts on that,
  // or a home whose host serves logins (`webmail.`) or whose title says
  // "log in" anywhere ("Zimbra Web Client Sign In", "cPanel Login").
  const atLogin = LOGIN_PATH.test(path);
  const named = atLogin || saysLogin(title);
  const atHome = path === '/' || path === '';
  const loginHome = LOGIN_HOST.test(host) || LOGIN_WORDS.test(title ?? '');
  const login =
    (p.hasPasswordField && (named || (p.linkCount < 5 && (!atHome || loginHome)))) ||
    (named && p.hasTextField && p.linkCount < 15) ||
    // A login a script draws has no fields in its markup, and hardly a link.
    (atLogin && p.linkCount < 5);
  if (login) {
    return 'That address shows a login page, not the website, so it could not be read.';
  }
  return null;
}
