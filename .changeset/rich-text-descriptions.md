---
'@quill/engine': minor
'@quill/types': minor
'@quill/shared': minor
'@quill/mcp': minor
---

A question's description, and a message step's body, can be rich text: line
breaks, bold, italic, strikethrough, links, headings, bulleted and numbered
lists, quotes, dividers and images. Quizzes and scenarios can now show a
screenshot and a formatted setup above the question.

A step opts in with `helperFormat: 'markdown'` (ADDITIVE): its `helper` is then
read as a small, fixed subset of Markdown. Without it the description shows
exactly as written, so every form saved before this change renders as it did.
The builder's description field is now a WYSIWYG editor that writes this
format, with a toolbar, the usual shortcuts, the `@` recall picker, and
screenshots pasted or dropped straight in (uploaded when the deployment has a
storage bucket; by URL otherwise).

- `@quill/engine`: `parseRichText` reads the format into a tree and
  `serializeRichText` writes it back; `helperBlocks`, `helperPlainText`,
  `richTextImages`, `isRichDocument`, `plainToMarkdown`, `escapeMarkdownText`,
  `escapeBlockStarts`, `escapeRecalledAnswer` and `interpolateMarkdown` help
  the renderers and the editor, and `interpolate` takes an optional
  `{ markdown: true }`. There is no HTML in the format, and a link or an
  image keeps its URL only when it is http(s). `resolveStepDisplay` fills
  `[key]` placeholders in a markdown description with each answer escaped, so
  nothing a respondent types can format the screen, and a link's text
  (`[here](https://...)`) is never read as a placeholder. `FormStep` gains
  `helperFormat`. `img` joins `RESERVED_PUBLIC_SLUGS`, since `/img/<id>` now
  serves uploaded description images and a workspace code must not shadow it.
- `@quill/types`: `formStepSchema` accepts `helperFormat` (`'plain'` or
  `'markdown'`), and `helper` takes up to 10000 characters (was 1000).
- `@quill/shared`: `renderer.imageZoom`, the accessible name of a description
  image that opens full size, in English and Spanish.
- `@quill/mcp`: the form guide explains `helperFormat` and the Markdown subset,
  so an agent can write a formatted description or place an image.
