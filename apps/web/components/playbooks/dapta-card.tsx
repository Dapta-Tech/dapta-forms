'use client';

import type { PlaybookDaptaCard } from '@quill/shared';
import { buttonVariants } from '@/components/ui/button';
import { DaptaWordmark } from '@/components/dapta-wordmark';
import { cn } from '@/lib/cn';
import { captureEvent } from '@/lib/product-analytics';
import { PLATFORM_URL, playbookDaptaHref } from '@/lib/suite';

/** What the card of a playbook needs from the page it sits in. */
export interface DaptaCardContext {
  slug: string;
  category: string;
  /** The button and its new-tab notice, in the language of the text on screen. */
  m: { button: string; opensNewTab: string };
  /** The account's first-touch `utm_*` tags (`campaignProperties`). */
  campaign: Record<string, string>;
}

/**
 * The invitation to try the Dapta product a section presented as an example,
 * where its marker line stood (`<!-- dapta: product | text -->`).
 *
 * The same open-core gate as the other suite doors (`lib/suite.ts`): the
 * address comes only from the deployment, so with `NEXT_PUBLIC_PLATFORM_URL`
 * unset nothing is drawn and a fork carries no dead link.
 */
export function DaptaCard({ card, context, locale }: { card: PlaybookDaptaCard; context: DaptaCardContext; locale: string }) {
  if (!PLATFORM_URL) return null;
  return (
    <aside
      data-testid="playbook-dapta-card"
      data-product={card.product}
      aria-label="Dapta"
      className="mt-8 flex flex-col gap-4 rounded-2xl border border-border bg-panel p-5 first:mt-0 sm:flex-row sm:items-center sm:gap-6"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <DaptaWordmark className="h-7 w-auto self-start text-foreground" />
        <p className="text-base font-semibold leading-6 text-foreground">{card.text}</p>
      </div>
      <a
        href={playbookDaptaHref(PLATFORM_URL, context.slug, card.product)}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() =>
          captureEvent('playbook_dapta_clicked', {
            slug: context.slug,
            category: context.category,
            locale,
            product: card.product,
            ...context.campaign,
          })
        }
        className={cn(buttonVariants({ variant: 'default', size: 'lg' }), 'shrink-0')}
      >
        {context.m.button}
        <i aria-hidden className="pi pi-external-link" style={{ fontSize: 13 }} />
        <span className="sr-only">{context.m.opensNewTab}</span>
      </a>
    </aside>
  );
}
