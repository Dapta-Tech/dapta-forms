// @vitest-environment happy-dom
/**
 * The guard only helps if it is in every document before React: Next runs
 * `instrumentation-client.ts` first, and that file must install it.
 */
import { describe, expect, it } from 'vitest';

describe('instrumentation-client', () => {
  it('installs the translation guard', async () => {
    const { removeChild, insertBefore } = Node.prototype;
    await import('@/instrumentation-client');
    expect((window as unknown as Record<string, unknown>).__translationGuard).toBe(true);
    expect(Node.prototype.removeChild).not.toBe(removeChild);
    expect(Node.prototype.insertBefore).not.toBe(insertBefore);
  });
});
