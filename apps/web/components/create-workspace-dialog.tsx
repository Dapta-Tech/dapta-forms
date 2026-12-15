'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import type { FormsMessages } from '@quill/shared';
import { Modal } from '@/components/modal';
import { Button } from '@/components/ui/button';
import { createWorkspaceAction, type CreateWorkspaceState } from '@/app/admin/workspace-actions';
import { useWorkspaceSwitch } from '@/components/workspace-switch';
import { callAction, isTransportError } from '@/lib/call-action';
import { flushOpenEditors } from '@/lib/use-autosave';

type Messages = FormsMessages['admin']['chrome']['workspaces'];
/** `UNSAVED`: an editor on the page could not save, so nothing was created. */
type DialogState = CreateWorkspaceState | { ok: false; code: 'UNSAVED' };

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
  // Held here: React empties the form once its action answers, and a refusal
  // would take the name typed with it.
  const [name, setName] = useState('');
  const { land } = useWorkspaceSwitch();

  useEffect(() => {
    if (!open) setName('');
  }, [open]);

  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // Created and entered: land on its home. Here, in the call itself, and not in
  // an effect on its answer: that answer brings the page behind drawn again for
  // the new workspace, and a page of one form is a 404 there, which takes this
  // dialog away before an effect could run and left the person on "Not found".
  //
  // The dialog closes first: left open under the switch overlay, its Tab trap
  // would pull focus off the overlay, Escape would still close it, and the
  // `aria-hidden` it puts on the rest of the page would hide "Switching to
  // {name}" from a screen reader.
  const [state, action, pending] = useActionState<DialogState, FormData>(async (_prev, formData) => {
    // As every switch does: edits go out while the cookie names this workspace.
    if (!(await flushOpenEditors())) return { ok: false, code: 'UNSAVED' };
    // A long ceiling: giving up on one still being created invites a second.
    const res = await callAction(() => createWorkspaceAction(null, formData), { timeoutMs: 60_000 });
    if (isTransportError(res)) return { ok: false, code: 'FAILED' };
    if (res?.ok) {
      closeRef.current();
      land({ name: res.name, accountId: res.accountId });
    }
    return res;
  }, null);

  // Not while one is being created: the edits behind it already went out, so
  // anything edited on the page from here would be left behind by the landing.
  const close = () => {
    if (!pending) onClose();
  };

  const errorMessage =
    state && !state.ok
      ? state.code === 'FORBIDDEN'
        ? m.createErrorForbidden
        : state.code === 'INVALID'
          ? m.createErrorInvalid
          : state.code === 'REJECTED'
            ? state.message
            : state.code === 'UNSAVED'
              ? m.switchErrorUnsaved
              : m.createErrorFailed
      : null;

  return (
    <Modal open={open} onClose={close} title={m.createTitle} labelId="create-workspace-title" portal>
      <p className="-mt-2 mb-4 text-sm text-muted-foreground">{m.createSubtitle}</p>
      <form action={action} className="flex flex-col gap-4" data-testid="create-workspace-form">
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">{m.createNameLabel}</span>
          <input
            name="name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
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
          <Button type="button" variant="ghost" onClick={close} disabled={pending}>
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
