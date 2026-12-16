// @vitest-environment happy-dom
/**
 * The small pictures of a form on the chat's cards are the public form's own
 * screens: every question type keeps the mark the form draws it with. How each
 * one looks is checked in a real browser (qa/e2e/v25-dapti-renders.spec.ts).
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { FORM_FIELD_TYPES, type FormConfig, type FormFieldType, type FormStep } from '@quill/engine';
import type { PictureScreen } from '@/lib/dapti/form-change';
import FormPicture from './dapti-form-picture';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
let host: HTMLDivElement | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
});

async function draw(config: Partial<FormConfig>, screen: PictureScreen) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<FormPicture config={{ version: 1, steps: [], ...config } as FormConfig} name="Registro" screen={screen} locale="es" />));
}
const q = (sel: string) => host!.querySelector<HTMLElement>(sel);

const options = [
  { label: 'Uno', value: 'a' },
  { label: 'Dos', value: 'b' },
];
/** What each type is told by: one entry per type, so a new type fails here until it has a picture. */
const MARKS: Record<FormFieldType, { step?: Partial<FormStep>; mark: string }> = {
  text: { mark: 'input[type="text"].pf-input' },
  name: { mark: '.pf-name-fields .pf-input + .pf-input' },
  email: { mark: 'input[type="email"]' },
  phone: { mark: 'input[type="tel"]' },
  url: { mark: 'input[type="url"]' },
  dropdown: { step: { options }, mark: '[class*="pf-dropdown"], [class*="pf-select"], [role="combobox"]' },
  multiple_choice: { step: { options }, mark: '.pf-choice-list + .pf-choice-list' },
  slider: { step: { min: 1, max: 10 }, mark: '.pf-slider input[type="range"]' },
  textarea: { mark: 'textarea' },
  message: { step: { helper: 'Texto' }, mark: '.pf-message__body' },
  reveal: { step: { reveal: { enabled: true, headline: 'Un momento' } } as Partial<FormStep>, mark: '.pf-reveal__headline' },
  scheduler: { mark: '.pf-pic__calendar' },
  file: { mark: '.pf-upload' },
  checkbox: { mark: 'input[type="checkbox"]' },
};

describe('a picture of each question type', () => {
  it.each(FORM_FIELD_TYPES.map((t) => [t]))('%s', async (type) => {
    const { step, mark } = MARKS[type];
    await draw({ steps: [{ key: 'q1', type, question: `La de ${type}`, ...step } as FormStep] }, { kind: 'step', key: 'q1' });
    expect(q(mark), type).not.toBeNull();
    if (type !== 'reveal') expect(host!.textContent).toContain(`La de ${type}`);
    // A picture, not a form: nothing in it is reached by keyboard, pointer or screen reader.
    expect(host!.firstElementChild!.hasAttribute('inert')).toBe(true);
    expect(host!.firstElementChild!.getAttribute('aria-hidden')).toBe('true');
    expect(host!.contains(document.activeElement)).toBe(false);
  });

  it('multiple choice as cards, and the button only where the form has one', async () => {
    const steps = [{ key: 'q1', type: 'multiple_choice', question: 'X', optionLayout: 'cards', options }] as FormStep[];
    await draw({ steps }, { kind: 'step', key: 'q1' });
    expect(q('.pf-choice-icon')).not.toBeNull();
    // One pick moves on by itself.
    expect(q('.pf__btn')).toBeNull();
  });
});

describe('the other screens', () => {
  it('the cover with its own words and button', async () => {
    await draw({ cover: { headline: 'Agenda tu cita', subheadline: 'Hoy mismo', ctaText: 'Empezar' } }, { kind: 'cover' });
    expect(q('.pf__title')!.textContent).toBe('Agenda tu cita');
    expect(q('.pf__btn')!.textContent).toBe('Empezar');
  });
  it('the ending', async () => {
    await draw({ ending: { headline: 'Gracias', body: 'Te escribimos' } } as Partial<FormConfig>, { kind: 'ending' });
    expect(q('.pf-done__title')!.textContent).toBe('Gracias');
    expect(q('a')).toBeNull();
  });
  it('the ending of one result', async () => {
    const outcomes = [{ id: 'good', label: 'Calificas', message: 'Te llamamos' }, { id: 'low', label: 'Otra vez será' }];
    await draw({ outcomes, ending: { headline: 'Gracias', body: 'Te escribimos' } } as Partial<FormConfig>, { kind: 'ending', outcome: 'good' });
    expect(q('.pf-done__title')!.textContent).toBe('Calificas');
    expect(q('.pf-done__body')!.textContent).toBe('Te llamamos');
  });
  it('one page reads its questions from the left, as the real form does', async () => {
    await draw({ layout: 'vertical', steps: [{ key: 'q1', type: 'text', question: 'P1' }] as FormStep[] }, { kind: 'step', key: 'q1' });
    expect(q('.pf')!.getAttribute('data-pf-align')).toBe('left');
  });
  it('a screen of several questions keeps them and its one button', async () => {
    const steps = [1, 2, 3].map((n) => ({ key: `q${n}`, type: 'text', question: `P${n}`, screenGroup: 'screen_1' })) as FormStep[];
    await draw({ steps }, { kind: 'step', key: 'q2' });
    expect([...host!.querySelectorAll('.pf__question')].map((e) => e.textContent)).toEqual(['P2', 'P3']);
    expect(host!.querySelectorAll('.pf__btn')).toHaveLength(1);
  });
});
