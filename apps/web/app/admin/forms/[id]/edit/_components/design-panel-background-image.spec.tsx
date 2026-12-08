// @vitest-environment happy-dom
/**
 * A background image as an agent writes it over the MCP (update_form with
 * branding.backgroundStyle "image", backgroundImage and backgroundOverlay):
 * the builder's Design tab shows the URL and the overlay in their fields, and
 * the public form's design props paint it. Config written by an API must be
 * visible and editable in the UI.
 *
 * The live preview is stubbed: it is an iframe with its own document, and
 * what it renders is pinned in the public renderer's specs.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormBranding, FormConfig, FormLayout } from '@quill/engine';
import { getMessages } from '@quill/shared';

// `next/font/google` resolves at build time and has no runtime in vitest.
vi.mock('next/font/google', () => {
  const font = () => ({ className: 'font', variable: '--font', style: { fontFamily: 'font' } });
  return {
    DM_Sans: font,
    Figtree: font,
    Fraunces: font,
    Hanken_Grotesk: font,
    JetBrains_Mono: font,
    Inter: font,
    Manrope: font,
    Playfair_Display: font,
    Poppins: font,
    Space_Grotesk: font,
    Work_Sans: font,
  };
});
vi.mock('./preview-frame', () => ({ PreviewFrame: () => null }));

import { formDesignProps } from '@/lib/form-design';
import { DesignPanel } from './design-panel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const m = getMessages('es').admin.editor;
const d = m.design;

let root: Root | undefined;
let host: HTMLDivElement | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
});

async function mount(layout: FormLayout, branding: FormBranding = {}) {
  const onBrandingChange = vi.fn();
  const config = {
    version: 1,
    layout,
    steps: [{ key: 'email', type: 'email', question: 'Email?' }],
    branding,
  } as unknown as FormConfig;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <DesignPanel
        config={config}
        name="Clinic contact"
        publicPath="/acme/f/contact"
        locale="es"
        layout={layout}
        onTitleChange={() => {}}
        onLanguageChange={() => {}}
        onLabelsChange={() => {}}
        onLayoutChange={() => {}}
        hasReveal={false}
        onEndRevealChange={() => {}}
        onCoverChange={() => {}}
        onBrandingChange={onBrandingChange}
        m={m}
      />,
    ),
  );
  return { onBrandingChange };
}

/** The branding exactly as update_form stores it from an agent. */
const FROM_MCP: FormBranding = {
  primaryColor: '#7c3aed',
  backgroundStyle: 'image',
  backgroundImage: 'https://images.example/office.jpg',
  backgroundOverlay: 40,
};

const inputs = () => [...host!.querySelectorAll<HTMLInputElement>('input')];

describe('a background image written over the MCP', () => {
  it('shows its URL and overlay in the Design tab, where a person can edit them', async () => {
    const { onBrandingChange } = await mount('slides', FROM_MCP);
    expect(host!.textContent).toContain(d.backgroundImage);
    const url = inputs().find((i) => i.value === FROM_MCP.backgroundImage);
    expect(url).toBeDefined();
    expect(inputs().some((i) => i.value === '40')).toBe(true);
    // Editable: typing a new URL writes it back to the branding.
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(url!, 'https://images.example/new.jpg');
      url!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(onBrandingChange).toHaveBeenCalledWith(expect.objectContaining({ backgroundImage: 'https://images.example/new.jpg' }));
  });

  it('hides the image fields when the style is not image', async () => {
    await mount('slides', { ...FROM_MCP, backgroundStyle: 'solid' });
    expect(inputs().some((i) => i.value === FROM_MCP.backgroundImage)).toBe(false);
  });

  it('is painted by the public form: the image and its overlay reach the CSS variables', () => {
    const props = formDesignProps(FROM_MCP);
    const vars = props.style as Record<string, string>;
    expect(vars['--pf-bg-image']).toBe('url("https://images.example/office.jpg")');
    expect(vars['--pf-bg-overlay']).toBe('40%');
    expect(props.attrs['data-pf-bg']).toBe('image');
  });

  it('paints no image when the style is not image, as the editor shows', () => {
    const vars = formDesignProps({ ...FROM_MCP, backgroundStyle: 'solid' }).style as Record<string, string>;
    expect(vars['--pf-bg-image']).toBeUndefined();
  });
});

describe('a background image with an http link (https only)', () => {
  const HTTP: FormBranding = { ...FROM_MCP, backgroundImage: 'http://images.example/office.jpg' };
  const httpsNote = () => host!.querySelector('[data-testid="background-image-https"]');

  it('keeps the link as typed and says it will be used as https', async () => {
    await mount('slides', HTTP);
    expect(inputs().some((i) => i.value === HTTP.backgroundImage)).toBe(true);
    expect(httpsNote()?.textContent).toContain('https://images.example/office.jpg');
    expect(host!.querySelector('[role="alert"]')).toBeNull();
  });

  it('says nothing for an https link', async () => {
    await mount('slides', FROM_MCP);
    expect(httpsNote()).toBeNull();
  });

  it('is painted over https by the public form, as the editor promised', () => {
    const vars = formDesignProps(HTTP).style as Record<string, string>;
    expect(vars['--pf-bg-image']).toBe('url("https://images.example/office.jpg")');
  });
});
