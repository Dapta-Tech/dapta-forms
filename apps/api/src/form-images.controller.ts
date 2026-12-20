import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthService, type ReqLike } from './auth.service';
import { FormImageService, formImagePresignSchema } from './form-image.service';
import { unwrap } from './http';
import { RateLimitGuard } from './rate-limit';
import { parse } from './validation';

/**
 * The builder's image uploads: an author pastes a screenshot into a
 * question's description and gets back a permanent public link to put in it.
 *
 * Account-scoped like every admin route (invariant 3): the principal is
 * resolved first and its `accountId` goes into every call, and the form must
 * belong to that account. The role gate is the one editing a form has (any
 * resolved member), because a member who can rewrite every question already
 * decides what a respondent sees. Session only: an API key is refused by the
 * route allowlist (`api-key-routes.ts`), since the upload is a browser PUT.
 */
@Controller('v1/forms')
export class FormImagesController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(FormImageService) private readonly images: FormImageService,
  ) {}

  /** Mint a presigned PUT for one image (body `{ contentType, size }`). */
  @Post(':formId/images')
  @HttpCode(200)
  async presign(@Req() req: ReqLike, @Param('formId') formId: string, @Body() body: unknown) {
    const p = await this.auth.resolveHost(req);
    const input = parse(formImagePresignSchema, body);
    return unwrap(await this.images.presign(p.accountId, formId, input));
  }

  /** Verify the uploaded bytes and promote them; returns the permanent link. */
  @Post(':formId/images/:uploadId/complete')
  @HttpCode(200)
  async complete(
    @Req() req: ReqLike,
    @Param('formId') formId: string,
    @Param('uploadId') uploadId: string,
  ) {
    const p = await this.auth.resolveHost(req);
    return unwrap(await this.images.complete(p.accountId, formId, uploadId));
  }
}

/**
 * The public side: resolve an image's permanent link (`/img/<name>` on the web
 * host) to a short-lived signed GET. Rate-limited per client like the rest of
 * the public surface; the web host forwards the visitor's X-Forwarded-For.
 * `no-store` here because the web host decides how long its redirect may be
 * cached, from the `maxAgeSec` in the body.
 */
@UseGuards(RateLimitGuard)
@Controller('v1/public')
export class PublicImagesController {
  constructor(@Inject(FormImageService) private readonly images: FormImageService) {}

  @Get('images/:name')
  @Header('Cache-Control', 'no-store')
  async image(@Param('name') name: string) {
    return unwrap(await this.images.publicImage(name));
  }
}
