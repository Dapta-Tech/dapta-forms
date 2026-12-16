import type { DaptiScriptData, DaptiScriptStep } from './script';

/**
 * The steps that build the person's form, shared by every script that gets
 * there (`script-recursos.ts` after its offer):
 *
 *  1. `website`: Dapti asks for their web (url-input), with "I don't have a
 *     website" and "I already have my questions" (`paste`, questions-input).
 *  2. `reading`: the page reads the site's brand (scan-progress).
 *  3. `business`, then `logo`: only without a site to read. Its name, what it
 *     sells and to whom, then the address of their logo, which can be skipped.
 *     With questions of their own, only the name.
 *  4. `brand`: logo, colors and font, to confirm or change before anything is
 *     built. Confirmed, it is the workspace brand kit.
 *  5. `questions`: Dapti proposes them (a turn), and one card shows the list
 *     to approve or add to. Pasted questions skip the turn.
 *  6. `build`: Dapti builds the form with that list (a turn), in stages that
 *     the preview shows as they are saved (build-progress).
 *  7. `next`: see it, publish it, or finish later (next-steps).
 *  8. Once it is published (the script's button, Dapti's own card, or the
 *     builder): `share`, where it goes (link, embed or QR), under the
 *     celebration; `badge`, the referral program, only where it can remove
 *     the badge; `connect`, its CRM, email or calendar. Each can be skipped,
 *     and the last one ends the script (`after-publish.ts`).
 *
 * Only `questions` and `build` send a message to Dapti: every other step is
 * drawn by the page and spends no free message of the day.
 */
export const FORM_STEPS: readonly DaptiScriptStep[] = [
  { id: 'website', block: 'url-input', next: websiteNext },
  { id: 'paste', block: 'questions-input', next: () => 'business' },
  { id: 'reading', block: 'scan-progress', next: (d) => (d.brand ? 'brand' : 'business') },
  // A kit with a logo already answers the next question.
  { id: 'business', block: 'business', next: (d) => (d.kit?.logo ? 'brand' : 'logo') },
  { id: 'logo', block: 'logo-input', next: () => 'brand' },
  { id: 'brand', block: 'brand', next: () => 'questions' },
  { id: 'questions', block: 'questions', next: () => 'build' },
  { id: 'build', block: 'build-progress', next: (d) => (d.formId ? 'next' : null) },
  { id: 'next', block: 'next-steps', next: (d) => (d.published ? 'share' : null) },
  { id: 'share', block: 'share', next: (d) => (d.badgeOffer ? 'badge' : 'connect') },
  { id: 'badge', block: 'badge', next: () => 'connect' },
  { id: 'connect', block: 'connect', next: () => null },
];

/** The steps after the form is built: what is typed there carries no onboarding context. */
export const AFTER_BUILD_STEPS: readonly string[] = ['build', 'next', 'share', 'badge', 'connect'];

function websiteNext(d: DaptiScriptData): string {
  if (d.own) return 'paste';
  return d.website ? 'reading' : 'business';
}
