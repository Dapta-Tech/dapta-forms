/**
 * The Dapta card marker of a playbook body: the grammar the renderers read
 * (`parsePlaybookDaptaMarker`) and the check the catalog build runs
 * (`readDaptaMarker` in scripts/playbooks.mjs) agree on every line, and the
 * shipped playbooks present Dapta the way the cards expect.
 */
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain ESM script with no type declarations.
import { DAPTA_PRODUCTS, parsePlaybook, readDaptaMarker } from '../scripts/playbooks.mjs';
import { PLAYBOOK_DAPTA_PRODUCTS, parsePlaybookDaptaMarker } from './playbook-dapta';
import { PLAYBOOK_CATALOG, playbookBody, playbookOutline } from './playbooks';

const build = (line: string) => readDaptaMarker('content/playbooks/x.md', 7, line);

describe('the two readers of the marker', () => {
  it('know the same products', () => {
    expect(DAPTA_PRODUCTS).toEqual([...PLAYBOOK_DAPTA_PRODUCTS]);
  });

  it.each([
    ['<!-- dapta: whatsapp | Prueba tus agentes -->', 'whatsapp', 'Prueba tus agentes'],
    ['<!--dapta:flows|Uno | dos-->  ', 'flows', 'Uno | dos'],
  ])('read %s', (line, product, text) => {
    expect(parsePlaybookDaptaMarker(line)).toEqual({ product, text });
    expect(build(line)).toEqual({ kind: 'dapta', product, text });
  });

  it.each([
    ['no text', '<!-- dapta: voice -->', /needs a text/],
    ['an empty text', '<!-- dapta: voice |  -->', /needs a text/],
    ['an unknown product', '<!-- dapta: crm | Texto -->', /names the product crm/],
    ['no product', '<!-- dapta: | Texto -->', /names the product \(none\)/],
    ['a text that closes the comment early', '<!-- dapta: voice | a --> b -->', /cannot hold/],
    ['a missing close', '<!-- dapta: voice | Texto', /malformed marker/],
    ['a marker inside a paragraph', 'Hola <!-- dapta: voice | Texto -->', /line of its own/],
  ])('refuse %s', (_label, line, message) => {
    expect(parsePlaybookDaptaMarker(line)).toBeNull();
    expect(() => build(line)).toThrow(message);
  });

  it('is checked with the rest of the body, with its line', () => {
    const front = ['slug: demo', 'category: ventas', 'title: T', 'summary: S', 'publishedAt: 2026-12-01', 'template: T'].join('\n');
    expect(() => parsePlaybook('content/playbooks/es/demo.md', `---\n${front}\n---\nIntro.\n<!-- muro -->\n<!-- dapta: crm | T -->\n`)).toThrow(/demo\.md:11: dapta marker/);
  });
});

describe('the shipped playbooks', () => {
  const all = Object.values(PLAYBOOK_CATALOG).flat();

  it('never name Dapta in a heading', () => {
    for (const p of all) expect(playbookOutline(p).filter((h) => /dapta/i.test(h)), `${p.locale}/${p.slug}`).toEqual([]);
  });

  it('close every section that presents a Dapta product with its card', () => {
    for (const locale of ['es', 'en'] as const) {
      const p = PLAYBOOK_CATALOG[locale].find((x) => x.slug === 'vender-en-autopiloto-con-ia')!;
      const sections = playbookBody(p).split(/^(?=## )/m).filter((s) => /^## 0[2-5] /.test(s));
      const cards = sections.map((s) => s.trim().split('\n').at(-1)!).map((line) => parsePlaybookDaptaMarker(line)?.product);
      expect(cards, locale).toEqual([...PLAYBOOK_DAPTA_PRODUCTS]);
    }
  });
});
