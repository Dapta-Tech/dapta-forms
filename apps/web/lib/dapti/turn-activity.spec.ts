import { afterEach, describe, expect, it } from 'vitest';
import { DAPTI_TURN_SETTLE_MS, daptiTurnHolds, markDaptiTurn, resetDaptiTurnsForTests } from './turn-activity';

afterEach(() => resetDaptiTurnsForTests());

describe('turn-activity', () => {
  it('holds nothing on a fresh page', () => {
    expect(daptiTurnHolds(1_000)).toBe(false);
  });

  it('holds while a turn runs, and for the settle beat after it ends', () => {
    markDaptiTurn('a', true, 1_000);
    expect(daptiTurnHolds(60_000)).toBe(true);
    markDaptiTurn('a', false, 60_000);
    expect(daptiTurnHolds(60_000 + DAPTI_TURN_SETTLE_MS - 1)).toBe(true);
    expect(daptiTurnHolds(60_000 + DAPTI_TURN_SETTLE_MS)).toBe(false);
  });

  it('holds until every turn ended (a recovery and a new turn)', () => {
    markDaptiTurn('a', true, 0);
    markDaptiTurn('b', true, 0);
    markDaptiTurn('a', false, 10);
    expect(daptiTurnHolds(10_000)).toBe(true);
    markDaptiTurn('b', false, 10_000);
    expect(daptiTurnHolds(10_000 + DAPTI_TURN_SETTLE_MS)).toBe(false);
  });

  it('ending a turn that never started does not restart the beat', () => {
    markDaptiTurn('ghost', false, 5_000);
    expect(daptiTurnHolds(5_000)).toBe(false);
  });
});
