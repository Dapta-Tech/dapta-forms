/**
 * Keeps React working on a page the browser is translating.
 *
 * The translator takes a text node out of the page and leaves
 * `<font><font>translation</font></font>` where it was. React still holds the
 * old node, so the next change next to it fails: `removeChild` and
 * `insertBefore` throw ("The node to be removed is not a child of this node"),
 * and the whole screen becomes the error page. A change to the text itself
 * does not throw, it just never shows: the save status stays on "Saving...".
 *
 * The guard remembers which `<font>` stands for which text node, and:
 *  - removing a replaced text removes its stand-in;
 *  - inserting before a replaced text inserts before its stand-in;
 *  - changing a replaced text puts the real node back, with its new words.
 *    Chrome's translator does not always translate it again: the new words
 *    may then show in the page's own language, right but untranslated.
 *
 * Nothing changes on a page nobody translates: the two patched methods only
 * step in when the node is not where React left it AND a translation was seen.
 * Anything else still throws, so a real bug is not hidden.
 *
 * Why here and not in the components: hundreds of texts sit beside something
 * that comes and goes (a spinner before a label, a streaming answer), the next
 * one written would bring the crash back, and wrapping each would still not
 * cover the text React is streaming. And why not `translate="no"` on the parts
 * that change: those are the parts a person who needs the translator needs most.
 *
 * Installed by `instrumentation-client.ts`, before React takes the page over,
 * in every document (the dashboard, the preview frame, the public form).
 */

const INSTALLED = '__translationGuard';

const isText = (node: Node): node is Text => node.nodeType === 3;
const isFont = (node: Node | null | undefined): node is HTMLElement => node?.nodeName === 'FONT';

export function installTranslationGuard(win: Window & typeof globalThis = window): void {
  const flags = win as unknown as Record<string, unknown>;
  if (flags[INSTALLED] || typeof win.MutationObserver !== 'function') return;
  flags[INSTALLED] = true;

  const proto = win.Node.prototype;
  const removeChild = proto.removeChild;
  const insertBefore = proto.insertBefore;

  /** The `<font>` standing in for each text node the translator took out. */
  const standIns = new WeakMap<Node, HTMLElement>();
  /** The translator is at work on this page. Until then the guard does nothing. */
  let translated = false;

  // React changed the words of a text that is out of the page: put it back.
  const words = new win.MutationObserver((records) => {
    for (const { target } of records) {
      const font = standIns.get(target);
      if (!font || target.isConnected) continue;
      standIns.delete(target);
      if (font.parentNode) {
        insertBefore.call(font.parentNode, target, font);
        removeChild.call(font.parentNode, font);
      }
    }
  });

  const learn = (records: MutationRecord[]) => {
    const fresh = new Set<Node>();
    for (const r of records) for (const n of r.addedNodes) if (isFont(n)) fresh.add(n);
    for (const r of records) {
      for (const n of r.addedNodes) {
        // The text is back on its own (the original language again, or React
        // moved it): its stand-in must not stay beside it.
        const font = isText(n) && n.isConnected ? standIns.get(n) : undefined;
        if (!font) continue;
        standIns.delete(n);
        if (font.parentNode) removeChild.call(font.parentNode, font);
      }
      for (const n of r.removedNodes) {
        if (!isText(n) || n.isConnected) continue;
        const font = [...r.addedNodes, r.previousSibling, r.nextSibling].find((s) => isFont(s) && fresh.has(s));
        if (!font) continue;
        // One stand-in, one text.
        fresh.delete(font);
        standIns.set(n, font as HTMLElement);
        words.observe(n, { characterData: true });
        translated = true;
      }
    }
  };
  const swaps = new win.MutationObserver(learn);
  swaps.observe(win.document, { childList: true, subtree: true });

  /** What is in `parent` today in the place of `node`, or null when nothing is. */
  const placeOf = (node: Node, parent: Node): Node | null => {
    const font = standIns.get(node);
    if (font?.parentNode === parent) return font;
    // Wrapped where it was, not taken out: the wrapper is its place. Only the
    // translator's `<font>` wraps, so anything else in between is not its doing.
    for (let at: Node = node; at.parentNode; at = at.parentNode) {
      if (at.parentNode === parent) return at;
      if (!isFont(at.parentNode)) return null;
    }
    return null;
  };

  /** Whether the translator moved `node` away from `parent`, so the call must not go through as it is. */
  const moved = (node: Node | null, parent: Node): node is Node => {
    if (!node || node.parentNode === parent) return false;
    learn(swaps.takeRecords());
    if (!translated) return false;
    // Out of the page: only a text the translator took out, never an element.
    if (node.parentNode === null) return isText(node) || standIns.has(node);
    return placeOf(node, parent) !== null;
  };

  proto.removeChild = function <T extends Node>(this: Node, child: T): T {
    if (!moved(child, this)) return removeChild.call(this, child) as T;
    const place = placeOf(child, this);
    standIns.delete(child);
    if (place) removeChild.call(this, place);
    return child;
  };

  proto.insertBefore = function <T extends Node>(this: Node, node: T, ref: Node | null): T {
    if (!moved(ref, this)) return insertBefore.call(this, node, ref) as T;
    return insertBefore.call(this, node, placeOf(ref, this)) as T;
  };
}
