/**
 * Whether a workspace this database projected still exists in the identity
 * service the deployment points to.
 *
 * A local account outlives its upstream workspace: the workspace is deleted
 * upstream, or (the case that prompted this) the deployment was pointed at
 * another identity service and every account projected from the old one is
 * now unknown there. The projection never deletes accounts, so the staff
 * search, which matches local rows by name, member email or form name, would
 * keep offering them. Entering one fails, and so does everything that needs
 * the upstream workspace (Dapti).
 *
 * This answers the question for a batch of workspace ids, with the CALLER's
 * bearer (the staff person's token, never a service credential):
 *
 *   - `exists`  the identity service returned the workspace, and it is active;
 *   - `gone`    it answered 404, or returned the workspace marked inactive;
 *   - `unknown` it could not say: down, slow past the deadline, rate limited,
 *               any other refusal (a 403 is the identity service refusing THIS
 *               caller, not a verdict on the workspace), or past the cap.
 *
 * `exists` and `gone` are cached per process (they are facts about the
 * workspace, the same for every staff caller); `unknown` never is. Concurrent
 * checks of one id share a single request. What a caller does with `unknown`
 * is its own policy (see `WorkspaceService.search`).
 */
import { IamHttpError, type IamWorkspace, type IamWorkspacesClient } from './iam-workspaces';

export type WorkspaceExistence = 'exists' | 'gone' | 'unknown';

export interface WorkspaceExistenceOptions {
  /** How long an `exists` verdict is reused. */
  existsTtlMs?: number;
  /** How long a `gone` verdict is reused. */
  goneTtlMs?: number;
  /** How long one check may take before it counts as `unknown` (the request itself is not cancelled). */
  deadlineMs?: number;
  /** At most this many upstream reads per `check` call; ids past it are `unknown`. */
  maxChecks?: number;
  /** Cache entries kept at most (oldest dropped first). */
  maxEntries?: number;
  /** Test seam; defaults to `Date.now`. */
  now?: () => number;
}

const EXISTS_TTL_MS = 5 * 60_000;
const GONE_TTL_MS = 10 * 60_000;
const DEADLINE_MS = 2_500;
const MAX_CHECKS = 20;
const MAX_ENTRIES = 5_000;

/** The verdict one upstream read of a workspace carries. */
export function existenceOf(ws: Pick<IamWorkspace, 'id' | 'is_active'> | null | undefined): WorkspaceExistence {
  if (!ws || typeof ws.id !== 'string') return 'unknown';
  return ws.is_active === false ? 'gone' : 'exists';
}

/** The verdict a failed upstream read carries: only a 404 says the workspace is not there. */
export function existenceOfError(err: unknown): WorkspaceExistence {
  return err instanceof IamHttpError && err.status === 404 ? 'gone' : 'unknown';
}

export class WorkspaceExistenceChecker {
  private readonly cache = new Map<string, { verdict: 'exists' | 'gone'; until: number }>();
  private readonly inflight = new Map<string, Promise<WorkspaceExistence>>();
  private readonly existsTtlMs: number;
  private readonly goneTtlMs: number;
  private readonly deadlineMs: number;
  private readonly maxChecks: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(
    private readonly iam: Pick<IamWorkspacesClient, 'getWorkspace'>,
    opts: WorkspaceExistenceOptions = {},
  ) {
    this.existsTtlMs = opts.existsTtlMs ?? EXISTS_TTL_MS;
    this.goneTtlMs = opts.goneTtlMs ?? GONE_TTL_MS;
    this.deadlineMs = opts.deadlineMs ?? DEADLINE_MS;
    this.maxChecks = Math.max(0, opts.maxChecks ?? MAX_CHECKS);
    this.maxEntries = Math.max(1, opts.maxEntries ?? MAX_ENTRIES);
    this.now = opts.now ?? Date.now;
  }

  /**
   * Remember what another upstream read already said about a workspace (the
   * estate search, an estate entry, a staff refresh), so the next check does
   * not ask again. `unknown` is ignored.
   */
  record(workspaceId: string, verdict: WorkspaceExistence): void {
    if (verdict === 'unknown' || !workspaceId) return;
    this.cache.delete(workspaceId);
    this.cache.set(workspaceId, {
      verdict,
      until: this.now() + (verdict === 'exists' ? this.existsTtlMs : this.goneTtlMs),
    });
    while (this.cache.size > this.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  /** The cached verdict for one workspace, or `unknown` when there is none (or it expired). */
  cached(workspaceId: string): WorkspaceExistence {
    const hit = this.cache.get(workspaceId);
    if (!hit) return 'unknown';
    if (hit.until <= this.now()) {
      this.cache.delete(workspaceId);
      return 'unknown';
    }
    return hit.verdict;
  }

  /**
   * The verdict for every id (duplicates collapsed). Cached verdicts first;
   * the rest are read upstream in parallel, at most `maxChecks` of them, each
   * bounded by the deadline. Never throws: anything that goes wrong is
   * `unknown` for the id it concerns.
   */
  async check(bearer: string, workspaceIds: readonly string[]): Promise<Map<string, WorkspaceExistence>> {
    const out = new Map<string, WorkspaceExistence>();
    const toRead: string[] = [];
    for (const id of workspaceIds) {
      if (!id || out.has(id)) continue;
      const hit = this.cached(id);
      out.set(id, hit);
      if (hit === 'unknown') toRead.push(id);
    }
    const reads = toRead.slice(0, this.maxChecks);
    const verdicts = await Promise.all(reads.map((id) => this.readOne(bearer, id)));
    reads.forEach((id, i) => out.set(id, verdicts[i]!));
    return out;
  }

  private readOne(bearer: string, workspaceId: string): Promise<WorkspaceExistence> {
    const pending = this.inflight.get(workspaceId);
    if (pending) return pending;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<WorkspaceExistence>((resolve) => {
      timer = setTimeout(() => resolve('unknown'), this.deadlineMs);
      // Never keep the process alive just to time a check out.
      (timer as { unref?: () => void }).unref?.();
    });
    const read = this.iam.getWorkspace(bearer, workspaceId).then(
      (ws) => {
        const verdict = existenceOf(ws);
        this.record(workspaceId, verdict);
        return verdict;
      },
      (err: unknown) => {
        const verdict = existenceOfError(err);
        this.record(workspaceId, verdict);
        return verdict;
      },
    );
    const run = Promise.race([read, deadline]).finally(() => {
      if (timer) clearTimeout(timer);
      if (this.inflight.get(workspaceId) === run) this.inflight.delete(workspaceId);
    });
    this.inflight.set(workspaceId, run);
    return run;
  }
}
