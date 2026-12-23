'use client';

import { useEffect, useState } from 'react';
import type { FormConfig as PublicFormConfig } from '@quill/types';
import { FormRenderer } from '@/app/[accountCode]/[handle]/[slug]/form-renderer';
import { VerticalFormRenderer } from '@/app/[accountCode]/[handle]/[slug]/vertical-form-renderer';
import { isTextEntry, revealInScrollers } from '@/lib/keyboard-reveal';
import { REPLAY_READABLE } from '@/lib/replay-privacy';
import { useDocumentLang } from '@/components/document-lang';
import {
  PREVIEW_ACCOUNT_CODE,
  PREVIEW_CHANNEL,
  PREVIEW_SLUG,
  isBlockedPreviewRequest,
  isPreviewSameOrigin,
  readPreviewMessage,
  type PreviewConfigMessage,
} from './protocol';

/**
 * The preview DOCUMENT: the real public form, in its own viewport.
 *
 * It renders `FormRenderer` / `VerticalFormRenderer` — the exact components the
 * public page mounts, not a lookalike — so a design axis added to the renderer
 * reaches the builder for free and the two can never disagree. The 310-line
 * hand-copied `live-preview.tsx` that used to stand in for them is gone.
 *
 * Because this is its own browsing context, `@media`, `dvh` and `vw` resolve
 * against the IFRAME's width and height rather than the author's monitor. That
 * is the whole point: a 390px frame is a 390px viewport, so the phone layout the
 * respondent gets is the layout the author sees.
 *
 * The config arrives by `postMessage` (see `protocol.ts`), so the preview is the
 * live editor state — no autosave wait, no publish.
 */
export function PreviewDocument() {
  const [input, setInput] = useState<PreviewConfigMessage | null>(null);

  useEffect(() => {
    // Targeted at this exact origin — never '*', which would leak a draft
    // config to any embedder.
    const announce = () =>
      window.parent?.postMessage({ channel: PREVIEW_CHANNEL, type: 'ready' }, window.location.origin);
    function onMessage(event: MessageEvent) {
      const message = readPreviewMessage(event, window.parent, window.location.origin);
      if (message?.type === 'config') setInput(message);
      // The editor asks until it hears us: our first `ready` may have gone out
      // before it was listening.
      else if (message?.type === 'ping') announce();
    }
    window.addEventListener('message', onMessage);
    // Announce readiness only AFTER the listener exists, so the config posted in
    // reply can never land in the gap before we can hear it.
    announce();
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // The frame on a phone with the keyboard open is a strip: the field being
  // typed in is brought into view with its button, after the frame shrinks and
  // when the focus moves on. While it lasts the form's own bar (logo and
  // progress) steps aside, or it takes the room of the question. Read from the
  // frame having shrunk, not from the focus alone: tapping the button takes the
  // focus first, and the button must not move under that finger.
  useEffect(() => {
    let width = 0;
    let tallest = 0;
    const reveal = () => {
      if (window.innerWidth !== width) {
        width = window.innerWidth;
        tallest = 0;
      }
      tallest = Math.max(tallest, window.innerHeight);
      const field = document.activeElement;
      const short = window.innerHeight <= KEYBOARD_FRAME_PX && tallest - window.innerHeight > KEYBOARD_SHRINK_PX;
      if (!short) document.documentElement.classList.remove(TYPING);
      if (!short || !isTextEntry(field)) return;
      document.documentElement.classList.add(TYPING);
      const buttons = field.closest('.pf__inner, form')?.querySelectorAll('.pf__btn');
      revealInScrollers(field, buttons?.[buttons.length - 1] ?? null);
    };
    reveal();
    let frame = 0;
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(reveal);
    };
    window.addEventListener('resize', soon);
    document.addEventListener('focusin', soon);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', soon);
      document.removeEventListener('focusin', soon);
    };
  }, []);

  useDocumentLang(input?.locale);

  // The renderer is remounted whenever the requested screen changes — `startAt`
  // is a mount-time hint by contract, so navigation is a fresh mount, exactly
  // like Restart is.
  const rendererKey = input ? `${input.revision}:${String(input.screen ?? 'auto')}` : '';

  return (
    <>
      {/* The frame's width is a PROMISE about the respondent's width, so a
          classic scrollbar inside it would be a 10px lie (globals.css themes
          scrollbars to a real 10px track on every platform, macOS included).
          Suppressed here, in the preview document only — the public page keeps
          its themed scrollbars. */}
      <style>{SCROLLBAR_RESET}</style>
      {/* Same wrapper depth as the public page (`page.tsx` renders the renderer
          inside one plain div), so nothing about the box tree differs. */}
      {/* `lang` mirrors the public page's wrapper: the FORM's language, not the
          editor's, so the preview is announced the way the real page will be. */}
      {/* Whoever builds the form fills this one: what they try reads in
          recordings. The builder's own mark does not reach into the frame. */}
      <div
        data-testid="live-preview"
        data-preview-state={input ? 'ready' : 'waiting'}
        lang={input?.locale}
        {...REPLAY_READABLE}
      >
        {input ? (
          input.layout === 'vertical' ? (
            // One page scrolls — there is no screen to start at, so no `startAt`.
            <VerticalFormRenderer
              key={rendererKey}
              accountCode={PREVIEW_ACCOUNT_CODE}
              slug={PREVIEW_SLUG}
              name={input.name}
              config={input.config as unknown as PublicFormConfig}
              locale={input.locale}
              showAttribution={input.showAttribution}
              dryRun
            />
          ) : (
            <FormRenderer
              key={rendererKey}
              accountCode={PREVIEW_ACCOUNT_CODE}
              slug={PREVIEW_SLUG}
              name={input.name}
              config={input.config as unknown as PublicFormConfig}
              locale={input.locale}
              startAt={input.screen}
              showAttribution={input.showAttribution}
              dryRun
            />
          )
        ) : null}
      </div>
    </>
  );
}

/** With the keyboard open a phone's frame is shorter than this, and by this much shorter than it was. */
const KEYBOARD_FRAME_PX = 420;
const KEYBOARD_SHRINK_PX = 40;
const TYPING = 'preview-typing';

const SCROLLBAR_RESET = `
  html, body { scrollbar-width: none !important; -ms-overflow-style: none !important; }
  * { scrollbar-width: none !important; }
  *::-webkit-scrollbar { width: 0 !important; height: 0 !important; display: none !important; }
  /* Next's dev-only indicator (<nextjs-portal>) floats over the form being
     previewed — it sat on the attribution badge. Hidden here only: this rule
     lives in the preview DOCUMENT, so the admin and public pages keep theirs. */
  nextjs-portal { display: none !important; }
  .${TYPING} .pf__topbar { display: none; }
`;

/* ── Inertness ─────────────────────────────────────────────────────────────
 * The preview is a picture of the form, not the form. Fields render and accept
 * typing so the author can feel it, but NOTHING it does may reach the server —
 * an accidental real submission from a preview is a data-integrity bug, not a
 * cosmetic one.
 *
 * The renderers' whole server surface is one same-origin route, called by
 * `transport.ts` beside them (submit, funnel events, booking record, upload
 * authorization, all POSTs to `/api/public/forms/...`). They are imported at
 * module scope by `form-renderer.tsx`, which must not grow a preview-only
 * switch for them: the public renderer should not know a preview exists. So
 * the fence is drawn at the document's network edge instead, which is also
 * the stronger place: it holds for anything the renderer might call in
 * future, not just today's calls.
 *
 * Every same-origin mutating request from this document is blocked, which
 * covers all of them without depending on any one path. Cross-origin requests are
 * left alone so an author's own scheduler embed still renders. `/_next/` and
 * `/__nextjs` are exempt so the dev overlay keeps working inside the frame.
 *
 * A blocked call returns a promise that NEVER SETTLES rather than one that
 * rejects: nothing in the renderer catches, so a rejection would be an unhandled
 * rejection in the console, and a synthetic Response would be unparseable Flight
 * that makes Next fall back to a hard navigation — which would reload the frame
 * and throw away the posted config.
 *
 * The submit itself never reaches the fence: the renderers are handed
 * `dryRun`, so a preview that gets to the end shows the form's ending, scored
 * in the frame, without calling the server. Before that, the never-settling
 * submit parked the form on "Submitting…" until its retries ran out (about
 * 25 s), and the onboarding demo's walk got there by itself: it ends on a
 * reveal, which finishes the form with no click.
 */
const FENCE_FLAG = '__daptaFormsPreviewFenced';

function installPreviewNetworkFence(): void {
  if (typeof window === 'undefined') return;
  const flags = window as unknown as Record<string, unknown>;
  if (flags[FENCE_FLAG]) return;
  flags[FENCE_FLAG] = true;

  // The decision functions live in `protocol.ts`, pure and unit-tested — this
  // installer only binds them to the live window.
  const realFetch = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (isBlockedPreviewRequest(input, init, window.location.href)) {
      return new Promise<Response>(() => {});
    }
    return realFetch(input as RequestInfo, init);
  }) as typeof window.fetch;

  const realBeacon = navigator.sendBeacon?.bind(navigator);
  if (realBeacon) {
    navigator.sendBeacon = ((url: string | URL, data?: BodyInit | null) => {
      // Reported as delivered: a `false` return makes callers retry by other
      // means, which is the opposite of what a fence wants.
      if (isPreviewSameOrigin(url, window.location.href)) return true;
      return realBeacon(url, data);
    }) as typeof navigator.sendBeacon;
  }
}

// Module scope, not an effect: the renderers fire `view` / `step_view` from
// mount effects, so the fence has to be standing before React renders anything.
installPreviewNetworkFence();
