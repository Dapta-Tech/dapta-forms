import { describe, expect, it } from 'vitest';
import { parseInline } from '@/lib/markdown';
import { closeStreamingMarks, segmentJoin, separateGlued, withoutJoins } from './answer-text';

describe('segmentJoin', () => {
  it('a paragraph break when the two pieces touch', () => {
    expect(segmentJoin('I will add it to the draft.', 'I added')).toBe('\n\n');
    expect(segmentJoin('Let me check', 'Done')).toBe('\n\n');
  });

  it('nothing when a side already has a space or a line break, or one is empty', () => {
    expect(segmentJoin('draft. ', 'I added')).toBe('');
    expect(segmentJoin('draft.', ' I added')).toBe('');
    expect(segmentJoin('draft.\n', 'I added')).toBe('');
    expect(segmentJoin('', 'I added')).toBe('');
    expect(segmentJoin('draft.', '')).toBe('');
  });
});

describe('withoutJoins', () => {
  it('takes out exactly the breaks it was told of', () => {
    const text = 'One.\n\nTwo.\n\nThree.\n\nFour.';
    expect(withoutJoins(text, [4, 18])).toBe('One.Two.\n\nThree.Four.');
    expect(withoutJoins(text, undefined)).toBe(text);
  });
});

describe('separateGlued', () => {
  it('sets two glued sentences apart as paragraphs (the QA case)', () => {
    expect(separateGlued('I will add it to the draft.I added a Dapta logo.')).toBe('I will add it to the draft.\n\nI added a Dapta logo.');
    expect(separateGlued('Listo.¿Quieres publicarlo?')).toBe('Listo.\n\n¿Quieres publicarlo?');
    expect(separateGlued('Done!Next we style it.')).toBe('Done!\n\nNext we style it.');
  });

  it('inside a list item or a table row, a space (a break would end the list)', () => {
    expect(separateGlued('- Added the logo.Then the color')).toBe('- Added the logo. Then the color');
    expect(separateGlued('| a.Bb | c |')).toBe('| a. Bb | c |');
  });

  it('leaves names, abbreviations, addresses and code alone', () => {
    for (const text of [
      'Built with Node.js and dForms.ai today.',
      'Use e.g.the logo',
      'Made in the U.S.A today.',
      'Open https://acme.co/forms/Lead.Form now',
      'Write to ana@acme.co.Uk',
      'Run `config.Steps` here',
      'See [the form](https://acme.co/a.Bc)',
      'draft.**Next**',
      'Version 2.0.Final',
    ]) {
      expect(separateGlued(text), text).toBe(text);
    }
    expect(separateGlued('```\nfoo.Bar()\n```')).toBe('```\nfoo.Bar()\n```');
  });
});

/** What the parser makes of the last paragraph: no `*` or backtick may be left as text. */
const bare = (text: string) => {
  const walk = (nodes: ReturnType<typeof parseInline>): string =>
    nodes.map((n) => (n.kind === 'text' ? n.text : n.kind === 'code' ? '' : walk(n.children))).join('');
  return walk(parseInline(text));
};

describe('closeStreamingMarks', () => {
  it('closes an open bold, so "**Instant" streams in bold and never shows its asterisks', () => {
    expect(closeStreamingMarks('Your form: **Instant')).toBe('Your form: **Instant**');
    expect(bare(closeStreamingMarks('Your form: **Instant'))).toBe('Your form: Instant');
    expect(closeStreamingMarks('**Instant quote ')).toBe('**Instant quote**');
  });

  it('closes italics and inline code', () => {
    expect(closeStreamingMarks('It is *really')).toBe('It is *really*');
    expect(closeStreamingMarks('Set `primary')).toBe('Set `primary`');
    expect(closeStreamingMarks('the _brand')).toBe('the _brand_');
  });

  it('holds back a mark with nothing after it yet', () => {
    expect(closeStreamingMarks('Your form: **')).toBe('Your form: ');
    expect(closeStreamingMarks('Your form: *')).toBe('Your form: ');
    expect(closeStreamingMarks('Set `')).toBe('Set ');
  });

  it('a link still arriving shows its words only', () => {
    expect(closeStreamingMarks('Open [the form')).toBe('Open the form');
    expect(closeStreamingMarks('Open [the form](https://app.dfo')).toBe('Open the form');
    expect(closeStreamingMarks('Open [**the form')).toBe('Open **the form**');
  });

  it('leaves closed marks, lists, snake_case, math and earlier paragraphs as they are', () => {
    for (const text of [
      'A **bold** word and *one* more.',
      '* first item\n* second',
      'Use primary_color here',
      'It is 2 * 3',
      'See [the form](https://acme.co/f) now',
      'Escaped \\*star',
    ]) {
      expect(closeStreamingMarks(text), text).toBe(text);
    }
    // Only the last paragraph is still growing.
    expect(closeStreamingMarks('**Old\n\nNew **bo')).toBe('**Old\n\nNew **bo**');
  });

  it('never touches a code fence still open', () => {
    expect(closeStreamingMarks('```yaml\nkind: **x')).toBe('```yaml\nkind: **x');
  });
});
