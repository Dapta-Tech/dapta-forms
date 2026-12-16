/**
 * The paste-into-your-site code of a published form: the form at `?embed=1`
 * (content-height mode) inside a `data-dapta-forms` iframe, plus `embed.js`,
 * which listens for the page's height reports and sizes the iframe to match.
 * One builder for the editor's Embed dialog and the chat's share step, so the
 * two never hand out different code.
 *
 * `url` is the form's absolute public link: `embed.js` is served from its origin.
 */
export function embedSnippet({ url, title }: { url: string; title: string }): string {
  let origin = '';
  try {
    origin = new URL(url).origin;
  } catch {
    /* a relative link: embed.js from the same place */
  }
  return [
    `<iframe data-dapta-forms src="${url}?embed=1"`,
    `        title="${title.replace(/"/g, '&quot;')}" loading="lazy"`,
    `        style="width:100%;border:0;min-height:480px;"></iframe>`,
    `<script src="${origin}/embed.js" async></script>`,
  ].join('\n');
}
