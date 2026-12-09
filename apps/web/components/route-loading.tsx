'use client';

import { usePathname } from 'next/navigation';
import { SkeletonList } from '@/components/skeleton';

/**
 * A page's loading state that knows which page is coming.
 *
 * A list skeleton is right for the pages that are lists, and wrong for a page
 * that is not: shown before the home's chat with Dapti (a greeting and a
 * composer), it painted rows that were then replaced by something else
 * entirely, which read as the page jumping. Where the page is not a list
 * (`plain`), the area stays empty and the page paints once, in place.
 */
export function RouteLoading({
  plain,
  className,
  titleClassName,
  rows,
}: {
  /** Paths whose page is not a list: exact matches, or a prefix ending in `/`. */
  plain: readonly string[];
  className: string;
  titleClassName: string;
  rows: number;
}) {
  const path = usePathname() ?? '';
  const isPlain = plain.some((p) => (p.endsWith('/') ? path.startsWith(p) || path === p.slice(0, -1) : path === p));
  if (isPlain) return <div aria-busy="true" data-testid="route-loading-plain" className="min-h-dvh md:min-h-0 md:flex-1" />;
  return (
    <div className={className}>
      <div className={titleClassName} />
      <SkeletonList rows={rows} />
    </div>
  );
}
