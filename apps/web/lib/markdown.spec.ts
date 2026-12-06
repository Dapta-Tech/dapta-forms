/**
 * The playbooks' markdown reader: the subset the catalog uses, and the two
 * safety rules (HTML stays text, a link only to the web or this app).
 */
import { describe, expect, it } from 'vitest';
import { PLAYBOOKS, playbookBody } from '@quill/shared/playbooks';
import { inlineText, parseInline, parseMarkdown, safeHref, type Block } from './markdown';

describe('parseMarkdown', () => {
  it('reads headings, paragraphs, rules and quotes', () => {
    expect(parseMarkdown('## Uno\n\nUna línea\nque sigue.\n\n---\n\n> Cita\n> larga')).toEqual([
      { kind: 'heading', level: 2, text: 'Uno' },
      { kind: 'paragraph', text: 'Una línea que sigue.' },
      { kind: 'rule' },
      { kind: 'quote', blocks: [{ kind: 'paragraph', text: 'Cita larga' }] },
    ]);
  });

  it('keeps a single line break inside a paragraph only with breaks on (Dapti), never across blocks', () => {
    const md = 'Una línea\nque sigue.\n\n- uno\n  dos\n\n> Cita\n> larga\n\n| A |\n| --- |\n| x |';
    expect(parseMarkdown(md, { breaks: true })).toEqual([
      { kind: 'paragraph', text: 'Una línea\nque sigue.' },
      { kind: 'list', ordered: false, start: 1, items: [[{ kind: 'paragraph', text: 'uno\ndos' }]] },
      { kind: 'quote', blocks: [{ kind: 'paragraph', text: 'Cita\nlarga' }] },
      { kind: 'table', header: ['A'], rows: [['x']] },
    ]);
    // A lazy continuation of a list item stays in the item, on its own line.
    expect(parseMarkdown('- uno\nsigue', { breaks: true })).toEqual([
      { kind: 'list', ordered: false, start: 1, items: [[{ kind: 'paragraph', text: 'uno\nsigue' }]] },
    ]);
    // The playbooks: joined with a space, as always.
    expect(parseMarkdown(md)[0]).toEqual({ kind: 'paragraph', text: 'Una línea que sigue.' });
  });

  it('reads an ordered list with a nested list and a numbered start', () => {
    const [list] = parseMarkdown('3. Primero:\n   - a\n   - b\n4. Segundo') as [Extract<Block, { kind: 'list' }>];
    expect(list.ordered).toBe(true);
    expect(list.start).toBe(3);
    expect(list.items).toHaveLength(2);
    expect(list.items[0]).toEqual([
      { kind: 'paragraph', text: 'Primero:' },
      {
        kind: 'list',
        ordered: false,
        start: 1,
        items: [[{ kind: 'paragraph', text: 'a' }], [{ kind: 'paragraph', text: 'b' }]],
      },
    ]);
  });

  it('keeps a list going across blank lines between its items', () => {
    const blocks = parseMarkdown('- uno\n\n- dos\n\nDespués');
    expect(blocks.map((b) => b.kind)).toEqual(['list', 'paragraph']);
    expect((blocks[0] as Extract<Block, { kind: 'list' }>).items).toHaveLength(2);
  });

  it('reads fenced blocks verbatim and tables cell by cell', () => {
    expect(parseMarkdown('```\nA:   [x]\n**no**\n```')).toEqual([{ kind: 'code', text: 'A:   [x]\n**no**' }]);
    expect(parseMarkdown('| A | B |\n|---|---|\n| 1 | |\n| x \\| y | 2 |')).toEqual([
      { kind: 'table', header: ['A', 'B'], rows: [['1', ''], ['x | y', '2']] },
    ]);
  });

  it('drops an HTML comment line and leaves any other HTML as the characters it is', () => {
    expect(parseMarkdown('Antes\n\n<!-- muro -->\n\n<script>alert(1)</script>')).toEqual([
      { kind: 'paragraph', text: 'Antes' },
      { kind: 'paragraph', text: '<script>alert(1)</script>' },
    ]);
  });

  describe('inline media markers and other comments', () => {
    const SLUG = 'formularios-que-venden-con-ia';
    const anim = `<!-- anim: ${SLUG}/demo | Claude | ChatGPT crean el form -->`;
    const img = `<!-- img: ${SLUG}/panel | El panel de respuestas -->`;

    it('turns a marker line into a media block, between the text around it', () => {
      expect(parseMarkdown(`Antes\n\n${anim}\n\n${img}\nDespués`)).toEqual([
        { kind: 'paragraph', text: 'Antes' },
        { kind: 'media', media: { kind: 'anim', slug: SLUG, name: 'demo', alt: 'Claude | ChatGPT crean el form' } },
        { kind: 'media', media: { kind: 'img', slug: SLUG, name: 'panel', alt: 'El panel de respuestas' } },
        { kind: 'paragraph', text: 'Después' },
      ]);
    });

    it('ends a paragraph at a marker line', () => {
      expect(parseMarkdown(`Una línea\n${img}\notra`).map((b) => b.kind)).toEqual(['paragraph', 'media', 'paragraph']);
    });

    it('drops a marker that does not parse, like any comment', () => {
      for (const bad of [
        `<!-- anim: ${SLUG}/demo -->`,
        `<!-- anim: ${SLUG}/Demo | Alt -->`,
        `<!-- video: ${SLUG}/demo | Alt -->`,
      ]) {
        const blocks = parseMarkdown(`A\n\n${bad}\n\nB`);
        expect(blocks.map((b) => b.kind), bad).toEqual(['paragraph', 'paragraph']);
        expect(JSON.stringify(blocks), bad).not.toContain('<!--');
      }
      // A comment ends at its first -->, as in a browser (the catalog build refuses this line).
      expect(parseMarkdown(`<!-- img: ${SLUG}/demo | a --> b -->`)).toEqual([{ kind: 'paragraph', text: 'b -->' }]);
    });

    it('drops a comment across lines, keeps the text after its close, and hides an unclosed one to the end', () => {
      expect(parseMarkdown('A\n\n<!-- nota\nde dos\nlíneas -->\n\nB')).toEqual([
        { kind: 'paragraph', text: 'A' },
        { kind: 'paragraph', text: 'B' },
      ]);
      expect(parseMarkdown('<!-- nota --> Sigue el texto')).toEqual([{ kind: 'paragraph', text: 'Sigue el texto' }]);
      expect(parseMarkdown('A\n\n<!-- sin cerrar\nB')).toEqual([{ kind: 'paragraph', text: 'A' }]);
    });

    it('drops a comment inside a line of text, but not inside code', () => {
      expect(inlineText('Uno <!-- nota -->dos')).toBe('Uno dos');
      expect(parseInline('Usa `<!-- muro -->` aquí')).toEqual([
        { kind: 'text', text: 'Usa ' },
        { kind: 'code', text: '<!-- muro -->' },
        { kind: 'text', text: ' aquí' },
      ]);
      expect(parseMarkdown(`\`\`\`\n${anim}\n\`\`\``)).toEqual([{ kind: 'code', text: anim }]);
    });

    it('never makes a block of raw HTML out of anything else', () => {
      const blocks = parseMarkdown(`${anim}\n\n<img src=x onerror=alert(1)>\n\n<video src="/x.webm"></video>`);
      expect(blocks).toEqual([
        { kind: 'media', media: { kind: 'anim', slug: SLUG, name: 'demo', alt: 'Claude | ChatGPT crean el form' } },
        { kind: 'paragraph', text: '<img src=x onerror=alert(1)>' },
        { kind: 'paragraph', text: '<video src="/x.webm"></video>' },
      ]);
    });
  });

  it('reads every playbook of the catalog without losing a word', () => {
    for (const p of PLAYBOOKS) {
      const blocks = parseMarkdown(playbookBody(p));
      const h2 = blocks.filter((b) => b.kind === 'heading' && b.level === 2);
      expect(h2.length, p.slug).toBeGreaterThan(0);
      // The closing section the reader moves into its template panel.
      expect(h2.some((b) => b.kind === 'heading' && b.text === 'Hazlo con dForms'), p.slug).toBe(true);
      expect(JSON.stringify(blocks), p.slug).not.toContain('<!--');
    }
  });
});

describe('parseInline', () => {
  it('reads bold, italics, code and escapes', () => {
    expect(parseInline('**Plantilla, 10 min.** y *ojo* con `lead` \\*no\\*')).toEqual([
      { kind: 'strong', children: [{ kind: 'text', text: 'Plantilla, 10 min.' }] },
      { kind: 'text', text: ' y ' },
      { kind: 'em', children: [{ kind: 'text', text: 'ojo' }] },
      { kind: 'text', text: ' con ' },
      { kind: 'code', text: 'lead' },
      { kind: 'text', text: ' *no*' },
    ]);
  });

  it('draws no image: its alt text stands in for it', () => {
    expect(parseInline('Mira ![el panel](/x.png) aquí')).toEqual([
      { kind: 'text', text: 'Mira ' },
      { kind: 'text', text: 'el panel' },
      { kind: 'text', text: ' aquí' },
    ]);
  });

  it('leaves snake_case and a lone star alone', () => {
    expect(inlineText('utm_source y 5 * 3')).toBe('utm_source y 5 * 3');
  });

  it('links only to the web or to this app; anything else stays text', () => {
    expect(parseInline('[docs](https://example.com/a)')).toEqual([
      { kind: 'link', href: 'https://example.com/a', children: [{ kind: 'text', text: 'docs' }] },
    ]);
    // A refused link leaves its words, and nothing of its target (no stray ")").
    expect(parseInline('[aquí](javascript:alert(1)) fin')).toEqual([
      { kind: 'text', text: 'aquí' },
      { kind: 'text', text: ' fin' },
    ]);
    expect(parseInline('[x](data:text/html,hi)')).toEqual([{ kind: 'text', text: 'x' }]);
    expect(safeHref('/admin/forms')).toBe('/admin/forms');
    expect(safeHref('//evil.example')).toBeNull();
    // Browsers read "/\\host" as another host too.
    expect(safeHref('/\\evil.example')).toBeNull();
    expect(parseInline('[x](/\\evil.example)')).toEqual([{ kind: 'text', text: 'x' }]);
    expect(safeHref('#seccion')).toBe('#seccion');
    expect(safeHref('JaVaScRiPt:alert(1)')).toBeNull();
  });
});

describe('parseInline with autolink (Dapti answers)', () => {
  it('turns a bare https address into a link, without the punctuation that ends the sentence', () => {
    expect(parseInline('Live at https://forms.example.com/acme/p/links.', { autolink: true })).toEqual([
      { kind: 'text', text: 'Live at ' },
      { kind: 'link', href: 'https://forms.example.com/acme/p/links', children: [{ kind: 'text', text: 'https://forms.example.com/acme/p/links' }] },
      { kind: 'text', text: '.' },
    ]);
    expect(parseInline('(see https://example.com/a), then go!', { autolink: true })[1]).toEqual({
      kind: 'link',
      href: 'https://example.com/a',
      children: [{ kind: 'text', text: 'https://example.com/a' }],
    });
    // A parenthesis the address opened stays in it.
    expect(parseInline('https://example.com/wiki/A_(b)', { autolink: true })[0]).toMatchObject({ href: 'https://example.com/wiki/A_(b)' });
  });

  it('autolinks inside bold, and never inside a markdown link or inline code', () => {
    expect(parseInline('**https://example.com/x**', { autolink: true })).toEqual([
      { kind: 'strong', children: [{ kind: 'link', href: 'https://example.com/x', children: [{ kind: 'text', text: 'https://example.com/x' }] }] },
    ]);
    expect(parseInline('[https://example.com/x](https://example.com/y)', { autolink: true })).toEqual([
      { kind: 'link', href: 'https://example.com/y', children: [{ kind: 'text', text: 'https://example.com/x' }] },
    ]);
    expect(parseInline('`https://example.com/x`', { autolink: true })).toEqual([{ kind: 'code', text: 'https://example.com/x' }]);
  });

  it('keeps other schemes and the tail of a longer word as text', () => {
    for (const text of ['javascript:alert(1)', 'http://example.com/a', 'xhttps://example.com', 'data:text/html,hi', 'https://']) {
      expect(parseInline(text, { autolink: true }).every((n) => n.kind === 'text')).toBe(true);
    }
  });

  it('is off by default, so the playbooks render as before', () => {
    expect(parseInline('Live at https://example.com/a.')).toEqual([{ kind: 'text', text: 'Live at https://example.com/a.' }]);
  });
});
