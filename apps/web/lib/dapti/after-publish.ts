/**
 * The steps of the onboarding script after the form is published (ticket
 * 3.1): where to share it (link, embed or QR), the badge with the referral
 * program, and the connections. Drawn by the page, never a message to Dapti.
 * Pure: the links and the names the cards read off the public link.
 */
import { FOCUS_PARAM } from '@/lib/focus-target';

export { embedSnippet } from '@/lib/embed-snippet';

/** The three connections the last step offers. */
export type DaptiConnectKind = 'crm' | 'email' | 'calendar';

/**
 * Where each connection button leads: the card itself, brought into view
 * (`focus-target.ts`), never the general list or the questions of the
 * builder. A CRM and the emails are set per form, in its Connect tab. A
 * calendar is connected once for the workspace (a form then books with it),
 * so its button opens that card on the connections page.
 */
export function connectionHref(kind: DaptiConnectKind, formId: string): string {
  if (kind === 'calendar') return `/admin/integrations?${FOCUS_PARAM}=calendar`;
  return `/admin/forms/${encodeURIComponent(formId)}/edit?tab=connect&${FOCUS_PARAM}=${kind === 'crm' ? 'crm' : 'emails'}`;
}

/** The path of an absolute public link (`/acme/f/slug`); the link itself when it is not one. */
export function publicPathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/** The form's slug, the last part of its public link, for the QR's file name. */
export function slugOfPublicUrl(url: string): string {
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean);
    return parts[parts.length - 1] || 'form';
  } catch {
    return 'form';
  }
}
