'use client';

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { resolveFormLayout } from '@quill/engine';
import { getMessages, publicFormPath, type FormsMessages } from '@quill/shared';
import { cn } from '@/lib/cn';
import { AnchoredMenu } from '@/components/ui/anchored-menu';
import { changedStepKey } from '@/lib/dapti/changed-step';
import { fetchPreviewForm, type DaptiPreviewForm } from '@/lib/dapti/preview-form';
import { PreviewFrame, type PreviewBarParts, type PreviewDevice } from '../../forms/[id]/edit/_components/preview-frame';
import { DemoBuildVeil } from './dapti-script-demo';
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

/**
 * The icon buttons of the phone's one-row bar: 32 px wide and the bar's 44 px
 * tall, so Copy link, Open, Open in the builder and the pager fit beside the
 * form's name on a 375 px phone.
 */
const BAR_ICON =
  'inline-flex h-11 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** A row of the phone bar's overflow menu. */
const MENU_ITEM =
  'flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/**
 * Under this bar width (a 320 or 360 px phone; the query reads the bar's
 * content box, 50 px narrower than the screen) Copy link and Open leave the
 * bar for the overflow menu, so the form's name keeps room to be read.
 */
const BAR_FOLDED = '@max-[20rem]/bar:hidden';

/** The status of the form in the preview, as its dot draws it. */
type PreviewStatus = 'published' | 'draft' | 'unpublished';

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
 * no address bar, under ONE row (`PhoneBar`): the status as a dot, the name,
 * Copy link, Open, Open in the builder, the pager, and More, which holds
 * Restart, the note that nothing is submitted, and Close. A desktop keeps its
 * header, its device switch and its address bar: it has the room for them.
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
  openAt = null,
  onOpened,
  accountCode,
  locale,
  showAttribution,
  narrow = false,
  bare = false,
  overrideStore = null,
  tourFocus = null,
  veil = null,
  locked = false,
  guided = false,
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
  /**
   * The person asked for a form from a card of the chat: once it is read, the
   * preview opens `key` (null: where it stands) and takes the focus, and a ring
   * says where to look when it was already in sight. `onOpened` is told, so it
   * happens once.
   */
  openAt?: { formId: string; key: string | null } | null;
  onOpened?: () => void;
  accountCode: string;
  locale: string;
  showAttribution: boolean;
  /** On a phone: the form at the panel's size, without the device switch or the address bar. */
  narrow?: boolean;
  /** On a phone with the keyboard open: the form alone, its bar back when the keyboard goes. */
  bare?: boolean;
  /**
   * An option of a choice card the person is pointing at (a font, the
   * buttons' color): drawn on the form for now, in the frame only. Nothing
   * is saved; null draws the form as read.
   */
  overrideStore?: ChoiceOverrideStore | null;
  /**
   * The onboarding demo's walk (`lib/dapti/demo-tour.ts`): the screen to open,
   * a new `tick` per move. Null: the preview is the person's.
   */
  tourFocus?: { key: string; tick: number } | null;
  /**
   * The onboarding demo before Dapti built any of it: this covers the preview
   * (the form behind it is not shown yet). Null shows the form.
   */
  veil?: string | null;
  /** Dapti is building the demo in the preview: the form is shown, not handed to the person yet. */
  locked?: boolean;
  /**
   * The onboarding demo's own bar is over the preview (its build or its walk)
   * and says where it is: the pager keeps its arrows but not its position, so
   * "2 of 5" over the preview never sits beside a "Step 1 of 6" under it.
   */
  guided?: boolean;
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

  // Each move of the walk (or of the demo's build) opens its screen, as a
  // write opens the step it changed. Only a newer move: the build and the
  // walk count their moves together, and one handed back again is not a move.
  const tourTick = useRef<number | null>(null);
  useEffect(() => {
    if (!tourFocus || (tourTick.current !== null && tourFocus.tick <= tourTick.current)) return;
    tourTick.current = tourFocus.tick;
    setFocus((f) => ({ key: tourFocus.key, tick: (f?.tick ?? 0) + 1 }));
  }, [tourFocus]);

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

  const panelRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!openAt || state !== 'ready' || form?.id !== openAt.formId) return;
    const { key } = openAt;
    if (key !== null) setFocus((f) => ({ key, tick: (f?.tick ?? 0) + 1 }));
    panelRef.current?.focus({ preventScroll: true });
    panelRef.current?.animate?.([{ boxShadow: '0 0 0 3px var(--signal)' }, { boxShadow: '0 0 0 3px transparent' }], { duration: 1200, easing: 'ease-in' });
    onOpened?.();
  }, [openAt, state, form, onOpened]);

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
  const statusKind: PreviewStatus | null =
    shown && state === 'ready' ? (!live ? 'unpublished' : shown.hasDraft ? 'draft' : 'published') : null;
  const status =
    statusKind === 'unpublished' ? m.notPublished : statusKind === 'draft' ? m.draftPending : statusKind === 'published' ? m.published : null;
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

  const switcher =
    touched.length > 1 ? (
      <div
        role="group"
        aria-label={m.formsTouched}
        className={cn('flex flex-wrap gap-1.5', narrow && 'border-b border-border px-2 py-2')}
        data-testid="dapti-preview-forms"
      >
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
    ) : null;

  if (narrow) {
    // A phone: one row (status dot, name, Copy link, Open, Open in the
    // builder, the pager and More), then the form edge to edge in the card.
    const phoneBar = (parts: PreviewBarParts | null) => (
      <div className={cn('shrink-0', bare && 'hidden')}>
        <PhoneBar
          name={shown?.name ?? ''}
          status={statusKind}
          statusLabel={status}
          loading={state === 'loading'}
          publicPath={publicPath && live ? publicPath : null}
          copied={copied}
          onCopy={() => void copyLink()}
          builderHref={builderPathFor(formId)}
          parts={parts}
          onClose={onClose}
          m={m}
          previewM={previewM}
        />
        {switcher}
      </div>
    );
    return (
      <section
        ref={panelRef}
        tabIndex={-1}
        style={{ outline: 'none' }}
        aria-label={m.previewLabel}
        data-testid="dapti-preview"
        data-form-id={shown?.id ?? formId}
        data-state={state}
        data-compact=""
        data-building={locked || undefined}
        className="relative flex h-full min-h-0 flex-col overflow-hidden rounded-3xl border border-border bg-card"
      >
        {veil ? <DemoBuildVeil text={veil} /> : null}
        {shown ? (
          <div className="relative min-h-0 flex-1">
            {locked ? <div aria-hidden className="absolute inset-0 z-[5]" data-testid="dapti-preview-lock" /> : null}
            <PreviewFrame
              device="mobile"
              deviceSwitch={false}
              fit="panel"
              hideAddressBar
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
              bar={phoneBar}
              hidePosition={guided}
              m={previewM}
            />
          </div>
        ) : (
          <>
            {phoneBar(null)}
            <p className="flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground" role={state === 'error' ? 'alert' : undefined}>
              {state === 'error' ? m.previewError : m.previewLoading}
            </p>
          </>
        )}
        {shown && state === 'error' ? (
          <p className="px-3 pb-2 text-xs text-muted-foreground" role="alert">
            {m.previewError}
          </p>
        ) : null}
      </section>
    );
  }

  return (
    <section
      ref={panelRef}
      tabIndex={-1}
      style={{ outline: 'none' }}
      aria-label={m.previewLabel}
      data-testid="dapti-preview"
      data-form-id={shown?.id ?? formId}
      data-state={state}
      data-building={locked || undefined}
      className="relative flex h-full min-h-0 flex-col gap-3 rounded-3xl border border-border bg-card p-3 sm:p-4"
    >
      {veil ? <DemoBuildVeil text={veil} /> : null}
      {/* One line at every width: the name gives way (truncated), and the
          longer "previewing" note too; the status stays whole; never the row.
          A row that wrapped when the status got longer ("Not published") and
          unwrapped while the next read was in flight moved the phone under it
          and changed its scale at each write and each button. */}
      <div className="flex items-center justify-between gap-2" data-testid="dapti-preview-header">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="truncate text-sm font-semibold text-foreground" data-testid="dapti-preview-name">
            {shown?.name ?? ''}
          </span>
          {previewing ? (
            <span
              role="status"
              data-testid="dapti-preview-choice"
              className="min-w-0 truncate rounded-full border border-signal-edge bg-signal/10 px-2 py-0.5 text-xs font-medium text-foreground"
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

      {switcher}

      {shown ? (
        <div className="relative min-h-0 flex-1">
          {locked ? <div aria-hidden className="absolute inset-0 z-[5]" data-testid="dapti-preview-lock" /> : null}
          <PreviewFrame
            device={device}
            compactToolbar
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
            hidePosition={guided}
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

/**
 * The phone preview's one row: a dot for the status (a full green dot when
 * published, a half-filled amber ring for a draft, an empty ring for never
 * published; its words for a screen reader and on hover), the form's name cut
 * to fit, the icon actions, the pager, and More.
 * Every control of the old three rows is still here: Restart, the note that
 * nothing is submitted and Close sit in More; on a 320 or 360 px phone Copy
 * link and Open join them (`BAR_FOLDED`).
 */
function PhoneBar({
  name,
  status,
  statusLabel,
  loading,
  publicPath,
  copied,
  onCopy,
  builderHref,
  parts,
  onClose,
  m,
  previewM,
}: {
  name: string;
  status: PreviewStatus | null;
  statusLabel: string | null;
  loading: boolean;
  /** The public link, only for a form that is published. */
  publicPath: string | null;
  copied: boolean;
  onCopy: () => void;
  builderHref: string;
  /** What the frame hands over (the pager, Restart); null while no form is drawn yet. */
  parts: PreviewBarParts | null;
  onClose?: () => void;
  m: HomeMessages;
  previewM: EditorMessages['preview'];
}) {
  const [open, setOpen] = useState(false);
  // Copy link and Open folded into More: the bar hides them under 20rem (a
  // container query), and the menu, portalled out of the bar, cannot read
  // that query, so it asks the bar's own Copy button when it opens.
  const [folded, setFolded] = useState(false);
  const menuId = useId();
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const copyRef = useRef<HTMLButtonElement | null>(null);

  const toggle = () => {
    if (!open) setFolded(copyRef.current ? getComputedStyle(copyRef.current).display === 'none' : false);
    setOpen((v) => !v);
  };
  const close = () => setOpen(false);
  const choose = (run: () => void) => () => {
    setOpen(false);
    run();
  };
  const copyLabel = copied ? previewM.copied : previewM.copyLink;
  const hasMenu = Boolean(parts || onClose || publicPath);

  // A tap on the form lands in its iframe, where the menu's outside-click
  // listener cannot hear it; the page only sees its own window lose focus.
  useEffect(() => {
    if (!open) return;
    const onBlur = () => {
      if (document.activeElement instanceof HTMLIFrameElement) setOpen(false);
    };
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [open]);

  // The panel sits at the end of <body>, so focus opens on its first button
  // (`autoFocus`), the arrows move between its buttons, and Tab past either
  // end closes it, back on More, instead of wandering off the page.
  const onMenuKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('button, a[href]')];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      items[(at + step + items.length) % items.length]?.focus();
    } else if (e.key === 'Tab' && ((!e.shiftKey && at === items.length - 1) || (e.shiftKey && at === 0))) {
      e.preventDefault();
      setOpen(false);
    }
  };

  // At the end of <body> (`AnchoredMenu`), not under the bar: on iOS Safari
  // the form's iframe paints over anything positioned inside the card, so a
  // panel hung off the bar opened unseen and its taps went to the form.
  const menuItems = (
    <AnchoredMenu
      id={menuId}
      anchorRef={moreRef}
      open={open}
      onClose={close}
      label={m.previewMore}
      role="dialog"
      autoFocus
      onKeyDown={onMenuKey}
      width={240}
      testId="dapti-preview-menu"
      className="flex flex-col gap-0.5 rounded-xl p-1"
    >
      {publicPath && folded ? (
        <>
          <button type="button" onClick={choose(onCopy)} data-testid="dapti-preview-menu-copy-link" className={MENU_ITEM}>
            <i aria-hidden className={`pi ${copied ? 'pi-check' : 'pi-copy'} text-muted-foreground`} style={{ fontSize: 14 }} />
            {copyLabel}
          </button>
          <a href={publicPath} target="_blank" rel="noreferrer" onClick={close} data-testid="dapti-preview-menu-open" className={MENU_ITEM}>
            <i aria-hidden className="pi pi-external-link text-muted-foreground" style={{ fontSize: 14 }} />
            {previewM.openForm}
          </a>
        </>
      ) : null}
      {parts ? (
        <button type="button" onClick={choose(parts.restart)} data-testid="preview-restart" className={MENU_ITEM}>
          <i aria-hidden className="pi pi-replay text-muted-foreground" style={{ fontSize: 14 }} />
          {parts.restartLabel}
        </button>
      ) : null}
      {onClose ? (
        <button type="button" onClick={choose(onClose)} data-testid="dapti-preview-close" className={MENU_ITEM}>
          <i aria-hidden className="pi pi-times text-muted-foreground" style={{ fontSize: 14 }} />
          {m.closePreview}
        </button>
      ) : null}
      {parts ? (
        <p data-testid="preview-inert" className="flex gap-3 border-t border-border px-3 py-2.5 text-xs text-muted-foreground">
          <i aria-hidden className="pi pi-info-circle mt-0.5" style={{ fontSize: 12 }} />
          <span>{parts.inert}</span>
        </p>
      ) : null}
    </AnchoredMenu>
  );

  return (
    <div className="@container/bar relative flex h-12 shrink-0 items-center gap-0.5 border-b border-border pl-3 pr-1" data-testid="dapti-preview-bar">
      {status ? (
        <span
          data-testid="dapti-preview-status"
          data-status={status}
          data-draft={status === 'draft' ? '' : undefined}
          title={statusLabel ?? undefined}
          className="inline-flex shrink-0 items-center"
        >
          <span
            aria-hidden
            className={cn(
              'h-2 w-2 rounded-full',
              status === 'published' && 'bg-signal',
              // A half-filled ring, so a draft is told from published by its
              // shape too, not only by its color (WCAG 1.4.1).
              status === 'draft' && 'border-[1.5px] border-warning bg-[linear-gradient(90deg,var(--color-warning)_50%,transparent_50%)]',
              status === 'unpublished' && 'border-[1.5px] border-muted-foreground',
            )}
          />
          <span className="sr-only">{statusLabel}</span>
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate pl-1 text-sm font-semibold text-foreground" title={name || undefined} data-testid="dapti-preview-name">
        {name}
      </span>
      {loading ? <i aria-hidden className="pi pi-spinner pi-spin shrink-0 text-muted-foreground" style={{ fontSize: 12 }} /> : null}
      <span className="flex shrink-0 items-center">
        {publicPath ? (
          <>
            <button
              type="button"
              ref={copyRef}
              onClick={onCopy}
              title={copyLabel}
              aria-label={copyLabel}
              data-testid="dapti-preview-copy-link"
              className={cn(BAR_ICON, BAR_FOLDED)}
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
              className={cn(BAR_ICON, BAR_FOLDED)}
            >
              <i aria-hidden className="pi pi-external-link" style={{ fontSize: 14 }} />
            </a>
          </>
        ) : null}
        <a href={builderHref} title={m.openInBuilder} data-testid="dapti-open-builder" className={BAR_ICON}>
          <i aria-hidden className="pi pi-pencil" style={{ fontSize: 14 }} />
          <span className="sr-only">{m.openInBuilder}</span>
        </a>
      </span>
      {parts?.pager ? (
        <>
          <span aria-hidden className="mx-0.5 h-5 w-px shrink-0 bg-border" />
          {parts.pager}
        </>
      ) : null}
      {hasMenu ? (
        <button
          ref={moreRef}
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          aria-label={m.previewMore}
          title={m.previewMore}
          data-testid="dapti-preview-more"
          className={BAR_ICON}
        >
          <i aria-hidden className="pi pi-ellipsis-v" style={{ fontSize: 14 }} />
        </button>
      ) : null}
      {menuItems}
    </div>
  );
}
