import { cn } from '@/lib/cn';

export interface PublishChipLabels {
  statusLive: string;
  statusLiveHint: string;
  statusUnpublished: string;
  statusUnpublishedHint: string;
  statusNotPublished: string;
  statusNotPublishedHint: string;
}

/**
 * A form's publish state as a pill: green while what is live is what the editor
 * holds, amber while there are changes nobody published, and amber with its own
 * words while the form was never published at all (its live version has no
 * steps, so the public link shows only a not published notice). The forms list
 * and the header of a form's own screens both say it, so they say it the same
 * way.
 *
 * `live` absent reads as live: an API that predates the step count answers
 * without it, and the pill then says what it always said.
 */
export function PublishChip({
  hasDraft,
  live = true,
  labels,
  testId,
}: {
  hasDraft: boolean;
  /** False when the live version has no steps: never published. */
  live?: boolean;
  labels: PublishChipLabels;
  testId: string;
}) {
  const status = !live ? 'not-published' : hasDraft ? 'unpublished' : 'live';
  const label =
    status === 'not-published' ? labels.statusNotPublished : status === 'unpublished' ? labels.statusUnpublished : labels.statusLive;
  const hint =
    status === 'not-published'
      ? labels.statusNotPublishedHint
      : status === 'unpublished'
        ? labels.statusUnpublishedHint
        : labels.statusLiveHint;
  const pending = status !== 'live';
  return (
    <span
      data-testid={testId}
      data-status={status}
      title={hint}
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium text-foreground',
        pending ? 'bg-warning/20' : 'bg-signal/20',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'h-1.5 w-1.5 shrink-0 rounded-full',
          status === 'not-published' ? 'border border-warning bg-transparent' : pending ? 'bg-warning' : 'bg-signal-edge',
        )}
      />
      <span className="truncate">{label}</span>
    </span>
  );
}
