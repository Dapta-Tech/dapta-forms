import { isHiddenStep, runtimeScreens, screenIds, screensActive, type FormConfig, type FormStep } from '@quill/engine';
import { PREVIEW_COVER_KEY } from '@/lib/preview-cover';

/**
 * What a draft changes in the CONTENT of a form (its questions, its cover, its
 * ending), and the screen that shows each change: what the publish card says
 * in one line and pictures before and after. The design has its own reading
 * (`designDiff`). Pure: two configs in, a list out.
 */

/** One screen of a form, as the card pictures it. */
export type PictureScreen = { kind: 'cover' } | { kind: 'step'; key: string } | { kind: 'ending' };

export type ContentChangeKind =
  /** A question that is new, gone, or only somewhere else. */
  | 'added'
  | 'removed'
  | 'moved'
  /** What changed in a question: its answer type, its words, its options, when it shows, anything else. */
  | 'answer'
  | 'text'
  | 'options'
  | 'logic'
  | 'settings'
  | 'cover'
  | 'ending'
  /** Anything else of the form: its language, its layout, its scores. */
  | 'form';

export interface ContentChange {
  kind: ContentChangeKind;
  /** The question's number, as the builder counts them: in the draft, or in the live form for one that is gone. */
  n: number | null;
  /** Where each version shows it; null when that version has no such screen. */
  live: PictureScreen | null;
  draft: PictureScreen | null;
  /** What the preview opens to show it (a step's key, or the cover's); null leaves it at its start. */
  openKey: string | null;
}

/** A value with its object keys in order and its empty fields left out: what two equal settings share however they were saved. */
function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => [k, plain(v)] as const)
      .filter(([, v]) => v !== null && v !== undefined && v !== '')
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return Object.fromEntries(entries);
  }
  return value;
}
const same = (a: unknown, b: unknown) => JSON.stringify(plain({ v: a })) === JSON.stringify(plain({ v: b }));

/** A question without its key and with "not required" and "no such field" read alike. */
function contentOf(step: FormStep): Record<string, unknown> {
  const { key: _key, required, ...rest } = step;
  return { ...rest, ...(required ? { required } : {}) };
}

const TEXT: (keyof FormStep)[] = ['question', 'helper', 'placeholder', 'placeholders', 'fieldLabels', 'buttonText', 'sliderUnitLabel', 'reveal'];
const LOGIC: (keyof FormStep)[] = ['showWhen', 'hideWhen', 'goto', 'terminal', 'hidden', 'screenGroup'];
/** What a person reads of the options; their values and their points are settings. */
const shownOptions = (step: FormStep) => (step.options ?? []).map((o) => ({ label: o.label, icon: o.icon }));

/** The one thing to say of a question that changed: what a respondent would notice first. */
function kindOf(live: FormStep, draft: FormStep): ContentChangeKind {
  const changed = (keys: (keyof FormStep)[]) => keys.some((k) => !same(live[k], draft[k]));
  if (live.type !== draft.type) return 'answer';
  if (changed(TEXT)) return 'text';
  if (!same(shownOptions(live), shownOptions(draft))) return 'options';
  if (changed(LOGIC)) return 'logic';
  return 'settings';
}

/** Whether a form opens on a cover (the renderer's own rule). */
const hasCover = (config: FormConfig) => Boolean(config.cover && config.cover.enabled !== false);

/** The first screen a respondent sees: the cover, else the first question; null for a form with nothing. */
export function firstPicture(config: FormConfig): PictureScreen | null {
  if (hasCover(config)) return { kind: 'cover' };
  const first = runtimeScreens(config, {})[0]?.[0] ?? config.steps?.[0];
  return first ? { kind: 'step', key: first.key } : null;
}

const at = (key: string): PictureScreen => ({ kind: 'step', key });

function stepChanges(live: FormStep[], draft: FormStep[]): ContentChange[] {
  const before = new Map(live.map((s) => [s.key, s]));
  const after = new Set(draft.map((s) => s.key));
  // A question whose key changed in place is that question, written again.
  const pairedWith = (step: FormStep, i: number): FormStep | undefined => {
    const own = before.get(step.key);
    if (own) return own;
    const there = live[i];
    return live.length === draft.length && there && !after.has(there.key) ? there : undefined;
  };
  const changes: ContentChange[] = [];
  const paired = new Set<string>();
  draft.forEach((step, i) => {
    const was = pairedWith(step, i);
    if (!was) {
      changes.push({ kind: 'added', n: i + 1, live: null, draft: at(step.key), openKey: step.key });
      return;
    }
    paired.add(was.key);
    if (same(contentOf(was), contentOf(step))) return;
    changes.push({ kind: kindOf(was, step), n: i + 1, live: at(was.key), draft: at(step.key), openKey: step.key });
  });
  live.forEach((step, i) => {
    if (paired.has(step.key)) return;
    const next = draft[Math.min(i, draft.length - 1)];
    changes.push({ kind: 'removed', n: i + 1, live: at(step.key), draft: null, openKey: next?.key ?? null });
  });
  if (changes.length) return changes;
  const moved = draft.findIndex((step, i) => live[i]!.key !== step.key && before.has(step.key));
  if (moved < 0) return [];
  const key = draft[moved]!.key;
  return [{ kind: 'moved', n: moved + 1, live: at(key), draft: at(key), openKey: key }];
}

/** A cover without its logo, which the design rows say; none at all when nothing else is set. */
function coverOf(config: FormConfig): unknown {
  const { logo: _logo, ...rest } = config.cover ?? {};
  const cover = plain(rest) as Record<string, unknown>;
  return Object.keys(cover).length ? cover : null;
}

/** The rest of a form, without what the list above reads and the builder's own notes (where its canvas drew each step). */
function restOf(config: FormConfig): unknown {
  const { branding: _b, cover: _c, steps: _s, ending: _e, logicLayout: _l, ...rest } = config as FormConfig & { logicLayout?: unknown };
  return rest;
}

/**
 * Every content change of the draft, the one to picture first: the questions in
 * their order, then the cover, the ending and the rest of the form.
 */
export function contentChanges(live: FormConfig, draft: FormConfig): ContentChange[] {
  const changes = stepChanges(live.steps ?? [], draft.steps ?? []);
  let form = !same(restOf(live), restOf(draft));
  if (!same(coverOf(live), coverOf(draft))) {
    const was = hasCover(live) && coverOf(live) !== null;
    const is = hasCover(draft) && coverOf(draft) !== null;
    // A cover that is off still holds the banner every screen wears.
    if (!was && !is) form = true;
    else
      changes.push({
        kind: 'cover',
        n: null,
        live: was ? { kind: 'cover' } : null,
        draft: is ? { kind: 'cover' } : null,
        openKey: is ? PREVIEW_COVER_KEY : null,
      });
  }
  // The preview cannot open on the ending: it starts where it always does.
  if (!same(live.ending, draft.ending)) changes.push({ kind: 'ending', n: null, live: { kind: 'ending' }, draft: { kind: 'ending' }, openKey: null });
  if (form) changes.push({ kind: 'form', n: null, live: firstPicture(live), draft: firstPicture(draft), openKey: null });
  return changes;
}

/** The most questions a picture of one page or of a full screen draws: more never fit it. */
const MAX_PICTURED = 4;

/**
 * The questions the screen of `key` shows from that one on: itself, what is
 * under it on its screen (`screenGroup`), or what follows on one page. With
 * their texts as a respondent who answered nothing reads them.
 */
export function pictureSteps(config: FormConfig, key: string): FormStep[] {
  const shown = new Map(runtimeScreens(config, {}).flat().map((s) => [s.key, s]));
  const i = config.steps.findIndex((s) => s.key === key);
  if (i < 0) return [];
  const own = config.steps[i]!;
  const id = screenIds(config).get(key) ?? null;
  const rest = config.steps.slice(i + 1).filter((s) => !isHiddenStep(s));
  let more: FormStep[] = [];
  if (!screensActive(config)) more = rest;
  else if (id !== null) {
    const ids = screenIds(config);
    const end = rest.findIndex((s) => ids.get(s.key) !== id);
    more = end < 0 ? rest : rest.slice(0, end);
  }
  return [own, ...more].slice(0, MAX_PICTURED).map((s) => shown.get(s.key) ?? s);
}
