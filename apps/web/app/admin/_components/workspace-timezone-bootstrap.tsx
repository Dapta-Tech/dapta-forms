'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { t } from '@quill/shared';
import { useToast } from '@/components/toast';
import { browserTimezone } from '@/lib/timezones';
import { callAction } from '@/lib/call-action';
import { claimWorkspaceTimezoneAction } from '@/app/admin/workspace-actions';
import { shellQuiet } from '@/lib/dapti/script';

/** One attempt per tab session AND workspace, so a refused or slow claim is not retried on every page. */
const claimKey = (accountId: string) => `forms.timezone.claimed:${accountId}`;

/**
 * Seeds the workspace timezone from the first admin's browser. Renders
 * nothing. Runs once per tab session, only while the workspace has no zone
 * and the viewer may set one; the API keeps the value only while the column
 * is still NULL, so two admins racing cannot flip it. Says so with a toast
 * (naming where to change it) only when THIS browser's zone was the one kept.
 *
 * That toast is news nobody asked for, and it usually lands on the first
 * dashboard load, right after the wizard: while the shell holds back its own
 * interruptions for Dapti's onboarding script (`shellQuiet`: the home on an
 * arrival from the wizard, read from the address before the page has even
 * loaded, or with the script in progress) the zone is still kept, silently.
 * It is not shown later either: out of its moment it would read as coming
 * from nowhere. Nor is the page refreshed then: on the arrival from the wizard
 * a refresh turns into a full page reload.
 */
export function WorkspaceTimezoneBootstrap({
  accountId,
  timezone,
  canClaim,
  message,
  quiet = false,
}: {
  accountId: string;
  timezone: string | null;
  canClaim: boolean;
  /** `admin.chrome.timezoneAutoSet`, with a `{zone}` placeholder. */
  message: string;
  /** The chat with Dapti is leading this person's first form (the shell shows no menu): silent on every page. */
  quiet?: boolean;
}) {
  const toast = useToast();
  const router = useRouter();
  useEffect(() => {
    if (timezone != null || !canClaim) return;
    try {
      if (sessionStorage.getItem(claimKey(accountId))) return;
      sessionStorage.setItem(claimKey(accountId), '1');
    } catch {
      // No storage (private mode, hardened browser): still try once per mount.
    }
    const zone = browserTimezone();
    if (!zone) return;
    let cancelled = false;
    void callAction(() => claimWorkspaceTimezoneAction(zone)).then((res) => {
      if (cancelled || !res || !('applied' in res) || !res.applied) return;
      // While the shell is quiet (the arrival from the wizard and Dapti's
      // script) the zone is kept silently and nothing is redrawn: a refresh
      // there reloads the whole page (see claimWorkspaceTimezoneAction), and a
      // brand-new workspace has no dates to show yet. The next navigation
      // renders with the zone.
      if (quiet || shellQuiet()) return;
      toast.success(t(message, { zone }));
      router.refresh();
    });
    return () => {
      cancelled = true;
    };
  }, [accountId, timezone, canClaim, message, quiet, toast, router]);
  return null;
}
