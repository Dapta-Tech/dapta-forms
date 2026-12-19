'use client';

import { useCallback, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { FormsMessages, Locale } from '@quill/shared';
import { finishOnboardingLaterAction } from '@/app/admin/onboarding-exit-actions';
import { setLocaleAction } from '@/app/admin/locale-actions';
import { signOutAction } from '@/app/login/actions';
import { DaptiGlyph } from '@/components/brand/dapti-avatar';
import { useToast } from '@/components/toast';
import { AnchoredMenu } from '@/components/ui/anchored-menu';
import { callAction } from '@/lib/call-action';
import { resetAnalytics } from '@/lib/product-analytics';
import type { ShellUser } from '@/components/admin-shell';

/**
 * What the shell's bar holds while a new workspace's first form is being made
 * and there is no menu (`onboardingMenuHold`, admin-shell.tsx): the way back to
 * Dapti, "I'll finish later", and the account menu with only what a person
 * must always be able to do, change the language and log out.
 */

type BarMessages = FormsMessages['admin']['chrome']['onboardingBar'];

/** Back to the chat that leads the onboarding, from any other page. */
export function OnboardingBack({ m }: { m: BarMessages }) {
  return (
    <Link
      href="/admin"
      data-testid="onboarding-back"
      className="flex h-11 min-w-0 items-center gap-2 rounded-md px-2 text-sm font-medium text-foreground transition-colors hover:bg-muted active:scale-[0.98] md:h-9"
    >
      <DaptiGlyph size={18} className="shrink-0" />
      <span className="truncate">{m.backToDapti}</span>
    </Link>
  );
}

/**
 * "I'll finish later". Stored first: only then does the menu come back
 * (`onLeft`, at once, and the refresh, for what the server draws). When it
 * cannot be stored it says so and stays, so the person can try again.
 */
export function OnboardingExit({
  m,
  untilScriptRead,
  onLeft,
}: {
  m: BarMessages;
  /**
   * The server cannot know whether the script is on screen in this browser,
   * where it has to wait: globals.css keeps the button off the first paints of
   * a reload in the middle of the script (`data-quiet-while-script`).
   */
  untilScriptRead: boolean;
  onLeft: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const leave = () =>
    start(async () => {
      const res = await callAction(() => finishOnboardingLaterAction());
      if (!res.ok) {
        toast.error(m.saveError);
        return;
      }
      onLeft();
      router.refresh();
    });
  return (
    // On a phone, a row of its own under the bar: beside the chat's tabs and
    // buttons there is no room for its words.
    <div
      data-onboarding-exit-shell=""
      data-quiet-while-script={untilScriptRead ? '' : undefined}
      className="order-last w-full md:order-none md:w-auto"
    >
      <button
        type="button"
        onClick={leave}
        disabled={pending}
        data-testid="onboarding-finish-later"
        className="inline-flex h-11 w-full items-center justify-center rounded-md border border-border bg-background px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted active:scale-[0.98] disabled:opacity-60 md:h-9"
      >
        {m.finishLater}
      </button>
    </div>
  );
}

/** Each language in its own words: the one who needs it cannot read the page (see `LanguageSettings`). */
const LANGUAGES: ReadonlyArray<{ value: Locale; label: string }> = [
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Español' },
];

export function OnboardingAccountMenu({
  user,
  locale,
  m,
  logOut,
}: {
  user: ShellUser | null;
  locale: Locale;
  m: BarMessages;
  logOut: string;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const name = user?.displayName?.trim() || user?.email?.trim() || '';

  const choose = (next: Locale) => {
    close();
    if (next === locale) return;
    start(async () => {
      const res = await callAction(() => setLocaleAction(next));
      if (!res.ok) toast.error(m.saveError);
    });
  };

  const itemClass =
    'flex min-h-11 w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-foreground transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none md:min-h-9';

  return (
    <>
      <button
        type="button"
        ref={triggerRef}
        data-testid="onboarding-account"
        onClick={() => setOpen((v) => !v)}
        disabled={pending}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={m.account}
        title={m.account}
        // Narrower beside the chat's tabs on a small phone (still 44 px wide): their labels need the room.
        className="flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-md px-1.5 text-muted-foreground group-has-[[data-top-bar-tabs]]/topbar:max-[399px]:px-0.5 transition-colors hover:bg-muted hover:text-foreground active:scale-[0.98] md:h-9"
      >
        <span
          aria-hidden
          className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full border border-border bg-card text-xs font-semibold"
        >
          {(name.charAt(0) || 'A').toUpperCase()}
        </span>
        <i aria-hidden className={`pi ${open ? 'pi-chevron-up' : 'pi-chevron-down'}`} style={{ fontSize: 10 }} />
      </button>
      <AnchoredMenu
        anchorRef={triggerRef}
        open={open}
        onClose={close}
        label={m.account}
        width={220}
        autoFocus
        className="flex flex-col overflow-hidden py-1"
        testId="onboarding-account-menu"
      >
        {user?.email ? (
          <p className="truncate px-3 py-1.5 text-xs text-muted-foreground" title={user.email}>
            {user.email}
          </p>
        ) : null}
        <p className="px-3 py-1 text-xs font-medium text-muted-foreground">{m.language}</p>
        {LANGUAGES.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            role="menuitemradio"
            aria-checked={value === locale}
            lang={value}
            onClick={() => choose(value)}
            data-testid={`onboarding-locale-${value}`}
            className={itemClass}
          >
            <span className="min-w-0 flex-1 truncate">{label}</span>
            {value === locale ? <i aria-hidden className="pi pi-check" style={{ fontSize: 12 }} /> : null}
          </button>
        ))}
        <div className="my-1 border-t border-border" role="separator" />
        <form action={signOutAction}>
          {/* The analytics identity goes before the session does (see ProfileMenu). */}
          <button
            type="submit"
            role="menuitem"
            data-testid="onboarding-sign-out"
            onClick={() => resetAnalytics()}
            className={itemClass}
          >
            <i aria-hidden className="pi pi-sign-out text-muted-foreground" style={{ fontSize: 14 }} />
            <span className="min-w-0 flex-1 truncate">{logOut}</span>
          </button>
        </form>
      </AnchoredMenu>
    </>
  );
}
