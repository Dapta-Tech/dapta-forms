import { describe, expect, it } from 'vitest';
import { parseInline } from '@/lib/markdown';
import { publicLinkLabel, splitLabel } from './dapti-public-link';
import { standaloneLink } from './dapti-markdown';

const ORIGIN = 'https://forms.example.com';
const FORM = { kind: 'form' as const, slug: 'qa-rr-s8-sim-evento', url: `${ORIGIN}/ab12cd/f/qa-rr-s8-sim-evento` };

const childrenOf = (markdown: string) => {
  const node = parseInline(markdown, { autolink: true })[0]!;
  if (node.kind !== 'link') throw new Error('not a link');
  return node.children;
};

describe('publicLinkLabel', () => {
  it("uses the link's own words when it has them", () => {
    expect(publicLinkLabel(childrenOf(`[the event form](${FORM.url})`), FORM)).toBe('the event form');
    expect(publicLinkLabel(childrenOf(`[**QA-RR** S8](${FORM.url})`), FORM)).toBe('QA-RR S8');
  });

  it('uses the slug when the words are the address, or nothing', () => {
    expect(publicLinkLabel(childrenOf(FORM.url), FORM)).toBe(FORM.slug);
    expect(publicLinkLabel(childrenOf(`[${FORM.url}](${FORM.url})`), FORM)).toBe(FORM.slug);
    expect(publicLinkLabel(childrenOf(`[http://localhost:3000/ab12cd/f/x](${FORM.url})`), FORM)).toBe(FORM.slug);
    expect(publicLinkLabel([], FORM)).toBe(FORM.slug);
    expect(publicLinkLabel([{ kind: 'text', text: '   ' }], FORM)).toBe(FORM.slug);
  });
});

describe('splitLabel', () => {
  it('keeps the last four characters for the line the icons sit on', () => {
    expect(splitLabel('qa-rr-s8-sim-evento')).toEqual(['qa-rr-s8-sim-ev', 'ento']);
    expect(splitLabel('abc')).toEqual(['', 'abc']);
    expect(splitLabel('')).toEqual(['', '']);
  });

  it('never cuts a character made of two code units', () => {
    expect(splitLabel('ab\u{1D4B3}\u{1D4B3}\u{1D4B3}\u{1D4B3}')).toEqual(['ab', '\u{1D4B3}\u{1D4B3}\u{1D4B3}\u{1D4B3}']);
  });
});

describe('standaloneLink', () => {
  it('finds a public link alone in its paragraph, a closing period aside', () => {
    expect(standaloneLink(FORM.url, ORIGIN)).toEqual({ link: FORM, label: FORM.slug });
    expect(standaloneLink(`${FORM.url}.`, ORIGIN)).toEqual({ link: FORM, label: FORM.slug });
    expect(standaloneLink(`  [Open the form](${FORM.url})  `, ORIGIN)).toEqual({ link: FORM, label: 'Open the form' });
  });

  it('is null for a link in a sentence, two links, another host, any other path, or no origin', () => {
    expect(standaloneLink(`Live at ${FORM.url}.`, ORIGIN)).toBeNull();
    expect(standaloneLink(`${FORM.url} ${FORM.url}`, ORIGIN)).toBeNull();
    expect(standaloneLink('https://docs.example.com/ab12cd/f/x', ORIGIN)).toBeNull();
    expect(standaloneLink(`${ORIGIN}/admin/forms`, ORIGIN)).toBeNull();
    expect(standaloneLink(FORM.url, null)).toBeNull();
    // A paragraph keeps its line breaks in the chat: text above the link still makes it a link of the text.
    expect(standaloneLink(`Tu form:\n${FORM.url}`, ORIGIN)).toBeNull();
    expect(standaloneLink(`${FORM.url}\n`, ORIGIN)).toEqual({ link: FORM, label: FORM.slug });
  });
});
