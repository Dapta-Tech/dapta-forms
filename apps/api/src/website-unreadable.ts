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

/** Titles of the pages that check a visitor is not a robot, or turn one away. */
const WALL_TITLE =
  /^\s*(?:(?:just a moment|un momento)\s*(?:\.{3}|\u2026)|attention required|access denied|acceso denegado|verifying your connection|verify(?:ing)? (?:that )?you are (?:a )?human|confirm you are human|are you (?:a )?(?:human|robot)|checking your browser|security check|robot check|pardon our interruption|request blocked|403 forbidden|ddos-guard)/i;
const WALL_MARKUP = /\/cdn-cgi\/challenge-platform\/[^"'\s]{0,80}\/orchestrate\/|id=["'](?:challenge-form|cf-challenge|sec-if-cpt-container|px-captcha)["']|_Incapsula_Resource/i;

/** A part of a title that only says "log in": "Acceder a un crédito" names a service, not a login. */
const LOGIN_TITLE =
  /^(?:log ?in|log ?on|sign ?in|iniciar sesi[oó]n|inicia sesi[oó]n|inicio de sesi[oó]n|ingresar|acceder|entrar)(?:\s+(?:to|into|with|a tu cuenta|en|con)\b.*)?$/i;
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
  if (WALL_TITLE.test(p.title ?? '') || (p.linkCount < 5 && WALL_MARKUP.test(p.html))) {
    return 'The website answered with a check for robots instead of its page, so it could not be read.';
  }
  let path = '';
  try {
    path = new URL(p.url).pathname;
  } catch {
    // Judged by the rest.
  }
  // A shop's home may hold a login box: alone it makes no login page. The
  // page's address or its title has to say so, or there is nothing else on it.
  const named = LOGIN_PATH.test(path) || saysLogin(p.title);
  if ((p.hasPasswordField && (named || p.linkCount < 8)) || (named && p.hasTextField && p.linkCount < 15) || (named && LOGIN_PATH.test(path))) {
    return 'That address shows a login page, not the website, so it could not be read.';
  }
  return null;
}
