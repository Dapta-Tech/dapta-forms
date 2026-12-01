import { LINK_PAGE_MAX_BODY_BYTES } from '@quill/types';

/**
 * A JSON body reader for the link page writes (`PUT /v1/link-page`,
 * `POST /v1/link-pages`, `PUT /v1/link-pages/:id`) and the MCP endpoint
 * (`POST /mcp`) alone, mounted in `main.ts` before Nest's own parser.
 *
 * Nest parses every JSON body with body-parser's default 100 KB ceiling, and
 * a link page at the schema's limits (an inlined logo plus 30 long links) is
 * about 160 KB, so a legitimate save would answer 413. Raising the global
 * ceiling would raise it for every route; this reads only this one route's
 * body, up to `LINK_PAGE_MAX_BODY_BYTES`, and marks it parsed (`_body`), which
 * makes the global parser step aside for that request. Every other request
 * passes through untouched.
 *
 * The MCP endpoint reads the same page through `update_link_page`, inside a
 * JSON-RPC envelope, so it takes the page's ceiling plus room for the
 * envelope (`MCP_MAX_BODY_BYTES`): the largest page REST accepts is accepted
 * through the MCP too.
 */
interface BodyReq {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  _body?: boolean;
  on(event: 'data', cb: (chunk: Buffer) => void): unknown;
  on(event: 'end' | 'error', cb: (err?: Error) => void): unknown;
  destroy?(): void;
}

interface BodyRes {
  statusCode: number;
  setHeader(name: string, value: string): unknown;
  end(body?: string): unknown;
}

export const LINK_PAGE_BODY_PATH = '/v1/link-page';
export const MCP_BODY_PATH = '/mcp';

/** The MCP's ceiling: a whole link page plus its JSON-RPC envelope. */
export const MCP_MAX_BODY_BYTES = LINK_PAGE_MAX_BODY_BYTES + 16 * 1024;

type Head = Pick<BodyReq, 'method' | 'url' | 'headers'>;

const pathOf = (req: Head) => (req.url ?? '').split('?')[0]?.replace(/\/+$/, '');
const isJson = (req: Head) => String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json');

/** `PUT /v1/link-pages/:id`: one page of several, by id. */
const LINK_PAGES_ONE = /^\/v1\/link-pages\/[^/]+$/;
export const LINK_PAGES_BODY_PATH = '/v1/link-pages';

/** A write that carries a whole link page: the default page, a new page, or one page by id. */
export function isLinkPageWrite(req: Head): boolean {
  if (!isJson(req)) return false;
  const path = pathOf(req) ?? '';
  if (req.method === 'PUT') return path === LINK_PAGE_BODY_PATH || LINK_PAGES_ONE.test(path);
  return req.method === 'POST' && path === LINK_PAGES_BODY_PATH;
}

/** `POST /internal/dapti/tools/:name`: one MCP tool call from the internal tool routes. */
const DAPTI_TOOL_CALL = /^\/internal\/dapti\/tools\/[^/]+$/;

/**
 * A tool call that may carry a whole link page: the MCP endpoint, and the
 * internal tool routes that run the same tools (`dapti-tools.controller.ts`).
 */
export function isMcpPost(req: Head): boolean {
  if (req.method !== 'POST' || !isJson(req)) return false;
  const path = pathOf(req) ?? '';
  return path === MCP_BODY_PATH || DAPTI_TOOL_CALL.test(path);
}

/** The ceiling this reader applies to a request, or null when it leaves the request to the global parser. */
export function largeBodyLimit(req: Head, limit: number = LINK_PAGE_MAX_BODY_BYTES): number | null {
  if (isLinkPageWrite(req)) return limit;
  if (isMcpPost(req)) return limit + (MCP_MAX_BODY_BYTES - LINK_PAGE_MAX_BODY_BYTES);
  return null;
}

function refuse(res: BodyRes, status: number, error: string, message: string): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({ error, message }));
}

export function linkPageBodyParser(limit: number = LINK_PAGE_MAX_BODY_BYTES) {
  return (req: BodyReq, res: BodyRes, next: (err?: unknown) => void): void => {
    const max = req._body ? null : largeBodyLimit(req, limit);
    if (max === null) {
      next();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    req.on('data', (chunk: Buffer) => {
      if (done) return;
      size += chunk.length;
      if (size > max) {
        done = true;
        refuse(res, 413, 'PAYLOAD_TOO_LARGE', 'The body is larger than this endpoint accepts.');
        req.destroy?.();
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', (err) => {
      if (done) return;
      done = true;
      next(err);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      const text = Buffer.concat(chunks).toString('utf8');
      try {
        req.body = text ? (JSON.parse(text) as unknown) : {};
      } catch {
        refuse(res, 400, 'BAD_REQUEST', 'The body is not valid JSON.');
        return;
      }
      req._body = true;
      next();
    });
  };
}
