// @vitest-environment happy-dom
/**
 * The answers a person writes themselves: what they want the form for, under
 * "Something else", and an industry the list does not have. Plus the country
 * the phone field opens on, which the server resolves and hands in.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@quill/shared';
import { ONBOARDING_TEXT_MAX } from '@quill/types';

const save = vi.fn(async (_patch: Record<string, unknown>) => undefined);
const complete = vi.fn(async (_input: Record<string, unknown>) => ({ ok: false as const }));
const captured = vi.fn();
vi.mock('./actions', () => ({
  saveOnboardingStepAction: (patch: Record<string, unknown>) => save(patch),
  completeOnboardingAction: (input: Record<string, unknown>) => complete(input),
}));
vi.mock('@/lib/product-analytics', () => ({ captureEvent: (...a: unknown[]) => captured(...a) }));

import { OnboardingWizard } from './wizard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const m = getMessages('es').admin.onboarding;
let root: Root;
let host: HTMLDivElement;

const $ = <T extends HTMLElement>(sel: string) => host.querySelector<T>(sel);
const OWN = '[data-testid="onboarding-own-words"]';
const CREATE = '[data-testid="onboarding-create"]';
const question = () => $('.pf__question')!.textContent;
const cta = () => $<HTMLButtonElement>('.ob__cta');
const click = (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  return act(async () => (el as HTMLElement).click());
};
const card = (label: string) => [...host.querySelectorAll('[role="radio"]')].find((b) => b.textContent === label);
async function type(sel: string, value: string) {
  await act(async () => {
    const input = $<HTMLInputElement>(sel)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const key = (sel: string, k: string) =>
  act(async () => $(sel)!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));
const settle = () => act(async () => new Promise((r) => setTimeout(r, 20)));
const lastSave = () => save.mock.calls.at(-1)![0];

async function mount(cohort: 'cold' | 'dapta', phoneCountry: string | null = null) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(<OnboardingWizard messages={m} locale="es" cohort={cohort} chat phoneCountry={phoneCountry} />);
  });
}
/** Dapta's two questions: past the lead source, on "what do you want to use Forms for?". */
async function toUseCase() {
  await mount('dapta');
  await click($('[role="radio"]'));
  expect(question()).toBe(m.useCase.question);
}
async function toIndustry() {
  await mount('cold');
  await type('input[type="tel"]', '3001234567');
  await click(cta());
  expect(question()).toBe(m.industry.question);
}

beforeEach(() => {
  save.mockClear();
  complete.mockClear();
  captured.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe('"Otra cosa" in the use case', () => {
  it('opens a short text field in place of going on, and waits for it', async () => {
    await toUseCase();
    expect($(OWN)).toBeNull();
    const before = save.mock.calls.length;
    await click(card('Otra cosa'));
    expect(question()).toBe(m.useCase.question);
    expect(card('Otra cosa')!.getAttribute('aria-checked')).toBe('true');
    const field = $<HTMLInputElement>(OWN)!;
    expect(host.querySelector(`label[for="${field.id}"]`)!.textContent).toBe('Cuéntanos para qué');
    expect(field.maxLength).toBe(ONBOARDING_TEXT_MAX);
    expect(document.activeElement).toBe(field);
    expect(cta()!.disabled).toBe(true);
    await type(OWN, '   ');
    expect(cta()!.disabled).toBe(true);
    expect(save.mock.calls.length).toBe(before);
  });

  it('sends the text with the answer and with the completion, and only says "other" to the analytics', async () => {
    await toUseCase();
    await click(card('Otra cosa'));
    await type(OWN, '  Agendar visitas ');
    await click(cta());
    expect(lastSave()).toMatchObject({ useCase: 'other', purpose: 'Agendar visitas', lastStep: 'template' });
    await click($(CREATE));
    await settle();
    expect(complete.mock.calls[0]![0]).toMatchObject({ useCase: 'other', purpose: 'Agendar visitas', start: 'chat' });
    expect(captured).toHaveBeenCalledWith('onboarding_step_answered', expect.objectContaining({ step_key: 'use_case', value: 'other' }));
    expect(JSON.stringify(captured.mock.calls)).not.toContain('visitas');
  });

  it('goes on with Enter too, once there is something written', async () => {
    await toUseCase();
    await click(card('Otra cosa'));
    await key(OWN, 'Enter');
    expect($(CREATE)).toBeNull();
    await type(OWN, 'Agendar visitas');
    await key(OWN, 'Enter');
    expect($(CREATE)).not.toBeNull();
  });

  it('any other card still goes on with the tap, and takes the text back out', async () => {
    await toUseCase();
    await click(card('Otra cosa'));
    await type(OWN, 'Agendar visitas');
    await click(card('Recibir feedback'));
    expect($(CREATE)).not.toBeNull();
    expect(lastSave()).toMatchObject({ useCase: 'feedback' });
    expect(lastSave()).not.toHaveProperty('purpose');
    await click($(CREATE));
    await settle();
    expect(complete.mock.calls[0]![0]).toMatchObject({ useCase: 'feedback', purpose: null });
  });

  it('going back finds the text where it was, ready to change', async () => {
    await toUseCase();
    await click(card('Otra cosa'));
    await type(OWN, 'Agendar visitas');
    await click(cta());
    await click($('button.pf__back'));
    expect($<HTMLInputElement>(OWN)!.value).toBe('Agendar visitas');
    await type(OWN, 'Reservar mesas');
    await click(cta());
    expect(lastSave()).toMatchObject({ useCase: 'other', purpose: 'Reservar mesas' });
  });

  it('draws the cards with icons of the app, no emoji', async () => {
    await toUseCase();
    expect(host.querySelectorAll('[role="radio"] .pi')).toHaveLength(5);
    expect($('.pf__fields')!.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});

describe('an industry the list does not have', () => {
  const COMBO = '[role="combobox"]';
  const options = () => [...host.querySelectorAll('[role="option"] button')].map((b) => b.textContent);

  it('is offered as typed, and travels as "other" plus the text', async () => {
    await toIndustry();
    await type(COMBO, 'Agricultura');
    expect(options()).toEqual(['Usar “Agricultura”']);
    await click($('[role="option"] button'));
    expect(question()).toBe(m.industry.question);
    expect($<HTMLInputElement>(OWN)!.value).toBe('Agricultura');
    await click(cta());
    expect(lastSave()).toMatchObject({ industry: 'other', industryText: 'Agricultura', lastStep: 'crm' });
    expect(JSON.stringify(captured.mock.calls)).not.toContain('Agricultura');
  });

  it('is taken with Enter as well', async () => {
    await toIndustry();
    await type(COMBO, ' Agricultura ');
    await key(COMBO, 'Enter');
    expect($<HTMLInputElement>(OWN)!.value).toBe('Agricultura');
  });

  it('"Otra industria" from the list can be completed, and can be left as it is', async () => {
    await toIndustry();
    await type(COMBO, 'otra');
    await click([...host.querySelectorAll('[role="option"] button')].find((b) => b.textContent === 'Otra industria'));
    expect($<HTMLInputElement>(OWN)!.value).toBe('');
    expect(cta()!.disabled).toBe(false);
    await click(cta());
    expect(lastSave()).toMatchObject({ industry: 'other', industryText: '' });
  });

  it('an industry of the list asks for nothing more, accents or not', async () => {
    await toIndustry();
    await type(COMBO, 'tecnologia y');
    expect(options()).toEqual([m.industry.options.it_services]);
    await click($('[role="option"] button'));
    expect($(OWN)).toBeNull();
    await click(cta());
    expect(lastSave()).toMatchObject({ industry: 'it_services' });
    expect(lastSave()).not.toHaveProperty('industryText');
  });
});

describe('the country the phone opens on', () => {
  const dial = () => $('.pf-phone__dial')!.textContent;

  it.each([
    ['CO', '+57'],
    ['EC', '+593'],
  ])('is the one the server knows (%s)', async (country, code) => {
    await mount('cold', country);
    expect(dial()).toBe(code);
  });

  it('falls back to the language when the server knows none', async () => {
    await mount('cold');
    expect(dial()).toBe('+52');
  });
});

describe('what the last screen promises', () => {
  it.each([
    ['es', 'Vamos a crear tu primer form'],
    ['en', "We'll build your first form"],
  ] as const)('the first form, not a sample (%s)', (locale, title) => {
    const t = getMessages(locale).admin.onboarding.templates;
    expect(t.question).toBe(title);
    expect(`${t.question} ${t.helper}`).not.toMatch(/sample|ejemplo|demo/i);
  });
});
