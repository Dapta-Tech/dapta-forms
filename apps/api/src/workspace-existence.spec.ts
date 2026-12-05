/**
 * Whether a projected workspace still exists upstream: one verdict per id,
 * cached when it is a fact (exists, gone), never when the identity service
 * could not say, bounded by a deadline and a cap. One read per id at a time,
 * and a short cooldown after the identity service was unavailable for an id.
 */
import { describe, expect, it } from 'vitest';
import { IamHttpError, IamUnavailableError, type IamWorkspace } from './iam-workspaces';
import { WorkspaceExistenceChecker } from './workspace-existence';

type Answer = IamWorkspace | Error | 'hang';

function fakeIam(answers: Record<string, Answer>) {
  const calls: string[] = [];
  return {
    calls,
    iam: {
      async getWorkspace(_bearer: string, id: string): Promise<IamWorkspace> {
        calls.push(id);
        const a = answers[id];
        if (a === 'hang') return new Promise<IamWorkspace>(() => {});
        if (a instanceof Error) throw a;
        if (!a) throw new IamHttpError(404, 'GET', `/workspace/${id}`, '');
        return a;
      },
    },
  };
}

const ws = (id: string, is_active = true): IamWorkspace => ({ id, name: id, account_id: 'acc', is_active });

describe('WorkspaceExistenceChecker', () => {
  it('maps each upstream answer to a verdict: 200 exists, 404 or inactive gone, anything else unknown', async () => {
    const { iam } = fakeIam({
      live: ws('live'),
      closed: ws('closed', false),
      down: new IamUnavailableError('IAM GET /workspace/down → HTTP 503'),
      refused: new IamHttpError(403, 'GET', '/workspace/refused', ''),
    });
    const checker = new WorkspaceExistenceChecker(iam);
    const v = await checker.check('t', ['live', 'closed', 'missing', 'down', 'refused']);
    expect(Object.fromEntries(v)).toEqual({
      live: 'exists',
      closed: 'gone',
      missing: 'gone',
      down: 'unknown',
      refused: 'unknown',
    });
  });

  it('reuses exists and gone until they expire, and asks again for unknown (after the unavailable cooldown)', async () => {
    let now = 1_000;
    const { iam, calls } = fakeIam({
      live: ws('live'),
      down: new IamUnavailableError('down'),
      refused: new IamHttpError(403, 'GET', '/workspace/refused', ''),
    });
    const checker = new WorkspaceExistenceChecker(iam, {
      existsTtlMs: 100,
      goneTtlMs: 200,
      unavailableCooldownMs: 50,
      now: () => now,
    });
    await checker.check('t', ['live', 'missing', 'down', 'refused']);
    expect(calls.sort()).toEqual(['down', 'live', 'missing', 'refused']);
    calls.length = 0;
    // A refusal of this caller is asked again; an unavailable service is not, yet.
    const again = await checker.check('t', ['live', 'missing', 'down', 'refused']);
    expect(calls).toEqual(['refused']);
    expect(again.get('down')).toBe('unknown');
    calls.length = 0;
    now += 60; // past the cooldown
    await checker.check('t', ['down']);
    expect(calls).toEqual(['down']);
    calls.length = 0;
    now += 100; // past exists' TTL, inside gone's
    await checker.check('t', ['live', 'missing']);
    expect(calls).toEqual(['live']);
  });

  it('a check that gave up at the deadline leaves its read in flight: the next check waits on it, never a second read', async () => {
    let release: (w: IamWorkspace) => void = () => {};
    const calls: string[] = [];
    const iam = {
      getWorkspace(_bearer: string, id: string): Promise<IamWorkspace> {
        calls.push(id);
        return new Promise<IamWorkspace>((resolve) => {
          release = resolve;
        });
      },
    };
    const checker = new WorkspaceExistenceChecker(iam, { deadlineMs: 10 });
    expect((await checker.check('t', ['slow'])).get('slow')).toBe('unknown');
    expect((await checker.check('t', ['slow'])).get('slow')).toBe('unknown');
    expect(calls).toEqual(['slow']);
    // The read lands after both deadlines: its verdict is still cached.
    release(ws('slow'));
    await new Promise((r) => setTimeout(r, 0));
    expect(checker.cached('slow')).toBe('exists');
    expect((await checker.check('t', ['slow'])).get('slow')).toBe('exists');
    expect(calls).toEqual(['slow']);
  });

  it('a check that outlives the deadline is unknown, and does not hold the others up', async () => {
    const { iam } = fakeIam({ slow: 'hang', live: ws('live') });
    const checker = new WorkspaceExistenceChecker(iam, { deadlineMs: 20 });
    const started = Date.now();
    const v = await checker.check('t', ['slow', 'live']);
    expect(Object.fromEntries(v)).toEqual({ slow: 'unknown', live: 'exists' });
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('reads at most maxChecks ids upstream per call; the rest are unknown, and duplicates count once', async () => {
    const { iam, calls } = fakeIam({ a: ws('a'), b: ws('b'), c: ws('c') });
    const checker = new WorkspaceExistenceChecker(iam, { maxChecks: 2 });
    const v = await checker.check('t', ['a', 'a', 'b', 'c']);
    expect(calls).toEqual(['a', 'b']);
    expect(Object.fromEntries(v)).toEqual({ a: 'exists', b: 'exists', c: 'unknown' });
  });

  it('concurrent checks of one id share a single upstream read', async () => {
    const { iam, calls } = fakeIam({ a: ws('a') });
    const checker = new WorkspaceExistenceChecker(iam);
    await Promise.all([checker.check('t', ['a']), checker.check('t', ['a'])]);
    expect(calls).toEqual(['a']);
  });

  it('record feeds what other reads learned, and ignores unknown', async () => {
    const { iam, calls } = fakeIam({});
    const checker = new WorkspaceExistenceChecker(iam);
    checker.record('seen', 'exists');
    checker.record('dropped', 'gone');
    checker.record('silent', 'unknown');
    expect(checker.cached('seen')).toBe('exists');
    expect(checker.cached('dropped')).toBe('gone');
    expect(checker.cached('silent')).toBe('unknown');
    await checker.check('t', ['seen', 'dropped']);
    expect(calls).toEqual([]);
  });

  it('keeps at most maxEntries verdicts, dropping the oldest first', () => {
    const checker = new WorkspaceExistenceChecker(fakeIam({}).iam, { maxEntries: 2 });
    checker.record('a', 'exists');
    checker.record('b', 'exists');
    checker.record('c', 'exists');
    expect(checker.cached('a')).toBe('unknown');
    expect(checker.cached('c')).toBe('exists');
  });
});
