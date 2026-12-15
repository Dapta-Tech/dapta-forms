/**
 * Bringing a field into view when the phone's keyboard takes half the screen:
 * the field and its button always, and as much of the question above them as
 * still fits. Used by the chat's list and by the preview's own document.
 */

/** Air kept around what is brought into view, in px. */
const PAD = 8;

/**
 * Where to scroll. `field` (its top) and `bottom` (the end of the
 * button) are positions in the scrolled content; `view` is the room there is.
 * The end of the button goes to the bottom edge, which leaves the most room for
 * the question above, unless that would push the field itself off the top.
 */
export function revealOffset({ field, bottom, view }: { field: number; bottom: number; view: number }): number {
  return Math.max(0, Math.min(bottom + PAD - view, field - PAD));
}

/** A field the person types in (not a checkbox, a button or a picker). */
export function isTextEntry(el: Element | null | undefined): el is HTMLElement {
  if (!el) return false;
  if (el.tagName === 'TEXTAREA') return true;
  if (el.tagName === 'INPUT') return !/^(button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/i.test((el as HTMLInputElement).type);
  return (el as HTMLElement).isContentEditable === true;
}

/** Scroll `scroller` alone (never the page around it) so `field` and its button show, the question above them as far as it fits. */
export function revealField(scroller: HTMLElement, field: HTMLElement, button: Element | null): void {
  // The document's own scroller is measured by its viewport, any other by its box.
  const root = scroller === scroller.ownerDocument.scrollingElement;
  const start = root ? 0 : scroller.getBoundingClientRect().top;
  const y = (px: number) => px - start + scroller.scrollTop;
  const f = field.getBoundingClientRect();
  scroller.scrollTop = revealOffset({
    field: y(f.top),
    bottom: y(button ? Math.max(button.getBoundingClientRect().bottom, f.bottom) : f.bottom),
    view: scroller.clientHeight,
  });
}

/** `revealField` in every box between the field and the page that scrolls, the innermost first. */
export function revealInScrollers(field: HTMLElement, button: Element | null): void {
  const root = field.ownerDocument.scrollingElement;
  for (let el = field.parentElement; el; el = el.parentElement) {
    if (el.scrollHeight <= el.clientHeight) continue;
    if (el !== root && !/auto|scroll/.test(getComputedStyle(el).overflowY)) continue;
    revealField(el, field, button && el.contains(button) ? button : null);
  }
}
