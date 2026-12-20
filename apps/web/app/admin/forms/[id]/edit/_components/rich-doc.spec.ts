/**
 * The editor bridge: a description goes into the editor's document and comes
 * back as the same markdown, and a plain description is converted without any
 * of its characters turning into formatting.
 */
import { describe, expect, it } from 'vitest';
import { helperPlainText, parseRichText } from '@quill/engine';
import { docToMarkdown, helperToDoc, type DocNode } from './rich-doc';

describe('rich-doc', () => {
  const samples = [
    '**Scenario:** the client calls _twice_.',
    '## Heading\n\nText with [a link](https://x.test) and `code`.',
    '- one\n- two\n  - deep\n\n1. first\n2. second',
    '> A quote',
    '![Screen](https://x.test/a.png)\n\nWhat do you do, [firstname]?',
    'Line one\nline two',
    'Before\n\n---\n\nAfter',
    // An upload: shown scheme-relative in the editor, stored on https again.
    '![Shot](http://forms.example.org/img/0b6f1c4e-8d2a-4c1e-9f3b-2a7d5e6c8b90.png)',
  ];
  for (const md of samples) {
    it(`round-trips ${JSON.stringify(md)}`, () => {
      expect(parseRichText(docToMarkdown(helperToDoc(md, 'markdown')))).toEqual(parseRichText(md));
    });
  }

  it('converts a plain description without reading markup in it', () => {
    const plain = '* not a list\n# not a heading\n**not bold** [firstname]';
    const md = docToMarkdown(helperToDoc(plain, 'plain'));
    expect(helperPlainText(md, 'markdown')).toBe(plain);
  });

  it('hoists an inline image out of its paragraph', () => {
    const doc = helperToDoc('Look ![x](https://x.test/a.png) here', 'markdown');
    expect(doc.content?.map((n) => n.type)).toEqual(['paragraph', 'image', 'paragraph']);
  });

  it('merges adjacent text that shares a mark, so bold stays one run', () => {
    const doc: DocNode = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'a', marks: [{ type: 'bold' }] },
            {
              type: 'text',
              text: 'b',
              marks: [{ type: 'bold' }, { type: 'italic' }],
            },
            { type: 'text', text: 'c', marks: [{ type: 'bold' }] },
          ],
        },
      ],
    };
    // Inside a word only `*` delimits emphasis.
    const md = docToMarkdown(doc);
    expect(md).toBe('**a*b*c**');
    expect(parseRichText(md)).toEqual([
      {
        type: 'paragraph',
        children: [
          {
            type: 'strong',
            children: [
              { type: 'text', text: 'a' },
              { type: 'em', children: [{ type: 'text', text: 'b' }] },
              { type: 'text', text: 'c' },
            ],
          },
        ],
      },
    ]);
  });

  it('drops a link or image that is not http(s)', () => {
    const doc: DocNode = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'x',
              marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
            },
          ],
        },
        { type: 'image', attrs: { src: 'data:image/png;base64,AAAA' } },
      ],
    };
    expect(docToMarkdown(doc)).toBe('x');
  });

  it('gives an empty editor one empty paragraph', () => {
    expect(helperToDoc('', 'markdown')).toEqual({
      type: 'doc',
      content: [{ type: 'paragraph' }],
    });
  });
});
