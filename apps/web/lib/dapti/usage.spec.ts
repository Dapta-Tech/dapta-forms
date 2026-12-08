import { describe, expect, it } from 'vitest';
import { daptiEventMeta } from './chat-state';
import {
  CREDITS_EXHAUSTED_PAYWALL,
  CREDITS_OPTIN,
  CREDITS_OPTIN_NO_CREDITS,
  USAGE_CREDITS,
  USAGE_FREE,
  USAGE_FREE_BONUS,
  sseText,
  type SseFrame,
} from './fixtures';
import { parseSseChunk } from './sse';
import {
  FREE_DAILY_LIMIT,
  canAskWhatIsDapta,
  meterFraction,
  readGate,
  usageFooter,
  usageFromJson,
  usageFromView,
  wantsBalance,
  whatIsDaptaRules,
  withBalance,
} from './usage';

const parse = (frame: SseFrame) => parseSseChunk(sseText([frame])).events[0]!;

describe('the allowance events of the contract', () => {
  it('reads every usage state the counter draws', () => {
    expect(daptiEventMeta(parse(USAGE_FREE)).usage).toEqual({ mode: 'free', freeUsed: 12, freeLimit: 25, balance: null });
    expect(daptiEventMeta(parse(USAGE_FREE_BONUS)).usage).toEqual({ mode: 'free', freeUsed: 26, freeLimit: 27, balance: null });
    expect(daptiEventMeta(parse(USAGE_CREDITS)).usage).toEqual({ mode: 'credits', freeUsed: 25, freeLimit: 25, balance: 6840 });
  });

  it('turns the consent event and the paywall event into the limit screen', () => {
    expect(readGate(parse(CREDITS_OPTIN))).toEqual({ kind: 'optin', freeLimit: 25, balance: 6840 });
    expect(readGate(parse(CREDITS_OPTIN_NO_CREDITS))).toEqual({ kind: 'no_credits', freeLimit: 25 });
    expect(readGate(parse(CREDITS_EXHAUSTED_PAYWALL))).toEqual({ kind: 'paywall_unavailable' });
    // Every gate ends the turn without running it.
    for (const f of [CREDITS_OPTIN, CREDITS_OPTIN_NO_CREDITS, CREDITS_EXHAUSTED_PAYWALL]) {
      expect(daptiEventMeta(parse(f)).finished).toBe(true);
    }
  });

  it('reads a consent event without a balance as "balance unknown", and any other stop as no credits', () => {
    expect(readGate({ type: 'credits_optin_required', free_limit: 25, balance: null })).toEqual({
      kind: 'optin',
      freeLimit: 25,
      balance: null,
    });
    expect(readGate({ type: 'credits_optin_required' })).toEqual({ kind: 'optin', freeLimit: FREE_DAILY_LIMIT, balance: null });
    expect(readGate({ type: 'credits_exhausted', stop_reason: 'insufficient_credits' })).toEqual({
      kind: 'no_credits',
      freeLimit: null,
    });
    expect(readGate({ type: 'llm_token' })).toBeNull();
    expect(readGate(parse(USAGE_FREE))).toBeNull();
  });
});

describe('withBalance', () => {
  it('fills an unknown balance, and none left is "come back tomorrow"', () => {
    const optin = { kind: 'optin' as const, freeLimit: 25, balance: null };
    expect(withBalance(optin, 120)).toEqual({ kind: 'optin', freeLimit: 25, balance: 120 });
    expect(withBalance(optin, 0)).toEqual({ kind: 'no_credits', freeLimit: 25 });
    expect(withBalance(optin, null)).toBe(optin);
    expect(withBalance({ kind: 'paywall_unavailable' }, 50)).toEqual({ kind: 'paywall_unavailable' });
  });
});

describe('canAskWhatIsDapta', () => {
  it('offers the bonus once a day, only while credits can still be offered', () => {
    expect(canAskWhatIsDapta({ kind: 'optin', freeLimit: 25, balance: 10 }, false)).toBe(true);
    expect(canAskWhatIsDapta({ kind: 'optin', freeLimit: 25, balance: 10 }, true)).toBe(false);
    // 27: the two extra turns were taken today.
    expect(canAskWhatIsDapta({ kind: 'optin', freeLimit: 27, balance: 10 }, false)).toBe(false);
    expect(canAskWhatIsDapta({ kind: 'no_credits', freeLimit: 25 }, false)).toBe(false);
    expect(canAskWhatIsDapta({ kind: 'paywall_unavailable' }, false)).toBe(false);
  });
});

describe('meterFraction', () => {
  it('fills toward the day\'s limit on free messages, and is full on credits', () => {
    expect(meterFraction({ mode: 'free', freeUsed: 12, freeLimit: 25, balance: null })).toBeCloseTo(0.48);
    expect(meterFraction({ mode: 'free', freeUsed: 0, freeLimit: 25, balance: null })).toBe(0);
    expect(meterFraction({ mode: 'free', freeUsed: 30, freeLimit: 25, balance: null })).toBe(1);
    expect(meterFraction({ mode: 'free', freeUsed: 1, freeLimit: 0, balance: null })).toBe(1);
    expect(meterFraction({ mode: 'credits', freeUsed: 25, freeLimit: 25, balance: 6840 })).toBe(1);
  });
});

describe('usage payloads', () => {
  it('reads the REST object (snake_case) and the route view (camelCase), and nothing else', () => {
    expect(usageFromJson({ mode: 'credits', free_used: 25, free_limit: 25, balance: 6840 })).toEqual({
      mode: 'credits',
      freeUsed: 25,
      freeLimit: 25,
      balance: 6840,
    });
    expect(usageFromView({ mode: 'free', freeUsed: 3, freeLimit: 25, balance: null })).toEqual({
      mode: 'free',
      freeUsed: 3,
      freeLimit: 25,
      balance: null,
    });
    expect(usageFromJson({ mode: 'paid', free_used: 1, free_limit: 2 })).toBeNull();
    expect(usageFromJson(null)).toBeNull();
    expect(usageFromView([])).toBeNull();
  });
});

describe('whatIsDaptaRules', () => {
  it('asks for two turns and the link on the second', () => {
    expect(whatIsDaptaRules(1).join('\n')).toContain('Turn 1 of 2');
    expect(whatIsDaptaRules(2).join('\n')).toContain('https://dapta.ai');
    for (const line of [...whatIsDaptaRules(1), ...whatIsDaptaRules(2)]) expect(line).not.toMatch(/\u2014|\u2013/);
  });
});

describe('billed and exempt in the usage payloads', () => {
  it('reads them from the REST answer and from this app\'s own routes', () => {
    expect(usageFromJson({ mode: 'credits', free_used: 25, free_limit: 25, balance: null, billed: false, exempt: 'team' })).toEqual({
      mode: 'credits',
      freeUsed: 25,
      freeLimit: 25,
      balance: null,
      billed: false,
      exempt: 'team',
    });
    expect(usageFromView({ mode: 'free', freeUsed: 0, freeLimit: 25, balance: null, billed: false, exempt: 'staff' })).toEqual({
      mode: 'free',
      freeUsed: 0,
      freeLimit: 25,
      balance: null,
      billed: false,
      exempt: 'staff',
    });
    expect(usageFromView({ mode: 'free', freeUsed: 3, freeLimit: 25, balance: null, billed: true, exempt: null })).toEqual({
      mode: 'free',
      freeUsed: 3,
      freeLimit: 25,
      balance: null,
      billed: true,
    });
  });

  it('reads the same usage from the stream event and from the REST answer', () => {
    const payload = { mode: 'free', free_used: 0, free_limit: 25, balance: null, billed: false, exempt: 'plan' };
    expect(daptiEventMeta({ type: 'usage', ...payload }).usage).toEqual(usageFromJson(payload));
  });
});


describe('usageFooter (what the chat\'s footer says)', () => {
  const base = { freeUsed: 0, freeLimit: 25, balance: null };
  it('keys the copy of a person who is never billed on exempt, never on billed alone', () => {
    expect(usageFooter({ ...base, mode: 'free', billed: false, exempt: 'staff' })).toBe('not_billed');
    expect(usageFooter({ ...base, mode: 'credits', billed: false, exempt: 'team' })).toBe('not_billed');
    expect(usageFooter({ ...base, mode: 'free', billed: false, exempt: 'plan' })).toBe('included');
    expect(usageFooter({ ...base, mode: 'free', billed: false })).toBe('none');
  });

  it('keeps the free counter and the credits line for a billed person, and for a payload without billed', () => {
    expect(usageFooter({ ...base, mode: 'free', billed: true })).toBe('free');
    expect(usageFooter({ ...base, mode: 'free' })).toBe('free');
    expect(usageFooter({ ...base, mode: 'credits', balance: 6840 })).toBe('credits');
  });

  it('never asks for a balance of a person who is not billed', () => {
    expect(wantsBalance({ ...base, mode: 'credits' })).toBe(true);
    expect(wantsBalance({ ...base, mode: 'credits', billed: false, exempt: 'team' })).toBe(false);
    expect(wantsBalance({ ...base, mode: 'credits', balance: 10 })).toBe(false);
    expect(wantsBalance({ ...base, mode: 'free' })).toBe(false);
    expect(wantsBalance(null)).toBe(false);
  });
});
