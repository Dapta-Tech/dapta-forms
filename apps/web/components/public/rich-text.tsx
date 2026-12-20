'use client';

import { Fragment, useRef, useState, type ReactNode } from 'react';
import {
  isRichDocument,
  parseRichText,
  type FormStep,
  type RichBlock,
  type RichInline,
} from '@quill/engine';
import { devLoopbackImages } from '@/lib/dev-loopback-images';
import { cn } from '@/lib/cn';

/**
 * A markdown description, drawn as React elements from the engine's tree
 * (`parseRichText`). Nothing here sets HTML: every node is a known element and
 * every URL already passed the engine's http(s) check, so no description can
 * put a script, a style or an unexpected element on a public page.
 *
 * An image opens full size in a dialog on click, because a screenshot that is
 * legible on a laptop is often not on a phone.
 */
export function RichText({
  source,
  className,
  testId,
  zoomLabel,
}: {
  source: string;
  className?: string;
  testId?: string;
  /** Accessible name of an image's zoom button when the image has no alt text. */
  zoomLabel?: string;
}) {
  const blocks = devLoopbackImages(parseRichText(source));
  const [zoomed, setZoomed] = useState<{ src: string; alt: string } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  if (blocks.length === 0) return null;

  const open = (img: { src: string; alt: string }) => {
    setZoomed(img);
    // The dialog renders with the state; open it on the next frame.
    requestAnimationFrame(() => dialogRef.current?.showModal?.());
  };

  return (
    <div
      className={cn('pf-rich', isRichDocument(source) && 'pf-rich--doc', className)}
      data-testid={testId}
    >
      {renderBlocks(blocks, open, zoomLabel)}
      {zoomed ? (
        <dialog
          ref={dialogRef}
          className="pf-rich__zoom"
          onClose={() => setZoomed(null)}
          onClick={() => dialogRef.current?.close()}
        >
          {/* An author's image on any host: a plain img, not next/image. */}
          <img src={zoomed.src} alt={zoomed.alt} referrerPolicy="no-referrer" />
        </dialog>
      ) : null}
    </div>
  );
}

/**
 * A step's description, in its format: markdown through `RichText`, plain text
 * exactly as it was always drawn (one element, the text as written).
 */
export function StepDescription({
  step,
  className,
  plainAs: PlainTag = 'p',
  zoomLabel,
}: {
  step: Pick<FormStep, 'helper' | 'helperFormat'>;
  className: string;
  plainAs?: 'p' | 'div';
  zoomLabel?: string;
}) {
  const helper = step.helper;
  if (typeof helper !== 'string' || !helper.trim()) return null;
  if (step.helperFormat === 'markdown')
    return <RichText source={helper} className={className} zoomLabel={zoomLabel} />;
  return <PlainTag className={className}>{helper}</PlainTag>;
}

type Zoom = (img: { src: string; alt: string }) => void;
type Label = string | undefined;

function renderBlocks(blocks: RichBlock[], zoom: Zoom, label: Label): ReactNode {
  return blocks.map((block, i) => {
    switch (block.type) {
      case 'paragraph':
        return <p key={i}>{renderInline(block.children, zoom, label)}</p>;
      case 'heading': {
        const Tag = block.level === 1 ? 'h3' : block.level === 2 ? 'h4' : 'h5';
        return (
          <Tag key={i} className={`pf-rich__h pf-rich__h${block.level}`}>
            {renderInline(block.children, zoom, label)}
          </Tag>
        );
      }
      case 'list': {
        const items = block.items.map((item, n) => (
          <li key={n}>{renderBlocks(item, zoom, label)}</li>
        ));
        return block.ordered ? (
          <ol key={i} start={block.start === 1 ? undefined : block.start}>
            {items}
          </ol>
        ) : (
          <ul key={i}>{items}</ul>
        );
      }
      case 'quote':
        return <blockquote key={i}>{renderBlocks(block.children, zoom, label)}</blockquote>;
      case 'image':
        return (
          <RichImage key={i} src={block.src} alt={block.alt} zoom={zoom} label={label} block />
        );
      case 'divider':
        return <hr key={i} />;
      default:
        return null;
    }
  });
}

/**
 * Inline nodes. `inLink`: inside a link, where an image is drawn as a plain
 * image (a zoom button inside a link is invalid, and one click would do both).
 */
function renderInline(nodes: RichInline[], zoom: Zoom, label: Label, inLink = false): ReactNode {
  const inner = (children: RichInline[]) => renderInline(children, zoom, label, inLink);
  return nodes.map((node, i) => {
    switch (node.type) {
      case 'text':
        return <Fragment key={i}>{node.text}</Fragment>;
      case 'break':
        return <br key={i} />;
      case 'strong':
        return <strong key={i}>{inner(node.children)}</strong>;
      case 'em':
        return <em key={i}>{inner(node.children)}</em>;
      case 'strike':
        return <s key={i}>{inner(node.children)}</s>;
      case 'code':
        return <code key={i}>{node.text}</code>;
      case 'link':
        return (
          <a key={i} href={node.href} target="_blank" rel="noopener noreferrer nofollow ugc">
            {renderInline(node.children, zoom, label, true)}
          </a>
        );
      case 'image':
        return inLink ? (
          // An author's image on any host: a plain img, not next/image.
          <img
            key={i}
            className="pf-rich__img-inline"
            src={node.src}
            alt={node.alt}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
          />
        ) : (
          <RichImage key={i} src={node.src} alt={node.alt} zoom={zoom} label={label} />
        );
      default:
        return null;
    }
  });
}

function RichImage({
  src,
  alt,
  zoom,
  label,
  block,
}: {
  src: string;
  alt: string;
  zoom: Zoom;
  label: Label;
  block?: boolean;
}) {
  return (
    <button
      type="button"
      className={cn('pf-rich__img', block && 'pf-rich__img--block')}
      onClick={() => zoom({ src, alt })}
      aria-label={alt ? undefined : label}
    >
      {/* An author's image on any host: a plain img, not next/image. */}
      <img src={src} alt={alt} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
    </button>
  );
}
