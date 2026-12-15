import Link from 'next/link';
import type { Viewport } from 'next';
import type { ReactNode } from 'react';
import { formatDate, getMessages, t } from '@quill/shared';
import { adminApi } from '@/lib/admin-api';
import { getLocale } from '@/lib/locale';
import { greetingName } from '@/lib/person';
import { publishedWorkspacePagePath } from '@/lib/public-page';
import { CreateForm } from './forms/create-form';
import { FormsGreeting, FormsStatsBand, PublicPagePill, formsTotals } from './_components/forms-summary';
import { StartBanners } from './_components/start-banners';
import { getClosedHomeCards } from '@/lib/home-cards.server';
import { AgentBanner } from './_components/agent-banner';
import { AgentCard } from './_components/agent-card';
import { HomeTopRow } from './_components/home-banner';
import { IntegrationsBanner } from './_components/integrations-banner';
import { DaptiHome } from './_components/dapti/dapti-home';
import { DAPTI_COLUMN } from './_components/dapti/dapti-layout';
import { HOME_EYEBROW } from './_components/home-eyebrow';
import { switchWorkspaceAction } from './workspace-actions';
import { daptiChatEnabled } from '@/lib/dapti/config';
import { onboardingUseCase } from '@/lib/dapti/onboarding-context';
import { loadRecursosArrival } from '@/lib/dapti/recursos-server';
import { demoFromConfig } from '@/lib/dapti/demo-tour';
import { hasNoOwnForm } from '@/lib/dapti/first-form';
import { loadDaptiUsageSetup } from '@/lib/dapti/usage-server';
import { daptaAiUrl } from '@/lib/dapta-ai-url';
import { WorkspaceReady } from '@/components/workspace-switch';
import { hasPublishedForm, onboardingQuiet } from '@/lib/onboarding-quiet';

export const dynamic = 'force-dynamic';

/** A form id as the API takes it: anything else in `demo=` is not looked up. */
const DEMO_FORM_ID = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * The home only: on a phone the chat with Dapti docks its composer to the
 * bottom of the screen. Android Chrome then shrinks the page with the
 * keyboard (`resizes-content`) so the composer stays above it, and the page
 * reaches the screen's edges so the composer can sit above the home
 * indicator (`env(safe-area-inset-bottom)`). iOS Safari ignores
 * `interactive-widget`: the chat reads the keyboard from `visualViewport`.
 */
export const viewport: Viewport = {
  interactiveWidget: 'resizes-content',
  viewportFit: 'cover',
};

export default async function AdminHome({
  searchParams,
}: {
  searchParams?: Promise<{
    start?: string | string[];
    use_case?: string | string[];
    flow?: string | string[];
    guide?: string | string[];
    pdf?: string | string[];
    demo?: string | string[];
  }>;
}) {
  const locale = await getLocale();
  const messages = getMessages(locale).admin;
  const h = messages.home;
  // The deployment's chat with Dapti is the whole home: the greeting, the
  // composer, two small cards and the recent conversations. The forms summary
  // (greeting, public link, figures) lives on the Forms page instead. Off
  // (every fork), the home is exactly what it was.
  const daptiOn = daptiChatEnabled();
  const [me, forms, linkPage, announcement] = await Promise.all([
    adminApi.me(),
    adminApi.listForms(),
    // Missing or unreadable page reads as "not published": the box hides.
    // The chat's home has no box, so it does not read the page.
    daptiOn ? null : adminApi.linkPage().catch(() => null),
    // An announcement's banner shares the top row with the agents banner (or,
    // with the chat, its small card under the composer). Read with the page,
    // so it is laid out on first paint; a failure just means no announcement.
    adminApi.announcement().catch(() => null),
  ]);
  // A new workspace's quiet start shows no announcement, its banner included
  // (`lib/onboarding-quiet.ts`, the same answer the layout gives the shell).
  // The same while the chat leads the person to their first form, however long
  // that takes: no announcement and no card that leads away from it.
  const guided = daptiOn && !!me.guidedOnboarding;
  const quietStart =
    guided ||
    onboardingQuiet({
      completedAt: me.onboardingCompletedAt,
      hasPublishedForm: hasPublishedForm(forms),
      now: Date.now(),
    });
  const bannerCopy =
    !quietStart && announcement?.showBanner && announcement.banner ? messages.announcements.items[announcement.copy] : undefined;

  // Null when `displayName` is really the address: the full one for local signup,
  // the local part for an invite. The email has to be passed to catch the second
  // case (see `person.ts`). The un-named greeting is the correct fallback.
  const firstName = greetingName(me.displayName, me.email);
  const zone = me.timezone ?? 'UTC';

  if (daptiOn) {
    // Not awaited: the home renders at once and the chat's counter streams in
    // when Dapti answers, so a slow or down Dapti never delays the home.
    const daptiAllowance = loadDaptiUsageSetup({ workspaceId: me.daptaWorkspaceId, locale }).catch(() => null);
    const start = h.daptiStart;
    const params = (await searchParams) ?? {};
    const fromOnboarding = params.start === 'chat';
    // The wizard's answer starts Dapti's onboarding script: the general one,
    // or the resource hub's (`flow=recursos`, a signup on its way to a
    // playbook), which reads the guide and the person's playbooks here, once.
    const useCase = onboardingUseCase(params.use_case);
    const recursos =
      fromOnboarding && params.flow === 'recursos' && typeof params.guide === 'string'
        ? await loadRecursosArrival({
            guide: params.guide,
            // The hub's wizard asks nothing where the home leads with Dapti: the
            // offer follows the guide's topic (`guideOffer`), not this.
            useCase: useCase ?? 'other',
            locale,
            utmSource: me.attribution?.utmSource,
            name: firstName,
            // Asked for on the landing (`?pdf=1`, lib/hub-entry.ts): the script downloads it once.
            pdf: params.pdf === '1',
          })
        : null;
    // The demo draft the wizard made for the chat path (`demo=<form id>`),
    // read here once: what it has and the walk through it ride with the
    // arrival. Gone (deleted since), unreadable or absent: the general script
    // of before demos.
    const demo =
      !recursos && fromOnboarding && useCase && typeof params.demo === 'string' && DEMO_FORM_ID.test(params.demo)
        ? await adminApi
            .getForm(params.demo)
            .then((form) => (form?.id ? demoFromConfig(form.id, form.draftConfig ?? form.config) : null))
            .catch(() => null)
        : null;
    const arrival = recursos
      ? ({ flow: 'recursos', useCase: recursos.useCase, recursos } as const)
      : fromOnboarding && useCase
        ? ({ flow: 'general', useCase, demo } as const)
        : null;
    return (
      // From `md` up the home is one screen that never scrolls as a document
      // (`data-dapti-home`, read by the shell in admin-shell.tsx): this box
      // fills <main> under the referral strip and is the only thing that can
      // scroll, and only the empty start page ever needs it (a short window
      // under its cards and recent conversations). A conversation
      // (`data-dapti-full`) takes exactly this box: its messages scroll in
      // their own region, the chat's bar stays at the top. A phone keeps its
      // own layout (`data-dapti-phone`, the document locked by the chat).
      <div data-dapti-home="" data-testid="admin-home-scroll" className="md:flex md:min-h-0 md:flex-1 md:flex-col md:overflow-y-auto">
      <div
        data-testid="admin-home"
        className="mx-auto w-full max-w-[1520px] px-4 py-8 has-[[data-dapti-phone]]:py-3 sm:px-8 md:flex md:flex-1 md:flex-col md:py-10 md:has-[[data-dapti-full]]:min-h-0 md:has-[[data-dapti-full]]:max-w-none md:has-[[data-dapti-full]]:pb-3 md:has-[[data-dapti-full]]:pt-0"
      >
        {/* The page's heading whatever the chat shows (the greeting leaves with the
            first message): the home is the chat. */}
        <h1 className="sr-only">{h.dapti.label}</h1>
        {/* Keyed by workspace: switching workspace starts a new conversation. */}
        <DaptiHome
          key={me.accountId}
          m={h.dapti}
          home={h.daptiHome}
          start={start}
          greeting={firstName ? t(start.greetingNamed, { name: firstName }) : h.dapti.title}
          startCards={
            // The two banners of the home without the chat, made small and
            // with a close button, in the chat's column: as wide as the
            // composer and the recent conversations (`StartBanners`).
            guided ? null : (
              <StartBanners
                accountId={me.accountId}
                m={start}
                closed={await getClosedHomeCards(me.accountId)}
                announcement={
                  announcement?.banner && bannerCopy
                    ? { id: announcement.id, copy: bannerCopy, cta: announcement.cta, logos: announcement.banner.logos }
                    : null
                }
                className={DAPTI_COLUMN}
              />
            )
          }
          previewM={getMessages(locale).admin.editor.preview}
          builderHref="/admin/forms"
          daptaUrl={daptaAiUrl()}
          accountId={me.accountId}
          accountName={me.accountName}
          accountCode={me.accountCode}
          switchWorkspace={switchWorkspaceAction}
          locale={locale}
          timeZone={zone}
          showAttribution={me.attributionBadge?.showing !== false}
          analytics={{
            signupCohort: signupCohort(me.onboardingCompletedAt),
            // The onboarding demo is not the person's first form: it exists
            // before they made anything (`lib/dapti/first-form.ts`). An API
            // older than `onboardingDemoFormId` leaves the `demo=` it landed with.
            firstForm: hasNoOwnForm(
              forms,
              me.onboardingDemoFormId !== undefined ? me.onboardingDemoFormId : demo?.formId,
            ),
            // The wizard's "build it with Dapti" lands here (onboarding/actions.ts).
            fromOnboarding,
          }}
          // What the wizard's person wants the form for: it starts Dapti's
          // onboarding script. Anything not in the enum starts nothing.
          onboardingArrival={arrival}
          allowance={daptiAllowance}
        />
        {/* The docked composer's height, kept free at the end of the page so the
            last row scrolls out from under it. `--dapti-dock-h` is set by the
            chat while the dock is on and is 0 otherwise. An element of its own,
            not a padding class: a `max-md:` padding lost to `sm:py-10` between
            640 and 767 px, where the dock is still on. */}
        <div aria-hidden="true" data-testid="admin-home-dock-space" className="h-[var(--dapti-dock-h,0px)]" />
        {/* After the home's content: a workspace switch landing here lets its
            overlay go once this has rendered (components/workspace-switch.tsx). */}
        <WorkspaceReady accountId={me.accountId} />
      </div>
      </div>
    );
  }

  // Aggregate submissions + completion across every form (reuse per-form
  // analytics, no new endpoint): `formsTotals`.
  const analytics = await Promise.all(
    forms.map((f) => adminApi.getAnalytics(f.id).catch(() => null)),
  );
  const { totalSubmissions, completionRate } = formsTotals(analytics);

  // The dashboard's shareable link is the WORKSPACE PAGE (/{accountCode}: the
  // workspace's chosen forms and links), and only while it is published in
  // Account settings, Public page. Off: the box hides rather than pointing at
  // a 404.
  const publicUrl = publishedWorkspacePagePath(me.accountCode, linkPage?.page);

  const createLabels = {
    create: messages.forms.create,
    createTitle: messages.forms.createTitle,
    nameLabel: messages.forms.nameLabel,
    namePlaceholder: messages.forms.namePlaceholder,
    nameRequired: messages.forms.nameRequired,
    cancel: messages.forms.cancel,
    layoutLabel: messages.forms.layoutLabel,
    layoutSlides: messages.forms.layoutSlides,
    layoutSlidesDesc: messages.forms.layoutSlidesDesc,
    layoutVertical: messages.forms.layoutVertical,
    layoutVerticalDesc: messages.forms.layoutVerticalDesc,
  };

  // The list beside the figures: the forms worked on most recently, each with
  // the two numbers the stat row totals. Same per-form analytics, no new call.
  const recent = forms
    .map((f, i) => ({ form: f, analytics: analytics[i] ?? null }))
    .sort((a, b) => b.form.updatedAt - a.form.updatedAt)
    .slice(0, RECENT_LIMIT);
  const picker = messages.picker;
  const announcementBanner =
    announcement?.banner && bannerCopy ? (
      <IntegrationsBanner
        id={announcement.id}
        copy={bannerCopy}
        cta={announcement.cta}
        logos={announcement.banner.logos}
      />
    ) : null;

  return (
    <div data-testid="admin-home" className="mx-auto max-w-[1520px] px-4 py-8 sm:px-8 sm:py-10">
      <HomeTopRow split={Boolean(bannerCopy)}>
        <AgentBanner m={h.agentBanner} layout={bannerCopy ? 'split' : 'wide'} />
        {announcementBanner}
      </HomeTopRow>
      <div className="mb-8 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <FormsGreeting h={h} firstName={firstName} />
        <div className="flex flex-wrap items-center gap-3">
          {publicUrl ? <PublicPagePill h={h} path={publicUrl} /> : null}
          <CreateForm labels={createLabels} />
        </div>
      </div>

      <FormsStatsBand
        h={h}
        forms={forms.length}
        totalSubmissions={totalSubmissions}
        completionRate={completionRate}
      />

      <AgentCard m={h.agentCard} />

      <section aria-labelledby="home-recent" className="min-w-0">
        <div className="flex items-center justify-between gap-3 border-b border-border pb-3">
          <h2 id="home-recent" className={EYEBROW}>
            {h.recent}
          </h2>
          <Link href="/admin/forms" className="text-sm font-medium text-foreground hover:underline">
            {h.viewAll}
          </Link>
        </div>
        {recent.length === 0 ? (
          <p className="py-10 text-sm text-muted-foreground">{messages.forms.emptyBody}</p>
        ) : (
          <ul>
            {recent.map(({ form, analytics: a }) => {
              const submissions = a?.submissions ?? 0;
              const rate = a?.completionRate ?? null;
              return (
                <li key={form.id} data-testid="home-recent-row">
                  <Link
                    href={`/admin/forms/${form.id}/edit`}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-1 border-b border-border py-4 transition-colors hover:bg-sidebar sm:grid-cols-[minmax(0,1fr)_11rem_10rem_8rem] sm:px-2"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-foreground">{form.name}</span>
                      <span className="block truncate text-xs text-faint">/{form.slug}</span>
                    </span>
                    <span
                      className={
                        submissions > 0
                          ? 'text-sm tabular-nums text-foreground'
                          : 'text-sm text-faint'
                      }
                    >
                      {submissions > 0 ? t(picker.submissionsCount, { n: submissions }) : h.noSubmissions}
                    </span>
                    <span className="hidden items-center gap-2 sm:flex">
                      {rate == null ? null : (
                        <>
                          <span className="w-10 text-sm tabular-nums text-foreground">
                            {t(picker.completionValue, { n: Math.round(rate) })}
                          </span>
                          {/* The one saturated mark on the row: progress, in the
                              signal. A track under it so 0% still reads as a bar. */}
                          <span aria-hidden className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
                            <span className="block h-full rounded-full bg-signal-edge" style={{ width: `${rate}%` }} />
                          </span>
                        </>
                      )}
                    </span>
                    <span className="hidden text-right text-xs text-faint sm:block">
                      {formatDate(form.updatedAt, { locale, timeZone: zone })}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Two links to places the rail does not go (the brand kit and the public
          page live under Account settings), set as one band the width of the
          figures above so they close the page the way the figures open it.
          They used to float in a column of four beside the list, and two of the
          four repeated the rail's own entries (Integrations, Analytics). */}
      <section aria-labelledby="home-shortcuts" className="mt-10">
        <h2 id="home-shortcuts" className="sr-only">
          {h.shortcuts}
        </h2>
        <div className="grid grid-cols-1 divide-y divide-border overflow-hidden rounded-2xl border border-border sm:grid-cols-2 sm:divide-x sm:divide-y-0">
          <Shortcut href="/admin/account/brand-kit" icon="pi-palette" title={h.branding} desc={h.brandingDesc} />
          <Shortcut href="/admin/account/public-page" icon="pi-globe" title={h.publicLink} desc={h.publicPageDesc} />
        </div>
      </section>
      {/* The docked composer's height, kept free at the end of the page so the
          last row scrolls out from under it. `--dapti-dock-h` is set by the
          chat while the dock is on and is 0 otherwise. An element of its own,
          not a padding class: a `max-md:` padding lost to `sm:py-10` between
          640 and 767 px, where the dock is still on. */}
      <div aria-hidden="true" data-testid="admin-home-dock-space" className="h-[var(--dapti-dock-h,0px)]" />
      <WorkspaceReady accountId={me.accountId} />
    </div>
  );
}

/**
 * The month the workspace finished its first-run wizard, `YYYY-MM` in UTC: the
 * cohort the chat's events are sliced by. Null for a workspace that never ran it.
 */
function signupCohort(completedAt: number | null): string | null {
  if (!completedAt) return null;
  const d = new Date(completedAt);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 7);
}

/** How many forms the recent list shows before "View all" takes over. */
const RECENT_LIMIT = 6;

/** A section label (`home-eyebrow.ts`): small, quiet, sentence case. Sans, like every label in the app. */
const EYEBROW = HOME_EYEBROW;

function Shortcut({
  href,
  icon,
  title,
  desc,
}: {
  href: string;
  icon: string;
  title: string;
  desc: string;
}): ReactNode {
  return (
    <Link href={href} className="group flex items-center gap-4 bg-card p-6 transition-colors hover:bg-sidebar">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-foreground">
        <i aria-hidden className={`pi ${icon}`} style={{ fontSize: 16 }} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{title}</span>
        <span className="block text-sm text-muted-foreground">{desc}</span>
      </span>
      <i
        aria-hidden
        className="pi pi-arrow-right shrink-0 text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
        style={{ fontSize: 14 }}
      />
    </Link>
  );
}
