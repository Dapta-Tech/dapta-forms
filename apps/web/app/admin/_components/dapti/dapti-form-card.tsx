'use client';

import type { DaptiPreviewForm } from '@/lib/dapti/preview-form';
import { askedCount } from '@/lib/dapti/form-change';
import { clientLocale } from '@/lib/client-locale';
import type { DaptiMessages } from './dapti-blocks';
import { daptiButton } from './dapti-buttons';
import { FormThumbnail, questionCount } from './dapti-publish-preview';

/**
 * A form that is ready, in the chat of a phone: a small picture of its first
 * screen, its name, how many questions it has and "View my form". The whole
 * card is one button: the button lies over it, since the picture holds a form's
 * own controls and no button may hold another. It knows nothing of where it
 * sits: the home gives it the form and what a tap does, and places it under an
 * answer or a step of the script.
 */
export function DaptiFormCard({
  form,
  label,
  m,
  onOpen,
}: {
  /** The form as the preview last read it; null while it is still read. */
  form: DaptiPreviewForm | null;
  label: string;
  m: DaptiMessages;
  onOpen: () => void;
}) {
  return (
    <div
      data-testid="dapti-form-card-frame"
      className="relative mt-3 flex w-full items-center gap-3 rounded-2xl border border-border bg-card p-3 text-left transition-colors hover:bg-accent"
    >
      {/* Drawn at 180 px, where its type reads, and shown at 60%. */}
      <span aria-hidden className="block h-[108px] w-[108px] shrink-0">
        {form ? (
          <span className="block w-[180px] origin-top-left scale-[0.6]">
            <FormThumbnail config={form.config} name={form.name} label={form.name} m={m} locale={clientLocale()} caption={false} />
          </span>
        ) : (
          <span className="block h-full w-full animate-pulse rounded-lg bg-muted" />
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col items-start gap-2">
        {form ? (
          <span className="flex min-w-0 flex-col">
            <span className="line-clamp-2 text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{form.name}</span>
            <span className="text-sm text-muted-foreground">{questionCount(askedCount(form.config), m)}</span>
          </span>
        ) : null}
        <button
          type="button"
          onClick={onOpen}
          data-testid="dapti-form-card"
          className={daptiButton('primary', 'after:absolute after:inset-0 after:rounded-2xl')}
        >
          {label}
          <i aria-hidden className="pi pi-arrow-right" style={{ fontSize: 12 }} />
        </button>
      </span>
    </div>
  );
}
