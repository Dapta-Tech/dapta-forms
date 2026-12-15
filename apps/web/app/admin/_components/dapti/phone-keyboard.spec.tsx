// @vitest-environment happy-dom
// @vitest-environment-options {"settings":{"disableIframePageLoading":true}}
/** The phone's keyboard as the home reads it: whether it is open, and for which field. */
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePhoneKeyboard } from './phone-keyboard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
let viewport: EventTarget & { height: number; scale: number };

function Page({ narrow }: { narrow: boolean }) {
  const preview = useRef<HTMLDivElement | null>(null);
  const keyboard = usePhoneKeyboard(narrow, preview);
  return (
    <div id="page" data-keyboard={keyboard ?? 'closed'}>
      <div data-testid="dapti-dock">
        <textarea id="composer" />
      </div>
      <input id="website" />
      <button id="send">Enviar</button>
      <div ref={preview}>
        <iframe id="frame" title="preview" />
      </div>
    </div>
  );
}

const el = (id: string) => host.querySelector<HTMLElement>(`#${id}`)!;
const keyboard = () => el('page').dataset.keyboard;
const draw = (narrow = true) => act(async () => root.render(<Page narrow={narrow} />));
const focus = (id: string) =>
  act(async () => {
    el(id).focus();
    await new Promise((r) => setTimeout(r, 40));
  });
async function visible(height: number, scale = 1) {
  Object.assign(viewport, { height, scale });
  await act(async () => void viewport.dispatchEvent(new Event('resize')));
}

beforeEach(() => {
  viewport = Object.assign(new EventTarget(), { height: 700, scale: 1 });
  vi.stubGlobal('visualViewport', viewport);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('usePhoneKeyboard', () => {
  it.each([
    ['composer', 'composer'],
    ['website', 'aside'],
  ])('open on #%s reads %s, and closed once the keyboard goes', async (id, expected) => {
    await draw();
    await focus(id);
    expect(keyboard()).toBe('closed');
    await visible(380);
    expect(keyboard()).toBe(expected);
    await visible(700);
    expect(keyboard()).toBe('closed');
  });

  it('reads a field of the form inside the preview', async () => {
    await draw();
    const inside = document.createElement('input');
    const frame = el('frame');
    Object.defineProperty(frame, 'contentDocument', { configurable: true, value: { activeElement: inside } });
    Object.defineProperty(document, 'activeElement', { configurable: true, get: () => frame });
    await visible(380);
    expect(keyboard()).toBe('aside');
    Reflect.deleteProperty(document, 'activeElement');
  });

  it('keeps what it was opened for while a button takes the focus', async () => {
    await draw();
    await focus('website');
    await visible(380);
    await focus('send');
    expect(keyboard()).toBe('aside');
  });

  it('is not a browser bar coming or going, nor a zoom', async () => {
    await draw();
    await focus('website');
    await visible(620);
    expect(keyboard()).toBe('closed');
    await visible(350, 2);
    expect(keyboard()).toBe('closed');
  });

  it('says nothing on a desktop', async () => {
    await draw(false);
    await focus('website');
    await visible(380);
    expect(keyboard()).toBe('closed');
  });
});
