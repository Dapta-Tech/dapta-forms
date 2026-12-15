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

async function mount(freeText = false) {
  await act(async () =>
    root.render(
      <SearchableDropdown
        options={OPTIONS}
        value=""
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

  it('finds an option typed without its accents', async () => {
    await mount();
    await type('tecnologia');
    expect(rows()).toEqual(['Tecnología']);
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
