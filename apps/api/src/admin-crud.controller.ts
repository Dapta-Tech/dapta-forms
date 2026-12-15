import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Logger,
  NotFoundException,
  Optional,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { Db, NotificationSetting } from '@quill/db';
import {
  changeMemberRole,
  claimAccountAttribution,
  createForm,
  getAccountBranding,
  mergeKitIntoBranding,
  defaultNotificationSetting,
  deleteForm,
  deleteNotificationSetting,
  discardDraft,
  duplicateForm,
  endGuidedOnboardingIfPublished,
  getAccountMember,
  getAccountPublicCode,
  getFormById,
  getNotificationSettings,
  inviteMember,
  listFormDeliveries,
  listForms,
  formResponseCounts,
  getAccountTimezone,
  listMembers,
  publishForm,
  removeMember,
  resetNotificationTemplate,
  saveDraftConfig,
  setFormSlug,
  slugify,
  setMemberStatus,
  updateForm,
  upsertNotificationSetting,
  withoutOwnedMirrorState,
  unpublishedShell,
  ONBOARDING_DEMO_VERSION,
  type CrudResult,
  getMemberProfileRaw,
  setMemberLocale,
  setMemberProfile,
  createFolder,
  deleteFolder,
  listFolders,
  renameFolder,
  setFormFolder,
} from '@quill/db';
import { revertForm } from '@quill/db';
import { withNewFormBranding } from '@quill/engine';
import { formLinks, resolveTimeZone, type FormLinks } from '@quill/shared';
import {
  defaultSubmissionTemplate,
  isSubmissionEmailKey,
  NOTIFICATION_TOKENS,
  SUBMISSION_EMAIL_KEYS,
  type SubmissionEmailKey,
} from '@quill/notifications';
import {
  attributionEventProps,
  attributionSchema,
  formInputSchema,
  publishFormInputSchema,
  formSlugInputSchema,
  extraOnePerFormDestination,
  maskConfigSecrets,
  memberInviteSchema,
  memberPatchSchema,
  notificationSettingPatchSchema,
  memberLocaleSchema,
  memberProfileSchema,
  onboardingCompleteSchema,
  onboardingProgressSchema,
  workspaceCreateSchema,
  workspaceRenameSchema,
  folderInputSchema,
  formCreateInputSchema,
  formFolderPatchSchema,
  workspaceTimezoneSchema,
  type FormConfig,
} from '@quill/types';
import { AdminService, onboardingDemoInputSchema } from './admin.service';
import { SubmissionService } from './submission.service';
import { AnalyticsService } from './analytics.service';
import { AuthService, type ReqLike } from './auth.service';
import { isAgentPrincipal } from './auth.provider';
import { createdVia } from './api-keys';
import { WorkspaceService } from './workspace.service';
import { EmailEffects } from './email-effects';
import { AnalyticsEffects } from './analytics-effects';
import { UploadService } from './upload.service';
import { unwrap } from './http';
import { parse } from './validation';
import { keyFormBodyIssues, keyNormalizedConfig } from './strict-config';
import {
  connectedDestinationProviders,
  unavailableDestinationProviders,
  connectionVerdict,
  INTEGRATION_NOT_CONNECTED,
  integrationsPageUrl,
} from './destination-connections';
import { goHighLevelMappingIssue } from './gohighlevel-mappings';
import type { ServerEnv } from '@quill/config/env';
import { assertAdmin, assertCanManageTarget, assertNotSelf, assertOwner } from './permissions';
import { parseBound, parseIntParam, parseKinds, parseOutboxStatuses, parseTimeZone } from './query-params';
import { parseSort, parseSubmissionFilter, workspaceZone, type FilterQuery } from './submission-filter';
import type { CaptchaVerifier } from './captcha';
import { AttributionService } from './attribution.service';
import { ReferralService } from './referral.service';
import { CAPTCHA, DB, ENV } from './tokens';

function unwrapCrud<T>(r: CrudResult<T>): T {
  if (r.ok) return r.value;
  if (r.reason === 'NOT_FOUND') throw new NotFoundException({ error: 'NOT_FOUND', message: 'Not found.' });
  throw new ConflictException({ error: r.reason, message: r.message ?? 'Conflict.' });
}

/** A form row as `getFormById` reads it. */
type FormRow = NonNullable<Awaited<ReturnType<typeof getFormById>>>;

/**
 * `unwrapCrud` for the editor's guarded writes: a STALE refusal carries the
 * row as it is NOW, so the client can tell "someone else changed the content"
 * from "only the stamp moved" (its own slug rename, a CRM mapping save) in one
 * round trip, and adopt the stamp or show the conflict accordingly.
 * `view` shapes that row like every other form response (the controller passes
 * its `formView`, so `current` carries `publicUrl` and `editorUrl` too).
 */
async function unwrapGuarded<T>(
  db: Db,
  accountId: string,
  id: string,
  r: CrudResult<T>,
  view: (form: FormRow) => unknown = maskForm,
): Promise<T> {
  if (!r.ok && r.reason === 'STALE') {
    const current = await getFormById(db, accountId, id);
    throw new ConflictException({
      error: 'STALE',
      message: r.message ?? 'This form was saved elsewhere since you loaded it.',
      updatedAt: current?.updatedAt ?? null,
      current: current ? await view(current) : null,
    });
  }
  return unwrapCrud(r);
}

/**
 * Mask webhook signing secrets in a form's config before it leaves the server to
 * the admin client. Every form-returning endpoint runs this so the plaintext
 * secret is never exposed in a READ; the integrations UI round-trips the sentinel
 * and the write layer restores the stored secret (see mergeWebhookSecrets). The
 * unpublished draft config gets the same treatment — a draft can carry webhook
 * destinations too.
 */
function maskForm<T extends { config: unknown; draftConfig?: unknown }>(form: T): T {
  return {
    ...form,
    config: maskConfigSecrets(form.config),
    ...(form.draftConfig != null ? { draftConfig: maskConfigSecrets(form.draftConfig) } : {}),
  };
}

/** Whether a stored config has spam protection switched on (strictly `true`). */
function hasCaptchaSwitch(config: unknown): boolean {
  const sp = (config as { spamProtection?: unknown } | null)?.spamProtection;
  return !!sp && typeof sp === 'object' && (sp as { captcha?: unknown }).captcha === true;
}

/** The client shape of a folder: the account id never leaves the server. */
function folderView(f: { id: string; name: string; createdAt: number; updatedAt: number }) {
  return { id: f.id, name: f.name, createdAt: f.createdAt, updatedAt: f.updatedAt };
}

/** The optional query of `GET /v1/forms`. */
export interface ListFormsQuery {
  counts?: unknown;
  from?: unknown;
  to?: unknown;
  tz?: unknown;
  sort?: unknown;
}

/** Host-authed CRUD for forms + submissions + members, and identity/vanity. */
@Controller('v1')
export class AdminCrudController {
  private readonly log = new Logger('AdminCrudController');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(AdminService) private readonly admin: AdminService,
    @Inject(SubmissionService) private readonly submissions: SubmissionService,
    @Inject(AnalyticsService) private readonly analytics: AnalyticsService,
    // Optional so existing direct constructions (tests) keep working; the module
    // always provides it in the running app.
    @Optional() @Inject(EmailEffects) private readonly emails?: EmailEffects,
    // `productAnalytics`, not `analytics` — `analytics` above is the FORM funnel
    // service (per-question drop-off shown to a form owner). This one is our own
    // telemetry about the people using the builder. Different audience entirely.
    @Optional() @Inject(AnalyticsEffects) private readonly productAnalytics?: AnalyticsEffects,
    // Last on purpose: existing tests construct this controller positionally.
    @Optional() @Inject(WorkspaceService) private readonly workspacesSvc?: WorkspaceService,
    // Deployment capability reporting only (`me`): whether file answers are
    // possible here at all. Optional for the same positional-construction
    // reason, and absent reads as "no uploads", which is the safe answer.
    @Optional() @Inject(UploadService) private readonly uploads?: UploadService,
    @Optional() @Inject(ENV) private readonly env?: ServerEnv,
    // Deployment capability reporting only (`me`): whether spam protection can
    // run here. Last and optional for the positional-construction reason; absent
    // reads as "not available", which is the safe answer.
    @Optional() @Inject(CAPTCHA) private readonly captcha?: CaptchaVerifier,
    // Workspace setting reporting only (`me`): whether this workspace's public
    // surfaces carry the "Made with dForms" attribution. Last and optional for
    // the positional reason; absent reads as showing, as before the setting.
    @Optional() @Inject(AttributionService) private readonly attribution?: AttributionService,
    // The person's referral link and progress (`me`). Last and optional for
    // the positional reason; absent reads as the program switched off.
    @Optional() @Inject(ReferralService) private readonly referrals?: ReferralService,
  ) {}

  /**
   * Adds `publicUrl` and `editorUrl` to forms of one account, so an API caller
   * (an agent, most of all) can hand a person the exact link instead of
   * guessing its shape. Built with the same `publicFormPath` every web surface
   * uses, on `PUBLIC_APP_URL`, naming the workspace by its canonical public
   * code (vanity slug first) and the form by its live slug. Without
   * `PUBLIC_APP_URL` both are null, and the account is not even read.
   *
   * Returns a function so a list pays for one account read, not one per form.
   */
  private async linker(
    accountId: string,
  ): Promise<<T extends { id: string; slug: string }>(form: T) => T & FormLinks> {
    const appUrl = this.env?.PUBLIC_APP_URL;
    const accountCode = appUrl?.trim() ? await getAccountPublicCode(this.db, accountId) : null;
    return (form) => ({ ...form, ...formLinks(appUrl, accountCode, form) });
  }

  /** One masked form as the admin API returns it: secrets masked, links added. */
  private async formView<T extends { id: string; slug: string; config: unknown; draftConfig?: unknown }>(
    accountId: string,
    form: T,
  ): Promise<T & FormLinks> {
    return (await this.linker(accountId))(maskForm(form));
  }

  private ws(): WorkspaceService {
    if (!this.workspacesSvc) throw new Error('WorkspaceService not wired');
    return this.workspacesSvc;
  }

  // --- Identity ----------------------------------------------------------
  @Get('me')
  async me(@Req() req: ReqLike) {
    const p = await this.auth.resolveHost(req);
    const view = await this.admin.me(p);
    if (!view) return view;
    // Staff of the deployment (by email domain, identity-backed only): the
    // switcher offers them the whole estate to search.
    const staff = this.workspacesSvc ? await this.workspacesSvc.isStaff(req) : false;
    // Whether this DEPLOYMENT can accept file answers, and how big. The builder
    // must not offer a question it cannot fulfil, and the size field has to show
    // the real ceiling rather than a number the API would then refuse. Reported
    // here, next to `staff`, because the editor already fetches this and a
    // capability the dashboard reads from its own env would be a second copy of
    // a switch that lives in the API.
    const uploads = {
      enabled: this.uploads?.enabled ?? false,
      maxFileMb: this.env?.UPLOAD_MAX_FILE_MB ?? 10,
    };
    // Whether spam protection can run on this DEPLOYMENT (it has challenge
    // keys). The editor disables the switch without it, for the same reason the
    // file question hides without a bucket: the API is the one authority.
    const captcha = { available: this.captcha?.enabled === true };
    // Whether this WORKSPACE's forms carry the attribution, by the same rule
    // the public payload uses. The builder disables the badge size when it is
    // hidden and shows the preview without it.
    // `attributionBadge`, not `attribution`: that key is the signup's UTM
    // record, already on `view`.
    const attributionBadge = { showing: this.attribution ? await this.attribution.showFor(p.accountId) : true };
    // The referral program, for the left menu: the person's link and progress,
    // keyed by the person rather than this workspace (ADR 0005). Switched off,
    // `{ enabled: false }` and nothing is written. An agent (API key, MCP) is
    // not a person sharing a link: it gets the program off and writes nothing.
    const referral =
      this.referrals && !isAgentPrincipal(p)
        ? await this.referrals.forMember(p.accountId, p.memberId)
        : { enabled: false };
    // The browser this dashboard load came from is the person's from now on
    // (0034): a referral signed up in it later is not credited to them.
    // Best-effort, never fails the page; nothing for an agent.
    if (this.referrals && !isAgentPrincipal(p)) await this.referrals.seenInBrowser(p);
    return { ...view, staff, uploads, captcha, attributionBadge, referral };
  }

  /**
   * Record where this workspace came from. First touch, once, ever.
   *
   * POSTed by the web the moment a login completes, carrying the acquisition
   * tags it stashed BEFORE bouncing to the identity provider. That bounce leaves
   * our origin, so the query string never comes back — this request is the only
   * point at which those values exist server-side. Miss it and the campaign that
   * paid for the signup is unrecoverable.
   *
   * `accountId` comes from the resolved principal, NEVER the body. The body is
   * attacker-supplied by definition (anyone can craft a link), so letting it name
   * an account would let a stranger overwrite someone else's attribution.
   *
   * Admin-gated like every other workspace-level write in this controller: a
   * plain `member` must not be able to rewrite the workspace's acquisition
   * record. The intended caller is a brand-new account whose first member IS the
   * owner, so the happy path is unaffected — and a 403 here cannot break the
   * login, because the web discards this response entirely.
   *
   * Past the principal checks it never throws on a bad payload and never blocks:
   * attribution is an observer of the product, not a participant. A login must
   * not fail because a UTM could not be stored, which is why a junk body gets
   * `{ recorded: false }` rather than a 400.
   */
  @Post('account/attribution')
  async recordAttribution(@Req() req: ReqLike, @Body() body: unknown) {
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    const parsed = attributionSchema.safeParse(body ?? {});
    if (!parsed.success) return { recorded: false };

    // Every field of the schema is nullable, so drop the empties BEFORE deciding
    // there is something to store. `{}` — and `{ utmSource: null }`, which a
    // hand-written body can produce — would otherwise SPEND the write-once claim
    // and the real campaign could never be recorded afterwards. The `typeof`
    // check is not decoration: `firstSeenAt` is a NUMBER, so a crafted
    // `{"firstSeenAt":0}` would survive a mere null-check and spend the claim
    // carrying nothing.
    const tags: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed.data)) {
      if (typeof value === 'string' && value !== '') tags[key] = value;
    }
    if (Object.keys(tags).length === 0) return { recorded: false };

    const first = await claimAccountAttribution(this.db, p.accountId, tags).catch((err) => {
      // Same shape as the activation claim: a lock or a dead connection must not
      // turn a completed login into a 500 on the way to the dashboard.
      this.log.warn(`attribution claim failed for account ${p.accountId}: ${String(err)}`);
      return false;
    });
    if (first && this.productAnalytics?.enabled) {
      await this.productAnalytics.captureForMember(
        'attribution_captured',
        p,
        attributionEventProps(tags),
      );
    }
    return { recorded: first };
  }

  // --- Onboarding (first-run wizard) ---------------------------------------

  /**
   * Record one screen's worth of onboarding progress.
   *
   * Called on EVERY advance, not just at the end, because a person who quits
   * halfway is the one the funnel is actually about — and they never reach the
   * end to be recorded. `accountId` comes from the principal, never the body.
   *
   * Admin-gated like every workspace-level write here: onboarding describes the
   * WORKSPACE, so an invited member must not be able to rewrite the owner's
   * answers. The intended caller is a brand-new account whose only member IS the
   * owner, so the happy path is untouched.
   *
   * Never throws on a bad payload. This runs behind a wizard the person cannot
   * skip; a 400 there is a dead end with no recovery, and losing one screen's
   * telemetry is strictly better than that. An unparseable body is reported as
   * `{ saved: false }` and the wizard carries on.
   */
  @Patch('account/onboarding')
  async saveOnboarding(@Req() req: ReqLike, @Body() body: unknown) {
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    const parsed = onboardingProgressSchema.safeParse(body ?? {});
    if (!parsed.success) return { saved: false, onboarding: null };
    const onboarding = await this.admin.saveOnboarding(p, parsed.data);
    return { saved: onboarding != null, onboarding };
  }

  /**
   * Finish the wizard: claim completion and create the first form from the
   * chosen template.
   *
   * `completed` is true ONLY for the caller whose claim won. A double-click or a
   * retried request gets `completed: false` with the winner's `formId`, so both
   * land on the same form and the account never ends up with two "first" ones.
   * Anything counting onboarding conversions must read this flag, not infer it
   * from a 200.
   *
   * A bad template id is a 400 here rather than a silent fallback: the person
   * PICKED something, and quietly building them a different form than the one
   * they chose is worse than telling them to pick again.
   */
  @Post('account/onboarding/complete')
  async completeOnboarding(@Req() req: ReqLike, @Body() body: unknown) {
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    const parsed = onboardingCompleteSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException({ error: 'INVALID_TEMPLATE', message: 'Unknown template.' });
    }

    // Settled once, so the event below describes the same flow that was stored.
    const input = await this.admin.honorHubFlow(p, parsed.data);
    const result = await this.admin.completeOnboarding(p, input);
    if (result.completed && this.productAnalytics?.enabled) {
      // Emitted server-side, from the CLAIM's winner, so the completion count is
      // the count of accounts that finished — not of browsers that reached the
      // last screen, which double-counts a retry and misses a closed tab.
      await this.productAnalytics.captureForMember('onboarding_completed', p, {
        template: parsed.data.template,
        form_id: result.formId,
        // Only on a shortened path: an ordinary completion's event is unchanged.
        ...(input.flow ? { flow: input.flow } : {}),
        // Only when the first form is left to the chat with Dapti.
        ...(input.start === 'chat' ? { start: 'chat' } : {}),
        // Only when the chat path made its demo draft.
        ...(result.demoFormId ? { demo_form_id: result.demoFormId } : {}),
      });
      // The wizard is the THIRD way a form is born, alongside `createForm` and
      // `duplicateForm`, and it has to announce itself the same way they do.
      //
      // Without this the activation funnel breaks for every account the wizard
      // creates: `form_created` is its second stage, the funnel is `ordered`,
      // and a stage that never fires makes every LATER stage unreachable. The
      // account would read as "signed up, never made a form" forever — while
      // holding a form the wizard built for it — and publishing or receiving a
      // response would not move it. Suppressing the demo seed made the wizard
      // the ONLY source of a first form, so this is the whole cohort, not an
      // edge case.
      //
      // Guarded on `formId` because a failed create still leaves the completion
      // claimed (see `completeOnboarding`), and announcing a form that does not
      // exist would put a phantom into the funnel.
      if (result.formId) {
        await this.productAnalytics.captureForMember('form_created', p, {
          form_id: result.formId,
          from_onboarding: true,
          template: parsed.data.template,
          via: createdVia(p),
        });
      }
      // The chat path's demo draft is a form born too, for the same reason: a
      // person who publishes it as it is must still reach the funnel's later
      // stages. `demo` tells it apart from a form the person asked for.
      if (result.demoFormId) {
        await this.productAnalytics.captureForMember('form_created', p, {
          form_id: result.demoFormId,
          from_onboarding: true,
          demo: true,
          demo_version: ONBOARDING_DEMO_VERSION,
          use_case: input.useCase ?? null,
          via: createdVia(p),
        });
      }
    }
    return result;
  }

  /**
   * The onboarding demo draft for the resource hub's script: a person who
   * signed up on their way to a playbook and takes the form its offer proposes
   * (`leads` or `feedback`) gets the same demo the wizard's chat path builds
   * (`onboarding-demo.ts`), once per workspace. Only for a workspace whose
   * wizard is done on the hub's flow: every other one already had its chance at
   * a demo (or a template form) when it finished, and the record it keeps must
   * never be handed back here as if it were a demo.
   *
   * `{ formId: null }` when there is none to give (not that flow, or deleted):
   * the script then goes on as it did before demos.
   */
  @Post('account/onboarding/demo')
  async onboardingDemo(@Req() req: ReqLike, @Body() body: unknown) {
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    const parsed = onboardingDemoInputSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException({ error: 'INVALID_USE_CASE', message: 'Unknown use case.' });
    }
    const result = await this.admin.hubOnboardingDemo(p, parsed.data);
    if (result.created && result.formId && this.productAnalytics?.enabled) {
      // A form born, like the chat path's demo (see `completeOnboarding`).
      await this.productAnalytics.captureForMember('form_created', p, {
        form_id: result.formId,
        from_onboarding: true,
        demo: true,
        demo_version: ONBOARDING_DEMO_VERSION,
        use_case: parsed.data.useCase,
        flow: 'hub',
        via: createdVia(p),
      });
    }
    return { formId: result.formId };
  }

  /**
   * "I'll finish later": the person leaves the guided onboarding, and their
   * dashboard's menu is back on every device (`guidedOnboarding` on /v1/me).
   *
   * Not admin-gated like the wizard's writes, on purpose. It only ever ends the
   * CALLER's own onboarding (the member id is in the write's guard), and a role
   * check here would keep without a menu a person whose role changed meanwhile.
   */
  @Post('account/onboarding/finish-later')
  @HttpCode(200)
  async finishOnboardingLater(@Req() req: ReqLike) {
    const p = await this.auth.resolveHost(req);
    await this.admin.finishOnboardingLater(p);
    return { ok: true };
  }

  /**
   * Every workspace this person can enter, for the switcher.
   *
   * Answered from the caller's HOME identity rather than the workspace they are
   * currently in — otherwise switching into a workspace would replace the list
   * with that workspace's own view and there would be no way back out.
   */
  @Get('workspaces')
  async workspaces(@Req() req: ReqLike) {
    return this.auth.listWorkspaces(req);
  }

  /** Same list, after forcing a re-read from the identity service (when there is one). */
  @Post('workspaces/refresh')
  @HttpCode(200)
  async refreshWorkspaces(@Req() req: ReqLike) {
    return this.ws().refresh(req);
  }

  /** Create a workspace with the caller as owner (upstream first when configured). */
  @Post('workspaces')
  @HttpCode(201)
  async createWorkspace(@Req() req: ReqLike, @Body() body: unknown) {
    const input = parse(workspaceCreateSchema, body);
    return this.ws().create(req, input);
  }

  /** Rename the workspace the caller is acting in (admin/owner). */
  @Patch('workspaces/current')
  async renameWorkspace(@Req() req: ReqLike, @Body() body: unknown) {
    const input = parse(workspaceRenameSchema, body);
    return this.ws().rename(req, input);
  }

  /**
   * Set the workspace's timezone (admin/owner). Its own route rather than a
   * field on `PATCH workspaces/current`: that one goes upstream to the identity
   * service, which has no zone, and this one never leaves this database.
   */
  @Patch('workspaces/current/timezone')
  async setWorkspaceTimezone(@Req() req: ReqLike, @Body() body: unknown) {
    const input = parse(workspaceTimezoneSchema, body);
    return this.ws().setTimezone(req, input);
  }

  /**
   * The caller is about to open this workspace. Membership is re-checked, and
   * the choice is remembered upstream so the Dapta app opens the same one.
   */
  @Post('workspaces/:id/enter')
  @HttpCode(200)
  async enterWorkspace(@Req() req: ReqLike, @Param('id') id: string) {
    return this.ws().enter(req, id);
  }

  /**
   * Type-to-find over the workspaces the caller may enter. Everyone gets their
   * own list filtered; the deployment's staff also get the estate (see
   * `WorkspaceService.search`).
   */
  @Get('workspaces/search')
  async searchWorkspaces(
    @Req() req: ReqLike,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const pageN = page ? Number(page) : undefined;
    const limitN = limit ? Number(limit) : undefined;
    return this.ws().search(req, {
      query: typeof q === 'string' ? q.slice(0, 120) : '',
      page: pageN && Number.isFinite(pageN) ? pageN : undefined,
      limit: limitN && Number.isFinite(limitN) ? limitN : undefined,
    });
  }

  /**
   * Staff only: open an estate workspace the caller holds no membership in.
   * The workspace is re-read upstream, projected, and the caller gets an
   * `access_grant = 'staff'` row (never on the team's roster).
   */
  @Post('workspaces/estate/:workspaceId/enter')
  @HttpCode(200)
  async enterEstateWorkspace(@Req() req: ReqLike, @Param('workspaceId') workspaceId: string) {
    return this.ws().enterEstateWorkspace(req, workspaceId);
  }

  /** This member's public page config (the raw blob, or null). */
  @Get('me/profile')
  async myProfile(@Req() req: ReqLike) {
    const p = await this.auth.resolveHost(req);
    const member = await getAccountMember(this.db, p.accountId, p.memberId);
    if (!member) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Not found.' });
    const raw = await getMemberProfileRaw(this.db, p.accountId, p.memberId);
    return { handle: member.handle, profile: raw };
  }

  /**
   * Replace this member's public page. A null body removes it entirely, which is
   * the same thing as never having had one — the page goes back to 404-ing.
   *
   * Scoped to the CALLER's own member row, never an id from the request: your
   * public page is yours, and an admin editing a teammate's bio is a different
   * feature with different consent.
   */
  @Put('me/profile')
  async saveMyProfile(@Req() req: ReqLike, @Body() body: unknown) {
    const p = await this.auth.resolveHost(req);
    const raw = (body as { profile?: unknown } | null)?.profile ?? null;
    const profile = raw == null ? null : parse(memberProfileSchema, raw);
    await setMemberProfile(this.db, p.accountId, p.memberId, profile);
    return { ok: true, profile };
  }

  /**
   * The language this person reads the product in.
   *
   * Scoped to the CALLER's own member row, like the profile above and for the
   * same reason: language is personal, and an admin setting a teammate's is a
   * different feature. That is also why it is not gated on `assertAdmin` - the
   * plainest member of a workspace still gets to choose what language they read.
   *
   * The web app keeps a cookie too, and the cookie is what every page actually
   * renders from. This row is the durable copy: it survives a new browser, and
   * it is the value `email-effects` reads to write the owner's submission notice
   * in the right language.
   */
  @Put('me/locale')
  async setMyLocale(@Req() req: ReqLike, @Body() body: unknown) {
    const p = await this.auth.resolveHost(req);
    const { locale } = parse(memberLocaleSchema, body);
    await setMemberLocale(this.db, p.accountId, p.memberId, locale);
    return { ok: true, locale };
  }

  @Get('vanity')
  async vanity(@Req() req: ReqLike) {
    const p = await this.auth.resolveHost(req);
    return this.admin.vanityStatus(p);
  }

  @Put('vanity')
  async setVanity(@Req() req: ReqLike, @Body() body: { slug?: string | null }) {
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    const out = await this.admin.setVanity(p, body?.slug ?? null);
    if (!out.ok) throw new ConflictException({ error: out.reason, message: 'Cannot set vanity slug.' });
    return out;
  }

  // --- Forms -------------------------------------------------------------
  /**
   * The workspace's forms, most recently updated first. Without a query the
   * answer is exactly what it always was. With `counts=1`, a `from`/`to`
   * window or `sort=responses`, each form also carries `responses`: how
   * many it has (all, completed, partial), when the latest came in, and the
   * same counts for responses STARTED in the window (`inRange`, null without
   * one), all counted in one grouped query. The window reads like the
   * Responses table's (`YYYY-MM-DD` in `tz`, else the workspace's zone, or
   * epoch ms), so a count here equals that table's total for the same days.
   * `sort=responses` puts the most responses first (in the window when one
   * is given), the most recently updated first among equals.
   */
  @Get('forms')
  async listForms(@Req() req: ReqLike, @Query() query: ListFormsQuery = {}) {
    const p = await this.auth.resolveHost(req);
    const link = await this.linker(p.accountId);
    const forms = (await listForms(this.db, p.accountId)).map(link);
    if (Array.isArray(query.from) || Array.isArray(query.to)) {
      throw new BadRequestException({ error: 'BAD_REQUEST', message: 'Send from and to once each.' });
    }
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    const from = str(query.from);
    const to = str(query.to);
    const byResponses = str(query.sort) === 'responses';
    const counts = str(query.counts);
    if (!byResponses && from === undefined && to === undefined && counts !== '1' && counts !== 'true') return forms;
    const zone =
      from !== undefined || to !== undefined
        ? resolveTimeZone(parseTimeZone(str(query.tz)) ?? (await getAccountTimezone(this.db, p.accountId)), (m) =>
            this.log.warn(m),
          )
        : 'UTC';
    const range = { from: parseBound(from, false, zone), to: parseBound(to, true, zone) };
    // A window that cannot be read must not turn into all time without a word.
    if ((from !== undefined && range.from == null) || (to !== undefined && range.to == null)) {
      throw new BadRequestException({
        error: 'BAD_REQUEST',
        message: 'from and to take epoch milliseconds, an ISO date-time or YYYY-MM-DD.',
      });
    }
    const byForm = await formResponseCounts(this.db, p.accountId, range);
    const windowed = range.from != null || range.to != null;
    const withCounts = forms.map((f) => {
      const c = byForm.get(f.id);
      return {
        ...f,
        responses: {
          total: c?.total ?? 0,
          completed: c?.completed ?? 0,
          partial: c?.partial ?? 0,
          lastAt: c?.lastAt ?? null,
          inRange: windowed ? (c?.inRange ?? { total: 0, completed: 0, partial: 0 }) : null,
        },
      };
    });
    if (!byResponses) return withCounts;
    // Stable: equal counts keep the list's own order (most recently updated first).
    const key = (f: (typeof withCounts)[number]) => f.responses.inRange?.total ?? f.responses.total;
    return [...withCounts].sort((a, b) => key(b) - key(a));
  }

  @Get('forms/:id')
  async getForm(@Req() req: ReqLike, @Param('id') id: string) {
    const p = await this.auth.resolveHost(req);
    const f = await getFormById(this.db, p.accountId, id);
    if (!f) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Not found.' });
    return this.formView(p.accountId, f);
  }

  @Post('forms')
  @HttpCode(201)
  async createForm(@Req() req: ReqLike, @Body() body: unknown) {
    const p = await this.auth.resolveHost(req);
    // The create schema (not the shared input one): only creation may name a
    // folder; PUT /v1/forms/:id never moves a form, PATCH /forms/:id/folder does.
    const input = parse(
      formCreateInputSchema,
      body,
      await keyFormBodyIssues(this.db, p, body, { requireSteps: false, storesDestinations: true }),
    );
    // The other path that AUTHORS a `destinations` array (PUT /forms/:id stages
    // a draft, and drafts strip the key; duplicate copies stored state and is
    // exempt — see `hasExtraHubspotDestination`). Same one-HubSpot rule as
    // PUT /forms/:id/destinations — enforced here rather than in the schema so
    // stored configs that already carry two keep parsing.
    // The same rule covers Salesforce and HighLevel: two destinations draining
    // in parallel would both look the respondent up, both find nothing, and
    // both create a record.
    const extra = extraOnePerFormDestination((input.config as { destinations?: unknown } | undefined)?.destinations);
    if (extra) throw new BadRequestException({ error: 'BAD_REQUEST', message: extra.message });
    // HighLevel custom-field types, as on PUT /forms/:id/destinations (nothing stored yet).
    const ghlIssue = goHighLevelMappingIssue((input.config as { destinations?: unknown } | undefined)?.destinations);
    if (ghlIssue) throw new BadRequestException({ error: 'BAD_REQUEST', message: ghlIssue.message, path: ghlIssue.path });
    // A Sheets or Salesforce destination with no connection behind it would
    // deliver into nothing, exactly as on PUT /forms/:id/destinations, so the
    // same rule runs here with nothing stored to compare against: every
    // enabled entry is new. An agent is refused, a session is warned.
    // Duplicate is exempt on purpose: it copies a form of the SAME account,
    // whose connections are the same ones, so the copy promises nothing the
    // source does not, and the source's entries are stored state, which this
    // rule never refuses.
    const sentDestinations = (input.config as { destinations?: unknown } | undefined)?.destinations;
    const verdict = Array.isArray(sentDestinations)
      ? connectionVerdict({
          incoming: sentDestinations,
          stored: [],
          connected: await connectedDestinationProviders(this.db, p.accountId, this.env),
          unavailable: unavailableDestinationProviders(this.env),
          agent: isAgentPrincipal(p),
          integrationsUrl: integrationsPageUrl(this.env?.PUBLIC_APP_URL),
          strip: (e) => e,
        })
      : { refusal: null, warnings: [] };
    if (verdict.refusal) {
      throw new BadRequestException({
        error: INTEGRATION_NOT_CONNECTED,
        message: verdict.refusal.message,
        provider: verdict.refusal.type,
        index: verdict.refusal.index,
        integrationsUrl: verdict.refusal.integrationsUrl,
        unavailable: verdict.refusal.unavailable,
      });
    }
    // New forms are born on-brand: snapshot the workspace brand kit into the
    // initial config's `branding`. Server-side so API-created forms inherit the
    // kit exactly like dashboard-created ones. Caller-supplied branding wins
    // over the kit (explicit input beats a default).
    const kit = await getAccountBranding(this.db, p.accountId);
    // The HubSpot mirror's `formGuid`/`formSignature` belong to the form that
    // made them (a copied config would aim this one at it), as on duplicate.
    let config: unknown = withoutOwnedMirrorState(keyNormalizedConfig(p, input.config));
    if (kit) {
      const base =
        config && typeof config === 'object' && !Array.isArray(config)
          ? (config as Record<string, unknown>)
          : { version: 1, steps: [] };
      const own =
        base.branding && typeof base.branding === 'object' && !Array.isArray(base.branding)
          ? (base.branding as Record<string, unknown>)
          : {};
      config = { ...base, branding: { ...mergeKitIntoBranding(null, kit.config), ...own } };
    }
    // Then whatever neither the caller nor the kit chose is filled with the dForms
    // colours. This is the ONLY place the new look enters: a form that stored no
    // colours still renders the dark, lime look it was designed on, so "absent"
    // keeps its old meaning and only forms born here get the new one.
    config = withNewFormBranding(config);
    // `p.memberId` and `createdVia` come from the resolved principal, never the body.
    const via = createdVia(p);
    // `publish: false`: born unpublished. Everything above ran on the config as
    // sent (the same checks, the same brand kit), and it becomes the draft; the
    // live config is an empty shell, so the public link shows nothing of it
    // until POST /v1/forms/:id/publish.
    const unpublished = input.publish === false;
    const { publish: _publish, ...fields } = input;
    const created = unwrapCrud(
      await createForm(
        this.db,
        p.accountId,
        unpublished
          ? { ...fields, config: unpublishedShell(config), draftConfig: config, createdVia: via }
          : { ...fields, config, createdVia: via },
        p.memberId,
      ),
    );
    await this.productAnalytics?.captureForMember('form_created', p, {
      form_id: created.id,
      via,
      ...(unpublished ? { unpublished: true } : {}),
    });
    const view = await this.formView(p.accountId, created);
    return verdict.warnings.length ? { ...view, warnings: verdict.warnings } : view;
  }

  /**
   * Update a form. Draft→publish split: `name`/`slug` are METADATA and apply to
   * the live row immediately (they never lived in the config, so there is
   * nothing to stage); `config` is stored as an UNPUBLISHED draft via
   * `saveDraftConfig` — the live config the public renderer serves is untouched
   * until POST /v1/forms/:id/publish copies the draft over it.
   *
   * `slug` is still accepted here (it always was, and an API-key integration may
   * be sending it), routed through `setFormSlug` rather than written as a
   * column, so it retires the old value into the alias ledger exactly like the
   * dedicated endpoint below. There is one rename implementation, not two.
   *
   * Two details keep that from being a breaking change for callers who were
   * already sending it:
   *
   * - **It runs FIRST.** A rename is the only part of this request that can be
   *   refused, and the three writes are not a transaction. Applying `name`
   *   first meant a 409 on the slug left the name committed and the config
   *   draft silently dropped: a request that reported failure and changed the
   *   form anyway. Refusing before anything is written restores the
   *   all-or-nothing this endpoint had when the clash check lived inside
   *   `updateForm`.
   * - **It is slugified, not validated.** This path used to accept `Talk To
   *   Sales` and store `talk-to-sales`; `setFormSlug` alone would now 409 it.
   *   Tightening a field that has been lenient since it shipped would break the
   *   integrations the field is being kept for, so the leniency stays here.
   *   `PUT /v1/forms/:id/slug` is the strict one, because a person is typing
   *   into it and silently rewriting what they typed is the worse answer there.
   */
  @Put('forms/:id')
  async updateForm(@Req() req: ReqLike, @Param('id') id: string, @Body() body: unknown) {
    const p = await this.auth.resolveHost(req);
    const { config: sent, slug, expectedUpdatedAt, ...meta } = parse(
      formInputSchema.partial(),
      body,
      await keyFormBodyIssues(this.db, p, body, { requireSteps: true, storesDestinations: false, formId: id }),
    );
    const config = keyNormalizedConfig(p, sent);
    if (slug !== undefined) {
      unwrapCrud(await setFormSlug(this.db, p.accountId, id, slugify(slug)));
    }
    // Returns the row even with nothing to patch, so it stays the single read
    // that answers NOT_FOUND for this route. Guarded by the client's stamp. A
    // metadata write that LANDS moves the stamp, so the draft write on the same
    // request checks against the one it just produced; a request with no
    // metadata wrote nothing, and the draft still checks the client's own
    // stamp (reading it off the row here would wave every stale draft through).
    const view = (f: FormRow) => this.formView(p.accountId, f);
    let updated = await unwrapGuarded(
      this.db,
      p.accountId,
      id,
      await updateForm(this.db, p.accountId, id, meta, expectedUpdatedAt),
      view,
    );
    if (config !== undefined) {
      const metaWrote = meta.name !== undefined;
      const stamp =
        expectedUpdatedAt === undefined ? undefined : metaWrote ? updated.updatedAt : expectedUpdatedAt;
      updated = await unwrapGuarded(
        this.db,
        p.accountId,
        id,
        await saveDraftConfig(this.db, p.accountId, id, config, stamp),
        view,
      );
    }
    return this.formView(p.accountId, updated);
  }

  /**
   * Rename a form's public URL.
   *
   * Its own route rather than a field on the autosave above, because the two are
   * different acts. `PUT /v1/forms/:id` fires on a debounce while somebody types
   * in the builder; this one runs when they deliberately confirm a new link, and
   * it has a consequence a keystroke must never trigger: the previous slug is
   * retired into `form_alias`, where it keeps answering forever.
   *
   * Same role gate as editing the form: any resolved member of the account. A
   * member who can already rewrite every question and publish the result
   * controls what that URL serves, so gating only the URL would add friction
   * without adding safety.
   *
   * 409 on both failure modes, distinguished by `error`: SLUG_TAKEN (another
   * form in this account holds it, live or retired) and SLUG_INVALID (shape).
   */
  @Put('forms/:id/slug')
  async updateFormSlug(@Req() req: ReqLike, @Param('id') id: string, @Body() body: unknown) {
    const p = await this.auth.resolveHost(req);
    const { slug } = parse(formSlugInputSchema, body);
    return this.formView(p.accountId, unwrapCrud(await setFormSlug(this.db, p.accountId, id, slug)));
  }

  @Post('forms/:id/duplicate')
  @HttpCode(201)
  async duplicateForm(@Req() req: ReqLike, @Param('id') id: string) {
    const p = await this.auth.resolveHost(req);
    // Duplicating is the OTHER way a form is born in the builder. Without this
    // it would be the one creation path with no author and no funnel event.
    const via = createdVia(p);
    const copy = unwrapCrud(await duplicateForm(this.db, p.accountId, id, p.memberId, via));
    await this.productAnalytics?.captureForMember('form_created', p, {
      form_id: copy.id,
      from_duplicate: true,
      via,
    });
    return this.formView(p.accountId, copy);
  }

  /**
   * Publish a form's pending draft (draft_config → config, stamp published_at,
   * clear the draft; a no-op when no draft is pending). Same role gate as
   * PUT /v1/forms/:id — any resolved host member, scoped to their account.
   */
  @Post('forms/:id/publish')
  async publishForm(@Req() req: ReqLike, @Param('id') id: string, @Body() body?: unknown) {
    const p = await this.auth.resolveHost(req);
    const { expectedUpdatedAt } = parse(publishFormInputSchema, body ?? {});
    // Read the PRIOR state before publishing: `published_at` is about to be
    // stamped, so after the call every publish looks like the first one.
    // Republishing an existing form is not a new conversion, and counting it as
    // one would make the funnel improve the more a happy customer edits.
    // Gated: a deployment without analytics must not pay for this read.
    const before = this.productAnalytics?.enabled
      ? await getFormById(this.db, p.accountId, id)
      : null;
    const result = await publishForm(this.db, p.accountId, id, expectedUpdatedAt);
    const published = await unwrapGuarded(this.db, p.accountId, id, result, (f) => this.formView(p.accountId, f));
    // `result.published` comes from the UPDATE's own RETURNING, so it is true
    // exactly on the call that copied the draft over. Reading the row BEFORE and
    // deciding here would be a read-then-act: two concurrent publishes both saw
    // a pending draft and both counted a first-publish conversion — the same
    // class of bug the activation claim exists to kill, one function over.
    // `result.ok` is redundant at runtime — `unwrapCrud` already threw on
    // failure — but it is what narrows the union so `published` is readable.
    if (result.ok && result.published) {
      await this.productAnalytics?.captureForMember('form_published', p, {
        form_id: id,
        is_first_publish: before?.publishedAt == null,
        // The owner's switch as published, whether or not this deployment can
        // run it: adoption of the feature, not coverage.
        has_captcha: hasCaptchaSwitch(published.config),
        via: createdVia(p),
      });
    }
    return this.formView(p.accountId, published);
  }

  /**
   * Drop a form's pending draft so the editor and the next publish start from
   * the live config again. The public form, the version kept for a revert and
   * the publish dates do not change. A no-op without a draft, and guarded by
   * `expectedUpdatedAt` like a publish (409 STALE when the form was saved
   * since). Same gate as publishing, and an API key may call it: an agent that
   * saved the wrong draft needs a way to undo exactly that, which a revert
   * (it changes what is live) is not.
   */
  @Post('forms/:id/discard-draft')
  @HttpCode(200)
  async discardDraft(@Req() req: ReqLike, @Param('id') id: string, @Body() body?: unknown) {
    const p = await this.auth.resolveHost(req);
    const { expectedUpdatedAt } = parse(publishFormInputSchema, body ?? {});
    const view = (f: FormRow) => this.formView(p.accountId, f);
    return view(await unwrapGuarded(this.db, p.accountId, id, await discardDraft(this.db, p.accountId, id, expectedUpdatedAt), view));
  }

  /**
   * Put the previously published version back live: the live config and the
   * previous one swap, so reverting twice undoes the revert. Destinations stay
   * as they are now and a pending draft is untouched (see `revertForm`).
   * 409 NOTHING_TO_REVERT when the form was never published over an earlier
   * version. Same gate as publishing, and an API key may call it.
   */
  @Post('forms/:id/revert')
  @HttpCode(200)
  async revertForm(@Req() req: ReqLike, @Param('id') id: string) {
    const p = await this.auth.resolveHost(req);
    const result = await revertForm(this.db, p.accountId, id);
    if (!result.ok && result.reason === 'NOTHING_TO_REVERT') {
      throw new ConflictException({ error: 'NOTHING_TO_REVERT', message: result.message });
    }
    const view = (f: FormRow) => this.formView(p.accountId, f);
    return view(await unwrapGuarded(this.db, p.accountId, id, result, view));
  }

  @Delete('forms/:id')
  @HttpCode(204)
  async deleteForm(@Req() req: ReqLike, @Param('id') id: string) {
    const p = await this.auth.resolveHost(req);
    const existing = await getFormById(this.db, p.accountId, id);
    if (!existing) return; // idempotent — already gone (204)
    // A form that was published ends the guided onboarding even if nobody
    // loaded the dashboard in between. Never a reason to keep the form.
    await endGuidedOnboardingIfPublished(this.db, p.accountId).catch((err: unknown) =>
      this.log.warn(`failed to end the guided onboarding of ${p.accountId}: ${String(err)}`),
    );
    await deleteForm(this.db, p.accountId, id);
  }

  // --- Form folders (0021) ----------------------------------------------------
  //
  // Organising forms is the same right as creating them: any active member of
  // the workspace, no admin gate (mirrors POST /v1/forms above).

  /** The account's folders, alphabetically. */
  @Get('folders')
  async listFolders(@Req() req: ReqLike) {
    const p = await this.auth.resolveHost(req);
    return (await listFolders(this.db, p.accountId)).map(folderView);
  }

  /** Create a folder. 409 NAME_TAKEN when the account already has that name (case-insensitively). */
  @Post('folders')
  @HttpCode(201)
  async createFolder(@Req() req: ReqLike, @Body() body: unknown) {
    const p = await this.auth.resolveHost(req);
    const input = parse(folderInputSchema, body);
    return folderView(unwrapCrud(await createFolder(this.db, p.accountId, input.name)));
  }

  /** Rename a folder. 404 for another account's folder, 409 NAME_TAKEN on a clash. */
  @Patch('folders/:id')
  async renameFolder(@Req() req: ReqLike, @Param('id') id: string, @Body() body: unknown) {
    const p = await this.auth.resolveHost(req);
    const input = parse(folderInputSchema, body);
    return folderView(unwrapCrud(await renameFolder(this.db, p.accountId, id, input.name)));
  }

  /** Delete a folder: its forms are unfiled, never deleted. Idempotent (204 either way). */
  @Delete('folders/:id')
  @HttpCode(204)
  async deleteFolder(@Req() req: ReqLike, @Param('id') id: string) {
    const p = await this.auth.resolveHost(req);
    await deleteFolder(this.db, p.accountId, id);
  }

  /** File a form in a folder (null unfiles). 404 for a form or folder outside the account. */
  @Patch('forms/:id/folder')
  async setFormFolder(@Req() req: ReqLike, @Param('id') id: string, @Body() body: unknown) {
    const p = await this.auth.resolveHost(req);
    const input = parse(formFolderPatchSchema, body);
    return unwrapCrud(await setFormFolder(this.db, p.accountId, id, input.folderId));
  }

  /**
   * A page of a form's submissions. Optional query: `status`
   * (all|completed|partial), `from`/`to` (epoch ms or YYYY-MM-DD, bound by
   * startedAt), `limit`/`offset`. Returns a paginated envelope `{ items, total,
   * limit, offset }` so the admin table can render page counts.
   */
  /**
   * One uploaded file on one submission: a signed, short-lived download URL,
   * and a second one to render it in place when its type allows that.
   *
   * Returns URLs rather than redirecting: the dashboard opens them itself, so
   * the link never lands in the browser's history or in a referrer, and a stale
   * page cannot re-follow a redirect whose signature has since expired.
   */
  @Get('forms/:id/submissions/:submissionId/files/:stepKey')
  async submissionFile(
    @Req() req: ReqLike,
    @Param('submissionId') submissionId: string,
    @Param('stepKey') stepKey: string,
  ) {
    const p = await this.auth.resolveHost(req);
    if (!this.uploads) throw new NotFoundException({ error: 'NOT_FOUND', message: 'File uploads are not enabled.' });
    // `unwrap`, not a blanket NotFoundException: "no such file" and "storage is
    // unreachable" are different answers, and collapsing them would tell an
    // owner their file is gone during an outage.
    return unwrap(await this.uploads.submissionFile(p.accountId, submissionId, stepKey));
  }

  /**
   * A page of the form's submissions under the table's filter and sort (see
   * `parseSubmissionFilter`): status, a `started_at` window in the workspace's
   * zone, score bounds, and answer filters checked against this form's steps.
   */
  @Get('forms/:id/submissions')
  async formSubmissions(
    @Req() req: ReqLike,
    @Param('id') id: string,
    @Query() query: FilterQuery & { limit?: string; offset?: string },
  ) {
    const p = await this.auth.resolveHost(req);
    const f = await getFormById(this.db, p.accountId, id);
    if (!f) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Not found.' });
    const config = f.config as FormConfig;
    const zone = await workspaceZone(this.db, p.accountId, (m) => this.log.warn(m));
    return this.analytics.submissionsPage(id, {
      ...parseSubmissionFilter(query, config, zone),
      sort: parseSort(query.sort, config),
      limit: parseIntParam(typeof query.limit === 'string' ? query.limit : undefined),
      offset: parseIntParam(typeof query.offset === 'string' ? query.offset : undefined),
    });
  }

  /**
   * This form's deliveries, newest first.
   *
   * A side-effect that died — an expired CRM token, a disconnected scheduling
   * provider, a form with no resolvable respondent email — used to exist only in
   * server logs, so a form could stop syncing leads while every visible signal
   * said it was working.
   *
   * `?kind=` and `?status=` narrow it (comma-separated). Both are optional and
   * the defaults are the ORIGINAL behaviour — every kind, failures only — so a
   * caller written before the per-integration history keeps getting exactly what
   * it got. `?status=done,failed,…` is what turns this from a failure list into
   * a history.
   */
  @Get('forms/:id/deliveries')
  async formDeliveries(
    @Req() req: ReqLike,
    @Param('id') id: string,
    @Query('limit') limit?: string,
    @Query('kind') kind?: string,
    @Query('status') status?: string,
  ) {
    const p = await this.auth.resolveHost(req);
    // Account scoping twice on purpose: the form lookup proves this caller owns
    // the form, and the query itself is filtered by account_id in SQL.
    const f = await getFormById(this.db, p.accountId, id);
    if (!f) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Not found.' });
    const items = await listFormDeliveries(this.db, p.accountId, id, {
      kinds: parseKinds(kind),
      statuses: parseOutboxStatuses(status),
      limit: parseIntParam(limit) ?? 50,
    });
    return { items };
  }

  // --- Members (workspace roster; admin/owner-only) ----------------------
  //
  // With the identity service configured (0015) the roster IS the upstream
  // workspace's `users[]`, invitations live upstream (their email included),
  // and every change goes upstream first. Without it (forks, dev stub) the
  // local model below is the whole story. `hasUpstream` is what decides.
  @Get('members')
  async members(@Req() req: ReqLike) {
    if (this.workspacesSvc && (await this.workspacesSvc.hasUpstream(req))) {
      return this.workspacesSvc.roster(req);
    }
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    return listMembers(this.db, p.accountId);
  }

  /** Pending invitations (upstream-only; empty without an identity service). */
  @Get('invitations')
  async invitations(@Req() req: ReqLike) {
    if (this.workspacesSvc && (await this.workspacesSvc.hasUpstream(req))) {
      return this.workspacesSvc.listInvitations(req);
    }
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    return [];
  }

  @Post('invitations/:id/resend')
  @HttpCode(200)
  async resendInvitation(@Req() req: ReqLike, @Param('id') id: string) {
    return this.ws().resendInvitation(req, id);
  }

  @Post('members')
  @HttpCode(201)
  async inviteMember(@Req() req: ReqLike, @Body() body: unknown) {
    const input = parse(memberInviteSchema, body);
    if (this.workspacesSvc && (await this.workspacesSvc.hasUpstream(req))) {
      const invited = await this.workspacesSvc.inviteUpstream(req, input);
      // Who invited whom, for the referral program: the identity service's
      // invitation has no inviter. After the invitation went out; never throws.
      if (this.referrals?.enabled) {
        const inviter = await this.auth.resolveHost(req).catch(() => null);
        if (inviter) await this.referrals.recordInvite(inviter, invited.email ?? input.email);
      }
      return invited;
    }
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    const member = unwrapCrud(await inviteMember(this.db, p.accountId, input));
    await this.referrals?.recordInvite(p, member.email ?? input.email);
    // Tell them. Until now the row was created and nobody was ever notified.
    // Enqueued (never sent inline) and fire-and-forget: a mail provider being
    // down must not fail an invite that already succeeded.
    const inviter = await getAccountMember(this.db, p.accountId, p.memberId);
    void this.emails?.enqueueMemberInvited({
      accountId: p.accountId,
      memberId: member.id,
      to: member.email ?? input.email,
      invitedBy: inviter?.displayName ?? inviter?.email ?? null,
      locale: null,
    });
    return member;
  }

  @Patch('members/:id')
  async updateMember(@Req() req: ReqLike, @Param('id') id: string, @Body() body: unknown) {
    const input = parse(memberPatchSchema, body);
    if (this.workspacesSvc && (await this.workspacesSvc.hasUpstream(req))) {
      return this.workspacesSvc.updateMemberUpstream(req, id, input);
    }
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    assertNotSelf(p, id);
    const target = await getAccountMember(this.db, p.accountId, id);
    if (!target) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Not found.' });
    assertCanManageTarget(p, target, { toRole: input.role });
    let updated = target;
    if (input.role !== undefined) updated = unwrapCrud(await changeMemberRole(this.db, p.accountId, id, input.role));
    if (input.status !== undefined) updated = unwrapCrud(await setMemberStatus(this.db, p.accountId, id, input.status));
    return updated;
  }

  /**
   * Remove a member. OWNER-only (an admin may invite, promote, demote and
   * disable, but not remove) — the identity service's rule, applied on the
   * local path too so a fork and an identity-backed deployment agree. An
   * `invited` row is an invitation, not a membership: retracting one is the
   * inviter's call, so an admin may remove those.
   */
  @Delete('members/:id')
  @HttpCode(200)
  async removeMember(@Req() req: ReqLike, @Param('id') id: string) {
    if (this.workspacesSvc && (await this.workspacesSvc.hasUpstream(req))) {
      return this.workspacesSvc.removeMemberUpstream(req, id);
    }
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    assertNotSelf(p, id);
    const target = await getAccountMember(this.db, p.accountId, id);
    if (!target) {
      assertOwner(p);
      return { ok: true }; // idempotent — already gone
    }
    if (target.status !== 'invited') assertOwner(p);
    assertCanManageTarget(p, target);
    unwrapCrud(await removeMember(this.db, p.accountId, id));
    return { ok: true };
  }

  // --- Notification emails (Settings → Notifications; admin/owner-only) ---
  //
  // The two submission emails the platform sends, each with a per-account toggle
  // plus an optional custom subject/body (plain text with {{token}} markers). A
  // stored subject/body of null means "shipped default" — the send path falls
  // back to the code template. Every route resolves the principal and scopes to
  // its account (never cross-account), and is admin/owner-gated like /v1/members.

  /** The two settings (stored overrides + the shipped default copy the UI shows). */
  @Get('notifications')
  async notifications(@Req() req: ReqLike) {
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    const stored = await getNotificationSettings(this.db, p.accountId);
    return {
      settings: SUBMISSION_EMAIL_KEYS.map((key) =>
        this.notificationView(key, stored.get(key) ?? defaultNotificationSetting(key)),
      ),
    };
  }

  /** Toggle / override one email's copy. `null` subject|body resets that field. */
  @Put('notifications/:emailKey')
  async updateNotification(
    @Req() req: ReqLike,
    @Param('emailKey') emailKey: string,
    @Body() body: unknown,
  ) {
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    const key = this.parseEmailKey(emailKey);
    const patch = this.parseNotificationPatch(key, body);
    const updated = await upsertNotificationSetting(this.db, p.accountId, key, patch);
    return this.notificationView(key, updated);
  }

  /** Reset one email's subject+body to the shipped default (keeps the toggle). */
  @Post('notifications/:emailKey/reset')
  async resetNotification(@Req() req: ReqLike, @Param('emailKey') emailKey: string) {
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    const key = this.parseEmailKey(emailKey);
    const updated = await resetNotificationTemplate(this.db, p.accountId, key);
    return this.notificationView(key, updated);
  }

  // --- Per-form notification overrides (editor → Connect → Emails) --------
  //
  // A form may pin its own copy of either submission email, overriding the
  // account-level template (Typeform's per-form Follow-ups model). Send-time
  // precedence is form → account → stock, per field; a form row's `enabled`
  // wins outright when the row exists. Same admin/owner gate as the account
  // routes, PLUS the form must belong to the principal's account (the standard
  // forms-route scoping: getFormById(accountId, id) or 404).

  /** Both emails: the account-level baseline + this form's override (if any). */
  @Get('forms/:id/notifications')
  async formNotifications(@Req() req: ReqLike, @Param('id') id: string) {
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    await this.assertOwnForm(p.accountId, id);
    return { settings: await this.formNotificationViews(p.accountId, id) };
  }

  /** Create/update this form's override for one email (subject/body/enabled). */
  @Put('forms/:id/notifications/:emailKey')
  async updateFormNotification(
    @Req() req: ReqLike,
    @Param('id') id: string,
    @Param('emailKey') emailKey: string,
    @Body() body: unknown,
  ) {
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    await this.assertOwnForm(p.accountId, id);
    const key = this.parseEmailKey(emailKey);
    const patch = this.parseNotificationPatch(key, body);
    await upsertNotificationSetting(this.db, p.accountId, key, patch, Date.now(), id);
    return (await this.formNotificationViews(p.accountId, id)).find((v) => v.emailKey === key)!;
  }

  /** Remove this form's override — the form fully inherits the account setting. */
  @Post('forms/:id/notifications/:emailKey/reset')
  async resetFormNotification(
    @Req() req: ReqLike,
    @Param('id') id: string,
    @Param('emailKey') emailKey: string,
  ) {
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    await this.assertOwnForm(p.accountId, id);
    const key = this.parseEmailKey(emailKey);
    await deleteNotificationSetting(this.db, p.accountId, key, id);
    return (await this.formNotificationViews(p.accountId, id)).find((v) => v.emailKey === key)!;
  }

  /** 404 unless the form exists in the principal's account (standard scoping). */
  private async assertOwnForm(accountId: string, formId: string): Promise<void> {
    const f = await getFormById(this.db, accountId, formId);
    if (!f) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Not found.' });
  }

  /**
   * The per-form view for both emails: the effective ACCOUNT-level template
   * (stored override or nulls = stock), whether a form override exists, and the
   * override values — plus the same defaults + token catalog the account view
   * carries, so the Connect-tab editor renders with one payload.
   */
  private async formNotificationViews(accountId: string, formId: string) {
    const account = await getNotificationSettings(this.db, accountId);
    const overrides = await getNotificationSettings(this.db, accountId, formId);
    return SUBMISSION_EMAIL_KEYS.map((emailKey) => {
      const a = account.get(emailKey) ?? defaultNotificationSetting(emailKey);
      const o = overrides.get(emailKey);
      return {
        emailKey,
        /** The account layer this form inherits when it has no override. */
        account: {
          enabled: a.enabled,
          subject: a.subject,
          body: a.body,
          recipients: a.recipients,
        },
        /**
         * The form's pinned copy; null = using the account template. A stored
         * `recipients` of null means this form still follows the account list
         * even though the row exists for some other pinned field.
         */
        override: o
          ? {
              enabled: o.enabled,
              subject: o.subject,
              body: o.body,
              recipients: o.recipients,
              updatedAt: o.updatedAt,
            }
          : null,
        tokens: [...NOTIFICATION_TOKENS],
        defaults: {
          en: defaultSubmissionTemplate(emailKey, 'en'),
          es: defaultSubmissionTemplate(emailKey, 'es'),
        },
      };
    });
  }

  /**
   * The shared write body for both scopes, plus the one rule the contract
   * cannot express: `recipients` belongs to the OWNER NOTICE only. The receipt
   * addresses the respondent who submitted the form, so a list stored against
   * it would never be read. Saying so with a 400 beats accepting a write that
   * echoes back happily and then does nothing.
   */
  private parseNotificationPatch(key: SubmissionEmailKey, body: unknown) {
    const patch = parse(notificationSettingPatchSchema, body);
    if (key === 'submission_confirmed' && patch.recipients !== undefined) {
      throw new BadRequestException({
        error: 'BAD_REQUEST',
        message: 'This email is addressed to the respondent and takes no recipient list.',
      });
    }
    return patch;
  }

  /** 400 unless the path key is one of the two customizable emails. */
  private parseEmailKey(value: string): SubmissionEmailKey {
    if (isSubmissionEmailKey(value)) return value;
    throw new BadRequestException({ error: 'BAD_REQUEST', message: 'Unknown notification email key.' });
  }

  /**
   * Merge a stored setting with the shipped defaults + token catalog into the
   * shape the Settings UI renders. Both EN/ES defaults are returned (the API is
   * locale-agnostic; the web app picks the one matching its locale).
   */
  private notificationView(emailKey: SubmissionEmailKey, s: NotificationSetting) {
    return {
      emailKey,
      enabled: s.enabled,
      subject: s.subject,
      body: s.body,
      /** null = nothing stored (the owner inbox); [] = "the owner only". */
      recipients: s.recipients,
      updatedAt: s.updatedAt,
      tokens: [...NOTIFICATION_TOKENS],
      defaults: {
        en: defaultSubmissionTemplate(emailKey, 'en'),
        es: defaultSubmissionTemplate(emailKey, 'es'),
      },
    };
  }
}
