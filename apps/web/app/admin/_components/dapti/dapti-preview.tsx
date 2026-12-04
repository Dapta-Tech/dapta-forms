'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { resolveFormLayout } from '@quill/engine';
import { getMessages, publicFormPath, type FormsMessages } from '@quill/shared';
import { cn } from '@/lib/cn';
import { changedStepKey } from '@/lib/dapti/changed-step';
import { fetchPreviewForm, type DaptiPreviewForm } from '@/lib/dapti/preview-form';
import { PreviewFrame, type PreviewDevice } from '../../forms/[id]/edit/_components/preview-frame';
import type { EditorMessages } from '../../forms/[id]/edit/_components/messages';
import { useChoiceOverride, type ChoiceOverrideStore } from './dapti-choice';

type HomeMessages = FormsMessages['admin']['home']['daptiHome'];

/** A form the conversation touched, as the switcher between them lists it. */
export interface TouchedForm {
  id: string;
  name: string | null;
}

/** Copy link and Open in the phone header: a 44x44 hit area around a small icon. */
const HEADER_ICON =
  'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Where the builder opens a form: the editor loads its draft, read fresh on arrival. */
export const builderPathFor = (id: string) => `/admin/forms/${encodeURIComponent(id)}/edit`;

/**
 * The live preview beside the chat: the form Dapti last wrote, drawn by the
 * builder's own `PreviewFrame` (the same `/preview` iframe and postMessage
 * protocol). Each write reads the form's draft again and posts it into the
 * frame that is already there, so the form changes in place, without a reload.
 *
 * `version` goes up with every write Dapti makes: the same form id read again.
 * A new read of a form already drawn opens the frame on the step that changed
 * (`changedStepKey`). A first read starts where the preview always starts,
 * except for the form Dapti just edited (`editedFormId`): with a draft
 * pending, it opens on the first step the draft changed against the
 * published form, when that is not the first step.
 *
 * On a phone (`narrow`) the frame takes the panel's own size (`fit="panel"`):
 * the panel is already a phone screen, so the form shows at its real size with
 * no address bar, and Copy link and Open sit in this header instead.
 */
export function DaptiPreview({
  formId,
  version,
  editedFormId = null,
  touched,
  onSelect,
  onLoaded,
  onGone,
  onClose,
  accountCode,
  locale,
  showAttribution,
  narrow = false,
  overrideStore = null,
  m,
  previewM,
}: {
  formId: string;
  version: number;
  /** The form Dapti edited in this conversation (not one it created), or null. */
  editedFormId?: string | null;
  /** Every form this conversation touched; a switcher shows when there are several. */
  touched: TouchedForm[];
  onSelect: (id: string) => void;
  /** The form was read: its name, for the switcher. */
  onLoaded: (form: DaptiPreviewForm) => void;
  /** The form no longer exists. */
  onGone: (id: string) => void;
  /** The person closed the preview. */
  onClose?: () => void;
  accountCode: string;
  locale: string;
  showAttribution: boolean;
  /** On a phone: the form at the panel's size, without the device switch or the address bar. */
  narrow?: boolean;
  /**
   * An option of a choice card the person is pointing at (a font, the
   * buttons' color): drawn on the form for now, in the frame only. Nothing
   * is saved; null draws the form as read.
   */
  overrideStore?: ChoiceOverrideStore | null;
  m: HomeMessages;
  previewM: EditorMessages['preview'];
}) {
  const [form, setForm] = useState<DaptiPreviewForm | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [device, setDevice] = useState<PreviewDevice>('mobile');
  // The last config drawn per form id, to tell what a new read changed.
  const drawn = useRef(new Map<string, DaptiPreviewForm['config']>());
  const [focus, setFocus] = useState<{ key: string; tick: number } | undefined>(undefined);
  const [copied, setCopied] = useState(false);
  const edited = useRef(editedFormId);
  edited.current = editedFormId;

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
      const previous = drawn.current.get(result.id);
      drawn.current.set(result.id, result.config);
      let key = previous ? changedStepKey(previous, result.config) : null;
      if (!previous && result.id === edited.current && result.liveConfig) {
        // The first read after Dapti edited the form: what its draft changed
        // against the published form. Step 1 is where the preview starts anyway.
        const changed = changedStepKey(result.liveConfig, result.config);
        if (changed !== null && changed !== result.config.steps[0]?.key) key = changed;
      }
      if (key !== null) setFocus((f) => ({ key, tick: (f?.tick ?? 0) + 1 }));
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
  // Draft first: with edits waiting to be published the preview draws the
  // draft and says so; once published (or the draft discarded) it draws the
  // live form. Only for a read that answered: while the next read is in
  // flight the last label could be stale (a "Published" over a new draft).
  const publicPath = shown ? publicFormPath(accountCode, shown.slug) : null;
  // Never published: the live version has no steps (a form Dapti created
  // unpublished, or one never published from the builder). Its link only says
  // it is not published, so it is not offered as a form to share.
  // A draft read with no live config (an older route) is not known to be
  // unpublished, and keeps the controls it always had.
  const live = !shown
    ? true
    : shown.hasDraft
      ? !shown.liveConfig || (shown.liveConfig.steps?.length ?? 0) > 0
      : shown.config.steps.length > 0;
  // A form never published says "Not published", draft or not, as the forms
  // list and the builder do: it is not an edit pending over a live form.
  const status =
    shown && state === 'ready' ? (!live ? m.notPublished : shown.hasDraft ? m.draftPending : m.published) : null;
  const override = useChoiceOverride(overrideStore);
  const overrideFont = override?.fontFamily;
  const overrideColor = override?.primaryColor;
  const drawnConfig = useMemo(() => {
    if (!shown || (!overrideFont && !overrideColor)) return shown?.config ?? null;
    const branding = { ...(shown.config.branding ?? {}) };
    if (overrideFont) branding.fontFamily = overrideFont;
    if (overrideColor) branding.primaryColor = overrideColor;
    return { ...shown.config, branding };
  }, [shown, overrideFont, overrideColor]);
  const previewing = drawnConfig !== null && drawnConfig !== shown?.config;

  async function copyLink() {
    if (!publicPath) return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${publicPath}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked: no-op */
    }
  }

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
          {previewing ? (
            <span
              role="status"
              data-testid="dapti-preview-choice"
              className="shrink-0 rounded-full border border-signal-edge bg-signal/10 px-2 py-0.5 text-xs font-medium text-foreground"
            >
              {override?.locale ? getMessages(override.locale).admin.home.daptiHome.choicePreviewing : m.choicePreviewing}
            </span>
          ) : status ? (
            <span
              data-testid="dapti-preview-status"
              data-draft={shown?.hasDraft ? '' : undefined}
              className={cn(
                'shrink-0 rounded-full border px-2 py-0.5 text-xs',
                shown?.hasDraft ? 'border-signal-edge bg-signal/10 font-medium text-foreground' : 'border-border text-muted-foreground',
              )}
            >
              {status}
            </span>
          ) : null}
          {state === 'loading' ? (
            <i aria-hidden className="pi pi-spinner pi-spin shrink-0 text-muted-foreground" style={{ fontSize: 12 }} />
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {narrow && publicPath && live ? (
            <>
              <button
                type="button"
                onClick={() => void copyLink()}
                title={copied ? previewM.copied : previewM.copyLink}
                aria-label={copied ? previewM.copied : previewM.copyLink}
                data-testid="dapti-preview-copy-link"
                className={HEADER_ICON}
              >
                <i aria-hidden className={`pi ${copied ? 'pi-check' : 'pi-copy'}`} style={{ fontSize: 14 }} />
              </button>
              <a
                href={publicPath}
                target="_blank"
                rel="noreferrer"
                title={previewM.openForm}
                aria-label={previewM.openForm}
                data-testid="dapti-preview-open"
                className={HEADER_ICON}
              >
                <i aria-hidden className="pi pi-external-link" style={{ fontSize: 14 }} />
              </a>
            </>
          ) : null}
          <a
            href={builderPathFor(formId)}
            data-testid="dapti-open-builder"
            className="inline-flex h-11 shrink-0 items-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground md:h-9"
          >
            {m.openInBuilder}
            <i aria-hidden className="pi pi-arrow-right" style={{ fontSize: 12 }} />
          </a>
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              title={m.closePreview}
              aria-label={m.closePreview}
              data-testid="dapti-preview-close"
              className={cn(HEADER_ICON, 'md:h-9 md:w-9')}
            >
              <i aria-hidden className="pi pi-times" style={{ fontSize: 14 }} />
            </button>
          ) : null}
        </div>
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
                'min-h-11 max-w-[14rem] truncate rounded-full border px-3 py-1 text-xs font-medium transition-colors md:min-h-0',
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
            fit={narrow ? 'panel' : 'device'}
            compactToolbar
            hideAddressBar={narrow}
            focus={focus}
            onDeviceChange={setDevice}
            publicPath={publicPath ?? ''}
            live={live}
            config={drawnConfig ?? shown.config}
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
