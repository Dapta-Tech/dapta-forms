// @vitest-environment happy-dom
/**
 * The builder preview finishes without sending (`dryRun`): its network fence
 * parks every submit forever, so a preview that reached the end used to sit on
 * "Submitting..." until the retries ran out. The onboarding demo's walk got
 * there with no click at all, because it ends on a reveal, which finishes the
 * form by itself. With `dryRun` the ending shows at once, scored here, and the
 * server is never called; without it the real submit runs, as ever.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/font/google', () => {
  const font = () => ({ className: 'font', variable: '--font', style: { fontFamily: 'font' } });
  return {
    DM_Sans: font,
    Figtree: font,
    Fraunces: font,
    Hanken_Grotesk: font,
    JetBrains_Mono: font,
    Inter: font,
    Manrope: font,
    Playfair_Display: font,
    Poppins: font,
    Space_Grotesk: font,
    Work_Sans: font,
  };
});

const actions = vi.hoisted(() => ({
  submitForm: vi.fn(),
  recordEvent: vi.fn(async () => undefined),
  recordEvents: vi.fn(async () => undefined),
  recordBooking: vi.fn(async () => undefined),
  presignUpload: vi.fn(async () => ({ ok: false })),
}));
vi.mock('./transport', () => actions);

import { FormRenderer } from './form-renderer';
import { VerticalFormRenderer } from './vertical-form-renderer';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let el: HTMLDivElement;

beforeEach(() => {
  window.sessionStorage.clear();
  actions.submitForm.mockReset();
  // The fence's answer: a submit that never settles.
  actions.submitForm.mockImplementation(() => new Promise(() => {}));
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(async () => {
  await act(async () => root?.unmount());
  el?.remove();
  vi.unstubAllGlobals();
});

async function mount(node: React.ReactNode) {
  el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root.render(node));
}

async function wait(ms: number) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

const button = () =>
  [...el.querySelectorAll<HTMLButtonElement>('button.pf__btn')].find((b) => !b.classList.contains('pf__back'))!;
const text = () => el.textContent ?? '';

/** The demo's shape: a question, then a reveal that ends the form, scored. */
const revealLast = {
  version: 1,
  steps: [
    { key: 'size', type: 'multiple_choice', question: 'Team size?', options: [{ label: 'Big', value: 'big', score: 10 }] },
    { key: 'result', type: 'reveal', question: 'Result', reveal: { enabled: true, durationMs: 120 } },
  ],
  scoring: { enabled: true },
  outcomes: [{ id: 'hot', label: 'Hot', minScore: 5, message: 'You are a great fit' }, { id: 'cold', label: 'Cold', minScore: 0, maxScore: 4, message: 'Not a fit yet' }],
} as never;

describe('the builder preview finishes without sending (dryRun)', () => {
  it('a reveal that ends the form shows the ending, never "Submitting", and calls no one', async () => {
    // Opened on the reveal, as the demo walk does (`startAt`).
    await mount(<FormRenderer accountCode="acme" slug="demo" name="Demo" config={revealLast} startAt={1} dryRun />);
    expect(el.querySelector('.pf--reveal')).not.toBeNull();
    await wait(400);
    expect(text()).not.toContain('Submitting');
    expect(el.querySelector('.pf-done__inner')).not.toBeNull();
    // Scored from the answers here: opened on the reveal, nothing was answered.
    expect(text()).toContain('Not a fit yet');
    expect(actions.submitForm).not.toHaveBeenCalled();
  });

  it('the last button on the slides shows the ending at once', async () => {
    const config = { version: 1, steps: [{ key: 'email', type: 'email', question: 'Email?' }] } as never;
    await mount(<FormRenderer accountCode="acme" slug="demo" name="Demo" config={config} dryRun />);
    await act(async () => typeInto(el.querySelector<HTMLInputElement>('.pf__fields input')!, 'laura@example.com'));
    await act(async () => button().click());
    await wait(0);
    expect(el.querySelector('.pf-done__inner')).not.toBeNull();
    expect(text()).not.toContain('Submitting');
    expect(actions.submitForm).not.toHaveBeenCalled();
  });

  it('the one-page layout shows the ending at once', async () => {
    const config = { version: 1, layout: 'vertical', steps: [{ key: 'email', type: 'email', question: 'Email?' }] } as never;
    await mount(<VerticalFormRenderer accountCode="acme" slug="demo" name="Demo" config={config} dryRun />);
    await act(async () => typeInto(el.querySelector<HTMLInputElement>('.pf-v__question input')!, 'laura@example.com'));
    await act(async () => button().click());
    await wait(0);
    expect(el.querySelector('.pf-done__inner')).not.toBeNull();
    expect(actions.submitForm).not.toHaveBeenCalled();
  });

  it('without dryRun (the public page) the reveal still submits for real', async () => {
    await mount(<FormRenderer accountCode="acme" slug="demo" name="Demo" config={revealLast} startAt={1} />);
    await wait(400);
    expect(actions.submitForm).toHaveBeenCalledTimes(1);
    expect(el.querySelector('.pf-done__inner')).toBeNull();
  });
});
