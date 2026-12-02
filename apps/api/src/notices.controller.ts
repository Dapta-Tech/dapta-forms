import { Controller, Get, HttpCode, Inject, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { announcementUserKey, listAnnouncementStates, recordAnnouncementEvent, type Db } from '@quill/db';
import { keyNotAllowed } from './api-key-routes';
import { AuthService, type ReqLike } from './auth.service';
import { isAgentPrincipal } from './auth.provider';
import { DB } from './tokens';

/**
 * One-time notices: a line the dashboard shows a person once, ever, in any
 * workspace or browser (the Dapti chat's memory note is the first one).
 *
 * The list is closed: an id that is not here is a 404, so nothing can be
 * written under a name the app does not know. Stored in the announcements'
 * per-person table (`announcement_state`, keyed by `announcementUserKey`, so a
 * person in several workspaces is one person) under `notice:<id>`, a prefix no
 * announcement id has, and only its `seen_at` is used.
 *
 * Session only, like the announcements: an API key or an MCP connection is an
 * agent, with no dashboard to show a notice in.
 */
export const NOTICE_IDS = ['dapti-memory'] as const;
export type NoticeId = (typeof NOTICE_IDS)[number];

/** The row id a notice is stored under, apart from every announcement id. */
export function noticeStateId(id: NoticeId): string {
  return `notice:${id}`;
}

function knownNotice(id: string): NoticeId {
  if (!(NOTICE_IDS as readonly string[]).includes(id)) {
    throw new NotFoundException({ error: 'NOT_FOUND', message: 'No such notice.' });
  }
  return id as NoticeId;
}

@Controller('v1/me')
export class NoticesController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  private async person(req: ReqLike): Promise<string> {
    const p = await this.auth.resolveHost(req);
    if (isAgentPrincipal(p)) keyNotAllowed();
    return announcementUserKey(this.db, p.accountId, p.memberId);
  }

  /** Whether this person was already shown the notice. */
  @Get('notices/:id')
  async state(@Req() req: ReqLike, @Param('id') id: string): Promise<{ seen: boolean }> {
    const notice = knownNotice(id);
    const userId = await this.person(req);
    const states = await listAnnouncementStates(this.db, userId);
    const row = states.find((s) => s.announcementId === noticeStateId(notice));
    return { seen: row?.seenAt != null };
  }

  /** Record that the notice was on screen. The first time is the one kept. */
  @Post('notices/:id')
  @HttpCode(200)
  async seen(@Req() req: ReqLike, @Param('id') id: string): Promise<{ ok: true }> {
    const notice = knownNotice(id);
    const userId = await this.person(req);
    await recordAnnouncementEvent(this.db, userId, noticeStateId(notice), 'seen', Date.now());
    return { ok: true };
  }
}
