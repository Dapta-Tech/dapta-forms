import type { ReactNode } from 'react';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  DAPTI_ANNOUNCEMENT_ID,
  findAnnouncement,
  getMessages,
  localizedAnnouncementVideo,
  type AnnouncementCopy,
} from '@quill/shared';
import { IS_DAPTA_BRAND } from '@/lib/product-name';
import { adminApi, ApiError, isAdminRole } from '@/lib/admin-api';
import { WorkspaceTimeZoneProvider } from '@/components/workspace-timezone';
import { WorkspaceAttributionProvider } from '@/components/workspace-attribution';
import { WorkspaceTimezoneBootstrap } from './_components/workspace-timezone-bootstrap';
import { AdminShell } from '@/components/admin-shell';
import { RAIL_ARRIVAL_HEADER } from '@/lib/rail-arrival';
import { getLocale } from '@/lib/locale';
import { getThemePref } from '@/lib/theme.server';
import { ToastProvider } from '@/components/toast';
import { PH_ID_COOKIE, referralCodeOfLink, sanitizeLandingDistinctId } from '@/lib/attribution';
import { referralBannerVisible } from '@/lib/referral-banner';
import { resolveProductAnalytics } from '@/lib/product-analytics';
import { ProductAnalytics } from '@/components/analytics/product-analytics';
import { DocumentLang } from '@/components/document-lang';
import { PlatformGtm, resolvePlatformGtmId } from '@/components/analytics/platform-gtm';
import { daptiChatEnabled } from '@/lib/dapti/config';
import { restoreProbeScript } from '@/lib/dapti/conversation-store';
import { scriptProbeScript } from '@/lib/dapti/script';
import { switchProbeScript } from '@/lib/workspace-switch';
import { onboardingMenuHold, onboardingQuietFor } from '@/lib/onboarding-quiet';
import { WorkspaceSwitchProvider } from '@/components/workspace-switch';

/** The pop-up's "Read the docs" link in this language (`AnnouncementCopy.docsHref`), or null for none. */
function announcementDocs(copy: AnnouncementCopy | null | undefined, m: { docs: string; docsNewTab: string }) {
  return copy?.docsHref ? { href: copy.docsHref, label: m.docs, newTab: m.docsNewTab } : null;
}

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const jar = await cookies();

  // The real auth gate: identity is whatever `/v1/me` resolves. A 401 (no/invalid
  // session — e.g. after logout, or an expired token) → /login. A non-401 error
  // (API down) surfaces to the error boundary.
  let me: Awaited<ReturnType<typeof adminApi.me>>;
  try {
    me = await adminApi.me();
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) redirect('/login');
    throw e;
  }

  // The first-run gate. The API decides — `onboardingRequired` already folds in
  // the feature flag — so the dashboard never carries a second copy of the
  // switch that could disagree with it.
  //
  // The wizard lives at `/onboarding`, NOT under `/admin`, and that is what
  // keeps this from looping: a child of this route would re-enter this layout,
  // be redirected again, and the person would never reach a page. It also wants
  // none of the chrome below — no sidebar to wander off into before the first
  // form exists.
  if (me.onboardingRequired) redirect('/onboarding');

  // Server-read the collapse pref so the sidebar renders at the right width on
  // first paint (no rail FOUC).
  const initialCollapsed = jar.get('forms.nav.collapsed')?.value === '1';
  // The wizard's arrival in the chat with Dapti: the rail is drawn resting
  // collapsed from the first paint (`lib/rail-arrival.ts`).
  const railArrival = (await headers()).get(RAIL_ARRIVAL_HEADER) === '1';
  const locale = await getLocale();
  const messages = getMessages(locale);
  const adminMessages = messages.admin;
  const chrome = adminMessages.chrome;

  // Best-effort: a failure here must never take down the dashboard. Without the
  // list the switcher simply does not render, which is exactly how it behaves
  // for the single-workspace majority anyway.
  //
  // The announcement is best-effort the same way: an API without the route, or
  // one that fails, means no badge, never a broken rail.
  //
  // So are the playbooks: only their `newCount` is read here, for the rail's
  // "New" on Playbooks. Reading the list records nothing.
  //
  // And so is the quiet start of a new workspace (`lib/onboarding-quiet.ts`):
  // the forms are read only in the 24 hours after the wizard, to learn whether
  // one is published yet; an older workspace costs no request.
  //
  // The menu is apart: whether the chat with Dapti is still leading this person
  // to their first form (`onboardingMenuHold`) comes with `me`.
  const now = Date.now();
  const onboardingMenu = onboardingMenuHold({
    guided: me.guidedOnboarding,
    dapti: daptiChatEnabled(),
    completedAt: me.onboardingCompletedAt,
    now,
  });
  const [workspaces, announcement, playbooks, onboardingQuiet] = await Promise.all([
    adminApi.listWorkspaces().catch(() => []),
    adminApi.announcement().catch(() => null),
    adminApi.playbooks().catch(() => null),
    onboardingQuietFor(me.onboardingCompletedAt, now, () => adminApi.listForms()),
  ]);

  // Product analytics is scoped to the dashboard on purpose — mounting it here
  // (never in the root layout) is what keeps it off public form pages, where
  // the visitor is a form owner's respondent and not a user of this product.
  const analytics = resolveProductAnalytics();

  // The announcement as this build defines it: its visual is the web app's
  // files, so it comes from here even when the API runs an older catalog (its
  // `visual` would name files this build no longer has).
  const announced = announcement ? findAnnouncement(announcement.id) : undefined;
  const annMessages = adminMessages.announcements;
  // Dapti's pop-up on demand ("What is Dapti?" in the chat): wherever the chat
  // is on and the announcement is allowed on this build (`daptaOnly`),
  // whatever its dates or what the person did with it.
  const daptiDef = findAnnouncement(DAPTI_ANNOUNCEMENT_ID);
  const daptiCopy = daptiDef ? annMessages.items[daptiDef.copy] : undefined;
  const daptiInfo =
    daptiChatEnabled() && daptiDef && daptiCopy && (!daptiDef.daptaOnly || IS_DAPTA_BRAND)
      ? {
          id: daptiDef.id,
          copy: daptiCopy,
          cta: daptiDef.cta,
          closeLabel: annMessages.close,
          visual: localizedAnnouncementVideo(daptiDef.visual, locale),
          docs: announcementDocs(daptiCopy, annMessages),
          label: annMessages.whatIsDapti,
        }
      : null;

  return (
    <ToastProvider>
      {/* Reached from the wizard with no reload, the document may still say the wizard's language. */}
      <DocumentLang locale={locale} />
      {/* Same tags GTM gets on the wizard, minus the signup event: this layout
          wraps every dashboard page, so the campaign is available to any tag
          the container fires later — but the account here is of any age. */}
      <PlatformGtm gtmId={resolvePlatformGtmId()} attribution={me.attribution} />
      <ProductAnalytics
        analytics={analytics}
        identity={{
          email: me.email,
          memberId: me.memberId,
          accountId: me.accountId,
          accountCode: me.accountCode,
          role: me.role,
          // The campaign tags belong on the `forms_account` GROUP, and this is
          // where nearly every product event is emitted from — the wizard is a
          // handful of screens, the dashboard is the rest of the product.
          // Passing them only on the wizard would leave every funnel that starts
          // after onboarding un-sliceable by campaign, which is most of them.
          attribution: me.attribution,
          // The landing's PostHog id, if this login started on a landing CTA.
          // Re-sanitized on read — the cookie is ours, but the ten minutes
          // between write and read are not a chain of custody.
          landingDistinctId: sanitizeLandingDistinctId(jar.get(PH_ID_COOKIE)?.value),
          // The person's referral code, for `referral_code` on the person.
          referralCode: me.referral?.enabled ? referralCodeOfLink(me.referral.link) : null,
        }}
      />
      {/* The workspace's zone for every client component that prints a date,
          and the one-time seed from the first admin's browser (see the
          bootstrap). Staff entering an estate workspace never seed it: the
          zone belongs to the team that works there, not to whoever looked. */}
      <WorkspaceTimezoneBootstrap
        accountId={me.accountId}
        timezone={me.timezone}
        canClaim={isAdminRole(me.role) && me.accessGrant !== 'staff'}
        message={chrome.timezoneAutoSet}
        quiet={onboardingMenu !== null}
      />
      {/* The home with the chat, reloaded with a conversation kept in the tab:
          before the first paint, the empty start page the server drew is
          hidden until the home draws the conversation (`restoreProbeScript`).
          In the layout, not the page: the layout is drawn by the server only,
          so the script runs while the page loads and is never added by a
          client navigation (where the home knows at once what to draw). */}
      {daptiChatEnabled() ? <script dangerouslySetInnerHTML={{ __html: restoreProbeScript(me.accountId) }} /> : null}
      {/* A reload in the middle of Dapti's onboarding script: what the shell
          holds back while it runs (the referral strip) is hidden before the
          first paint, not once the shell hydrates (`scriptProbeScript`). */}
      {daptiChatEnabled() ? <script dangerouslySetInnerHTML={{ __html: scriptProbeScript(me.accountId) }} /> : null}
      {/* A page a workspace switch lands on: the "Switching to {name}" overlay
          that covered the old page is up again before the first paint, and
          the provider below takes it over until the new home has rendered
          (`lib/workspace-switch.ts`). Server-drawn layout only, like the probe
          above: a client navigation never runs it. */}
      <script dangerouslySetInnerHTML={{ __html: switchProbeScript(chrome.workspaces.switchingTo) }} />
      <WorkspaceSwitchProvider
        currentAccountId={me.accountId}
        m={{
          switchingTo: chrome.workspaces.switchingTo,
          switchErrorFailed: chrome.workspaces.switchErrorFailed,
          switchErrorForbidden: chrome.workspaces.switchErrorForbidden,
          switchErrorMembership: chrome.workspaces.switchErrorMembership,
          switchErrorNotFound: chrome.workspaces.switchErrorNotFound,
          switchErrorUnsaved: chrome.workspaces.switchErrorUnsaved,
        }}
      >
      <AdminShell
        initialCollapsed={initialCollapsed}
        railArrival={railArrival}
        dapti={daptiChatEnabled()}
        onboardingQuiet={onboardingQuiet}
        onboardingMenu={onboardingMenu}
        locale={locale}
        themePref={await getThemePref()}
        messages={chrome}
        accountNav={adminMessages.account.nav}
        workspaces={workspaces}
        currentAccountId={me.accountId}
        currentWorkspace={{ accountName: me.accountName, accessGrant: me.accessGrant }}
        staff={me.staff}
        announcement={
          announcement
            ? {
                id: announcement.id,
                cta: announcement.cta,
                completesOnVisit: announcement.completesOnVisit !== false,
                railBadge: announcement.railBadge,
                badge: announcement.badge,
                modal: announcement.modal,
                followed: announcement.followed,
                // An id this build has no copy for (an API ahead of the web
                // app) opens no pop-up rather than an empty one.
                copy: adminMessages.announcements.items[announcement.copy] ?? null,
                closeLabel: adminMessages.announcements.close,
                // An animation with words in it comes in the reader's language.
                visual: localizedAnnouncementVideo(announced?.visual ?? announcement.visual, locale),
                docs: announcementDocs(annMessages.items[announcement.copy], annMessages),
              }
            : null
        }
        daptiInfo={daptiInfo}
        playbooksNew={playbooks?.newCount ?? 0}
        // The referral program's menu entry, only while the API reports it on.
        referral={
          me.referral?.enabled
            ? {
                link: me.referral.link,
                count: me.referral.count,
                goal: me.referral.goal,
                // The top banner, while the API shows it (campaign, goal,
                // unlock, paid workspace, dismissal), naming the badge as the
                // pill reads in this language.
                banner: referralBannerVisible(me.referral) ? { badgeLabel: messages.growth.madeWith } : null,
                // For the toast and the one-time celebration at the goal.
                unlocked: me.referral.unlocked === true,
                badgeLabel: messages.growth.madeWith,
              }
            : null
        }
        user={{ displayName: me.displayName, email: me.email }}
      >
        <WorkspaceTimeZoneProvider timeZone={me.timezone}>
          {/* The workspace's "Made with dForms" setting, for the previews that
              draw a copy of it (absent on an older API = shown). */}
          <WorkspaceAttributionProvider showing={me.attributionBadge?.showing !== false}>
            {children}
          </WorkspaceAttributionProvider>
        </WorkspaceTimeZoneProvider>
      </AdminShell>
      </WorkspaceSwitchProvider>
    </ToastProvider>
  );
}
