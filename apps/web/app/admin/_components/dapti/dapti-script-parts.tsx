import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { DaptiAvatar } from '@/components/brand/dapti-avatar';

/**
 * The pieces every step of a scripted onboarding is drawn with
 * (`dapti-script.tsx`, `dapti-script-recursos.tsx`): a message of Dapti, the
 * person's answer, and the card under a message.
 */

/** A message of Dapti that the page writes (the same face as an answer). */
export function ScriptMessage({ children, step }: { children: ReactNode; step: string }) {
  return (
    <div className="flex w-full min-w-0 flex-col items-start gap-2.5" data-testid="dapti-script-message" data-script-step={step}>
      <span className="flex items-center gap-2 text-[15px] font-semibold text-foreground">
        <DaptiAvatar size={24} className="shrink-0" />
        Dapti
      </span>
      <div className="w-full min-w-0">{children}</div>
    </div>
  );
}

/** What the person answered a step, as their bubble. */
export function ScriptAnswer({ text }: { text: string }) {
  return (
    <div className="flex justify-end" data-testid="dapti-script-answer">
      <p className="max-w-[85%] whitespace-pre-wrap rounded-[18px] bg-muted px-4 py-2.5 text-base leading-[1.6] text-foreground [overflow-wrap:anywhere] md:max-w-[75%]">
        {text}
      </p>
    </div>
  );
}

/** The card under a scripted message. */
export function ScriptCard({ children, block, className }: { children: ReactNode; block: string; className?: string }) {
  return (
    <div data-testid="dapti-block" data-script-block={block} className={cn('mt-3 rounded-2xl border border-border bg-card p-4 first:mt-0', className)}>
      {children}
    </div>
  );
}
