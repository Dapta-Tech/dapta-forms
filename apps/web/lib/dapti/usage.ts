import type { DaptiExempt, DaptiUsage } from './chat-state';
import type { DaptiStreamEvent } from './sse';

/**
 * What the person spends on Dapti in dForms, as plain data: the counter in the
 * chat bar and the screen that stops a turn once the free messages of the day
 * are used up. Pure, so every state is tested without a browser.
 *
 * The events and their payloads are the ones of the Dapti in dForms contract:
 * `usage` before every turn that runs, `credits_optin_required` when the free
 * messages are gone and the person has not said yes to credits (or has none),
 * and `credits_exhausted` when the credits could not be charged.
 */

/** Where the chat sends people to keep going outside dForms, and to see Dapti's memory. */
export interface DaptiUsageLinks {
  claude: string;
  chatgpt: string;
  /** The Dapta app's page with what Dapti remembers; null on a deployment without the Dapta app. */
  memory: string | null;
}

/** What the home hands the chat on first paint: the counter, the links, and whether the memory note shows. */
export interface DaptiUsageSetup {
  usage: DaptiUsage | null;
  links: DaptiUsageLinks;
  showMemoryNotice: boolean;
  /** For the numbers in the counter (6.840 in Spanish, 6,840 in English). */
  locale: 'es' | 'en';
}

/**
 * What the home hands the chat: the setup itself, or its promise. The home
 * does not wait for Dapti before it renders; the chat draws at once and the
 * counter (and the memory note) appear when the promise settles.
 */
export type DaptiAllowance = DaptiUsageSetup | PromiseLike<DaptiUsageSetup | null> | null;

/** Whether the allowance is still on its way. */
export function isPendingAllowance(a: DaptiAllowance | undefined): a is PromiseLike<DaptiUsageSetup | null> {
  return typeof (a as PromiseLike<unknown> | null | undefined)?.then === 'function';
}

/** The free messages a person gets per day before the "What is Dapta?" bonus. */
export const FREE_DAILY_LIMIT = 25;

/**
 * Why a turn did not run:
 *  - `optin`: the free messages are used up; credits can take over once the
 *    person says yes (`balance` null when Dapti could not read it).
 *  - `no_credits`: used up and nothing to continue with today.
 *  - `paywall_unavailable`: credits are on but could not be charged right now.
 */
export type DaptiGate =
  | { kind: 'optin'; freeLimit: number; balance: number | null }
  | { kind: 'no_credits'; freeLimit: number | null }
  | { kind: 'paywall_unavailable' };

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** The gate an event raises, or null for every other event. */
export function readGate(event: DaptiStreamEvent): DaptiGate | null {
  if (event.type === 'credits_optin_required') {
    const freeLimit = num(event.free_limit) ?? FREE_DAILY_LIMIT;
    const balance = num(event.balance);
    if (balance !== null && balance <= 0) return { kind: 'no_credits', freeLimit };
    return { kind: 'optin', freeLimit, balance };
  }
  if (event.type === 'credits_exhausted') {
    return event.stop_reason === 'paywall_unavailable'
      ? { kind: 'paywall_unavailable' }
      : { kind: 'no_credits', freeLimit: null };
  }
  return null;
}

/** An `optin` gate once the balance is known: none left reads as `no_credits`. */
export function withBalance(gate: DaptiGate, balance: number | null): DaptiGate {
  if (gate.kind !== 'optin' || balance === null) return gate;
  return balance <= 0 ? { kind: 'no_credits', freeLimit: gate.freeLimit } : { ...gate, balance };
}

/**
 * Whether the "What is Dapta?" button may show: not once its two extra turns
 * were taken today (the effective limit is above the base one, or the person
 * already asked in this session).
 */
export function canAskWhatIsDapta(gate: DaptiGate, alreadyAsked: boolean): boolean {
  return gate.kind === 'optin' && !alreadyAsked && gate.freeLimit <= FREE_DAILY_LIMIT;
}

/** How full the counter's ring is: the free messages used, or a full ring on credits. */
export function meterFraction(usage: DaptiUsage): number {
  if (usage.mode === 'credits') return 1;
  if (usage.freeLimit <= 0) return 1;
  return Math.min(1, Math.max(0, usage.freeUsed / usage.freeLimit));
}

/**
 * What the chat's footer says of the allowance (contract C5):
 *  - `free`: the free messages of the day, with the ring;
 *  - `credits`: Dapta credits, with a credits icon and no ring (the ring only
 *    measures free messages, so on credits it would always sit empty);
 *  - `not_billed`: staff or the Dapta team, never charged ("Dapta team: not
 *    billed"), no balance and no word about credits;
 *  - `included`: a plan Dapti does not bill ("Included in your plan");
 *  - `none`: `billed: false` with no reason the chat knows: nothing at all,
 *    never the Dapta team copy and never a counter that suggests charges.
 */
export type DaptiUsageFooter = 'free' | 'credits' | 'not_billed' | 'included' | 'none';

export function usageFooter(usage: DaptiUsage): DaptiUsageFooter {
  if (usage.billed === false) {
    if (usage.exempt === 'staff' || usage.exempt === 'team') return 'not_billed';
    return usage.exempt === 'plan' ? 'included' : 'none';
  }
  return usage.mode === 'credits' ? 'credits' : 'free';
}

/** Whether the chat may read a Dapta balance for this person: never for one who is not billed. */
export function wantsBalance(usage: DaptiUsage | null | undefined): boolean {
  return Boolean(usage && usage.billed !== false && usage.mode === 'credits' && usage.balance === null);
}

const EXEMPT_REASONS: readonly DaptiExempt[] = ['staff', 'plan', 'team'];

/**
 * `billed` and `exempt` of a usage payload (contract C5), only as far as the
 * payload says them: no `billed` (an older backend) adds nothing and reads
 * as billed; `exempt` only with `billed: false` and a reason the chat knows.
 */
function billing(b: Record<string, unknown>): Pick<DaptiUsage, 'billed' | 'exempt'> {
  if (b.billed === true) return { billed: true };
  if (b.billed !== false) return {};
  const exempt = EXEMPT_REASONS.find((reason) => reason === b.exempt);
  return exempt ? { billed: false, exempt } : { billed: false };
}

/** The usage object of the REST route or the stream event, read as the counter's data. */
export function usageFromJson(body: unknown): DaptiUsage | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const mode = b.mode;
  const freeUsed = num(b.free_used);
  const freeLimit = num(b.free_limit);
  if ((mode !== 'free' && mode !== 'credits') || freeUsed === null || freeLimit === null) return null;
  return { mode, freeUsed, freeLimit, balance: num(b.balance), ...billing(b) };
}

/** The usage as the browser receives it from this app's own routes (camelCase). */
export function usageFromView(body: unknown): DaptiUsage | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const mode = b.mode;
  const freeUsed = num(b.freeUsed);
  const freeLimit = num(b.freeLimit);
  if ((mode !== 'free' && mode !== 'credits') || freeUsed === null || freeLimit === null) return null;
  return { mode, freeUsed, freeLimit, balance: num(b.balance), ...billing(b) };
}

/**
 * The extra instruction for the turns after "What is Dapta?": the backend gave
 * two extra free turns, and Dapti spends them explaining Dapta, ending with
 * the link. English on purpose: it is an instruction to the model, not copy.
 */
export function whatIsDaptaRules(turn: 1 | 2): string[] {
  const head = '- The user tapped "What is Dapta?" on the daily limit screen and got 2 extra free messages to learn about it.';
  return turn === 1
    ? [
        head,
        '- Turn 1 of 2: explain in plain words what Dapta is and how it connects to dForms (the same account and the same Dapti), in at most 5 short lines, then ask what they would like to know.',
      ]
    : [head, '- Turn 2 of 2: answer their question about Dapta briefly and end with the link https://dapta.ai'];
}
