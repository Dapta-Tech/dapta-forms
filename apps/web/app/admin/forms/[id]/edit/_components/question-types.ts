/**
 * The builder's question-type model: the visual gallery groups + the mapping
 * from a gallery choice to a real `FormStep`. "Single choice" and "Multiple
 * choice" both compile to the engine's `multiple_choice` type, differing only by
 * the additive `selectionMode` flag (single = radios, multiple = checkboxes);
 * "Dropdown" stays its own type. Icons are PrimeIcons (verified present).
 */
import type { FormConfig, FormFieldType, FormStep } from '@quill/engine';
import { createEmptyStep, inlineLinksPlainText } from '@quill/engine';
import { getMessages, t } from '@quill/shared';
import { clientLocale } from '@/lib/client-locale';
import type { BuilderMessages, GalleryItemId } from './builder-messages';

export interface GalleryItem {
  id: GalleryItemId;
  type: FormFieldType;
  selectionMode?: 'single' | 'multiple';
  icon: string;
}

export type GalleryGroup = 'contact' | 'choice' | 'text' | 'content';

/** The gallery, grouped by intent (order mirrors the mockup). */
export const GALLERY: Record<GalleryGroup, GalleryItem[]> = {
  contact: [
    { id: 'name', type: 'name', icon: 'pi-user' },
    { id: 'email', type: 'email', icon: 'pi-envelope' },
    { id: 'phone', type: 'phone', icon: 'pi-phone' },
    { id: 'checkbox', type: 'checkbox', icon: 'pi-verified' },
  ],
  choice: [
    { id: 'single', type: 'multiple_choice', selectionMode: 'single', icon: 'pi-circle' },
    { id: 'multiple', type: 'multiple_choice', selectionMode: 'multiple', icon: 'pi-check-square' },
    { id: 'dropdown', type: 'dropdown', icon: 'pi-chevron-down' },
  ],
  text: [
    { id: 'short', type: 'text', icon: 'pi-minus' },
    { id: 'long', type: 'textarea', icon: 'pi-align-left' },
    { id: 'url', type: 'url', icon: 'pi-globe' },
    { id: 'slider', type: 'slider', icon: 'pi-sliders-h' },
    { id: 'file', type: 'file', icon: 'pi-paperclip' },
  ],
  content: [
    { id: 'message', type: 'message', icon: 'pi-comment' },
    { id: 'reveal', type: 'reveal', icon: 'pi-sparkles' },
    { id: 'scheduler', type: 'scheduler', icon: 'pi-calendar-plus' },
  ],
};

export const GALLERY_GROUPS: GalleryGroup[] = ['contact', 'choice', 'text', 'content'];

/** The PrimeIcons glyph that represents a step in the spine / map / settings. */
export function iconForStep(step: Pick<FormStep, 'type' | 'selectionMode'>): string {
  switch (step.type) {
    case 'name':
      return 'pi-user';
    case 'email':
      return 'pi-envelope';
    case 'phone':
      return 'pi-phone';
    case 'dropdown':
      return 'pi-chevron-down';
    case 'multiple_choice':
      return step.selectionMode === 'multiple' ? 'pi-check-square' : 'pi-circle';
    case 'slider':
      return 'pi-sliders-h';
    case 'textarea':
      return 'pi-align-left';
    case 'text':
      return 'pi-minus';
    case 'file':
      return 'pi-paperclip';
    case 'url':
      return 'pi-globe';
    case 'message':
      return 'pi-comment';
    case 'reveal':
      return 'pi-sparkles';
    case 'scheduler':
      return 'pi-calendar-plus';
    case 'checkbox':
      return 'pi-verified';
    default:
      return 'pi-stop';
  }
}

/**
 * How a step names itself in a LIST (the spine, the mobile strip): its question
 * text, else something the author can still recognize.
 *
 * A reveal asks nothing, so `question` is always blank on one — falling back to
 * "Type your question…" labelled every reveal card as an unfinished question.
 * Its headline is its identity; failing that, the type name.
 */
export function stepListLabel(step: FormStep, m: BuilderMessages): string {
  // A checkbox lists its text with each inline link as its visible text.
  const question = (step.type === 'checkbox' ? inlineLinksPlainText(step.question ?? '') : step.question)?.trim();
  if (question) return question;
  if (step.type === 'reveal') {
    return step.reveal?.headline?.trim() || m.gallery.items.reveal.title;
  }
  return m.canvas.titlePlaceholder;
}

/** Contact-type steps auto-detected for the spine badge + "doesn't score" hint. */
export function isContactType(type: FormFieldType): boolean {
  return type === 'name' || type === 'email' || type === 'phone';
}

/** Choice-family steps that carry editable options + point chips. */
export function hasOptions(type: FormFieldType): boolean {
  return type === 'dropdown' || type === 'multiple_choice';
}

/**
 * Types whose answer can actually earn points, and therefore the only ones with
 * a scoring control to show (V5-A11). Scoring needs a bounded answer space to
 * attach points to: choice options carry a `points` column, a slider carries
 * `sliderScoring` ranges. Free text has neither, so the panel used to render a
 * scoring section on `text`/`textarea` steps with no way to set anything —
 * a control that looked broken rather than inapplicable.
 */
export function isScorableType(type: FormFieldType): boolean {
  return hasOptions(type) || type === 'slider';
}

/** Steps that collect no answer — no key, no validation, no scoring (V5-B3). */
export function isInputlessType(type: FormFieldType): boolean {
  return type === 'message' || type === 'reveal';
}

/**
 * The label a new option starts with ("Option 3"). Respondents read it, so it
 * speaks the FORM's language; a form on Auto (no language) has none to follow
 * and takes the editor's, like the rest of the canvas. Only the label: the
 * stored value is `option_3` in every language, which is what the engine's
 * `isDerivedOptionValue` knows as a value nobody wrote.
 */
export function newOptionLabel(n: number, language: FormConfig['language']): string {
  return t(getMessages(language ?? clientLocale()).admin.editor.options.newLabel, { n });
}

/**
 * Build a fresh step from a gallery pick — reuses the engine's `createEmptyStep`
 * (unique key + per-type defaults) then applies the gallery's `selectionMode`
 * and the form language's option label.
 */
export function stepFromGalleryItem(
  item: GalleryItem,
  taken: ReadonlySet<string>,
  language: FormConfig['language'],
): FormStep {
  const step = createEmptyStep(item.type, taken);
  if (step.options) step.options = step.options.map((o, i) => ({ ...o, label: newOptionLabel(i + 1, language) }));
  if (item.type === 'multiple_choice') {
    step.selectionMode = item.selectionMode ?? 'single';
  }
  return step;
}

/**
 * A step's gallery id, so any surface can show its localized kind ("Single
 * choice", "Email"...) from the one catalog the gallery already owns.
 */
export function galleryIdForStep(step: Pick<FormStep, 'type' | 'selectionMode'>): GalleryItemId {
  switch (step.type) {
    case 'name':
      return 'name';
    case 'email':
      return 'email';
    case 'phone':
      return 'phone';
    case 'dropdown':
      return 'dropdown';
    case 'multiple_choice':
      return step.selectionMode === 'multiple' ? 'multiple' : 'single';
    case 'slider':
      return 'slider';
    case 'textarea':
      return 'long';
    case 'url':
      return 'url';
    case 'file':
      return 'file';
    case 'message':
      return 'message';
    case 'reveal':
      return 'reveal';
    case 'scheduler':
      return 'scheduler';
    case 'checkbox':
      return 'checkbox';
    case 'text':
    default:
      return 'short';
  }
}
