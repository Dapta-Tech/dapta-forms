'use client';

import { useEffect, useState } from 'react';
import { t } from '@quill/shared';
import type { DaptiChatMessage, DaptiToolStatus } from '@/lib/dapti/chat-state';
import { daptiFoldedStep, daptiProgressLine, daptiSteps, slowStepSeconds, type DaptiStep } from '@/lib/dapti/tool-labels';
import { cn } from '@/lib/cn';
import type { DaptiMessages } from './dapti-blocks';

/** Past this many steps, the list folds to the current one (`daptiFoldedStep`) plus a button that opens the others. */
const FOLD_AFTER = 3;

const STEP_ICON: Record<DaptiToolStatus, string> = {
  running: 'pi-spinner pi-spin',
  done: 'pi-check',
  failed: 'pi-exclamation-circle',
  unknown: 'pi-question-circle',
};

/** A step's words: its group's phrase, and never "failed" for a call that may have run (`unknown`). */
function stepCopy(m: DaptiMessages, step: DaptiStep): string {
  const phrases = m.steps.groups[step.group];
  if (step.status === 'running') return phrases.running;
  if (step.status === 'done') return phrases.done;
  if (step.status === 'unknown') return t(m.toolUnknown, { tool: phrases.running });
  return t(m.toolFailed, { tool: phrases.running });
}

/**
 * The clock of the running steps: ticks every second while a step that shows
 * its time runs, and stands still otherwise.
 */
function useStepClock(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);
  return now;
}

/**
 * The steps under an answer and the line under them while no text has come:
 * plain phrases in the person's language (`lib/dapti/tool-labels.ts`), the
 * repeats of a step merged, many steps folded, the elapsed time of a long
 * one, and "Writing the answer" once they are all done.
 */
export function DaptiSteps({ message, m }: { message: DaptiChatMessage; m: DaptiMessages }) {
  const steps = daptiSteps(message.tools);
  const progress = daptiProgressLine(message);
  const [open, setOpen] = useState(false);
  const timed = steps.some((s) => s.status === 'running' && s.startedAt !== undefined);
  const now = useStepClock(timed);
  const folded = steps.length > FOLD_AFTER && !open;
  const current = folded ? daptiFoldedStep(message.tools) : undefined;
  const shown = folded ? (current ? [current] : steps.slice(-1)) : steps;
  const hidden = steps.length - 1;
  const slow = steps.some((s) => slowStepSeconds(s, now) !== null);
  return (
    <>
      {steps.length ? (
        <div className="flex max-w-full flex-col items-start gap-1.5">
          <ul className="flex flex-wrap items-center gap-1.5" data-testid="dapti-tools" aria-label={m.steps.label}>
            {shown.map((step) => {
              const seconds = slowStepSeconds(step, now);
              return (
                <li
                  key={step.group}
                  data-testid="dapti-tool"
                  data-tool-status={step.status}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground"
                >
                  <i aria-hidden className={cn('pi', STEP_ICON[step.status])} style={{ fontSize: 11 }} />
                  {stepCopy(m, step)}
                  {step.count > 1 ? <span className="text-faint">{t(m.steps.count, { count: step.count })}</span> : null}
                  {seconds !== null ? (
                    <span className="tabular-nums text-faint" data-testid="dapti-step-elapsed">
                      {t(m.steps.elapsed, { seconds })}
                    </span>
                  ) : null}
                </li>
              );
            })}
            {steps.length > FOLD_AFTER ? (
              <li>
                <button
                  type="button"
                  data-testid="dapti-steps-toggle"
                  aria-expanded={open}
                  onClick={() => setOpen((v) => !v)}
                  className="inline-flex min-h-11 items-center rounded-full px-2.5 text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline sm:min-h-0 sm:py-1"
                >
                  {open ? m.steps.fewer : hidden === 1 ? m.steps.moreOne : t(m.steps.moreOther, { count: hidden })}
                </button>
              </li>
            ) : null}
          </ul>
          {slow ? (
            <p className="text-xs text-muted-foreground" data-testid="dapti-step-slow">
              {m.steps.slow}
            </p>
          ) : null}
        </div>
      ) : null}
      {progress ? (
        <p className="flex items-center gap-1 text-sm text-muted-foreground" data-testid="dapti-thinking">
          {progress === 'writing' ? m.steps.writing : m.thinking}
          <span aria-hidden className="dapti-dots inline-flex gap-0.5">
            <span className="h-1 w-1 animate-pulse rounded-full bg-current" />
            <span className="h-1 w-1 animate-pulse rounded-full bg-current [animation-delay:150ms]" />
            <span className="h-1 w-1 animate-pulse rounded-full bg-current [animation-delay:300ms]" />
          </span>
        </p>
      ) : null}
    </>
  );
}
