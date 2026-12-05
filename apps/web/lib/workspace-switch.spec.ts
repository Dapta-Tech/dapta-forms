// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  PENDING_KEY,
  SWITCHING_CLASS,
  SWITCHING_LABEL_VAR,
  SWITCH_MIN_MS,
  SWITCH_SAFETY_MS,
  minRemaining,
  readPendingSwitch,
  storePendingSwitch,
  switchProbeScript,
  switchingLabel,
} from './workspace-switch';

const html = () => document.documentElement;

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  html().classList.remove(SWITCHING_CLASS);
  html().style.removeProperty(SWITCHING_LABEL_VAR);
});

describe('pending switch', () => {
  it('round-trips a fresh one', () => {
    const now = Date.now();
    storePendingSwitch({ accountId: 'acc-b', name: 'Beta', startedAt: now - 100, navAt: now });
    expect(readPendingSwitch(now + 10)).toEqual({ accountId: 'acc-b', name: 'Beta', startedAt: now - 100, navAt: now });
  });

  it('drops one past the safety cap, or broken', () => {
    const now = Date.now();
    storePendingSwitch({ accountId: 'acc-b', name: 'Beta', startedAt: now, navAt: now });
    expect(readPendingSwitch(now + SWITCH_SAFETY_MS)).toBeNull();
    expect(sessionStorage.getItem(PENDING_KEY)).toBeNull();
    sessionStorage.setItem(PENDING_KEY, '{nope');
    expect(readPendingSwitch()).toBeNull();
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ name: 1, startedAt: now, navAt: now }));
    expect(readPendingSwitch()).toBeNull();
  });

  it('keeps the minimum from the click', () => {
    expect(minRemaining(1000, 1000)).toBe(SWITCH_MIN_MS);
    expect(minRemaining(1000, 1000 + SWITCH_MIN_MS + 1)).toBe(0);
  });

  it('fills the name in verbatim, replacement patterns included', () => {
    expect(switchingLabel('Cambiando a {name}', 'A $& B')).toBe('Cambiando a A $& B');
  });
});

describe('switchProbeScript', () => {
  const run = (script: string) => new Function(script)();

  it('puts the overlay up before the first paint of a landing', () => {
    const now = Date.now();
    storePendingSwitch({ accountId: 'acc-b', name: 'Beta "Studio" $&', startedAt: now, navAt: now });
    run(switchProbeScript('Switching to {name}'));
    expect(html().classList.contains(SWITCHING_CLASS)).toBe(true);
    expect(JSON.parse(html().style.getPropertyValue(SWITCHING_LABEL_VAR))).toBe('Switching to Beta "Studio" $&');
  });

  it('does nothing on a page no switch led to, or one too old', () => {
    run(switchProbeScript('Switching to {name}'));
    expect(html().classList.contains(SWITCHING_CLASS)).toBe(false);
    const old = Date.now() - SWITCH_SAFETY_MS - 1;
    storePendingSwitch({ accountId: 'acc-b', name: 'Beta', startedAt: old, navAt: old });
    run(switchProbeScript('Switching to {name}'));
    expect(html().classList.contains(SWITCHING_CLASS)).toBe(false);
  });

  it('escapes the template so it cannot close the script tag', () => {
    expect(switchProbeScript('</script><b>{name}')).not.toContain('</script>');
  });
});
