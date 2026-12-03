// @vitest-environment happy-dom
/**
 * `useFormFreshness`: when the builder reads the form again, and what it does
 * with the answer. The read runs on window focus, on the tab becoming visible
 * and every 30 s while visible; never while hidden, never two at a time, never
 * while the autosave is busy, and a result that went stale in flight is
 * dropped.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FreshnessLocal, FreshnessServer } from '@/lib/form-freshness';
import { useFormFreshness, FRESHNESS_INTERVAL_MS } from './use-form-freshness';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLDivElement | undefined;
let visibility: DocumentVisibilityState = 'visible';

beforeEach(() => {
  vi.useFakeTimers();
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => visibility,
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  vi.useRealTimers();
});

const config = { version: 1, steps: [] };
const changed: FreshnessServer = { updatedAt: 200, saved: { name: 'From Dapti', config } };

function mount(opts: {
  read: () => Promise<FreshnessServer | null>;
  local?: Partial<FreshnessLocal>;
  canCheck?: () => boolean;
}) {
  const local: FreshnessLocal = {
    stamp: 100,
    lastSaved: { name: 'Mine', config },
    dirty: false,
    ...opts.local,
  };
  const read = vi.fn(opts.read);
  const onDecision = vi.fn();
  const api: { checkNow: (() => Promise<void>) | null } = { checkNow: null };
  function Editor() {
    const { checkNow } = useFormFreshness({
      read,
      getLocal: () => local,
      canCheck: opts.canCheck ?? (() => true),
      onDecision,
    });
    api.checkNow = checkNow;
    return null;
  }
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<Editor />));
  return { read, onDecision, local, api };
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function focus() {
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });
}

function setVisibility(next: DocumentVisibilityState) {
  visibility = next;
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

describe('useFormFreshness', () => {
  it('reads nothing on mount: the page just loaded this version', async () => {
    const { read } = mount({ read: async () => changed });
    await flush();
    expect(read).not.toHaveBeenCalled();
  });

  it('on focus, a clean editor whose form changed elsewhere loads it', async () => {
    const { read, onDecision } = mount({ read: async () => changed });
    focus();
    await flush();
    expect(read).toHaveBeenCalledTimes(1);
    expect(onDecision).toHaveBeenCalledWith('load', changed);
  });

  it('on focus, an editor with unsaved edits gets the conflict at once', async () => {
    const { onDecision } = mount({ read: async () => changed, local: { dirty: true } });
    focus();
    await flush();
    expect(onDecision).toHaveBeenCalledWith('conflict', changed);
  });

  it('a moved stamp with the same content is adopted quietly', async () => {
    const same: FreshnessServer = { updatedAt: 300, saved: { name: 'Mine', config } };
    const { onDecision } = mount({ read: async () => same });
    focus();
    await flush();
    expect(onDecision).toHaveBeenCalledWith('adopt-stamp', same);
  });

  it('the same stamp, or a failed read, decides nothing', async () => {
    const unchanged: FreshnessServer = { updatedAt: 100, saved: { name: 'Mine', config } };
    const a = mount({ read: async () => unchanged });
    focus();
    await flush();
    expect(a.onDecision).not.toHaveBeenCalled();
    await act(async () => root?.unmount());

    const b = mount({ read: async () => null });
    focus();
    await flush();
    expect(b.onDecision).not.toHaveBeenCalled();
    await act(async () => root?.unmount());

    const c = mount({ read: () => Promise.reject(new Error('offline')) });
    focus();
    await flush();
    expect(c.onDecision).not.toHaveBeenCalled();
  });

  it('becoming visible reads the form', async () => {
    const { read, onDecision } = mount({ read: async () => changed });
    setVisibility('hidden');
    await flush();
    expect(read).not.toHaveBeenCalled();
    setVisibility('visible');
    await flush();
    expect(read).toHaveBeenCalledTimes(1);
    expect(onDecision).toHaveBeenCalledWith('load', changed);
  });

  it('reads every 30 seconds while visible, and not while hidden', async () => {
    const { read } = mount({ read: async () => null });
    expect(FRESHNESS_INTERVAL_MS).toBe(30_000);
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    await flush();
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    await flush();
    expect(read).toHaveBeenCalledTimes(2);

    setVisibility('hidden');
    await act(async () => {
      vi.advanceTimersByTime(120_000);
    });
    await flush();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('does not read while the autosave is busy', async () => {
    const { read } = mount({ read: async () => changed, canCheck: () => false });
    focus();
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    await flush();
    expect(read).not.toHaveBeenCalled();
  });

  it('runs one read at a time; triggers meanwhile queue one more read after it', async () => {
    const resolvers: Array<(v: FreshnessServer | null) => void> = [];
    const { read, onDecision } = mount({
      read: () => new Promise((r) => resolvers.push(r)),
    });
    focus();
    focus();
    setVisibility('visible');
    await flush();
    expect(read).toHaveBeenCalledTimes(1);
    // The first read answers with what the editor already has; the change
    // landed after it was sent, so only the queued read can see it.
    resolvers[0]!({ updatedAt: 100, saved: { name: 'Mine', config } });
    await flush();
    expect(onDecision).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(2);
    resolvers[1]!(changed);
    await flush();
    expect(onDecision).toHaveBeenCalledTimes(1);
    expect(onDecision).toHaveBeenCalledWith('load', changed);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('drops a result when the editor saved while the read was in flight', async () => {
    let resolve: (v: FreshnessServer | null) => void = () => undefined;
    const { onDecision, local } = mount({ read: () => new Promise((r) => (resolve = r)) });
    focus();
    await flush();
    local.stamp = 150; // this editor's own save landed meanwhile
    resolve(changed);
    await flush();
    expect(onDecision).not.toHaveBeenCalled();
  });

  it('drops a result when the person started editing while the read was in flight', async () => {
    let resolve: (v: FreshnessServer | null) => void = () => undefined;
    let busy = false;
    const { onDecision } = mount({
      read: () => new Promise((r) => (resolve = r)),
      canCheck: () => !busy,
    });
    focus();
    await flush();
    busy = true; // a keystroke: the autosave is saving now
    resolve(changed);
    await flush();
    expect(onDecision).not.toHaveBeenCalled();
  });

  it('checkNow reads at once', async () => {
    const { read, onDecision, api } = mount({ read: async () => changed });
    await act(async () => {
      await api.checkNow!();
    });
    expect(read).toHaveBeenCalledTimes(1);
    expect(onDecision).toHaveBeenCalledWith('load', changed);
  });

  it('stops listening on unmount', async () => {
    const { read } = mount({ read: async () => changed });
    await act(async () => root?.unmount());
    root = undefined;
    window.dispatchEvent(new Event('focus'));
    vi.advanceTimersByTime(60_000);
    await Promise.resolve();
    expect(read).not.toHaveBeenCalled();
  });
});
