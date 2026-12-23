// @vitest-environment happy-dom
/**
 * The builder preview never runs spam protection's human check. The renderers
 * only activate it when handed `captcha`, which only the public page passes,
 * so this pins the other half: the preview document, fed a draft whose owner
 * switched protection fully on, hands neither layout a `captcha`.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

const seen = vi.hoisted(() => ({ slides: [] as Record<string, unknown>[], vertical: [] as Record<string, unknown>[] }));

vi.mock('@/app/[accountCode]/[handle]/[slug]/form-renderer', () => ({
  FormRenderer: (props: Record<string, unknown>) => {
    seen.slides.push(props);
    return null;
  },
}));
vi.mock('@/app/[accountCode]/[handle]/[slug]/vertical-form-renderer', () => ({
  VerticalFormRenderer: (props: Record<string, unknown>) => {
    seen.vertical.push(props);
    return null;
  },
}));

import { PreviewDocument } from './preview-document';
import { PREVIEW_CHANNEL } from './protocol';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLDivElement | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
});

async function preview(layout: 'slides' | 'vertical', extra: Record<string, unknown> = {}) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<PreviewDocument />));
  const message = new MessageEvent('message', {
    origin: window.location.origin,
    source: window.parent,
    data: {
      channel: PREVIEW_CHANNEL,
      type: 'config',
      revision: 1,
      name: 'Protected',
      locale: 'en',
      layout,
      ...extra,
      config: {
        version: 1,
        steps: [{ key: 'email', type: 'email', question: 'Email?' }],
        spamProtection: { captcha: true, strict: true },
      },
    },
  });
  await act(async () => {
    window.dispatchEvent(message);
  });
}

describe('the builder preview and spam protection', () => {
  it('renders the slides layout with the draft, and no captcha', async () => {
    await preview('slides');
    const props = seen.slides.at(-1)!;
    expect((props.config as { spamProtection?: unknown }).spamProtection).toEqual({ captcha: true, strict: true });
    expect(props).not.toHaveProperty('captcha');
  });

  it('renders the one-page layout with the draft, and no captcha', async () => {
    await preview('vertical');
    const props = seen.vertical.at(-1)!;
    expect(props.config).toBeTruthy();
    expect(props).not.toHaveProperty('captcha');
  });
});

describe('the builder preview and the workspace attribution setting', () => {
  for (const layout of ['slides', 'vertical'] as const) {
    it(`${layout}: hands the renderer the workspace's answer, shown when the editor says nothing`, async () => {
      const last = () => (layout === 'slides' ? seen.slides : seen.vertical).at(-1)!;
      await preview(layout);
      expect(last().showAttribution).toBe(true);
      await act(async () => root?.unmount());
      host?.remove();
      await preview(layout, { showAttribution: false });
      expect(last().showAttribution).toBe(false);
    });
  }
});

describe('the builder preview never submits', () => {
  // A preview that reaches the end shows the ending instead of a submit the
  // fence parks forever ("Submitting..." for ~25 s after the onboarding walk).
  for (const layout of ['slides', 'vertical'] as const) {
    it(`${layout}: hands the renderer dryRun`, async () => {
      await preview(layout);
      expect((layout === 'slides' ? seen.slides : seen.vertical).at(-1)!.dryRun).toBe(true);
    });
  }
});

describe('the ready handshake', () => {
  it('announces ready on load and again on every ping, so a lost first ready is recovered', async () => {
    const post = vi.spyOn(window.parent, 'postMessage');
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(<PreviewDocument />));
    const readies = () =>
      post.mock.calls.filter(([data]) => (data as { type?: string })?.type === 'ready').length;
    expect(readies()).toBe(1);
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: window.location.origin,
          source: window.parent,
          data: { channel: PREVIEW_CHANNEL, type: 'ping' },
        }),
      );
    });
    expect(readies()).toBe(2);
    post.mockRestore();
  });
});

describe("the preview with a phone's keyboard open", () => {
  const size = (width: number, height: number) => {
    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: height, configurable: true });
  };
  const resize = (height: number) =>
    act(async () => {
      size(343, height);
      window.dispatchEvent(new Event('resize'));
      await new Promise((r) => setTimeout(r, 40));
    });
  const barAside = () => document.documentElement.classList.contains('preview-typing');

  it("puts the form's bar aside only while the keyboard is open, and not at the button's tap", async () => {
    size(343, 353);
    await preview('slides');
    const field = document.createElement('input');
    const button = document.createElement('button');
    host!.append(field, button);
    field.focus();
    await resize(353);
    expect(barAside()).toBe(false);
    await resize(279);
    expect(barAside()).toBe(true);
    // The finger goes down on the button: nothing moves before the keyboard goes.
    button.focus();
    await resize(279);
    expect(barAside()).toBe(true);
    await resize(353);
    expect(barAside()).toBe(false);
  });
});

describe('the builder preview in session recordings', () => {
  it('reads what its owner tries in it: the mark is inside the frame, where the builder\'s own does not reach', async () => {
    await preview('slides');
    expect(document.querySelector('[data-testid="live-preview"]')!.hasAttribute('data-replay-readable')).toBe(true);
  });
});
