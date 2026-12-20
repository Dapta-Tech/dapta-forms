import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { createDb } from '@quill/db';
import { createEmailProvider, SubmissionNotifier, type EmailProvider } from '@quill/notifications';
import {
  attributionPremiumMode,
  iamWorkspacesEnabled,
  loadServerEnv,
  vanityPremiumMode,
  type ServerEnv,
} from '@quill/config/env';
import { emailGrowthCta } from './email-growth-cta';
import {
  API_KEY_RATE_LIMITER,
  AUTH_PROVIDER,
  CAPTCHA,
  DAPTI_TOOL_GATEWAY,
  DB,
  EMAIL,
  ENTITLEMENTS,
  ENV,
  MCP_OAUTH,
  NOTIFIER,
  ONBOARDING_ENABLED,
  REFERRAL_OPTIONS,
  REFERRAL_UNLOCKS,
  PREMIUM_MODE,
  ATTRIBUTION_MODE,
  RATE_LIMITER,
  STORAGE,
  WORKSPACE_PROJECTION,
} from './tokens';
import { SubmissionService } from './submission.service';
import { AdminService } from './admin.service';
import { AuthService } from './auth.service';
import { EmailEffects } from './email-effects';
import { DestinationEffects } from './destination-effects';
import { GoogleSheetsAccessTokens } from './google-sheets-token';
import { SalesforceAccessTokens } from './salesforce-auth';
import { SalesforceFieldsService } from './salesforce-fields';
import { GoHighLevelFieldsService } from './gohighlevel-fields';
import { BookingEffects } from './booking-effects';
import { BookingSyncEffects } from './booking-sync';
import { AnalyticsEffects } from './analytics-effects';
import { AnalyticsCapture } from './analytics-capture';
import { DaptaSyncEffects } from './dapta-sync-effects';
import { DaptaSyncDelivery } from './dapta-sync';
import { OutboxWorker } from './outbox.worker';
import { RateLimitGuard, createRateLimiter } from './rate-limit';
import { createApiKeyRateLimiter } from './api-key-auth';
import { ApiKeyRouteGuard } from './api-key-routes';
import { ApiKeysController } from './api-keys.controller';
import { createObjectStorage } from './storage';
import { createCaptchaVerifier } from './captcha';
import { UploadService } from './upload.service';
import { resolveEntitlementsProvider } from './entitlements.provider';
import { resolveDaptiToolGateway } from './dapti-tools';
import { DaptiToolsController } from './dapti-tools.controller';
import { createAuthProvider, type NewPersonObserver, type SignupObserver } from './auth.provider';
import { WorkspaceProjection } from './workspace-projection';
import { IamWorkspacesClient } from './iam-workspaces';
import { WorkspaceService } from './workspace.service';
import type { Db } from '@quill/db';
import { HealthController, DocsController } from './controllers';
import { PublicController } from './public.controller';
import { AdminCrudController } from './admin-crud.controller';
import { BrandingController } from './branding.controller';
import { AttributionController } from './attribution.controller';
import { ANNOUNCEMENTS_OPTIONS, AnnouncementsController, isDaptaDeployment } from './announcements.controller';
import { NoticesController } from './notices.controller';
import { PLAYBOOKS_OPTIONS, PlaybooksController, PublicPlaybooksController } from './playbooks.controller';
import { FormImagesController, PublicImagesController } from './form-images.controller';
import { FormImageService } from './form-image.service';
import { AttributionService } from './attribution.service';
import { ReferralService, referralOptions } from './referral.service';
import { PersonReferralUnlocks } from './referral-unlocks';
import { ReferralController } from './referral.controller';
import { ReferralBannerController } from './referral-banner.controller';
import { LinkPageController } from './link-page.controller';
import { LinkPageService } from './link-page.service';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { McpController } from './mcp.controller';
import { McpOAuthMetadataController } from './mcp-oauth.controller';
import { OpenAiAppsChallengeController } from './openai-apps-challenge.controller';
import { createMcpOAuth, mcpOAuthSettings } from './mcp-oauth';
import {
  CalendlyEventTypesService,
  FormDestinationsController,
  HubspotPropertiesService,
  IntegrationsController,
} from './integrations.controller';
import { DcalService } from './dcal.service';

/** Product telemetry for "a person joined" — shared by the auth provider and the projection. */
function signupObserver(productAnalytics: AnalyticsEffects): SignupObserver {
  return (signup) => {
    if (!signup.email) return;
    void productAnalytics.capture('signup_completed', {
      distinctId: signup.email,
      accountId: signup.accountId,
      properties: {
        member_id: signup.memberId,
        role: signup.role,
        is_first_member: signup.isFirstMember,
        from_invite: signup.fromInvite,
      },
    });
  };
}

/**
 * A person's first sign-in, for the referral program: credit whoever invited
 * their address as a teammate. Not wired with the program off, so a sign-in
 * then costs exactly what it did before.
 */
function newPersonObserver(referrals: ReferralService): NewPersonObserver | undefined {
  return referrals.enabled ? (person) => referrals.creditInvite(person) : undefined;
}

@Module({
  controllers: [
    HealthController,
    DocsController,
    PublicController,
    AdminCrudController,
    ApiKeysController,
    BrandingController,
    AttributionController,
    LinkPageController,
    AnalyticsController,
    IntegrationsController,
    FormDestinationsController,
    // GET /v1/me/announcement + POST /v1/me/announcements/:id: in-app news,
    // once per person. Session only (see the controller).
    AnnouncementsController,
    // GET + POST /v1/me/notices/:id: one-time notices (the Dapti chat's memory
    // note), once per person. Session only (see the controller).
    NoticesController,
    // /v1/me/playbooks: the playbooks gallery with each person's state (read,
    // last read, "New"). Per person, any role, session only (see the controller).
    PlaybooksController,
    // GET /v1/public/playbooks: what the landing's resource hub may show to
    // anyone (previews, and the whole body of the promised ones). Rate limited.
    PublicPlaybooksController,
    // POST /v1/forms/:formId/images(+/:uploadId/complete): the builder's image
    // uploads into a question's description, and GET /v1/public/images/:name,
    // what the web host's `/img/<name>` link redirects through. Off (404) with
    // no bucket configured.
    FormImagesController,
    PublicImagesController,
    // POST /v1/me/referral/claim: the sign-in callback credits a new person
    // to a referral link's owner. Per person, any role, session only.
    ReferralController,
    // POST /mcp: the dForms MCP server (@quill/mcp). Runs each tool through the
    // form handlers above, so it resolves them from the module once it is built.
    McpController,
    // GET /.well-known/oauth-protected-resource/mcp: where an MCP client finds
    // the login (RFC 9728). 404 unless MCP_OAUTH_PROVIDER is set.
    McpOAuthMetadataController,
    // GET /internal/dapti/tools + POST /internal/dapti/tools/:name: the MCP
    // tools for an in-app assistant, server to server. 404 unless
    // DAPTI_SERVICE_KEY is set (see dapti-tools.ts).
    DaptiToolsController,
    // GET /.well-known/openai-apps-challenge: OpenAI's domain-verification
    // token for the ChatGPT app. 404 unless OPENAI_APPS_CHALLENGE_TOKEN is set.
    OpenAiAppsChallengeController,
    // POST /v1/me/referral/banner/dismiss: the referral banner's close, for
    // 7 days, per person. Session only (see the controller).
    ReferralBannerController,
  ],
  providers: [
    { provide: ENV, useFactory: () => loadServerEnv() },
    {
      provide: ANNOUNCEMENTS_OPTIONS,
      useFactory: (env: ServerEnv) => ({ dapta: isDaptaDeployment(env) }),
      inject: [ENV],
    },
    // The playbooks catalog and the real clock; the specs swap both.
    { provide: PLAYBOOKS_OPTIONS, useValue: {} },
    { provide: DB, useFactory: () => createDb() },
    {
      provide: EMAIL,
      useFactory: (env: ServerEnv) =>
        createEmailProvider({
          provider: env.EMAIL_PROVIDER,
          fromEmail: env.MAIL_FROM_EMAIL,
          fromName: env.MAIL_FROM_NAME,
          smtp: {
            host: env.SMTP_HOST,
            port: env.SMTP_PORT,
            secure: env.SMTP_SECURE,
            user: env.SMTP_USER,
            pass: env.SMTP_PASS,
          },
          http: {
            endpoint: env.EMAIL_HTTP_ENDPOINT,
            profile: env.EMAIL_HTTP_PROFILE,
            token: env.EMAIL_HTTP_TOKEN,
            clientId: env.EMAIL_HTTP_CLIENT_ID,
            signingSecret: env.EMAIL_HTTP_SIGNING_SECRET,
            apiKey: env.EMAIL_HTTP_API_KEY,
            category: env.EMAIL_HTTP_CATEGORY,
          },
        }),
      inject: [ENV],
    },
    {
      provide: NOTIFIER,
      // The app URL is where the email header's dForms wordmark is served; the
      // growth button follows the web badge's rule (see `emailGrowthCta`).
      useFactory: (email: EmailProvider, env: ServerEnv) =>
        new SubmissionNotifier(email, { appUrl: env.PUBLIC_APP_URL, cta: emailGrowthCta(env) }),
      inject: [EMAIL, ENV],
    },
    // Premium entitlements (vanity slug…): Forms is always free — the gate is the
    // customer's Dapta AI subscription via the upstream service. OSS default:
    // disabled provider + PREMIUM_FEATURES=open (everything unlocked).
    { provide: ENTITLEMENTS, useFactory: (env: ServerEnv) => resolveEntitlementsProvider(env), inject: [ENV] },
    // The internal tool routes: off (404) on every fork, on with DAPTI_SERVICE_KEY.
    { provide: DAPTI_TOOL_GATEWAY, useFactory: (env: ServerEnv) => resolveDaptiToolGateway(env), inject: [ENV] },
    { provide: PREMIUM_MODE, useFactory: (env: ServerEnv) => vanityPremiumMode(env), inject: [ENV] },
    // Hiding the "Made with dForms" attribution: the same variable, but unset
    // means locked whenever the identity service (the paid verdict's only
    // source) is configured. See `attributionPremiumMode`.
    { provide: ATTRIBUTION_MODE, useFactory: (env: ServerEnv) => attributionPremiumMode(env), inject: [ENV] },
    // The rule's second unlock source: a workspace any of whose owners earned
    // a referral unlock (5 referrals) may hide it, with no expiry.
    { provide: REFERRAL_UNLOCKS, useClass: PersonReferralUnlocks },
    AttributionService,
    // The first-run wizard's switch, resolved ONCE and injected, so the API is
    // the single authority on whether onboarding is required. The web app reads
    // the answer off `/v1/me` rather than keeping its own copy of the flag —
    // two copies that disagree would strand every user in a redirect loop.
    {
      provide: ONBOARDING_ENABLED,
      useFactory: (env: ServerEnv) => env.ONBOARDING_WIZARD,
      inject: [ENV],
    },
    // The referral program's switch (REFERRAL_PROGRAM; unset = on with the IAM) and the
    // base its links point at, resolved once like the wizard's. The web app
    // reads it off `/v1/me.referral`.
    { provide: REFERRAL_OPTIONS, useFactory: (env: ServerEnv) => referralOptions(env), inject: [ENV] },
    ReferralService,
    // The identity service's workspaces ARE the workspaces (0015). Present only
    // when IAM_BASE_URL is configured AND the workos provider is selected; a
    // fork / plain local dev gets null and every workspace path stays local.
    {
      provide: WORKSPACE_PROJECTION,
      useFactory: (env: ServerEnv, db: Db, productAnalytics: AnalyticsEffects, referrals: ReferralService) =>
        iamWorkspacesEnabled(env) && env.IAM_BASE_URL
          ? new WorkspaceProjection(db, new IamWorkspacesClient({ baseUrl: env.IAM_BASE_URL }), {
              seedEnv: env,
              onSignup: signupObserver(productAnalytics),
              onNewPerson: newPersonObserver(referrals),
              staffDomains: env.IAM_STAFF_DOMAINS,
            })
          : null,
      inject: [ENV, DB, AnalyticsEffects, ReferralService],
    },
    // Host auth backend selected by AUTH_PROVIDER (local stub / WorkOS overlay).
    {
      provide: AUTH_PROVIDER,
      // The signup observer is the ONLY hook for "a person joined": accounts and
      // members are materialized just-in-time inside the provider, so there is
      // no signup endpoint to instrument. Passed as a plain callback so the auth
      // adapters stay ignorant of analytics (invariant 6).
      useFactory: (
        env: ServerEnv,
        db: Db,
        productAnalytics: AnalyticsEffects,
        projection: WorkspaceProjection | null,
        referrals: ReferralService,
      ) =>
        createAuthProvider(
          env,
          db,
          signupObserver(productAnalytics),
          projection ?? undefined,
          newPersonObserver(referrals),
        ),
      inject: [ENV, DB, AnalyticsEffects, WORKSPACE_PROJECTION, ReferralService],
    },
    // Rate limiter for the public surface (P1-5): token bucket by default, noop
    // when RATE_LIMIT_ENABLED=false; swappable for a distributed limiter.
    { provide: RATE_LIMITER, useFactory: (env: ServerEnv) => createRateLimiter(env), inject: [ENV] },
    RateLimitGuard,
    // The workspace link page: public read + events, and the editor's read/write.
    LinkPageService,
    // API keys (public API v1): 120 calls a minute per key, in memory per pod,
    // off with the rest of the limiting when RATE_LIMIT_ENABLED=false.
    {
      provide: API_KEY_RATE_LIMITER,
      useFactory: (env: ServerEnv) => createApiKeyRateLimiter(env),
      inject: [ENV],
    },
    // App-wide: a request with an API key may only reach the allowlisted admin
    // routes (403 KEY_NOT_ALLOWED otherwise). A no-op for every other request.
    { provide: APP_GUARD, useClass: ApiKeyRouteGuard },
    // Object storage for the `file` question type. With STORAGE_BUCKET unset,
    // the default and every bare fork, this is the noop adapter and the
    // question type reports itself unavailable rather than half-working.
    { provide: STORAGE, useFactory: (env: ServerEnv) => createObjectStorage(env), inject: [ENV] },
    // Spam protection: the verifier behind a form's human check. With both
    // CAPTCHA_* keys unset, the default and every bare fork, this is the no-op
    // and the check does not exist: no form is challenged or held, and the
    // editor shows the switch disabled. Factory so `fetch` isn't DI-reflected.
    { provide: CAPTCHA, useFactory: (env: ServerEnv) => createCaptchaVerifier(env), inject: [ENV] },
    UploadService,
    FormImageService,
    SubmissionService,
    AnalyticsService,
    AdminService,
    AuthService,
    WorkspaceService,
    EmailEffects,
    // Fans submissions out to enabled destinations (webhook/HubSpot) via the
    // durable outbox; delivery never blocks or fails submission handling.
    DestinationEffects,
    // Booking callbacks: enqueue the durable booking → CRM sync (outbox kind
    // `booking_sync`) and its worker-side executor (Calendly enrichment +
    // HubSpot contact update). Tokens absent = graceful log-only degradation.
    BookingEffects,
    BookingSyncEffects,
    // Product analytics about OUR OWN users: the enqueue side (used by services)
    // and its worker-side executor (outbox kind `analytics`). With
    // PRODUCT_ANALYTICS_KEY unset — the default, and every bare fork — the
    // enqueue is a no-op and nothing is ever sent.
    AnalyticsEffects,
    AnalyticsCapture,
    // Dapta-estate onboarding sync: the enqueue side (used by AdminService)
    // and its worker-side executor (outbox kind `dapta_sync` — IAM responses
    // + the HubSpot contact-sync flow). With DAPTA_SYNC_FLOW_URL/KEY unset —
    // the default, and every bare fork — the enqueue is a no-op.
    DaptaSyncEffects,
    DaptaSyncDelivery,
    // Server-side HubSpot property lookup for the mapping UI (5-min cache, clear
    // disabled state without a token). Resolves the per-account token (else the
    // env fallback), so it needs the DB. Factory so `fetch` isn't DI-reflected.
    {
      provide: HubspotPropertiesService,
      useFactory: (env: ServerEnv, db: Db) => new HubspotPropertiesService(env, db),
      inject: [ENV, DB],
    },
    // Server-side Calendly event-type lookup for the scheduler step's picker
    // (5-min cache, disabled state without a token). Factory so `fetch` isn't
    // DI-reflected — mirrors HubspotPropertiesService.
    {
      provide: CalendlyEventTypesService,
      useFactory: (env: ServerEnv, db: Db) => new CalendlyEventTypesService(env, db),
      inject: [ENV, DB],
    },
    // dCal's event-type picker. No DB: this one holds no credential at all and
    // forwards the author's own session (see DcalService). Factory for the same
    // reason as its two siblings: `fetch` must not be DI-reflected.
    {
      provide: DcalService,
      useFactory: (env: ServerEnv) => new DcalService(env),
      inject: [ENV],
    },
    // The access token a Google Sheets delivery writes with, minted per account
    // from its stored refresh token and cached. ONE instance for the whole app
    // on purpose: the controller mints with it (to list a spreadsheet's tabs)
    // and the delivery path mints with it, and a second cache would let a
    // disconnect clear one of them while the other kept writing.
    GoogleSheetsAccessTokens,
    // One token cache and one field cache app-wide, shared by the controller
    // and the delivery path so a disconnect clears what both of them read.
    SalesforceAccessTokens,
    SalesforceFieldsService,
    // HighLevel's custom-field cache, for the same reason: one for the
    // controller and the delivery path, so a disconnect clears both.
    GoHighLevelFieldsService,
    // Drains the durable outbox (submission emails + destinations) with
    // retry+backoff — no silent loss on a provider outage (B1/B7/DM1).
    OutboxWorker,
    // MCP connections over OAuth (docs/adr/0001, 0003). Null with
    // MCP_OAUTH_PROVIDER unset, the default and every fork: /mcp takes API
    // keys only. The adapter verifies the identity provider's tokens; the
    // person a token names is mapped through dForms' own members.
    { provide: MCP_OAUTH, useFactory: (env: ServerEnv) => createMcpOAuth(mcpOAuthSettings(env)), inject: [ENV] },
  ],
})
export class AppModule {}
