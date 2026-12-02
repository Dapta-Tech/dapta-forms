'use client';

import { useEffect, useState } from 'react';
import { resolveFormLayout } from '@quill/engine';
import { publicFormPath, type FormsMessages } from '@quill/shared';
import { cn } from '@/lib/cn';
import { fetchPreviewForm, type DaptiPreviewForm } from '@/lib/dapti/preview-form';
import { PreviewFrame, type PreviewDevice } from '../../forms/[id]/edit/_components/preview-frame';
import type { EditorMessages } from '../../forms/[id]/edit/_components/messages';

type HomeMessages = FormsMessages['admin']['home']['daptiHome'];

/** A form the conversation touched, as the switcher between them lists it. */
export interface TouchedForm {
  id: string;
  name: string | null;
}

/** Where the builder opens a form: the editor loads its draft, read fresh on arrival. */
export const builderPathFor = (id: string) => `/admin/forms/${encodeURIComponent(id)}/edit`;

/**
 * The live preview beside the chat: the form Dapti last wrote, drawn by the
 * builder's own `PreviewFrame` (the same `/preview` iframe and postMessage
 * protocol). Each write reads the form's draft again and posts it into the
 * frame that is already there, so the form changes in place, without a reload.
 *
 * `version` goes up with every write Dapti makes: the same form id read again.
 */
export function DaptiPreview({
  formId,
  version,
  touched,
  onSelect,
  onLoaded,
  onGone,
  accountCode,
  locale,
  showAttribution,
  narrow = false,
  m,
  previewM,
}: {
  formId: string;
  version: number;
  /** Every form this conversation touched; a switcher shows when there are several. */
  touched: TouchedForm[];
  onSelect: (id: string) => void;
  /** The form was read: its name, for the switcher. */
  onLoaded: (form: DaptiPreviewForm) => void;
  /** The form no longer exists. */
  onGone: (id: string) => void;
  accountCode: string;
  locale: string;
  showAttribution: boolean;
  /** On a phone: the phone width only, without the device switch. */
  narrow?: boolean;
  m: HomeMessages;
  previewM: EditorMessages['preview'];
}) {
  const [form, setForm] = useState<DaptiPreviewForm | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [device, setDevice] = useState<PreviewDevice>('mobile');

  useEffect(() => {
    const controller = new AbortController();
    setState('loading');
    void fetchPreviewForm(formId, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (result === 'gone') {
        onGone(formId);
        return;
      }
      if (!result) {
        setState('error');
        return;
      }
      setForm(result);
      setState('ready');
      onLoaded(result);
    });
    return () => controller.abort();
    // Read again on a new form or a new write only: `onGone` and `onLoaded` are
    // the parent's callbacks, and a new identity of theirs is not a new read.
  }, [formId, version]);

  // The form on screen while the next read is in flight: the last one drawn, so
  // the frame never blanks between two writes.
  const shown = form;
  const status = shown ? (shown.hasDraft || shown.config.steps.length === 0 ? m.draft : m.published) : null;

  return (
    <section
      aria-label={m.previewLabel}
      data-testid="dapti-preview"
      data-form-id={shown?.id ?? formId}
      data-state={state}
      className="flex h-full min-h-0 flex-col gap-3 rounded-3xl border border-border bg-card p-3 sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-semibold text-foreground" data-testid="dapti-preview-name">
            {shown?.name ?? ''}
          </span>
          {status ? (
            <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">{status}</span>
          ) : null}
          {state === 'loading' ? (
            <i aria-hidden className="pi pi-spinner pi-spin shrink-0 text-muted-foreground" style={{ fontSize: 12 }} />
          ) : null}
        </div>
        <a
          href={builderPathFor(formId)}
          data-testid="dapti-open-builder"
          className="inline-flex h-9 shrink-0 items-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground"
        >
          {m.openInBuilder}
          <i aria-hidden className="pi pi-arrow-right" style={{ fontSize: 12 }} />
        </a>
      </div>

      {touched.length > 1 ? (
        <div role="group" aria-label={m.formsTouched} className="flex flex-wrap gap-1.5" data-testid="dapti-preview-forms">
          {touched.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={f.id === formId}
              onClick={() => onSelect(f.id)}
              className={cn(
                'max-w-[14rem] truncate rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                f.id === formId
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-border bg-background text-muted-foreground hover:text-foreground',
              )}
            >
              {f.name ?? f.id}
            </button>
          ))}
        </div>
      ) : null}

      {shown ? (
        <div className="min-h-0 flex-1">
          <PreviewFrame
            device={narrow ? 'mobile' : device}
            deviceSwitch={!narrow}
            onDeviceChange={setDevice}
            publicPath={publicFormPath(accountCode, shown.slug)}
            config={shown.config}
            name={shown.name}
            locale={locale}
            formLocale={shown.config.language ?? locale}
            layout={resolveFormLayout(shown.config)}
            showAttribution={showAttribution}
            m={previewM}
          />
        </div>
      ) : (
        <p className="flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground" role={state === 'error' ? 'alert' : undefined}>
          {state === 'error' ? m.previewError : m.previewLoading}
        </p>
      )}
      {shown && state === 'error' ? (
        <p className="text-xs text-muted-foreground" role="alert">
          {m.previewError}
        </p>
      ) : null}
    </section>
  );
}
