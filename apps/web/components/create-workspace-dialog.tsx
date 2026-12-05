'use client';

import { useActionState, useEffect, useRef } from 'react';
import type { FormsMessages } from '@quill/shared';
import { Modal } from '@/components/modal';
import { Button } from '@/components/ui/button';
import { createWorkspaceAction, type CreateWorkspaceState } from '@/app/admin/workspace-actions';
import { useWorkspaceSwitch } from '@/components/workspace-switch';

type Messages = FormsMessages['admin']['chrome']['workspaces'];

/**
 * "New workspace": one field, then you are in it. On success the cookie
 * already names the new workspace, and the dialog lands on its home the way
 * every switch does (`useWorkspaceSwitch().land`: the "Switching to {name}"
 * overlay, then the new home replaces the page); a failure stays here.
 *
 * `portal`: the workspace switcher that opens this lives in the rail, a
 * stacking context the dialog has to leave to paint over the page (see
 * `Modal`'s `portal` prop). The account's Workspaces page opens it too, from
 * `<main>`, where the portal changes nothing.
 */
export function CreateWorkspaceDialog({
  open,
  onClose,
  m,
}: {
  open: boolean;
  onClose: () => void;
  m: Messages;
}) {
  const [state, action, pending] = useActionState<CreateWorkspaceState, FormData>(
    createWorkspaceAction,
    null,
  );
  const formRef = useRef<HTMLFormElement>(null);
  const { land } = useWorkspaceSwitch();

  useEffect(() => {
    if (!open) formRef.current?.reset();
  }, [open]);

  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const landedFor = useRef<CreateWorkspaceState>(null);

  // Created and entered: land on its home, once per answer. The dialog closes
  // first: left open under the switch overlay, its Tab trap would pull focus
  // off the overlay, Escape would still close it, and the `aria-hidden` it
  // puts on the rest of the page would hide "Switching to {name}" from a
  // screen reader.
  useEffect(() => {
    if (!state?.ok || landedFor.current === state) return;
    landedFor.current = state;
    closeRef.current();
    land({ name: state.name, accountId: state.accountId });
  }, [state, land]);

  const errorMessage =
    state && !state.ok
      ? state.code === 'FORBIDDEN'
        ? m.createErrorForbidden
        : state.code === 'INVALID'
          ? m.createErrorInvalid
          : state.code === 'REJECTED'
            ? state.message
            : m.createErrorFailed
      : null;

  return (
    <Modal open={open} onClose={onClose} title={m.createTitle} labelId="create-workspace-title" portal>
      <p className="-mt-2 mb-4 text-sm text-muted-foreground">{m.createSubtitle}</p>
      <form ref={formRef} action={action} className="flex flex-col gap-4" data-testid="create-workspace-form">
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">{m.createNameLabel}</span>
          <input
            name="name"
            type="text"
            required
            maxLength={80}
            autoComplete="off"
            placeholder={m.createNamePlaceholder}
            aria-invalid={errorMessage ? true : undefined}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </label>
        {errorMessage ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage}
          </p>
        ) : null}
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {m.createCancel}
          </Button>
          <Button type="submit" disabled={pending || state?.ok === true} className="min-w-[120px]" data-testid="create-workspace-submit">
            {pending ? m.creating : m.createSubmit}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
