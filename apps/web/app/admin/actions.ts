'use server';

import { revalidatePath } from 'next/cache';
import { redirect, unstable_rethrow } from 'next/navigation';
import { lockedOptionValues } from '@quill/engine';
import { adminApi, ApiError } from '@/lib/admin-api';
import { getLocale } from '@/lib/locale';
import { publicFormPath } from '@/lib/public-form-path';

/** Whether a live config has any step: a form whose live version has none was never published. */
function hasLiveSteps(config: unknown): boolean {
  const steps = config && typeof config === 'object' ? (config as { steps?: unknown }).steps : undefined;
  return Array.isArray(steps) && steps.length > 0;
}

/** Create a form and jump straight into its editor. */
export async function createFormAction(formData: FormData): Promise<void> {
  const name = String(formData.get('name') ?? '').trim() || 'Untitled form';
  // Layout picked in the create dialog. Only 'vertical' is stored — an absent
  // `layout` already means slides (the engine's back-compat default), so a
  // slides form keeps the exact config shape every existing form has.
  const layout = String(formData.get('layout') ?? '');
  // A new form speaks its author's language explicitly (Auto stays for forms
  // that predate the field): the person building it in Spanish expects Spanish
  // buttons, not whatever each visitor's browser asks for.
  const language = await getLocale();
  // The folder preselected by a section's "New form" (or picked in the dialog).
  const folderId = String(formData.get('folderId') ?? '').trim() || null;
  const created = await adminApi.createForm({
    name,
    ...(folderId ? { folderId } : {}),
    config: { version: 1, steps: [], language, ...(layout === 'vertical' ? { layout: 'vertical' } : {}) },
  });
  revalidatePath('/admin');
  revalidatePath('/admin/forms');
  redirect(`/admin/forms/${created.id}/edit`);
}

export async function duplicateFormAction(id: string): Promise<void> {
  await adminApi.duplicateForm(id);
  revalidatePath('/admin');
  revalidatePath('/admin/forms');
}

export async function deleteFormAction(id: string): Promise<void> {
  await adminApi.deleteForm(id);
  revalidatePath('/admin');
  revalidatePath('/admin/forms');
}

/**
 * Editor autosave. Draft→publish split: `config` is stored as an UNPUBLISHED
 * draft (the live form the public page serves is untouched); `name` applies
 * immediately (metadata is not part of the draft flow). Publishing the draft is
 * a separate, explicit `publishFormAction`.
 */
/**
 * Re-read which option values the builder must not move.
 *
 * The set is computed at page load from the live config, and one thing can
 * change it without a reload: saving a HubSpot value map in the Connect tab
 * writes `valueMaps` to the LIVE config through its own endpoint, which the
 * form's draft autosave never touches. Without this, mapping a value and
 * switching straight back to Build leaves the builder still believing that value
 * is free, and the next label edit renames it out from under the mapping - the
 * exact outcome the lock exists to prevent. The Build tab already refetches its
 * HubSpot data on the same trip for the same reason.
 *
 * Answers `ok: false` rather than an empty set when the read fails. An empty set
 * means "nothing is locked", so returning one on a dropped request would UNLOCK
 * the form, which is the dangerous direction to fail in.
 */
export async function optionLocksAction(
  id: string,
): Promise<{ ok: true; locks: Record<string, string[]> } | { ok: false }> {
  try {
    const form = await adminApi.getForm(id);
    return { ok: true, locks: lockedOptionValues(form.config) };
  } catch (e) {
    unstable_rethrow(e);
    return { ok: false };
  }
}

/**
 * A guarded write refused because the form was written since the caller's
 * stamp. Carries what the server holds NOW so the editor can tell "someone
 * changed the content" from "only the stamp moved" without a second request.
 */
export type StaleConflict = {
  ok: false;
  conflict: true;
  message: string;
  updatedAt: number | null;
  current: { name: string; config: unknown } | null;
};

/** What the server holds after a write that landed: the row's stamp and the
 *  content as the API canonicalized it (its own parse, not the bytes sent), so
 *  a later STALE comparison is server-then against server-now. */
export type SaveFormResult =
  | { ok: true; updatedAt: number; saved: { name: string; config: unknown } }
  | { ok: false; message: string }
  | StaleConflict;

function staleConflict(e: ApiError): StaleConflict {
  const body = e.body ?? {};
  const current = body.current as { name?: unknown; config?: unknown; draftConfig?: unknown } | null | undefined;
  return {
    ok: false,
    conflict: true,
    message: e.message,
    updatedAt: typeof body.updatedAt === 'number' ? body.updatedAt : null,
    // What the editor would load right now: the pending draft, else the live config.
    current: current
      ? { name: String(current.name ?? ''), config: current.draftConfig ?? current.config }
      : null,
  };
}

export async function saveFormAction(
  id: string,
  patch: { name?: string; config?: unknown },
  expectedUpdatedAt?: number,
): Promise<SaveFormResult> {
  try {
    const saved = await adminApi.updateForm(id, { ...patch, expectedUpdatedAt });
    // No revalidatePath here on purpose: this fires on every debounced
    // keystroke, every admin read is already `cache: 'no-store'`, and the
    // draft it writes is visible only to this editor. Publish revalidates.
    return {
      ok: true,
      updatedAt: saved.updatedAt,
      saved: { name: saved.name, config: saved.draftConfig ?? saved.config },
    };
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof ApiError && e.status === 409 && e.code === 'STALE') return staleConflict(e);
    return {
      ok: false,
      message: e instanceof Error ? e.message : 'Failed to save.',
    };
  }
}

/**
 * Make the pending draft live: POST /v1/forms/:id/publish copies draft_config
 * over the live config, stamps published_at, and clears the draft (a no-op when
 * nothing is pending).
 */
export type PublishFormResult =
  | (Extract<SaveFormResult, { ok: true }> & {
      previousPublishedAt: number | null;
      /** Whether the live version has steps now: false = still not published. */
      live: boolean;
    })
  | Exclude<SaveFormResult, { ok: true }>;

export async function publishFormAction(id: string, expectedUpdatedAt?: number): Promise<PublishFormResult> {
  try {
    const published = await adminApi.publishForm(id, { expectedUpdatedAt });
    revalidatePath(`/admin/forms/${id}/edit`);
    revalidatePath('/admin');
    return {
      ok: true,
      updatedAt: published.updatedAt,
      saved: { name: published.name, config: published.draftConfig ?? published.config },
      // A publish that landed kept the version it replaced: the editor's revert
      // control lights up from this, without a reload.
      previousPublishedAt: published.previousPublishedAt ?? null,
      live: hasLiveSteps(published.config),
    };
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof ApiError && e.status === 409 && e.code === 'STALE') return staleConflict(e);
    return {
      ok: false,
      message: e instanceof Error ? e.message : 'Failed to publish.',
    };
  }
}

/**
 * Put the previously published version back live (POST /v1/forms/:id/revert).
 * The pending draft is untouched, so `hasDraft` tells the editor whether what
 * it shows is still the server's draft or was the live config that just
 * changed under it. NOTHING_TO_REVERT comes back as a code, so the editor can
 * say it in the reader's language and grey the control out.
 */
export type RevertFormResult =
  | {
      ok: true;
      updatedAt: number;
      saved: { name: string; config: unknown };
      hasDraft: boolean;
      previousPublishedAt: number | null;
      /** Whether the live version has steps after the revert (false: back to never published). */
      live: boolean;
    }
  | { ok: false; code: 'NOTHING_TO_REVERT' | 'UNKNOWN'; message?: string };

export async function revertFormAction(id: string): Promise<RevertFormResult> {
  try {
    const form = await adminApi.revertForm(id);
    revalidatePath(`/admin/forms/${id}/edit`);
    revalidatePath('/admin');
    return {
      ok: true,
      updatedAt: form.updatedAt,
      saved: { name: form.name, config: form.draftConfig ?? form.config },
      hasDraft: form.draftConfig != null,
      previousPublishedAt: form.previousPublishedAt ?? null,
      live: hasLiveSteps(form.config),
    };
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof ApiError && e.status === 409 && e.code === 'NOTHING_TO_REVERT') {
      return { ok: false, code: 'NOTHING_TO_REVERT' };
    }
    return { ok: false, code: 'UNKNOWN', message: e instanceof Error ? e.message : undefined };
  }
}

/**
 * The form as the editor page would open it right now, for an editor that
 * puts the saved version on screen without reloading ("See saved version" on
 * a save conflict). Same read as the page: `config` is the pending draft when
 * there is one, else the live config; the option locks come from the LIVE
 * config. `knownSlug` is the slug the editor's links point at: the account is
 * read (for the public path) only when the slug moved.
 *
 * Answers `ok: false` on any failure, never an empty form: the caller keeps
 * what is on screen rather than replacing it with nothing.
 */
export type FormVersionView = {
  ok: true;
  updatedAt: number;
  saved: { name: string; config: unknown };
  hasDraft: boolean;
  previousPublishedAt: number | null;
  /** Whether the live version has steps: false = never published. */
  live: boolean;
  locks: Record<string, string[]>;
  /** Present only when the slug differs from `knownSlug`. */
  publicPath?: string;
};

export async function loadFormVersionAction(
  id: string,
  knownSlug?: string,
): Promise<FormVersionView | { ok: false }> {
  try {
    const form = await adminApi.getForm(id);
    const view: FormVersionView = {
      ok: true,
      updatedAt: form.updatedAt,
      saved: { name: form.name, config: form.draftConfig ?? form.config },
      hasDraft: form.draftConfig != null,
      previousPublishedAt: form.previousPublishedAt ?? null,
      live: hasLiveSteps(form.config),
      locks: lockedOptionValues(form.config),
    };
    if (knownSlug !== undefined && form.slug !== knownSlug) {
      const me = await adminApi.me();
      view.publicPath = publicFormPath(me.accountCode, form.slug);
    }
    return view;
  } catch (e) {
    unstable_rethrow(e);
    return { ok: false };
  }
}

/**
 * Rename the form's public URL.
 *
 * Its own action rather than a field on `saveFormAction`, mirroring the API
 * split: autosave fires on a debounce while somebody types, and retiring a
 * public slug is a confirmed act, not a keystroke.
 *
 * Returns the new path on success so the editor can retarget Copy link, Embed,
 * Open form and the prefill example WITHOUT a reload. `revalidatePath` alone
 * cannot do that: the client components hold the old path in props until the
 * server component re-renders, and the person who just renamed the link is the
 * single most likely person to copy it in the next two seconds.
 *
 * The two refusals come back as codes, not prose, so the dialog can say
 * something specific in the reader's own language.
 */
export async function renameFormSlugAction(
  id: string,
  slug: string,
): Promise<
  | { ok: true; slug: string; publicPath: string }
  | { ok: false; code: 'SLUG_TAKEN' | 'SLUG_INVALID' | 'UNKNOWN'; message?: string }
> {
  try {
    const [form, me] = await Promise.all([adminApi.setFormSlug(id, slug), adminApi.me()]);
    revalidatePath(`/admin/forms/${id}/edit`);
    revalidatePath('/admin/forms');
    revalidatePath('/admin');
    return {
      ok: true,
      slug: form.slug,
      publicPath: publicFormPath(me.accountCode, form.slug),
    };
  } catch (e) {
    unstable_rethrow(e);
    const code =
      e instanceof ApiError && (e.code === 'SLUG_TAKEN' || e.code === 'SLUG_INVALID')
        ? e.code
        : 'UNKNOWN';
    return { ok: false, code, message: e instanceof Error ? e.message : undefined };
  }
}
