import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Inject,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { Db } from '@quill/db';
import {
  applyBrandKit,
  getAccountBranding,
  revertBrandKit,
  upsertAccountBranding,
} from '@quill/db';
import { brandKitSchema } from '@quill/types';
import { z } from 'zod';
import { AuthService, type ReqLike } from './auth.service';
import { assertAdmin } from './permissions';
import { parse } from './validation';
import { DB } from './tokens';
import { TokenBucketRateLimiter, type RateLimiter } from './rate-limit';
import { readWebsiteBranding, type WebsiteBranding } from './website-branding';
import { DEFAULT_POLICY, normalizeWebsiteUrl, safeFetch, WebsiteFetchError, type FetchPolicy, type WebsiteFetcher } from './website-fetch';

const formIdsSchema = z.object({ formIds: z.array(z.string().min(1)).min(1).max(500) });
const websiteQuerySchema = z.object({ url: z.string().trim().min(1, 'Send the address of a website in `url`.').max(2048) });

/** Website reads per member and per API pod: a burst of 10, then one every 6 seconds. Each one makes up to 15 outbound requests (the page, 4 stylesheets, the manifest, up to 9 logo checks), all inside one 8 second budget. */
export const WEBSITE_READS_BURST = 10;
export const WEBSITE_READS_PER_MINUTE = 10;

/**
 * The workspace brand kit (`/v1/branding`). Reads are open to every member so
 * the page can render; writes and the apply/revert bulk actions are admin/owner
 * only — the kit is workspace-wide state, and an apply rewrites live published
 * forms. Apply/revert operate ONLY on forms owned by the caller's account (the
 * repository re-scopes every UPDATE by accountId).
 */
@Controller('v1/branding')
export class BrandingController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  /** How `website` fetches. Fields so a spec can read fixtures instead of the network. */
  websiteFetch: WebsiteFetcher = safeFetch;
  websitePolicy: Pick<FetchPolicy, 'allowedPorts'> = DEFAULT_POLICY;
  websiteLimiter: RateLimiter = new TokenBucketRateLimiter(WEBSITE_READS_BURST, WEBSITE_READS_PER_MINUTE / 60);

  @Get()
  async get(@Req() req: ReqLike) {
    const p = await this.auth.resolveHost(req);
    const row = await getAccountBranding(this.db, p.accountId);
    return { config: row?.config ?? null, updatedAt: row?.updatedAt ?? null };
  }

  /**
   * `GET /v1/branding/website?url=`: what a website's own markup says about
   * its brand (logo candidates, colours, typeface, name), for a person or an
   * agent to propose as the kit or a form's branding. Any member: it reads
   * nothing of the workspace and writes nothing, and nothing fetched is
   * stored. The fetch is guarded against reaching anything but a public
   * website (`website-fetch.ts`).
   */
  @Get('website')
  async website(@Req() req: ReqLike, @Query('url') url: unknown): Promise<WebsiteBranding> {
    const p = await this.auth.resolveHost(req);
    const query = parse(websiteQuerySchema, { url });
    const { allowed, retryAfterMs } = this.websiteLimiter.take(`website:${p.memberId}`);
    if (!allowed) {
      const retryAfterSec = Math.max(1, Math.ceil(retryAfterMs / 1000));
      (req as { res?: { setHeader?: (k: string, v: string) => void } }).res?.setHeader?.('Retry-After', String(retryAfterSec));
      throw new HttpException(
        { error: 'RATE_LIMITED', message: `Too many website reads. Retry in ${retryAfterSec} s.`, retryAfterSec },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    try {
      return await readWebsiteBranding(normalizeWebsiteUrl(query.url, this.websitePolicy), { fetch: this.websiteFetch });
    } catch (err) {
      if (err instanceof WebsiteFetchError) throw new HttpException({ error: err.code, message: err.message }, err.status);
      throw err;
    }
  }

  @Put()
  async put(@Req() req: ReqLike, @Body() body: unknown) {
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    const config = parse(brandKitSchema, body);
    const row = await upsertAccountBranding(this.db, p.accountId, config);
    return { config: row.config, updatedAt: row.updatedAt };
  }

  @Post('apply')
  async apply(@Req() req: ReqLike, @Body() body: unknown) {
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    const { formIds } = parse(formIdsSchema, body);
    return applyBrandKit(this.db, p.accountId, formIds);
  }

  @Post('revert')
  async revert(@Req() req: ReqLike, @Body() body: unknown) {
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    const { formIds } = parse(formIdsSchema, body);
    return revertBrandKit(this.db, p.accountId, formIds);
  }
}
