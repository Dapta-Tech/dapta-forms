import { formatDate, getMessages, t } from '@quill/shared';
import { adminApi } from '@/lib/admin-api';
import { daptiChatEnabled } from '@/lib/dapti/config';
import { getLocale } from '@/lib/locale';
import { greetingName } from '@/lib/person';
import { publishedWorkspacePagePath } from '@/lib/public-page';
import { PageHeader } from '@/components/ui/page-header';
import { FormsGreeting, FormsStatsBand, PublicPagePill, formsTotals } from '../_components/forms-summary';
import { StartBanners } from '../_components/start-banners';
import { getClosedHomeCards } from '@/lib/home-cards.server';
import { CreateForm } from './create-form';
import { FormsExplorer } from './forms-explorer';
import { NewFolderButton } from './new-folder-button';
import { hasPublishedForm, onboardingQuiet } from '@/lib/onboarding-quiet';

export const dynamic = 'force-dynamic';

/**
 * The forms list: one table, grouped by folder (Unfiled first), searchable by
 * keyboard. Stays a server component: it fetches, formats the dates once on
 * the server clock, and hands the explorer plain data; every interaction
 * (search, collapse, drag, move, folder dialogs) lives in the client tree.
 */
export default async function FormsList() {
  const locale = await getLocale();
  const messages = getMessages(locale).admin;
  const m = messages.forms;
  // With the chat with Dapti on, the home is only the chat, and the forms
  // summary it used to open with (greeting, public link, figures) opens this
  // page instead. Off (every fork), the home still has it and this page stays
  // as it was, so nothing is said twice.
  const summary = daptiChatEnabled();
  const [me, forms, folders, linkPage, announcement] = await Promise.all([
    adminApi.me(),
    adminApi.listForms(),
    adminApi.listFolders(),
    // Missing or unreadable page reads as "not published": the pill hides.
    summary ? adminApi.linkPage().catch(() => null) : null,
    // The running announcement's banner, under the summary as on the chat's
    // home; a failure just means no announcement.
    summary ? adminApi.announcement().catch(() => null) : null,
  ]);

  const createLabels = {
    create: m.create,
    createTitle: m.createTitle,
    nameLabel: m.nameLabel,
    namePlaceholder: m.namePlaceholder,
    nameRequired: m.nameRequired,
    cancel: m.cancel,
    layoutLabel: m.layoutLabel,
    layoutSlides: m.layoutSlides,
    layoutSlidesDesc: m.layoutSlidesDesc,
    layoutVertical: m.layoutVertical,
    layoutVerticalDesc: m.layoutVerticalDesc,
    folderLabel: m.folderLabel,
    folderNone: m.folderNone,
  };
  const dialogLabels = {
    newFolderTitle: m.newFolderTitle,
    renameFolderTitle: m.renameFolderTitle,
    folderCreate: m.folderCreate,
    folderSave: m.folderSave,
    folderNameLabel: m.folderNameLabel,
    folderNamePlaceholder: m.folderNamePlaceholder,
    folderNameRequired: m.folderNameRequired,
    folderNameTaken: m.folderNameTaken,
    actionFailed: m.actionFailed,
    cancel: m.cancel,
  };
  // Formatted once on the server, in the workspace's zone (UTC until it is
  // set), so every teammate reads the same day. The bare date: the column it
  // sits in is headed "Updated".
  const updatedByForm = Object.fromEntries(
    forms.map((f) => [f.id, formatDate(f.updatedAt, { locale, timeZone: me.timezone ?? 'UTC' })]),
  );

  // Responses and completion per form, from the same per-form analytics the
  // dashboard totals (no new endpoint), so the two screens cannot disagree. A
  // form whose analytics cannot be read gets no entry and its cells fall back
  // to plain links.
  const analytics = await Promise.all(forms.map((f) => adminApi.getAnalytics(f.id).catch(() => null)));
  const statsByForm = Object.fromEntries(
    forms.flatMap((f, i) => {
      const a = analytics[i];
      return a ? [[f.id, { submissions: a.submissions, completionRate: a.completionRate }] as const] : [];
    }),
  );

  const h = messages.home;
  const totals = formsTotals(analytics);
  const publicUrl = summary ? publishedWorkspacePagePath(me.accountCode, linkPage?.page) : null;
  const greeting = summary ? (
    <FormsGreeting h={h} firstName={greetingName(me.displayName, me.email)}>
      {publicUrl ? <PublicPagePill h={h} path={publicUrl} className="mt-3 w-fit" /> : null}
    </FormsGreeting>
  ) : null;
  // A new workspace's quiet start shows no announcement, its banner included
  // (`lib/onboarding-quiet.ts`, the same answer the layout gives the shell).
  // The same while the chat leads the person to their first form (`guided`):
  // no announcement and no card that leads away from it.
  const guided = summary && !!me.guidedOnboarding;
  const quietStart =
    guided ||
    onboardingQuiet({
      completedAt: me.onboardingCompletedAt,
      hasPublishedForm: hasPublishedForm(forms),
      now: Date.now(),
    });
  const bannerCopy =
    !quietStart && announcement?.showBanner && announcement.banner ? messages.announcements.items[announcement.copy] : undefined;
  const stats = summary ? (
    <>
      <FormsStatsBand
        h={h}
        forms={forms.length}
        totalSubmissions={totals.totalSubmissions}
        completionRate={totals.completionRate}
        className="mb-6"
        dense
      />
      {/* The home's two small banners, with the chat's home's close state:
          closed on one page, closed on both. Stacked on a phone (no docked
          composer here), side by side from 36rem. */}
      {guided ? null : (
        <StartBanners
          accountId={me.accountId}
          m={h.daptiStart}
          closed={await getClosedHomeCards(me.accountId)}
          announcement={
            announcement?.banner && bannerCopy
              ? { id: announcement.id, copy: bannerCopy, cta: announcement.cta, logos: announcement.banner.logos }
              : null
          }
          className="mb-6"
        />
      )}
    </>
  ) : null;

  const headerActions = (
    <>
      <NewFolderButton label={m.newFolder} labels={dialogLabels} />
      <CreateForm labels={createLabels} folders={folders} locale={locale} />
    </>
  );

  return (
    <div className="mx-auto max-w-[1520px] px-6 py-10 sm:px-8">
      {forms.length === 0 && folders.length === 0 ? (
        <>
          {summary ? (
            <>
              <div className="mb-6">{greeting}</div>
              {stats}
            </>
          ) : (
            <PageHeader title={m.title} subtitle={m.subtitle} />
          )}
          <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed border-border bg-card/40 p-12 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <i aria-hidden className="pi pi-file-edit" style={{ fontSize: 20 }} />
            </div>
            <div>
              <p className="font-medium text-foreground">{m.emptyTitle}</p>
              <p className="mt-1 text-sm text-muted-foreground">{m.emptyBody}</p>
            </div>
            <CreateForm labels={createLabels} />
          </div>
        </>
      ) : (
        <FormsExplorer
          forms={forms}
          folders={folders}
          accountCode={me.accountCode}
          locale={locale}
          updatedByForm={updatedByForm}
          statsByForm={statsByForm}
          summary={stats}
          heading={
            greeting ?? (
              <div className="min-w-0">
                <h1 className="text-3xl font-bold tracking-tight">{m.title}</h1>
                <p className="mt-1 text-muted-foreground">
                  {forms.length === 1 ? m.folderCountOne : t(m.folderCount, { count: forms.length })}
                </p>
              </div>
            )
          }
          actions={headerActions}
          labels={{
            searchPlaceholder: m.searchPlaceholder,
            searchLabel: m.searchLabel,
            searchClear: m.searchClear,
            searchEmpty: m.searchEmpty,
            searchResults: m.searchResults,
            searchShortcut: m.searchShortcut,
            unfiled: m.unfiled,
            folderCount: m.folderCount,
            folderCountOne: m.folderCountOne,
            renameFolder: m.renameFolder,
            deleteFolder: m.deleteFolder,
            deleteFolderConfirm: m.deleteFolderConfirm,
            folderMenu: m.folderMenu,
            collapse: m.collapse,
            expand: m.expand,
            createIn: m.createIn,
            moveFailed: m.moveFailed,
            dropHere: m.dropHere,
            colForm: m.colForm,
            colStatus: m.colStatus,
            colSubmissions: m.colSubmissions,
            colCompletion: m.colCompletion,
            colUpdated: m.colUpdated,
          }}
          rowLabels={{
            edit: m.edit,
            submissions: messages.nav.submissions,
            analytics: messages.nav.analytics,
            connect: m.connect,
            copy: m.copy,
            copied: m.copied,
            openForm: m.openForm,
            dragHandle: m.dragHandle,
            statusLive: m.statusLive,
            statusLiveHint: m.statusLiveHint,
            statusUnpublished: m.statusUnpublished,
            statusUnpublishedHint: m.statusUnpublishedHint,
            statusNotPublished: m.statusNotPublished,
            statusNotPublishedHint: m.statusNotPublishedHint,
            completionValue: messages.picker.completionValue,
            noCompletion: m.noCompletion,
          }}
          actionLabels={{
            menu: m.actions,
            duplicate: m.duplicate,
            delete: m.delete,
            deleteConfirm: m.deleteConfirm,
            moveTo: m.moveTo,
            moveBack: m.moveBack,
          }}
          dialogLabels={dialogLabels}
          createLabels={createLabels}
        />
      )}
    </div>
  );
}
