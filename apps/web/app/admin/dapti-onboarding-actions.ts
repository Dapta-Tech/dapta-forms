'use server';

import { unstable_rethrow } from 'next/navigation';
import { brandKitSchema, type BrandKit } from '@quill/types';
import { adminApi } from '@/lib/admin-api';
import { brandLogoUrl, normalizeOnboardingWebsite } from '@/lib/dapti/onboarding-website';
import type { DaptiScriptBrand, DaptiScriptBrandChoice } from '@/lib/dapti/script';

/**
 * The server side of the onboarding script's brand steps. Reading and saving
 * are apart: nothing is saved until the person confirms the brand on screen.
 * None of these throws into the script: what cannot be read or saved comes
 * back as such, and the script goes on.
 *
 * `workspace` is the tab's (the home pins it): every read and write go to it
 * even if another tab switched the cookie meanwhile.
 */

const WORKSPACE = /^[A-Za-z0-9_-]{1,100}$/;
/** How long after a stop the save that was on its way may still land. */
const STOP_SETTLE_MS = 20_000;

/** The workspace's own brand: its kit (null: none yet), and whether its public page, which wears it, is live. */
export interface OnboardingWorkspaceBrand {
  kit: BrandKit | null;
  pageLive: boolean;
}

/** `brand` is null when the site gave nothing to show (no logo, color, font nor name). */
export type OnboardingBrandResult =
  | ({ ok: true; brand: DaptiScriptBrand | null } & OnboardingWorkspaceBrand)
  | ({ ok: false } & OnboardingWorkspaceBrand);

async function workspaceBrand(workspace: string): Promise<OnboardingWorkspaceBrand> {
  const opts = { workspace };
  const [kit, pageLive] = await Promise.all([
    adminApi.getBranding(opts).then(
      (b) => b.config ?? null,
      () => null,
    ),
    adminApi.linkPage(opts).then(
      (p) => p.live,
      () => false,
    ),
  ]);
  return { kit: kit && Object.values(kit).some((v) => v != null) ? kit : null, pageLive };
}

/** The workspace's brand as it is now, for the script without a website to read. */
export async function readWorkspaceBrandAction(workspace: string): Promise<OnboardingWorkspaceBrand> {
  if (!WORKSPACE.test(workspace)) return { kit: null, pageLive: false };
  try {
    return await workspaceBrand(workspace);
  } catch (e) {
    unstable_rethrow(e);
    return { kit: null, pageLive: false };
  }
}

/** Read the brand of the person's website (the same read Dapti's `get_website_branding` makes). Saves nothing. */
export async function readOnboardingBrandAction(website: string, workspace: string): Promise<OnboardingBrandResult> {
  const site = normalizeOnboardingWebsite(website);
  if (site.kind !== 'website' || !WORKSPACE.test(workspace)) return { ok: false, kit: null, pageLive: false };
  const own = readWorkspaceBrandAction(workspace);
  try {
    const read = await adminApi.websiteBranding(site.url, { workspace });
    const s = read.suggested ?? {};
    const logo = brandLogoUrl(s.logo);
    const brand: DaptiScriptBrand = {
      ...(read.siteName ? { siteName: read.siteName.slice(0, 120) } : {}),
      ...(logo ? { logo } : {}),
      ...(s.primaryColor ? { primaryColor: s.primaryColor } : {}),
      ...(s.fontFamily ? { fontFamily: s.fontFamily } : {}),
      ...(read.fonts?.detected?.[0] ? { fontName: read.fonts.detected[0].slice(0, 60) } : {}),
    };
    return { ok: true, brand: brand.logo || brand.primaryColor || brand.siteName ? brand : null, ...(await own) };
  } catch (e) {
    unstable_rethrow(e);
    return { ok: false, ...(await own) };
  }
}

/**
 * Save the look the person confirmed as the workspace brand kit, over what
 * the kit already had (a save replaces it whole). A new form snapshots the
 * kit when it is created (apps/api), so the form Dapti builds next is born
 * with it. False when it was not saved: not an admin, or the API failed.
 * No `revalidatePath`: the script took its parameters out of the address
 * without Next knowing, and a revalidation sent from that page reloads it.
 */
export async function saveOnboardingBrandAction(choice: DaptiScriptBrandChoice, workspace: string): Promise<{ ok: boolean }> {
  if (!WORKSPACE.test(workspace) || !choice || typeof choice !== 'object') return { ok: false };
  try {
    const opts = { workspace };
    const current = (await adminApi.getBranding(opts)).config ?? {};
    const kit = brandKitSchema.safeParse({
      ...current,
      logo: brandLogoUrl(choice.logo) ?? null,
      primaryColor: choice.primaryColor ?? null,
      background: choice.background ?? null,
      // The text color was picked for the background it had.
      ...((choice.background ?? null) !== (current.background ?? null) ? { foreground: null } : {}),
      ...(choice.fontFamily ? { fontFamily: choice.fontFamily } : {}),
    });
    if (!kit.success) return { ok: false };
    await adminApi.saveBranding(kit.data, opts);
    return { ok: true };
  } catch (e) {
    unstable_rethrow(e);
    return { ok: false };
  }
}

/**
 * The form of a build whose connection was lost before any answer named it:
 * the one created in the workspace since it was sent, `agoMs` ago (the two
 * clocks are never compared). Null when there is none, or more than one: the
 * page never guesses, and without it a second try would make a second form.
 * Of a build the person stopped, `stoppedAgoMs` ago, only a form made by then
 * counts: a later one is theirs, and Dapti would write over it.
 */
export async function findOnboardingFormAction(agoMs: number, workspace: string, stoppedAgoMs = 0): Promise<string | null> {
  if (!WORKSPACE.test(workspace) || !Number.isFinite(agoMs) || agoMs < 0 || agoMs > 24 * 60 * 60_000) return null;
  if (!Number.isFinite(stoppedAgoMs) || stoppedAgoMs < 0) return null;
  try {
    const now = Date.now();
    const made = (await adminApi.listForms({ workspace })).filter(
      (f) => f.createdAt >= now - agoMs && f.createdAt <= now - stoppedAgoMs + STOP_SETTLE_MS,
    );
    return made.length === 1 ? made[0]!.id : null;
  } catch (e) {
    unstable_rethrow(e);
    return null;
  }
}
