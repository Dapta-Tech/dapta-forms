// @vitest-environment happy-dom
/**
 * React under the browser's page translator. `startPageTranslator` does to the
 * page what the translator does (each text node leaves, `<font>` elements take
 * its place, and again for what appears later); these are the changes React
 * could not make on such a page, and the ones it made without showing them.
 */
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startPageTranslator } from './test/page-translator';
import { installTranslationGuard } from './translation-guard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const native = { removeChild: Node.prototype.removeChild, insertBefore: Node.prototype.insertBefore };

let host: HTMLDivElement;
let root: Root;
let stop: () => void = () => {};

const draw = async (node: ReactNode) => {
  await act(async () => root.render(node));
  // The translator's own delay, then the guard's observers.
  await act(async () => new Promise((r) => setTimeout(r, 30)));
};
const translate = async () => {
  stop = startPageTranslator({ delayMs: 5, startMs: 0 });
  await act(async () => new Promise((r) => setTimeout(r, 20)));
};

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  stop();
  await act(async () => root.unmount());
  host.remove();
});

/** A label with a spinner before it while busy, as most buttons draw it. */
const Label = ({ busy }: { busy: boolean }) => (
  <button type="button">
    {busy ? <i>*</i> : null}
    {busy ? 'Publishing' : 'Publish'}
  </button>
);

describe('without the guard', () => {
  it('React cannot insert beside a translated text: this is the crash', async () => {
    await draw(<Label busy={false} />);
    await translate();
    expect(host.querySelectorAll('font')).toHaveLength(2);
    await expect((async () => await act(async () => root.render(<Label busy />)))()).rejects.toThrow();
  });
});

describe('with the guard', () => {
  beforeAll(() => installTranslationGuard());

  it('inserts beside a translated text, and the text follows', async () => {
    await draw(<Label busy={false} />);
    await translate();
    expect(host.textContent).toBe('Publish~');
    await draw(<Label busy />);
    expect(host.textContent).toBe('*~Publishing~');
    expect(host.querySelector('button')!.firstElementChild!.tagName).toBe('I');
    await draw(<Label busy={false} />);
    expect(host.textContent).toBe('Publish~');
  });

  it('removes a translated text, with its translation', async () => {
    const Line = ({ note }: { note: boolean }) => (
      <p>
        {note ? 'Unsaved ' : null}
        <b>Form</b>
        {note ? ' now' : null}
      </p>
    );
    await draw(<Line note />);
    await translate();
    expect(host.textContent).toBe('Unsaved ~Form~ now~');
    await draw(<Line note={false} />);
    expect(host.textContent).toBe('Form~');
    await draw(<Line note />);
    expect(host.textContent).toBe('Unsaved ~Form~ now~');
  });

  it('shows the new words of a text that changes beside something else', async () => {
    const Status = ({ text }: { text: string }) => (
      <span>
        <i />
        {text}
      </span>
    );
    await draw(<Status text="Saving" />);
    await translate();
    for (const text of ['Saved', 'Saving', 'Saved']) {
      await draw(<Status text={text} />);
      expect(host.textContent).toBe(`${text}~`);
    }
  });

  it('two changes before the translator comes back still end on the last one', async () => {
    const Status = ({ text, dot }: { text: string | null; dot: boolean }) => (
      <span>
        {dot ? <i /> : null}
        {text}
        <b />
      </span>
    );
    await draw(<Status text="One" dot={false} />);
    await translate();
    await act(async () => root.render(<Status text="Two" dot />));
    await act(async () => root.render(<Status text={null} dot={false} />));
    await draw(<Status text="Three" dot />);
    expect(host.textContent).toBe('Three~');
    expect(host.querySelector('span')!.firstElementChild!.tagName).toBe('I');
  });

  it('handles a translator that wraps the text where it is', async () => {
    await draw(<Label busy={false} />);
    const text = host.querySelector('button')!.firstChild!;
    // A first swap elsewhere, so the guard knows the page is being translated.
    const other = document.body.appendChild(document.createElement('p'));
    other.textContent = 'x';
    other.replaceChild(document.createElement('font'), other.firstChild!);
    const font = document.createElement('font');
    text.parentNode!.insertBefore(font, text);
    font.appendChild(text);
    await draw(<Label busy />);
    expect(host.textContent).toBe('*Publishing');
    other.remove();
  });

  it('going back to the original language leaves one copy of each text', async () => {
    await draw(<Label busy={false} />);
    const text = host.querySelector('button')!.firstChild!;
    await translate();
    stop();
    const font = host.querySelector('font')!;
    font.parentNode!.insertBefore(text, font);
    await act(async () => new Promise((r) => setTimeout(r, 5)));
    expect(host.textContent).toBe('Publish');
    await draw(<Label busy />);
    expect(host.textContent).toBe('*Publishing');
  });

  it('still throws on a node that was never in that parent', () => {
    const a = document.createElement('div');
    const b = document.createElement('div');
    const child = b.appendChild(document.createElement('i'));
    expect(() => a.removeChild(child)).toThrow();
    expect(() => a.insertBefore(document.createElement('i'), child)).toThrow();
  });

  describe('a real bug on a translated page still throws', () => {
    let other: HTMLElement;
    beforeEach(() => {
      // A first swap elsewhere, so the guard knows the page is being translated.
      other = document.body.appendChild(document.createElement('p'));
      other.textContent = 'x';
      other.replaceChild(document.createElement('font'), other.firstChild!);
    });
    afterEach(() => other.remove());

    it('an element that is out of the page is not taken for a translated text', () => {
      const parent = document.createElement('div');
      const gone = document.createElement('i');
      expect(() => parent.removeChild(gone)).toThrow();
      expect(() => parent.insertBefore(document.createElement('b'), gone)).toThrow();
    });

    it('a node inside something other than the translator\'s <font> is not taken for a wrapped text', () => {
      const parent = document.body.appendChild(document.createElement('div'));
      const box = parent.appendChild(document.createElement('section'));
      const deep = box.appendChild(document.createElement('i'));
      expect(() => parent.removeChild(deep)).toThrow();
      expect(() => parent.insertBefore(document.createElement('b'), deep)).toThrow();
      // Nothing else was removed in its place.
      expect(parent.firstChild).toBe(box);
      expect(box.firstChild).toBe(deep);
      parent.remove();
    });
  });

  it('installs once', () => {
    const { removeChild } = Node.prototype;
    installTranslationGuard();
    expect(Node.prototype.removeChild).toBe(removeChild);
    expect(removeChild).not.toBe(native.removeChild);
  });
});
