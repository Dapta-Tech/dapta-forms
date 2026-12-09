import { Controller, ForbiddenException, Get, Header, HttpException, Inject, Req } from '@nestjs/common';
import type { ServerEnv } from '@quill/config/env';
import {
  accountResponseIdHint,
  latestPersonaResponseByEmail,
  memberEmail,
  personaResponseById,
  sameEmail,
  type Db,
  type PersonaScope,
} from '@quill/db';
import { header, isAgentPrincipal } from './auth.provider';
import { AuthService, type ReqLike } from './auth.service';
import {
  NO_PERSONA_CONTEXT,
  PERSONA_CONTEXT_WINDOW_MS,
  personaContextOf,
  resolvePersonaContextSettings,
  type PersonaContext,
  type PersonaContextSettings,
} from './persona-context';
import { DB, ENV } from './tokens';

/** The header the server-side caller sends the shared key in (the internal routes' header). */
export const PERSONA_CONTEXT_TOKEN_HEADER = 'x-dapta-service-token';

/** Lowercase only, as the in-cluster caller sends it (Express matches routes ignoring case). */
const IN_CLUSTER_PATH = /^\/internal\/onboarding\/persona-context\/?$/;

/** Set by an AWS load balancer on every request it forwards: the request came from outside. */
const LOAD_BALANCER_TRACE_HEADER = 'x-amzn-trace-id';

type InternalReq = ReqLike & { method?: string; url?: string; originalUrl?: string };

/** The answer of a route that does not exist, word for word as Nest gives it. */
function noSuchRoute(req: InternalReq): HttpException {
  const path = (req.url ?? '').split('?')[0];
  return new HttpException({ message: `Cannot ${req.method ?? 'GET'} ${path}`, error: 'Not Found', statusCode: 404 }, 404);
}

/** A UUID, the shape of `submission.id`. */
const RESPONSE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * `GET /internal/onboarding/persona-context`: what the signed-in person told
 * one of the deployment's campaign forms before signing up (see
 * `persona-context.ts` for the answer, and `@quill/db` persona-context for
 * the reads and their fences).
 *
 * Server to server only, like `/internal/dapti/*`: with the settings off
 * (`PERSONA_CONTEXT_SERVICE_KEY` or `PERSONA_CONTEXT_FORM_IDS` unset), a path
 * not spelled exactly in lowercase, or a request a load balancer forwarded
 * (`x-amzn-trace-id`), it answers the 404 of a route that does not exist.
 * Then the service key (401), then the person: their own session bearer,
 * resolved like every `/v1/me` route; an API key or an MCP connection is
 * refused (403).
 *
 * The person is matched by the email their member row holds (what the
 * identity token carried at sign-in). First by the response id their
 * account's attribution carries (`?resp=` on the sign-up link), used ONLY
 * when that response's email is theirs; else by that email, newest response
 * of the last 90 days. Reads only, never writes, never logs an answer.
 */
@Controller('internal/onboarding')
export class PersonaContextController {
  private readonly settings: PersonaContextSettings | null;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(ENV) env: ServerEnv,
  ) {
    this.settings = resolvePersonaContextSettings(env);
  }

  /** The clock. A field so specs can move it. */
  now: () => number = Date.now;

  @Get('persona-context')
  @Header('Cache-Control', 'no-store')
  async personaContext(@Req() req: InternalReq): Promise<PersonaContext> {
    const settings = this.admit(req);
    const p = await this.auth.resolveHost(req);
    if (isAgentPrincipal(p)) {
      throw new ForbiddenException({ error: { code: 'SESSION_ONLY', message: 'Only a person signed in to the web app has a persona context.' } });
    }
    const email = await memberEmail(this.db, p.accountId, p.memberId);
    if (!email) return NO_PERSONA_CONTEXT;

    const scope: PersonaScope = {
      formIds: settings.formIds,
      accountCode: settings.accountCode,
      since: this.now() - PERSONA_CONTEXT_WINDOW_MS,
    };
    const hint = await accountResponseIdHint(this.db, p.accountId);
    if (hint && RESPONSE_ID.test(hint)) {
      const byId = await personaResponseById(this.db, scope, hint);
      // Someone else's response (a forwarded link, a guessed id) is ignored, never read out.
      if (byId && sameEmail(byId.data.email, email)) return personaContextOf(byId, 'response_id');
    }
    const byEmail = await latestPersonaResponseByEmail(this.db, scope, email);
    return byEmail ? personaContextOf(byEmail, 'email') : NO_PERSONA_CONTEXT;
  }

  private admit(req: InternalReq): PersonaContextSettings {
    if (!this.settings) throw noSuchRoute(req);
    const rawPath = (req.originalUrl ?? req.url ?? '').split('?')[0] ?? '';
    if (!IN_CLUSTER_PATH.test(rawPath)) throw noSuchRoute(req);
    if (header(req, LOAD_BALANCER_TRACE_HEADER) !== undefined) throw noSuchRoute(req);
    if (!this.settings.authorize(header(req, PERSONA_CONTEXT_TOKEN_HEADER))) {
      throw new HttpException({ error: { code: 'UNAUTHORIZED', message: 'Missing or invalid service token.' } }, 401);
    }
    return this.settings;
  }
}
