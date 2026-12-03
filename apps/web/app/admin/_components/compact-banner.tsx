import type { ReactNode } from 'react';
import type { BannerDismiss } from './home-banner';
import './agent-promo.css';

/**
 * A start banner made small (the home's chat and the Forms page): the title
 * and a short line, the marks of what it offers sliding as logos only (the
 * same marquee as the big banners, still and wrapped under reduced motion),
 * a small button and the close. Two of them share a row as wide as the chat's
 * column (`StartBanners`), so the banners take the room of a row of chips, not
 * of a second page above the chat.
 *
 * The tones are the big banners' (`HomeBannerFrame`): the green invitation of
 * the agents banner, the neutral card of an announcement.
 */
export function CompactBanner({
  testId,
  labelId,
  title,
  body,
  marqueeTestId,
  logos,
  logosLabel,
  cta,
  tone,
  dismiss,
}: {
  testId: string;
  labelId: string;
  title: string;
  body: string;
  marqueeTestId: string;
  /** One copy of the logos, each a `CompactLogo`; drawn twice for a seamless loop. */
  logos: ReactNode;
  /** What a screen reader hears for the logos (the visible ones are decoration). */
  logosLabel: string;
  cta: ReactNode;
  tone: 'signal' | 'neutral';
  dismiss: BannerDismiss;
}) {
  return (
    <section
      aria-labelledby={labelId}
      data-testid={testId}
      data-layout="compact"
      // `isolate` keeps the marquee's sliding track inside this card's own
      // stacking context, as in the big banners.
      className={`relative isolate flex min-w-0 flex-col gap-3 overflow-hidden rounded-2xl border p-4 ${
        tone === 'signal'
          ? 'border-signal/40 bg-gradient-to-br from-signal/[0.12] via-signal/[0.05] to-card'
          : 'border-border bg-gradient-to-br from-muted/70 via-card to-card'
      }`}
    >
      <button
        type="button"
        onClick={dismiss.onDismiss}
        aria-label={dismiss.label}
        data-testid={dismiss.testId}
        className="absolute right-1 top-1 z-10 flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground md:right-2 md:top-2 md:h-8 md:w-8"
      >
        <i aria-hidden className="pi pi-times" style={{ fontSize: 11 }} />
      </button>
      <div className="min-w-0 pr-8">
        <h2 id={labelId} className="line-clamp-2 text-sm font-semibold leading-snug text-foreground" data-testid={`${testId}-title`}>
          {title}
        </h2>
        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{body}</p>
      </div>
      <div className="mt-auto flex min-w-0 items-center gap-3">
        <div className="ap-marquee min-w-0 flex-1 overflow-hidden" data-testid={marqueeTestId}>
          <p className="sr-only">{logosLabel}</p>
          <div className="ap-marquee__track">
            {[0, 1].map((copy) => (
              <ul
                key={copy}
                aria-hidden
                className={`flex shrink-0 items-center gap-1.5 pr-1.5${copy === 1 ? ' ap-marquee__copy' : ''}`}
              >
                {logos}
              </ul>
            ))}
          </div>
        </div>
        {cta}
      </div>
    </section>
  );
}

/** One logo of a compact banner's marquee: the mark alone, on a small round chip. */
export function CompactLogo({ name, children }: { name: string; children: ReactNode }) {
  return (
    <li
      title={name}
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border bg-card shadow-sm"
    >
      {children}
    </li>
  );
}
