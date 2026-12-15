import { useEffect, useState, type RefObject } from 'react';
import { isTextEntry } from '@/lib/keyboard-reveal';

/** Less than this is a browser bar coming or going, not a keyboard. */
const KEYBOARD_MIN_PX = 120;

/**
 * The phone's keyboard, and what it was opened for: the chat's composer, or
 * another field (`aside`: a step of the script, a card, the form inside the
 * preview). Null while it is closed.
 *
 * Read from the height of what is visible against the tallest it was at this
 * width, which holds both where the keyboard shrinks the page (Android Chrome)
 * and where it covers it (iOS Safari). What it is for follows the focus only
 * while the focus is on a field: tapping a button of the step takes the focus
 * before the keyboard goes, and the page must not move under that finger.
 */
export type PhoneKeyboard = 'composer' | 'aside' | null;

export function usePhoneKeyboard(narrow: boolean, preview: RefObject<HTMLElement | null>): PhoneKeyboard {
  const [keyboard, setKeyboard] = useState<PhoneKeyboard>(null);
  useEffect(() => {
    if (!narrow) {
      setKeyboard(null);
      return;
    }
    const vv = window.visualViewport;
    let width = 0;
    let tallest = 0;
    let typing: PhoneKeyboard = null;
    let frame = 0;
    const sync = () => {
      // Zooming in with two fingers shrinks the visual viewport too: undone by its scale.
      const visible = vv ? vv.height * vv.scale : window.innerHeight;
      if (window.innerWidth !== width) {
        width = window.innerWidth;
        tallest = 0;
      }
      tallest = Math.max(tallest, visible);
      let el = document.activeElement;
      if (el instanceof HTMLIFrameElement && preview.current?.contains(el)) {
        try {
          el = el.contentDocument?.activeElement ?? null;
        } catch {
          el = null;
        }
      }
      if (isTextEntry(el)) typing = el.closest('[data-testid="dapti-dock"]') ? 'composer' : 'aside';
      setKeyboard(tallest - visible > KEYBOARD_MIN_PX ? typing : null);
    };
    // After the focus has moved: a blur of this window comes before the frame takes it.
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(sync);
    };
    sync();
    vv?.addEventListener('resize', sync);
    window.addEventListener('resize', sync);
    window.addEventListener('blur', soon);
    document.addEventListener('focusin', soon);
    return () => {
      cancelAnimationFrame(frame);
      vv?.removeEventListener('resize', sync);
      window.removeEventListener('resize', sync);
      window.removeEventListener('blur', soon);
      document.removeEventListener('focusin', soon);
    };
  }, [narrow, preview]);
  return keyboard;
}
