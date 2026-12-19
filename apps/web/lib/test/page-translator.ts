/**
 * A stand-in for the browser's page translator (Chrome's Google Translate),
 * for the specs that check the app survives it.
 *
 * It does to the DOM what the translator does: each text node leaves the page
 * and `<font><font>translation</font></font>` takes its place, and new
 * text is translated the same way a moment after it appears. It also
 * translates changed text again, which Chrome's translator does not always
 * do: a spec that passes here may show the new words untranslated there. The
 * translation here is the same text with a `~` at the end, so a spec can tell
 * translated text from text that is not.
 *
 * It starts `startMs` after the page loads, as the browser does; 0 starts it
 * as soon as the document is parsed, before React takes the page over.
 *
 * Self-contained on purpose: Playwright serializes it into the page
 * (`page.addInitScript(startPageTranslator)`). Returns the way to stop it.
 */
export function startPageTranslator({ delayMs = 40, startMs = 400 }: { delayMs?: number; startMs?: number } = {}): () => void {
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'FONT']);
  const skipped = (text: Text): boolean => {
    for (let el = text.parentElement; el; el = el.parentElement) {
      if (SKIP.has(el.tagName) || el.getAttribute('translate') === 'no' || el.classList.contains('notranslate')) return true;
      if (el.isContentEditable) return true;
    }
    return !text.isConnected;
  };
  const translate = () => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const texts: Text[] = [];
    while (walker.nextNode()) texts.push(walker.currentNode as Text);
    for (const text of texts) {
      if (!text.data.trim() || skipped(text)) continue;
      const outer = document.createElement('font');
      const inner = document.createElement('font');
      inner.textContent = `${text.data}~`;
      outer.appendChild(inner);
      // In this order, as the translator does it.
      text.parentNode!.insertBefore(outer, text);
      text.parentNode!.removeChild(text);
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const observer = new MutationObserver(() => {
    if (timer === undefined) {
      timer = setTimeout(() => {
        timer = undefined;
        translate();
      }, delayMs);
    }
  });
  const start = () => {
    timer = undefined;
    translate();
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
  };
  const arm = () => {
    if (startMs > 0) timer = setTimeout(start, startMs);
    else start();
  };
  if (document.readyState === 'complete') arm();
  else if (startMs > 0) window.addEventListener('load', arm, { once: true });
  else document.addEventListener('DOMContentLoaded', arm, { once: true });
  return () => {
    observer.disconnect();
    clearTimeout(timer);
  };
}
