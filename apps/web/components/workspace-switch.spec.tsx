// @vitest-environment happy-dom
/**
 * The admin's one workspace switch flow: the overlay while the call runs, the
 * landing on the new workspace's home (a full navigation, watched through
 * `switchNavigator`), what the chat with Dapti keeps for either workspace, the
 * overlay taken over on the page the switch lands on, and every way the
 * overlay goes again (the home rendered, the safety cap, a refusal, a failed
 * call, a cancelled leave prompt).
 */
import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { getMessages } from '@quill/shared';

const nav = vi.hoisted(() => ({ pathname: '/admin', refresh: vi.fn() }));
const toasts = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), toast: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: nav.refresh, push: () => {} }),
  usePathname: () => nav.pathname,
}));
vi.mock('@/components/toast', () => ({ useToast: () => toasts }));
const editors = vi.hoisted(() => ({ flush: vi.fn(async () => true) }));
vi.mock('@/lib/use-autosave', () => ({ flushOpenEditors: () => editors.flush() }));

import {
  LEAVE_PROMPT_GRACE_MS,
  WorkspaceReady,
  WorkspaceSwitchProvider,
  switchNavigator,
  useWorkspaceSwitch,
  type WorkspaceSwitchApi,
} from './workspace-switch';
import { PENDING_KEY, SWITCHING_CLASS, SWITCHING_LABEL_VAR, SWITCH_MIN_MS, SWITCH_SAFETY_MS } from '@/lib/workspace-switch';

const en = getMessages('en').admin.chrome.workspaces;
const m = {
  switchingTo: en.switchingTo,
  switchErrorFailed: en.switchErrorFailed,
  switchErrorForbidden: en.switchErrorForbidden,
  switchErrorMembership: en.switchErrorMembership,
  switchErrorNotFound: en.switchErrorNotFound,
  switchErrorUnsaved: en.switchErrorUnsaved,
};

let root: Root | null = null;
let container: HTMLElement | null = null;
let api: WorkspaceSwitchApi | null = null;
let go: ReturnType<typeof vi.spyOn>;

function Probe() {
  api = useWorkspaceSwitch();
  return <button type="button" data-testid="behind">behind</button>;
}

function Settled() {
  return <WorkspaceReady />;
}

function mount(opts: { current?: string; readyFor?: string | null; settled?: boolean } = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(
      <WorkspaceSwitchProvider currentAccountId={opts.current ?? 'acc-a'} m={m}>
        <Probe />
        {opts.readyFor ? <WorkspaceReady accountId={opts.readyFor} /> : null}
        {opts.settled ? <Settled /> : null}
      </WorkspaceSwitchProvider>,
    );
  });
}

const $ = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

async function flush(ms = 0) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  sessionStorage.clear();
  nav.pathname = '/admin';
  go = vi.spyOn(switchNavigator, 'go').mockImplementation(() => {});
  editors.flush.mockImplementation(async () => true);
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  api = null;
  go.mockRestore();
  vi.useRealTimers();
  vi.clearAllMocks();
  document.documentElement.classList.remove(SWITCHING_CLASS);
  document.documentElement.style.removeProperty(SWITCHING_LABEL_VAR);
});

// The action that moves the cookie answers with the page drawn again for the
// new workspace. From a page of one form that is the not-found page, which
// takes the whole admin, the provider included, off the screen.
describe('a switch whose page goes away under it', () => {
  it('still lands, with the overlay over the page left behind', async () => {
    mount();
    await act(async () => {
      await api!.switchTo({ name: 'Beta Studio', accountId: 'acc-b' }, async () => {
        root!.unmount();
        return { accountId: 'acc-b' };
      });
    });
    root = null;
    expect(go).toHaveBeenCalledTimes(1);
    expect(go).toHaveBeenCalledWith('/admin');
    expect(document.documentElement.classList.contains(SWITCHING_CLASS)).toBe(true);
    expect(document.documentElement.style.getPropertyValue(SWITCHING_LABEL_VAR)).toBe('"Switching to Beta Studio"');
    expect(JSON.parse(sessionStorage.getItem(PENDING_KEY)!)).toMatchObject({ accountId: 'acc-b', name: 'Beta Studio' });
  });

  it('lands on a workspace just created the same way', () => {
    mount();
    const { land } = api!;
    act(() => root!.unmount());
    root = null;
    land({ name: 'Nuevo', accountId: 'acc-new' });
    expect(go).toHaveBeenCalledWith('/admin');
    expect(document.documentElement.classList.contains(SWITCHING_CLASS)).toBe(true);
  });

  it('goes nowhere and leaves nothing over the page when the switch was refused', async () => {
    mount();
    await act(async () => {
      await api!.switchTo({ name: 'Beta Studio', accountId: 'acc-b' }, async () => {
        root!.unmount();
        return { error: 'forbidden' };
      });
    });
    root = null;
    expect(go).not.toHaveBeenCalled();
    expect(document.documentElement.classList.contains(SWITCHING_CLASS)).toBe(false);
  });
});

describe('switching', () => {
  it('puts the overlay up at once, names the workspace, and makes the page behind it inert', async () => {
    mount();
    $('behind')!.focus();
    act(() => {
      void api!.switchTo({ name: 'Beta Studio', accountId: 'acc-b' }, () => new Promise(() => {}));
    });
    const overlay = $('workspace-switch-overlay')!;
    expect(overlay).not.toBeNull();
    expect(overlay.getAttribute('role')).toBe('dialog');
    expect(overlay.getAttribute('aria-modal')).toBe('true');
    expect($('workspace-switch-label')!.textContent).toBe('Switching to Beta Studio');
    expect($('workspace-switch-label')!.getAttribute('aria-live')).toBe('polite');
    expect($('workspace-switch-scope')!.hasAttribute('inert')).toBe(true);
    await flush();
    expect(document.activeElement).toBe(overlay);
    expect(api!.switching).toBe(true);
  });

  it('is no switch at all for the workspace already open', async () => {
    mount({ current: 'acc-a' });
    const call = vi.fn(async () => ({ accountId: 'acc-a' }));
    let result: boolean | undefined;
    await act(async () => {
      result = await api!.switchTo({ name: 'Acme', accountId: 'acc-a' }, call);
    });
    expect(result).toBe(true);
    expect(call).not.toHaveBeenCalled();
    expect($('workspace-switch-overlay')).toBeNull();
    expect(go).not.toHaveBeenCalled();
  });

  it('ignores a second switch while one runs', async () => {
    mount();
    act(() => {
      void api!.switchTo({ name: 'Beta', accountId: 'acc-b' }, () => new Promise(() => {}));
    });
    const second = vi.fn(async () => ({ accountId: 'acc-c' }));
    let result: boolean | undefined;
    await act(async () => {
      result = await api!.switchTo({ name: 'Gamma', accountId: 'acc-c' }, second);
    });
    expect(result).toBe(false);
    expect(second).not.toHaveBeenCalled();
    expect($('workspace-switch-label')!.textContent).toBe('Switching to Beta');
  });

  it('on success forgets both workspaces\' chat in this tab, remembers the landing and replaces the page with the home', async () => {
    sessionStorage.setItem('dapti:conv:acc-a', 'conv-old');
    sessionStorage.setItem('dapti:inflight:acc-a', JSON.stringify({ conversationId: 'conv-old', question: 'hola', sentAt: Date.now() }));
    sessionStorage.setItem('dapti:conv:acc-b', 'conv-b-stale');
    mount();
    await act(async () => {
      await api!.switchTo({ name: 'Beta Studio', accountId: null }, async () => ({ accountId: 'acc-b' }));
    });
    expect(go).toHaveBeenCalledWith('/admin');
    expect(sessionStorage.getItem('dapti:conv:acc-a')).toBeNull();
    expect(sessionStorage.getItem('dapti:inflight:acc-a')).toBeNull();
    expect(sessionStorage.getItem('dapti:conv:acc-b')).toBeNull();
    const pending = JSON.parse(sessionStorage.getItem(PENDING_KEY)!);
    expect(pending).toMatchObject({ accountId: 'acc-b', name: 'Beta Studio' });
    expect(typeof pending.startedAt).toBe('number');
    // Still up: the new page takes it over.
    expect($('workspace-switch-overlay')).not.toBeNull();
  });

  it('a refusal takes the overlay away, says why and gives focus back', async () => {
    mount();
    const behind = $('behind')!;
    behind.focus();
    await act(async () => {
      await api!.switchTo({ name: 'Ghost', accountId: 'acc-g' }, async () => ({ error: 'forbidden' }));
    });
    await flush(20);
    expect($('workspace-switch-overlay')).toBeNull();
    expect($('workspace-switch-scope')!.hasAttribute('inert')).toBe(false);
    expect(toasts.error).toHaveBeenCalledWith(m.switchErrorForbidden);
    expect(go).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(PENDING_KEY)).toBeNull();
    expect(document.activeElement).toBe(behind);
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it('ignores a second pick in the same tick, before the overlay rendered', async () => {
    mount();
    const first = vi.fn(() => new Promise<never>(() => {}));
    const second = vi.fn(async () => ({ accountId: 'acc-c' }));
    await act(async () => {
      void api!.switchTo({ name: 'Beta', accountId: 'acc-b' }, first);
      await api!.switchTo({ name: 'Gamma', accountId: 'acc-c' }, second);
    });
    expect(second).not.toHaveBeenCalled();
    expect($('workspace-switch-label')!.textContent).toBe('Switching to Beta');
  });

  it('saves the editors on the page before the cookie moves', async () => {
    mount();
    const order: string[] = [];
    editors.flush.mockImplementation(async () => {
      order.push('flush');
      return true;
    });
    await act(async () => {
      await api!.switchTo({ name: 'Beta', accountId: 'acc-b' }, async () => {
        order.push('call');
        return { accountId: 'acc-b' };
      });
    });
    expect(order).toEqual(['flush', 'call']);
    expect(go).toHaveBeenCalledWith('/admin');
  });

  it('edits that cannot be saved keep the person here: no call, no landing, a toast, focus back', async () => {
    mount();
    const behind = $('behind')!;
    behind.focus();
    editors.flush.mockImplementation(async () => false);
    const call = vi.fn(async () => ({ accountId: 'acc-b' }));
    let result: boolean | undefined;
    await act(async () => {
      result = await api!.switchTo({ name: 'Beta', accountId: 'acc-b' }, call);
    });
    await flush();
    expect(result).toBe(false);
    expect(call).not.toHaveBeenCalled();
    expect(go).not.toHaveBeenCalled();
    expect($('workspace-switch-overlay')).toBeNull();
    expect(toasts.error).toHaveBeenCalledWith(m.switchErrorUnsaved);
    expect(document.activeElement).toBe(behind);
  });

  it('a call that never reached the server says it failed and redraws the shell from the cookie', async () => {
    mount();
    await act(async () => {
      await api!.switchTo({ name: 'Beta', accountId: 'acc-b' }, async () => {
        throw new Error('Failed to fetch');
      });
    });
    expect($('workspace-switch-overlay')).toBeNull();
    expect(toasts.error).toHaveBeenCalledWith(m.switchErrorFailed);
    expect(nav.refresh).toHaveBeenCalled();
  });

  it('a page that asks before it is left, and is kept, does not keep the overlay', async () => {
    mount();
    await act(async () => {
      await api!.switchTo({ name: 'Beta', accountId: 'acc-b' }, async () => ({ accountId: 'acc-b' }));
    });
    const ev = new Event('beforeunload', { cancelable: true });
    ev.preventDefault();
    act(() => {
      window.dispatchEvent(ev);
    });
    await flush(LEAVE_PROMPT_GRACE_MS + 50);
    expect($('workspace-switch-overlay')).toBeNull();
    expect(nav.refresh).toHaveBeenCalled();
  });

  it('land() goes straight to the home of a workspace the cookie already names', async () => {
    mount();
    act(() => api!.land({ name: 'Beta', accountId: 'acc-b' }));
    expect(go).toHaveBeenCalledWith('/admin');
    expect($('workspace-switch-label')!.textContent).toBe('Switching to Beta');
    expect(JSON.parse(sessionStorage.getItem(PENDING_KEY)!)).toMatchObject({ accountId: 'acc-b' });
  });
});

describe('landing', () => {
  function pending(over: Partial<{ accountId: string | null; name: string; startedAt: number; navAt: number }> = {}) {
    const now = Date.now();
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ accountId: 'acc-b', name: 'Beta Studio', startedAt: now, navAt: now, ...over }));
  }

  it('takes over the overlay the probe drew and takes the probe off', () => {
    pending();
    document.documentElement.classList.add(SWITCHING_CLASS);
    document.documentElement.style.setProperty(SWITCHING_LABEL_VAR, '"Switching to Beta Studio"');
    mount({ current: 'acc-b' });
    expect($('workspace-switch-overlay')!.getAttribute('data-phase')).toBe('landing');
    expect(document.documentElement.classList.contains(SWITCHING_CLASS)).toBe(false);
    expect(document.documentElement.style.getPropertyValue(SWITCHING_LABEL_VAR)).toBe('');
  });

  it('stays until the new home rendered, at least the minimum, then goes and forgets the landing', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    pending();
    mount({ current: 'acc-b', readyFor: 'acc-b' });
    expect($('workspace-switch-overlay')).not.toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(SWITCH_MIN_MS - 50);
    });
    expect($('workspace-switch-overlay')).not.toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    expect($('workspace-switch-overlay')).toBeNull();
    expect(sessionStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it('a home drawn for another workspace does not count', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    pending();
    mount({ current: 'acc-b', readyFor: 'acc-a' });
    await act(async () => {
      vi.advanceTimersByTime(SWITCH_MIN_MS * 4);
    });
    expect($('workspace-switch-overlay')).not.toBeNull();
  });

  it('a home drawn for the workspace the page fell back to lets it go (the cookie did not take)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    pending();
    mount({ current: 'acc-c', readyFor: 'acc-c' });
    await act(async () => {
      vi.advanceTimersByTime(SWITCH_MIN_MS + 10);
    });
    expect($('workspace-switch-overlay')).toBeNull();
  });

  it('a page that settled on the error boundary lets it go after the minimum', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    pending();
    mount({ current: 'acc-b', settled: true });
    await act(async () => {
      vi.advanceTimersByTime(SWITCH_MIN_MS + 10);
    });
    expect($('workspace-switch-overlay')).toBeNull();
  });

  it('never stays past the safety cap, whatever happened', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    pending();
    mount({ current: 'acc-b' });
    await act(async () => {
      vi.advanceTimersByTime(SWITCH_SAFETY_MS + 10);
    });
    expect($('workspace-switch-overlay')).toBeNull();
    expect(sessionStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it('a page that is not the home lets it go after the minimum', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    nav.pathname = '/onboarding';
    pending();
    mount({ current: 'acc-b' });
    await act(async () => {
      vi.advanceTimersByTime(SWITCH_MIN_MS + 10);
    });
    expect($('workspace-switch-overlay')).toBeNull();
  });

  it('an old landing is dropped: no overlay', () => {
    const old = Date.now() - SWITCH_SAFETY_MS - 1000;
    pending({ startedAt: old, navAt: old });
    mount({ current: 'acc-b' });
    expect($('workspace-switch-overlay')).toBeNull();
    expect(sessionStorage.getItem(PENDING_KEY)).toBeNull();
  });
});
