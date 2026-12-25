'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import type { FormBranding, FormConfig, FormCover, FormEnding, FormLabels, FormLanguage, FormLayout, FormOutcome, FormStep } from '@quill/engine';
import {
  normalizeConfig,
  renameStepKey as engineRenameStepKey,
  setOptionLabel as engineSetOptionLabel,
  renameOptionValue as engineRenameOptionValue,
  createEmptyStep,
  migrateRevealToStep,
  resolveFormLayout,
  screensActive,
  setScreenBoundary,
} from '@quill/engine';
import type { FormSpamProtection, FormTracking } from '@quill/types';
import { formConfigSchema } from '@quill/types';
import { getMessages } from '@quill/shared';
import {
  loadFormVersionAction,
  optionLocksAction,
  saveFormAction,
  type SaveFormResult,
  type StaleConflict,
} from '@/app/admin/actions';
import { sameSavedContent, type SavedContent } from '@/lib/stale-save';
import { useToast } from '@/components/toast';
import { callAction, isTransportError } from '@/lib/call-action';
import { useAutosave } from '@/lib/use-autosave';
import { clearDraftBackup, readDraftBackup, writeDraftBackup } from '@/lib/draft-backup';
import { createDaptiWriteMark, subscribeFormWrites } from '@/lib/form-write-signal';
import { cn } from '@/lib/cn';
import type { AttributionStatus } from '@/lib/admin-api';
import type { ReferralLock } from '@/lib/referral-lock';
import { anchorRevealsLast } from './_components/logic-util';
import {
  moveStep,
  partialAfterScreenMove,
  rejoinUnhidden,
  revealSlot,
  screenList,
  screenOf,
  withScreens,
} from './_components/screen-util';
import { QuestionSpine } from './_components/question-spine';
import { CanvasQuestion, CanvasPage, CanvasScreen } from './_components/canvas-question';
import { QuestionSettings } from './_components/question-settings';
import { invalidateQuestionHubspotCache } from './_components/question-hubspot';
import { renameQuestionMappingAction } from './_components/question-hubspot-actions';
import { TypeGallery } from './_components/type-gallery';
import { LogicMap } from './_components/logic-map';
import { LogicCanvas } from './_components/logic-canvas';
import { LogicDialog } from './_components/logic-dialog';
import { BranchingDialog } from './_components/branching-dialog';
import { ScoringDialog } from './_components/scoring-dialog';
import { OutcomesDialog } from './_components/outcomes-dialog';
import { useIsDesktop } from '@/lib/use-media-query';
import { EmptyState } from './_components/empty-state';
import { DesignPanel } from './_components/design-panel';
import { FlowPanel } from './_components/flow-panel';
import { EndingPanel } from './_components/ending-panel';
import { ConnectPanel } from './_components/connect-panel';
import { PublishButton } from './publish-button';
import { useFormFreshness } from './use-form-freshness';
import { LinkActions } from './link-actions';
import { DevicePreviewModal } from './_components/device-preview-modal';
import {
  DeviceToggle,
  type Tab,
} from './_components/editor-toolbar';
import { stepFromGalleryItem, stepListLabel, type GalleryItem } from './_components/question-types';
import { TEMPLATES } from './_components/templates';
import { getBuilderMessages, tb, type TemplateId } from './_components/builder-messages';
import type { EditorMessages } from './_components/messages';
import { publishFormSave, useCombinedSave } from '@/lib/integrations-save-status';
import { runDestinationWrite } from '@/lib/integrations-save-queue';
import { ConnectTabMark } from './_components/connect-tab-mark';
import './_components/builder.css';
import { ImageUploadContext, type ImageUploadResult } from './_components/rich-description-editor';
import { uploadFormImage } from '@/lib/form-image-upload';
import { REPLAY_READABLE } from '@/lib/replay-privacy';

const AUTOSAVE_MS = 900;

/** What one autosave write carries — always read fresh via `latest`. */
interface EditorSnapshot {
  name: string;
  config: FormConfig;
}

/**
 * Edits the local backup holds that are not on screen. `crash`: offered on
 * load, work from an earlier session that never reached the server.
 * `conflict`: this tab's edits, set aside a moment ago when the person chose
 * the saved version over them.
 */
type Recovery = EditorSnapshot & { kind: 'crash' | 'conflict' };

/** Who wrote the version a conflict or a refresh found, as far as this tab knows. */
type WriterSource = 'dapti' | 'unknown';

/**
 * A version of the form as the server holds it, ready to be put on screen.
 * `locks` and `publicPath` are optional: a revert answers without them.
 */
interface ServerVersion {
  updatedAt: number;
  saved: SavedContent;
  hasDraft: boolean;
  previousPublishedAt: number | null;
  /** Whether the live version has steps (false: never published). Absent: unknown, kept as it was. */
  live?: boolean;
  locks?: Record<string, string[]>;
  publicPath?: string;
}

/** The slug a public path ends with (`/{account}/f/{slug}`), as the API spells it. */
function slugOfPath(path: string): string | undefined {
  const last = path.slice(path.lastIndexOf('/') + 1);
  if (!last) return undefined;
  try {
    return decodeURIComponent(last);
  } catch {
    return undefined;
  }
}

// `results` is deliberately NOT in this list: `parseTab('results')` falls
// through to Build, so a bookmark or an old link lands somewhere real instead
// of dead-ending. Its two panels live behind Logic → Scoring and Logic → Outcomes.
const TAB_IDS: readonly Tab[] = ['build', 'logic', 'connect', 'design'];
/** Unknown/absent `?tab` → build (the default view). */
const parseTab = (value: string | null): Tab =>
  TAB_IDS.includes(value as Tab) ? (value as Tab) : 'build';

/**
 * A stored config as the builder edits it. The builder has ONE reveal model: a
 * `reveal` step in the list. A form authored under the old form-level reveal
 * (Design-tab copy + a draggable position marker) is folded into that shape the
 * moment it opens, so the two ways to author one screen never coexist on
 * screen. Vertical: a reveal card mid-list promises an interstitial the
 * one-page form never plays there, so it is folded to the end (identity
 * preserving when nothing moves, so an already-anchored form does not start
 * dirty). Used on load and when a revert puts another version on screen.
 */
function openConfig(stored: FormConfig): FormConfig {
  const migrated = migrateRevealToStep(stored);
  if (resolveFormLayout(migrated) !== 'vertical') return withScreens(migrated);
  const anchored = anchorRevealsLast(migrated.steps);
  return withScreens(anchored === migrated.steps ? migrated : { ...migrated, steps: anchored });
}

/**
 * Re-anchor a 1-based flow marker position (`partialSubmitAfterStep`) after a
 * step is DELETED, keeping it attached to the step it
 * sits AFTER: a delete ABOVE the anchor shifts it up one; deleting the anchor
 * itself re-attaches to the previous step (clearing when it was the first);
 * deletes BELOW never move it. Absent/out-of-range positions pass through.
 */
function reanchorAfterDelete(
  pos: number | undefined,
  deletedIndex: number,
  prevLen: number,
): number | undefined {
  if (pos == null || pos < 1 || pos > prevLen) return pos;
  if (deletedIndex < pos - 1) return pos - 1;
  if (deletedIndex === pos - 1) return pos > 1 ? pos - 1 : undefined;
  return pos;
}

/**
 * Re-anchor a 1-based flow marker position after a REORDER: resolve the step it
 * was anchored after in the OLD order, then point at that step's NEW index so
 * the marker follows its anchor question. Absent/out-of-range positions pass
 * through unchanged.
 */
function reanchorAfterReorder(
  pos: number | undefined,
  oldSteps: FormStep[],
  newSteps: FormStep[],
): number | undefined {
  if (pos == null || pos < 1 || pos > oldSteps.length) return pos;
  const anchorKey = oldSteps[pos - 1]?.key;
  const anchored = newSteps.findIndex((s) => s.key === anchorKey);
  return anchored >= 0 ? anchored + 1 : pos;
}

/**
 * The redesigned builder shell: Build (spine · WYSIWYG canvas · settings),
 * Logic (editable map), Results (scoring + ranges), Design (cover + branding),
 * with debounced autosave and a Publish primary action. The guided empty state
 * (templates + scratch) shows until the form has questions.
 */
export function FormEditor({
  id,
  initialName,
  initialConfig,
  publicPath: initialPublicPath,
  locale,
  m,
  initialHasDraft = false,
  initialPreviousPublishedAt = null,
  initialLive = true,
  updatedAt,
  lockedValues = {},
  uploads,
  captcha,
  showAttribution: showAttributionInitial = true,
  attribution = null,
}: {
  id: string;
  initialName: string;
  initialConfig: FormConfig;
  publicPath: string;
  locale: string;
  m: EditorMessages;
  /** Whether the form already had an unpublished draft when the page loaded. */
  initialHasDraft?: boolean;
  /** When the version a revert would bring back went live; null = nothing to revert to. */
  initialPreviousPublishedAt?: number | null;
  /**
   * Whether the LIVE version has steps when the page loaded. False: the form
   * was never published, so its link only says so, and the sharing controls
   * say it too until a publish makes it live.
   */
  initialLive?: boolean;
  /** Server row's last-write stamp — gates the crash-recovery offer. */
  updatedAt?: number;
  /**
   * Option values a label edit must leave alone, by step key: everything a
   * published config already carries, plus everything a HubSpot value map
   * points at. See `lockedOptionValues`.
   */
  lockedValues?: Record<string, string[]>;
  /**
   * What this deployment can do with file answers. Absent or disabled hides the
   * file question from the gallery: offering an author a question the server
   * would refuse to accept an answer to is worse than not offering it.
   */
  uploads?: { enabled: boolean; maxFileMb: number; imageMaxMb?: number };
  /**
   * Whether this deployment can run spam protection's human check. Absent or
   * unavailable disables the switch in Connect and describes partials exactly
   * as before: the API holds nothing where it cannot check anything.
   */
  captcha?: { available: boolean };
  /**
   * Whether this workspace's forms carry the "Made with dForms" attribution
   * (`/v1/me` `attribution.showing`, the API's answer). False disables the
   * badge size in Design and drops the badge from both previews, so the
   * builder shows what the public form will. Absent = true.
   */
  showAttribution?: boolean;
  /**
   * The workspace attribution switch, for the Design panel's "Off" option (the
   * same setting as Brand kit). Null when the deployment draws no attribution
   * or the read failed: the panel then offers the size alone.
   */
  attribution?: {
    initial: AttributionStatus;
    canEdit: boolean;
    daptaAiUrl: string | null;
    /** The owner's referral progress while the program is on (`referralLockOf`). */
    referral?: ReferralLock | null;
  } | null;
}) {
  const bm = getBuilderMessages(locale);
  // The switch's live state: turning it off from Design updates both previews
  // at once, without a reload, because they read `showAttribution` from here.
  const [attributionStatus, setAttributionStatus] = useState<AttributionStatus | null>(
    attribution?.initial ?? null,
  );
  const showAttribution = attributionStatus ? attributionStatus.showing : showAttributionInitial;
  /** The publish copy, for the badge this component now draws (Publish itself reads its own). */
  const publishM = getMessages(locale).admin.publish;
  const searchParams = useSearchParams();
  const [name, setName] = useState(initialName);
  /**
   * The form's public path, as STATE rather than the prop it arrives as.
   *
   * The slug in it is editable now (see `LinkActions`), and everything the
   * builder derives from this path is a client component holding it in props:
   * the topbar's Copy link / Embed / Open form, the design panel's preview, the
   * prefill example URL in question settings. A server `revalidatePath` cannot
   * reach any of them mid-session, so a rename would leave all four pointing at
   * a URL that now only 308-redirects, starting with the Copy button the person
   * is most likely to press next.
   */
  const [publicPath, setPublicPath] = useState(initialPublicPath);
  /** Whether the live version has steps: false until the first publish of a form never published. */
  const [live, setLive] = useState(initialLive);
  /**
   * Locked option values, as STATE rather than the prop they arrive as: a step
   * key can be renamed in this session and the locks are filed under it.
   * Publishing from here does not add to them on purpose - the values the
   * author just published are the ones they were editing a moment ago, and
   * freezing them mid-session would be a rule that appears out of nowhere. The
   * next load reads the published config and locks them properly.
   */
  const [locks, setLocks] = useState(lockedValues);
  // Folded into the builder's shape on open (see `openConfig`).
  const [config, setConfig] = useState<FormConfig>(() => openConfig(initialConfig));
  // Deep-linkable tabs: `?tab=connect` selects the tab on load…
  const [tab, setTabState] = useState<Tab>(() => parseTab(searchParams.get('tab')));
  // …and switching syncs the URL shallowly (no navigation, no RSC refetch).

  /** Union in locks read off the LIVE config. Never replaces: see `setTab`. */
  const mergeLocks = useCallback((next: Record<string, string[]>) => {
    setLocks((prev) => {
      const merged: Record<string, string[]> = { ...prev };
      for (const [key, values] of Object.entries(next)) {
        merged[key] = [...new Set([...(merged[key] ?? []), ...values])];
      }
      return merged;
    });
  }, []);
  /** Union in the locks the server reads off the LIVE config now (see `setTab`). */
  const refreshLocks = useCallback(() => {
    void callAction(() => optionLocksAction(id)).then((res) => {
      if (isTransportError(res) || !res.ok) return;
      mergeLocks(res.locks);
    });
  }, [id, mergeLocks]);

  const setTab = useCallback(
    (next: Tab) => {
      // Mappings can change inside Connect — drop the Build settings panel's
      // cached HubSpot data so it refetches fresh on the next Build activation.
      if (next === 'connect') invalidateQuestionHubspotCache(id);
      // …and a mapping saved in there locks the option values it points at, on
      // the LIVE config, which this editor's draft autosave never reads. Pick
      // those up on the way back rather than letting a label edit move a value
      // the CRM is now keyed by. Unioned, never replaced: a failed read leaves
      // the set alone, and a step key renamed earlier in this session keeps the
      // entry that was re-filed under its new name.
      if (next === 'build') refreshLocks();
      setTabState(next);
      const url = new URL(window.location.href);
      if (next === 'build') url.searchParams.delete('tab');
      else url.searchParams.set('tab', next);
      window.history.replaceState(null, '', url);
    },
    [id, refreshLocks],
  );
  const [selected, setSelected] = useState<number | null>(initialConfig.steps.length ? 0 : null);
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  /** Which step's logic dialog the Logic canvas has open, if any. */
  const [logicStep, setLogicStep] = useState<number | null>(null);
  /** Which FORM-WIDE logic dialog the Logic toolbar has open, if any. */
  const [logicView, setLogicView] = useState<'branching' | 'scoring' | 'outcomes' | null>(null);
  const isDesktop = useIsDesktop();
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  /** Whether the Publish control has changes waiting; drives the badge beside the name. */
  const [unpublished, setUnpublished] = useState(initialHasDraft);
  /**
   * What the Publish control starts from. It reads its draft state from props
   * once, so when the editor puts another server version on screen it is
   * remounted (`key`) with that version's draft state, and counts only the
   * saves made after it (`saveBase`).
   */
  const [publishSeed, setPublishSeed] = useState({
    key: 0,
    hasDraft: initialHasDraft,
    previousPublishedAt: initialPreviousPublishedAt,
    saveBase: 0,
  });
  const saveBaseRef = useRef(0);
  const [focusCanvas, setFocusCanvas] = useState(0);
  const [saveCount, setSaveCount] = useState(0);
  // Same count, readable synchronously by Publish right after it awaits the
  // flush (the state value it rendered with is one save behind by then).
  const saveCountRef = useRef(0);
  // Freshest name/config for save/flush/backup paths (no stale closures).
  const latest = useRef<EditorSnapshot>({ name, config });
  const toast = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;

  useEffect(() => {
    latest.current = { name, config };
  }, [name, config]);

  // --- Optimistic lock ---------------------------------------------------------
  // The row's `updated_at` as this editor last saw it: loaded with the page,
  // then taken from every write that landed. Every save and the publish carry
  // it, and the server refuses a write whose stamp is behind (409 STALE). Two
  // editors on one form used to be last-writer-wins with no warning.
  const stampRef = useRef<number | undefined>(updatedAt);
  // What this editor last got the server to hold, to tell a moved stamp
  // (own slug rename, CRM mapping save) from someone else's content edit.
  // Always the server's OWN canonical copy (the row as loaded, then each
  // write's response), never the bytes this editor sent: the API parses what
  // it stores, and a comparison against our pre-parse snapshot would read its
  // added defaults as someone else's edit.
  const lastSavedRef = useRef<SavedContent>({ name: initialName, config: initialConfig });
  /**
   * A refused save whose server content differs from ours: the person decides.
   * `source` is `dapti` when Dapti, in another tab of this browser, just wrote
   * this form (`form-write-signal`); anything else is `unknown` and the copy
   * stays generic.
   */
  const [conflict, setConflict] = useState<{ updatedAt: number | null; source: WriterSource } | null>(null);
  /** Dapti's recent writes to this form, as the chat announced them. */
  const daptiMark = useRef(createDaptiWriteMark());
  const writer = (): WriterSource => (daptiMark.current.active(Date.now()) ? 'dapti' : 'unknown');
  /** "See saved version" is reading the form. */
  const [loadingSaved, setLoadingSaved] = useState(false);

  /**
   * One guarded write, with the one resolution that needs no human: a 409
   * whose server content is exactly what we last saved means only the stamp
   * moved, so adopt it and go again. Anything else comes back as a conflict
   * for the autosave controller (status, no retry) and the banner.
   */
  async function guardedSave(body: { name: string; config: FormConfig }): Promise<SaveFormResult> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await callAction(() => saveFormAction(id, body, stampRef.current));
      if (isTransportError(res)) return res;
      if (res.ok) {
        stampRef.current = res.updatedAt;
        lastSavedRef.current = res.saved;
        setConflict(null);
        return res;
      }
      if (!('conflict' in res)) return res;
      if (attempt === 0 && sameSavedContent(res.current, lastSavedRef.current) && res.updatedAt != null) {
        stampRef.current = res.updatedAt;
        continue;
      }
      setConflict({ updatedAt: res.updatedAt, source: writer() });
      return res;
    }
    // Unreachable: the loop returns on every path; TypeScript wants a tail.
    return { ok: false, message: 'save failed' };
  }
  /** Same resolution for the publish button, which runs its own action. */
  function resolveStale(res: StaleConflict): 'retry' | 'stop' {
    if (sameSavedContent(res.current, lastSavedRef.current) && res.updatedAt != null) {
      stampRef.current = res.updatedAt;
      return 'retry';
    }
    setConflict({ updatedAt: res.updatedAt, source: writer() });
    return 'stop';
  }
  /**
   * The ONE path that puts a server version on screen: the version's stamp
   * and content become what this editor last saw, name and config are opened
   * as on load, the selected question is kept by key (clamped when it is
   * gone), locks and the public path follow, the conflict closes and the
   * autosave is told the screen matches the server.
   *
   * `revert`: the Publish control ran the revert and already knows its own
   * draft state, so it is left mounted. Any other reason (`conflict`: "See
   * saved version"; `refresh`: a clean builder found a newer version) remounts
   * it with the version's draft state, which also sets the "Unpublished
   * changes" badge.
   */
  function adoptServerVersion(view: ServerVersion, reason: 'conflict' | 'refresh' | 'revert') {
    stampRef.current = view.updatedAt;
    lastSavedRef.current = view.saved;
    if (view.locks) mergeLocks(view.locks);
    else refreshLocks();
    if (view.publicPath) setPublicPath(view.publicPath);
    if (view.live !== undefined) setLive(view.live);
    const stored = view.saved.config as FormConfig;
    const opened = openConfig(stored);
    const before = latest.current.config.steps;
    setName(view.saved.name);
    setConfig(opened);
    setSelected((prev) => {
      if (!opened.steps.length) return null;
      const key = prev != null ? before[prev]?.key : undefined;
      const same = key != null ? opened.steps.findIndex((s) => s.key === key) : -1;
      if (same >= 0) return same;
      return Math.min(Math.max(prev ?? 0, 0), opened.steps.length - 1);
    });
    setConflict(null);
    if (reason !== 'revert') reseedPublish(view);
    autosave.markClean();
    // A legacy shape folded in on open still has to be saved, as on load.
    if (opened !== stored) autosave.markDirty();
  }
  /**
   * Remount the Publish control with a server version's draft state, counting
   * only the saves made after it. Also sets the "Unpublished changes" badge.
   */
  function reseedPublish(view: Pick<ServerVersion, 'hasDraft' | 'previousPublishedAt'>) {
    saveBaseRef.current = saveCountRef.current;
    setPublishSeed((seed) => ({
      key: seed.key + 1,
      hasDraft: view.hasDraft,
      previousPublishedAt: view.previousPublishedAt,
      saveBase: saveCountRef.current,
    }));
    setUnpublished(view.hasDraft);
  }
  /**
   * "See saved version": set this tab's edits aside (into the local backup,
   * so they survive a reload too), read the form and put it on screen in
   * place. No reload: a reload while the edits are unsaved asks "Leave
   * site?" and, cancelled, did nothing at all. A failed read changes nothing.
   */
  async function seeSavedVersion() {
    if (loadingSaved) return;
    const mine: EditorSnapshot = { name: latest.current.name, config: latest.current.config };
    writeDraftBackup(id, mine.name, mine.config);
    setLoadingSaved(true);
    try {
      const res = await callAction(() => loadFormVersionAction(id, slugOfPath(publicPath)));
      if (isTransportError(res) || !res.ok) {
        toastRef.current.error(bm.shell.conflictLoadFailed);
        return;
      }
      adoptServerVersion(res, 'conflict');
      setRecovery({ ...mine, kind: 'conflict' });
    } finally {
      setLoadingSaved(false);
    }
  }
  /**
   * A revert landed. It moved the row's stamp, so adopt it. With a draft
   * pending, the editor shows that draft and the revert did not touch it, so
   * nothing on screen changes. Without one, the editor shows the LIVE config,
   * which is now the reverted version: put it on screen, or the next edit
   * would save the version just taken down as a fresh draft. The values it
   * made live are locked like any published value.
   */
  function onReverted(res: {
    updatedAt: number;
    saved: SavedContent;
    hasDraft: boolean;
    previousPublishedAt: number | null;
    live: boolean;
  }) {
    setLive(res.live);
    if (res.hasDraft) {
      stampRef.current = res.updatedAt;
      lastSavedRef.current = res.saved;
      refreshLocks();
      return;
    }
    adoptServerVersion(res, 'revert');
    setRecovery(null);
  }
  /** "Keep mine": take the newer stamp and let the next save overwrite. */
  function overwriteConflict() {
    if (conflict?.updatedAt != null) stampRef.current = conflict.updatedAt;
    setConflict(null);
    autosave.markDirty();
  }

  // --- Autosave (each successful save stores an unpublished draft) -----------
  // The debounce/serialize/retry machinery lives in `useAutosave` (shared with
  // the integrations editor). What this component owes it: the freshest
  // snapshot, the zod pre-validation gate, the server write (transport-safe via
  // `callAction` — a rejected invocation is a retryable value, never a stuck
  // "Saving…"), the same-origin keepalive flush for hard tab closes, and a
  // localStorage backup so even a lost tab can offer its work back on reopen.
  const autosave = useAutosave<EditorSnapshot>({
    getSnapshot: () => latest.current,
    validate: useCallback((s: EditorSnapshot) => {
      const parsed = formConfigSchema.safeParse(normalizeConfig(s.config));
      if (parsed.success) return { ok: true as const };
      const issue = parsed.error.issues[0];
      const field = issue?.path.join('.') || 'config';
      return {
        ok: false as const,
        reason: `${field}: ${issue?.message ?? 'invalid value'}`,
      };
    }, []),
    save: (s) => guardedSave({ name: s.name, config: normalizeConfig(s.config) }),
    beacon: (s) => {
      try {
        void fetch(`/admin/forms/${id}/flush`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            kind: 'config',
            name: s.name,
            config: normalizeConfig(s.config),
            expectedUpdatedAt: stampRef.current,
          }),
          keepalive: true,
        });
      } catch {
        /* best-effort on the unload path — the localStorage backup remains */
      }
    },
    backup: {
      write: (s) => writeDraftBackup(id, s.name, s.config),
      clear: () => clearDraftBackup(id),
    },
    onFailure: (message, kind) => {
      console.error('[forms] autosave failed:', message);
      // A conflict has its own banner with the two ways out; a toast on top
      // of it would only say the same thing louder.
      if (kind === 'conflict') return;
      toastRef.current.error(
        kind === 'transport' ? m.saveOffline : tb(m.saveErrorReason, { reason: message }),
      );
    },
    onSaved: () => {
      saveCountRef.current += 1;
      setSaveCount(saveCountRef.current);
    },
    // `migrateRevealToStep` returns the SAME object when there was nothing
    // legacy to fold in, so an identity check is an exact "did we migrate?" —
    // start dirty in that case and the first autosave persists the new shape.
    initiallyDirty: config !== initialConfig,
    debounceMs: AUTOSAVE_MS,
  });
  // The topbar speaks for BOTH saves: the form's, and the Connect tab's
  // integrations (a separate autosave). Whichever is worse wins, so it never
  // says "Saved" while the integrations failed to save.
  //
  // Both saves feed ONE store snapshot, which the topbar and the Connect tab's
  // save pill both render, so in any render they show the same state.
  useEffect(() => {
    publishFormSave(id, { status: autosave.status, detail: autosave.detail });
  }, [id, autosave.status, autosave.detail]);
  // --- Freshness: notice a change made somewhere else -----------------------
  // Another tab, a teammate or Dapti can change this form while it is open.
  // The builder reads it again on focus, on the tab becoming visible and every
  // 30 s while visible (`useFormFreshness`). Clean: the new version goes on
  // screen in place, with a toast. Unsaved edits: the conflict banner shows
  // now, before more typing goes into a version the server will refuse. Only
  // the stamp moved (this tab's own slug rename or Connect mapping): taken
  // quietly. Skipped while a save is in flight or a conflict is already open;
  // `error` (edits stuck, for example invalid) still checks, as dirty.
  const conflictRef = useRef(conflict);
  conflictRef.current = conflict;
  const loadingSavedRef = useRef(loadingSaved);
  loadingSavedRef.current = loadingSaved;
  const unpublishedRef = useRef(unpublished);
  unpublishedRef.current = unpublished;
  const publishSeedRef = useRef(publishSeed);
  publishSeedRef.current = publishSeed;
  const publicPathRef = useRef(publicPath);
  publicPathRef.current = publicPath;
  const freshness = useFormFreshness({
    read: async () => {
      const res = await callAction(() => loadFormVersionAction(id, slugOfPath(publicPathRef.current)));
      return isTransportError(res) || !res.ok ? null : res;
    },
    getLocal: () => ({
      stamp: stampRef.current,
      lastSaved: lastSavedRef.current,
      dirty: autosave.getStatus() !== 'saved',
    }),
    canCheck: () => {
      const s = autosave.getStatus();
      return (s === 'saved' || s === 'error') && !conflictRef.current && !loadingSavedRef.current;
    },
    onDecision: (decision, view) => {
      if (decision === 'load') {
        const dapti = writer() === 'dapti';
        adoptServerVersion(view, 'refresh');
        toastRef.current.toast(dapti ? bm.shell.freshLoadedDapti : bm.shell.freshLoaded, 'info');
        return;
      }
      if (decision === 'conflict') {
        setConflict({ updatedAt: view.updatedAt, source: writer() });
        return;
      }
      // adopt-stamp: same content, so nothing on screen moves. The stamp,
      // the server's canonical copy, a moved slug, locks a publish elsewhere
      // added and the Publish control's draft state follow quietly.
      stampRef.current = view.updatedAt;
      lastSavedRef.current = view.saved;
      if (view.publicPath) setPublicPath(view.publicPath);
      mergeLocks(view.locks);
      if (
        view.hasDraft !== unpublishedRef.current ||
        view.previousPublishedAt !== publishSeedRef.current.previousPublishedAt
      ) {
        reseedPublish(view);
      }
    },
  });
  // Dapti in another tab of this browser announces each write to this form:
  // check at once, and call what the check finds Dapti's. A signal that
  // reaches a hidden tab holds until the tab shows again (the check waits
  // for that too). `checkNow` is stable.
  const { checkNow } = freshness;
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'hidden') daptiMark.current.seen(Date.now());
    };
    document.addEventListener('visibilitychange', onVisible);
    const stop = subscribeFormWrites(id, () => {
      daptiMark.current.note(Date.now(), document.visibilityState !== 'hidden');
      void checkNow();
    });
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      stop();
    };
  }, [id, checkNow]);
  const shownSave = useCombinedSave(id);
  const status = shownSave.status;
  const statusDetailText = shownSave.detail;

  // --- Crash recovery: work the backup caught that never reached the server --
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  useEffect(() => {
    const b = readDraftBackup(id);
    if (!b) return;
    // Only offer a backup that is NEWER than the server row, parses, and
    // actually differs from what the server already has — else drop it quietly.
    const stale = updatedAt != null && b.ts <= updatedAt;
    const unchanged =
      b.name === initialName && JSON.stringify(b.config) === JSON.stringify(initialConfig);
    if (stale || unchanged || !formConfigSchema.safeParse(b.config).success) {
      clearDraftBackup(id);
      return;
    }
    // Restore the RAW stored config (not the zod output): parsing only gates
    // validity — stripping unknown-but-additive keys here would lose data.
    setRecovery({ name: b.name, config: b.config as FormConfig, kind: 'crash' });
    // Mount-only: the backup verdict is about the page load, not later edits.
  }, []);
  function restoreRecovery() {
    if (!recovery) return;
    setName(recovery.name);
    // Canonical like every other change (#200): a backup never skips it.
    setConfig(withScreens(recovery.config));
    setSelected(recovery.config.steps.length ? 0 : null);
    setRecovery(null);
    autosave.markDirty(); // the restored work goes straight into the save loop
  }
  function discardRecovery() {
    clearDraftBackup(id);
    setRecovery(null);
  }

  function mutate(updater: (c: FormConfig) => FormConfig) {
    // Every edit that can break a screen (add, delete, reorder, a type change,
    // the hidden switch, the layout) goes through here, so one pass covers them.
    setConfig((c) => withScreens(updater(c)));
    // A fresh edit outdates the crash backup — restoring it now would clobber
    // what was just typed, so the offer leaves with the first real edit.
    setRecovery(null);
    autosave.markDirty();
  }
  function rename(next: string) {
    setName(next);
    setRecovery(null);
    autosave.markDirty();
  }

  // --- Step operations ------------------------------------------------------
  function patchStep(index: number, patch: Partial<FormStep>) {
    // A question shown again goes back into the screen around it (hidden, it
    // was transparent and lost its place), or right after it when it can never
    // share one; the partial point and the selection follow it by key.
    const shownAgain = 'hidden' in patch && !patch.hidden && !!config.steps[index]?.hidden;
    mutate((c) => {
      const steps = c.steps.map((s, i) => (i === index ? { ...s, ...patch } : s));
      if (!shownAgain) return { ...c, steps };
      const placed = rejoinUnhidden(steps, index);
      return {
        ...c,
        steps: placed,
        partialSubmitAfterStep: reanchorAfterReorder(c.partialSubmitAfterStep, steps, placed),
      };
    });
    if (shownAgain) {
      const key = config.steps[index]?.key;
      const placed = rejoinUnhidden(
        config.steps.map((s, i) => (i === index ? { ...s, ...patch } : s)),
        index,
      );
      const at = placed.findIndex((s) => s.key === key);
      if (at >= 0 && at !== index) setSelected(at);
    }
  }
  /**
   * Join step `index` to the screen of the question above it, or start a new
   * screen at it (#200). The spine's boundary toggle and the settings switch
   * both land here; a boundary that cannot change leaves the config alone.
   */
  function joinScreen(index: number, joined: boolean) {
    mutate((c) => setScreenBoundary(c, index, joined));
  }
  /**
   * Write an option's label, letting its VALUE follow unless the value is the
   * author's or already out in the world.
   *
   * A dedicated operation rather than another `patchStep({ options })`, because
   * the value is referenced from OUTSIDE the step that owns it (conditions on
   * other steps, outcome overrides), so a step-scoped patch cannot carry the
   * pointers. Both editing surfaces route through here so they cannot disagree
   * about when the value moves - and that disagreement is the bug: the settings
   * panel has always kept the value in step and the canvas never did, which is
   * how forms end up reading properly on screen and storing `option_1`.
   */
  function setOptionLabel(stepIndex: number, optionIndex: number, label: string) {
    const stepKey = config.steps[stepIndex]?.key;
    if (!stepKey) return;
    const locked = new Set(locks[stepKey] ?? []);
    mutate((c) => engineSetOptionLabel(c, stepKey, optionIndex, label, locked));
  }
  /**
   * Rewrite an option's stored value by hand (the Advanced disclosure).
   *
   * Goes through the same engine rename as a label-driven one, so a value the
   * author moves themselves carries its conditions, jumps, variant keys and
   * outcome overrides exactly as one that moved on its own. The panel commits
   * this on blur rather than per keystroke and refuses a collision before
   * calling, so each call here is a whole, valid new name.
   */
  function setOptionValue(stepIndex: number, optionIndex: number, value: string) {
    const step = config.steps[stepIndex];
    const current = step?.options?.[optionIndex];
    if (!step || !current) return;
    // The lock is enforced HERE, not only by the field's `readOnly`. A readonly
    // input still fires `blur`, so a stored value carrying a comma or stray
    // whitespace would sanitize to something different and rename itself the
    // moment somebody tabbed through it - a write on the one path the UI
    // promises is frozen. The attribute is the affordance; this is the rule.
    if ((locks[step.key] ?? []).includes(current.value)) return;
    mutate((c) => engineRenameOptionValue(c, step.key, optionIndex, value));
  }
  /**
   * Rename a step's answer key (V5-A10). The engine's `renameStepKey` moves every
   * in-config pointer (conditions, goto targets, variant sources, override rules,
   * `[key]` tokens). HubSpot field mappings are stored OUTSIDE this config and
   * written through their own endpoint, so they are migrated separately — without
   * that second call a rename would silently unmap the question from the CRM.
   */
  function renameStepKey(index: number, nextKey: string) {
    const current = config.steps[index];
    if (!current) return;
    const oldKey = current.key;
    // `renameStepKey` returns the config UNCHANGED when it refuses - a key
    // already taken, a collision with a `name` step's subfield keys, a missing
    // step. Identity is how that refusal is detectable, and everything below
    // must not run on one: re-keying the locks after a refused rename would file
    // them under a key no step has, quietly freeing this step's published
    // values, and the CRM call would move a mapping the config did not move.
    const renamed = engineRenameStepKey(config, oldKey, nextKey);
    if (renamed === config) return;
    mutate(() => renamed);
    // The locks are filed BY step key, so the key moving would strand them and
    // this step's published values would quietly become editable again.
    setLocks((prev) => {
      const held = prev[oldKey];
      if (!held) return prev;
      const { [oldKey]: _moved, ...rest } = prev;
      return { ...rest, [nextKey]: held };
    });
    void runDestinationWrite(id, () => callAction(() => renameQuestionMappingAction(id, oldKey, nextKey))).then((res) => {
      if (isTransportError(res) || (!res.ok && res.code === 'error')) {
        // The config rename already applied and autosaved; only the CRM mapping
        // is behind. Say so rather than implying the whole rename failed.
        toastRef.current.error(m.behavior.fieldKeyMappingFailed);
      }
    });
  }
  function addFromGallery(item: GalleryItem) {
    mutate((c) => {
      const step = stepFromGalleryItem(item, new Set(c.steps.map((s) => s.key)), c.language);
      // Vertical: reveals are anchored last, so a new QUESTION lands before
      // them — appending blindly would file it after the end-reveal, i.e.
      // "after the results screen", a position that does not exist.
      const appended = [...c.steps, step];
      const steps = resolveFormLayout(c) === 'vertical' ? anchorRevealsLast(appended) : appended;
      setSelected(steps.findIndex((s) => s.key === step.key));
      return {
        ...c,
        steps,
        partialSubmitAfterStep: reanchorAfterReorder(c.partialSubmitAfterStep, appended, steps),
      };
    });
    setGalleryOpen(false);
    setTab('build');
    setFocusCanvas((n) => n + 1);
  }
  function deleteStep(index: number) {
    mutate((c) => {
      const steps = c.steps.filter((_, i) => i !== index);
      // Keep the partial-submit marker anchored to the step it fires AFTER.
      return {
        ...c,
        steps,
        partialSubmitAfterStep: reanchorAfterDelete(
          c.partialSubmitAfterStep,
          index,
          c.steps.length,
        ),
      };
    });
    setSelected((sel) => {
      const nextLen = config.steps.length - 1;
      if (sel == null || nextLen === 0) return null;
      if (sel === index) return Math.max(0, index - 1);
      return sel > index ? sel - 1 : sel;
    });
  }
  function reorderSteps(from: number, to: number) {
    // Compute the final order OUTSIDE the updater so selection can follow the
    // selected step BY KEY — on vertical the anchor pass may move more than the
    // dragged card (a reveal dropped mid-list snaps back to the end).
    const before = config.steps;
    if (!before[from]) return;
    // A question dragged between two of a screen joins it, one dragged within
    // its screen stays, and anywhere else it leaves (#200). On one page too:
    // the screens are not shown there, but they come back on slides.
    const placed = moveStep(before, from, to);
    const after = layout === 'vertical' ? anchorRevealsLast(placed) : placed;
    const selectedKey = selected != null ? before[selected]?.key : undefined;
    const movedKey = before[from]!.key;
    mutate((c) => ({
      ...c,
      steps: after,
      // Keep the partial-submit marker attached to the step it fires AFTER,
      // or, on a screen, to the screen (#200).
      partialSubmitAfterStep:
        (layout === 'vertical' ? null : partialAfterScreenMove(c.partialSubmitAfterStep, c.steps, after, movedKey)) ??
        reanchorAfterReorder(c.partialSubmitAfterStep, c.steps, after),
    }));
    if (selectedKey != null) {
      const next = after.findIndex((s) => s.key === selectedKey);
      setSelected(next >= 0 ? next : null);
    }
  }
  function applyTemplate(tid: TemplateId) {
    const cfg = TEMPLATES[tid];
    // Preserve a name the user already typed; only fall back to the template's
    // name when the field is still blank (V4-11 — templates swap config, not name).
    setName((n) => (n.trim() ? n : bm.empty.templates[tid].name));
    setConfig(cfg);
    setSelected(0);
    setTab('build');
    autosave.markDirty();
  }

  // Public title (V7): what the tab/OG/cover show. Empty clears back to `name`.
  const setTitle = (title: string) => mutate((c) => ({ ...c, title: title.trim() ? title : null }));
  // Form language (null = Auto) and the form-level button copy.
  const setLanguage = (language: FormLanguage | null) => mutate((c) => ({ ...c, language }));
  const patchLabels = (patch: Partial<FormLabels>) =>
    mutate((c) => ({ ...c, labels: { ...c.labels, ...patch } }));
  const patchCover = (patch: Partial<FormCover>) =>
    mutate((c) => ({ ...c, cover: { ...c.cover, ...patch } }));
  const patchBranding = (patch: Partial<FormBranding>) =>
    mutate((c) => ({ ...c, branding: { ...c.branding, ...patch } }));
  const setScoring = (enabled: boolean) => mutate((c) => ({ ...c, scoring: { enabled } }));
  const setOutcomes = (outcomes: FormOutcome[]) => mutate((c) => ({ ...c, outcomes }));
  /**
   * The per-question "Show reveal screen after" switch. A reveal is a STEP now,
   * so this inserts (or removes) a real reveal card immediately after `index`
   * rather than moving a form-level marker — the switch and the question list
   * describe the same thing, and the new card is editable like any other.
   */
  function setRevealAfter(index: number, on: boolean) {
    mutate((c) => {
      // On a screen of several questions it plays after the SCREEN (#200).
      const at = revealSlot(c, index);
      const next = c.steps[at];
      const isReveal = next?.type === 'reveal';
      if (on === isReveal) return c;
      if (on) {
        const step = createEmptyStep('reveal', new Set(c.steps.map((s) => s.key)));
        return {
          ...c,
          steps: [...c.steps.slice(0, at), step, ...c.steps.slice(at)],
          // A marker anchored BELOW the insertion point shifts down one.
          partialSubmitAfterStep:
            c.partialSubmitAfterStep != null && c.partialSubmitAfterStep > at
              ? c.partialSubmitAfterStep + 1
              : c.partialSubmitAfterStep,
        };
      }
      return {
        ...c,
        steps: c.steps.filter((_, i) => i !== at),
        partialSubmitAfterStep: reanchorAfterDelete(c.partialSubmitAfterStep, at, c.steps.length),
      };
    });
  }
  /** Form-level ending copy/redirect — the defaults score ranges override (V5-B1). */
  const patchEnding = (patch: Partial<FormEnding>) =>
    mutate((c) => ({ ...c, ending: { ...c.ending, ...patch } }));
  const setPartialSubmitAfterStep = (afterStep: number | undefined) =>
    mutate((c) => ({ ...c, partialSubmitAfterStep: afterStep }));
  // `tracking` is additive config the engine type omits; the autosave/publish
  // flow round-trips it (normalizeConfig passes unknown top-level keys through).
  const setTracking = (tracking: FormTracking | undefined) =>
    mutate((c) => ({ ...c, tracking }) as FormConfig);
  // `spamProtection` rides the same draft as `tracking`; undefined removes the
  // key, so a form switched on and back off keeps the legacy config shape.
  const setSpamProtection = (spamProtection: FormSpamProtection | undefined) =>
    mutate((c) => ({ ...c, spamProtection }) as FormConfig);
  const captchaAvailable = captcha?.available === true;
  // Partials are held only where the check runs; the spine's popover says so.
  const partialsHeld =
    captchaAvailable &&
    (config as FormConfig & { spamProtection?: FormSpamProtection | null }).spamProtection?.captcha === true;
  // Layout is switchable at any time: the config is identical either way, the
  // renderers just present it differently — nothing is lost by toggling.
  // 'slides' is stored as ABSENT so a slides form keeps the exact config shape
  // every pre-layout form has. Switching TO vertical folds any mid-list reveal
  // to the end, where that layout actually plays it.
  const setLayout = (next: FormLayout) =>
    mutate((c) => ({
      ...c,
      layout: next === 'slides' ? undefined : next,
      steps: next === 'vertical' ? anchorRevealsLast(c.steps) : c.steps,
      partialSubmitAfterStep:
        next === 'vertical'
          ? reanchorAfterReorder(c.partialSubmitAfterStep, c.steps, anchorRevealsLast(c.steps))
          : c.partialSubmitAfterStep,
    }));
  /**
   * The vertical layout's ONE reveal, controlled from Design: ON appends a
   * reveal card at the end (edit its copy by selecting it), OFF removes every
   * reveal card. Per-question "reveal after" switches don't exist on vertical —
   * position is meaningless when the reveal always plays after Submit.
   */
  const hasReveal = config.steps.some((s) => s.type === 'reveal');
  function setEndReveal(on: boolean) {
    const keepLen = config.steps.filter((s) => s.type !== 'reveal').length;
    mutate((c) => {
      const has = c.steps.some((s) => s.type === 'reveal');
      if (on === has) return c;
      if (on) {
        const step = createEmptyStep('reveal', new Set(c.steps.map((s) => s.key)));
        return { ...c, steps: [...c.steps, step] }; // appended last — the marker never shifts
      }
      const keep = c.steps.filter((s) => s.type !== 'reveal');
      // Re-anchor the partial marker by the key it pointed at (a reveal can't
      // be the anchor's own step — it captures no answer — but positions shift).
      const anchorKey =
        c.partialSubmitAfterStep != null ? c.steps[c.partialSubmitAfterStep - 1]?.key : undefined;
      const idx = anchorKey ? keep.findIndex((s) => s.key === anchorKey) : -1;
      return {
        ...c,
        steps: keep,
        partialSubmitAfterStep: idx >= 0 ? idx + 1 : undefined,
      };
    });
    // Removing cards can strand the selection past the end of the list.
    if (!on)
      setSelected((sel) => (sel == null ? sel : keepLen === 0 ? null : Math.min(sel, keepLen - 1)));
  }

  /**
   * Pin (or, with `null`, release) one Logic-canvas node's position.
   *
   * Purely presentational — the engine ignores `logicLayout` entirely — but it
   * lives on the config so an arrangement survives a reload and reaches a
   * teammate. An emptied map is dropped rather than stored as `{}`, which is
   * what "no manual positions" already means everywhere else.
   */
  function pinLogicNode(nodeId: string, pos: { x: number; y: number } | null) {
    mutate((c) => {
      const next = { ...(c.logicLayout ?? {}) };
      if (pos) next[nodeId] = pos;
      else delete next[nodeId];
      return { ...c, logicLayout: Object.keys(next).length ? next : undefined };
    });
  }
  /**
   * Drop every pinned position at once. This is the escape hatch that keeps
   * pinning from rotting: a node pinned before its step was reordered sits
   * where it no longer belongs, and without a one-click way back the canvas
   * would slowly become the stale picture it exists to replace.
   */
  function autoArrangeLogic() {
    mutate((c) => ({ ...c, logicLayout: undefined }));
  }

  const selectedStep = selected != null ? config.steps[selected] : undefined;
  const logicDialogStep = logicStep != null ? config.steps[logicStep] : undefined;
  const scoringEnabled = config.scoring?.enabled !== false;
  const hasQuestions = config.steps.length > 0;
  const layout = resolveFormLayout(config);
  // Screens (#200): what the slides canvas shows and how it counts progress.
  // Only a form that HAS screens counts by them, so every other form keeps
  // the exact numbers it always had.
  const stops = screensActive(config) ? screenList(config.steps) : [];
  const hasScreens = stops.some((stop) => stop.length > 1);
  const selectedScreen = selected != null && hasScreens ? screenOf(config.steps, selected) : null;
  const stopOf = (index: number): number =>
    Math.max(0, stops.filter((stop) => (stop[0] as number) <= index).length - 1);

  // The four sections, in the order a form gets made: what it asks, how it
  // branches, how it looks, where the answers go. Design used to be a button in
  // a second toolbar row; it is a section like the others, so it sits with them.
  const tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'build', label: bm.shell.tabBuild, icon: 'pi-th-large' },
    { id: 'logic', label: bm.shell.tabLogic, icon: 'pi-sitemap' },
    { id: 'design', label: bm.shell.tabDesign, icon: 'pi-palette' },
    { id: 'connect', label: m.connect.tab, icon: 'pi-link' },
  ];

  const statusLabel =
    status === 'saving'
      ? bm.shell.saving
      : status === 'retrying'
        ? bm.shell.retrying
        : status === 'error'
          ? bm.shell.saveError
          : status === 'conflict'
            ? bm.shell.conflict
            : status === 'partial'
              ? bm.shell.savedPartial
              : hasQuestions
                ? bm.shell.saved
                : bm.shell.draft;
  const statusDot =
    status === 'error' || status === 'conflict'
      ? 'bg-destructive'
      : status === 'partial'
        ? 'bg-warning'
        : status === 'saving' || status === 'retrying'
          ? 'bg-muted-foreground'
          : 'bg-signal-edge';
  /** Kept for tests/tools reading `data-status`: an empty saved form is "draft". */
  const displayStatus = status === 'saved' && !hasQuestions ? 'draft' : status;

  // The three form-wide logic views. One definition, placed twice: over the
  // canvas from `lg` up, above the list below it (never both at once).
  const logicViewClass =
    'inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border border-input bg-card px-3.5 text-sm font-medium text-foreground transition-colors hover:border-foreground active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  const logicViews = (
    <>
      <button type="button" onClick={() => setLogicView('branching')} data-testid="toolbar-branching" className={logicViewClass}>
        <i aria-hidden className="pi pi-sitemap" style={{ fontSize: 13 }} />
        {bm.branching.open}
      </button>
      <button type="button" onClick={() => setLogicView('scoring')} data-testid="toolbar-scoring" className={logicViewClass}>
        {/* Score is the purple channel everywhere it appears. */}
        <i aria-hidden className="pi pi-star text-score-ink" style={{ fontSize: 13 }} />
        {bm.scoring.open}
      </button>
      <button type="button" onClick={() => setLogicView('outcomes')} data-testid="toolbar-outcomes" className={logicViewClass}>
        <i aria-hidden className="pi pi-flag text-score-ink" style={{ fontSize: 13 }} />
        {bm.outcomes.open}
      </button>
    </>
  );

  // A screenshot pasted into a description uploads to the deployment's bucket;
  // with no bucket the editors offer images by URL only.
  const imageMaxMb = uploads?.imageMaxMb;
  const uploadDescriptionImage = useMemo(
    () =>
      uploads?.enabled
        ? async (file: File): Promise<ImageUploadResult> => {
            const result = await uploadFormImage(id, file, { maxMb: imageMaxMb });
            if ('url' in result) return result;
            if (result.error === 'too_large') return { error: 'too_large' };
            if (result.error === 'type' || result.error === 'mismatch') return { error: 'wrong_type' };
            return { error: 'failed' };
          }
        : undefined,
    [id, uploads?.enabled, imageMaxMb],
  );

  return (
    // Fills what the admin shell leaves it (`flex-1 min-h-0` in a one-screen
    // column <main>), never the viewport: the referral banner and, below
    // 768px, the mobile top bar sit above it, and a `100dvh` builder would
    // push its bottom edge that far off screen.
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      {/* Topbar: one row from `lg` up, two below it.
          Four pieces: the form (back, name, publish state), the sections, the
          sharing tools, and Publish. From `lg` they sit in one row with the
          sections centred. The right-hand column is `minmax(max-content, 1fr)`:
          it is never narrower than its own controls, so when the bar runs out
          of room the sections slide left instead of the tools sliding over
          them, which is what a plain `1fr` did. Below `lg` the wrapper around
          the tools and Publish is `display: contents`, and the four pieces
          place themselves on two rows: the form and Publish above, the sections
          and the tools below. */}
      <header
        data-testid="editor-header"
        className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 border-b border-border px-2 sm:px-4 lg:h-14 lg:grid-cols-[minmax(0,1fr)_auto_minmax(max-content,1fr)]"
      >
        <div className="col-start-1 row-start-1 flex h-12 min-w-0 items-center gap-1.5 lg:h-14">
          <Link
            href="/admin/forms"
            aria-label={bm.shell.back}
            title={bm.shell.back}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <i aria-hidden className="pi pi-arrow-left" style={{ fontSize: 14 }} />
            <span className="hidden 2xl:inline">{bm.shell.back}</span>
          </Link>
          <input
            value={name}
            onChange={(e) => rename(e.target.value)}
            placeholder={bm.shell.formNamePlaceholder}
            aria-label={bm.shell.formNamePlaceholder}
            // Sized to its text, up to a cap: the badge then sits right after
            // the name instead of at the far end of a mostly empty input.
            // `field-sizing` measures the real text where the browser has it;
            // the `size` attribute is the approximation everywhere else.
            size={Math.min(28, Math.max(8, name.length + 1))}
            {...REPLAY_READABLE}
            className="min-w-[8ch] max-w-[28ch] shrink rounded-md [field-sizing:content] border border-transparent bg-transparent px-1.5 py-1 text-base font-semibold tracking-tight hover:border-border focus-visible:border-input focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          {unpublished ? (
            // The whole label from 1440px; a dot below that, still announced
            // (`sr-only`) and titled. Amber is "not live yet" everywhere.
            <span
              title={publishM.unpublishedChanges}
              data-testid="editor-unpublished"
              className="inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-warning/30 bg-warning/15 px-2 text-xs font-medium text-warning-ink min-[90rem]:px-2.5"
            >
              <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning" />
              <span className="sr-only min-[90rem]:not-sr-only">{publishM.unpublishedChanges}</span>
            </span>
          ) : null}
        </div>

        <nav
          className="col-start-1 row-start-2 -mb-px flex min-w-0 items-stretch overflow-x-auto lg:col-start-2 lg:row-start-1 lg:h-14 lg:justify-self-center lg:overflow-visible"
          aria-label="Sections"
        >
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              data-testid={`editor-tab-${t.id}`}
              onClick={() => setTab(t.id)}
              aria-current={tab === t.id}
              title={t.label}
              className={cn(
                'relative inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:px-3 lg:h-14',
                // An ink rule under the current section. Below `md` the tabs are
                // icon-only, so this rule is the ONLY thing saying where you
                // are: ink on the bar is 16:1, where the old grey wash was 1.2:1.
                'after:absolute after:inset-x-2.5 after:bottom-0 after:h-0.5 after:rounded-full md:after:inset-x-3',
                tab === t.id
                  ? 'text-foreground after:bg-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <i aria-hidden className={`pi ${t.icon} md:!hidden`} style={{ fontSize: 14 }} />
              <span className="sr-only md:not-sr-only">{t.label}</span>
              {t.id === 'connect' ? <ConnectTabMark formId={id} /> : null}
            </button>
          ))}
          {/* The responses this form has collected. Not an editor section: it
              opens the Submissions page (table, summary, CSV), which links back
              here through its own tabs. A link rather than a `Tab`, so the old
              `?tab=results` (now Logic → Scoring / Outcomes) keeps landing on
              Build. */}
          <Link
            href={`/admin/forms/${id}/submissions`}
            data-testid="editor-tab-results"
            title={bm.shell.tabResults}
            className={cn(
              'relative inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:px-3 lg:h-14',
            )}
          >
            <i aria-hidden className="pi pi-inbox md:!hidden" style={{ fontSize: 14 }} />
            <span className="sr-only md:not-sr-only">{bm.shell.tabResults}</span>
          </Link>
        </nav>

        <div className="contents lg:col-start-3 lg:row-start-1 lg:flex lg:min-w-0 lg:items-center lg:justify-end lg:gap-2">
          <span
            className={cn(
              'hidden shrink-0 items-center gap-1.5 text-xs text-muted-foreground xl:inline-flex',
              (status === 'error' || status === 'retrying' || status === 'partial') && statusDetailText ? 'cursor-help' : '',
            )}
            data-testid="editor-save-status"
            data-status={displayStatus}
            // Native tooltip: hover the "Not saved" indicator to read WHY it failed.
            title={
              (status === 'error' || status === 'retrying' || status === 'partial') && statusDetailText
                ? status === 'partial'
                  ? statusDetailText
                  : tb(m.saveErrorReason, { reason: statusDetailText })
                : undefined
            }
          >
            <span className={cn('h-1.5 w-1.5 rounded-full', statusDot)} />
            {statusLabel}
          </span>
          <div className="col-start-2 row-start-2 flex shrink-0 items-center gap-1.5 justify-self-end py-1 lg:gap-2 lg:py-0">
            {/* Preview is true of every section, so it lives in the bar. The
                eye is the product's original preview glyph. `data-tour` anchors
                the first-run tour's Preview step. */}
            <span className="flex shrink-0 items-center" data-tour="preview">
              <button
                type="button"
                onClick={() => setPreviewOpen(true)}
                aria-label={bm.shell.preview}
                title={bm.shell.preview}
                data-testid="toolbar-preview"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full border border-input bg-card text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring xl:w-auto xl:px-3.5"
              >
                <i aria-hidden className="pi pi-eye" style={{ fontSize: 14 }} />
                <span className="hidden xl:inline">{bm.shell.preview}</span>
              </button>
            </span>
            <LinkActions
              publicPath={publicPath}
              formId={id}
              formName={name}
              onRenamed={setPublicPath}
              live={live}
              labels={{
                copyLink: bm.shell.copyLink,
                copied: bm.shell.copied,
                openForm: bm.shell.openForm,
                embed: bm.shell.embed,
                embedTitle: bm.shell.embedTitle,
                embedIntro: bm.shell.embedIntro,
                embedCopy: bm.shell.embedCopy,
                embedCopied: bm.shell.embedCopied,
                qr: bm.shell.qr,
                qrTitle: bm.shell.qrTitle,
                qrIntro: bm.shell.qrIntro,
                qrAlt: bm.shell.qrAlt,
                qrDownloadPng: bm.shell.qrDownloadPng,
                qrDownloadSvg: bm.shell.qrDownloadSvg,
                qrPngFailed: bm.shell.qrPngFailed,
                notLive: bm.shell.notLive,
                renameLink: bm.shell.renameLink,
                renameTitle: bm.shell.renameTitle,
                renameIntro: bm.shell.renameIntro,
                renameLabel: bm.shell.renameLabel,
                renameSave: bm.shell.renameSave,
                renameSaving: bm.shell.renameSaving,
                renameCancel: bm.shell.renameCancel,
                renameTaken: bm.shell.renameTaken,
                renameInvalid: bm.shell.renameInvalid,
                renameTooLong: bm.shell.renameTooLong,
                renameFailed: bm.shell.renameFailed,
              }}
            />
          </div>
          <div className="col-start-2 row-start-1 flex shrink-0 items-center justify-self-end">
            <PublishButton
              // Remounted with the draft state of each server version the
              // editor puts on screen (see `adoptServerVersion`).
              key={publishSeed.key}
              formId={id}
              initialHasDraft={publishSeed.hasDraft}
              saveCount={saveCount - publishSeed.saveBase}
              // The DRAFT's own save state, not the combined one the indicator
              // above shows: integrations save straight to the live form and are
              // not part of what Publish publishes, so their state (a webhook
              // with no URL is a standing `partial`) must not hold the pill.
              saveStatus={autosave.status}
              hasQuestions={hasQuestions}
              locale={locale}
              flush={autosave.flush}
              getSaveCount={() => saveCountRef.current - saveBaseRef.current}
              getStamp={() => stampRef.current}
              onPublished={(stamp, saved, nowLive) => {
                stampRef.current = stamp;
                lastSavedRef.current = saved;
                setLive(nowLive);
              }}
              onStale={resolveStale}
              onPendingChange={setUnpublished}
              initialPreviousPublishedAt={publishSeed.previousPublishedAt}
              onReverted={onReverted}
            />
          </div>
        </div>
      </header>

      {/* Recovery: edits the local backup holds that are not on screen. Either
          a crash (closed tab mid-outage, hung API), offered once per load, or
          this tab's edits set aside by "See saved version". */}
      {recovery ? (
        <div
          data-testid="draft-recovery-banner"
          data-kind={recovery.kind}
          className="flex flex-wrap items-center gap-3 border-b border-border bg-muted px-3 py-2 text-sm sm:px-4"
        >
          <i
            aria-hidden
            className="pi pi-history shrink-0 text-muted-foreground"
            style={{ fontSize: 14 }}
          />
          <p className="min-w-0 flex-1">
            <span className="font-medium">
              {recovery.kind === 'conflict' ? bm.shell.setAsideTitle : bm.shell.recoveryTitle}
            </span>{' '}
            <span className="text-muted-foreground">
              {recovery.kind === 'conflict' ? bm.shell.setAsideBody : bm.shell.recoveryBody}
            </span>
          </p>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={restoreRecovery}
              className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {recovery.kind === 'conflict' ? bm.shell.setAsideRestore : bm.shell.recoveryRestore}
            </button>
            <button
              type="button"
              onClick={discardRecovery}
              className="inline-flex h-8 items-center rounded-md border border-border px-3 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {bm.shell.recoveryDiscard}
            </button>
          </div>
        </div>
      ) : null}

      {/* Save conflict: the server holds a newer version written elsewhere and
          refused ours. Fixed, not a toast: nothing saves until the person picks. */}
      {conflict ? (
        <div
          data-testid="save-conflict-banner"
          role="alert"
          className="flex flex-wrap items-center gap-3 border-b border-destructive/40 bg-destructive/10 px-3 py-2 text-sm sm:px-4"
        >
          <i aria-hidden className="pi pi-exclamation-triangle shrink-0 text-destructive" style={{ fontSize: 14 }} />
          <p className="min-w-0 flex-1">
            <span className="font-medium">
              {conflict.source === 'dapti' ? bm.shell.conflictTitleDapti : bm.shell.conflictTitle}
            </span>{' '}
            <span className="text-muted-foreground">
              {conflict.source === 'dapti' ? bm.shell.conflictBodyDapti : bm.shell.conflictBody}
            </span>
          </p>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void seeSavedVersion()}
              disabled={loadingSaved}
              aria-busy={loadingSaved || undefined}
              className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
            >
              {conflict.source === 'dapti' ? bm.shell.conflictReloadDapti : bm.shell.conflictReload}
            </button>
            <button
              type="button"
              onClick={overwriteConflict}
              disabled={loadingSaved}
              className="inline-flex h-8 items-center rounded-md border border-border px-3 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {bm.shell.conflictOverwrite}
            </button>
          </div>
        </div>
      ) : null}

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {tab === 'build' ? (
          hasQuestions ? (
            // The settings panel widens with the viewport (V5-B6): it packs the
            // densest controls in the builder — an option row is drag handle +
            // label + value + points + delete — and at a fixed 360px those
            // fields were cramped on displays with room to spare. It only grows
            // past 360 at xl, so a 13" laptop keeps the canvas width it had.
            <div className="grid h-full grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)_360px] xl:grid-cols-[280px_minmax(0,1fr)_420px] 2xl:grid-cols-[300px_minmax(0,1fr)_460px]">
              {/* Left spine */}
              <aside className="hidden min-h-0 overflow-y-auto lg:block" data-tour="edit">
                <QuestionSpine
                  steps={config.steps}
                  layout={layout}
                  selectedIndex={selected}
                  onSelect={setSelected}
                  onReorder={reorderSteps}
                  onScreenJoin={joinScreen}
                  onAdd={() => setGalleryOpen(true)}
                  partialAfterStep={config.partialSubmitAfterStep}
                  onPartialChange={setPartialSubmitAfterStep}
                  partialsHeld={partialsHeld}
                  scoringEnabled={scoringEnabled}
                  m={bm}
                />
              </aside>

              {/* Center canvas: a work surface, so it sits on `--panel` and the
                  cards on it have an edge to be seen against. */}
              <main className="flex min-h-0 flex-col overflow-y-auto bg-panel">
                {/* What the canvas is showing, and at what size. Set on the
                    panel itself, not in a strip of chrome above it: both
                    describe the card below and nothing else. */}
                <div className="flex items-center justify-between gap-3 px-4 pt-4 sm:px-8">
                  {(() => {
                    const caption =
                      selected != null
                        ? `${tb(bm.shell.questionOfTotal, { n: selected + 1, total: config.steps.length })} · ${bm.shell.editingLive}`
                        : '';
                    return (
                      <span title={caption} className="min-w-0 truncate text-xs font-medium uppercase tracking-wider text-faint">
                        {caption}
                      </span>
                    );
                  })()}
                  <DeviceToggle device={device} onChange={setDevice} m={bm} />
                </div>
                <div className="flex-1 px-4 py-6 sm:px-8" {...REPLAY_READABLE}>
                  {/* Description editors upload pasted screenshots through this. */}
                  <ImageUploadContext.Provider value={uploadDescriptionImage}>
                    {selectedStep && selected != null ? (
                      layout === 'vertical' ? (
                        // The one-page canvas IS the page: every question stacked
                        // and editable, one Submit — no remount on selection, so
                        // switching questions scrolls instead of swapping cards.
                        <CanvasPage
                          config={config}
                          selected={selected}
                          device={device}
                          focusSignal={focusCanvas}
                          onSelect={setSelected}
                          onUpdateStep={patchStep}
                          onOptionLabel={setOptionLabel}
                          m={bm}
                        />
                      ) : selectedScreen ? (
                        // A screen of several questions is ONE card, as the
                        // respondent sees it. Keyed by the screen, not the
                        // question: moving between its questions keeps the card.
                        <CanvasScreen
                          key={`screen:${selectedScreen.id}`}
                          config={config}
                          members={selectedScreen.members}
                          selected={selected}
                          position={stopOf(selected)}
                          total={stops.length}
                          device={device}
                          onSelect={setSelected}
                          onUpdateStep={patchStep}
                          onOptionLabel={setOptionLabel}
                          m={bm}
                        />
                      ) : (
                        <CanvasQuestion
                          key={`${selected}-${focusCanvas}`}
                          config={config}
                          step={selectedStep}
                          index={selected}
                          position={hasScreens ? stopOf(selected) : undefined}
                          total={hasScreens ? stops.length : config.steps.length}
                          device={device}
                          onUpdate={(patch) => patchStep(selected, patch)}
                          onOptionLabel={(optionIndex, label) => setOptionLabel(selected, optionIndex, label)}
                          m={bm}
                        />
                      )
                    ) : (
                      <p className="py-16 text-center text-sm text-muted-foreground">
                        {bm.settings.empty}
                      </p>
                    )}
                  </ImageUploadContext.Provider>
                  {/* Add a question from where the questions are. The spine has
                      its own button too; this one is in reach when the spine is
                      not (it is hidden below `lg`). */}
                  <div className="mt-6 flex justify-center">
                    <button
                      type="button"
                      onClick={() => setGalleryOpen(true)}
                      data-testid="toolbar-add-question"
                      className="inline-flex h-10 items-center gap-2 rounded-full border border-input bg-card px-4 text-sm font-medium text-foreground transition-colors hover:border-foreground active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <i aria-hidden className="pi pi-plus" style={{ fontSize: 12 }} />
                      {bm.shell.addQuestion}
                    </button>
                  </div>
                </div>
                {/* Mobile question strip */}
                <div className="flex gap-2 overflow-x-auto border-t border-border px-3 py-2 lg:hidden">
                  {config.steps.map((s, i) => (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => setSelected(i)}
                      className={cn(
                        'inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs',
                        i === selected
                          ? 'border-primary-edge bg-primary/10 text-foreground'
                          : 'border-border text-muted-foreground',
                      )}
                    >
                      <span className="font-bold tabular-nums">{i + 1}</span>
                      <span className="max-w-[9ch] truncate">{stepListLabel(s, bm)}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setGalleryOpen(true)}
                    aria-label={bm.shell.addQuestion}
                    className="inline-flex shrink-0 items-center justify-center rounded-lg border border-dashed border-border px-3 py-1.5 text-muted-foreground"
                  >
                    <i aria-hidden className="pi pi-plus" style={{ fontSize: 12 }} />
                  </button>
                </div>
              </main>

              {/* Right settings */}
              <aside className="min-h-0 overflow-y-auto border-t border-border lg:border-t-0" {...REPLAY_READABLE}>
                {selectedStep && selected != null ? (
                  <QuestionSettings
                    formId={id}
                    uploads={uploads}
                    onOpenConnect={() => setTab('connect')}
                    publicUrl={publicPath}
                    step={selectedStep}
                    index={selected}
                    steps={config.steps}
                    layout={layout}
                    language={config.language}
                    scoringEnabled={scoringEnabled}
                    onUpdate={(patch) => patchStep(selected, patch)}
                    onOptionLabel={(optionIndex, label) => setOptionLabel(selected, optionIndex, label)}
                    onOptionValue={(optionIndex, value) => setOptionValue(selected, optionIndex, value)}
                    lockedValues={new Set(locks[selectedStep.key] ?? [])}
                    onDelete={() => deleteStep(selected)}
                    bm={bm}
                    em={m}
                    locale={locale}
                    // On a screen of several questions the reveal sits after the screen.
                    revealAfter={config.steps[revealSlot(config, selected)]?.type === 'reveal'}
                    onRevealAfterChange={(on) => setRevealAfter(selected, on)}
                    onRenameKey={(nextKey) => renameStepKey(selected, nextKey)}
                    onScreenJoin={(joined) => joinScreen(selected, joined)}
                  />
                ) : null}
              </aside>
            </div>
          ) : (
            <div className="h-full overflow-y-auto">
              <EmptyState
                onPickTemplate={applyTemplate}
                onScratch={() => setGalleryOpen(true)}
                m={bm}
              />
            </div>
          )
        ) : tab === 'logic' ? (
          // The canvas needs a real viewport to lay itself out against and pans
          // with the pointer, neither of which a phone gives it — so below `lg`
          // the readable vertical list stays. Branching on a media QUERY rather
          // than a CSS class because these are different components: a hidden
          // canvas would measure a zero-width box on mount and fit to nothing.
          isDesktop ? (
            <div className="relative h-full">
              {/* Logic's own menu, floating over the map's top-right corner.
                  Each entry is a FORM-WIDE view of one axis: the builder can
                  otherwise only show logic one question at a time, so there
                  was nowhere to answer "what does this whole form do?". The
                  wrapper ignores the pointer so the map under the gaps between
                  the pills still pans. */}
              <div className="pointer-events-none absolute right-4 top-4 z-10 flex items-center gap-2 [&>*]:pointer-events-auto">
                {logicViews}
              </div>
              <LogicCanvas
                config={config}
                m={bm}
                onEditStep={setLogicStep}
                onEditOutcomes={() => setLogicView('outcomes')}
                onMoveStep={reorderSteps}
                onPinNode={pinLogicNode}
                onAutoArrange={autoArrangeLogic}
              />
            </div>
          ) : (
            <div className="h-full overflow-y-auto bg-panel px-4 py-6 sm:px-8">
              <div className="mb-4 flex flex-wrap items-center gap-2">{logicViews}</div>
              <p className="mb-4 text-sm text-muted-foreground">{bm.map.title}</p>
              <LogicMap config={config} m={bm} />
            </div>
          )
        ) : tab === 'connect' ? (
          // On the work-surface grey, like the canvas: the cards here are white,
          // and on a white page their edges were the only thing separating them.
          <div className="h-full overflow-y-auto bg-panel px-4 py-6 sm:px-8">
            <ConnectPanel
              formId={id}
              config={config}
              onTrackingChange={setTracking}
              onSpamProtectionChange={setSpamProtection}
              captchaAvailable={captchaAvailable}
              m={m}
              locale={locale}
            />
          </div>
        ) : (
          <DesignPanel
            config={config}
            name={name}
            publicPath={publicPath}
            live={live}
            locale={locale}
            layout={layout}
            onTitleChange={setTitle}
            onLanguageChange={setLanguage}
            onLabelsChange={patchLabels}
            onLayoutChange={setLayout}
            hasReveal={hasReveal}
            onEndRevealChange={setEndReveal}
            onCoverChange={patchCover}
            onBrandingChange={patchBranding}
            showAttribution={showAttribution}
            attribution={
              attribution && attributionStatus
                ? {
                    status: attributionStatus,
                    canEdit: attribution.canEdit,
                    daptaAiUrl: attribution.daptaAiUrl,
                    referral: attribution.referral ?? null,
                    onChange: setAttributionStatus,
                  }
                : null
            }
            m={m}
          >
            <FlowPanel partialNote={bm.partial.designNote} m={m} />
            <EndingPanel
              config={config}
              onEndingChange={patchEnding}
              hasOutcomes={(config.outcomes?.length ?? 0) > 0 && scoringEnabled}
              m={m}
            />
          </DesignPanel>
        )}
      </div>

      <TypeGallery
        open={galleryOpen}
        onClose={() => setGalleryOpen(false)}
        onPick={addFromGallery}
        m={bm}
        // Vertical: one reveal, always at the end — a second tile pick would
        // create a card the renderer ignores, so it's offered exactly once.
        disabled={{
          // One reveal, always at the end: a second tile pick would create a
          // card the vertical renderer ignores.
          ...(layout === 'vertical' && hasReveal ? { reveal: bm.gallery.revealVerticalTaken } : {}),
          ...(uploads?.enabled ? {} : { file: bm.gallery.fileStorageOff }),
        }}
      />
      {/* The three form-wide views. Branching edits INLINE (R7) — same
          LogicRules/LogicConditions the per-question dialog hosts, same
          patchStep write path, so the two surfaces can never disagree. */}
      <BranchingDialog
        open={logicView === 'branching'}
        onClose={() => setLogicView(null)}
        steps={config.steps}
        layout={layout}
        scoringEnabled={scoringEnabled}
        onUpdateStep={patchStep}
        bm={bm}
        em={m}
      />
      <ScoringDialog
        open={logicView === 'scoring'}
        onClose={() => setLogicView(null)}
        config={config}
        onScoringChange={setScoring}
        onStepScoringChange={(index, on) =>
          patchStep(index, { scoringEnabled: on ? undefined : false })
        }
        onStepPatch={patchStep}
        bm={bm}
        em={m}
      />
      <OutcomesDialog
        open={logicView === 'outcomes'}
        onClose={() => setLogicView(null)}
        config={config}
        onOutcomesChange={setOutcomes}
        bm={bm}
        rm={m.resultsHelp}
      />
      {/* The canvas's nodes open the SAME per-question dialog the Build panel
          opens. It is mounted here rather than inside the canvas because the
          canvas has many nodes and only one dialog may exist at a time. */}
      {logicDialogStep && logicStep != null ? (
        <LogicDialog
          open
          onClose={() => setLogicStep(null)}
          step={logicDialogStep}
          index={logicStep}
          steps={config.steps}
          layout={layout}
          scoringEnabled={scoringEnabled}
          onUpdate={(patch) => patchStep(logicStep, patch)}
          bm={bm}
          em={m}
        />
      ) : null}
      <DevicePreviewModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        config={config}
        name={name}
        locale={locale}
        layout={layout}
        showAttribution={showAttribution}
        m={m.preview}
      />
    </div>
  );
}
