'use client';

import { useEffect, useState } from 'react';
import { toneFromUrl, toneOfPixels, type LogoTone } from '@/lib/dapti/logo-tone';

/**
 * The backdrop a logo is drawn on: the light checkerboard (transparency shows,
 * dark and colored logos read), or a dark one for a light logo, which vanished
 * on the light one (`lib/dapti/logo-tone.ts`). Every place Dapti shows a logo
 * of a website uses it: the logo choice card, and the onboarding's brand card.
 */
export const LOGO_BACKDROP: Record<LogoTone, string> = {
  dark: 'bg-[repeating-conic-gradient(#d4d4d8_0_25%,#ffffff_0_50%)] bg-[length:12px_12px]',
  light: 'bg-[repeating-conic-gradient(#27272a_0_25%,#3f3f46_0_50%)] bg-[length:12px_12px]',
};

/** The side of the square the pixels are read at: enough to judge, cheap to read. */
const PROBE_SIZE = 48;

/**
 * Reads a logo's pixels, when its server allows it (CORS) or it is inline:
 * a second load of the same address with `crossOrigin`, drawn small on a
 * canvas nobody sees. Null when it cannot be read (no CORS, a broken image,
 * no canvas): the caller keeps what the address said.
 */
function probeTone(src: string, done: (tone: LogoTone | null) => void): () => void {
  let live = true;
  if (typeof Image === 'undefined' || typeof document === 'undefined') return () => {};
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.referrerPolicy = 'no-referrer';
  img.decoding = 'async';
  img.onload = () => {
    if (!live) return;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = PROBE_SIZE;
      canvas.height = PROBE_SIZE;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return done(null);
      ctx.drawImage(img, 0, 0, PROBE_SIZE, PROBE_SIZE);
      done(toneOfPixels(ctx.getImageData(0, 0, PROBE_SIZE, PROBE_SIZE).data));
    } catch {
      // A tainted canvas (the server sent no CORS header after all).
      done(null);
    }
  };
  img.onerror = () => {
    if (live) done(null);
  };
  img.src = src;
  return () => {
    live = false;
    img.onload = null;
    img.onerror = null;
  };
}

/**
 * The tone of the logo at `src`: what its address says at once, then what its
 * pixels say once read (they win). Dark until something says light, so a logo
 * nothing can be learned about draws on the light checkerboard, as before.
 */
export function useLogoTone(src: string | null | undefined): LogoTone {
  const [read, setRead] = useState<{ src: string; tone: LogoTone | null } | null>(null);
  useEffect(() => {
    if (!src) return;
    return probeTone(src, (tone) => setRead({ src, tone }));
  }, [src]);
  const pixels = read && read.src === src ? read.tone : null;
  return pixels ?? toneFromUrl(src) ?? 'dark';
}
