'use client';

import { t } from '@quill/shared';
import type { DaptiWorkspace } from '@/lib/dapti/workspace-pin';
import type { DaptiMessages } from './dapti-blocks';

/**
 * Another tab switched dForms to another workspace while this tab shows its
 * own: the card names both and offers the two ways out. "Reload in" opens the
 * page in the workspace dForms is on now; "Stay on" moves dForms back to this
 * tab's workspace. Neither sends anything: the chat never acts in a workspace
 * the person did not pick.
 */
export function DaptiWorkspaceChanged({
  m,
  tab,
  current,
  busy,
  failed,
  onReload,
  onStay,
}: {
  m: DaptiMessages;
  /** The workspace this tab shows. */
  tab: DaptiWorkspace;
  /** The workspace dForms is on now. */
  current: DaptiWorkspace;
  /** The switch back is running. */
  busy: boolean;
  /** The switch back did not go through. */
  failed: boolean;
  onReload: () => void;
  /** Null where this page cannot switch back: only "Reload in" is offered. */
  onStay: (() => void) | null;
}) {
  const names = { tab: tab.name, current: current.name };
  return (
    <div
      role="alert"
      data-testid="dapti-workspace-changed"
      className="w-full max-w-[640px] rounded-2xl border border-signal-edge bg-signal/10 p-4 text-sm text-foreground"
    >
      <p className="flex items-start gap-2">
        <i aria-hidden className="pi pi-exclamation-circle mt-0.5" style={{ fontSize: 13 }} />
        <span>{t(m.workspace.changed, names)}</span>
      </p>
      {failed ? <p className="mt-2 text-muted-foreground">{t(m.workspace.stayFailed, names)}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onReload}
          disabled={busy}
          data-testid="dapti-workspace-reload"
          className="inline-flex min-h-11 items-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60 md:min-h-9"
        >
          {t(m.workspace.reload, names)}
        </button>
        {onStay ? (
          <button
            type="button"
            onClick={onStay}
            disabled={busy}
            aria-busy={busy || undefined}
            data-testid="dapti-workspace-stay"
            className="inline-flex min-h-11 items-center rounded-full border border-border bg-background px-4 text-sm font-semibold text-foreground hover:bg-accent disabled:opacity-60 md:min-h-9"
          >
            {t(m.workspace.stay, names)}
          </button>
        ) : null}
      </div>
    </div>
  );
}
