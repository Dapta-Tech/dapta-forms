// @vitest-environment happy-dom
/**
 * "New workspace" once the workspace is created: the dialog closes before the
 * switch overlay goes up (left open under it, its Tab trap and aria-hidden
 * would fight the overlay), and it lands exactly once per answer.
 */
import { act, useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { getMessages } from '@quill/shared';

const actions = vi.hoisted(() => ({
  createWorkspaceAction: vi.fn(async () => ({ ok: true as const, accountId: 'acc-new', name: 'Nuevo' })),
}));
const switcher = vi.hoisted(() => ({ land: vi.fn() }));
vi.mock('@/app/admin/workspace-actions', () => actions);
vi.mock('@/components/workspace-switch', () => ({ useWorkspaceSwitch: () => switcher }));
const editors = vi.hoisted(() => ({ flush: vi.fn(async () => true) }));
vi.mock('@/lib/use-autosave', () => ({ flushOpenEditors: () => editors.flush() }));

import { CreateWorkspaceDialog } from './create-workspace-dialog';

const m = getMessages('en').admin.chrome.workspaces;
let root: Root | null = null;
let container: HTMLElement | null = null;
let closes = 0;

function Host() {
  const [open, setOpen] = useState(true);
  return (
    <CreateWorkspaceDialog
      open={open}
      onClose={() => {
        closes++;
        setOpen(false);
      }}
      m={m}
    />
  );
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  closes = 0;
  vi.clearAllMocks();
});

describe('CreateWorkspaceDialog on success', () => {
  it('closes, then lands on the new workspace once', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root!.render(<Host />));
    const form = document.querySelector<HTMLFormElement>('[data-testid="create-workspace-form"]')!;
    form.querySelector<HTMLInputElement>('input[name="name"]')!.value = 'Nuevo';
    await act(async () => {
      form.requestSubmit();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(actions.createWorkspaceAction).toHaveBeenCalledTimes(1);
    expect(closes).toBe(1);
    expect(document.querySelector('[data-testid="create-workspace-form"]')).toBeNull();
    expect(switcher.land).toHaveBeenCalledTimes(1);
    expect(switcher.land).toHaveBeenCalledWith({ name: 'Nuevo', accountId: 'acc-new' });
    // A later render (the dialog's parent drawing again) does not land twice.
    act(() => root!.render(<Host />));
    expect(switcher.land).toHaveBeenCalledTimes(1);
  });

  // Asked for from a page of one form, the answer comes with that page drawn
  // for the new workspace: not found, and the dialog goes with the admin.
  it('lands even when the answer takes the page and the dialog away', async () => {
    actions.createWorkspaceAction.mockImplementationOnce(async () => {
      root!.unmount();
      return { ok: true as const, accountId: 'acc-new', name: 'Nuevo' };
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root!.render(<Host />));
    const form = document.querySelector<HTMLFormElement>('[data-testid="create-workspace-form"]')!;
    form.querySelector<HTMLInputElement>('input[name="name"]')!.value = 'Nuevo';
    await act(async () => {
      form.requestSubmit();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(switcher.land).toHaveBeenCalledTimes(1);
    expect(switcher.land).toHaveBeenCalledWith({ name: 'Nuevo', accountId: 'acc-new' });
    root = null;
  });

  it('creates nothing while an editor on the page cannot save, and says so', async () => {
    editors.flush.mockResolvedValueOnce(false);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root!.render(<Host />));
    const form = document.querySelector<HTMLFormElement>('[data-testid="create-workspace-form"]')!;
    form.querySelector<HTMLInputElement>('input[name="name"]')!.value = 'Nuevo';
    await act(async () => {
      form.requestSubmit();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(actions.createWorkspaceAction).not.toHaveBeenCalled();
    expect(switcher.land).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(m.switchErrorUnsaved);
  });

  it('a call that never got an answer says so, and the dialog stays usable', async () => {
    actions.createWorkspaceAction.mockRejectedValueOnce(new Error('network error'));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root!.render(<Host />));
    const form = document.querySelector<HTMLFormElement>('[data-testid="create-workspace-form"]')!;
    form.querySelector<HTMLInputElement>('input[name="name"]')!.value = 'Nuevo';
    await act(async () => {
      form.requestSubmit();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(switcher.land).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(m.createErrorFailed);
    expect(document.querySelector<HTMLButtonElement>('[data-testid="create-workspace-submit"]')!.disabled).toBe(false);
  });

  const type = (value: string) =>
    act(async () => {
      const input = document.querySelector<HTMLInputElement>('input[name="name"]')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const mountAndSubmit = async (name: string) => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root!.render(<Host />));
    await type(name);
    await act(async () => {
      document.querySelector<HTMLFormElement>('[data-testid="create-workspace-form"]')!.requestSubmit();
      await new Promise((r) => setTimeout(r, 0));
    });
  };

  it('keeps the name typed when it was not created, so trying again is one click', async () => {
    editors.flush.mockResolvedValueOnce(false);
    await mountAndSubmit('Nuevo');
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    expect(document.querySelector<HTMLInputElement>('input[name="name"]')!.value).toBe('Nuevo');
  });

  // Closed, the page behind could be edited again after its edits went out, and
  // the landing would take the person away from that last one.
  it('does not close while the workspace is being created', async () => {
    let answer!: (r: { ok: true; accountId: string; name: string }) => void;
    actions.createWorkspaceAction.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    await mountAndSubmit('Nuevo');
    const dialog = () => document.querySelector('[role="dialog"]');
    const cancel = [...document.querySelectorAll('button')].find((b) => b.textContent === m.createCancel)!;
    expect(cancel.disabled).toBe(true);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      document.querySelector<HTMLButtonElement>('button[aria-hidden]')!.click();
    });
    expect(closes).toBe(0);
    expect(dialog()).not.toBeNull();
    await act(async () => {
      answer({ ok: true, accountId: 'acc-new', name: 'Nuevo' });
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(closes).toBe(1);
    expect(dialog()).toBeNull();
    expect(switcher.land).toHaveBeenCalledTimes(1);
  });
});
