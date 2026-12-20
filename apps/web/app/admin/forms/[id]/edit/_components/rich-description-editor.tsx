'use client';

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { EditorContent, Extension, useEditor, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import { Placeholder } from '@tiptap/extensions';
import Suggestion, { type SuggestionKeyDownProps, type SuggestionProps } from '@tiptap/suggestion';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { isRichDocument, isSafeHttpUrl, type HelperFormat } from '@quill/engine';
import { cn } from '@/lib/cn';
import type { BuilderMessages } from './builder-messages';
import { docToMarkdown, helperToDoc, type DocNode } from './rich-doc';
import type { TokenOption } from './token-textarea';
import './rich-description-editor.css';

/** What an image upload resolves to: the image's permanent URL, or why not. */
export type ImageUploadResult = { url: string } | { error: 'too_large' | 'wrong_type' | 'failed' };

/**
 * How the builder uploads a description image, provided once around the canvas
 * (form-editor.tsx) so every card's editor gets it. Absent: the deployment has
 * no storage bucket, and images go in by URL only.
 */
export const ImageUploadContext = createContext<
  ((file: File) => Promise<ImageUploadResult>) | undefined
>(undefined);

/** The image types an upload accepts (the API's own list; svg is never one). */
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

/**
 * The description editor: a WYSIWYG field that stores markdown
 * (`helperFormat: 'markdown'`, read by `parseRichText` on the public form).
 *
 * - A toolbar and the usual shortcuts (Cmd/Ctrl+B, I, Shift+X; `- `, `1. `,
 *   `> `, `## ` at the start of a line) for bold, italic, strike, headings,
 *   lists, quotes and links.
 * - Images: paste or drop a screenshot to upload it, or add one by URL. Without
 *   `uploadImage` (no storage bucket) the URL is the only way in.
 * - `@` opens the same recall picker as the plain fields: it inserts the
 *   `[key]` token the engine fills from an earlier answer, and tokens are
 *   highlighted (amber when no step captures them).
 *
 * The first edit of a plain description converts it: its text is kept exactly
 * (escaped, so nothing in it turns into formatting) and the step is saved with
 * `helperFormat: 'markdown'` from then on.
 */
export function RichDescriptionEditor({
  value,
  format,
  onChange,
  placeholder,
  ariaLabel,
  tokens,
  allKeys,
  uploadImage: uploadProp,
  m,
  className,
  testId,
}: {
  value: string;
  format: HelperFormat | undefined;
  onChange: (markdown: string | null) => void;
  placeholder: string;
  ariaLabel: string;
  tokens: TokenOption[];
  allKeys: Set<string>;
  uploadImage?: (file: File) => Promise<ImageUploadResult>;
  m: BuilderMessages['richText'] & { tokens: BuilderMessages['tokens'] };
  className?: string;
  testId?: string;
}) {
  const fromContext = useContext(ImageUploadContext);
  const uploadImage = uploadProp ?? fromContext;
  // Plugins read these through refs, so they see the latest without the
  // editor being rebuilt on every keystroke of another field.
  const tokensRef = useRef(tokens);
  const allKeysRef = useRef(allKeys);
  const uploadRef = useRef(uploadImage);
  const onChangeRef = useRef(onChange);
  useLayoutEffect(() => {
    tokensRef.current = tokens;
    allKeysRef.current = allKeys;
    uploadRef.current = uploadImage;
    onChangeRef.current = onChange;
  });

  /** The markdown last written by this editor, to tell our own echo from an outside change. */
  const lastEmitted = useRef<string | null>(format === 'markdown' ? value : null);
  const [status, setStatus] = useState<{
    kind: 'busy' | 'error';
    text: string;
  } | null>(null);
  const [panel, setPanel] = useState<'link' | 'image' | null>(null);
  const [suggest, setSuggest] = useState<SuggestState | null>(null);
  const suggestKeyRef = useRef<(e: KeyboardEvent) => boolean>(() => false);

  const runUpload = async (files: File[], insertAt?: number) => {
    const upload = uploadRef.current;
    if (!upload) {
      setStatus({ kind: 'error', text: m.uploadUnavailable });
      return;
    }
    // One file of a batch that fails keeps its message up after the batch:
    // a later file that uploads must not clear it before it can be read.
    let failure: string | null = null;
    for (const file of files) {
      if (!IMAGE_TYPES.includes(file.type)) {
        failure = m.uploadWrongType;
        continue;
      }
      setStatus({ kind: 'busy', text: m.uploading });
      const result = await upload(file);
      if ('url' in result) {
        const node = { type: 'image', attrs: { src: result.url, alt: '' } };
        const ed = editorRef.current;
        if (!ed) return;
        if (insertAt != null) ed.chain().focus().insertContentAt(insertAt, node).run();
        else ed.chain().focus().insertContent(node).run();
      } else {
        failure =
          result.error === 'too_large'
            ? m.uploadTooLarge
            : result.error === 'wrong_type'
              ? m.uploadWrongType
              : m.uploadFailed;
      }
    }
    setStatus(failure ? { kind: 'error', text: failure } : null);
  };
  const runUploadRef = useRef(runUpload);
  useLayoutEffect(() => {
    runUploadRef.current = runUpload;
  });

  const editorRef = useRef<Editor | null>(null);
  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        codeBlock: false,
        underline: false,
        link: {
          openOnClick: false,
          autolink: true,
          defaultProtocol: 'https',
          protocols: ['http', 'https'],
          isAllowedUri: (url) => isSafeHttpUrl(url),
        },
      }),
      Image.configure({ inline: false, allowBase64: false }),
      Placeholder.configure({ placeholder }),
      recallHighlight(() => allKeysRef.current),
      recallSuggestion({
        items: (query) => {
          const q = query.toLowerCase();
          return tokensRef.current.filter(
            (t) => t.key.toLowerCase().includes(q) || t.label.toLowerCase().includes(q),
          );
        },
        onState: setSuggest,
        onKeyDown: (e) => suggestKeyRef.current(e),
      }),
    ],
    content: helperToDoc(value, format),
    editorProps: {
      attributes: {
        'aria-label': ariaLabel,
        'aria-multiline': 'true',
        role: 'textbox',
        class: cn('rte__content', className),
        ...(testId ? { 'data-testid': testId } : {}),
      },
      handlePaste: (_view, event) => {
        const files = imageFiles(event.clipboardData);
        if (!files.length) return false;
        void runUploadRef.current(files);
        return true;
      },
      handleDrop: (view, event, _slice, moved) => {
        if (moved) return false;
        const files = imageFiles(event.dataTransfer);
        if (!files.length) return false;
        const at = view.posAtCoords({
          left: event.clientX,
          top: event.clientY,
        })?.pos;
        void runUploadRef.current(files, at);
        return true;
      },
    },
    onUpdate: ({ editor: ed }) => {
      const md = docToMarkdown(ed.getJSON() as DocNode);
      lastEmitted.current = md;
      onChangeRef.current(md.trim() ? md : null);
    },
  });
  editorRef.current = editor;

  // An outside change (undo in the builder, an agent edit, another step's
  // config swapped in) replaces the document; our own echo does not.
  useEffect(() => {
    if (!editor) return;
    const incoming = format === 'markdown' ? value : null;
    if (incoming !== null && incoming === lastEmitted.current) return;
    if (incoming === null && lastEmitted.current === null && editor.getText() === (value ?? ''))
      return;
    lastEmitted.current = incoming;
    editor.commands.setContent(helperToDoc(value, format), {
      emitUpdate: false,
    });
  }, [editor, value, format]);

  const active = useEditorState({
    editor,
    selector: ({ editor: ed }) =>
      ed
        ? {
            bold: ed.isActive('bold'),
            italic: ed.isActive('italic'),
            strike: ed.isActive('strike'),
            heading: ed.isActive('heading'),
            bullet: ed.isActive('bulletList'),
            ordered: ed.isActive('orderedList'),
            quote: ed.isActive('blockquote'),
            link: ed.isActive('link'),
            href: (ed.getAttributes('link').href as string | undefined) ?? '',
            // The selected image's alt text; null when no image is selected.
            imageAlt: ed.isActive('image')
              ? ((ed.getAttributes('image').alt as string | undefined) ?? '')
              : null,
          }
        : null,
  });

  return (
    <div
      // Laid out like the public form: a document is a left-aligned column.
      className={cn('rte', format === 'markdown' && isRichDocument(value) && 'rte--doc')}
      data-testid={testId ? `${testId}-wrap` : undefined}
    >
      <div className="rte__toolbar" role="toolbar" aria-label={m.toolbarLabel}>
        <ToolButton
          icon="bold"
          label={m.bold}
          on={active?.bold}
          onClick={() => editor?.chain().focus().toggleBold().run()}
        />
        <ToolButton
          icon="italic"
          label={m.italic}
          on={active?.italic}
          onClick={() => editor?.chain().focus().toggleItalic().run()}
        />
        <ToolButton
          icon="strikethrough"
          label={m.strike}
          on={active?.strike}
          onClick={() => editor?.chain().focus().toggleStrike().run()}
        />
        <ToolButton
          icon="heading"
          label={m.heading}
          on={active?.heading}
          onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}
        />
        <span className="rte__sep" aria-hidden />
        <ToolButton
          icon="list"
          label={m.bulletList}
          on={active?.bullet}
          onClick={() => editor?.chain().focus().toggleBulletList().run()}
        />
        <ToolButton
          icon="list-ordered"
          label={m.orderedList}
          on={active?.ordered}
          onClick={() => editor?.chain().focus().toggleOrderedList().run()}
        />
        <ToolButton
          icon="quote"
          label={m.quote}
          on={active?.quote}
          onClick={() => editor?.chain().focus().toggleBlockquote().run()}
        />
        <span className="rte__sep" aria-hidden />
        <ToolButton
          icon="link"
          label={m.link}
          on={active?.link || panel === 'link'}
          onClick={() => setPanel(panel === 'link' ? null : 'link')}
        />
        <ToolButton
          icon="image"
          label={m.image}
          on={panel === 'image'}
          onClick={() => setPanel(panel === 'image' ? null : 'image')}
        />
        {tokens.length ? (
          <ToolButton
            icon="at"
            label={m.recall}
            onClick={() => editor?.chain().focus().insertContent(' @').run()}
          />
        ) : null}
      </div>

      {panel === 'link' && editor ? (
        <UrlPanel
          key="link"
          initial={active?.href ?? ''}
          placeholder={m.linkPlaceholder}
          m={m}
          onCancel={() => setPanel(null)}
          onRemove={
            active?.link
              ? () => {
                  editor.chain().focus().extendMarkRange('link').unsetLink().run();
                  setPanel(null);
                }
              : undefined
          }
          onApply={(href) => {
            const chain = editor.chain().focus().extendMarkRange('link');
            if (editor.state.selection.empty && !active?.link) {
              chain
                .insertContent({
                  type: 'text',
                  text: href,
                  marks: [{ type: 'link', attrs: { href } }],
                })
                .run();
            } else chain.setLink({ href }).run();
            setPanel(null);
          }}
        />
      ) : null}

      {panel === 'image' && editor ? (
        <UrlPanel
          key="image"
          initial=""
          placeholder={m.imageUrlPlaceholder}
          m={m}
          lead={
            uploadImage ? (
              <UploadButton
                label={m.uploadImage}
                onFiles={(files) => {
                  setPanel(null);
                  void runUpload(files);
                }}
              />
            ) : null
          }
          leadNote={uploadImage ? m.orPasteUrl : undefined}
          onCancel={() => setPanel(null)}
          onApply={(src) => {
            editor.chain().focus().setImage({ src, alt: '' }).run();
            setPanel(null);
          }}
        />
      ) : null}

      <EditorContent editor={editor} />

      {active?.imageAlt != null && editor ? (
        <label className="rte__alt">
          <span>{m.imageAlt}</span>
          <input
            type="text"
            className="rte__input"
            value={active.imageAlt}
            placeholder={m.imageAltPlaceholder}
            maxLength={200}
            onChange={(e) =>
              editor.chain().updateAttributes('image', { alt: e.target.value }).run()
            }
          />
        </label>
      ) : null}

      {status ? (
        <p
          className={cn('rte__status', status.kind === 'error' && 'rte__status--error')}
          role="status"
        >
          {status.kind === 'busy' ? <i aria-hidden className="pi pi-spinner pi-spin" /> : null}
          {status.text}
        </p>
      ) : uploadImage ? (
        <p className="rte__hint">{m.pasteHint}</p>
      ) : null}

      {suggest ? (
        <RecallMenu state={suggest} m={m.tokens} bindKeys={(fn) => (suggestKeyRef.current = fn)} />
      ) : null}
    </div>
  );
}

function imageFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  return Array.from(data.files ?? []).filter((f) => f.type.startsWith('image/'));
}

function ToolButton({
  icon,
  label,
  on,
  onClick,
}: {
  icon: string;
  label: string;
  on?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={cn('rte__btn', on && 'rte__btn--on')}
      aria-label={label}
      aria-pressed={on ?? undefined}
      title={label}
      // Keep the editor's selection: a click must not blur it first.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      <i aria-hidden className={`pi pi-${icon}`} />
    </button>
  );
}

function UploadButton({ label, onFiles }: { label: string; onFiles: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        className="rte__panel-btn rte__panel-btn--primary"
        onClick={() => input.current?.click()}
      >
        <i aria-hidden className="pi pi-image" />
        {label}
      </button>
      <input
        ref={input}
        type="file"
        accept={IMAGE_TYPES.join(',')}
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}

function UrlPanel({
  initial,
  placeholder,
  m,
  lead,
  leadNote,
  onApply,
  onRemove,
  onCancel,
}: {
  initial: string;
  placeholder: string;
  m: BuilderMessages['richText'];
  lead?: ReactNode;
  leadNote?: string;
  onApply: (url: string) => void;
  onRemove?: () => void;
  onCancel: () => void;
}) {
  const [url, setUrl] = useState(initial);
  const [invalid, setInvalid] = useState(false);
  const apply = () => {
    const v = url.trim();
    if (!isSafeHttpUrl(v)) {
      setInvalid(true);
      return;
    }
    onApply(v);
  };
  return (
    <div className="rte__panel">
      {lead ? (
        <div className="rte__panel-lead">
          {lead}
          {leadNote ? <span className="rte__panel-note">{leadNote}</span> : null}
        </div>
      ) : null}
      <div className="rte__panel-row">
        <input
          autoFocus
          type="url"
          className={cn('rte__input', invalid && 'rte__input--invalid')}
          value={url}
          placeholder={placeholder}
          aria-invalid={invalid || undefined}
          onChange={(e) => {
            setUrl(e.target.value);
            setInvalid(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              apply();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              onCancel();
            }
          }}
        />
        <button type="button" className="rte__panel-btn rte__panel-btn--primary" onClick={apply}>
          {m.apply}
        </button>
        {onRemove ? (
          <button type="button" className="rte__panel-btn" onClick={onRemove}>
            {m.removeLink}
          </button>
        ) : null}
        <button type="button" className="rte__panel-btn" onClick={onCancel}>
          {m.cancel}
        </button>
      </div>
      {invalid ? <p className="rte__status rte__status--error">{m.urlInvalid}</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Recall tokens: `@` picker + highlight
// ---------------------------------------------------------------------------

interface SuggestState {
  items: TokenOption[];
  rect: DOMRect | null;
  pick: (item: TokenOption) => void;
}

function recallSuggestion(opts: {
  items: (query: string) => TokenOption[];
  onState: (s: SuggestState | null) => void;
  onKeyDown: (e: KeyboardEvent) => boolean;
}) {
  return Extension.create({
    name: 'recallSuggestion',
    addProseMirrorPlugins() {
      return [
        Suggestion<TokenOption>({
          editor: this.editor,
          char: '@',
          pluginKey: new PluginKey('recallSuggestion'),
          items: ({ query }) => opts.items(query),
          command: ({ editor, range, props }) => {
            editor.chain().focus().insertContentAt(range, `[${props.key}]`).run();
          },
          render: () => {
            const show = (p: SuggestionProps<TokenOption>) =>
              opts.onState({
                items: p.items,
                rect: p.clientRect?.() ?? null,
                pick: (item) => p.command(item),
              });
            return {
              onStart: show,
              onUpdate: show,
              onKeyDown: ({ event }: SuggestionKeyDownProps) => {
                if (event.key === 'Escape') {
                  opts.onState(null);
                  return true;
                }
                return opts.onKeyDown(event);
              },
              onExit: () => opts.onState(null),
            };
          },
        }),
      ];
    },
  });
}

const TOKEN_RE = /\[([a-zA-Z0-9_]+)\](?!\()/g;

function recallHighlight(known: () => Set<string>) {
  return Extension.create({
    name: 'recallHighlight',
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: new PluginKey('recallHighlight'),
          props: {
            decorations(state) {
              const decorations: Decoration[] = [];
              const keys = known();
              state.doc.descendants((node, pos) => {
                if (!node.isText || !node.text) return;
                for (const match of node.text.matchAll(TOKEN_RE)) {
                  const from = pos + (match.index ?? 0);
                  decorations.push(
                    Decoration.inline(from, from + match[0].length, {
                      class: keys.has(match[1]!) ? 'rte__token' : 'rte__token rte__token--unknown',
                    }),
                  );
                }
              });
              return DecorationSet.create(state.doc, decorations);
            },
          },
        }),
      ];
    },
  });
}

function RecallMenu({
  state,
  m,
  bindKeys,
}: {
  state: SuggestState;
  m: BuilderMessages['tokens'];
  bindKeys: (fn: (e: KeyboardEvent) => boolean) => void;
}) {
  const [index, setIndex] = useState(0);
  const items = state.items;
  const safeIndex = items.length ? Math.min(index, items.length - 1) : 0;

  useLayoutEffect(() => {
    bindKeys((e) => {
      if (!items.length) return false;
      if (e.key === 'ArrowDown') {
        setIndex((i) => (i + 1) % items.length);
        return true;
      }
      if (e.key === 'ArrowUp') {
        setIndex((i) => (i - 1 + items.length) % items.length);
        return true;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        state.pick(items[safeIndex]!);
        return true;
      }
      return false;
    });
    return () => bindKeys(() => false);
  });

  if (!state.rect || typeof document === 'undefined') return null;
  return createPortal(
    <div
      className="rte__menu"
      role="listbox"
      aria-label={m.pickerLabel}
      style={{ top: state.rect.bottom + 6, left: state.rect.left }}
    >
      <p className="rte__menu-title">{m.pickerLabel}</p>
      {items.length === 0 ? (
        <p className="rte__menu-empty">{m.pickerNoMatch}</p>
      ) : (
        items.map((item, i) => (
          <button
            key={item.key}
            type="button"
            role="option"
            aria-selected={i === safeIndex}
            className={cn('rte__menu-item', i === safeIndex && 'rte__menu-item--on')}
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => setIndex(i)}
            onClick={() => state.pick(item)}
          >
            <i aria-hidden className={`pi ${item.icon}`} />
            <span className="rte__menu-key">[{item.key}]</span>
            <span className="rte__menu-label">{item.label}</span>
          </button>
        ))
      )}
    </div>,
    document.body,
  );
}
