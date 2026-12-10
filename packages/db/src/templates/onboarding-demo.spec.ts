/**
 * The onboarding demo templates are authored configs: nothing but this file
 * stops one of the eight (four use cases, two languages) from drifting out of
 * the v1 contract, pointing at an image the bank does not have, or bringing
 * back the redirect the demo must not have.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { formConfigSchema, ONBOARDING_USE_CASES, type FormConfig } from '@quill/types';
import { migrateRevealToStep } from '@quill/engine';
import {
  buildOnboardingDemo,
  onboardingDemoAssetBase,
  onboardingDemoTemplateFor,
  ONBOARDING_DEMO_TEMPLATE_IDS,
  type OnboardingDemoLocale,
  type OnboardingDemoTemplateId,
} from './onboarding-demo';

const BANK = fileURLToPath(new URL('../../../../apps/web/public/onboarding-demo/', import.meta.url));
const APP = 'https://app.forms.test';
const LOCALES: OnboardingDemoLocale[] = ['es', 'en'];

/** One use case per template, so every template is built through the public entry. */
const USE_CASE: Record<OnboardingDemoTemplateId, 'leads' | 'feedback' | 'event' | 'application'> = {
  leads: 'leads',
  feedback: 'feedback',
  event: 'event',
  applications: 'application',
};

const CASES = ONBOARDING_DEMO_TEMPLATE_IDS.flatMap((id) => LOCALES.map((locale) => [id, locale] as const));

function build(id: OnboardingDemoTemplateId, locale: OnboardingDemoLocale, appUrl: string | null = APP) {
  return buildOnboardingDemo({ useCase: USE_CASE[id], locale, appUrl });
}

/** Every string in a config, wherever it sits. */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

/** Every key in a config, wherever it sits. */
function keys(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keys);
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => [k, ...keys(v)]);
  }
  return [];
}

/** Every image URL the config names: logos, background, option pictures. */
function imageUrls(config: FormConfig): string[] {
  return strings(config).filter((s) => /^https?:\/\//.test(s) && s !== 'https://');
}

describe('onboardingDemoTemplateFor', () => {
  it('maps every wizard use case to a template, `other` to leads', () => {
    expect(Object.fromEntries(ONBOARDING_USE_CASES.map((u) => [u, onboardingDemoTemplateFor(u)]))).toEqual({
      leads: 'leads',
      feedback: 'feedback',
      event: 'event',
      application: 'applications',
      other: 'leads',
    });
  });

  it('gives leads to a completion that named no use case', () => {
    expect(onboardingDemoTemplateFor(null)).toBe('leads');
    expect(onboardingDemoTemplateFor(undefined)).toBe('leads');
  });

  it('builds the leads demo for `other`', () => {
    const other = buildOnboardingDemo({ useCase: 'other', locale: 'es', appUrl: APP });
    expect(other.template).toBe('leads');
    expect(other.config).toEqual(build('leads', 'es').config);
  });
});

describe('onboardingDemoAssetBase', () => {
  it('serves the bank from the app origin, with no trailing slash', () => {
    expect(onboardingDemoAssetBase('https://app.forms.test/')).toBe('https://app.forms.test/onboarding-demo');
    expect(onboardingDemoAssetBase(' https://app.forms.test ')).toBe('https://app.forms.test/onboarding-demo');
  });

  it('keeps a path prefix', () => {
    expect(onboardingDemoAssetBase('https://host.test/forms/')).toBe('https://host.test/forms/onboarding-demo');
  });

  it('has no base without a usable origin', () => {
    for (const v of [undefined, null, '', '   ', 'not a url', 'ftp://host.test', 'javascript:alert(1)']) {
      expect(onboardingDemoAssetBase(v)).toBeNull();
    }
  });
});

describe.each(CASES)('the %s demo in %s', (id, locale) => {
  const demo = build(id, locale);

  it('parses against the v1 config contract, unchanged', () => {
    const result = formConfigSchema.safeParse(demo.config);
    expect(result.success ? null : result.error.issues).toBeNull();
    // Nothing the schema would strip: every field of the template is real.
    if (result.success) expect(result.data).toEqual(demo.config);
  });

  it('is already in the shape the builder edits', () => {
    expect(migrateRevealToStep(demo.config)).toBe(demo.config);
  });

  it('is in the language asked for, named as a demo', () => {
    expect(demo.config.language).toBe(locale);
    expect(demo.name).toBe(`Demo: ${demo.config.title}`);
    expect(demo.config.title?.trim()).toBeTruthy();
  });

  it('never redirects', () => {
    expect(keys(demo.config)).not.toContain('redirectUrl');
    expect(keys(demo.config)).not.toContain('redirectDelayMs');
  });

  it('uses unique step keys and asks something', () => {
    const stepKeys = demo.config.steps.map((s) => s.key);
    expect(stepKeys.length).toBeGreaterThan(0);
    expect(new Set(stepKeys).size).toBe(stepKeys.length);
  });

  it('names only images of its own bank, absolute on the app origin, that exist', () => {
    const urls = imageUrls(demo.config);
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url.startsWith(`${APP}/onboarding-demo/`)).toBe(true);
      expect(existsSync(`${BANK}${url.slice(`${APP}/onboarding-demo/`.length)}`)).toBe(true);
    }
    expect(strings(demo.config).some((s) => /unsplash|placehold/.test(s))).toBe(false);
  });

  it('carries the sample logo of its language on the form and the cover', () => {
    expect(demo.config.branding?.logo).toBe(`${APP}/onboarding-demo/logo-${locale}.png`);
    expect(demo.config.cover?.logo).toBe(`${APP}/onboarding-demo/logo-${locale}.png`);
    expect(demo.config.branding?.backgroundStyle).toBe('image');
  });

  it('has no em dash in its copy', () => {
    expect(strings(demo.config).filter((s) => /—|―|–/.test(s))).toEqual([]);
  });

  it('built without an origin, has no image and still parses', () => {
    const bare = build(id, locale, null).config;
    expect(imageUrls(bare)).toEqual([]);
    expect(bare.branding?.logo).toBeUndefined();
    expect(bare.branding?.backgroundImage).toBeUndefined();
    expect(bare.branding?.backgroundStyle).toBeUndefined();
    expect(bare.cover?.logo).toBeUndefined();
    // Picture options fall back to plain cards with their labels.
    demo.config.steps.forEach((step, i) => {
      if (!step.options?.some((o) => o.icon?.startsWith('https://'))) return;
      expect(bare.steps[i]!.options!.every((o) => o.icon === undefined)).toBe(true);
      expect(bare.steps[i]!.showIcons).toBe(false);
    });
    const result = formConfigSchema.safeParse(bare);
    expect(result.success ? null : result.error.issues).toBeNull();
  });

  it('is a fresh object per call', () => {
    expect(build(id, locale).config).not.toBe(demo.config);
  });
});

describe.each(ONBOARDING_DEMO_TEMPLATE_IDS)('the %s demo in both languages', (id) => {
  const es = build(id, 'es').config;
  const en = build(id, 'en').config;

  it('is the same form: same steps, types, scoring and look', () => {
    const shape = (c: FormConfig) =>
      c.steps.map((s) => ({
        type: s.type,
        required: s.required,
        options: s.options?.map((o) => ({ points: o.points, hasIcon: o.icon !== undefined })),
        sliderScoring: s.sliderScoring,
      }));
    expect(shape(en)).toEqual(shape(es));
    expect(en.outcomes?.map((o) => [o.minScore, o.maxScore])).toEqual(es.outcomes?.map((o) => [o.minScore, o.maxScore]));
    expect({ ...en.branding, logo: undefined }).toEqual({ ...es.branding, logo: undefined });
    expect(en.scoring).toEqual(es.scoring);
  });

  it('is translated, not copied', () => {
    const questions = (c: FormConfig) => c.steps.map((s) => s.question ?? s.reveal?.headline);
    expect(questions(en)).not.toEqual(questions(es));
  });
});
