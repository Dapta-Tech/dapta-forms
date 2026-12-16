// @vitest-environment happy-dom
/**
 * The chat's three data renders, drawn from blocks as Dapti writes them:
 *  - the publish card pictures the live form and the draft, each in its own
 *    design, read through the preview's route with only the form id; only the
 *    draft when the form was never published; nothing once the card is answered;
 *  - `dcb-metrics` draws figures, a ranking with bars and two buttons that
 *    send their prompt and do nothing else;
 *  - `dcb-responses` draws rows that open, the first one open, with links
 *    to Submissions built from ids, and "N of M" when it holds part of them.
 * Layout at each width is checked in a real browser (qa/e2e/v25-dapti-renders.spec.ts).
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@quill/shared';
import type { FormConfig } from '@quill/engine';
import { splitDaptiSegments, type DaptiBlock } from '@/lib/dapti/dcb';
import { designChangeCount, firstScreen, isPublishCard, publishCardFormId, wasPublished } from '@/lib/dapti/publish-preview';
import { customFontFace, formFontStack } from '@/lib/font-stacks';
import { DaptiBlockView, type BlockProps } from './dapti-blocks';
import { DaptiFormOpener, type FormOpener } from './dapti-form-opener';
import { forgetPublishPreviewReads } from './dapti-publish-preview';
// Loaded with the first card that needs it; here, before any test waits for one.
import './dapti-form-picture';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const es = getMessages('es').admin.home.dapti;
const en = getMessages('en').admin.home.dapti;

let root: Root | undefined;
let host: HTMLDivElement | undefined;
const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  forgetPublishPreviewReads();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  vi.unstubAllGlobals();
});

function block(text: string): DaptiBlock {
  const seg = splitDaptiSegments(text).find((s) => s.kind === 'block');
  if (seg?.kind !== 'block') throw new Error(`no block in ${text}`);
  return seg.block;
}

async function render(b: DaptiBlock, { opener = null, ...props }: Partial<BlockProps> & { opener?: FormOpener | null } = {}) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const onSend = props.onSend ?? vi.fn();
  await act(async () => {
    root!.render(
      <DaptiFormOpener.Provider value={opener}>
        <DaptiBlockView block={b} m={es} onSend={onSend} answer={null} disabled={false} daptaUrl={null} confirmState="open" {...props} />
      </DaptiFormOpener.Provider>,
    );
  });
  for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
  return { onSend };
}

const q = (sel: string) => host!.querySelector(sel);
const qa = (sel: string) => [...host!.querySelectorAll(sel)];

function config(question: string, branding: FormConfig['branding'] = {}, steps = 2): FormConfig {
  return {
    version: 1,
    branding,
    steps: Array.from({ length: steps }, (_, i) => ({ key: `q${i + 1}`, type: 'text', question: i ? `Otra ${i}` : question })),
  } as FormConfig;
}

function formResponse(body: Record<string, unknown>) {
  return new Response(JSON.stringify({ id: 'frm_1', name: 'Registro', slug: 'registro', updatedAt: 1, ...body }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

const PUBLISH = '```dcb-confirm\ntitle: "Publicar los cambios en \'Registro\'"\ndescription: "Color principal de #ef4444 a #7c3aed."\nconfirm: Publicar\ncancel: Descartar cambios\n```';

describe('publish card pictures', () => {
  it('pictures the live form and the draft, each in its own colours and font, from the form id alone', async () => {
    fetchMock.mockResolvedValue(
      formResponse({
        hasDraft: true,
        config: config('¿Cuál es tu nombre?', { primaryColor: '#7c3aed', fontFamily: 'playfair', background: '#ffffff' }),
        liveConfig: config('¿Cuál es tu nombre?', { primaryColor: '#ef4444', fontFamily: 'manrope', background: '#ffffff' }),
      }),
    );
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    expect(String(fetchMock.mock.calls[0]![0])).toBe('/api/dapti/forms/frm_1');
    const thumbs = qa('[data-testid="dapti-publish-thumb"]');
    expect(thumbs.map((t) => t.getAttribute('data-state'))).toEqual(['published', 'draft']);
    expect(thumbs.map((t) => t.querySelector('figcaption')!.textContent)).toEqual(['Publicado', 'Borrador']);
    const designs = thumbs.map((t) => (t.querySelector('[role="img"] .pf') as HTMLElement).style);
    expect(designs.map((d) => d.getPropertyValue('--pf-primary'))).toEqual(['#ef4444', '#7c3aed']);
    expect(designs[0]!.getPropertyValue('--pf-font')).toContain('manrope');
    expect(designs[1]!.getPropertyValue('--pf-font')).toContain('playfair');
    // The rows say what changes, read from the two configs: the description and the count give way.
    expect(q('[data-testid="dapti-publish-changes"]')).toBeNull();
    expect(host!.textContent).not.toContain('#ef4444 a #7c3aed');
    const diff = q('[data-testid="dapti-publish-diff"]')!;
    expect(diff.getAttribute('role')).toBe('group');
    expect(diff.getAttribute('aria-label')).toBe(es.renders.diffLabel);
    expect(q('[data-testid="dapti-publish-color-names"]')!.textContent).toBe('De rojo a morado');
    const swatches = qa('[data-testid="dapti-publish-swatch"]') as HTMLElement[];
    expect(swatches.map((sw) => sw.getAttribute('title'))).toEqual(['#ef4444', '#7c3aed']);
    expect(q('[data-testid="dapti-publish-font-from"]')!.textContent).toBe('Manrope');
    expect(q('[data-testid="dapti-publish-font-to"]')!.textContent).toBe('Playfair Display');
    // Each face drawn in itself, through the stacks the font cards use.
    expect((q('[data-testid="dapti-publish-font-from"]') as HTMLElement).style.fontFamily).toContain('manrope');
    expect((q('[data-testid="dapti-publish-font-to"]') as HTMLElement).style.fontFamily).toContain('playfair');
    expect(q('[data-testid="dapti-publish-diff-logo"]')).toBeNull();
    expect(q('[data-testid="dapti-publish-diff-more"]')).toBeNull();
    expect(thumbs[1]!.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('Borrador: primera pantalla del form, "¿Cuál es tu nombre?"');
    // A picture, never a form: nothing in it takes focus.
    const fields = qa('[data-testid="dapti-publish-preview"] input, [data-testid="dapti-publish-preview"] button');
    expect(fields.filter((el) => !el.closest('[inert]'))).toEqual([]);
    // The card's own buttons are still there, after the pictures; Discard in one word.
    expect(qa('[data-dcb-type="dcb-confirm"] button').map((b) => b.textContent)).toEqual(['Publicar', 'Descartar']);
  });

  it('keeps Dapti\'s words under the rows when the draft also changes a question', async () => {
    fetchMock.mockResolvedValue(
      formResponse({
        hasDraft: true,
        config: config('¿Cuál es tu correo?', { primaryColor: '#7c3aed' }),
        liveConfig: config('¿Cuál es tu nombre?', { primaryColor: '#ef4444' }),
      }),
    );
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    expect(q('[data-testid="dapti-publish-diff-color"]')).not.toBeNull();
    expect(host!.textContent).toContain('Color principal de #ef4444 a #7c3aed.');
  });

  it('names both logos for a screen reader, and in words when they cannot load', async () => {
    fetchMock.mockResolvedValue(
      formResponse({
        hasDraft: true,
        config: config('Hola', { logo: 'https://cdn.example.com/b.png' }),
        liveConfig: config('Hola', { logo: 'https://cdn.example.com/a.png' }),
      }),
    );
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    const imgs = qa('[data-testid="dapti-publish-diff-logo"] img') as HTMLImageElement[];
    expect(imgs.map((i) => i.alt)).toEqual([es.renders.logoFrom, es.renders.logoTo]);
    await act(async () => imgs.forEach((i) => i.dispatchEvent(new Event('error'))));
    expect(q('[data-testid="dapti-publish-diff-logo"]')!.textContent).toContain(es.renders.logoFrom);
    expect(q('[data-testid="dapti-publish-diff-logo"]')!.textContent).toContain(es.renders.logoTo);
  });

  it('says a custom face that keeps its name loads a new file', async () => {
    const face = (url: string) => ({ fontFamily: 'custom', customFont: { name: 'Brand Sans', url } }) as FormConfig['branding'];
    fetchMock.mockResolvedValue(
      formResponse({
        hasDraft: true,
        config: config('Hola', face('https://cdn.example.com/b.woff2')),
        liveConfig: config('Hola', face('https://cdn.example.com/a.woff2')),
      }),
    );
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    expect(q('[data-testid="dapti-publish-font-from"]')).toBeNull();
    expect(q('[data-testid="dapti-publish-font-to"]')!.textContent).toBe('Brand Sans');
    expect(q('[data-testid="dapti-publish-font-file"]')!.textContent).toBe(es.renders.fontFileChanged);
  });

  it('reads any Discard Dapti writes on a publish card as one word', async () => {
    fetchMock.mockResolvedValue(formResponse({ hasDraft: false, config: config('Hola'), liveConfig: config('Hola') }));
    const card = PUBLISH.replace('cancel: Descartar cambios', 'cancel: Descartar los cambios');
    await render(block(card), { conversationFormId: 'frm_1' });
    expect(qa('[data-dcb-type="dcb-confirm"] button').map((b) => b.textContent)).toEqual(['Publicar', 'Descartar']);
  });

  it('draws only the color row when only the color changes, and says it in English on an English card', async () => {
    fetchMock.mockResolvedValue(
      formResponse({
        hasDraft: true,
        config: config('Name?', { primaryColor: '#2563eb', fontFamily: 'inter' }),
        liveConfig: config('Name?', { primaryColor: '#3DDC84', fontFamily: 'inter' }),
      }),
    );
    const card = '```dcb-confirm\ntitle: "Publish the changes to Signup"\ndescription: "Primary color from #3DDC84 to #2563eb."\nconfirm: Publish\ncancel: Discard changes\n```';
    await render(block(card), { conversationFormId: 'frm_1', m: en });
    expect(q('[data-testid="dapti-publish-color-names"]')!.textContent).toBe('Green to blue');
    expect(q('[data-testid="dapti-publish-diff-font"]')).toBeNull();
    expect(host!.textContent).toContain(en.renders.diffColor);
    expect(qa('[data-dcb-type="dcb-confirm"] button').map((b) => b.textContent)).toEqual(['Publish', 'Discard']);
  });

  it('draws only the font row when only the font changes, a custom face by its own name', async () => {
    fetchMock.mockResolvedValue(
      formResponse({
        hasDraft: true,
        config: config('Hola', {
          primaryColor: '#ef4444',
          fontFamily: 'custom',
          customFont: { name: 'Brand Sans', url: 'https://cdn.example.com/brand.woff2' },
        }),
        liveConfig: config('Hola', { primaryColor: '#ef4444', fontFamily: 'figtree' }),
      }),
    );
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    expect(q('[data-testid="dapti-publish-diff-color"]')).toBeNull();
    expect(q('[data-testid="dapti-publish-font-from"]')!.textContent).toBe('Figtree');
    expect(q('[data-testid="dapti-publish-font-to"]')!.textContent).toBe('Brand Sans');
    expect((q('[data-testid="dapti-publish-font-to"]') as HTMLElement).style.fontFamily).toContain('Brand Sans');
    // Read aloud as "Figtree a Brand Sans": the arrow is a picture, the word is there for a screen reader.
    expect(q('[data-testid="dapti-publish-diff-font"] .sr-only')!.textContent!.trim()).toBe(es.renders.diffTo);
  });

  it('draws color, font and logo rows, and counts the other design changes under them', async () => {
    fetchMock.mockResolvedValue(
      formResponse({
        hasDraft: true,
        config: config('Hola', {
          primaryColor: '#7c3aed',
          fontFamily: 'playfair',
          logo: 'https://cdn.example.com/new.png',
          radius: 'sharp',
          buttonStyle: 'outline',
        }),
        liveConfig: config('Hola', { primaryColor: '#ef4444', fontFamily: 'manrope' }),
      }),
    );
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    expect(q('[data-testid="dapti-publish-diff-color"]')).not.toBeNull();
    expect(q('[data-testid="dapti-publish-diff-font"]')).not.toBeNull();
    const logo = q('[data-testid="dapti-publish-diff-logo"]')!;
    expect(logo.querySelector('img')!.getAttribute('src')).toBe('https://cdn.example.com/new.png');
    expect(logo.textContent).toContain(es.renders.logoAdded);
    expect(q('[data-testid="dapti-publish-diff-more"]')!.textContent).toBe('Y 2 cambios más en el diseño');
  });

  it('writes the two values when both colors have the same name', async () => {
    fetchMock.mockResolvedValue(
      formResponse({
        hasDraft: true,
        config: config('Hola', { primaryColor: '#1d4ed8' }),
        liveConfig: config('Hola', { primaryColor: '#2563eb' }),
      }),
    );
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    expect(q('[data-testid="dapti-publish-color-names"]')).toBeNull();
    expect(q('[data-testid="dapti-publish-color-values"]')!.textContent).toBe('De #2563eb a #1d4ed8');
  });

  it('keeps Dapti\'s words when the draft changes nothing the rows draw, holding their place while the form loads', async () => {
    let answer!: (r: Response) => void;
    fetchMock.mockReturnValue(new Promise<Response>((r) => (answer = r)));
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    // Loading: a skeleton line holds the words' place, above the boxes the pictures will take.
    expect(q('[data-testid="dapti-publish-preview-loading"]')).not.toBeNull();
    expect(host!.textContent).not.toContain('Color principal de #ef4444 a #7c3aed.');
    await act(async () => answer(formResponse({ hasDraft: true, config: config('Hola', { radius: 'sharp' }), liveConfig: config('Hola') })));
    for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
    // Only a radius: no row draws it, so Dapti's words and the count stay.
    expect(q('[data-testid="dapti-publish-diff"]')).toBeNull();
    expect(host!.textContent).toContain('Color principal de #ef4444 a #7c3aed.');
    expect(q('[data-testid="dapti-publish-changes"]')!.textContent).toBe('1 cambio en el diseño');
  });

  it('drawn again (the card mounted anew), starts from its pictures and never goes back to its outline', async () => {
    fetchMock.mockResolvedValue(formResponse({ hasDraft: true, config: config('Hola', { primaryColor: '#7c3aed' }), liveConfig: config('Hola', { primaryColor: '#ef4444' }) }));
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    expect(q('[data-testid="dapti-publish-preview"]')).not.toBeNull();
    await act(async () => root?.unmount());
    host?.remove();
    // The next read never answers: what shows is what was read before.
    fetchMock.mockReturnValue(new Promise<Response>(() => {}));
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    expect(q('[data-testid="dapti-publish-preview-loading"]')).toBeNull();
    expect(q('[data-testid="dapti-publish-diff-color"]')).not.toBeNull();
  });

  it('a read that fails after the pictures were drawn keeps them', async () => {
    fetchMock.mockResolvedValueOnce(formResponse({ hasDraft: true, config: config('Hola', { primaryColor: '#7c3aed' }), liveConfig: config('Hola', { primaryColor: '#ef4444' }) }));
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    await act(async () => root?.unmount());
    host?.remove();
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 500 }));
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(q('[data-testid="dapti-publish-diff-color"]')).not.toBeNull();
  });

  it('leaves an answered card of an older conversation as it was written', async () => {
    await render(block(PUBLISH), { conversationFormId: 'frm_1', confirmState: 'cancelled', disabled: true });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(host!.textContent).toContain('Color principal de #ef4444 a #7c3aed.');
    expect(q('[data-testid="dapti-publish-diff"]')).toBeNull();
    expect(q('[data-testid="dapti-confirm-outcome"]')).not.toBeNull();
  });

  it('keeps a Cancel that is not "Discard changes", and never shortens one on a card that does not publish', async () => {
    await render(block(PUBLISH.replace('cancel: Descartar cambios', 'cancel: Ahora no')), { conversationFormId: 'frm_1' });
    expect(qa('[data-dcb-type="dcb-confirm"] button').map((b) => b.textContent)).toEqual(['Publicar', 'Ahora no']);
    await act(async () => root?.unmount());
    host?.remove();
    await render(block('```dcb-confirm\ntitle: Borrar el form\nconfirm: Borrar\ncancel: Descartar cambios\n```'));
    expect(qa('[data-dcb-type="dcb-confirm"] button').map((b) => b.textContent)).toEqual(['Borrar', 'Descartar cambios']);
  });

  it('pictures only the draft when the form was never published', async () => {
    fetchMock.mockResolvedValue(formResponse({ hasDraft: true, config: config('Hola'), liveConfig: { version: 1, steps: [] } }));
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    expect(qa('[data-testid="dapti-publish-thumb"]').map((t) => t.getAttribute('data-state'))).toEqual(['draft']);
    expect(q('[data-testid="dapti-publish-changes"]')).toBeNull();
  });

  it('prefers the form the card names over the conversation one', async () => {
    fetchMock.mockResolvedValue(formResponse({ hasDraft: true, config: config('Hola'), liveConfig: config('Hola') }));
    await render(block(PUBLISH.replace('confirm: Publicar', 'form_id: frm_named\nconfirm: Publicar')), { conversationFormId: 'frm_1' });
    expect(String(fetchMock.mock.calls[0]![0])).toBe('/api/dapti/forms/frm_named');
    expect(q('[data-testid="dapti-publish-changes"]')!.textContent).toBe('El diseño no cambia');
  });

  it('draws nothing when there is no draft any more, or the form cannot be read', async () => {
    fetchMock.mockResolvedValueOnce(formResponse({ hasDraft: false, config: config('Hola'), liveConfig: null }));
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    expect(q('[data-testid="dapti-publish-preview"]')).toBeNull();
    await act(async () => root?.unmount());
    host?.remove();
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 404 }));
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    expect(q('[data-testid="dapti-publish-preview"]')).toBeNull();
    expect(qa('[data-dcb-type="dcb-confirm"] button')).toHaveLength(2);
  });

  it('a deleted form leaves nothing to publish or discard: both buttons are off', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 404 }));
    const { onSend } = await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    expect(q('[data-testid="dapti-publish-gone"]')).not.toBeNull();
    const buttons = qa('[data-dcb-type="dcb-confirm"] button') as HTMLButtonElement[];
    expect(buttons.map((b) => b.disabled)).toEqual([true, true]);
    await act(async () => buttons[0]!.click());
    expect(onSend).not.toHaveBeenCalled();
  });

  it('reads nothing for an answered card, a card that is not a publish, or with no form', async () => {
    await render(block(PUBLISH), { conversationFormId: 'frm_1', confirmState: 'confirmed', disabled: true });
    await act(async () => root?.unmount());
    host?.remove();
    await render(block(PUBLISH.replace('confirm: Publicar', 'confirm: Crear y publicar')), { conversationFormId: 'frm_1' });
    await act(async () => root?.unmount());
    host?.remove();
    await render(block(PUBLISH), { conversationFormId: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('publish card pictures, other designs', () => {
  const ground = (state: string) => q(`[data-testid="dapti-publish-thumb"][data-state="${state}"] [role="img"] .pf`) as HTMLElement;

  it('draws a form with no colours of its own on the dark legacy ground, as its page does', async () => {
    fetchMock.mockResolvedValue(formResponse({ hasDraft: true, config: config('Hola', { primaryColor: '#7c3aed' }), liveConfig: config('Hola') }));
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    // It names no ground, so `.pf.pf` (public-form.css) paints the one its page has.
    expect(ground('published').style.getPropertyValue('--background')).toBe('');
    expect(ground('published').getAttribute('data-pf-theme')).not.toBe('light');
  });

  it('paints an image ground under its overlay, and loads a custom face once, cleaned', async () => {
    fetchMock.mockResolvedValue(
      formResponse({
        hasDraft: true,
        config: config('Hola', {
          background: '#ffffff',
          backgroundStyle: 'image',
          backgroundImage: 'https://cdn.example.com/bg.jpg',
          fontFamily: 'custom',
          customFont: { name: 'Brand\n}*{display:none}', url: 'https://cdn.example.com/brand.woff2' },
        } as FormConfig['branding']),
        liveConfig: config('Hola', { background: '#ffffff' }),
      }),
    );
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    expect(ground('draft').getAttribute('data-pf-bg')).toBe('image');
    expect(ground('draft').style.getPropertyValue('--pf-bg-image')).toContain('https://cdn.example.com/bg.jpg');
    const faces = qa('[data-testid="dapti-publish-preview"] style').map((el) => el.textContent ?? '');
    expect(faces).toHaveLength(1);
    // A line break or a brace in the name never closes the rule.
    expect(faces[0]!.match(/}/g)).toHaveLength(1);
    expect(faces[0]).toContain('font-family:"Brand*display:none"');
  });

  it('drops the pictures when the conversation no longer knows the card\'s form', async () => {
    fetchMock.mockResolvedValue(formResponse({ hasDraft: true, config: config('Hola'), liveConfig: config('Hola') }));
    const { onSend } = await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    expect(qa('[data-testid="dapti-publish-thumb"]')).toHaveLength(2);
    // A second form joined the conversation: the one in front may not be the card's.
    await act(async () => {
      root!.render(
        <DaptiFormOpener.Provider value={null}>
          <DaptiBlockView block={block(PUBLISH)} m={es} onSend={onSend} answer={null} disabled={false} daptaUrl={null} confirmState="open" conversationFormId={null} />
        </DaptiFormOpener.Provider>,
      );
    });
    for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual(['/api/dapti/forms/frm_1']);
    expect(q('[data-testid="dapti-publish-preview"]')).toBeNull();
  });

  it('drops the pictures when the card goes stale', async () => {
    fetchMock.mockResolvedValue(formResponse({ hasDraft: true, config: config('Hola'), liveConfig: config('Hola') }));
    await render(block(PUBLISH), { conversationFormId: 'frm_1', confirmState: 'stale', disabled: true });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(q('[data-testid="dapti-publish-preview"]')).toBeNull();
  });
});

describe('publish card, the change and the way to the form', () => {
  const twelve = (fifth: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
    ({
      version: 1,
      steps: Array.from({ length: 12 }, (_, i) => ({ key: `q${i + 1}`, type: 'text', question: `Pregunta ${i + 1}`, ...(i === 4 ? fifth : {}) })),
      ...extra,
    }) as unknown as FormConfig;
  const thumbs = () => qa('[data-testid="dapti-publish-thumb"]');
  const captions = () => thumbs().map((t) => t.querySelector('figcaption')!.textContent);
  const opener = () => ({ open: vi.fn(), activeFormId: 'frm_1' });
  const click = (el: Element | null) => act(async () => (el as HTMLElement).click());
  const frame = () => q('[data-dcb-type="dcb-confirm"]');
  const openButton = () => q('[data-testid="dapti-publish-open"]');

  it('a change in question 5 shows question 5, before and after, and says so in one line', async () => {
    fetchMock.mockResolvedValue(formResponse({ hasDraft: true, config: twelve({ type: 'slider', min: 1, max: 10 }), liveConfig: twelve() }));
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    expect(captions()).toEqual(['Publicado · Pregunta 5', 'Borrador · Pregunta 5']);
    expect(thumbs().map((t) => t.querySelector('.pf__question')!.textContent)).toEqual(['Pregunta 5', 'Pregunta 5']);
    expect(thumbs()[0]!.querySelector('.pf-slider')).toBeNull();
    expect(thumbs()[1]!.querySelector('.pf-slider')).not.toBeNull();
    expect(q('[data-testid="dapti-publish-content"]')!.textContent).toBe('Pregunta 5: cambia el tipo de respuesta');
    // "The design does not change" said nothing happened.
    expect(q('[data-testid="dapti-publish-changes"]')).toBeNull();
    expect(q('[data-testid="dapti-publish-count"]')!.textContent).toBe('12 preguntas');
    expect(thumbs()[1]!.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('Borrador: Pregunta 5, "Pregunta 5"');
  });

  it('counts the questions, not the screens that ask nothing', async () => {
    const draft = twelve();
    draft.steps = [
      ...draft.steps.slice(0, 3),
      { key: 'info', type: 'message', question: 'Ya casi' },
      { key: 'result', type: 'reveal', question: '' },
    ] as FormConfig['steps'];
    fetchMock.mockResolvedValue(formResponse({ hasDraft: true, config: draft, liveConfig: { version: 1, steps: [] } }));
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    expect(q('[data-testid="dapti-publish-count"]')!.textContent).toBe('3 preguntas');
  });

  it('a message screen that changes is named a screen, never "Pregunta n"', async () => {
    fetchMock.mockResolvedValue(
      formResponse({ hasDraft: true, config: twelve({ type: 'message', question: 'Ya casi terminas' }), liveConfig: twelve({ type: 'message', question: 'Ya casi' }) }),
    );
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    expect(captions()).toEqual(['Publicado · Pantalla 5', 'Borrador · Pantalla 5']);
    expect(q('[data-testid="dapti-publish-content"]')!.textContent).toBe('Pantalla 5: cambia el texto');
  });

  it('a change in the message of a result shows that final screen, before and after', async () => {
    const result = (message: string) => twelve({}, { outcomes: [{ id: 'good', label: 'Calificas', message }] });
    fetchMock.mockResolvedValue(formResponse({ hasDraft: true, config: result('Otro mensaje'), liveConfig: result('Te llamamos') }));
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    expect(captions()).toEqual(['Publicado · Pantalla final', 'Borrador · Pantalla final']);
    expect(thumbs().map((t) => t.querySelector('.pf-done__body')!.textContent)).toEqual(['Te llamamos', 'Otro mensaje']);
    expect(q('[data-testid="dapti-publish-content"]')!.textContent).toBe('Cambia la pantalla final');
    expect(thumbs()[1]!.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('Borrador: Pantalla final, "Calificas"');
  });

  it('counts the other changes in the same line, in English too', async () => {
    fetchMock.mockResolvedValue(
      formResponse({ hasDraft: true, config: twelve({ question: 'X' }, { ending: { headline: 'Bye' }, cover: { headline: 'Hi' } }), liveConfig: twelve() }),
    );
    // A card speaks the language it is written in.
    const card = '```dcb-confirm\ntitle: "Publish the changes to Signup"\nconfirm: Publish\ncancel: Discard changes\n```';
    await render(block(card), { conversationFormId: 'frm_1', m: en });
    expect(q('[data-testid="dapti-publish-content"]')!.textContent).toBe('Question 5: new text, and 2 more changes');
  });

  it('a question that is new says there is nothing published to compare', async () => {
    const draft = twelve();
    draft.steps = [...draft.steps, { key: 'q13', type: 'email', question: '¿Tu correo?' }] as FormConfig['steps'];
    fetchMock.mockResolvedValue(formResponse({ hasDraft: true, config: draft, liveConfig: twelve() }));
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    expect(thumbs()[0]!.textContent).toContain(es.renders.notThereYet);
    expect(thumbs()[0]!.querySelector('.pf')).toBeNull();
    expect(captions()).toEqual(['Publicado', 'Borrador · Pregunta 13']);
  });

  it('a new form shows its cover and how many questions it has', async () => {
    fetchMock.mockResolvedValue(
      formResponse({ hasDraft: true, config: twelve({}, { cover: { headline: 'Agenda tu cita' } }), liveConfig: { version: 1, steps: [] } }),
    );
    await render(block(PUBLISH), { conversationFormId: 'frm_1' });
    expect(thumbs()).toHaveLength(1);
    expect(thumbs()[0]!.querySelector('.pf__title')!.textContent).toBe('Agenda tu cita');
    expect(q('[data-testid="dapti-publish-count"]')!.textContent).toBe('12 preguntas');
  });

  it('the pictures open the form on the question that changed, and answer nothing', async () => {
    const to = opener();
    fetchMock.mockResolvedValue(formResponse({ hasDraft: true, config: twelve({ question: 'X' }), liveConfig: twelve() }));
    const { onSend } = await render(block(PUBLISH), { conversationFormId: 'frm_1', opener: to });
    // One real button, with its words: a keyboard and a screen reader reach it.
    expect(openButton()!.tagName).toBe('BUTTON');
    expect(openButton()!.textContent).toContain('Ver el form');
    await click(openButton());
    expect(to.open.mock.calls).toEqual([['frm_1', 'q5']]);
    // Anywhere else on the card too, once.
    await click(thumbs()[0]!);
    await click(frame()!.firstElementChild);
    expect(to.open).toHaveBeenCalledTimes(3);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('Publicar and Descartar answer, and never open the form', async () => {
    const to = opener();
    fetchMock.mockImplementation(async () => formResponse({ hasDraft: true, config: twelve({ question: 'X' }), liveConfig: twelve() }));
    const { onSend } = await render(block(PUBLISH), { conversationFormId: 'frm_1', opener: to });
    await click(q('[data-testid="dapti-confirm-accept"]'));
    await click(q('[data-testid="dapti-confirm-cancel"]'));
    expect(onSend).toHaveBeenCalledTimes(2);
    expect(to.open).not.toHaveBeenCalled();
  });

  it('still opens the form while it loads, when it cannot be pictured and when the card does not say which', async () => {
    let to = opener();
    fetchMock.mockReturnValueOnce(new Promise<Response>(() => {}));
    await render(block(PUBLISH), { conversationFormId: 'frm_1', opener: to });
    await click(frame());
    expect(to.open.mock.calls).toEqual([['frm_1', null]]);
    for (const conversationFormId of ['frm_1', null]) {
      await act(async () => root?.unmount());
      host?.remove();
      to = opener();
      fetchMock.mockResolvedValueOnce(new Response('{}', { status: 500 }));
      await render(block(PUBLISH), { conversationFormId, opener: to });
      await click(openButton());
      expect(to.open.mock.calls).toEqual([['frm_1', null]]);
    }
  });

  it('a form that no longer exists says so, and its card opens nothing', async () => {
    const to = opener();
    fetchMock.mockResolvedValue(new Response('{}', { status: 404 }));
    await render(block(PUBLISH), { conversationFormId: 'frm_1', opener: to });
    expect(frame()!.textContent).toContain('Este form ya no existe.');
    expect(frame()!.className).not.toContain('cursor-pointer');
    expect(openButton()).toBeNull();
    await click(frame());
    expect(to.open).not.toHaveBeenCalled();
  });

  it('opens nothing from an answered card, or a card that does not publish', async () => {
    const to = opener();
    await render(block(PUBLISH), { conversationFormId: 'frm_1', confirmState: 'confirmed', disabled: true, opener: to });
    await click(frame());
    await act(async () => root?.unmount());
    host?.remove();
    await render(block('```dcb-confirm\ntitle: Borrar el form\nconfirm: Borrar\ncancel: Cancelar\n```'), { conversationFormId: 'frm_1', opener: to });
    await click(frame());
    expect(openButton()).toBeNull();
    expect(to.open).not.toHaveBeenCalled();
  });
});

describe('publish card helpers', () => {
  const confirm = (label: string): Extract<DaptiBlock, { type: 'dcb-confirm' }> => ({
    type: 'dcb-confirm',
    title: 'T',
    description: '',
    fields: [],
    confirm: label,
    cancel: 'X',
  });

  it('knows the publish card by its button, in both languages', () => {
    expect(isPublishCard(confirm('Publicar'))).toBe(true);
    expect(isPublishCard(confirm(' publish '))).toBe(true);
    expect(isPublishCard(confirm('Crear y publicar'))).toBe(false);
    expect(publishCardFormId({ ...confirm('Publish'), formId: 'a' }, 'b')).toBe('a');
    expect(publishCardFormId(confirm('Publish'), 'b')).toBe('b');
    expect(publishCardFormId(confirm('Delete form'), 'b')).toBeNull();
  });

  it('counts design changes, not equal spellings of the same design', () => {
    const live = config('Q', { primaryColor: '#EF4444', radius: 'soft' });
    expect(designChangeCount(live, config('Q', { primaryColor: '#ef4444' }))).toBe(0);
    expect(designChangeCount(live, config('Otra pregunta', { primaryColor: '#ef4444' }))).toBe(0);
    expect(designChangeCount(live, config('Q', { primaryColor: '#7c3aed', radius: 'round', buttonStyle: 'outline' }))).toBe(3);
    // An overlay with no image is no change on screen.
    expect(designChangeCount(live, config('Q', { primaryColor: '#ef4444', backgroundOverlay: 80 }))).toBe(0);
    // A setting the pictures do not draw is still a change: never "the design does not change".
    expect(designChangeCount(live, config('Q', { primaryColor: '#ef4444', logoSize: 'lg' }))).toBe(1);
    expect(designChangeCount(live, config('Q', { primaryColor: '#ef4444', showHeader: false }))).toBe(1);
  });

  it('counts a legacy http background image and its https re-save as the same design', () => {
    const image = (backgroundImage: string) => config('Q', { backgroundStyle: 'image', backgroundImage } as FormConfig['branding']);
    // The live config was saved before background images were https only; the
    // draft's save upgraded it. Both surfaces show the same https image.
    expect(designChangeCount(image('http://cdn.example.com/bg.jpg'), image('https://cdn.example.com/bg.jpg'))).toBe(0);
    expect(designChangeCount(image('https://cdn.example.com/bg.jpg'), image('https://cdn.example.com/other.jpg'))).toBe(1);
  });

  it('names a custom face the same in its stack and its @font-face rule', () => {
    const face = customFontFace('Acme; Display', 'https://cdn.example.com/a.woff2');
    expect(face).toContain('font-family:"Acme Display"');
    expect(formFontStack('custom', 'Acme; Display').startsWith('"Acme Display",')).toBe(true);
  });

  it('reads the first screen and whether a form was ever published', () => {
    expect(firstScreen(config('¿Nombre?', { logo: 'https://cdn.example.com/l.png' }, 1))).toEqual({
      question: '¿Nombre?',
      logo: 'https://cdn.example.com/l.png',
      buttonText: null,
      single: true,
    });
    expect(wasPublished({ version: 1, steps: [] } as unknown as FormConfig)).toBe(false);
    expect(wasPublished(null)).toBe(false);
    expect(wasPublished(config('Q'))).toBe(true);
  });
});

const METRICS = [
  '```dcb-metrics',
  'figures:',
  '  - value: "312"',
  '    label: "Respuestas"',
  '    delta: "+18%"',
  '  - value: "58%"',
  '    label: "Completan"',
  '  - value: "44"',
  '    label: "Forms activos"',
  'bars:',
  '  - label: "Registro al evento"',
  '    value: "96"',
  '  - label: "<b>Lista</b> de espera"',
  '    value: "24"',
  'note: "Top 2 de 85 forms"',
  'actions:',
  '  - label: "Ver los 10"',
  '    prompt: "Muéstrame los 10 forms con más respuestas"',
  '  - label: "Descargar CSV"',
  '    prompt: "Descarga el CSV de respuestas de esta semana"',
  '```',
].join('\n');

describe('dcb-metrics', () => {
  it('draws the figures, the ranking with bars relative to the first, and the note', async () => {
    await render(block(METRICS));
    const figures = qa('[data-testid="dapti-metrics-figures"] > div');
    expect(figures.map((f) => f.querySelector('dd')!.textContent)).toEqual(['312', '58%', '44']);
    expect(figures[0]!.querySelector('dt')!.textContent).toBe('Respuestas+18%');
    const bars = qa('[data-testid="dapti-metrics-bars"] li');
    expect(bars.map((b) => b.querySelector('span')!.textContent)).toEqual(['Registro al evento', '<b>Lista</b> de espera']);
    expect(q('[data-testid="dapti-metrics-bars"] b')).toBeNull();
    const widths = bars.map((b) => (b.querySelector('.bg-signal') as HTMLElement).style.width);
    expect(widths).toEqual(['100%', '25%']);
    expect(q('[data-testid="dapti-metrics-bars"]')!.getAttribute('aria-label')).toBe('Forms por respuestas');
    expect(host!.textContent).toContain('Top 2 de 85 forms');
  });

  it('sends each button\'s prompt as a message, and nothing while Dapti answers', async () => {
    const { onSend } = await render(block(METRICS));
    const buttons = qa('[data-testid="dapti-metrics-action"]') as HTMLButtonElement[];
    expect(buttons.map((b) => b.textContent)).toEqual(['Ver los 10', 'Descargar CSV']);
    await act(async () => buttons[1]!.click());
    expect(onSend).toHaveBeenCalledWith('Descarga el CSV de respuestas de esta semana');
    expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => root?.unmount());
    host?.remove();
    await render(block(METRICS), { disabled: true });
    expect((qa('[data-testid="dapti-metrics-action"]') as HTMLButtonElement[]).every((b) => b.disabled)).toBe(true);
  });
});

const RESPONSES = [
  '```dcb-responses',
  'form_id: "frm_1"',
  'total: "48"',
  'rows:',
  '  - response_id: "r_1"',
  '    name: "Laura Gómez"',
  '    time: "Hoy, 9:42 a. m."',
  '    score: "82"',
  '    q1: "Empresa"',
  '    a1: "Café del Parque"',
  '    q2: "Comentarios"',
  '    a2: "<script>alert(1)</script>"',
  '  - response_id: "r_2"',
  '    name: "Andrés Ruiz"',
  '    time: "Ayer, 6:15 p. m."',
  '    q1: "Empresa"',
  '    a1: "Ruiz Consultores"',
  '```',
].join('\n');

describe('dcb-responses', () => {
  it('draws one row per response, the first open, each answer under its question', async () => {
    await render(block(RESPONSES));
    const rows = qa('[data-testid="dapti-response-row"]') as HTMLDetailsElement[];
    expect(rows.map((r) => r.open)).toEqual([true, false]);
    expect(rows[0]!.querySelector('summary')!.textContent).toContain('Laura Gómez');
    expect(rows[0]!.querySelector('summary')!.textContent).toContain('Hoy, 9:42 a. m. · Café del Parque · <script>alert(1)</script>');
    expect(q('script')).toBeNull();
    // The number is shown, the words are read (a plain span cannot carry a name).
    const pill = rows[0]!.querySelector('[data-testid="dapti-response-score"]')!;
    expect(pill.querySelector('[aria-hidden]')!.textContent).toBe('82');
    expect(pill.querySelector('.sr-only')!.textContent).toBe('Puntaje 82');
    expect(rows[1]!.querySelector('[data-testid="dapti-response-score"]')).toBeNull();
    expect([...rows[0]!.querySelectorAll('dt')].map((d) => d.textContent)).toEqual(['Empresa', 'Comentarios']);
    expect(rows[0]!.querySelector('a')!.getAttribute('href')).toBe('/admin/forms/frm_1/submissions?response=r_1');
    expect(q('[data-testid="dapti-responses-count"]')!.textContent).toBe('2 de 48 respuestas');
    expect(q('[data-testid="dapti-responses-all"]')!.getAttribute('href')).toBe('/admin/forms/frm_1/submissions');
    expect(q('[data-testid="dapti-responses-all"]')!.textContent).toBe('Ver todas en Respuestas');
  });

  it('groups a large total the way the person reads numbers', async () => {
    await render(block(RESPONSES.replace('total: "48"', 'total: "1240"')));
    expect(q('[data-testid="dapti-responses-count"]')!.textContent).toMatch(/1[.,\u00a0\u202f]240/);
  });

  it('says nothing of a total when the card holds every response', async () => {
    await render(block(RESPONSES.replace('total: "48"', 'total: "2"')));
    expect(q('[data-testid="dapti-responses-count"]')).toBeNull();
  });

  it('has the same keys in English', () => {
    expect(Object.keys(en.renders).sort()).toEqual(Object.keys(es.renders).sort());
  });
});
