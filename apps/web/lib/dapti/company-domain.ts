import { normalizeOnboardingWebsite } from './onboarding-website';

/**
 * The website the onboarding proposes from the address a person signed up
 * with: the domain of a company email. Free mail (Gmail, Outlook...) proposes
 * none. It only fills the field in: the person still sends it.
 */

/** Free and disposable mail: the domain is the provider's, never the person's site. */
const FREE_MAIL = new Set([
  'gmail.com',
  'googlemail.com',
  'me.com',
  'mac.com',
  'icloud.com',
  'aol.com',
  'aim.com',
  'proton.me',
  'protonmail.com',
  'pm.me',
  'zoho.com',
  'zohomail.com',
  'mail.com',
  'email.com',
  'yandex.com',
  'yandex.ru',
  'mail.ru',
  'tutanota.com',
  'tuta.io',
  'fastmail.com',
  'hey.com',
  'qq.com',
  '163.com',
  '126.com',
  'naver.com',
  'web.de',
  'orange.fr',
  'free.fr',
  'laposte.net',
  'libero.it',
  'comcast.net',
  'verizon.net',
  'att.net',
  'sbcglobal.net',
  'uol.com.br',
  'bol.com.br',
  'terra.com.br',
  'terra.com',
  'une.net.co',
  'etb.net.co',
  'prodigy.net.mx',
  'mailinator.com',
  'yopmail.com',
  'guerrillamail.com',
]);

/** The ones with a domain per country (`hotmail.es`, `outlook.com.ar`, `yahoo.com.mx`, `gmx.net`). */
const FREE_MAIL_BRANDS = new Set(['gmail', 'hotmail', 'outlook', 'live', 'msn', 'yahoo', 'ymail', 'rocketmail', 'gmx']);

/** The domain of a company email, or null for free mail and anything that is not a site to read. */
export function companyDomain(email: string | null | undefined): string | null {
  const domain = /^[^\s@]+@([^\s@]+)$/.exec(email?.trim().toLowerCase() ?? '')?.[1];
  if (!domain || FREE_MAIL.has(domain) || FREE_MAIL_BRANDS.has(domain.split('.')[0]!)) return null;
  return normalizeOnboardingWebsite(domain).kind === 'website' ? domain : null;
}
