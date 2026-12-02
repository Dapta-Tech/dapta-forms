import type { ReactNode } from 'react';
import { parseInline, parseMarkdown, type Block, type Inline } from '@/lib/markdown';

/**
 * Dapti's markdown in the chat's size. The text is parsed into plain data
 * (`lib/markdown.ts`) and drawn as React elements, so raw HTML in an answer is
 * never interpreted and a link only becomes one when it points at `https:`,
 * `http:` or a path of this app. Hanken Grotesk throughout, code included:
 * the design system has no monospaced face.
 */

function InlineRun({ nodes }: { nodes: Inline[] }): ReactNode {
  return nodes.map((n, i) => {
    switch (n.kind) {
      case 'text':
        return n.text;
      case 'strong':
        return (
          <strong key={i} className="font-semibold text-foreground">
            <InlineRun nodes={n.children} />
          </strong>
        );
      case 'em':
        return (
          <em key={i}>
            <InlineRun nodes={n.children} />
          </em>
        );
      case 'code':
        return (
          <code key={i} className="rounded bg-muted px-1 py-0.5 font-sans text-[0.9em] font-medium text-foreground">
            {n.text}
          </code>
        );
      case 'link': {
        const external = /^https?:/i.test(n.href);
        return (
          <a
            key={i}
            href={n.href}
            className="font-medium text-foreground underline decoration-signal-edge underline-offset-2 hover:decoration-2"
            {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          >
            <InlineRun nodes={n.children} />
          </a>
        );
      }
    }
  });
}

function Text({ text }: { text: string }) {
  return <InlineRun nodes={parseInline(text)} />;
}

function BlockView({ block }: { block: Block }): ReactNode {
  switch (block.kind) {
    case 'heading':
      return <p className="mt-3 font-semibold text-foreground first:mt-0">{<Text text={block.text} />}</p>;
    case 'paragraph':
      return (
        <p className="mt-2 first:mt-0">
          <Text text={block.text} />
        </p>
      );
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag
          start={block.ordered && block.start !== 1 ? block.start : undefined}
          className={`mt-2 flex flex-col gap-1 pl-5 first:mt-0 marker:text-muted-foreground ${
            block.ordered ? 'list-decimal' : 'list-disc'
          }`}
        >
          {block.items.map((item, i) => (
            <li key={i} className="pl-0.5">
              {item.map((b, j) => (
                <BlockView key={j} block={b} />
              ))}
            </li>
          ))}
        </Tag>
      );
    }
    case 'quote':
      return (
        <blockquote className="mt-2 border-l-2 border-signal-edge pl-3 first:mt-0">
          {block.blocks.map((b, i) => (
            <BlockView key={i} block={b} />
          ))}
        </blockquote>
      );
    case 'code':
      return (
        <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-muted/40 p-3 font-sans text-sm first:mt-0">
          {block.text}
        </pre>
      );
    case 'table':
      return (
        <div className="mt-2 overflow-x-auto rounded-lg border border-border first:mt-0">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="bg-muted">
              <tr>
                {block.header.map((h, i) => (
                  <th key={i} scope="col" className="px-3 py-2 font-semibold text-foreground">
                    <Text text={h} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, i) => (
                <tr key={i} className="border-t border-border">
                  {row.map((cell, j) => (
                    <td key={j} className="px-3 py-2 align-top">
                      <Text text={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'rule':
      return <hr className="my-3 border-border" />;
    case 'media':
      // A playbook media marker means nothing in a chat answer.
      return null;
  }
}

export function DaptiMarkdown({ text }: { text: string }) {
  const blocks = parseMarkdown(text);
  return (
    <div className="text-[15px] leading-6 text-foreground/90" data-testid="dapti-markdown">
      {blocks.map((b, i) => (
        <BlockView key={i} block={b} />
      ))}
    </div>
  );
}
