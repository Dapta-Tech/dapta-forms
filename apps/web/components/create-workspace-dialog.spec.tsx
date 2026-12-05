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
});
