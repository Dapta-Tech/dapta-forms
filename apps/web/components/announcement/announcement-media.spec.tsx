// @vitest-environment happy-dom
/**
 * The pop-up's animation: the poster first, at the render's aspect ratio; the
 * video only once on screen and idle (WebM first, MP4 for Safari, muted,
 * looping, inline); following the theme toggle; never under reduced motion.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ANNOUNCEMENTS, DAPTI_ANNOUNCEMENT_ID, localizedAnnouncementVideo } from '@quill/shared';
import { AnnouncementMedia, NarratedMedia } from './announcement-modal';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const a = ANNOUNCEMENTS.find((x) => x.id === 'integrations-2026-11')!;
let root: Root;
let host: HTMLDivElement;
let observers: { cb: IntersectionObserverCallback; el?: Element }[];
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);

function motion(reduce: boolean) {
  window.matchMedia = ((q: string) => ({
    matches: reduce && q.includes('reduce'),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}

const media = (theme: 'light' | 'dark' = 'light') => <AnnouncementMedia visual={a.visual} theme={theme} />;

async function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(node));
}

/** It comes into view, and the browser goes idle. */
async function showAndIdle() {
  await act(async () => {
    for (const o of observers) o.cb([{ isIntersecting: true, target: o.el } as IntersectionObserverEntry], {} as IntersectionObserver);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 250));
  });
}

beforeEach(() => {
  observers = [];
  motion(false);
  document.documentElement.setAttribute('data-theme', 'light');
  (window as unknown as { IntersectionObserver: unknown }).IntersectionObserver = class {
    private entry: { cb: IntersectionObserverCallback; el?: Element };
    constructor(cb: IntersectionObserverCallback) {
      this.entry = { cb };
      observers.push(this.entry);
    }
    observe(el: Element) {
      this.entry.el = el;
    }
    unobserve() {}
    disconnect() {}
  };
  delete (window as { requestIdleCallback?: unknown }).requestIdleCallback;
  HTMLMediaElement.prototype.play = () => Promise.resolve();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
});

describe('AnnouncementMedia', () => {
  it('renders the poster for the server theme, at the render’s aspect ratio, and no video', () => {
    const light = renderToStaticMarkup(media('light'));
    expect(light).toContain('src="/announcements/announce-integrations-light-poster.png"');
    expect(light).toContain('aspect-ratio:1280 / 720');
    expect(light).not.toContain('<video');
    expect(renderToStaticMarkup(media('dark'))).toContain('src="/announcements/announce-integrations-dark-poster.png"');
  });

  it('starts the video only once on screen and idle, WebM first, decorative', async () => {
    await mount(media());
    expect($('video')).toBeNull();
    await showAndIdle();
    const video = $('video') as HTMLVideoElement;
    expect(video.muted).toBe(true);
    expect(video.loop).toBe(true);
    expect(video.getAttribute('playsinline')).not.toBeNull();
    expect(video.getAttribute('poster')).toBe('/announcements/announce-integrations-light-poster.png');
    expect([...video.querySelectorAll('source')].map((s) => [s.getAttribute('type'), s.getAttribute('src')])).toEqual([
      ['video/webm', '/announcements/announce-integrations-light.webm'],
      ['video/mp4', '/announcements/announce-integrations-light.mp4'],
    ]);
    expect($('[data-testid="announcement-media"]')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('follows the theme toggle', async () => {
    await mount(media('light'));
    await showAndIdle();
    await act(async () => {
      document.documentElement.setAttribute('data-theme', 'dark');
      await new Promise((r) => setTimeout(r, 0));
    });
    expect($('video source')!.getAttribute('src')).toBe('/announcements/announce-integrations-dark.webm');
    expect($('[data-testid="announcement-media"] img')!.getAttribute('src')).toBe(
      '/announcements/announce-integrations-dark-poster.png',
    );
  });

  it('shows the poster alone under reduced motion', async () => {
    motion(true);
    await mount(media());
    await showAndIdle();
    expect($('video')).toBeNull();
    expect($('[data-testid="announcement-media"] img')).not.toBeNull();
  });
});

describe('NarratedMedia (Dapti’s narrated video)', () => {
  const dapti = ANNOUNCEMENTS.find((x) => x.id === DAPTI_ANNOUNCEMENT_ID)!;

  it('is the player itself: poster, native controls, sound, no loop, no autoplay, nothing loaded until play', async () => {
    for (const reduce of [false, true]) {
      motion(reduce);
      await mount(<NarratedMedia visual={localizedAnnouncementVideo(dapti.visual, 'es')} label="Dapti" />);
      await showAndIdle();
      const video = $('video') as HTMLVideoElement;
      expect(video.hasAttribute('controls')).toBe(true);
      expect(video.hasAttribute('autoplay')).toBe(false);
      expect(video.hasAttribute('loop')).toBe(false);
      expect(video.muted).toBe(false);
      expect(video.getAttribute('preload')).toBe('none');
      expect(video.getAttribute('playsinline')).not.toBeNull();
      expect(video.getAttribute('aria-label')).toBe('Dapti');
      expect(video.getAttribute('poster')).toBe('/announcements/dapti-video-es-poster.jpg');
      expect([...video.querySelectorAll('source')].map((x) => x.getAttribute('src'))).toEqual([
        '/announcements/dapti-video-es.mp4',
      ]);
      expect($('[data-testid="announcement-media"]')!.getAttribute('aria-hidden')).toBeNull();
      await act(async () => root.unmount());
      host.remove();
    }
  });

  it('uses the same file in the dark theme', () => {
    document.documentElement.setAttribute('data-theme', 'dark');
    const html = renderToStaticMarkup(<NarratedMedia visual={localizedAnnouncementVideo(dapti.visual, 'en')} label="Dapti" />);
    expect(html).toContain('/announcements/dapti-video-en.mp4');
    expect(html).not.toContain('dark');
  });

  it('leaves the integrations loop as it was: muted, looping, by theme', async () => {
    expect(a.visual.narrated).toBeUndefined();
    await mount(media());
    await showAndIdle();
    const video = $('video') as HTMLVideoElement;
    expect(video.muted).toBe(true);
    expect(video.loop).toBe(true);
    expect(video.hasAttribute('controls')).toBe(false);
  });
});
