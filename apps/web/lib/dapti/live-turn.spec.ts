import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DaptiChatMessage } from './chat-state';
import { DaptiLiveTurn, dropLiveTurn, dropOtherLiveTurns, keepLiveTurn, liveTurnFor, releaseLiveTurn, resetLiveTurnsForTests } from './live-turn';

const answer = (text: string): DaptiChatMessage => ({ id: 'a1', role: 'assistant', text, tools: [], status: 'streaming' });

afterEach(() => resetLiveTurnsForTests());

describe('a turn that outlives the chat', () => {
  it('sends every change to the chat that shows it, and keeps them while none does', () => {
    const turn = new DaptiLiveTurn('acme', new AbortController(), null);
    const patch = vi.fn();
    const view = { current: { patch } };
    turn.attach(view);
    turn.patch('a1', (m) => ({ ...m, text: 'Hola' }));
    expect(patch).toHaveBeenCalledTimes(1);

    turn.detach(view, [answer('Hola')]);
    expect(turn.shown).toBe(false);
    turn.patch('a1', (m) => ({ ...m, text: `${m.text}, ya casi` }));
    expect(patch).toHaveBeenCalledTimes(1);
    expect(turn.messages[0]!.text).toBe('Hola, ya casi');
  });

  it('runs what waited for a chat in order once one shows the turn', () => {
    const turn = new DaptiLiveTurn('acme', new AbortController(), null);
    const seen: string[] = [];
    turn.run(() => seen.push('first'));
    turn.run(() => seen.push('second'));
    expect(seen).toEqual([]);
    turn.attach({ current: { patch: () => undefined } });
    expect(seen).toEqual(['first', 'second']);
    turn.run(() => seen.push('live'));
    expect(seen).toEqual(['first', 'second', 'live']);
  });

  it('ignores a chat that goes away after another one took the turn over', () => {
    const turn = new DaptiLiveTurn('acme', new AbortController(), null);
    const old = { current: { patch: vi.fn() } };
    const next = { current: { patch: vi.fn() } };
    turn.attach(old);
    turn.attach(next);
    turn.detach(old, []);
    expect(turn.shown).toBe(true);
  });

  it('keeps one turn per workspace until a chat saw it end, and drops it with its request', () => {
    const controller = new AbortController();
    const turn = new DaptiLiveTurn('acme', controller, null);
    keepLiveTurn(turn);
    expect(liveTurnFor('acme')).toBe(turn);
    releaseLiveTurn(turn);
    expect(liveTurnFor('acme')).toBeNull();

    keepLiveTurn(turn);
    dropLiveTurn('acme');
    expect(liveTurnFor('acme')).toBeNull();
    expect(controller.signal.aborted).toBe(true);
  });

  it('drops the turns of the other workspaces, never this one', () => {
    const here = new DaptiLiveTurn('acme', new AbortController(), null);
    const there = new DaptiLiveTurn('otra', new AbortController(), null);
    keepLiveTurn(here);
    keepLiveTurn(there);
    dropOtherLiveTurns('acme');
    expect(liveTurnFor('acme')).toBe(here);
    expect(liveTurnFor('otra')).toBeNull();
    expect(there.controller.signal.aborted).toBe(true);
    expect(here.controller.signal.aborted).toBe(false);
  });

  it('keeps a turn with no workspace out of the registry', () => {
    keepLiveTurn(new DaptiLiveTurn(null, new AbortController(), null));
    expect(liveTurnFor('')).toBeNull();
  });
});
