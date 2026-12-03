import Link from 'next/link';
import type { ReactNode } from 'react';
import { t, type FormsMessages } from '@quill/shared';
import { cn } from '@/lib/cn';
import { CopyLink } from '@/components/copy-link';
import { HOME_EYEBROW } from './home-eyebrow';

type HomeMessages = FormsMessages['admin']['home'];

/** One form's figures, as the per-form analytics answer them; null when they could not be read. */
export interface FormFigures {
  submissions: number;
  starts: number;
}

/**
 * The workspace's totals across every form, from the per-form analytics (no
 * new endpoint). Weighted completion = sum of submissions / sum of starts.
 *
 * Clamped for the same reason the per-form rate is (analytics.service.ts):
 * submissions and starts are windowed by different timestamps, so a session
 * that starts before a window and completes inside it can push the raw ratio
 * past 1. This summary computes its own rate, so it needs its own cap.
 */
export function formsTotals(analytics: readonly (FormFigures | null)[]): {
  totalSubmissions: number;
  completionRate: number;
} {
  const totalSubmissions = analytics.reduce((n, a) => n + (a?.submissions ?? 0), 0);
  const totalStarts = analytics.reduce((n, a) => n + (a?.starts ?? 0), 0);
  const completionRate =
    totalStarts > 0 ? Math.min(100, Math.round((totalSubmissions / totalStarts) * 1000) / 10) : 0;
  return { totalSubmissions, completionRate };
}

/**
 * "Welcome, {name}" over "Your forms at a glance.": two lines at ONE size, the
 * greeting in ink and what the page is in grey. The grey line is the subtitle,
 * promoted, so the page opens with a statement instead of a title and a caption.
 * `firstName` is null when the display name is really the address: the
 * un-named greeting is the correct fallback (see `person.ts`).
 */
export function FormsGreeting({
  h,
  firstName,
  children,
}: {
  h: HomeMessages;
  firstName: string | null;
  /** Set under the two lines (the public page pill on the Forms page). */
  children?: ReactNode;
}): ReactNode {
  return (
    <div className="min-w-0" data-testid="forms-greeting">
      <h1 className="text-3xl font-bold tracking-tight">
        {firstName ? t(h.welcomeNamed, { name: firstName }) : h.welcome}
      </h1>
      <p className="text-3xl font-bold tracking-tight text-faint">{h.subtitle}</p>
      {children}
    </div>
  );
}

/**
 * The workspace page's link with Copy and Open, while it is published. The
 * shareable link is the WORKSPACE PAGE (/{accountCode}), so it only shows
 * while that page is published (`publishedWorkspacePagePath`): never a 404.
 */
export function PublicPagePill({ h, path, className }: { h: HomeMessages; path: string; className?: string }): ReactNode {
  return (
    <div
      data-testid="home-public-page"
      title={h.publicLink}
      className={cn(
        'flex h-10 min-w-0 max-w-full items-center rounded-full border border-border bg-sidebar pl-4 pr-3',
        className,
      )}
    >
      <CopyLink path={path} labels={{ copy: h.copy, copied: h.copied, open: h.open }} />
    </div>
  );
}

/**
 * One bordered band, three cells: the figures read as a row of one object
 * rather than three separate cards competing for the eye.
 */
export function FormsStatsBand({
  h,
  forms,
  totalSubmissions,
  completionRate,
  className = 'mb-10',
  dense = false,
}: {
  h: HomeMessages;
  forms: number;
  totalSubmissions: number;
  completionRate: number;
  className?: string;
  /**
   * Three cells side by side at every width, smaller on a phone: the band sits
   * above a list (the Forms page) and must not push it a screen down.
   */
  dense?: boolean;
}): ReactNode {
  return (
    <div
      data-testid="forms-stats"
      className={cn(
        'grid overflow-hidden rounded-2xl border border-border',
        dense
          ? 'grid-cols-3 divide-x divide-border'
          : 'grid-cols-1 divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0',
        className,
      )}
    >
      {/* Dense, the band sits on the Forms page itself: that cell links nowhere. */}
      <Stat label={h.statForms} value={String(forms)} href={dense ? undefined : '/admin/forms'} dense={dense} />
      <Stat label={h.statSubmissions} value={String(totalSubmissions)} href="/admin/submissions" dense={dense} />
      <Stat
        label={h.statCompletion}
        value={`${completionRate}%`}
        note={h.statCompletionNote}
        href="/admin/analytics"
        dense={dense}
      />
    </div>
  );
}

function Stat({
  label,
  value,
  note,
  href,
  dense = false,
}: {
  label: string;
  value: string;
  /** What the figure is a share of, set beside it in the quiet voice. */
  note?: string;
  /** Absent, the cell is not a link. */
  href?: string;
  dense?: boolean;
}): ReactNode {
  const className = cn(
    'flex min-w-0 flex-col bg-card',
    href && 'transition-colors hover:bg-sidebar',
    // Dense, labels may wrap: the figures still line up along the bottom.
    dense ? 'justify-between gap-1 p-3 sm:gap-2 sm:p-6' : 'gap-2 p-6',
  );
  const body = (
    <>
      {/* Dense on a phone, a long label ("Tasa de finalización") wraps to a second line. */}
      <span className={cn(HOME_EYEBROW, dense && 'leading-tight')}>{label}</span>
      {/* Set in the SANS, not the mono: a headline figure is something you glance
          at, and a monospaced one reads as a code sample. `tabular-nums` is what
          actually stops the number jittering as it updates. */}
      <span className="flex items-baseline gap-2">
        <span className={cn('font-bold tracking-tight tabular-nums', dense ? 'text-2xl sm:text-3xl' : 'text-3xl')}>
          {value}
        </span>
        {note ? (
          <span className={cn('text-sm text-muted-foreground', dense && 'hidden lg:inline')}>{note}</span>
        ) : null}
      </span>
    </>
  );
  return href ? (
    <Link href={href} className={className}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}
