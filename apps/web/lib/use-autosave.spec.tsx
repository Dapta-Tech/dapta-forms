// @vitest-environment happy-dom
/**
 * `useAutosave` on the way out of the page. A tab that leaves while a save
 * conflict is open must not fire the keepalive flush (the server can only
 * refuse it), but still asks before dropping the edits; once the editor has
 * loaded the saved version (`markClean`), leaving is silent.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaveOutcome } from './autosave-controller';
import { flushOpenEditors, useAutosave, type Autosave } from './use-autosave';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLDivElement | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  vi.useRealTimers();
});

beforeEach(() => vi.useFakeTimers());

function mount(save: () => Promise<SaveOutcome>) {
  const beacon = vi.fn();
  const backup = { write: vi.fn(), clear: vi.fn() };
  const ref: { current: Autosave | null } = { current: null };
  function Editor() {
    ref.current = useAutosave<string>({
      getSnapshot: () => 'snapshot',
      validate: () => ({ ok: true }),
      save,
      beacon,
      backup,
      debounceMs: 100,
    });
    return null;
  }
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<Editor />));
  return { beacon, backup, autosave: () => ref.current as Autosave };
}

/** Fire `beforeunload` the way a browser would and report what the page asked for. */
function leave(): { prevented: boolean } {
  const event = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
  window.dispatchEvent(event);
  return { prevented: event.defaultPrevented };
}

describe('useAutosave on unload', () => {
  it('dirty and not in conflict: beacon and prompt', () => {
    const { beacon, autosave } = mount(async () => ({ ok: true }));
    act(() => autosave().markDirty());
    expect(leave().prevented).toBe(true);
    expect(beacon).toHaveBeenCalledTimes(1);
  });

  it('in conflict: no beacon, still a prompt, backup written', async () => {
    const { beacon, backup, autosave } = mount(async () => ({ ok: false, conflict: true }));
    act(() => autosave().markDirty());
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(autosave().status).toBe('conflict');
    backup.write.mockClear();
    expect(leave().prevented).toBe(true);
    expect(beacon).not.toHaveBeenCalled();
    expect(backup.write).toHaveBeenCalledWith('snapshot');
  });

  it('after markClean: leaving is silent', async () => {
    const { beacon, autosave } = mount(async () => ({ ok: false, conflict: true }));
    act(() => autosave().markDirty());
    await act(async () => vi.advanceTimersByTimeAsync(100));
    act(() => autosave().markClean());
    expect(autosave().status).toBe('saved');
    expect(leave().prevented).toBe(false);
    expect(beacon).not.toHaveBeenCalled();
  });
});

describe('useAutosave getStatus', () => {
  it('reports the status at once, before React renders it', async () => {
    let resolveSave: (o: SaveOutcome) => void = () => undefined;
    const { autosave } = mount(() => new Promise<SaveOutcome>((r) => (resolveSave = r)));
    expect(autosave().getStatus()).toBe('saved');
    // No act(): a reader on the same tick (a freshness check resolving right
    // after a keystroke) must already see the edit.
    autosave().markDirty();
    expect(autosave().getStatus()).toBe('saving');
    await act(async () => vi.advanceTimersByTimeAsync(100));
    resolveSave({ ok: true });
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(autosave().getStatus()).toBe('saved');
    expect(autosave().status).toBe('saved');
  });
});

describe('flushOpenEditors (a workspace switch saves first)', () => {
  it('no editor on the page: true at once', async () => {
    await expect(flushOpenEditors()).resolves.toBe(true);
  });

  it('saves the pending edits now, without waiting for the debounce', async () => {
    const save = vi.fn(async (): Promise<SaveOutcome> => ({ ok: true }));
    const { autosave } = mount(save);
    act(() => autosave().markDirty());
    let result: boolean | undefined;
    await act(async () => {
      result = await flushOpenEditors();
    });
    expect(result).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    expect(leave().prevented).toBe(false);
  });

  it('a save the server refuses: false', async () => {
    const { autosave } = mount(async () => ({ ok: false, message: 'nope' }));
    act(() => autosave().markDirty());
    let result: boolean | undefined;
    await act(async () => {
      result = await flushOpenEditors();
    });
    expect(result).toBe(false);
  });

  it('a save that never answers: false once the time is up', async () => {
    const { autosave } = mount(() => new Promise<never>(() => {}));
    act(() => autosave().markDirty());
    let result: boolean | undefined;
    await act(async () => {
      const p = flushOpenEditors(1_000).then((r) => (result = r));
      await vi.advanceTimersByTimeAsync(1_000);
      await p;
    });
    expect(result).toBe(false);
  });

  it('an editor that left the page is no longer flushed', async () => {
    const save = vi.fn(async (): Promise<SaveOutcome> => ({ ok: true }));
    const { autosave } = mount(save);
    act(() => autosave().markDirty());
    await act(async () => root?.unmount());
    root = undefined;
    save.mockClear();
    await expect(flushOpenEditors()).resolves.toBe(true);
    expect(save).not.toHaveBeenCalled();
  });
});
