// @vitest-environment happy-dom
/**
 * `useLogoTone`: the address says at once, the pixels (when they may be read)
 * win. dapta.ai's header logo has a plain name (`dapta_logo.png`) and is white
 * on transparent: only its pixels tell, and its server allows reading them.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLogoTone } from './logo-backdrop';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** What the probe image does once its src is set. */
let behavior: 'load' | 'error' = 'load';
/** The pixels the canvas hands back; a throw stands for a tainted canvas. */
let pixels: (() => number[]) | null = null;
const loaded: string[] = [];

class FakeImage {
  crossOrigin = '';
  referrerPolicy = '';
  decoding = '';
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(value: string) {
    loaded.push(value);
    queueMicrotask(() => (behavior === 'load' ? this.onload?.() : this.onerror?.()));
  }
}

let root: Root;
let host: HTMLDivElement;
const realCreate = document.createElement.bind(document);

beforeEach(() => {
  behavior = 'load';
  pixels = null;
  loaded.length = 0;
  vi.stubGlobal('Image', FakeImage);
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    if (tag !== 'canvas') return realCreate(tag);
    return {
      width: 0,
      height: 0,
      getContext: () =>
        pixels
          ? {
              drawImage: () => {},
              getImageData: () => ({ data: pixels!() }),
            }
          : null,
    } as unknown as HTMLCanvasElement;
  }) as typeof document.createElement);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Probe({ src }: { src: string | null }) {
  return <span data-tone={useLogoTone(src)} />;
}

async function tone(src: string | null): Promise<string | null> {
  host = realCreate('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Probe src={src} />));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return host.querySelector('span')!.getAttribute('data-tone');
}

const white = () => [...Array(64).fill([0, 0, 0, 0]).flat(), ...Array(36).fill([240, 240, 240, 255]).flat()];

describe('useLogoTone', () => {
  it('reads a white logo with a plain name off its pixels, asking for them with CORS', async () => {
    pixels = white;
    expect(await tone('https://dapta.ai/wp-content/uploads/2024/12/dapta_logo.png')).toBe('light');
    expect(loaded).toEqual(['https://dapta.ai/wp-content/uploads/2024/12/dapta_logo.png']);
  });

  it('falls back to the name when the pixels may not be read (tainted canvas, refused CORS)', async () => {
    pixels = () => {
      throw new Error('SecurityError');
    };
    expect(await tone('https://acme.co/logo-white.png')).toBe('light');
    await act(async () => root.unmount());
    behavior = 'error';
    expect(await tone('https://acme.co/logo-white.png')).toBe('light');
  });

  it('the pixels win over the name', async () => {
    pixels = () => [...Array(60).fill([0, 0, 0, 0]).flat(), ...Array(40).fill([10, 10, 10, 255]).flat()];
    expect(await tone('https://acme.co/logo-white.png')).toBe('dark');
  });

  it('stays dark when nothing can be learned, and asks nothing without an image', async () => {
    behavior = 'error';
    expect(await tone('https://acme.co/logo.png')).toBe('dark');
    await act(async () => root.unmount());
    loaded.length = 0;
    expect(await tone(null)).toBe('dark');
    expect(loaded).toEqual([]);
  });
});
