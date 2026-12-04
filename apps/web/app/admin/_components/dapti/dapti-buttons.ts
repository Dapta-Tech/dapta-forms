import { cn } from '@/lib/cn';

/**
 * The buttons of every Dapti card, one shape for all: 44px tall (a thumb's
 * target on a phone and the same on a desktop), a pill, the same type and
 * padding. Three looks only: the card's main action, a secondary one, and the
 * destructive action of a card that deletes or discards. A row of them sits
 * under the card's text, left-aligned, the same distance apart in every card.
 *
 * `min-h-11`, not `h-11`: a label Dapti wrote too long for a phone wraps
 * inside its button instead of spilling out of it; one line is exactly 44px.
 */
const BASE =
  'inline-flex min-h-11 max-w-full shrink-0 items-center justify-center gap-2 rounded-full px-4 py-2 text-left text-sm font-semibold leading-5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default';

const LOOK = {
  primary: 'bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-muted disabled:text-muted-foreground disabled:hover:bg-muted',
  secondary:
    'border border-border bg-background text-foreground hover:bg-accent disabled:text-muted-foreground disabled:hover:bg-background',
  danger:
    'border border-destructive bg-background text-destructive hover:bg-destructive/10 disabled:border-border disabled:text-muted-foreground disabled:hover:bg-background',
} as const;

export type DaptiButtonLook = keyof typeof LOOK;

/** The classes of a card's button (or a link drawn as one). */
export function daptiButton(look: DaptiButtonLook = 'secondary', className?: string): string {
  return cn(BASE, LOOK[look], className);
}

/** The row a card's buttons sit in. */
export const DAPTI_ACTIONS = 'mt-4 flex flex-wrap items-center gap-2';
