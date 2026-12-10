/**
 * The website branding tool and a form's background image, over the real app
 * and the official MCP client: the tool reaches the route's own handler with
 * a key, its answer goes straight into update_brand_kit, the fetch guard
 * refuses a local address through the whole stack, and a background image
 * written by update_form is stored and resolves for the public renderer.
 *
 * The site is a fixture page (the controller's fetcher is swapped); only the
 * refusals run the real fetcher, and they never leave the machine.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveDesign } from '@quill/engine';
import { sql } from '@quill/db';
import { BrandingController } from './branding.controller';
import { bootHarness, errorText, structured, type Harness } from './mcp-harness';
import { safeFetch, type WebsiteFetcher } from './website-fetch';

const SITE = `<!doctype html><html><head><title>Orbit Labs</title>
<meta name="theme-color" content="#7c3aed">
<style>body{background:#ffffff;color:#18181b;font-family:"DM Sans",sans-serif}.btn{background:#7c3aed}</style>
</head><body><header><img class="site-logo" src="/brand/orbit.svg" alt="Orbit Labs"></header></body></html>`;

const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h10v10z"/></svg>';

/** The page, and its logo (the reader checks the logo loads before suggesting it). */
const fixture: WebsiteFetcher = async (url) => ({
  url,
  status: 200,
  contentType: url.endsWith('.svg') ? 'image/svg+xml' : 'text/html',
  charset: 'utf-8',
  truncated: false,
  body: Buffer.from(url.endsWith('.svg') ? LOGO : SITE),
});

let h: Harness;
beforeAll(async () => {
  h = await bootHarness();
});
afterAll(async () => {
  await h.close();
});

describe('get_website_branding over the real handlers', () => {
  it('reads the site for a member, and its suggestion is a brand kit an owner can save as is', async () => {
    const branding = h.app.get(BrandingController);
    branding.websiteFetch = fixture;
    try {
      const member = await h.connect((await h.key('member')).key);
      const read = structured<{ url: string; suggested: Record<string, string>; logos: Array<{ url: string; source: string }> }>(
        await member.callTool({ name: 'get_website_branding', arguments: { url: 'orbit.example' } }),
      );
      expect(read.url).toBe('https://orbit.example/');
      expect(read.logos[0]).toMatchObject({ url: 'https://orbit.example/brand/orbit.svg', source: 'header_img' });
      expect(read.suggested).toEqual({
        logo: 'https://orbit.example/brand/orbit.svg',
        primaryColor: '#7c3aed',
        background: '#ffffff',
        foreground: '#18181b',
        fontFamily: 'dm-sans',
      });

      const owner = await h.connect((await h.key()).key);
      const saved = structured<{ kit: Record<string, unknown> }>(
        await owner.callTool({ name: 'update_brand_kit', arguments: { kit: read.suggested } }),
      );
      expect(saved.kit).toMatchObject(read.suggested);
    } finally {
      branding.websiteFetch = safeFetch;
    }
  });

  it('refuses a local address through the whole stack, with the real fetcher', async () => {
    const c = await h.connect((await h.key()).key);
    for (const url of ['http://127.0.0.1/', 'http://localhost/', 'http://[::ffff:127.0.0.1]/', 'http://169.254.169.254/latest/meta-data/']) {
      expect(errorText(await c.callTool({ name: 'get_website_branding', arguments: { url } })), url).toMatch(/^URL_NOT_ALLOWED/);
    }
    expect(errorText(await c.callTool({ name: 'get_website_branding', arguments: { url: 'https://example.com:8443/' } }))).toMatch(
      /^URL_NOT_ALLOWED/,
    );
  });
});

describe('a background image written over the MCP', () => {
  it('is stored on the form as sent and resolves as the image the public form paints', async () => {
    const c = await h.connect((await h.key()).key);
    const read = structured<{ config: Record<string, unknown> & { branding?: Record<string, unknown> }; updated_at: number }>(
      await c.callTool({ name: 'get_form', arguments: { form_id: h.formId } }),
    );
    const image = 'https://images.example/office.jpg';
    const config = { ...read.config, branding: { ...(read.config.branding ?? {}), backgroundStyle: 'image', backgroundImage: image, backgroundOverlay: 40 } };
    const draft = structured<{ form: { updated_at: number }; warnings?: string[] }>(
      await c.callTool({ name: 'update_form', arguments: { form_id: h.formId, config, expected_updated_at: read.updated_at } }),
    );
    expect(draft.warnings ?? []).toEqual([]);
    structured(await c.callTool({ name: 'publish_form', arguments: { form_id: h.formId, expected_updated_at: draft.form.updated_at } }));

    const row = await h.db.get<{ config: string }>(sql`SELECT config FROM form WHERE id = ${h.formId}`);
    const live = JSON.parse(row!.config) as { branding: Record<string, unknown> };
    expect(live.branding).toMatchObject({ backgroundStyle: 'image', backgroundImage: image, backgroundOverlay: 40 });
    // What the public renderer (and the editor's preview) reads from it.
    const design = resolveDesign(live.branding);
    expect(design.backgroundStyle).toBe('image');
    expect(design.backgroundImage).toBe(image);
    expect(design.backgroundOverlay).toBe(40);
  });

  it('warns when the image is sent without the image style, which would not show it', async () => {
    const c = await h.connect((await h.key()).key);
    const read = structured<{ config: Record<string, unknown> & { branding?: Record<string, unknown> }; updated_at: number }>(
      await c.callTool({ name: 'get_form', arguments: { form_id: h.formId } }),
    );
    const config = { ...read.config, branding: { ...(read.config.branding ?? {}), backgroundStyle: 'solid', backgroundImage: 'https://images.example/a.jpg' } };
    const out = structured<{ warnings?: string[] }>(
      await c.callTool({ name: 'update_form', arguments: { form_id: h.formId, config, expected_updated_at: read.updated_at } }),
    );
    expect(out.warnings?.join(' ')).toMatch(/backgroundStyle is not "image"/);
  });

  it('refuses an image URL the design panel would refuse, and saves nothing', async () => {
    const c = await h.connect((await h.key()).key);
    const read = structured<{ config: Record<string, unknown> & { branding?: Record<string, unknown> }; updated_at: number }>(
      await c.callTool({ name: 'get_form', arguments: { form_id: h.formId } }),
    );
    const before = await h.db.get<{ draft_config: string | null }>(sql`SELECT draft_config FROM form WHERE id = ${h.formId}`);
    const config = { ...read.config, branding: { ...(read.config.branding ?? {}), backgroundStyle: 'image', backgroundImage: 'javascript:alert(1)' } };
    const res = await c.callTool({ name: 'update_form', arguments: { form_id: h.formId, config, expected_updated_at: read.updated_at } });
    expect(res.isError).toBe(true);
    const after = await h.db.get<{ draft_config: string | null }>(sql`SELECT draft_config FROM form WHERE id = ${h.formId}`);
    expect(after?.draft_config ?? null).toBe(before?.draft_config ?? null);
  });
});
