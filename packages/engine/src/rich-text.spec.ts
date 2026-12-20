import { describe, expect, it } from 'vitest';
import {
  escapeMarkdownText,
  helperPlainText,
  interpolate,
  parseRichText,
  plainToMarkdown,
  resolveStepDisplay,
  richTextImages,
  serializeRichText,
  type FormStep,
  type RichBlock,
} from './index';

/** Best of three runs, in ms: one slow run on a busy machine is noise. */
function timeParse(input: string): number {
  let best = Infinity;
  for (let run = 0; run < 3; run++) {
    const t0 = performance.now();
    parseRichText(input);
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}

/**
 * Linear, judged by growth rather than a wall-clock budget, so a slow CI
 * runner cannot fail it: four times the input may take at most about eight
 * times as long (a quadratic parser takes sixteen). The slack absorbs timer
 * noise on inputs that parse in well under a millisecond.
 */
function expectLinear(make: (n: number) => string, n: number): void {
  const small = timeParse(make(n));
  const large = timeParse(make(4 * n));
  expect(large).toBeLessThan(8 * small + 25);
}
describe('parseRichText', () => {
  it('returns no blocks for empty input', () => {
    expect(parseRichText('')).toEqual([]);
    expect(parseRichText('   \n ')).toEqual([]);
    expect(parseRichText(null)).toEqual([]);
  });

  it('splits paragraphs on blank lines and keeps single newlines as breaks', () => {
    expect(parseRichText('One\ntwo\n\nThree')).toEqual([
      {
        type: 'paragraph',
        children: [{ type: 'text', text: 'One' }, { type: 'break' }, { type: 'text', text: 'two' }],
      },
      { type: 'paragraph', children: [{ type: 'text', text: 'Three' }] },
    ]);
  });

  it('reads bold, italic, strike and code', () => {
    const [p] = parseRichText('**b** *i* _u_ ~~s~~ `c`');
    expect(p).toEqual({
      type: 'paragraph',
      children: [
        { type: 'strong', children: [{ type: 'text', text: 'b' }] },
        { type: 'text', text: ' ' },
        { type: 'em', children: [{ type: 'text', text: 'i' }] },
        { type: 'text', text: ' ' },
        { type: 'em', children: [{ type: 'text', text: 'u' }] },
        { type: 'text', text: ' ' },
        { type: 'strike', children: [{ type: 'text', text: 's' }] },
        { type: 'text', text: ' ' },
        { type: 'code', text: 'c' },
      ],
    });
  });

  it('nests emphasis inside bold', () => {
    const [p] = parseRichText('**a *b* c**');
    expect(p).toEqual({
      type: 'paragraph',
      children: [
        {
          type: 'strong',
          children: [
            { type: 'text', text: 'a ' },
            { type: 'em', children: [{ type: 'text', text: 'b' }] },
            { type: 'text', text: ' c' },
          ],
        },
      ],
    });
  });

  it('leaves arithmetic and snake_case alone', () => {
    expect(helperPlainText('2 * 3 * 4 and snake_case_name', 'markdown')).toBe(
      '2 * 3 * 4 and snake_case_name',
    );
    const [p] = parseRichText('2 * 3 * 4');
    expect(p).toEqual({
      type: 'paragraph',
      children: [{ type: 'text', text: '2 * 3 * 4' }],
    });
  });

  it('reads bullet, numbered and nested lists', () => {
    const blocks = parseRichText('- one\n- two\n  - deep\n\n3. three\n4. four');
    expect(blocks).toEqual([
      {
        type: 'list',
        ordered: false,
        start: 1,
        items: [
          [{ type: 'paragraph', children: [{ type: 'text', text: 'one' }] }],
          [
            { type: 'paragraph', children: [{ type: 'text', text: 'two' }] },
            {
              type: 'list',
              ordered: false,
              start: 1,
              items: [
                [
                  {
                    type: 'paragraph',
                    children: [{ type: 'text', text: 'deep' }],
                  },
                ],
              ],
            },
          ],
        ],
      },
      {
        type: 'list',
        ordered: true,
        start: 3,
        items: [
          [{ type: 'paragraph', children: [{ type: 'text', text: 'three' }] }],
          [{ type: 'paragraph', children: [{ type: 'text', text: 'four' }] }],
        ],
      },
    ]);
  });

  it('reads headings, quotes and dividers', () => {
    expect(parseRichText('## Scenario\n> quoted\n---')).toEqual([
      {
        type: 'heading',
        level: 2,
        children: [{ type: 'text', text: 'Scenario' }],
      },
      {
        type: 'quote',
        children: [{ type: 'paragraph', children: [{ type: 'text', text: 'quoted' }] }],
      },
      { type: 'divider' },
    ]);
  });

  it('reads an image on its own line as a block, and https only', () => {
    expect(parseRichText('![Screen](https://x.test/a.png)')).toEqual([
      { type: 'image', src: 'https://x.test/a.png', alt: 'Screen' },
    ]);
    // http is upgraded, a script URL stays text.
    expect(richTextImages('![a](http://x.test/a.png)')).toEqual([
      { src: 'https://x.test/a.png', alt: 'a' },
    ]);
    expect(richTextImages('![a](javascript:alert(1))')).toEqual([]);
    expect(richTextImages('![a](data:image/png;base64,AAAA)')).toEqual([]);
  });

  it('keeps only http(s) links', () => {
    const [ok] = parseRichText('[site](https://x.test)');
    expect(ok).toEqual({
      type: 'paragraph',
      children: [
        {
          type: 'link',
          href: 'https://x.test',
          children: [{ type: 'text', text: 'site' }],
        },
      ],
    });
    expect(helperPlainText('[x](javascript:alert(1))', 'markdown')).toBe(
      '[x](javascript:alert(1))',
    );
  });

  it('never renders HTML', () => {
    expect(helperPlainText('<img src=x onerror=alert(1)>', 'markdown')).toBe(
      '<img src=x onerror=alert(1)>',
    );
  });

  it('stays fast on pathological input', () => {
    const t0 = Date.now();
    parseRichText(
      '*'.repeat(20000) + '_a'.repeat(5000) + '['.repeat(5000) + ' '.repeat(5000) + 'x',
    );
    parseRichText('- '.repeat(5000));
    expect(Date.now() - t0).toBeLessThan(1500);
  });
});

describe('escapeMarkdownText', () => {
  it('round-trips plain text through the parser', () => {
    const samples = [
      '**not bold** and *not em*',
      '# not a heading',
      '- not a list',
      '1. not a list',
      '> not a quote',
      '---',
      '[not](https://a.link)',
      '![not](https://an.image/x.png)',
      'back\\slash',
      'Hi [firstname]',
    ];
    for (const s of samples) expect(helperPlainText(plainToMarkdown(s), 'markdown')).toBe(s);
  });

  it('leaves recall tokens usable', () => {
    expect(escapeMarkdownText('Hi [firstname]')).toBe('Hi [firstname]');
  });
});

describe('markdown interpolation', () => {
  const step = (helper: string): FormStep => ({
    key: 'q',
    type: 'message',
    helper,
    helperFormat: 'markdown',
  });

  it('escapes recalled answers so they cannot format the screen', () => {
    const out = resolveStepDisplay(step('Hi **[firstname]**'), {
      firstname: '![x](https://evil.test/p.png)',
    });
    expect(richTextImages(out.helper)).toEqual([]);
    expect(helperPlainText(out.helper, 'markdown')).toBe('Hi ![x](https://evil.test/p.png)');
  });

  it('never reads a link text as a token', () => {
    const out = resolveStepDisplay(step('See [here](https://x.test)'), {});
    expect(out.helper).toBe('See [here](https://x.test)');
    // The plain path keeps its historical behavior.
    expect(interpolate('See [here]', {})).toBe('See');
  });

  it('keeps list indentation when a token resolves empty', () => {
    const out = resolveStepDisplay(step('[firstname] list:\n- a\n  - b'), {});
    expect(out.helper).toBe('List:\n- a\n  - b');
  });

  it('leaves a plain description as it always was', () => {
    const plain: FormStep = {
      key: 'q',
      type: 'message',
      helper: 'Hi **[firstname]**',
    };
    expect(resolveStepDisplay(plain, { firstname: 'Ana' }).helper).toBe('Hi **Ana**');
  });
});

describe('serializeRichText', () => {
  const roundTrips = [
    'Plain paragraph',
    'One\ntwo\n\nThree',
    '**bold** and _italic_ and ~~gone~~ and `code`',
    '**_both_**',
    '_**both**_',
    'in*side*word',
    '## Scenario\n\nYou are on **call**.',
    '- one\n- two\n  - deep\n- three',
    '1. first\n2. second\n   1. inner',
    '5. five\n6. six',
    '> quoted **text**\n> - and a list',
    'Before\n\n---\n\nAfter',
    '![Screen](https://x.test/a.png)',
    'See [the docs](https://x.test/a?b=c) now',
    'Hi [firstname], welcome',
    '- item\n\n  second paragraph\n- next',
  ];
  for (const md of roundTrips) {
    it(`round-trips ${JSON.stringify(md)}`, () => {
      const blocks = parseRichText(md);
      expect(parseRichText(serializeRichText(blocks))).toEqual(blocks);
    });
  }

  it('escapes text that would read as markup', () => {
    const blocks: RichBlock[] = [
      {
        type: 'paragraph',
        children: [{ type: 'text', text: '- not a list *nor em* [x](https://y.z)' }],
      },
      {
        type: 'paragraph',
        children: [
          { type: 'text', text: 'a' },
          { type: 'break' },
          { type: 'text', text: '# no heading' },
        ],
      },
    ];
    expect(parseRichText(serializeRichText(blocks))).toEqual(blocks);
  });

  it('moves spaces outside emphasis so it still parses', () => {
    const blocks: RichBlock[] = [
      {
        type: 'paragraph',
        children: [
          { type: 'text', text: 'a' },
          { type: 'strong', children: [{ type: 'text', text: ' b ' }] },
          { type: 'text', text: 'c' },
        ],
      },
    ];
    expect(serializeRichText(blocks)).toBe('a **b** c');
  });

  it('encodes spaces and parentheses in URLs', () => {
    const md = serializeRichText([{ type: 'image', src: 'https://x.test/a (1).png', alt: 'a]b' }]);
    expect(richTextImages(md)).toEqual([{ src: 'https://x.test/a%20%281%29.png', alt: 'a]b' }]);
  });
});

describe('review fixes', () => {
  const md = (helper: string): FormStep => ({
    key: 'q',
    type: 'message',
    helper,
    helperFormat: 'markdown',
  });

  it('a recalled answer cannot complete a link after the author text', () => {
    const out = interpolate(
      'See [our offer][pick] today',
      { pick: '(https://evil.example/login)' },
      { markdown: true },
    );
    const blocks = parseRichText(out);
    expect(JSON.stringify(blocks)).not.toContain('"link"');
    expect(helperPlainText(out, 'markdown')).toBe(
      'See [our offer](https://evil.example/login) today',
    );
  });

  it('a recalled answer with brackets, parentheses or a leading marker stays text', () => {
    for (const answer of [
      '[x](https://a.b)',
      '![x](https://a.b/c.png)',
      '- item',
      '1. one',
      '# h',
      ')(',
    ]) {
      const out = resolveStepDisplay(md('A: [ans]'), { ans: answer });
      expect(helperPlainText(out.helper, 'markdown')).toBe(`A: ${answer}`);
    }
  });

  it('stays linear on the reviewed pathological inputs', () => {
    const inputs: Array<(n: number) => string> = [
      (n) => '['.repeat(n),
      (n) => '!['.repeat(n / 2),
      (n) => '- a' + '\n'.repeat(n) + '  b',
      (n) =>
        Array.from({ length: 8 }, (_, d) => `${'  '.repeat(d)}- x`).join('\n') +
        '\n'.repeat(n) +
        'y',
      (n) => '`' + 'a`'.repeat(n / 2),
      (n) => '[a](b c '.repeat(n / 8),
    ];
    for (const make of inputs) expectLinear(make, 10000);
  });

  it('escapes indented text that would start a block', () => {
    for (const line of ['  - x', ' # x', ' > x', '  1. x', '  ---']) {
      const blocks: RichBlock[] = [
        {
          type: 'paragraph',
          children: [{ type: 'text', text: 'a' }, { type: 'break' }, { type: 'text', text: line }],
        },
      ];
      expect(parseRichText(serializeRichText(blocks))).toEqual([
        {
          type: 'paragraph',
          children: [
            { type: 'text', text: 'a' },
            { type: 'break' },
            { type: 'text', text: line.trimStart() },
          ],
        },
      ]);
    }
  });

  it('drops emphasis and list markers around a token that resolved empty', () => {
    expect(resolveStepDisplay(md('Welcome **[firstname]**!'), {}).helper).toBe('Welcome!');
    expect(resolveStepDisplay(md('- [role]\n- second'), {}).helper).toBe('- second');
  });

  it('keeps a code span in a link stable across saves', () => {
    const blocks: RichBlock[] = [
      {
        type: 'paragraph',
        children: [
          { type: 'link', href: 'https://x.test', children: [{ type: 'code', text: 'w]w' }] },
        ],
      },
    ];
    const once = serializeRichText(blocks);
    const twice = serializeRichText(parseRichText(once));
    expect(twice).toBe(once);
    expect(helperPlainText(once, 'markdown')).toBe('w]w');
  });

  it('shows a recalled answer inside a code span as typed', () => {
    const out = resolveStepDisplay(md('Use `[code]` here'), { code: 'a*b' });
    expect(parseRichText(out.helper)).toEqual([
      {
        type: 'paragraph',
        children: [
          { type: 'text', text: 'Use ' },
          { type: 'code', text: 'a*b' },
          { type: 'text', text: ' here' },
        ],
      },
    ]);
  });
});

describe('renameStepKey on a markdown description', () => {
  it('renames tokens but never a link text', async () => {
    const { renameStepKey } = await import('./index');
    const config = {
      version: 1 as const,
      steps: [
        { key: 'here', type: 'text' as const, question: 'Q' },
        {
          key: 'm',
          type: 'message' as const,
          helper: 'Hi [here], see [here](https://x.test)',
          helperFormat: 'markdown' as const,
        },
      ],
    };
    const next = renameStepKey(config as never, 'here', 'there') as typeof config;
    expect(next.steps[1]!.helper).toBe('Hi [there], see [here](https://x.test)');
  });
});

describe('isRichDocument', () => {
  it('is false for one paragraph and true for any structure', async () => {
    const { isRichDocument } = await import('./index');
    expect(isRichDocument('One line with **bold**')).toBe(false);
    expect(isRichDocument('One\n\nTwo')).toBe(true);
    expect(isRichDocument('- a list')).toBe(true);
    expect(isRichDocument('> a quote')).toBe(true);
    expect(isRichDocument('![x](https://x.test/a.png)')).toBe(true);
    expect(isRichDocument('')).toBe(false);
  });
});

describe('second review fixes', () => {
  it('upgrades every http image, a loopback host included', () => {
    expect(richTextImages('![a](http://localhost:3200/q1.jpg)')[0]!.src).toBe(
      'https://localhost:3200/q1.jpg',
    );
    expect(richTextImages('![a](http://127.0.0.1:8080/x.png)')[0]!.src).toBe(
      'https://127.0.0.1:8080/x.png',
    );
  });

  it('stays linear on runs of links whose URL never closes', () => {
    for (const unit of ['[a](', '[a](b', '[a](b c']) {
      expectLinear((n) => unit.repeat(n), 8000);
    }
  });

  it('keeps an escaped backtick from a recalled answer inside the code span', () => {
    const out = resolveStepDisplay(
      { key: 'q', type: 'message', helper: 'Use `[a]` then **b**', helperFormat: 'markdown' },
      { a: 'b`c' },
    );
    expect(parseRichText(out.helper)).toEqual([
      {
        type: 'paragraph',
        children: [
          { type: 'text', text: 'Use ' },
          { type: 'code', text: 'b`c' },
          { type: 'text', text: ' then ' },
          { type: 'strong', children: [{ type: 'text', text: 'b' }] },
        ],
      },
    ]);
  });

  it('drops a bold italic pair around a token that resolved empty', () => {
    expect(
      resolveStepDisplay(
        { key: 'q', type: 'message', helper: 'Hi ***[a]***!', helperFormat: 'markdown' },
        {},
      ).helper,
    ).toBe('Hi!');
  });
});
