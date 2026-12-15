'use client';

import type { ReactNode } from 'react';
import { getMessages } from '@quill/shared';
import { documentLocale } from '@/lib/client-locale';

/**
 * What the dashboard and the wizard show when a screen breaks.
 *
 * It reloads rather than drawing the same screen again: the page in memory is
 * what broke, and it still holds the form as it was when the page first loaded,
 * so drawing it again put an old version of the form in the editor. A reload
 * reads the saved draft (the editor saved it, or kept a copy to offer, on its
 * way out) and the chat reopens the conversation kept in the tab. The second
 * way out is for a screen that breaks again.
 */
export function CrashScreen({ mark, className }: { mark?: ReactNode; className: string }) {
  const m = getMessages(documentLocale()).admin.crash;
  return (
    <div className={className} role="alert" data-testid="crash-screen">
      {mark}
      <h1 className="text-2xl font-semibold">{m.title}</h1>
      <p className="text-muted-foreground">{m.body}</p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="rounded-md bg-primary px-5 py-2 font-semibold text-primary-foreground transition-transform active:scale-[0.98]"
      >
        {m.reload}
      </button>
      {/* A plain link: a full load, not a navigation inside the page that broke. */}
      <a href="/admin/forms" className="text-sm font-semibold underline underline-offset-2">
        {m.home}
      </a>
    </div>
  );
}
