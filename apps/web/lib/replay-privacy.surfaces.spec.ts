/**
 * Every place the admin draws a credential or a respondent's answer carries
 * the `PRIVATE` mark (see `replay-privacy.ts`). It reads the source rather
 * than a page, so a new field on a new screen is caught the day it is written:
 *
 *   - an input of type `password`, always;
 *   - anything printed (as text, or in an attribute a person can read) from a
 *     value whose name says what it is: `secret`, `token`, `requestBody`...
 *
 * If it fails on your line: put `PRIVATE` in the element's `className`, or on
 * one around it. If the name is a false friend, rename it or list it below
 * with the reason.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const WEB = fileURLToPath(new URL('..', import.meta.url));
/** Respondents' pages load no product analytics (`product-analytics.ts`). */
const OUTSIDE = [/^components\/public\//, /^components\/link-page\//, /^components\/tracking\//];

/** Names that hold a credential, or what a respondent or their endpoint wrote. */
const SENSITIVE = new Set([
  'secret',
  'signingSecret',
  'clientSecret',
  'consumerKey',
  'consumerSecret',
  'token',
  'accessToken',
  'refreshToken',
  'apiKey',
  'password',
  'last4',
  'locationId',
  'webhookUrl',
  'posthogKey',
  'requestBody',
  'responseBody',
  'lastError',
  'respondent',
  'address',
]);
/** `x.url` is only a credential on a webhook: the names webhooks go by here. */
const WEBHOOK = /^(w|webhook|state)$/;
/** Attributes a recording or an autocaptured event would carry. */
const READABLE = new Set(['value', 'defaultValue', 'title', 'alt', 'href', 'src', 'placeholder', 'aria-label', 'body', 'text', 'label']);

/** `file: expression` that only looks sensitive. Say why. */
const ALLOWED = new Set<string>([
  // A recall token (`@first_name`) of the form, not a credential.
  'app/admin/forms/[id]/edit/_components/token-textarea.tsx: {token}',
  // The public link of a published form.
  'app/admin/_components/dapti/dapti-public-link.tsx: {address}',
  // Handed to `field` and to `BodyBlock` in the same file, which mark what they draw.
  'app/admin/integrations/connect-forms.tsx: {consumerKey}',
  'app/admin/integrations/connect-forms.tsx: {consumerSecret}',
  'app/admin/forms/[id]/integrations/delivery-history.tsx: body={requestBody}',
  'app/admin/forms/[id]/integrations/delivery-history.tsx: body={responseBody}',
]);
/** The copy catalogs: `m.webhookUrl` is a label. */
const COPY = /^(m|mc|nm|hm|sm|labels)$/;

function sources(dir: string): string[] {
  return readdirSync(join(WEB, dir), { withFileTypes: true }).flatMap((f) => {
    const path = join(dir, f.name);
    if (f.isDirectory()) return sources(path);
    return f.name.endsWith('.tsx') && !f.name.endsWith('.spec.tsx') ? [path] : [];
  });
}

type Tag = ts.JsxOpeningElement | ts.JsxSelfClosingElement;

function attribute(tag: Tag, name: string): ts.JsxAttribute | undefined {
  return tag.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === name);
}

/** The element or one around it has the mark in its class. */
function isMarked(node: ts.Node): boolean {
  for (let at: ts.Node | undefined = node; at; at = at.parent) {
    const tag = ts.isJsxElement(at) ? at.openingElement : ts.isJsxSelfClosingElement(at) ? at : null;
    if (tag && /\bPRIVATE\b/.test(attribute(tag, 'className')?.getText() ?? '')) return true;
  }
  return false;
}

/** The sensitive name an expression prints, if any. What only decides or handles (a condition, a function) prints nothing. */
function sensitiveName(node: ts.Node): string | null {
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) return null;
  if (ts.isConditionalExpression(node)) return sensitiveName(node.whenTrue) ?? sensitiveName(node.whenFalse);
  if (ts.isBinaryExpression(node)) {
    const op = node.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return sensitiveName(node.right);
    if (op !== ts.SyntaxKind.PlusToken && op !== ts.SyntaxKind.BarBarToken && op !== ts.SyntaxKind.QuestionQuestionToken) return null;
  }
  if (ts.isPropertyAccessExpression(node)) {
    if (node.name.text === 'length' || COPY.test(node.expression.getText())) return null;
    if (SENSITIVE.has(node.name.text)) return node.name.text;
    if (node.name.text === 'url' && WEBHOOK.test(node.expression.getText())) return node.getText();
    return sensitiveName(node.expression);
  }
  if (ts.isIdentifier(node)) return SENSITIVE.has(node.text) ? node.text : null;
  return ts.forEachChild(node, (child) => sensitiveName(child)) ?? null;
}

function unmarked(name: string, source: string): string[] {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const report = (node: ts.Node, what: string) => {
    if (isMarked(node) || ALLOWED.has(`${name}: ${what}`)) return;
    found.push(`${name}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${what}`);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const owner = ts.isJsxOpeningElement(node) ? node.parent : node;
      if (/['"]password['"]/.test(attribute(node, 'type')?.getText() ?? '')) report(owner, 'a password input');
      for (const a of node.attributes.properties) {
        if (!ts.isJsxAttribute(a) || !READABLE.has(a.name.getText()) || !a.initializer || !ts.isJsxExpression(a.initializer)) continue;
        const hit = a.initializer.expression && sensitiveName(a.initializer.expression);
        if (hit) report(owner, `${a.name.getText()}={${hit}}`);
      }
    }
    if (ts.isJsxExpression(node) && node.expression && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) {
      const hit = sensitiveName(node.expression);
      if (hit) report(node, `{${hit}}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe('credentials and answers on screen', () => {
  it('all carry the PRIVATE mark', () => {
    const files = [...sources('app/admin'), ...sources('app/onboarding'), ...sources('components')]
      .map((f) => relative('.', f))
      .filter((f) => !OUTSIDE.some((re) => re.test(f)));
    expect(files.length).toBeGreaterThan(100);
    expect(files.flatMap((f) => unmarked(f, readFileSync(join(WEB, f), 'utf8')))).toEqual([]);
  });

  it('is caught when the mark is missing', () => {
    expect(unmarked('a.tsx', `const A = () => <Input type="password" value={x} />;`)).toEqual(['a.tsx:1 a password input']);
    expect(unmarked('a.tsx', `const A = () => <Input type={s ? 'password' : 'text'} />;`)).toHaveLength(1);
    expect(unmarked('a.tsx', `const A = () => <span title={webhook.url}>{webhook.url}</span>;`)).toHaveLength(2);
    expect(unmarked('a.tsx', `const A = () => <p>{ok ? fill(m.ending, { last4: status.last4 }) : ''}</p>;`)).toHaveLength(1);
    expect(unmarked('a.tsx', `const A = () => <pre>{formatBody(d.responseBody)}</pre>;`)).toHaveLength(1);
  });

  it('passes with the mark on the element or around it', () => {
    expect(unmarked('a.tsx', `const A = () => <Input className={PRIVATE} type="password" value={token} />;`)).toEqual([]);
    expect(unmarked('a.tsx', `const A = () => <dl className={cn(PRIVATE, 'x')}><dd>{status.last4}</dd></dl>;`)).toEqual([]);
  });

  it('ignores a name that only decides', () => {
    expect(unmarked('a.tsx', `const A = () => <p>{token ? m.connected : null}{token.length}</p>;`)).toEqual([]);
  });
});
