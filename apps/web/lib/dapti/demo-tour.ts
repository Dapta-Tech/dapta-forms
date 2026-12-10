import type { FormConfig } from '@quill/engine';

/**
 * The onboarding demo on the Dapti home (`lib/dapti/script.ts`): what the page
 * says the demo form has, read from its real config, and the screens the
 * preview walks through to show it. No model: the demo was built by code from
 * a template (`packages/db/src/templates/onboarding-demo.ts`), and everything
 * here is read off that config, so a template that changes changes what the
 * page says by itself.
 *
 * Pure (no React, no fetch): the server reads it on arrival (app/admin/page.tsx)
 * and the resource hub's script reads it when it creates its demo; either way
 * it is kept with the script's state, so a reload draws the same list.
 */

type FormStep = FormConfig['steps'][number];

/** What the demo shows off, in the words the page names them with (`script.demo.capabilities`). */
export const DEMO_CAPABILITIES = [
  'cover',
  'logo',
  'background',
  'emoji_options',
  'image_options',
  'slider',
  'dropdown',
  'long_text',
  'file',
  'contact',
  'reveal',
  'scoring',
] as const;
export type DemoCapability = (typeof DEMO_CAPABILITIES)[number];

/** One screen of the preview's walk: the step it opens (`DEMO_COVER_KEY` for the cover) and what it shows. */
export interface DemoTourStop {
  key: string;
  capability: DemoCapability;
}

/** The demo the script shows: the form, what it has, and the walk through it. */
export interface DaptiScriptDemo {
  formId: string;
  /** In the order the build animation names them. */
  capabilities: DemoCapability[];
  /** In the order the form shows them. */
  stops: DemoTourStop[];
}

/**
 * The key the preview reads as "the cover" (`PreviewFrame`'s `focus`). No step
 * key can be it: keys are words of the config, never wrapped in underscores.
 * Defined here, in a module with no React, so the server can read it too.
 */
export const DEMO_COVER_KEY = '__cover__';

/** How long each screen of the walk stays, in ms. */
export const DEMO_TOUR_STEP_MS = 3000;

/** The most screens a walk shows: past this it stops being a glance. */
export const DEMO_TOUR_MAX_STOPS = 6;

/**
 * The build's pace (`useDaptiScript`): Dapti writes for a moment (`typingMs`,
 * the same dots as a turn), then names what the demo has one capability at a
 * time, each first in progress and then done (`itemMs`), about a second each
 * and the whole list in 6 to 10 seconds whatever its length, then a short
 * beat (`settleMs`) before it says the form is ready.
 */
export const DEMO_BUILD_MIN_MS = 6000;
export const DEMO_BUILD_MAX_MS = 10_000;
export function demoBuildTiming(count: number): { typingMs: number; itemMs: number; settleMs: number; totalMs: number } {
  const n = Math.max(1, count);
  const listMs = Math.min(DEMO_BUILD_MAX_MS, Math.max(DEMO_BUILD_MIN_MS, n * 1000));
  const itemMs = Math.round(listMs / n);
  const typingMs = 900;
  const settleMs = 600;
  return { typingMs, itemMs, settleMs, totalMs: typingMs + n * itemMs + settleMs };
}

/**
 * The screen of the preview a capability opens once it is built: its own stop
 * of the walk; the logo and the background on the cover, where they show; the
 * score on the reveal, which shows its result. Null keeps the screen before it
 * (an open answer, which the walk never stops on).
 */
export function demoBuildScreen(demo: DaptiScriptDemo, capability: DemoCapability): string | null {
  const stop = (c: DemoCapability) => demo.stops.find((s) => s.capability === c)?.key ?? null;
  const own = stop(capability);
  if (own) return own;
  if (capability === 'logo' || capability === 'background') return stop('cover');
  if (capability === 'scoring') return stop('reveal');
  return null;
}

/** An option's icon that is a picture (a URL), not an emoji. */
function isPicture(icon: unknown): boolean {
  return typeof icon === 'string' && /^(https?:\/\/|\/)/.test(icon.trim());
}

/** What one step shows off, or null when it is an ordinary question. */
function stepCapability(step: FormStep): DemoCapability | null {
  switch (step.type) {
    case 'multiple_choice':
    case 'checkbox': {
      const icons = step.showIcons ? (step.options ?? []).map((o) => o.icon).filter((i) => typeof i === 'string' && i.trim()) : [];
      if (!icons.length) return null;
      return icons.some(isPicture) ? 'image_options' : 'emoji_options';
    }
    case 'slider':
      return 'slider';
    case 'dropdown':
      return 'dropdown';
    case 'textarea':
      return 'long_text';
    case 'file':
      return 'file';
    case 'email':
    case 'phone':
    case 'name':
      return 'contact';
    case 'reveal':
      return 'reveal';
    default:
      return null;
  }
}

/** The demo as the script keeps it: what its config has and where each thing is. */
export function demoFromConfig(formId: string, config: FormConfig): DaptiScriptDemo {
  const capabilities: DemoCapability[] = [];
  const stops: DemoTourStop[] = [];
  const add = (c: DemoCapability) => {
    if (!capabilities.includes(c)) capabilities.push(c);
  };
  const hasCover = config.cover != null && config.cover.enabled !== false;
  if (hasCover) {
    add('cover');
    stops.push({ key: DEMO_COVER_KEY, capability: 'cover' });
  }
  if (config.branding?.logo || (hasCover && config.cover?.logo)) add('logo');
  if (config.branding?.backgroundImage) add('background');
  for (const step of config.steps ?? []) {
    const c = stepCapability(step);
    if (!c || capabilities.includes(c)) continue;
    add(c);
    // A long text is a plain box: named in the list, not worth a screen of the walk.
    if (c !== 'long_text' && typeof step.key === 'string' && step.key) stops.push({ key: step.key, capability: c });
  }
  if (config.scoring?.enabled && (config.outcomes?.length ?? 0) > 0) add('scoring');
  // The cover and the reveal frame the walk; the screens between are cut first.
  let shown = stops;
  if (shown.length > DEMO_TOUR_MAX_STOPS) {
    const last = shown[shown.length - 1]!;
    shown = [...shown.slice(0, DEMO_TOUR_MAX_STOPS - 1), last];
  }
  return { formId, capabilities, stops: shown };
}

const FORM_ID = /^[A-Za-z0-9_-]{1,100}$/;

/** A kept demo as the script reads it back, or null when it is not one (storage edited, an older build). */
export function readDemo(value: unknown): DaptiScriptDemo | null {
  const d = value as Partial<DaptiScriptDemo> | null;
  if (!d || typeof d !== 'object' || typeof d.formId !== 'string' || !FORM_ID.test(d.formId)) return null;
  const capabilities = Array.isArray(d.capabilities)
    ? d.capabilities.filter((c): c is DemoCapability => (DEMO_CAPABILITIES as readonly unknown[]).includes(c))
    : [];
  const stops = Array.isArray(d.stops)
    ? d.stops.filter(
        (s): s is DemoTourStop =>
          !!s && typeof s.key === 'string' && (DEMO_CAPABILITIES as readonly unknown[]).includes(s.capability),
      )
    : [];
  return { formId: d.formId, capabilities, stops };
}
