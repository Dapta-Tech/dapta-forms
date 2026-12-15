// @vitest-environment happy-dom
// @vitest-environment-options {"settings":{"disableIframePageLoading":true}}
/**
 * The preview frame in its two fits, rendered:
 *
 *  - `device` (the builder and the desktop chat): the form at a preset width,
 *    scaled into the panel, with the address bar and the long position label;
 *  - `panel` (the chat's Preview tab on a phone): the form at the panel's own
 *    size and scale 1, no address bar, and the short "n/total" label.
 *
 * And `focus`: a new tick moves the frame to the screen that holds the key.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FormConfig } from '@quill/engine';
import { getMessages } from '@quill/shared';
import { PREVIEW_CHANNEL } from '@/app/preview/protocol';
import { PreviewFrame } from './preview-frame';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const m = getMessages('es').admin.editor.preview;
const STAGE = { width: 340, height: 600 };

class FakeResizeObserver {
  observe() {}
  disconnect() {}
  unobserve() {}
}

const configOf = (keys: string[]): FormConfig =>
  ({ version: 1, steps: keys.map((key) => ({ key, type: 'text', question: `Pregunta ${key}` })) }) as unknown as FormConfig;

let root: Root | undefined;
let host: HTMLDivElement | undefined;

type Props = Partial<Parameters<typeof PreviewFrame>[0]>;

async function render(props: Props = {}) {
  if (!host) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  }
  await act(async () => {
    root!.render(
      <PreviewFrame
        device="mobile"
        onDeviceChange={() => {}}
        publicPath="/acme/f/leads"
        config={configOf(['a', 'b', 'c'])}
        name="Leads"
        locale="es"
        layout="slides"
        m={m}
        {...props}
      />,
    );
  });
}

const q = (sel: string) => host!.querySelector(sel) as HTMLElement | null;

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    ...STAGE,
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: STAGE.width,
    bottom: STAGE.height,
    toJSON: () => ({}),
  } as DOMRect);
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('PreviewFrame fit', () => {
  it('device: draws the preset width scaled into the stage, with the address bar and the long label', async () => {
    await render();
    const frame = q('[data-testid="preview-iframe"]')!;
    expect(frame.style.width).toBe('390px');
    expect(frame.style.height).toBe('844px');
    expect(frame.style.transform).not.toBe('scale(1)');
    expect(q('[data-testid="preview-copy-link"]')).not.toBeNull();
    expect(q('[data-testid="preview-position"]')!.textContent).toBe(`${m.step} 1 ${m.of} 3`);
  });

  it('panel: draws the form at the stage size and scale 1, without the address bar', async () => {
    await render({ fit: 'panel', deviceSwitch: false });
    const frame = q('[data-testid="preview-iframe"]')!;
    expect(frame.style.width).toBe(`${STAGE.width}px`);
    expect(frame.style.height).toBe(`${STAGE.height}px`);
    expect(frame.style.transform).toBe('scale(1)');
    // No bezel: the box around the frame is exactly the frame.
    expect(frame.parentElement!.style.width).toBe(`${STAGE.width}px`);
    expect(q('[data-testid="preview-copy-link"]')).toBeNull();
    expect(q('[data-testid="preview-viewport"]')).toBeNull();
  });

  it('panel: gives up the height floor on a phone, where the keyboard leaves less than it', async () => {
    const stage = () => q('[data-testid="preview-iframe"]')!.closest('.flex-1.overflow-hidden')!;
    await render({ fit: 'panel', deviceSwitch: false });
    expect(stage().classList.contains('max-md:min-h-0')).toBe(true);
    await render({ fit: 'device' });
    expect(stage().classList.contains('max-md:min-h-0')).toBe(false);
  });

  it('panel: reads the position as n/total, with the long form for assistive tech', async () => {
    await render({ fit: 'panel', deviceSwitch: false });
    const position = q('[data-testid="preview-position"]')!;
    expect(position.textContent).toBe('1/3');
    expect(position.getAttribute('aria-label')).toBe(`${m.step} 1 ${m.of} 3`);
    await act(async () => q('[data-testid="preview-next"]')!.click());
    expect(position.textContent).toBe('2/3');
  });
});

describe('PreviewFrame focus', () => {
  it('moves to the screen of a focused key on each new tick, and posts it into the frame', async () => {
    await render({ focus: { key: 'a', tick: 0 } });
    expect(q('[data-testid="preview-position"]')!.textContent).toBe(`${m.step} 1 ${m.of} 3`);

    // The frame says it is listening; from then on every config is posted.
    const frame = q('[data-testid="preview-iframe"]') as HTMLIFrameElement;
    const posted: { screen?: unknown; config?: FormConfig }[] = [];
    // The frame's document is not loaded here: a stand-in window records what is posted.
    const target = { postMessage: (data: unknown) => posted.push(data as { screen?: unknown }) } as unknown as Window;
    Object.defineProperty(frame, 'contentWindow', { configurable: true, get: () => target });
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', { data: { channel: PREVIEW_CHANNEL, type: 'ready' }, origin: window.location.origin, source: target }),
      );
    });

    // A fourth step, focused: the frame starts there.
    await render({ config: configOf(['a', 'b', 'c', 'd']), focus: { key: 'd', tick: 1 } });
    expect(q('[data-testid="preview-position"]')!.textContent).toBe(`${m.step} 4 ${m.of} 4`);
    expect(posted.at(-1)?.screen).toBe(3);
    // The config and the screen go out together: never the new form on the old screen.
    expect(posted.filter((p) => p.config?.steps.length === 4).map((p) => p.screen)).toEqual([3]);

    // The person walks back; the same key focused again moves the frame again.
    await act(async () => q('[data-testid="preview-prev"]')!.click());
    expect(q('[data-testid="preview-position"]')!.textContent).toBe(`${m.step} 3 ${m.of} 4`);
    await render({ config: configOf(['a', 'b', 'c', 'd']), focus: { key: 'd', tick: 2 } });
    expect(q('[data-testid="preview-position"]')!.textContent).toBe(`${m.step} 4 ${m.of} 4`);

    // An unknown key keeps the screen shown.
    await act(async () => q('[data-testid="preview-prev"]')!.click());
    await render({ config: configOf(['a', 'b', 'c', 'd']), focus: { key: 'zzz', tick: 3 } });
    expect(q('[data-testid="preview-position"]')!.textContent).toBe(`${m.step} 3 ${m.of} 4`);
  });
});

describe('PreviewFrame with a host bar', () => {
  it('hands the pager and Restart to the bar, draws no toolbar, and drops the inner border', async () => {
    let parts: Parameters<NonNullable<Props['bar']>>[0] | null = null;
    await render({
      fit: 'panel',
      hideAddressBar: true,
      deviceSwitch: false,
      bar: (p) => {
        parts = p;
        return <div data-testid="host-bar">{p.pager}</div>;
      },
    });
    expect(q('[data-testid="host-bar"]')).not.toBeNull();
    // The toolbar's own controls are gone; the pager is in the bar.
    expect(q('[data-testid="preview-restart"]')).toBeNull();
    expect(q('[data-testid="preview-inert"]')).toBeNull();
    expect(q('[data-testid="host-bar"] [data-testid="preview-position"]')!.textContent).toBe('1/3');
    expect(q('[data-testid="preview-position"]')!.getAttribute('aria-label')).toBe(`${m.step} 1 ${m.of} 3`);
    expect(parts!.inert).toBe(m.inert);
    expect(parts!.restartLabel).toBe('Reiniciar la vista previa');
    // Next, then Restart: back on the first screen.
    await act(async () => q('[data-testid="preview-next"]')!.click());
    expect(q('[data-testid="preview-position"]')!.textContent).toBe('2/3');
    await act(async () => parts!.restart());
    expect(q('[data-testid="preview-position"]')!.textContent).toBe('1/3');
    // The card is the frame: no second border around the form.
    const box = q('[data-testid="preview-iframe"]')!.closest('.overflow-hidden.bg-card')!;
    expect(box.className).not.toContain('border-input');
  });

  it('hands no pager for a one page form, and a disabled one for a single screen', async () => {
    let pager: unknown = 'unset';
    await render({ fit: 'panel', layout: 'vertical', bar: (p) => ((pager = p.pager), null) });
    expect(pager).toBeNull();
    await render({ fit: 'panel', layout: 'slides', config: configOf(['a']), bar: (p) => <div>{p.pager}</div> });
    expect((q('[data-testid="preview-prev"]') as HTMLButtonElement).disabled).toBe(true);
    expect((q('[data-testid="preview-next"]') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('PreviewFrame hidePosition', () => {
  // The onboarding demo's bar over the preview counts its own stops ("2 of
  // 5"); the pager under it counted screens ("Step 1 of 6"). While the host
  // shows its position, the pager's is out of sight, its room kept.
  for (const fit of ['device', 'panel'] as const) {
    it(`${fit}: keeps the arrows and the room, hides the position, and brings it back`, async () => {
      await render({ fit, hidePosition: true });
      const position = q('[data-testid="preview-position"]')!;
      expect(position.className).toContain('invisible');
      expect(position.getAttribute('aria-hidden')).toBe('true');
      expect(q('[data-testid="preview-next"]')).not.toBeNull();
      await render({ fit, hidePosition: false });
      expect(q('[data-testid="preview-position"]')!.className).not.toContain('invisible');
      expect(q('[data-testid="preview-position"]')!.hasAttribute('aria-hidden')).toBe(false);
    });
  }

  it('in a host bar too', async () => {
    await render({ fit: 'panel', hidePosition: true, bar: (p) => <div data-testid="host-bar">{p.pager}</div> });
    expect(q('[data-testid="host-bar"] [data-testid="preview-position"]')!.className).toContain('invisible');
  });
});
