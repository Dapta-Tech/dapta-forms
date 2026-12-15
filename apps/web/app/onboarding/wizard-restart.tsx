'use client';

import { useEffect, useRef } from 'react';
import { hideRewind, rewindSteps } from '@/lib/onboarding-history';

/**
 * A wizard address that names a step, loaded by the browser: a reload halfway,
 * a deep link, a step left behind in the history. The answers live only in the
 * wizard's state, so it starts over at the bare address.
 *
 * Done here and not with a redirect, because only the browser knows how many
 * steps are behind this one. They come out first: left there, the browser's
 * back would walk into them once the wizard is over. It draws nothing and the
 * page puts no tags beside it, so nothing counts it as a view.
 */
export function WizardRestart() {
  const started = useRef(false);
  useEffect(hideRewind, []);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void rewindSteps().then(() => window.location.replace('/onboarding'));
  }, []);
  return null;
}
