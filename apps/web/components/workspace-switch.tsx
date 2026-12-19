'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { t } from '@quill/shared';
import { useToast } from '@/components/toast';
import { callAction, isTransportError } from '@/lib/call-action';
import { forgetConversation } from '@/lib/dapti/conversation-store';
import { flushOpenEditors } from '@/lib/use-autosave';
import {
  SWITCHING_CLASS,
  SWITCHING_LABEL_VAR,
  SWITCH_LANDING_PATH,
  SWITCH_SAFETY_MS,
  clearPendingSwitch,
  minRemaining,
  readPendingSwitch,
  storePendingSwitch,
} from '@/lib/workspace-switch';

/** The copy the overlay and its failures speak (`admin.chrome.workspaces`). */
export interface WorkspaceSwitchMessages {
  switchingTo: string;
  switchErrorFailed: string;
  switchErrorForbidden: string;
  switchErrorMembership: string;
  switchErrorNotFound: string;
  switchErrorUnsaved: string;
}

/** Where a switch goes: the name is what the overlay says; the id, when known before the call. */
export interface SwitchTarget {
  name: string;
  accountId: string | null;
}

/** What a switching server action answers: `accountId` on success, `error` when refused. */
export type SwitchCallResult = { error?: string; accountId?: string } | void | undefined;

export interface WorkspaceSwitchApi {
  /** A switch is running (the overlay is up): pickers stay disabled. */
  switching: boolean;
  /**
   * Run the switch behind the overlay: `call` is the server action that
   * rewrites the workspace cookie. On success the page is replaced by the new
   * workspace's home and this never resolves to the caller in practice; on a
   * refusal or a failed call the overlay goes, a toast says why, and it
   * resolves false. The current workspace, or a switch already running, is a
   * no-op (resolves true and false respectively, with no overlay).
   */
  switchTo: (target: SwitchTarget, call: () => Promise<SwitchCallResult>) => Promise<boolean>;
  /** The cookie already names this workspace (created, or switched in another tab): land on its home. */
  land: (target: { name: string; accountId: string }) => void;
  /**
   * The home rendered for this account (`WorkspaceReady`): the landing's
   * overlay may go. With no account, the page settled without a home (the
   * error boundary): nothing will say more, so the overlay goes too.
   */
  ready: (accountId?: string) => void;
}

const WorkspaceSwitchContext = createContext<WorkspaceSwitchApi | null>(null);

/**
 * Outside the admin layout (a component rendered on its own, in tests): the
 * same switch with no overlay and no toast, so a picker never goes dead.
 */
const BARE: WorkspaceSwitchApi = {
  switching: false,
  async switchTo(target, call) {
    const res = await callAction(call);
    const accountId = isTransportError(res) ? null : (res?.accountId ?? target.accountId);
    if (isTransportError(res) || res?.error || !accountId) return false;
    switchNavigator.go(SWITCH_LANDING_PATH);
    return true;
  },
  land() {
    switchNavigator.go(SWITCH_LANDING_PATH);
  },
  ready() {},
};

/** The admin's switch flow (`WorkspaceSwitchProvider`), or a bare one outside it. */
export function useWorkspaceSwitch(): WorkspaceSwitchApi {
  return useContext(WorkspaceSwitchContext) ?? BARE;
}

/**
 * How the page is left for the new workspace. A full document navigation that
 * REPLACES the history entry (see `lib/workspace-switch.ts` for why); a seam
 * so tests can watch it, since a test DOM cannot navigate.
 */
export const switchNavigator = {
  go(path: string): void {
    window.location.replace(path);
  },
};

interface Overlay {
  name: string;
  /** The click: the minimum counts from here. */
  startedAt: number;
  /** Landing: when the page navigated (the safety cap counts from here). */
  navAt?: number;
  /** `switching`: the call runs on this page. `landing`: the new page draws behind it. */
  phase: 'switching' | 'landing';
  /** The account being landed in, when known: only its home's `ready` lets the overlay go. */
  accountId: string | null;
}

/** `callAction`'s own cap on the server action. */
const SWITCH_CALL_CAP_MS = 15_000;

/** After a leave prompt is answered, how long a page still here waits before it gives the screen back. */
export const LEAVE_PROMPT_GRACE_MS = 1_000;

function errorText(m: WorkspaceSwitchMessages, error: string | undefined): string {
  if (error === 'forbidden') return m.switchErrorForbidden;
  if (error === 'membership_not_active') return m.switchErrorMembership;
  if (error === 'not_found') return m.switchErrorNotFound;
  if (error === 'unsaved') return m.switchErrorUnsaved;
  return m.switchErrorFailed;
}

/**
 * The workspace switch for the whole admin: one overlay, one way to land.
 * Mounted by the admin layout around the shell, so it outlives the switcher
 * menu that started a switch and is there again on the page the switch lands
 * on (it takes over the overlay the layout's probe script put up before the
 * first paint, `switchProbeScript`).
 *
 * While the overlay is up, the page under it is inert (no click, no focus
 * reaches it) and focus sits on the overlay, which names the workspace being
 * entered; on a failure focus goes back where it was.
 */
export function WorkspaceSwitchProvider({
  m,
  currentAccountId,
  children,
}: {
  m: WorkspaceSwitchMessages;
  /** The workspace this page was drawn for. */
  currentAccountId: string;
  children: ReactNode;
}) {
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const overlayRef = useRef<Overlay | null>(null);
  overlayRef.current = overlay;
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname();
  /** Where focus was when the switch started, to give it back on a failure. */
  const returnFocus = useRef<HTMLElement | null>(null);
  /** A failure's focus to give back once the overlay is gone and the page is no longer inert. */
  const focusBack = useRef<HTMLElement | null>(null);
  /** The accounts whose home said it rendered. Kept in a ref: `ready` may come before the landing state does. */
  const readyFor = useRef<Set<string>>(new Set());
  /** The page settled without a home (`ready()` with no account). */
  const settled = useRef(false);
  const [readyTick, setReadyTick] = useState(0);
  const mounted = useRef(true);
  const switchingToRef = useRef(m.switchingTo);
  switchingToRef.current = m.switchingTo;
  // The action that moves the cookie answers with this page drawn again for the
  // new workspace. A page of one form has no such form there, so Next swaps the
  // whole admin, this provider included, for the not-found page. The switch
  // goes on without it (`go` below); the probe's overlay takes over so that
  // page is never seen on the way out.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const left = overlayRef.current;
      if (left?.phase === 'switching') showProbe(t(switchingToRef.current, { name: left.name }));
    };
  }, []);

  // A page loaded by a switch: take over the overlay the probe script drew.
  // In a layout effect so the React overlay is on screen in the same frame as
  // the CSS one goes (no flash between the two).
  useLayoutEffect(() => {
    const pending = readPendingSwitch();
    if (pending) {
      setOverlay({ name: pending.name, startedAt: pending.startedAt, navAt: pending.navAt, phase: 'landing', accountId: pending.accountId });
    } else clearProbe();
  }, []);

  // The CSS overlay goes once the React one is up (or there is none to take over).
  useLayoutEffect(() => {
    if (overlay) clearProbe();
  }, [overlay]);

  // A failure gives focus back here, after the commit that took the overlay
  // away and the `inert` off the page: focusing inside an inert subtree is a
  // silent no-op.
  useEffect(() => {
    if (overlay) return;
    const back = focusBack.current;
    focusBack.current = null;
    if (back?.isConnected) back.focus({ preventScroll: true });
  }, [overlay]);

  // Landing: the overlay goes when the new home has rendered (or the page is
  // not the home: nothing there will say so), never before the minimum and
  // never after the safety cap.
  useEffect(() => {
    if (!overlay || overlay.phase !== 'landing') return;
    const done = () => {
      clearPendingSwitch();
      setOverlay(null);
    };
    // The home of the account entered, or of the one this page was drawn for:
    // when the cookie did not take (the layout fell back to another
    // workspace), that home is what the person gets and nothing else will
    // render, so waiting for the other would only hold the blur to the cap.
    const landed =
      pathname !== SWITCH_LANDING_PATH ||
      settled.current ||
      readyFor.current.has(currentAccountId) ||
      (overlay.accountId === null ? readyFor.current.size > 0 : readyFor.current.has(overlay.accountId));
    const cap = window.setTimeout(done, Math.max(0, (overlay.navAt ?? overlay.startedAt) + SWITCH_SAFETY_MS - Date.now()));
    const min = landed ? window.setTimeout(done, minRemaining(overlay.startedAt)) : 0;
    return () => {
      window.clearTimeout(cap);
      if (min) window.clearTimeout(min);
    };
  }, [overlay, pathname, readyTick, currentAccountId]);

  // Switching: the call is capped by `callAction` (15 s), the navigation is
  // not. A page still here past both gives the screen back and says so.
  useEffect(() => {
    if (!overlay || overlay.phase !== 'switching') return;
    const cap = window.setTimeout(() => {
      clearPendingSwitch();
      setOverlay(null);
      toast.error(m.switchErrorFailed);
      router.refresh();
    }, Math.max(0, overlay.startedAt + SWITCH_CALL_CAP_MS + SWITCH_SAFETY_MS - Date.now()));
    return () => window.clearTimeout(cap);
  }, [overlay, toast, router, m.switchErrorFailed]);

  const go = useCallback(
    (target: { name: string; accountId: string }, startedAt: number) => {
      // The chat with Dapti starts empty in the workspace entered, and nothing
      // of the one left reopens in this tab (`conversation-store.ts`).
      forgetConversation(currentAccountId);
      forgetConversation(target.accountId);
      storePendingSwitch({ accountId: target.accountId, name: target.name, startedAt, navAt: Date.now() });
      // A page with unsaved work (the builder's autosave) asks before it is
      // left. Kept, the page stays: the overlay must not stay with it. Our
      // listener is added last, so it sees whether an earlier one asked; the
      // timer runs once the dialog is answered. The landing is not forgotten:
      // if the person did leave and the new page is slow, it still takes the
      // overlay over. The cookie already names the new workspace, so the page
      // kept is drawn again from it.
      const onBeforeUnload = (e: BeforeUnloadEvent) => {
        if (!e.defaultPrevented) return;
        window.setTimeout(() => {
          if (!mounted.current) {
            clearProbe();
            return;
          }
          setOverlay(null);
          router.refresh();
        }, LEAVE_PROMPT_GRACE_MS);
      };
      window.addEventListener('beforeunload', onBeforeUnload, { once: true });
      if (!mounted.current) showProbe(t(m.switchingTo, { name: target.name }));
      switchNavigator.go(SWITCH_LANDING_PATH);
    },
    [currentAccountId, router, m.switchingTo],
  );

  const begin = useCallback((name: string, accountId: string | null): number => {
    const startedAt = Date.now();
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    returnFocus.current = active instanceof HTMLElement && active !== document.body ? active : null;
    const next: Overlay = { name, startedAt, phase: 'switching', accountId };
    // At once, not on the next render: a second pick in the same tick is a no-op.
    overlayRef.current = next;
    setOverlay(next);
    return startedAt;
  }, []);

  const fail = useCallback(
    (error: string | undefined, transport: boolean) => {
      clearPendingSwitch();
      setOverlay(null);
      toast.error(errorText(m, error));
      // A call that never answered may still have landed: draw the shell from
      // the cookie again, so the rail names the workspace the person is in.
      if (transport) router.refresh();
      focusBack.current = returnFocus.current;
      returnFocus.current = null;
    },
    [m, toast, router],
  );

  const switchTo = useCallback<WorkspaceSwitchApi['switchTo']>(
    async (target, call) => {
      if (target.accountId !== null && target.accountId === currentAccountId) return true;
      if (overlayRef.current) return false;
      const startedAt = begin(target.name, target.accountId);
      // The editors on this page save their pending edits while the cookie
      // still names this workspace. Edits that cannot be saved keep the
      // person here: moved, they would be refused by the other workspace and
      // the page's "leave page?" prompt would hold the switch.
      if (!(await flushOpenEditors())) {
        if (mounted.current) fail('unsaved', false);
        return false;
      }
      if (!mounted.current) return false;
      const res = await callAction(call);
      // Gone while the call ran (see the unmount above): a switch that went
      // through still lands, one that did not has no page left to say so on.
      if (!mounted.current && (isTransportError(res) || res?.error)) {
        clearProbe();
        return false;
      }
      if (isTransportError(res)) {
        fail(undefined, true);
        return false;
      }
      const accountId = res?.accountId ?? target.accountId;
      if (res?.error || !accountId) {
        fail(res?.error, false);
        return false;
      }
      go({ name: target.name, accountId }, startedAt);
      return true;
    },
    [currentAccountId, begin, fail, go],
  );

  const land = useCallback<WorkspaceSwitchApi['land']>(
    (target) => {
      if (overlayRef.current?.phase === 'landing') return;
      const startedAt = overlayRef.current?.startedAt ?? begin(target.name, target.accountId);
      go(target, startedAt);
    },
    [begin, go],
  );

  const ready = useCallback<WorkspaceSwitchApi['ready']>((accountId) => {
    if (accountId) readyFor.current.add(accountId);
    else settled.current = true;
    setReadyTick((n) => n + 1);
  }, []);

  const api = useMemo<WorkspaceSwitchApi>(
    () => ({ switching: overlay !== null, switchTo, land, ready }),
    [overlay, switchTo, land, ready],
  );

  return (
    <WorkspaceSwitchContext.Provider value={api}>
      {/* `contents`: no box of its own, so the shell lays out exactly as before. */}
      <div className="contents" inert={overlay ? true : undefined} data-testid="workspace-switch-scope">
        {children}
      </div>
      {overlay ? <SwitchOverlay overlay={overlay} m={m} /> : null}
    </WorkspaceSwitchContext.Provider>
  );
}

/** The probe script's overlay, for a page this provider is no longer on. Never past the safety cap. */
function showProbe(label: string): void {
  const el = document.documentElement;
  el.style.setProperty(SWITCHING_LABEL_VAR, JSON.stringify(label));
  el.classList.add(SWITCHING_CLASS);
  window.setTimeout(clearProbe, SWITCH_SAFETY_MS);
}

function clearProbe(): void {
  const el = document.documentElement;
  el.classList.remove(SWITCHING_CLASS);
  el.style.removeProperty(SWITCHING_LABEL_VAR);
}

/**
 * The overlay: the page blurred behind, a spinner and "Switching to {name}".
 * Drawn with the same classes as the probe's CSS overlay (globals.css), so the
 * hand-over on the new page does not move a pixel. Covers the whole viewport,
 * safe areas included, and swallows every click and key.
 */
function SwitchOverlay({ overlay, m }: { overlay: Overlay; m: WorkspaceSwitchMessages }) {
  const ref = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const label = t(m.switchingTo, { name: overlay.name });
  // Only a switch started on this page fades in; a landing takes over an overlay already on screen.
  const fade = overlay.phase === 'switching' ? 'ws-switch-in' : '';
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelId}
      aria-busy="true"
      tabIndex={-1}
      data-testid="workspace-switch-overlay"
      data-phase={overlay.phase}
      onKeyDown={(e) => {
        // Nothing behind it can be reached: Tab stays here, Escape does nothing.
        if (e.key === 'Tab' || e.key === 'Escape') e.preventDefault();
      }}
      className="fixed inset-0 z-[100] outline-none"
    >
      {/* The fade-in sits on the parts, never on this box: an ancestor with
          opacity below 1 is a backdrop root, so the blur would see nothing
          while it fades and pop in at the end. */}
      <div aria-hidden className={`ws-switch-backdrop ${fade}`} />
      <div className={fade}>
        <div aria-hidden className="ws-switch-ring" />
        <p id={labelId} role="status" aria-live="polite" className="ws-switch-label" data-testid="workspace-switch-label">
          {label}
        </p>
      </div>
    </div>
  );
}

/**
 * Says the home rendered for this account: rendered by the admin home after
 * its content, so its effect runs once the home has committed. A switch
 * landing there lets its overlay go then. Without an account: the page
 * settled on something that is not the home (the admin error boundary), and
 * the overlay goes as well.
 */
export function WorkspaceReady({ accountId }: { accountId?: string }) {
  const { ready } = useWorkspaceSwitch();
  useEffect(() => {
    ready(accountId);
  }, [ready, accountId]);
  return null;
}
