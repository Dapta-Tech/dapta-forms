// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SearchableDropdown } from './searchable-dropdown';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OPTIONS = [
  { value: 'retail', label: 'Comercio' },
  { value: 'it', label: 'Tecnología' },
];
let root: Root;
let host: HTMLDivElement;
const onSelect = vi.fn();
const onPick = vi.fn();

async function mount(freeText = false, value = '') {
  await act(async () =>
    root.render(
      <SearchableDropdown
        options={OPTIONS}
        value={value}
        onSelect={onSelect}
        placeholder="Buscar"
        emptyLabel="Nada"
        {...(freeText ? { freeText: { label: 'Usar “{text}”', onPick } } : {})}
      />,
    ),
  );
}
const input = () => host.querySelector('input')!;
const rows = () => [...host.querySelectorAll('[role="option"]')].map((r) => r.textContent);
async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
/** Type as a keyboard does: over the selection, at the caret. */
const keys = (text: string) => {
  const { value, selectionStart, selectionEnd } = input();
  return type(value.slice(0, selectionStart ?? 0) + text + value.slice(selectionEnd ?? value.length));
};
const press = (k: string) =>
  act(async () => input().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  onSelect.mockClear();
  onPick.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe('a dropdown that takes only its own options (every public form)', () => {
  it('says nothing matches, and Enter picks nothing', async () => {
    await mount();
    await type('Agricultura');
    expect(rows()).toEqual(['Nada']);
    await press('Enter');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('searches as it always has: any case, the accents as written', async () => {
    await mount();
    await type('TECNOLOGÍA');
    expect(rows()).toEqual(['Tecnología']);
    await type('tecnologia');
    expect(rows()).toEqual(['Nada']);
  });

  it('leaves the caret of a chosen answer alone', async () => {
    await mount(false, 'retail');
    await act(async () => input().focus());
    await keys('x');
    expect(input().value).toBe('Comerciox');
  });
});

describe('a dropdown that also takes what was typed', () => {
  it('offers it only when no option matches', async () => {
    await mount(true);
    await type('com');
    expect(rows()).toEqual(['Comercio']);
    await press('Enter');
    expect(onPick).not.toHaveBeenCalled();
    await type('  Agricultura ');
    expect(rows()).toEqual(['Usar “Agricultura”']);
    await act(async () => host.querySelector<HTMLButtonElement>('[role="option"] button')!.click());
    expect(onPick.mock.calls).toEqual([['Agricultura']]);
    expect(onSelect).not.toHaveBeenCalled();
    expect(host.querySelector('[role="listbox"]')).toBeNull();
  });

  it('finds an option typed without its accents, before offering the text', async () => {
    await mount(true);
    await type('tecnologia');
    expect(rows()).toEqual(['Tecnología']);
  });

  it.each([
    ['getting to the field', async () => input().focus()],
    [
      'clicking it, still focused from the pick',
      async () => {
        input().focus();
        // A press inside the selected name would drop the selection AFTER the
        // click (Chromium), so it is not let through.
        expect(input().dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))).toBe(false);
        input().setSelectionRange(3, 3);
        input().click();
      },
    ],
  ])('typing over a chosen answer replaces it: %s', async (_how, reach) => {
    await mount(true, 'retail');
    await act(reach);
    await keys('Agricultura');
    expect(input().value).toBe('Agricultura');
    expect(rows()).toEqual(['Usar “Agricultura”']);
  });

  it('a double click that drops the selection still lets typing replace the chosen answer', async () => {
    await mount(true, 'retail');
    await act(async () => {
      input().dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail: 1 }));
      input().focus();
      input().click();
      input().dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail: 2 }));
      input().click();
      input().dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, detail: 2 }));
      // However the browser ends a double click, the caret may sit inside the name.
      input().setSelectionRange(3, 3);
    });
    /** A key as a browser types it: `beforeinput`, then its own insertion unless that was taken. */
    const typeKey = async (k: string) => {
      let go = true;
      await act(async () => {
        go = input().dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: k, bubbles: true, cancelable: true }));
      });
      if (go) await keys(k);
    };
    for (const k of 'Agro') await typeKey(k);
    expect(input().value).toBe('Agro');
    expect(rows()).toEqual(['Usar “Agro”']);
  });

  it('a second click on the field keeps the chosen answer selected, so typing still replaces it', async () => {
    await mount(true, 'retail');
    const click = () =>
      act(async () => {
        input().dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        input().focus();
        // Chromium drops the selection on the release, after the click, when the
        // press fell inside it, unless the release is not let through.
        const dropped = input().dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
        input().click();
        if (dropped) input().setSelectionRange(3, 3);
      });
    await click();
    await click();
    await keys('Agricultura');
    expect(input().value).toBe('Agricultura');
    // Their own text keeps the caret where they put it.
    expect(input().dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }))).toBe(true);
  });

  it('typing right after a pick replaces it too, and what is being typed is never selected', async () => {
    await mount(true);
    await act(async () => input().focus());
    await type('com');
    expect(input().selectionStart).toBe(input().selectionEnd);
    expect(input().dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))).toBe(true);
    await act(async () => host.querySelector<HTMLButtonElement>('[role="option"] button')!.click());
    expect(onSelect).toHaveBeenCalledWith('retail');
    await mount(true, 'retail');
    await keys('Agricultura');
    expect(input().value).toBe('Agricultura');
    input().setSelectionRange(3, 3);
    await act(async () => input().click());
    expect(input().selectionStart).toBe(3);
  });

  it('reaches that row with the arrows', async () => {
    await mount(true);
    await type('Agricultura');
    await press('ArrowDown');
    await act(async () => new Promise((r) => requestAnimationFrame(() => r(undefined))));
    expect(document.activeElement?.textContent).toBe('Usar “Agricultura”');
  });

  it('writes the text as it is, whatever it holds', async () => {
    await mount(true);
    await type('$& {text}');
    expect(rows()).toEqual(['Usar “$& {text}”']);
  });
});
