/**
 * The bridge between the description editor (a Tiptap / ProseMirror document)
 * and the stored markdown. The engine owns the format: `parseRichText` reads
 * markdown into blocks and `serializeRichText` writes blocks back, so this file
 * only translates blocks to and from the editor's JSON, and the editor can
 * never store something the public form draws differently.
 */
import {
  helperBlocks,
  isSafeHttpUrl,
  serializeRichText,
  type HelperFormat,
  type RichBlock,
  type RichInline,
} from '@quill/engine';
import { displayImages, storedImageSrc } from '@/lib/dev-loopback-images';

/** The subset of Tiptap's `JSONContent` this bridge reads and writes. */
export interface DocNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
  text?: string;
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
}

type MarkName = 'link' | 'bold' | 'italic' | 'strike' | 'code';
type Marks = Partial<Record<MarkName, string>>;

// ---------------------------------------------------------------------------
// Stored text -> editor document
// ---------------------------------------------------------------------------

/** A description, in either stored format, as the editor's document. */
export function helperToDoc(
  helper: string | null | undefined,
  format: HelperFormat | null | undefined,
): DocNode {
  const content = blocksToNodes(displayImages(helperBlocks(helper, format)));
  return {
    type: 'doc',
    content: content.length ? content : [{ type: 'paragraph' }],
  };
}

function blocksToNodes(blocks: RichBlock[]): DocNode[] {
  return blocks.flatMap((b) => blockToNodes(b));
}

function blockToNodes(b: RichBlock): DocNode[] {
  switch (b.type) {
    case 'paragraph':
      return paragraphNodes(b.children);
    case 'heading':
      return [
        {
          type: 'heading',
          attrs: { level: b.level },
          content: inlineToNodes(b.children, {}).filter(notImage),
        },
      ];
    case 'list':
      return [
        {
          type: b.ordered ? 'orderedList' : 'bulletList',
          ...(b.ordered ? { attrs: { start: b.start } } : {}),
          content: b.items.map((item) => {
            const inner = blocksToNodes(item);
            // A list item opens with a paragraph in the editor's schema.
            if (inner[0]?.type !== 'paragraph') inner.unshift({ type: 'paragraph' });
            return { type: 'listItem', content: inner };
          }),
        },
      ];
    case 'quote': {
      const inner = blocksToNodes(b.children);
      return [
        {
          type: 'blockquote',
          content: inner.length ? inner : [{ type: 'paragraph' }],
        },
      ];
    }
    case 'image':
      return [{ type: 'image', attrs: { src: b.src, alt: b.alt } }];
    case 'divider':
      return [{ type: 'horizontalRule' }];
    default:
      return [];
  }
}

function notImage(n: DocNode): boolean {
  return n.type !== 'image';
}

/** A paragraph; an image inside it becomes a block of its own, in place. */
function paragraphNodes(children: RichInline[]): DocNode[] {
  const out: DocNode[] = [];
  let run: DocNode[] = [];
  const flush = () => {
    if (run.length) out.push({ type: 'paragraph', content: run });
    run = [];
  };
  for (const node of inlineToNodes(children, {})) {
    if (node.type === 'image') {
      flush();
      out.push(node);
    } else run.push(node);
  }
  flush();
  return out.length ? out : [{ type: 'paragraph' }];
}

function inlineToNodes(nodes: RichInline[], marks: Marks): DocNode[] {
  const markList = () =>
    (Object.keys(marks) as MarkName[]).map((type) =>
      type === 'link' ? { type, attrs: { href: marks.link } } : { type },
    );
  return nodes.flatMap((n): DocNode[] => {
    switch (n.type) {
      case 'text':
        return n.text
          ? [
              {
                type: 'text',
                text: n.text,
                ...(Object.keys(marks).length ? { marks: markList() } : {}),
              },
            ]
          : [];
      case 'break':
        return [{ type: 'hardBreak' }];
      case 'code':
        return n.text
          ? inlineToNodes([{ type: 'text', text: n.text }], {
              ...marks,
              code: '1',
            })
          : [];
      case 'strong':
        return inlineToNodes(n.children, { ...marks, bold: '1' });
      case 'em':
        return inlineToNodes(n.children, { ...marks, italic: '1' });
      case 'strike':
        return inlineToNodes(n.children, { ...marks, strike: '1' });
      case 'link':
        return inlineToNodes(n.children, { ...marks, link: n.href });
      case 'image':
        return [{ type: 'image', attrs: { src: n.src, alt: n.alt } }];
      default:
        return [];
    }
  });
}

// ---------------------------------------------------------------------------
// Editor document -> stored markdown
// ---------------------------------------------------------------------------

/** The editor's document as the markdown the description stores. */
export function docToMarkdown(doc: DocNode): string {
  return serializeRichText(nodesToBlocks(doc.content ?? []));
}

function nodesToBlocks(nodes: DocNode[]): RichBlock[] {
  return nodes.flatMap((n): RichBlock[] => {
    switch (n.type) {
      case 'paragraph':
        return [{ type: 'paragraph', children: nodesToInline(n.content ?? []) }];
      case 'heading': {
        const level = Number(n.attrs?.level);
        return [
          {
            type: 'heading',
            level: level === 1 || level === 2 || level === 3 ? level : 2,
            children: nodesToInline(n.content ?? []),
          },
        ];
      }
      case 'bulletList':
      case 'orderedList': {
        const start = Number(n.attrs?.start);
        return [
          {
            type: 'list',
            ordered: n.type === 'orderedList',
            start: Number.isInteger(start) && start >= 0 ? start : 1,
            items: (n.content ?? []).map((item) => nodesToBlocks(item.content ?? [])),
          },
        ];
      }
      case 'blockquote':
        return [{ type: 'quote', children: nodesToBlocks(n.content ?? []) }];
      case 'horizontalRule':
        return [{ type: 'divider' }];
      case 'image': {
        const src = typeof n.attrs?.src === 'string' ? storedImageSrc(n.attrs.src) : '';
        const alt = typeof n.attrs?.alt === 'string' ? n.attrs.alt : '';
        return src && isSafeHttpUrl(src) ? [{ type: 'image', src, alt }] : [];
      }
      default:
        // Anything the format has no word for keeps its text.
        return n.content ? nodesToBlocks(n.content) : [];
    }
  });
}

interface Piece {
  kind: 'text' | 'break';
  text: string;
  marks: Marks;
}

/** Marks wrap outermost first, so a link around bold text stays one link. */
const MARK_ORDER: MarkName[] = ['link', 'code', 'bold', 'italic', 'strike'];

function nodesToInline(nodes: DocNode[]): RichInline[] {
  const pieces: Piece[] = nodes.flatMap((n): Piece[] => {
    if (n.type === 'hardBreak') return [{ kind: 'break', text: '', marks: {} }];
    if (n.type !== 'text' || !n.text) return [];
    const marks: Marks = {};
    for (const mark of n.marks ?? []) {
      if (mark.type === 'link') {
        const href = typeof mark.attrs?.href === 'string' ? mark.attrs.href : '';
        if (href && isSafeHttpUrl(href)) marks.link = href;
      } else if (MARK_ORDER.includes(mark.type as MarkName)) marks[mark.type as MarkName] = '1';
    }
    return [{ kind: 'text', text: n.text, marks }];
  });
  return group(pieces, 0);
}

/** Wrap runs of pieces that share a mark, one mark per level of `MARK_ORDER`. */
function group(pieces: Piece[], level: number): RichInline[] {
  if (level >= MARK_ORDER.length) {
    const out: RichInline[] = [];
    for (const p of pieces) {
      if (p.kind === 'break') out.push({ type: 'break' });
      else {
        const last = out[out.length - 1];
        if (last && last.type === 'text') last.text += p.text;
        else out.push({ type: 'text', text: p.text });
      }
    }
    return out;
  }
  const mark = MARK_ORDER[level]!;
  const out: RichInline[] = [];
  let i = 0;
  while (i < pieces.length) {
    const key = pieces[i]!.marks[mark];
    let j = i;
    while (j < pieces.length && pieces[j]!.marks[mark] === key) j++;
    const run = pieces.slice(i, j);
    if (key == null) out.push(...group(run, level + 1));
    else if (mark === 'code') out.push({ type: 'code', text: run.map((p) => p.text).join('') });
    else {
      const children = group(run, level + 1);
      if (mark === 'link') out.push({ type: 'link', href: key, children });
      else
        out.push({
          type: mark === 'bold' ? 'strong' : mark === 'italic' ? 'em' : 'strike',
          children,
        });
    }
    i = j;
  }
  return out;
}
