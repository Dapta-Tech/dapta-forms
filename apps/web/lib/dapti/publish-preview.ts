import type { FormConfig, FormFont } from '@quill/engine';
import { resolveDesign } from '@quill/engine';
import type { DaptiBlock } from './dcb';
import { normalizeHex } from './choice-preview';

/**
 * The publish card Dapti shows after it saved a draft (`dcb-confirm` with
 * `Publicar` / `Publish`, and on dForms `Descartar cambios` / `Discard
 * changes`): what it publishes, drawn as two small pictures of the form's
 * first screen, the live one and the draft. Pure, so it is tested without a
 * browser.
 */

type ConfirmBlock = Extract<DaptiBlock, { type: 'dcb-confirm' }>;

/** The confirm labels of the publish card, in the languages Dapti writes it in. */
const PUBLISH_LABELS = new Set(['publicar', 'publish']);

/** Whether a confirm card publishes a form's draft. Its own button says so; a card that creates or deletes never does. */
export function isPublishCard(block: ConfirmBlock): boolean {
  return PUBLISH_LABELS.has(block.confirm.trim().toLowerCase());
}

/** The form a publish card is about: the one it names, else the one the conversation is about. */
export function publishCardFormId(block: ConfirmBlock, conversationFormId: string | null | undefined): string | null {
  if (!isPublishCard(block)) return null;
  return block.formId ?? conversationFormId ?? null;
}

/** A color or URL as the form would draw it: case and blanks do not make a change. */
function norm(v: string | null | undefined): string {
  return (v ?? '').trim().toLowerCase();
}

/** A color as the form would draw it: `#F00` and `#ff0000` are the same red. */
function normColor(v: string | null | undefined): string {
  return normalizeHex(v ?? undefined)?.toLowerCase() ?? norm(v);
}

/** The `resolveDesign` axes `designFacts` reads apart, with the colors that go with them. */
const READ_APART = new Set(['font', 'customFont', 'backgroundStyle', 'backgroundImage', 'backgroundOverlay', 'radius', 'buttonStyle', 'buttonFullWidth']);

/**
 * Every design setting of a form, each counted once. The axes go through
 * `resolveDesign`, so an absent value and its default are the same setting,
 * and a setting the form ignores (an overlay with no image) is not a change.
 * Axes the pictures do not draw (logo size, progress bar, width...) count
 * too: "the design does not change" is never said of a draft that changes one.
 */
function designFacts(config: FormConfig): Record<string, string> {
  const b = config.branding ?? {};
  const d = resolveDesign(b);
  const facts: Record<string, string> = {
    primaryColor: normColor(b.primaryColor),
    logo: norm(firstScreen(config).logo),
    background: normColor(b.background),
    foreground: normColor(b.foreground),
    buttonTextColor: d.buttonStyle === 'solid' ? normColor(b.buttonTextColor) : '',
    font: d.font === 'custom' ? `custom:${norm(d.customFont?.name)}:${norm(d.customFont?.url)}` : d.font,
    background_: `${d.backgroundStyle}:${norm(d.backgroundImage)}:${d.backgroundImage ? d.backgroundOverlay : ''}`,
    radius: d.radius,
    button: `${d.buttonStyle}:${d.buttonFullWidth}`,
  };
  for (const [key, value] of Object.entries(d)) {
    if (!READ_APART.has(key)) facts[`design.${key}`] = JSON.stringify(value ?? null);
  }
  return facts;
}

/** How many design settings the draft changes against the live form. */
export function designChangeCount(live: FormConfig, draft: FormConfig): number {
  const a = designFacts(live);
  const b = designFacts(draft);
  return Object.keys(a).filter((k) => a[k] !== b[k]).length;
}

/** A typeface as the publish card names and draws it: a curated face, or the author's own by its name. */
export interface DiffFont {
  font: FormFont;
  /** The family name of a custom face; null for a curated one. */
  customName: string | null;
}

/**
 * What the draft changes in the design, as the publish card's rows say it:
 * the buttons' color, the typeface and the logo, each from the live form to
 * the draft (null when that version sets none), and how many other design
 * settings change besides (radius, background, button style...). Read from
 * the same settings `designChangeCount` counts, never from Dapti's words.
 */
export interface DesignDiff {
  color: { from: string | null; to: string | null } | null;
  font: { from: DiffFont; to: DiffFont } | null;
  logo: { from: string | null; to: string | null } | null;
  /** Design settings that change and have no row of their own. */
  others: number;
}

function diffFont(config: FormConfig): DiffFont {
  const d = resolveDesign(config.branding ?? {});
  return { font: d.font, customName: d.font === 'custom' ? (d.customFont?.name?.trim() ?? null) : null };
}

/** The rows of what the draft changes against the live form, and the count of the rest. */
export function designDiff(live: FormConfig, draft: FormConfig): DesignDiff {
  const a = designFacts(live);
  const b = designFacts(draft);
  const changed = (key: string) => a[key] !== b[key];
  const color = changed('primaryColor')
    ? { from: live.branding?.primaryColor?.trim() || null, to: draft.branding?.primaryColor?.trim() || null }
    : null;
  const font = changed('font') ? { from: diffFont(live), to: diffFont(draft) } : null;
  const logo = changed('logo') ? { from: firstScreen(live).logo, to: firstScreen(draft).logo } : null;
  const rows = [color, font, logo].filter(Boolean).length;
  return { color, font, logo, others: designChangeCount(live, draft) - rows };
}

/** A value with its object keys in order, so two configs that differ only in key order read the same. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((k) => [k, sorted((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

/** Everything of a config but its design: no `branding`, and no cover logo (the Logo row says that one). */
function contentOf(config: FormConfig): string {
  const { branding: _branding, cover, ...rest } = config;
  // A cover that held only its logo is no cover at all once the logo is set apart.
  const coverRest = cover ? Object.fromEntries(Object.entries(cover).filter(([k, v]) => k !== 'logo' && v !== undefined)) : {};
  return JSON.stringify(sorted({ ...rest, cover: Object.keys(coverRest).length ? coverRest : null }));
}

/**
 * Whether the draft changes anything besides the design (a question, a text,
 * a setting): then the card keeps Dapti's own words under the design rows,
 * since the rows say nothing of it.
 */
export function contentChanged(live: FormConfig, draft: FormConfig): boolean {
  return contentOf(live) !== contentOf(draft);
}

/** Whether a live config was ever published: a form created unpublished has a live config with no steps. */
export function wasPublished(live: FormConfig | null | undefined): boolean {
  return Boolean(live && Array.isArray(live.steps) && live.steps.length > 0);
}

/** What the first screen of a form shows, for its small picture. */
export interface FirstScreen {
  /** The first question as the form asks it; empty when the form has none. */
  question: string;
  logo: string | null;
  /** The first question's own button text, when it has one. */
  buttonText: string | null;
  /** Whether the first question is also the last (its button submits). */
  single: boolean;
}

export function firstScreen(config: FormConfig): FirstScreen {
  const step = config.steps?.[0];
  const logo = config.branding?.logo?.trim() || config.cover?.logo?.trim() || null;
  return {
    question: step?.question?.trim() ?? '',
    logo,
    buttonText: step?.buttonText?.trim() || null,
    single: (config.steps?.length ?? 0) <= 1,
  };
}
