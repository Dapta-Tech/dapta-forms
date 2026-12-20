// @vitest-environment happy-dom
/**
 * The Dapta card of a playbook: its text and the official wordmark, a button
 * to the deployment's platform tagged with the playbook and the product, one
 * event per click, and nothing at all on a deployment without a platform.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseMarkdown } from '@/lib/markdown';

const captureEvent = vi.fn();
vi.mock('@/lib/product-analytics', () => ({ captureEvent: (...args: unknown[]) => captureEvent(...args) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CONTEXT = {
  slug: 'vender-en-autopiloto-con-ia',
  category: 'agentes',
  m: { button: 'Prueba Dapta gratis', opensNewTab: 'Se abre en una pestaña nueva' },
  campaign: { utm_source: 'ig_homerovende' },
};
const TEXT = '## 02 · Un agente de IA en tu WhatsApp\n\nTexto.\n\n<!-- dapta: whatsapp | Prueba tus agentes de WhatsApp hoy -->';

let root: Root | undefined;
let host: HTMLDivElement;
beforeEach(() => {
  captureEvent.mockClear();
  vi.resetModules();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host.remove();
  vi.unstubAllEnvs();
});

async function mount(platform: string, withContext = true) {
  vi.stubEnv('NEXT_PUBLIC_PLATFORM_URL', platform);
  const { MarkdownView, headingIds } = await import('./markdown-view');
  const blocks = parseMarkdown(TEXT);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(<MarkdownView blocks={blocks} ids={headingIds(blocks)} locale="es" dapta={withContext ? CONTEXT : undefined} />),
  );
  return host.querySelector<HTMLElement>('[data-testid="playbook-dapta-card"]');
}

describe('the Dapta card', () => {
  it('shows the sentence, the wordmark and a tagged door to the platform', async () => {
    const card = (await mount('https://app.example.com'))!;
    expect(card.textContent).toContain('Prueba tus agentes de WhatsApp hoy');
    expect(card.querySelector('svg')?.getAttribute('aria-label')).toBe('Dapta');
    const link = card.querySelector('a')!;
    const url = new URL(link.href);
    expect(url.origin).toBe('https://app.example.com');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      utm_source: 'forms',
      utm_medium: 'playbook',
      utm_campaign: 'vender-en-autopiloto-con-ia',
      utm_content: 'whatsapp',
    });
    expect(link.target).toBe('_blank');
    expect(link.textContent).toContain('Se abre en una pestaña nueva');
  });

  it('records one event per click', async () => {
    const card = (await mount('https://app.example.com'))!;
    const link = card.querySelector('a')!;
    link.addEventListener('click', (e) => e.preventDefault());
    await act(async () => link.click());
    expect(captureEvent.mock.calls).toEqual([
      ['playbook_dapta_clicked', { slug: CONTEXT.slug, category: 'agentes', locale: 'es', product: 'whatsapp', utm_source: 'ig_homerovende' }],
    ]);
  });

  it('is not drawn without a platform, nor outside a page that gives its context', async () => {
    expect(await mount('')).toBeNull();
    expect(host.textContent).toBe('02 · Un agente de IA en tu WhatsAppTexto.');
    await act(async () => root?.unmount());
    host.remove();
    vi.resetModules();
    expect(await mount('https://app.example.com', false)).toBeNull();
  });

  it('keeps the anchor the heading had before it was renamed', async () => {
    await mount('');
    expect(host.querySelector('h2')!.id).toBe('02-un-agente-de-ia-en-tu-whatsapp');
    expect(document.getElementById('02-un-agente-de-ia-en-tu-whatsapp-agente-de-whatsapp-de-dapta')?.closest('h2')).toBeTruthy();
  });
});
