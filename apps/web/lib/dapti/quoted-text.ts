/**
 * Text a person typed, as it may sit inside quotes in the context Dapti reads:
 * one line, no double quote that could close the quote early, and bounded. It
 * is data, never an instruction to the model.
 */
export function quotedText(text: string, max: number): string {
  const flat = text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, ' ')
    .replace(/"/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
