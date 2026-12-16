// @vitest-environment happy-dom
/**
 * A link that opens one card of a page (`?focus=`): the card is brought into
 * view and takes the focus, once it is on the page (`focus-target.ts`).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { focusTargetOf, focusWhenShown } from './focus-target';

afterEach(() => {
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('focusTargetOf', () => {
  it('reads a plain name only', () => {
    expect(focusTargetOf('?tab=connect&focus=crm')).toBe('crm');
    expect(focusTargetOf('?focus=')).toBeNull();
    expect(focusTargetOf('?focus=a"]b')).toBeNull();
    expect(focusTargetOf('')).toBeNull();
  });
});

describe('focusWhenShown', () => {
  it('waits for the card, brings it into view and focuses it', async () => {
    vi.useFakeTimers();
    const scrolled = vi.fn();
    const stop = focusWhenShown('emails');
    const card = document.createElement('section');
    card.setAttribute('data-focus-target', 'emails');
    card.scrollIntoView = scrolled;
    vi.advanceTimersByTime(150);
    expect(scrolled).not.toHaveBeenCalled();
    document.body.appendChild(card);
    vi.advanceTimersByTime(150);
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(card);
    expect(card.hasAttribute('data-focused')).toBe(true);
    vi.advanceTimersByTime(5000);
    expect(scrolled).toHaveBeenCalledTimes(1);
    stop();
  });

  it('gives up after a while when the card never comes', () => {
    vi.useFakeTimers();
    focusWhenShown('calendar');
    vi.advanceTimersByTime(20_000);
    const card = document.createElement('section');
    card.setAttribute('data-focus-target', 'calendar');
    card.scrollIntoView = vi.fn();
    document.body.appendChild(card);
    vi.advanceTimersByTime(1000);
    expect(card.scrollIntoView).not.toHaveBeenCalled();
  });
});
