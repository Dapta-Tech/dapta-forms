'use client';

/**
 * One response, read in full, in a panel beside the table.
 *
 * The table cannot show a long answer: every cell is one truncated line, and
 * the full text used to live only in a native tooltip that cannot be selected
 * and never appears on a touch screen. Owners were downloading the CSV just to
 * read what people wrote. The panel is where a response is read: every question
 * with its whole answer, and the arrows to walk the page one response at a time.
 *
 * Everything the panel prints is formatted on the server (`buildResponseDetail`);
 * this file only lays it out and handles opening, closing and walking.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { t } from '@quill/shared';
import { Drawer } from '@/components/drawer';
import { inNestedDialog } from '@/components/modal';
import type { AnswerView, ResponseDetail } from './response-detail';
import { StatusBadge } from './status-badge';
import { SubmissionFileButton, type FileButtonLabels } from './submission-file-button';
import { DeleteSubmissionButton } from './row-actions';
import { RESPONSE_PARAM, SHEET_VIEW, VIEW_PARAM } from './viewer-params';
import { SelectionBar, SelectionProvider, useSelection, type SelectionLabels } from './table-selection';
import { arrowDirection, cellGrid, clampCursor, moveCursor, revealCell, type Cursor } from './sheet-cursor';
import { useSheetSignal } from './column-filter';
import { PRIVATE } from '@/lib/replay-privacy';

export interface PanelLabels {
  responseTitle: string;
  prevResponse: string;
  nextResponse: string;
  closeResponse: string;
  /** "{n} of {total}" */
  responsePosition: string;
  answersTitle: string;
  detailsTitle: string;
  noAnswer: string;
  colStatus: string;
  colSubmitted: string;
  colStarted: string;
  colScore: string;
  responseId: string;
  /** The page it was given on (#199). */
  pageRow: string;
  /** Beside the page, when the visitor's HubSpot tracking cookie arrived with the response. */
  hubspotCookie: string;
  utmTitle: string;
  /** "{n} of {total} answered" */
  answeredCount: string;
  badgeCompleted: string;
  badgePartial: string;
  delete: string;
  deleteConfirm: string;
  sheetOpen: string;
  sheetClose: string;
  /** "Score {score}" */
  scoreValue: string;
}

const LABEL_ID = 'response-panel-title';

/**
 * Put the viewer's state in the address bar without a navigation. Native
 * `replaceState`, never `router.replace`: the router would re-run the server
 * page (and its API calls) just to move a panel. Replace rather than push, so
 * walking twenty responses does not leave twenty Back steps behind.
 */
function writeParam(name: string, value: string | null): void {
  const url = new URL(window.location.href);
  if (value) url.searchParams.set(name, value);
  else url.searchParams.delete(name);
  window.history.replaceState(null, '', url);
}

/**
 * Whether a popup anchored over the table is open (a column's filter menu).
 * It is portalled out of the sheet, so the sheet's keys (arrows, Enter, Esc,
 * Tab) must leave it alone while it is up: Esc closes the menu, not the sheet
 * (the Esc that closes it is also marked consumed, see `AnchoredMenu`).
 */
function popupOpen(): boolean {
  return document.querySelector('[data-anchored-menu]') != null;
}

/** Whether the table is open as the full-screen sheet; read by `PagerLink`. */
const SheetContext = createContext(false);

/**
 * A pager link that keeps the sheet open on the next page. The hrefs are built
 * on the server, which cannot know the sheet was opened after the page loaded
 * (the toggle only rewrites the address bar), so the view is added here.
 */
export function PagerLink({
  href,
  className,
  children,
}: {
  href: string;
  className: string;
  children: ReactNode;
}) {
  const sheet = useContext(SheetContext);
  let to = href;
  if (sheet) {
    const q = new URLSearchParams(href.replace(/^\?/, ''));
    q.set(VIEW_PARAM, SHEET_VIEW);
    to = `?${q.toString()}`;
  }
  return (
    <Link href={to} scroll={false} className={className}>
      {children}
    </Link>
  );
}

const TOOLBAR_BUTTON =
  'inline-flex h-9 shrink-0 items-center gap-2 rounded-full border border-input bg-card px-3.5 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/**
 * Wraps the submissions table: a click on a row (or on its "View response"
 * button) opens that response in the panel, and a click on one answer cell
 * opens it scrolled to that question.
 *
 * The rows stay server-rendered; one delegated handler here reads the row's
 * `data-response-id` and the cell's `data-answer-key`. A click that lands on
 * something that already does a job (a file button, the delete button, a link,
 * a dialog opened from the row) keeps doing that job and opens nothing, and so
 * does a drag that selected text: copying an answer out of the table must not
 * throw a panel over it.
 *
 * The same table can be opened as a full-screen sheet over the whole app. The
 * markup does not change: the wrapper carries `data-sheet`, and the table's
 * own `in-data-sheet:` classes take the room (sticky header, wider cells, three
 * lines per cell). The panel opens over the sheet exactly as over the page.
 *
 * It also holds the page's selection (the row checkboxes and the bar that acts
 * on it) and, in the sheet, the keyboard cursor: the arrows move a cell
 * outline, Enter opens that response on that question, and with the panel open
 * Up/Down walk responses and Left/Right walk questions, the cursor following.
 */
export function ResponsesViewer({
  formId,
  title,
  items,
  initialId,
  linked,
  initialSheet = false,
  labels,
  fileLabels,
  selectionLabels,
  pager,
  lead,
  filters,
  searchSlot,
  children,
}: {
  formId: string;
  /** The form's name, on the sheet's top bar. */
  title: string;
  items: ResponseDetail[];
  /** `?response=` on load. Ignored when that response is neither on this page nor `linked`. */
  initialId?: string;
  /**
   * The response `?response=` names, read by id because it is not on this page
   * (an older one, past the rows shown, or one the filter hides). It opens on
   * its own: it is not a row of this table, so there is nothing to walk to.
   */
  linked?: ResponseDetail | null;
  /** `?view=sheet` on load. */
  initialSheet?: boolean;
  labels: PanelLabels;
  fileLabels: FileButtonLabels;
  /** The bar that appears over the table with a selection. */
  selectionLabels: SelectionLabels;
  /** The range and the page links, under the table in both views. */
  pager?: ReactNode;
  /** What leads the page's toolbar (the Summary | Responses switch). Not drawn in the sheet. */
  lead?: ReactNode;
  /** The filter chips: in the toolbar on the page, above the table in the sheet. */
  filters?: ReactNode;
  /** The place kept in the sheet's top bar for the search box, which lives in the page header. */
  searchSlot?: ReactNode;
  children: ReactNode;
}) {
  /** `linked`, only while it is not one of the rows: a row on the page always wins. */
  const offPage = linked && !items.some((i) => i.id === linked.id) ? linked : null;
  /** A response the panel can show: a row of this page, or the linked one. */
  const detailOf = (id: string | null): ResponseDetail | null =>
    id == null ? null : (items.find((i) => i.id === id) ?? (offPage?.id === id ? offPage : null));
  const [openId, setOpenId] = useState<string | null>(() =>
    initialId && detailOf(initialId) ? initialId : null,
  );
  /**
   * The question the panel should land on: the cell that was clicked. Walking
   * to the next response keeps it, so the same question can be compared down
   * the page; a click on the row itself, away from any answer, clears it.
   */
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [sheet, setSheet] = useState(initialSheet);
  /**
   * Whether the checkboxes are out. Off, the table is only read and carries no
   * column of empty boxes; "Select" brings them in, and putting them away
   * drops whatever was ticked, so nothing stays selected out of sight.
   */
  const [selectMode, setSelectMode] = useState(false);
  // The search box in the page header moves over the sheet's bar while it is open.
  useSheetSignal(sheet);
  /**
   * The sheet fades in only when the person opens it. Mounted already open
   * (a reload, a page link, a filter change: each one remounts the viewer)
   * it is simply there; replaying the fade on every filter check flashed the
   * page behind the sheet.
   */
  const [fadeIn, setFadeIn] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const openSheetRef = useRef<HTMLButtonElement>(null);
  const closeSheetRef = useRef<HTMLButtonElement>(null);
  const index = openId ? items.findIndex((i) => i.id === openId) : -1;
  const current = detailOf(openId);
  /**
   * The last response opened. Closing clears `openId` at once (the dialog
   * contract ends there), but the drawer keeps drawing this one while it
   * slides out, instead of emptying mid-animation.
   */
  const [shownId, setShownId] = useState(openId);
  const shownIndex = shownId ? items.findIndex((i) => i.id === shownId) : -1;
  const shown = current ?? detailOf(shownId);
  const shownAt = current ? index : shownIndex;
  const pageIds = useMemo(() => items.map((i) => i.id), [items]);
  const selection = useSelection(pageIds);
  /**
   * The sheet's cell cursor. It is only drawn once an arrow key has been
   * pressed: a pointer or a touch screen never sees it, even though it quietly
   * follows the panel, so Esc can hand the keyboard back where it left off.
   */
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const [cursorOn, setCursorOn] = useState(false);

  /** Open (or close, with null) a response. `key` names the question to land on; omitted, it is kept. */
  const show = useCallback((id: string | null, key?: string | null) => {
    setOpenId(id);
    if (id) setShownId(id);
    if (key !== undefined) setFocusKey(key);
    writeParam(RESPONSE_PARAM, id);
  }, []);

  const toggleSheet = useCallback((on: boolean) => {
    setSheet(on);
    setFadeIn(on);
    if (!on) setCursorOn(false);
    writeParam(VIEW_PARAM, on ? SHEET_VIEW : null);
  }, []);

  const go = useCallback(
    (delta: number) => {
      // The linked response is not a row: there is no next one to walk to.
      if (index < 0) return;
      const next = items[index + delta];
      if (next) show(next.id);
    },
    [items, index, show],
  );

  // Land on the clicked question, or at the top: never at the scroll depth of
  // the response before.
  useEffect(() => {
    if (!openId) return;
    const body = document.querySelector<HTMLElement>('[data-drawer-body]');
    const scroller = body?.parentElement;
    if (!body || !scroller) return;
    const target = focusKey
      ? body.querySelector<HTMLElement>(`[data-answer-key="${CSS.escape(focusKey)}"]`)
      : null;
    if (!target) {
      scroller.scrollTo({ top: 0 });
      return;
    }
    // Measured, not `scrollIntoView`: that would also scroll the panel's
    // clipped ancestors and shift the whole drawer.
    const top =
      target.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top +
      scroller.scrollTop;
    scroller.scrollTo({ top: Math.max(0, top - 16) });
  }, [openId, focusKey]);

  // Mark the open response's row, and keep it in view while walking the sheet.
  useEffect(() => {
    const rows = [
      ...(rootRef.current?.querySelectorAll<HTMLElement>('tr[data-response-id]') ?? []),
    ];
    let active: HTMLElement | null = null;
    for (const row of rows) {
      const on = row.dataset.responseId === openId;
      row.toggleAttribute('data-active', on);
      if (on) active = row;
    }
    if (sheet && active) active.scrollIntoView({ block: 'nearest' });
  }, [openId, sheet]);

  // The open response left the page (deleted from the panel, or by someone
  // else before a refresh): close rather than show a record that is gone.
  useEffect(() => {
    if (openId && !current) show(null, null);
  }, [openId, current, show]);

  // The same on load: the table is mounted afresh after a delete, and a
  // `?response=` naming a row that is gone opens nothing, so drop it from the
  // address bar too rather than leave a link to a deleted response.
  useEffect(() => {
    if (initialId && !detailOf(initialId)) writeParam(RESPONSE_PARAM, null);
    // Once, on mount: later changes are the effect above's.
  }, []);

  // Up / Down walk the page, like the arrows in the header. Not while a dialog
  // opened from the panel has the keys (a file preview, the delete confirm),
  // and not inside the scrolling body, where the arrows scroll the answers.
  // In the sheet, Left / Right walk the questions of the open response too.
  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => {
      const dir = arrowDirection(e.key);
      if (!dir || ((dir === 'left' || dir === 'right') && !sheet)) return;
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const panel =
        document.getElementById(LABEL_ID)?.closest<HTMLElement>('[role="dialog"]') ?? null;
      if (inNestedDialog(e.target, panel)) return;
      if (
        e.target instanceof Element &&
        e.target.closest('[data-drawer-body], input, textarea, select')
      )
        return;
      e.preventDefault();
      if (dir === 'up' || dir === 'down') {
        go(dir === 'up' ? -1 : 1);
        return;
      }
      const keys = current.answers.map((a) => a.key);
      const at = focusKey ? keys.indexOf(focusKey) : -1;
      const next = at < 0 ? 0 : Math.min(Math.max(at + (dir === 'left' ? -1 : 1), 0), keys.length - 1);
      if (keys[next] !== undefined) setFocusKey(keys[next]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current, go, sheet, focusKey]);

  // The cursor follows the panel: onto the open response's row, and onto the
  // question the panel highlights (when it names one, else the column stays).
  useEffect(() => {
    if (!sheet || index < 0) return;
    const grid = cellGrid(rootRef.current);
    const cells = grid[index] ?? [];
    const col = focusKey ? cells.findIndex((c) => c.dataset.answerKey === focusKey) : -1;
    setCursor((prev) => ({ row: index, col: col >= 0 ? col : (prev?.col ?? 0) }));
  }, [sheet, index, focusKey]);

  // The arrows move the cursor and Enter opens the cell under it: in the
  // sheet only (on the page the arrows scroll), and only while no dialog is up
  // (the panel has its own keys) and no text field or menu has the focus.
  useEffect(() => {
    if (!sheet) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('[aria-modal="true"]') || popupOpen()) return;
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const dir = arrowDirection(e.key);
      if (!dir && e.key !== 'Enter') return;
      if (
        e.target instanceof Element &&
        e.target.closest('input:not([type="checkbox"]), textarea, select, [contenteditable="true"]')
      )
        return;
      const grid = cellGrid(rootRef.current);
      if (dir) {
        e.preventDefault();
        setCursorOn(true);
        setCursor((prev) => moveCursor(prev, dir, grid.length, grid[0]?.length ?? 0));
        return;
      }
      // Enter belongs to whatever has the focus (a button, a link), unless
      // that is the cursor's own cell.
      const cell = cursor ? grid[cursor.row]?.[cursor.col] : undefined;
      if (!cursorOn || !cell || document.activeElement !== cell) return;
      const id = cell.closest<HTMLElement>('tr[data-response-id]')?.dataset.responseId;
      if (!id) return;
      e.preventDefault();
      show(id, cell.dataset.answerKey ?? null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sheet, cursor, cursorOn, show]);

  // Draw the cursor, keep it in view, and give it the focus while no panel is
  // open (so Enter lands on it, and Esc from the panel comes back to it).
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    for (const el of root.querySelectorAll('[data-cursor]')) el.removeAttribute('data-cursor');
    if (!sheet || !cursorOn || !cursor) return;
    const grid = cellGrid(root);
    const at = clampCursor(cursor, grid.length, grid[0]?.length ?? 0);
    const cell = grid[at.row]?.[at.col];
    if (!cell) return;
    cell.setAttribute('data-cursor', '');
    revealCell(cell);
    if (!current) {
      cell.tabIndex = -1;
      cell.focus({ preventScroll: true });
    }
  }, [sheet, cursor, cursorOn, current, items]);

  // While the sheet is up: the page behind it does not scroll, focus starts on
  // the way out, and Esc leaves it. Esc belongs to any dialog first (the panel,
  // a file preview, a delete confirm): the sheet only takes one nobody else is
  // showing, so the first Esc closes the panel and the second the sheet.
  useEffect(() => {
    if (!sheet) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // Not while the person is typing a search: every new set of rows mounts
    // this sheet again, and taking the focus then would cut the word short.
    if (!document.activeElement?.closest('[data-response-search]')) closeSheetRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      // `aria-modal`, not `role="dialog"`: every open dialog here (Modal,
      // Drawer, ConfirmDialog) is modal, while the admin shell's mobile nav
      // is a `role="dialog"` that lives in the DOM even when shut. An open
      // modal owns Esc and Tab; the sheet only takes the keys nobody else is.
      // So does a column's filter menu, which is not modal but is on top; the
      // Esc that closed it arrives here consumed, the menu already gone.
      if (e.defaultPrevented || document.querySelector('[aria-modal="true"]') || popupOpen()) return;
      if (e.key === 'Escape') {
        toggleSheet(false);
        return;
      }
      // Tab stays inside the sheet: it covers the rail and the page header,
      // and focus wandering onto controls nobody can see is what the trap in
      // `useDialogA11y` exists to stop. Not `aria-modal` on the sheet itself,
      // since that is what the check above reads to hand the keys to a dialog.
      if (e.key !== 'Tab') return;
      const root = rootRef.current;
      if (!root) return;
      const items = [
        ...root.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ].filter((el) => el.offsetParent !== null);
      // The search box is drawn over its slot in the bar but lives in the page
      // header, outside the sheet: it takes its turn where the slot is.
      const slot = root.querySelector('[data-search-slot]');
      const search = [
        ...document.querySelectorAll<HTMLElement>('[data-in-sheet] input, [data-in-sheet] button'),
      ];
      if (slot && search.length > 0) {
        const after = items.findIndex(
          (el) => (slot.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        );
        items.splice(after < 0 ? items.length : after, 0, ...search);
      }
      if (items.length === 0) return;
      // Every Tab is moved by hand, not only the one at either end. Safari
      // does not Tab to links, so the pager's last link never took the focus
      // there, the wrap never ran, and focus fell out to the page behind.
      // By hand, the order is this list in every browser. From a cell the
      // cursor focused (not in the list), Tab goes to the next control after
      // it in the page, as it would natively.
      e.preventDefault();
      const active = document.activeElement as HTMLElement | null;
      const n = items.length;
      let at = active ? items.indexOf(active) : -1;
      if (at >= 0) {
        items[(at + (e.shiftKey ? n - 1 : 1)) % n]!.focus();
        return;
      }
      if (!active || !root.contains(active)) {
        items[e.shiftKey ? n - 1 : 0]!.focus();
        return;
      }
      at = items.findIndex(
        (el) => (active.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
      );
      if (e.shiftKey) items[at <= 0 ? n - 1 : at - 1]!.focus();
      else items[at < 0 ? 0 : at]!.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      openSheetRef.current?.focus();
    };
  }, [sheet, toggleSheet]);

  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as Element;
    const trigger = target.closest<HTMLElement>('[data-open-response]');
    if (trigger?.dataset.openResponse) {
      show(trigger.dataset.openResponse, null);
      return;
    }
    if (
      target.closest(
        'a, button, input, select, textarea, label, [role="dialog"], [role="alertdialog"]',
      )
    )
      return;
    if (window.getSelection()?.toString()) return;
    const row = target.closest<HTMLElement>('tr[data-response-id]');
    if (!row?.dataset.responseId) return;
    const cell = target.closest<HTMLElement>('td[data-answer-key]');
    show(row.dataset.responseId, cell?.dataset.answerKey ?? null);
  };

  const bar = <SelectionBar formId={formId} labels={selectionLabels} />;
  const selecting = selection.ids.length > 0;
  const selectToggle = (
    <button
      type="button"
      onClick={() => {
        if (selectMode) selection.clear();
        setSelectMode(!selectMode);
      }}
      aria-pressed={selectMode}
      data-testid="select-mode"
      className={
        selectMode
          ? 'inline-flex h-9 shrink-0 items-center gap-2 rounded-full bg-primary px-3.5 text-sm font-semibold text-primary-foreground transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]'
          : TOOLBAR_BUTTON
      }
    >
      <i aria-hidden className={`pi ${selectMode ? 'pi-check' : 'pi-check-square'}`} style={{ fontSize: 12 }} />
      <span className={sheet ? 'hidden sm:inline' : undefined}>
        {selectMode ? selectionLabels.selectModeDone : selectionLabels.selectMode}
      </span>
    </button>
  );

  return (
    <SelectionProvider value={selection}>
    <SheetContext.Provider value={sheet}>
      <div
        ref={rootRef}
        data-sheet={sheet ? '' : undefined}
        data-select={selectMode ? '' : undefined}
        data-testid="responses-viewer"
        className={
          sheet
            ? `fixed inset-0 z-40 flex flex-col bg-background ${fadeIn ? 'animate-backdrop-in' : ''}`
            : 'flex flex-col gap-3'
        }
      >
        {sheet ? (
          <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-popover px-4 sm:px-5">
            {/* With a selection, the bar takes the title's place: the sheet
                keeps its height, and the table does not jump. */}
            {selecting ? (
              bar
            ) : (
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  aria-hidden
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground ring-1 ring-primary-edge"
                >
                  <i className="pi pi-table" style={{ fontSize: 12 }} />
                </span>
                <h2 className="truncate text-base font-semibold">{title}</h2>
              </div>
            )}
            <div className="flex min-w-0 shrink-0 items-center gap-2">
            {/* On a phone the selection's bar needs the room: the search steps aside. */}
            {searchSlot ? <div className={selecting ? 'hidden sm:block' : undefined}>{searchSlot}</div> : null}
            {selectToggle}
            <button
              ref={closeSheetRef}
              type="button"
              onClick={() => toggleSheet(false)}
              aria-label={labels.sheetClose}
              title={labels.sheetClose}
              data-testid="sheet-close"
              className={TOOLBAR_BUTTON}
            >
              <i aria-hidden className="pi pi-window-minimize" style={{ fontSize: 12 }} />
              <span className="hidden sm:inline">{labels.sheetClose}</span>
            </button>
            </div>
          </div>
        ) : (
          <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
            {lead}
            {filters}
            <div className="ml-auto flex shrink-0 items-center gap-2">
              {selectToggle}
              <button
                ref={openSheetRef}
                type="button"
                onClick={() => toggleSheet(true)}
                data-testid="sheet-open"
                className={TOOLBAR_BUTTON}
              >
                <i aria-hidden className="pi pi-expand" style={{ fontSize: 12 }} />
                {labels.sheetOpen}
              </button>
            </div>
          </div>
        )}
        <div
          onClick={onClick}
          className={sheet ? 'flex min-h-0 flex-1 flex-col p-3 sm:p-4' : undefined}
        >
          {sheet && filters ? <div className="mb-3 empty:hidden">{filters}</div> : null}
          {children}
        </div>
        {/* On the page the selection's bar floats over the foot of the screen,
            so it is at hand however far down the table the rows were ticked.
            Centred with auto margins, not a transform: the bar animates in with
            one, and the two would fight. */}
        {!sheet && selecting ? (
          <div className="pointer-events-none fixed inset-x-0 bottom-6 z-30 flex justify-center px-4">
            <div className="pointer-events-auto max-w-full rounded-full border border-border bg-popover px-2 py-1.5 pl-4 shadow-lg">
              {bar}
            </div>
          </div>
        ) : !sheet ? (
          bar
        ) : null}
        {pager ? (
          <div
            className={
              sheet ? 'shrink-0 border-t border-border bg-popover px-4 py-2.5 sm:px-5' : undefined
            }
          >
            {pager}
          </div>
        ) : null}
      </div>
      <Drawer
        open={current != null}
        onClose={() => show(null, null)}
        labelId={LABEL_ID}
        header={
          shown ? (
            <PanelHeader
              detail={shown}
              // The linked response has no place in this page: no "n of total".
              position={
                shownAt >= 0 ? t(labels.responsePosition, { n: shownAt + 1, total: items.length }) : ''
              }
              hasPrev={shownAt > 0}
              hasNext={shownAt >= 0 && shownAt < items.length - 1}
              onPrev={() => go(-1)}
              onNext={() => go(1)}
              onClose={() => show(null, null)}
              labels={labels}
            />
          ) : null
        }
        footer={
          shown ? (
            <div className="flex justify-end">
              <DeleteSubmissionButton
                formId={formId}
                submissionId={shown.id}
                size="md"
                labels={{
                  delete: labels.delete,
                  confirm: labels.deleteConfirm,
                }}
              />
            </div>
          ) : null
        }
      >
        {shown ? (
          <ResponseDetailView
            detail={shown}
            formId={formId}
            labels={labels}
            fileLabels={fileLabels}
            focusKey={focusKey}
          />
        ) : null}
      </Drawer>
    </SheetContext.Provider>
    </SelectionProvider>
  );
}

function IconButton({
  icon,
  label,
  onClick,
  disabled,
  testId,
}: {
  icon: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  testId: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      data-testid={testId}
      className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-input text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40"
    >
      <i aria-hidden className={`pi ${icon}`} style={{ fontSize: 12 }} />
    </button>
  );
}

/**
 * The header's identity, by one rule for every form: the title is the first
 * contact the form collected (name, then email, then phone), the line under it
 * the next one. A form that asks for none of them keeps the same layout with an
 * anonymous title and a person icon in the avatar.
 */
function identity(respondent: ResponseDetail['respondent'], anonymous: string) {
  const [title, contact] = [respondent.name, respondent.email, respondent.phone].filter(
    (v): v is string => v != null,
  );
  return { title: title ?? anonymous, contact: contact ?? null };
}

/** Up to two initials for the avatar: from the name, else the email's first letter. */
function initials(respondent: ResponseDetail['respondent']): string | null {
  const words = respondent.name?.split(/\s+/).filter(Boolean) ?? [];
  if (words.length > 0)
    return words
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('');
  return respondent.email ? respondent.email[0]!.toUpperCase() : null;
}

export function PanelHeader({
  detail,
  position,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onClose,
  labels,
}: {
  detail: ResponseDetail;
  position: string;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  labels: PanelLabels;
}) {
  const { title, contact } = identity(detail.respondent, labels.responseTitle);
  const mark = initials(detail.respondent);
  return (
    <div className="flex flex-col gap-4">
      {/* The walk on the left with where you are in it, the way out on the right. */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex shrink-0 items-center gap-1.5">
          <IconButton
            icon="pi-chevron-up"
            label={labels.prevResponse}
            onClick={onPrev}
            disabled={!hasPrev}
            testId="response-prev"
          />
          <IconButton
            icon="pi-chevron-down"
            label={labels.nextResponse}
            onClick={onNext}
            disabled={!hasNext}
            testId="response-next"
          />
          <span
            className="ml-1.5 text-xs font-medium tabular-nums text-muted-foreground"
            data-testid="response-position"
          >
            {position}
          </span>
        </div>
        <IconButton
          icon="pi-times"
          label={labels.closeResponse}
          onClick={onClose}
          testId="response-close"
        />
      </div>

      <div key={detail.id} className="flex animate-response-in items-center gap-3">
        <span
          aria-hidden
          className={`${PRIVATE} flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold text-foreground`}
          data-testid="response-avatar"
        >
          {mark ?? <i className="pi pi-user" style={{ fontSize: 16 }} />}
        </span>
        <div className="min-w-0">
          <h2 id={LABEL_ID} className={`${PRIVATE} truncate text-lg font-semibold tracking-tight`}>
            {title}
          </h2>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {contact ? <span className={`${PRIVATE} truncate`}>{contact}</span> : null}
            {contact ? (
              <span aria-hidden className="text-faint">
                ·
              </span>
            ) : null}
            <span>{detail.submittedAt}</span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge
          completed={detail.completed}
          label={detail.completed ? labels.badgeCompleted : labels.badgePartial}
        />
        {detail.score != null ? (
          <span
            className="inline-flex items-center rounded-full bg-score/15 px-2.5 py-0.5 text-xs font-semibold text-score-ink"
            data-testid="response-score"
          >
            {t(labels.scoreValue, { score: detail.score })}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function AnswerValueView({
  answer,
  responseId,
  formId,
  labels,
  fileLabels,
}: {
  answer: AnswerView;
  responseId: string;
  formId: string;
  labels: PanelLabels;
  fileLabels: FileButtonLabels;
}) {
  switch (answer.kind) {
    case 'empty':
      return <p className="text-sm italic text-faint">{labels.noAnswer}</p>;
    case 'text':
      return (
        <p
          className={
            answer.long
              ? 'whitespace-pre-wrap break-words text-base leading-relaxed text-foreground'
              : 'break-words text-base font-medium text-foreground'
          }
        >
          {answer.text}
        </p>
      );
    case 'choices':
      return (
        <ul className="flex flex-wrap gap-2">
          {answer.choices.map((c, i) => (
            <li
              key={`${c}-${i}`}
              className="inline-flex items-center rounded-full border border-border bg-muted px-3 py-1 text-sm font-medium text-foreground"
            >
              {c}
            </li>
          ))}
        </ul>
      );
    case 'link':
      return (
        <a
          href={answer.href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 break-all text-base font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground"
        >
          {answer.text}
          <i aria-hidden className="pi pi-external-link shrink-0" style={{ fontSize: 11 }} />
        </a>
      );
    case 'file':
      return (
        <SubmissionFileButton
          formId={formId}
          submissionId={responseId}
          stepKey={answer.key}
          name={answer.name}
          labels={fileLabels}
        />
      );
  }
}

/**
 * One answer's row: the question in the quiet voice, the answer under it, a
 * hairline between rows. The question opened from a table cell is lifted onto a
 * grey ground with a ring, so the eye lands on it.
 */
function answerRowClass(focused: boolean): string {
  return focused
    ? '-mx-3 rounded-lg bg-muted px-3 py-3.5 ring-2 ring-primary-edge/40'
    : 'border-b border-border py-3.5 last:border-b-0';
}

/** The panel body: the answers, then the facts about the response. Static, so it renders without a DOM. */
export function ResponseDetailView({
  detail,
  formId,
  labels,
  fileLabels,
  focusKey = null,
}: {
  detail: ResponseDetail;
  formId: string;
  labels: PanelLabels;
  fileLabels: FileButtonLabels;
  /** The question opened from a table cell: outlined in the accent so the eye lands on it. */
  focusKey?: string | null;
}) {
  const heading = 'text-2xs font-medium uppercase tracking-wider text-faint';
  const total = detail.answers.length;
  const answered = detail.answers.filter((a) => a.kind !== 'empty').length;
  const term = 'text-muted-foreground';
  const value = 'min-w-0 text-right';
  return (
    <div
      key={detail.id}
      data-drawer-body
      tabIndex={-1}
      className="flex animate-response-in flex-col gap-7 text-sm outline-none"
    >
      <section>
        <div className="flex items-baseline justify-between gap-3">
          <h3 className={heading}>{labels.answersTitle}</h3>
          <span className="text-xs tabular-nums text-muted-foreground" data-testid="response-answered">
            {t(labels.answeredCount, { n: answered, total })}
          </span>
        </div>
        <ol className="mt-1 flex flex-col" data-testid="response-answers">
          {detail.answers.map((a) => (
            <li
              key={a.key}
              className={answerRowClass(a.key === focusKey)}
              data-answer-kind={a.kind}
              data-answer-key={a.key}
              data-focused={a.key === focusKey ? '' : undefined}
            >
              <p className="text-xs leading-5 text-muted-foreground">{a.label}</p>
              <div className={`${PRIVATE} mt-1`}>
                <AnswerValueView
                  answer={a}
                  responseId={detail.id}
                  formId={formId}
                  labels={labels}
                  fileLabels={fileLabels}
                />
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="border-t border-border pt-5">
        <h3 className={heading}>{labels.detailsTitle}</h3>
        <dl
          className="mt-3 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] items-baseline gap-x-6 gap-y-3"
          data-testid="response-details"
        >
          <dt className={term}>{labels.colStatus}</dt>
          <dd className={value}>
            <StatusBadge
              completed={detail.completed}
              label={detail.completed ? labels.badgeCompleted : labels.badgePartial}
            />
          </dd>
          <dt className={term}>{labels.colStarted}</dt>
          <dd className={`${value} tabular-nums`}>{detail.startedAt}</dd>
          <dt className={term}>{labels.colSubmitted}</dt>
          <dd className={`${value} tabular-nums`}>{detail.submittedAt}</dd>
          {detail.score != null ? (
            <>
              <dt className={term}>{labels.colScore}</dt>
              <dd className={`${value} font-semibold tabular-nums text-score-ink`}>{detail.score}</dd>
            </>
          ) : null}
          {detail.page ? (
            <>
              <dt className={term}>{labels.pageRow}</dt>
              <dd className="flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1 text-right" data-testid="response-page">
                {/* A title wraps between its words; the icon follows its last one.
                    The host rides inside the link, so what reads as the page
                    is never only a title the respondent's browser supplied. */}
                {detail.page.href ? (
                  <a
                    href={detail.page.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={detail.page.href}
                    className={`${PRIVATE} min-w-0 break-words font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground`}
                  >
                    {detail.page.text}
                    {detail.page.host ? (
                      <>
                        <span aria-hidden className="mx-1.5 text-faint">
                          ·
                        </span>
                        <span className="font-normal text-muted-foreground">{detail.page.host}</span>
                      </>
                    ) : null}
                    <i aria-hidden className="pi pi-external-link ml-1.5 inline-block" style={{ fontSize: 11 }} />
                  </a>
                ) : (
                  <span className={`${PRIVATE} min-w-0 break-words`}>{detail.page.text}</span>
                )}
                {detail.hubspotCookie ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-signal/20 px-2 py-0.5 text-2xs font-medium text-foreground">
                    <i aria-hidden className="pi pi-check" style={{ fontSize: 9 }} />
                    {labels.hubspotCookie}
                  </span>
                ) : null}
              </dd>
            </>
          ) : null}
          <dt className={term}>{labels.responseId}</dt>
          <dd className={`${value} select-all break-all text-xs text-muted-foreground`}>{detail.id}</dd>
        </dl>
      </section>

      {detail.utm.length > 0 ? (
        <section className="border-t border-border pt-5">
          <h3 className={heading}>{labels.utmTitle}</h3>
          <dl
            className="mt-3 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] items-baseline gap-x-6 gap-y-3"
            data-testid="response-utm"
          >
            {detail.utm.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className={term}>{k}</dt>
                <dd className={`${value} break-all font-medium`}>{v}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
    </div>
  );
}
