// @vitest-environment happy-dom
/**
 * A slider nobody touched is not an answer.
 *
 * A native range always holds a number, so the form used to send where the
 * handle happened to rest (a 0, most of the time) as if the person had chosen
 * it. Both layouts, with the server actions mocked: what the submit and the
 * partial save carry, what a required slider asks for, and every way to answer
 * one, the number it starts on included.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@quill/shared';

// `next/font/google` resolves at build time and has no runtime in vitest.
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

const m = getMessages('en').renderer;

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/acme/f/quote');
  vi.clearAllMocks();
  actions.submitForm.mockImplementation(async () => ({ ok: true, score: 0, outcome: null }));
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
  host?.remove();
  vi.unstubAllGlobals();
});

async function settle() {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

type Layout = 'slides' | 'one page' | 'screen';

/** A form of one slider, alone, on one page, or on a screen with another question. */
async function mount(layout: Layout, slider: Record<string, unknown> = {}, config: Record<string, unknown> = {}) {
  const group = layout === 'screen' ? { screenGroup: 'one' } : {};
  const steps = [
    { key: 'rating', type: 'slider', question: 'Rating?', min: 0, max: 10, ...group, ...slider },
    ...(layout === 'slides' ? [] : [{ key: 'why', type: 'text', question: 'Why?', ...group }]),
  ];
  const Renderer = layout === 'one page' ? VerticalFormRenderer : FormRenderer;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <Renderer
        accountCode="acme"
        slug="f"
        name="F"
        config={{ version: 1, ...(layout === 'one page' ? { layout: 'vertical' } : {}), steps, ...config } as never}
        locale="en"
      />,
    ),
  );
  await settle();
}

const range = () => host.querySelector<HTMLInputElement>('input[type="range"]')!;
const number = () => host.querySelector('.pf-slider__pill-num')?.textContent ?? null;
const send = async () => {
  const button = [...host.querySelectorAll<HTMLButtonElement>('button.pf__btn')].find(
    (b) => !b.classList.contains('pf__back'),
  )!;
  await act(async () => button.click());
  await settle();
};
type Body = { data: Record<string, unknown>; partial?: boolean };
const bodies = (): Body[] =>
  actions.submitForm.mock.calls.map((c) => (c as unknown[]).find((a) => a && typeof a === 'object' && 'data' in a) as Body);

/** A drag or an arrow key, as the browser reports it: the value moves, then `input`. */
const move = async (to: number) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(range(), String(to));
    range().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
};
/** A click on the handle: no `input`, nothing moved. */
const click = async () => {
  await act(async () => range().click());
  await settle();
};
/**
 * A finger on the track, lifted or turned into a scroll, as Chrome reports it:
 * no click, and `input` (the value under the finger) as soon as it lands,
 * before anyone knows if it will scroll. `change` comes last, either way. With
 * no `at`, it lands on the handle and nothing moves.
 */
const pointer = (type: string, pointerType = 'touch') =>
  act(async () => {
    range().dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerType }));
  });
/** `pen`: a stylus scrolls the page from the slider the way a finger does. */
const touch = async (end: 'pointerup' | 'pointercancel', at?: number, pointerType = 'touch') => {
  await pointer('pointerdown', pointerType);
  if (at !== undefined) await move(at);
  await pointer(end, pointerType);
  await act(async () => {
    range().dispatchEvent(new Event('touchend', { bubbles: true }));
    if (at !== undefined) range().dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
};
const press = async (key: string) => {
  await act(async () => {
    range().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    range().dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));
  });
  await settle();
};

describe.each<Layout>(['slides', 'one page', 'screen'])('a slider in %s', (layout) => {
  it('optional and untouched: the form goes through with no value for it', async () => {
    await mount(layout);
    await send();
    expect(bodies()).toHaveLength(1);
    expect(bodies()[0]!.data).not.toHaveProperty('rating');
  });

  it('untouched with a default: where the handle starts is not an answer', async () => {
    await mount(layout, { default: 8 });
    expect(range().value).toBe('8');
    await send();
    expect(bodies()[0]!.data).not.toHaveProperty('rating');
  });

  it('required and untouched: asks to move it and sends nothing', async () => {
    await mount(layout, { required: true });
    await send();
    expect(actions.submitForm).not.toHaveBeenCalled();
    expect(host.textContent).toContain(m.errors.slider);
    expect(range().getAttribute('aria-invalid')).toBe('true');
  });

  it('required, then answered: the error goes and the number is sent', async () => {
    await mount(layout, { required: true });
    await send();
    await move(7);
    expect(host.textContent).not.toContain(m.errors.slider);
    await send();
    expect(bodies()[0]!.data.rating).toBe(7);
  });

  it.each([
    ['click', click],
    ['tap', () => touch('pointerup')],
  ])('a 0 chosen on purpose with a %s is sent', async (_name, choose) => {
    await mount(layout, { required: true });
    await choose();
    expect(number()).toBe('0');
    await send();
    expect(bodies()[0]!.data.rating).toBe(0);
  });

  it('a 0 reached by moving back is sent', async () => {
    await mount(layout, { required: true });
    await move(3);
    await move(0);
    await send();
    expect(bodies()[0]!.data.rating).toBe(0);
  });

  it.each(['Home', 'ArrowLeft', ' '])('the key "%s" at the start chooses the number it starts on', async (key) => {
    await mount(layout, { required: true });
    await press(key);
    await send();
    expect(bodies()[0]!.data.rating).toBe(0);
  });

  it.each([
    ['handle', 'touch', undefined],
    ['track', 'touch', 6],
    ['track', 'pen', 6],
  ])('a scroll that starts on its %s answers nothing (%s)', async (_name, pointerType, at) => {
    await mount(layout);
    await touch('pointercancel', at, pointerType);
    expect(number()).toBeNull();
    expect(range().value).toBe('0');
    expect(range().style.getPropertyValue('--pf-progress')).toBe('0%');
    await send();
    expect(bodies()[0]!.data).not.toHaveProperty('rating');
  });

  it('a scroll that starts on it keeps the number already chosen', async () => {
    await mount(layout);
    await move(3);
    await touch('pointercancel', 6);
    expect(number()).toBe('3');
    expect(range().value).toBe('3');
    await send();
    expect(bodies()[0]!.data.rating).toBe(3);
  });

  it('a finger on the track shows the number at once, and lifting it answers', async () => {
    await mount(layout);
    await pointer('pointerdown');
    await move(6);
    expect(number()).toBe('6');
    await move(7);
    await pointer('pointerup');
    expect(number()).toBe('7');
    await send();
    expect(bodies()[0]!.data.rating).toBe(7);
  });

  it('a finger lifted with no pointerup still answers', async () => {
    await mount(layout);
    await pointer('pointerdown');
    await move(6);
    await act(async () => {
      range().dispatchEvent(new Event('touchend', { bubbles: true }));
    });
    await send();
    expect(bodies()[0]!.data.rating).toBe(6);
  });

  it('after a scroll that started on it, it can still be answered', async () => {
    await mount(layout);
    await touch('pointercancel', 6);
    await touch('pointerup', 4);
    expect(number()).toBe('4');
    await send();
    expect(bodies()[0]!.data.rating).toBe(4);
  });

  it('passing over it with Tab answers nothing', async () => {
    await mount(layout);
    await press('Tab');
    expect(number()).toBeNull();
    await send();
    expect(bodies()[0]!.data).not.toHaveProperty('rating');
  });

  it('looks and reads as not answered until it is', async () => {
    await mount(layout, { default: 4 });
    expect(number()).toBeNull();
    expect(host.querySelector('.pf-slider__prompt')!.textContent).toBe(m.sliderPrompt);
    expect(range().getAttribute('aria-valuetext')).toBe(m.sliderPrompt);
    expect(range().style.getPropertyValue('--pf-progress')).toBe('0%');
    await move(5);
    expect(number()).toBe('5');
    expect(host.querySelector('.pf-slider__prompt')).toBeNull();
    expect(range().getAttribute('aria-valuetext')).toBeNull();
    expect(range().style.getPropertyValue('--pf-progress')).toBe('50%');
  });

  it('a link that prefills it answers it', async () => {
    window.history.replaceState(null, '', '/acme/f/quote?rating=6');
    await mount(layout, { required: true });
    expect(number()).toBe('6');
    await send();
    expect(Number(bodies()[0]!.data.rating)).toBe(6);
  });
});

describe('a partial save', () => {
  it.each([
    // After the slider on slides, so it has been on screen; the first question on one page, where all are.
    ['slides', FormRenderer, { partialSubmitAfterStep: 2 }],
    ['one page', VerticalFormRenderer, { layout: 'vertical', partialSubmitAfterStep: 1 }],
  ] as const)('in %s carries no value for a slider nobody touched', async (_name, Renderer, extra) => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    const steps = [
      { key: 'email', type: 'email', question: 'Email?' },
      { key: 'rating', type: 'slider', question: 'Rating?', min: 0, max: 10 },
      { key: 'why', type: 'text', question: 'Why?' },
    ];
    await act(async () =>
      root.render(
        <Renderer
          accountCode="acme"
          slug="f"
          name="F"
          config={{ version: 1, ...extra, steps } as never}
          locale="en"
        />,
      ),
    );
    await settle();
    const email = host.querySelector<HTMLInputElement>('input[type="email"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(email, 'ana@example.com');
      email.dispatchEvent(new Event('input', { bubbles: true }));
      email.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    await settle();
    if (Renderer === FormRenderer) {
      await send();
      await send();
    }
    const partial = bodies().find((b) => b.partial);
    expect(partial?.data).toMatchObject({ email: 'ana@example.com' });
    for (const body of bodies()) expect(body.data).not.toHaveProperty('rating');
  });

  // One page saves the answer the moment it is given, so a number taken back
  // when the scroll starts would already have been sent.
  it('is not sent by a scroll that starts on the slider, and is by a tap', async () => {
    await mount('one page', {}, { partialSubmitAfterStep: 1 });
    await touch('pointercancel', 6);
    await touch('pointercancel', 5, 'pen');
    expect(actions.submitForm).not.toHaveBeenCalled();
    await touch('pointerup', 4);
    expect(bodies()).toHaveLength(1);
    expect(bodies()[0]).toMatchObject({ partial: true, data: { rating: 4 } });
  });
});
