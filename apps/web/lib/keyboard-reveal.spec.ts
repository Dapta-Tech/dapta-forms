// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { revealInScrollers, revealOffset } from './keyboard-reveal';

/** Positions in the scrolled content (the question starts at 400) and the room there is. */
const at = (view: number) => ({ field: 480, bottom: 580, view });

describe('revealOffset', () => {
  it('shows the question, the field and the button when they fit', () => {
    const y = revealOffset(at(240));
    expect(y).toBeLessThanOrEqual(400);
    expect(y + 240).toBeGreaterThanOrEqual(580);
  });
  it('keeps the field and its button when the question does not fit too', () => {
    const y = revealOffset(at(130));
    expect(y).toBeLessThanOrEqual(480);
    expect(y + 130).toBeGreaterThanOrEqual(580);
  });
  it('keeps the field when not even the button fits', () => {
    const y = revealOffset(at(60));
    expect(y).toBeLessThanOrEqual(480);
    expect(y + 60).toBeGreaterThan(480);
  });
  it('never scrolls above the start', () => {
    expect(revealOffset({ field: 60, bottom: 140, view: 300 })).toBe(0);
  });
});

describe('revealInScrollers', () => {
  afterEach(() => document.body.replaceChildren());

  /** A box `height` tall at `top` that scrolls `content` px, its children moving with it. */
  function scroller(id: string, top: number, height: number, content: number) {
    const el = document.createElement('div');
    el.id = id;
    el.style.overflowY = 'auto';
    Object.defineProperties(el, { clientHeight: { value: height }, scrollHeight: { value: content } });
    el.getBoundingClientRect = () => new DOMRect(0, top, 300, height);
    return el;
  }

  it('moves each box the field sits in, the button only counting where it is inside', () => {
    // The form's screen: the button under a list that scrolls on its own.
    const screen = scroller('screen', 0, 280, 400);
    const list = scroller('list', 60, 110, 480);
    const field = document.createElement('input');
    const button = document.createElement('button');
    field.getBoundingClientRect = () => new DOMRect(0, 200 - list.scrollTop - screen.scrollTop, 300, 50);
    button.getBoundingClientRect = () => new DOMRect(0, 260 - screen.scrollTop, 300, 54);
    list.append(field);
    screen.append(list, button);
    document.body.append(screen);
    revealInScrollers(field, button);
    expect(list.scrollTop).toBe(88);
    expect(button.getBoundingClientRect().bottom).toBeLessThanOrEqual(280);
    expect(field.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
  });
});
