'use server';

import { unstable_rethrow } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { brandKitSchema, type BrandKit } from '@quill/types';
import { adminApi } from '@/lib/admin-api';
import { getLocale } from '@/lib/locale';
import { brandLogoUrl, normalizeOnboardingWebsite } from '@/lib/dapti/onboarding-website';
import type { DaptiScriptBrand } from '@/lib/dapti/script';

/**
 * What the onboarding script's brand step gets back: what was read of the
 * website, and whether it became the workspace brand kit. Never throws into
 * the script: a site that cannot be read is `{ ok: false }`, and the script
 * goes on without a brand, silently.
 */
export type OnboardingBrandResult = { ok: true; brand: DaptiScriptBrand; applied: boolean } | { ok: false };

/**
 * Read the brand of the person's website (the same read Dapti's
 * `get_website_branding` makes) and, when the workspace has no brand kit yet,
 * save what was found as its kit: logo, primary color and font. A new form
 * snapshots the kit when it is created (apps/api), so the form Dapti builds
 * next is born with the brand, and the kit is there to see and change in
 * Brand kit. A workspace that already has a kit keeps it untouched.
 *
 * `workspace` is the tab's (the home pins it): the read and the write go to it
 * even if another tab switched the cookie meanwhile. A member who cannot save
 * the kit (not an admin) still sees what was read; it is just not applied.
 */
export async function readOnboardingBrandAction(website: string, workspace: string): Promise<OnboardingBrandResult> {
  const site = normalizeOnboardingWebsite(website);
  if (site.kind !== 'website' || !/^[A-Za-z0-9_-]{1,100}$/.test(workspace)) return { ok: false };
  const opts = { workspace };
  let brand: DaptiScriptBrand;
  let kit: BrandKit;
  try {
    const read = await adminApi.websiteBranding(site.url, opts);
    const s = read.suggested ?? {};
    const logo = brandLogoUrl(s.logo);
    brand = {
      ...(read.siteName ? { siteName: read.siteName.slice(0, 120) } : {}),
      ...(logo ? { logo } : {}),
      ...(s.primaryColor ? { primaryColor: s.primaryColor } : {}),
      ...(s.fontFamily ? { fontFamily: s.fontFamily } : {}),
      ...(read.fonts?.detected?.[0] ? { fontName: read.fonts.detected[0].slice(0, 60) } : {}),
    };
    const parsed = brandKitSchema.safeParse({
      ...(logo ? { logo } : {}),
      ...(s.primaryColor ? { primaryColor: s.primaryColor } : {}),
      ...(s.fontFamily ? { fontFamily: s.fontFamily } : {}),
    });
    kit = parsed.success ? parsed.data : {};
  } catch (e) {
    unstable_rethrow(e);
    return { ok: false };
  }
  // Nothing worth a kit (a site with no logo, colour or font dForms offers).
  if (!kit.logo && !kit.primaryColor && !kit.fontFamily) return { ok: true, brand, applied: false };
  try {
    const current = await adminApi.getBranding(opts);
    if (current.config) {
      // The kit is already this site's (a reload after the save): it was applied.
      const same = (['logo', 'primaryColor', 'fontFamily'] as const).every((k) => (current.config?.[k] ?? undefined) === kit[k]);
      return { ok: true, brand, applied: same };
    }
    await adminApi.saveBranding(kit, opts);
    revalidatePath('/admin/account/brand-kit');
    return { ok: true, brand, applied: true };
  } catch (e) {
    unstable_rethrow(e);
    // Not an admin, or the save failed: what was read still shows.
    return { ok: true, brand, applied: false };
  }
}

/** What the resource hub's offer gets back: its demo draft, or nothing (the script goes on without one). */
export type OnboardingDemoResult = { ok: true; formId: string } | { ok: false };

/**
 * The demo draft for the form the resource hub's offer proposed (`leads` or
 * `feedback`), in the interface's language: the same template and the same
 * once-per-workspace record as the wizard's chat path
 * (`apps/api/src/onboarding-demo.ts`), so a second click, a reload or another
 * tab gets the same form. Never throws into the script: without a demo it
 * goes on as it did before demos.
 */
export async function createOnboardingDemoAction(offer: 'leads' | 'feedback', workspace: string): Promise<OnboardingDemoResult> {
  if ((offer !== 'leads' && offer !== 'feedback') || !/^[A-Za-z0-9_-]{1,100}$/.test(workspace)) return { ok: false };
  try {
    const locale = (await getLocale()) === 'es' ? 'es' : 'en';
    const res = await adminApi.onboardingDemo({ useCase: offer, locale }, { workspace });
    return res.formId ? { ok: true, formId: res.formId } : { ok: false };
  } catch (e) {
    unstable_rethrow(e);
    return { ok: false };
  }
}
