'use client';

import { createContext, useContext } from 'react';
import { captureEvent } from '@/lib/product-analytics';

/**
 * Dapti's "What is Dapti?" button: the pop-up that introduces Dapti
 * (`DAPTI_ANNOUNCEMENT_ID`), opened on demand from the chat's header.
 *
 * The shell owns the pop-up and provides `open` while this deployment has
 * Dapti (the chat is on, and the announcement is allowed here: `daptaOnly`).
 * Without a provider (a fork, a test, a page outside the shell) the context is
 * null and the button renders nothing.
 */
export interface DaptiInfo {
  /** Open the pop-up. `opener` gets the focus back when it closes. */
  open: (opener: HTMLElement | null) => void;
  /** The button's name and tooltip ("What is Dapti?"). */
  label: string;
}

export const DaptiInfoContext = createContext<DaptiInfo | null>(null);

/** Where the person opened Dapti's pop-up from. */
export type DaptiInfoSource = 'info_button' | 'announcement';

/**
 * `forms_dapti_info_opened`, every time Dapti's pop-up is on screen: from the
 * info button, or as the announcement it is. Apart from the announcement's
 * own events (`forms_announcement_seen` and the rest), which the info button
 * never sends: asking for it is not the announcement being seen.
 */
export function captureDaptiInfoOpened(announcementId: string, source: DaptiInfoSource): void {
  captureEvent('dapti_info_opened', { announcement_id: announcementId, source });
}

/**
 * The "i" button. Sized like the header's other buttons on a phone (44 px, in
 * the top bar) and a 36 px circle from `md` up, icon only, with its name for
 * screen readers and as a tooltip.
 */
export function DaptiInfoButton({ className }: { className?: string }) {
  const info = useContext(DaptiInfoContext);
  if (!info) return null;
  return (
    <button
      type="button"
      onClick={(e) => info.open(e.currentTarget)}
      aria-label={info.label}
      title={info.label}
      aria-haspopup="dialog"
      data-testid="dapti-info"
      className={
        className ??
        'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-foreground hover:bg-muted active:scale-[0.98] md:h-9 md:w-9 md:rounded-full md:border md:border-border md:bg-background md:hover:bg-accent md:active:scale-100'
      }
    >
      <i aria-hidden className="pi pi-info-circle text-[17px] md:text-[14px]" />
    </button>
  );
}
