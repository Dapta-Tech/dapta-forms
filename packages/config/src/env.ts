/**
 * Central environment schema (zod). Validated once at server startup; fails
 * loud on a missing *required* production var, never silently. A bare fork with
 * NOTHING set must still boot — so every var has a safe default that selects the
 * zero-infra path (SQLite, log-only email, local auth).
 *
 * `NEXT_PUBLIC_*` client vars are validated separately (see `clientEnvSchema`)
 * because only they may cross into the browser bundle — a server secret in a
 * client bundle is a leak.
 */
import { z } from 'zod';

/** Coerce common truthy/falsey strings to boolean. */
const boolish = z
  .string()
  .transform((v) => v === 'true' || v === '1' || v === 'yes')
  .pipe(z.boolean());

/**
 * A blank value reads as unset, so a deploy template that renders an empty
 * string falls back to the default instead of failing the boot (a blank
 * number would coerce to 0 and fail `positive()`; a blank switch would read
 * as off).
 */
const blankAsUnset = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), schema);

export const serverEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  // Database — unset selects SQLite (zero-infra). `file:` = SQLite, `postgres://` = pg.
  DATABASE_URL: z.string().default('file:./.data/dev.db'),

  // API
  API_PORT: z.coerce.number().int().positive().default(4000),
  // Public base URL of the deployment (e.g. https://forms.example.com). This is
  // the TRUSTED origin: the web builds OAuth `returnTo`/redirects from it (never
  // from attacker-controllable Host / X-Forwarded-Host headers — see
  // apps/web/lib/request-origin.ts) and the API uses it as the default CORS
  // allowlist entry. Default EMPTY: a bare self-host/dev clone leaves it unset
  // and falls back to request headers / localhost; a real deployment MUST set it.
  PUBLIC_APP_URL: z
    .string()
    .refine((v) => v === '' || /^https?:\/\/[^\s/]+/.test(v), {
      message: 'PUBLIC_APP_URL must be an http(s) URL (or empty to trust proxy headers in self-host dev).',
    })
    .default(''),
  // Rate-limit client-IP derivation behind proxies. X-Forwarded-For is
  // client-APPENDED and spoofable from the LEFT; behind exactly N trusted
  // proxies (e.g. one ALB) the real client is the Nth entry FROM THE RIGHT.
  // Unset -> 1 when PUBLIC_APP_URL is set (a fronting proxy is assumed), else 0
  // (trust only the socket peer address; ignore XFF entirely — correct for a
  // direct-exposed self-host). Set it explicitly to match your proxy depth.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).optional(),

  // Email / notifications
  EMAIL_PROVIDER: z.enum(['log-only', 'noop', 'smtp', 'http']).default('log-only'),
  MAIL_FROM_EMAIL: z.string().default('forms@example.com'),
  MAIL_FROM_NAME: z.string().default('Forms'),
  // Growth loop in the notification emails: the same three variables the web
  // app reads for the "Made with" badge (see .env.example), read here too
  // because the API renders the emails. Same contract: no signup URL, or the
  // hide flag set, and the emails carry no dForms button.
  NEXT_PUBLIC_SIGNUP_URL: z.string().optional(),
  NEXT_PUBLIC_LANDING_URL: z.string().optional(),
  NEXT_PUBLIC_HIDE_BADGE: z.string().optional(),

  // SMTP adapter
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().optional(),
  SMTP_SECURE: boolish.optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),

  // HTTP mailer adapter (EMAIL_PROVIDER=http).
  EMAIL_HTTP_ENDPOINT: z.string().url().optional(),
  // Wire/profile: `generic` (default, provider-agnostic body + Bearer auth) or
  // `transactional-v1` (managed transactional contract + HMAC service auth).
  EMAIL_HTTP_PROFILE: z.enum(['generic', 'transactional-v1']).default('generic'),
  // Bearer token — `generic` profile.
  EMAIL_HTTP_TOKEN: z.string().optional(),
  // Stable non-secret service id and server-only HMAC secret. The secret is
  // loaded from the deployment secret manager and is never transmitted.
  EMAIL_HTTP_CLIENT_ID: z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/).optional(),
  EMAIL_HTTP_SIGNING_SECRET: z.string().min(32).optional(),
  // DEPRECATED: pre-HMAC static service key. Still read (never-break-env-vars)
  // as a Bearer fallback on the transactional wire; migrate to the pair above.
  EMAIL_HTTP_API_KEY: z.string().optional(),
  // Message category for `transactional-v1` (defaults to `lifecycle`).
  EMAIL_HTTP_CATEGORY: z.string().optional(),

  // Submission destinations (CRM/webhook sync). Webhook destinations are fully
  // self-configured per form; HubSpot needs a server-side private-app token.
  // Unset = the HubSpot destination + property picker report a disabled state
  // (a webhook-only fork needs nothing here). Never sent to the browser.
  HUBSPOT_PRIVATE_APP_TOKEN: z.string().optional(),

  // Symmetric key (base64-encoded 32 bytes) for encrypting account-level
  // integration tokens at rest (the paste-token model — see account_integration).
  // Generate with: openssl rand -base64 32. Unset = the per-account connect UI
  // is disabled and the app falls back to the single-tenant env tokens above
  // (fine for an OSS/self-host fork with one HubSpot account). Server-only,
  // never sent to the browser.
  FORMS_ENCRYPTION_KEY: z
    .string()
    .refine((v) => v === '' || Buffer.from(v, 'base64').length === 32, {
      message: 'FORMS_ENCRYPTION_KEY must be a base64-encoded 32-byte key (openssl rand -base64 32).',
    })
    .optional(),

  // Booking sync (Calendly enrichment). Server-only personal access token the
  // `booking_sync` outbox handler uses to fetch the scheduled event + invitee
  // after a visitor books through an outcome's scheduling handoff. Unset =
  // the handler degrades gracefully (no Calendly enrichment; it logs and works
  // from whatever the callback carried). Never sent to the browser.
  CALENDLY_API_TOKEN: z.string().optional(),

  // Google Sheets destination (OAuth, per account). The OAuth CLIENT is the
  // deployment's, not the end user's: every account that connects goes through
  // this one client and stores only its own refresh token, so the client secret
  // lives here and never in the database.
  //
  // The hosted deployment reuses the Dapta platform's existing Google client.
  // The app asks it for `drive.file` only (the files dForms creates or is handed
  // in the Picker), a scope Google classes as non-sensitive, so this feature
  // needs no verification round. A fork points these at its own client.
  //
  // All three unset = the Google Sheets card stays off: `connect` reports the
  // feature unavailable instead of starting a flow that could not finish.
  // `GOOGLE_OAUTH_REDIRECT_URI` must match an authorized redirect URI on the
  // client EXACTLY (Google compares the string, not the host), and must point at
  // this API's own callback route, not at the web app. Server-only, all three.
  GOOGLE_OAUTH_CLIENT_ID: z.string().optional(),
  GOOGLE_OAUTH_CLIENT_SECRET: z.string().optional(),
  GOOGLE_OAUTH_REDIRECT_URI: z
    .string()
    .refine((v) => v === '' || /^https?:\/\//.test(v), {
      message: 'GOOGLE_OAUTH_REDIRECT_URI must be an http(s) URL.',
    })
    .optional(),
  // Google Picker, how an EXISTING spreadsheet is chosen (the OAuth scope only
  // reaches files the app created or the user picked). A browser API key from
  // the same Cloud project as the OAuth client, restricted by HTTP referrer on
  // Google's side: it is sent to the browser by design, so the restriction is
  // what protects it, not secrecy. Unset = no Picker, and the spreadsheet card
  // offers only "create a new spreadsheet". `GOOGLE_PICKER_APP_ID` is the Cloud
  // project NUMBER; unset, it is read off the client id, which starts with it.
  GOOGLE_PICKER_API_KEY: z.string().optional(),
  GOOGLE_PICKER_APP_ID: z
    .string()
    .refine((v) => v === '' || /^\d+$/.test(v), {
      message: 'GOOGLE_PICKER_APP_ID must be the numeric Cloud project number.',
    })
    .optional(),

  // Premium features. Forms is ALWAYS free: `locked` gates premium on the
  // customer's PAID Dapta AI subscription; `open` unlocks everything, so a bare
  // OSS fork gets every feature with no upstream wired. OPTIONAL, and what
  // "unset" means depends on the feature, so read it through the helpers:
  //  - the vanity slug (`vanityPremiumMode`): unset = `open`, as it always was;
  //    `locked` asks the entitlement service below.
  //  - hiding the "Made with dForms" attribution (`attributionPremiumMode`):
  //    unset = `locked` when IAM_BASE_URL is set AND AUTH_PROVIDER=workos (the
  //    workspace projection runs, and the paid verdict comes from the identity
  //    service's own workspace rows, read with the caller's token), else
  //    `open`, so a fork or a local dev without it can hide it freely and the
  //    switch is never a dead control.
  PREMIUM_FEATURES: z.enum(['open', 'locked']).optional(),
  // Upstream entitlement service (cloud only): base URL + service key. Unset
  // selects the disabled provider (OSS default).
  ENTITLEMENTS_API_URL: z.string().url().optional(),
  ENTITLEMENTS_API_KEY: z.string().optional(),

  // Onboarding: auto-seed a polished DEMO form into every brand-new account
  // (JIT on first login) so a new user's admin is never empty and immediately
  // shows a well-designed example. Idempotent — only ever runs when the account
  // has zero forms, so a repeat login never duplicates it and the user can
  // delete it like any normal form. Default ON; a fork can set it to false to
  // ship empty workspaces.
  SEED_DEMO_FORM: boolish.default('true'),

  // Onboarding WIZARD: the whole first-run experience — three qualifying
  // questions, then the person picks the template their first form is built
  // from. ON by default: the deploy pipeline is the rollout gate (dev
  // auto-releases first, prd is a manual promotion), so a config-side default
  // of off would only re-create that gate in a file a second team owns. The
  // flag stays as an emergency kill switch and a fork's opt-out, not as a
  // step of the rollout.
  //
  // It also SUPPRESSES the auto-seed above, and must: `seedDemoFormForAccount`
  // only writes when the account has zero forms, so a demo seeded at first login
  // would make the account non-empty and the wizard's own form would never be
  // created. The two features are mutually exclusive by construction, not by
  // convention — see `maybeSeedDemoForm`'s callers.
  //
  // Suppressing the seed is also what makes abandonment MEASURABLE: with it off,
  // someone who quits mid-wizard is left with zero forms, which is a fact the
  // funnel can see. With a demo seeded for everyone, that state is invisible.
  ONBOARDING_WIZARD: boolish.default('true'),

  // The referral program ("invite 5, remove the badge for life"): every
  // signed-in person gets a personal referral link in the left menu. Explicit
  // wins; UNSET means on exactly where the identity service runs
  // (`referralProgramEnabled`: Dapta's own deployments), and off everywhere
  // else, so a fork or a local dev never shows a Dapta campaign. `false` is the
  // one switch that stops the whole program at once. Resolved ONCE in the API
  // (`referralOptions`) and read by the web app off `/v1/me.referral`, never
  // from its own copy. The link points at NEXT_PUBLIC_LANDING_URL when set,
  // else at PUBLIC_APP_URL; with neither, the program stays off.
  REFERRAL_PROGRAM: blankAsUnset(boolish.optional()),
  // When the referral CAMPAIGN ends, as an ISO 8601 date-time with a time
  // zone (2026-12-31T23:59:59Z, or -05:00). Unset = no end. After it, only the
  // campaign-scoped surfaces stop (the top banner, the nudge email); the link,
  // the count, the menu entry and earned unlocks stay. Checked at boot
  // (`referralCampaignEndsAt`) and exposed as `/v1/me.referral.campaignActive`.
  REFERRAL_CAMPAIGN_ENDS_AT: blankAsUnset(z.string().optional()),

  // Auth — unset selects the local dev stub.
  AUTH_PROVIDER: z.enum(['local', 'workos']).default('local'),

  // DEV ONLY — which host the local stub logs in as. When AUTH_PROVIDER=local
  // and this is set (or an `x-quill-email` header is sent), the stub resolves
  // the member with this email, JIT-creating a fresh account+member if none
  // exists — so a developer lands in THEIR own workspace instead of the first
  // seeded demo account. Ignored in production (the stub refuses to boot there).
  DEV_LOGIN_EMAIL: z.string().optional(),

  // DEV ONLY — when true, the local stub does NOT fall back to the seeded/
  // DEV_LOGIN_EMAIL account: a request with no identity (no impersonation
  // headers, no `x-quill-email`) resolves to 401 UNAUTHENTICATED. This gives
  // local dev a real "logged out" state so a web login/logout flow can bounce
  // to the sign-in screen (mirrors the old app). Default false keeps OSS
  // clone-and-run frictionless (always logged in, zero auth setup).
  AUTH_LOCAL_STRICT: boolish.optional(),

  // Host-session token (validated by the `workos` provider). The dashboard token
  // is an HS256 JWT minted by the upstream identity service (a shared symmetric
  // secret — so the SAME validation runs identically in local dev and remote).
  // All optional here: a bare OSS fork sets nothing and stays on `local`. The
  // provider fails loud if `workos` is selected without JWT_SECRET. Issuer/
  // audience are enforced ONLY when set (leave the vendor's real values to
  // deploy config / a local .env — never hardcoded in this public schema).
  JWT_SECRET: z.string().optional(),
  JWT_ISSUER: z.string().optional(),
  JWT_AUDIENCE: z.string().optional(),

  // Outbox worker (B7/DM1): drains durable side-effects (submission emails,
  // webhook delivery) with retry+backoff. Enabled by default; the poll interval
  // and retry ceiling are tunable. Set OUTBOX_WORKER_ENABLED=false to run the
  // API without the background drainer (e.g. when a separate worker process owns
  // it). On a bare clone the queue is empty, so the worker just idles.
  OUTBOX_WORKER_ENABLED: boolish.default('true'),
  OUTBOX_POLL_MS: z.coerce.number().int().positive().default(5000),
  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),

  // CORS: a comma-separated allowlist of origins permitted to call the API from
  // a browser. When UNSET we default to PUBLIC_APP_URL only (the app's own web
  // origin) — NOT reflect-any. To embed the public form widget on other
  // domains, list them here, e.g. CORS_ORIGINS="https://acme.com,https://foo.io".
  CORS_ORIGINS: z.string().optional(),

  // Deprecated API hosts: a comma-separated list of hostnames this API still
  // answers on but that callers should stop using, e.g. after the API moved to
  // a new domain: API_DEPRECATED_HOSTS="api.example.com,api-old.example.com".
  // Nothing is redirected (a redirect would drop the Authorization header,
  // and with it every API key call). A request whose Host header names a
  // listed host gets a `Deprecation` header (RFC 9745) and a `Link` to the
  // same path on API_SUCCESSOR_URL on every response, and each call made there
  // with an API key is logged once, by key id (never the key). Unset or blank
  // (the default, and every fork) = off, and the three settings below are not
  // read. Entries are trimmed and lowercased and blanks are dropped; an entry
  // written as an origin (https://api.example.com) is reduced to its hostname;
  // a wildcard or a host:port refuses to boot, and so does the host of
  // API_SUCCESSOR_URL.
  API_DEPRECATED_HOSTS: z.string().optional(),
  // Required with the list: the https origin callers should move to, e.g.
  // https://api.example.org (no path, query or credentials).
  API_SUCCESSOR_URL: z.string().optional(),
  // Required with the list: when the hosts were (or will be) deprecated, as
  // YYYY-MM-DD (midnight UTC) or an ISO 8601 date-time with a zone. RFC 9745
  // makes the Deprecation header a date, so the operator states it.
  API_DEPRECATION_DATE: z.string().optional(),
  // Optional: when the hosts stop answering, sent as a `Sunset` header (RFC
  // 8594). Same formats, and never earlier than API_DEPRECATION_DATE (RFC 9745
  // section 4). Unset = no Sunset header.
  API_SUNSET_DATE: z.string().optional(),

  // Rate limiting (public form submission). A per-IP token bucket: burst up
  // to CAPACITY, sustained REFILL tokens/sec. Enabled by default; a fork can
  // disable it or plug a distributed limiter in the private overlay.
  RATE_LIMIT_ENABLED: boolish.default('true'),
  RATE_LIMIT_CAPACITY: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_REFILL_PER_SEC: z.coerce.number().positive().default(1),

  // MCP endpoint (`POST /mcp`, packages/mcp): the dForms MCP server, served by
  // this API with the workspace API keys (`Authorization: Bearer dforms_...`).
  // Every variable is optional and a blank value means unset. On by default;
  // MCP_ENABLED=false answers 404. A request carrying a browser Origin is
  // refused unless the origin is listed in MCP_ALLOWED_ORIGINS (MCP clients
  // send none); the same list is the CORS allowlist of /mcp, kept apart from
  // CORS_ORIGINS. MCP_ALLOWED_HOSTS, when set, is the only Host names served
  // (DNS-rebinding guard). Buckets are per API key, in memory per pod, and off
  // with the rest of the limiting when RATE_LIMIT_ENABLED=false: every request
  // takes from MCP_RATE_LIMIT_*, write tools also from MCP_WRITE_RATE_LIMIT_*.
  // Requests without a valid key take from the per-IP RATE_LIMIT_* bucket.
  MCP_ENABLED: blankAsUnset(boolish.default('true')),
  MCP_ALLOWED_ORIGINS: z.string().optional(),
  MCP_ALLOWED_HOSTS: z.string().optional(),
  MCP_RATE_LIMIT_CAPACITY: blankAsUnset(z.coerce.number().int().positive().default(120)),
  MCP_RATE_LIMIT_REFILL_PER_SEC: blankAsUnset(z.coerce.number().positive().default(2)),
  MCP_WRITE_RATE_LIMIT_CAPACITY: blankAsUnset(z.coerce.number().int().positive().default(20)),
  MCP_WRITE_RATE_LIMIT_REFILL_PER_SEC: blankAsUnset(z.coerce.number().positive().default(0.2)),
  MCP_TOOL_TIMEOUT_MS: blankAsUnset(z.coerce.number().int().positive().max(120_000).default(20_000)),

  // MCP connections over OAuth (the MCP server as an OAuth resource server; see
  // docs/adr/0001). Unset or blank MCP_OAUTH_PROVIDER, the default and every
  // fork: off, and /mcp takes API keys only, exactly as before. `workos`: the
  // door also accepts access tokens signed by the deployment's WorkOS AuthKit,
  // and a request without a credential is pointed at the login. With it on,
  // the two values below are required and checked at boot (`mcpOAuth`):
  //   WORKOS_AUTHKIT_DOMAIN  the AuthKit issuer, an origin (https://auth.example.com).
  //   MCP_PUBLIC_URL         the MCP endpoint customers reach, the OAuth resource
  //                          and the audience of every token
  //                          (https://mcp.example.com/mcp). The web app reads
  //                          the same name for the URL its MCP page shows.
  MCP_OAUTH_PROVIDER: z.string().optional(),
  WORKOS_AUTHKIT_DOMAIN: z.string().optional(),
  MCP_PUBLIC_URL: z.string().optional(),

  // The domain-verification token OpenAI issues for an app (plugin) built on
  // this MCP server, served as plain text at
  // /.well-known/openai-apps-challenge on the MCP host. Public by design: it
  // only proves control of the domain. Unset (the default): that path is 404.
  OPENAI_APPS_CHALLENGE_TOKEN: z.string().optional(),

  // The shared secret of the internal tool routes (`/internal/dapti/tools`):
  // a server-to-server assistant lists the MCP tools there and runs them as a
  // member of a workspace it has already verified, sending this value as
  // `x-dapta-service-token`. Unset or blank (the default, and every fork):
  // those routes answer 404 as if they did not exist. Server-only.
  DAPTI_SERVICE_KEY: blankAsUnset(
    z
      .string()
      .refine((v) => v.trim().length >= 32, {
        message: 'DAPTI_SERVICE_KEY must be at least 32 characters (openssl rand -base64 32).',
      })
      .optional(),
  ),

  // The onboarding's persona context (`GET /internal/onboarding/persona-context`):
  // what a person answered to one of the deployment's own campaign forms (the
  // guides and their communities) before signing up, read back for their
  // onboarding. A deliberate cross-tenant read, so it is fenced:
  //   PERSONA_CONTEXT_SERVICE_KEY   the shared secret the server-side caller
  //                                 sends as `x-dapta-service-token`, at least
  //                                 32 characters. Server-only.
  //   PERSONA_CONTEXT_FORM_IDS      the campaign forms, by `form.id`,
  //                                 comma-separated. Never a whole workspace.
  //   PERSONA_CONTEXT_ACCOUNT_CODE  optional: the listed forms must also belong
  //                                 to the account with this `account.code`.
  // The key or the form list unset (the default, and every fork): the route
  // answers 404 as if it did not exist.
  PERSONA_CONTEXT_SERVICE_KEY: blankAsUnset(
    z
      .string()
      .refine((v) => v.trim().length >= 32, {
        message: 'PERSONA_CONTEXT_SERVICE_KEY must be at least 32 characters (openssl rand -base64 32).',
      })
      .optional(),
  ),
  PERSONA_CONTEXT_FORM_IDS: z
    .string()
    .optional()
    .transform((v) =>
      (v ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  PERSONA_CONTEXT_ACCOUNT_CODE: blankAsUnset(z.string().trim().optional()),

  // How long after the identity service last vouched for a member at a
  // verified web login (the issue time of that login's token, stamped on the
  // member) an MCP sign-in may still act as that member. dForms is not told
  // when someone is removed upstream, so this is when MCP access ends for a
  // person who stops coming to the web app. Checked at boot whatever
  // MCP_OAUTH_PROVIDER says: the web side reads it too, for how often a login
  // renews that stamp. 1 to 365 days, 30 when unset (the sibling calendars
  // product's name and default).
  OAUTH_LINK_MAX_AGE_DAYS: blankAsUnset(z.coerce.number().int().min(1).max(365).default(30)),

  // Product analytics — OUR OWN telemetry about the people who USE Dapta Forms
  // (signup, publish, activation), drained from the outbox by AnalyticsCapture.
  //
  // NOT to be confused with NEXT_PUBLIC_POSTHOG_KEY, which is a DIFFERENT thing
  // that already exists: the deployment-wide default for the tracking pixels a
  // form OWNER puts on their own PUBLIC form page to measure THEIR respondents
  // (see apps/web/components/tracking/resolve-tracking.ts). The two must never
  // share a variable — pointing them at one key would inject our telemetry into
  // every customer's public form.
  //
  // Unset (the default) = product analytics OFF: nothing is enqueued and
  // nothing is sent, so a bare fork runs end to end and makes zero third-party
  // requests. This is a write-only ingestion key, never a personal API key.
  PRODUCT_ANALYTICS_KEY: z.string().optional(),
  PRODUCT_ANALYTICS_HOST: z.string().url().default('https://us.i.posthog.com'),

  // Dapta-estate onboarding sync (cloud only) — the `dapta_sync` outbox kind.
  // On the wizard's first answer and on completion, the API pushes the new
  // account into the rest of the Dapta estate: mappable answers to the IAM's
  // onboarding endpoints, then a call to the FlowStudio contact-sync flow that
  // upserts the HubSpot contact.
  //
  // IAM_BASE_URL here is a DELIBERATE REVERSAL of "the API has no IAM_BASE_URL"
  // (see completeOnboarding): the cohort *probe* still runs in the web, but the
  // sync is a durable outbox side-effect and those run in the API. The same
  // IAM_API_KEY value is ALSO read by the web (the probe's `x-api-key`).
  //
  // All four unset (the default, and every bare fork) = the feature does not
  // exist: nothing is enqueued, no third-party request is ever made.
  //
  // IAM_BASE_URL + AUTH_PROVIDER=workos ALSO selects identity-service-backed
  // workspaces (0015): memberships, roles, invitations and "last opened" are
  // read from / written to the IAM with the caller's bearer, and the local
  // account/member rows are a projection. Unset = local-only workspaces.
  IAM_BASE_URL: z.string().url().optional(),
  // Staff of the deployment, by email domain (comma-separated, no `@`). With
  // the identity service configured, a person whose email is on one of these
  // domains may search the WHOLE estate and enter any workspace, as an admin,
  // the way the Dapta app lets its team; the row minted for that carries
  // `member.access_grant = 'staff'` and is never shown on the team's roster.
  // Unset (the default, every fork) = nobody is staff.
  IAM_STAFF_DOMAINS: z
    .string()
    .optional()
    .transform((v) =>
      (v ?? '')
        .split(',')
        .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
        .filter(Boolean),
    ),
  IAM_API_KEY: z.string().optional(),
  DAPTA_SYNC_FLOW_URL: z.string().url().optional(),
  DAPTA_SYNC_FLOW_KEY: z.string().optional(),

  // dCal, the scheduler a `scheduler` step can embed instead of Calendly.
  //
  // There is deliberately NO token here, and that is the whole point of this
  // integration: dCal projects the same identity service this app does, so the
  // author's own session is the credential. The API forwards their bearer to
  // dCal's host API to list the workspaces and event types they can already
  // reach; nothing is stored, nothing is encrypted, and a member can never see
  // another member's events because dCal scopes the answer to the token.
  //
  // Both are absent in a bare fork, which simply reports dCal unavailable and
  // offers Calendly (same graceful degradation as every other integration).
  // They are two hosts because dCal is two apps: `API` serves `/v1`, `APP` is
  // where a booking page and the event-type editor live.
  DCAL_API_BASE_URL: z.string().url().optional(),
  DCAL_APP_URL: z.string().url().optional(),

  // Object storage for the `file` question type. Uploads NEVER pass through
  // this process: the browser PUTs straight to the bucket with a short-lived
  // presigned URL the API mints, and the API verifies the object on submit.
  //
  // STORAGE_BUCKET is the switch. Unset, which is the default and every bare
  // fork, means the feature does not exist: it is refused at publish time and
  // the presign endpoint 404s, so a clone with no bucket boots and runs end to
  // end. Set it and storage turns on with the pod's own AWS credentials; there
  // is no key to configure in the normal case.
  //
  // STORAGE_PROVIDER exists only as an explicit kill switch (`none`) for a
  // deployment that wants the bucket configured but the feature off. It is NOT
  // how you turn storage ON. The bucket is.
  STORAGE_PROVIDER: z.enum(['none', 's3']).optional(),
  STORAGE_BUCKET: z.string().optional(),
  // Defaults to the region our own clusters run in, so a deployment whose
  // bucket lives beside its pods needs one variable, not two. Any other
  // deployment sets it; a mismatch fails the request, it does not misroute.
  STORAGE_REGION: z.string().default('us-east-2'),
  // Unset = AWS. Set for an S3-compatible endpoint (R2, MinIO), which also
  // needs STORAGE_FORCE_PATH_STYLE=true on most self-hosted servers.
  STORAGE_ENDPOINT: z.string().url().optional(),
  STORAGE_FORCE_PATH_STYLE: boolish.default('false'),
  // Unset on a pod with an instance/IRSA role, whose credentials the SDK's
  // default chain finds. These exist for a deployment with no role to attach.
  STORAGE_ACCESS_KEY_ID: z.string().optional(),
  STORAGE_SECRET_ACCESS_KEY: z.string().optional(),

  // Hard ceiling per file, in MB. A form owner may lower the limit on their own
  // question but never raise it past this; the presign call and the post-upload
  // HeadObject both enforce it, so a client that lies about `size` still fails.
  UPLOAD_MAX_FILE_MB: z.coerce.number().int().positive().max(1024).default(10),
  // Life of the upload URL. Long enough for a slow connection to finish a
  // 10 MB PUT, short enough that a leaked URL is worthless by the time it
  // travels. Note that with role credentials the URL also dies with the role
  // session, whichever comes first.
  UPLOAD_PRESIGN_TTL_SEC: z.coerce.number().int().positive().max(3600).default(600),
  // Life of the owner's download URL. Minted per click, never stored, never
  // mailed. A link with a longer life than this is a bug, not a feature.
  UPLOAD_DOWNLOAD_TTL_SEC: z.coerce.number().int().positive().max(3600).default(300),
  // Signing secret for the permanent file links a webhook payload carries
  // (`url` on every file answer, resolved on the web host at click time).
  // Optional on purpose: unset, the key is derived from FORMS_ENCRYPTION_KEY
  // under a label of its own, so a deployment that already has that key needs
  // nothing new. Set this only to sign links with a dedicated secret. Changing
  // whichever one is in use revokes every link already sent. With neither set,
  // payloads carry no `url` and the link route answers 404. Server-only.
  FILE_LINK_SECRET: z
    .string()
    .refine((v) => v === '' || v.trim().length >= 32, {
      message: 'FILE_LINK_SECRET must be at least 32 characters (openssl rand -base64 32).',
    })
    .optional(),

  // Spam protection: a human check (Cloudflare Turnstile) a form owner can turn
  // on per form, verified by THIS service before a final submit is written.
  //
  // The two keys are the switch, and they come as a pair: both unset (the
  // default, and every bare fork) means the feature does not exist here, the
  // editor shows the toggle disabled and no form ever loads a third-party
  // script. One set without the other refuses to boot. The site key is public
  // (it travels to the browser inside the public form payload, never through a
  // NEXT_PUBLIC_ build-time variable); the secret never leaves this process.
  //
  // CAPTCHA_PROVIDER is an explicit kill switch (`none`) for a deployment that
  // keeps its keys loaded but wants the check off everywhere. It is NOT how the
  // check is turned on: with both keys set and this unset, the provider is
  // `turnstile`.
  CAPTCHA_PROVIDER: z.enum(['none', 'turnstile']).optional(),
  CAPTCHA_SITE_KEY: z.string().optional(),
  CAPTCHA_SECRET_KEY: z.string().optional(),
  // Per-attempt timeout of the server-side token check, in ms. One short retry
  // follows an outage, inside a total budget of 4 s, so a submit is never held
  // past the browser's own 8 s per-attempt limit.
  CAPTCHA_VERIFY_TIMEOUT_MS: z.coerce.number().int().positive().max(4000).default(2500),
  // Token hosts: a comma-separated list of the hostnames a challenge token may
  // have been minted on (bare hostnames, not origins). When UNSET the token's
  // host must be the host of PUBLIC_APP_URL, and is not checked when that is
  // empty. When SET it must be one of the list, and the host of PUBLIC_APP_URL
  // is always included. For a deployment that serves its public forms on more
  // than one host, e.g. during a domain move,
  // CAPTCHA_HOSTNAMES="forms.example.com,forms.example.org". Entries are
  // trimmed and lowercased and blanks are dropped (all blank reads as unset).
  // An entry written as an origin (https://forms.example.com) is reduced to
  // its hostname; anything else that is not a plain hostname (a wildcard, a
  // host:port) refuses to boot while the check is on.
  CAPTCHA_HOSTNAMES: z.string().optional(),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

/** `PREMIUM_FEATURES` for the vanity slug: unset reads as `open`, the default it always had. */
export function vanityPremiumMode(env: Pick<ServerEnv, 'PREMIUM_FEATURES'>): 'open' | 'locked' {
  return env.PREMIUM_FEATURES ?? 'open';
}

/**
 * Whether the identity service's workspaces are on: `IAM_BASE_URL` with the
 * `workos` auth provider. The API builds its workspace projection exactly
 * then, and the projection is what writes the Dapta AI paid verdict.
 */
export function iamWorkspacesEnabled(env: Pick<ServerEnv, 'IAM_BASE_URL' | 'AUTH_PROVIDER'>): boolean {
  return env.AUTH_PROVIDER === 'workos' && !!env.IAM_BASE_URL;
}

/**
 * `REFERRAL_PROGRAM`: explicit wins; unset is on exactly when the identity
 * service runs (`iamWorkspacesEnabled`), which is Dapta's own deployments, and
 * off for a fork or a local dev. The same "unset follows the deployment"
 * rule as `attributionPremiumMode`.
 */
export function referralProgramEnabled(
  env: Partial<Pick<ServerEnv, 'REFERRAL_PROGRAM' | 'IAM_BASE_URL' | 'AUTH_PROVIDER'>>,
): boolean {
  if (typeof env.REFERRAL_PROGRAM === 'boolean') return env.REFERRAL_PROGRAM;
  return env.AUTH_PROVIDER === 'workos' && !!env.IAM_BASE_URL;
}

/**
 * `PREMIUM_FEATURES` for hiding the attribution. Explicit wins; unset is
 * `locked` exactly when the workspace projection runs (`iamWorkspacesEnabled`,
 * the only writer of the paid verdict), else `open`: without it no workspace
 * could ever prove it pays, and the switch would be a control that can never
 * move (a fork with IAM_BASE_URL but another auth provider included).
 */
export function attributionPremiumMode(
  env: Pick<ServerEnv, 'PREMIUM_FEATURES' | 'IAM_BASE_URL' | 'AUTH_PROVIDER'>,
): 'open' | 'locked' {
  if (env.PREMIUM_FEATURES) return env.PREMIUM_FEATURES;
  return iamWorkspacesEnabled(env) ? 'locked' : 'open';
}

/**
 * True when the `file` question type is available on this deployment.
 *
 * The bucket is the switch (see STORAGE_BUCKET); `STORAGE_PROVIDER=none` is an
 * explicit override that keeps a configured bucket but turns the feature off.
 * Every caller asks this, and nothing branches on the raw variables, so a
 * fork with no bucket takes exactly one path.
 */
export function isStorageEnabled(env: Pick<ServerEnv, 'STORAGE_BUCKET' | 'STORAGE_PROVIDER'>): boolean {
  return Boolean(env.STORAGE_BUCKET) && env.STORAGE_PROVIDER !== 'none';
}

/** What the spam-protection check needs on a deployment where it exists. */
export interface CaptchaSettings {
  provider: 'turnstile';
  siteKey: string;
  secretKey: string;
  timeoutMs: number;
}

type CaptchaEnv = Pick<
  ServerEnv,
  'CAPTCHA_PROVIDER' | 'CAPTCHA_SITE_KEY' | 'CAPTCHA_SECRET_KEY' | 'CAPTCHA_VERIFY_TIMEOUT_MS'
>;

/**
 * The spam-protection settings, or null when the check does not exist on this
 * deployment: no keys (every bare fork) or the `none` kill switch. Every caller
 * asks this and nothing branches on the raw variables, so a fork with no keys
 * takes exactly one path. A blank value reads as unset, the way an empty line
 * in `.env` does.
 */
export function captchaSettings(env: CaptchaEnv): CaptchaSettings | null {
  if (env.CAPTCHA_PROVIDER === 'none') return null;
  const siteKey = env.CAPTCHA_SITE_KEY?.trim() ?? '';
  const secretKey = env.CAPTCHA_SECRET_KEY?.trim() ?? '';
  if (!siteKey || !secretKey) return null;
  return { provider: 'turnstile', siteKey, secretKey, timeoutMs: env.CAPTCHA_VERIFY_TIMEOUT_MS };
}

type CaptchaHostEnv = Pick<ServerEnv, 'CAPTCHA_HOSTNAMES' | 'PUBLIC_APP_URL'>;

/** One DNS name: dot-separated labels of letters, digits and inner hyphens. */
const HOSTNAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

/**
 * The hosts a challenge token may have been minted on, or null when the host
 * is not checked. CAPTCHA_HOSTNAMES unset (or blank) keeps the original rule:
 * the host of PUBLIC_APP_URL, and no check when that is empty. Set, it is that
 * list plus the host of PUBLIC_APP_URL, so the app's own host can never be
 * listed out. Throws on an entry that is not a hostname: a typo there would
 * otherwise refuse every protected submit made on that host.
 */
export function captchaHostnames(env: CaptchaHostEnv): string[] | null {
  const appHost = appHostnameOf(env.PUBLIC_APP_URL);
  const listed = (env.CAPTCHA_HOSTNAMES ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
    .map(captchaHostnameOf);
  if (listed.length === 0) return appHost ? [appHost] : null;
  return [...new Set(appHost ? [appHost, ...listed] : listed)];
}

/** An entry of CAPTCHA_HOSTNAMES (trimmed, lowercased) as a bare hostname. */
function captchaHostnameOf(entry: string): string {
  let host: string | null = entry;
  if (entry.includes('://')) {
    // An origin is what an operator copies from CORS_ORIGINS; the token
    // carries no scheme or port, so only the hostname is compared.
    try {
      const url = new URL(entry);
      host = url.protocol === 'https:' || url.protocol === 'http:' ? url.hostname : null;
    } catch {
      host = null;
    }
  }
  if (!host || !HOSTNAME.test(host)) {
    throw new Error(
      `Refusing to boot: CAPTCHA_HOSTNAMES entry "${entry}" is not a hostname. List bare ` +
        'hostnames (forms.example.com) or origins (https://forms.example.com), comma-separated; ' +
        'wildcards and ports are not supported.',
    );
  }
  return host;
}

function appHostnameOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

/**
 * Fail loud on a half-configured check rather than run without it: one key
 * without the other is a typo, not a choice, and quietly treating it as "off"
 * would ship an unprotected form its owner believes is protected. The kill
 * switch is exempt, so reaching for it can never be what stops a pod booting,
 * and so is a deployment without keys, where CAPTCHA_HOSTNAMES is never read.
 */
function assertCaptchaEnv(env: CaptchaEnv & CaptchaHostEnv): void {
  if (env.CAPTCHA_PROVIDER === 'none') return;
  const site = Boolean(env.CAPTCHA_SITE_KEY?.trim());
  const secret = Boolean(env.CAPTCHA_SECRET_KEY?.trim());
  if (site && !secret) {
    throw new Error('Refusing to boot: CAPTCHA_SITE_KEY is set without CAPTCHA_SECRET_KEY. Set both, or neither.');
  }
  if (secret && !site) {
    throw new Error('Refusing to boot: CAPTCHA_SECRET_KEY is set without CAPTCHA_SITE_KEY. Set both, or neither.');
  }
  if (env.CAPTCHA_PROVIDER === 'turnstile' && !site) {
    throw new Error(
      'Refusing to boot: CAPTCHA_PROVIDER=turnstile needs CAPTCHA_SITE_KEY and CAPTCHA_SECRET_KEY.',
    );
  }
  if (site && secret) captchaHostnames(env);
}

export const clientEnvSchema = z.object({
  NEXT_PUBLIC_API_URL: z.string().url().default('http://localhost:4000'),

  // Browser half of product analytics (pageviews + admin activity). Same
  // project as PRODUCT_ANALYTICS_KEY above; deliberately a SEPARATE name from
  // the per-form NEXT_PUBLIC_POSTHOG_* pixels — see the note there. The
  // ingestion key is public by design (it ships in every bundle and can only
  // write events), which is exactly why it may be NEXT_PUBLIC_. Unset = the
  // admin loads no analytics script at all.
  NEXT_PUBLIC_PRODUCT_ANALYTICS_KEY: z.string().optional(),
  NEXT_PUBLIC_PRODUCT_ANALYTICS_HOST: z.string().url().default('https://us.i.posthog.com'),

  // The deployment's own GTM container for PLATFORM pages (login, onboarding,
  // admin) — the marketing half of the telemetry above. NOT to be confused
  // with NEXT_PUBLIC_GTM_ID, which is the form OWNER's container on their
  // PUBLIC form pages; the two must never share a variable or a page (see
  // apps/web/components/analytics/platform-gtm.tsx). Unset on a Dapta (workos)
  // build falls back to Dapta's own container in code; unset on a bare fork =
  // no platform GTM at all.
  NEXT_PUBLIC_PLATFORM_GTM_ID: z.string().optional(),
});

export type ClientEnv = z.infer<typeof clientEnvSchema>;

/** Parse + validate server env, throwing a readable error on misconfiguration. */
export function loadServerEnv(source: NodeJS.ProcessEnv = process.env): ServerEnv {
  const parsed = serverEnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  // Fail loud: the `local` auth backend is an unauthenticated dev stub and must
  // never serve production. A fork has to consciously opt into a real provider
  // (WorkOS overlay) — we refuse to boot rather than silently run wide open.
  if (parsed.data.NODE_ENV === 'production' && parsed.data.AUTH_PROVIDER === 'local') {
    throw new Error(
      'Refusing to boot: AUTH_PROVIDER=local is an unauthenticated development stub and cannot run in ' +
        'production. Set AUTH_PROVIDER=workos (with the private auth overlay) or another real provider.',
    );
  }
  assertCaptchaEnv(parsed.data);
  // A malformed deprecated-hosts setting fails here, at boot, not on the first
  // request to a listed host.
  apiDeprecation(parsed.data);
  // The same for the MCP OAuth settings: a login that cannot work never boots.
  mcpOAuth(parsed.data);
  // And for the referral campaign's end: a typo must not silently run forever.
  referralCampaignEndsAt(parsed.data);
  return parsed.data;
}

/** An ISO 8601 date-time with an explicit time zone (`Z` or `+hh:mm`). */
const ISO_DATE_TIME_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * `REFERRAL_CAMPAIGN_ENDS_AT` in epoch ms, or null when unset (no end). Throws
 * on anything that is not an ISO date-time with a time zone: a date alone or a
 * zone-less time would end the campaign at a different hour on each server.
 */
export function referralCampaignEndsAt(
  env: Partial<Pick<ServerEnv, 'REFERRAL_CAMPAIGN_ENDS_AT'>>,
): number | null {
  const raw = env.REFERRAL_CAMPAIGN_ENDS_AT?.trim();
  if (!raw) return null;
  const ms = ISO_DATE_TIME_WITH_ZONE.test(raw) ? Date.parse(raw) : Number.NaN;
  if (Number.isNaN(ms)) {
    throw new Error(
      `Refusing to boot: REFERRAL_CAMPAIGN_ENDS_AT (${JSON.stringify(raw)}) is not an ISO date-time with a ` +
        'time zone. Use e.g. 2026-12-31T23:59:59Z or 2026-12-31T23:59:59-05:00, or leave it unset for no end.',
    );
  }
  return ms;
}

/** True when DATABASE_URL points at Postgres (vs SQLite). Scheme is case-insensitive. */
export function isPostgresUrl(url: string): boolean {
  const u = url.toLowerCase();
  return u.startsWith('postgres://') || u.startsWith('postgresql://');
}

/** What a deployment sends on the API hosts it lists as deprecated. */
export interface ApiDeprecation {
  /** Bare hostnames, lowercased, without duplicates. */
  hosts: string[];
  /** The origin callers should move to (`https://api.example.org`), no trailing slash. */
  successorOrigin: string;
  /** The `Deprecation` value: an RFC 9651 Date, `@` and Unix seconds. */
  deprecation: string;
  /** The `Sunset` value (an HTTP-date), or null when none is configured. */
  sunset: string | null;
}

type ApiDeprecationEnv = Pick<
  ServerEnv,
  'API_DEPRECATED_HOSTS' | 'API_SUCCESSOR_URL' | 'API_DEPRECATION_DATE' | 'API_SUNSET_DATE'
>;

/**
 * One DNS name: dot-separated labels of letters, digits and inner hyphens.
 * Named apart from the captcha host list's own pattern (a separate change) so
 * the two cannot collide when both land.
 */
const DNS_HOSTNAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

/**
 * The deprecated-API-hosts settings, or null when API_DEPRECATED_HOSTS is
 * unset or blank (the default, and every fork), in which case the other three
 * are not read. Throws on anything malformed: a typo in a host would silently
 * measure nothing, and a bad date or successor would send callers a header
 * they cannot use. `loadServerEnv` calls it, so that happens at boot.
 */
export function apiDeprecation(env: ApiDeprecationEnv): ApiDeprecation | null {
  const listed = (env.API_DEPRECATED_HOSTS ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
    .map(deprecatedHostOf);
  if (listed.length === 0) return null;
  const hosts = [...new Set(listed)];

  const successor = successorUrlOf(env.API_SUCCESSOR_URL);
  if (hosts.includes(successor.hostname)) {
    throw new Error(
      `Refusing to boot: API_DEPRECATED_HOSTS lists ${successor.hostname}, the host of API_SUCCESSOR_URL. ` +
        'The successor cannot be deprecated in favour of itself.',
    );
  }

  const deprecatedAt = deprecationDateOf('API_DEPRECATION_DATE', env.API_DEPRECATION_DATE);
  if (deprecatedAt === null) {
    throw new Error(
      'Refusing to boot: API_DEPRECATED_HOSTS is set without API_DEPRECATION_DATE. The Deprecation ' +
        'header (RFC 9745) is a date: set the day the hosts were deprecated, e.g. 2026-01-31.',
    );
  }
  const sunsetAt = deprecationDateOf('API_SUNSET_DATE', env.API_SUNSET_DATE);
  if (sunsetAt !== null && sunsetAt < deprecatedAt) {
    throw new Error(
      'Refusing to boot: API_SUNSET_DATE is earlier than API_DEPRECATION_DATE (RFC 9745 section 4 ' +
        'forbids a Sunset before the Deprecation).',
    );
  }

  return {
    hosts,
    successorOrigin: successor.origin,
    deprecation: `@${Math.floor(deprecatedAt / 1000)}`,
    sunset: sunsetAt === null ? null : new Date(sunsetAt).toUTCString(),
  };
}

/** An entry of API_DEPRECATED_HOSTS (trimmed, lowercased) as a bare hostname. */
function deprecatedHostOf(entry: string): string {
  let host: string | null = entry;
  if (entry.includes('://')) {
    // An origin is what an operator copies from CORS_ORIGINS; the Host header
    // is compared without its port, so only the hostname is kept.
    try {
      const url = new URL(entry);
      host = url.protocol === 'https:' || url.protocol === 'http:' ? url.hostname : null;
    } catch {
      host = null;
    }
  }
  if (!host || !DNS_HOSTNAME.test(host)) {
    throw new Error(
      `Refusing to boot: API_DEPRECATED_HOSTS entry "${entry}" is not a hostname. List bare ` +
        'hostnames (api.example.com) or origins (https://api.example.com), comma-separated; ' +
        'wildcards and ports are not supported.',
    );
  }
  return host;
}

/** API_SUCCESSOR_URL as a URL, when it is a plain https origin; throws otherwise. */
function successorUrlOf(value: string | undefined): URL {
  const raw = value?.trim() ?? '';
  let url: URL | null = null;
  try {
    url = raw ? new URL(raw) : null;
  } catch {
    url = null;
  }
  const plainOrigin =
    url !== null &&
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    url.pathname === '/' &&
    !raw.includes('?') &&
    !raw.includes('#') &&
    DNS_HOSTNAME.test(url.hostname);
  if (!plainOrigin) {
    throw new Error(
      `Refusing to boot: API_SUCCESSOR_URL ${raw ? `"${raw}" ` : ''}must be an https origin such as ` +
        'https://api.example.org (no path, query or credentials) when API_DEPRECATED_HOSTS is set.',
    );
  }
  return url as URL;
}

/** `YYYY-MM-DD`, or that day with `THH:MM`, optional seconds and fraction, and a zone. */
const ISO_DATE =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/;

/**
 * A deprecation or sunset date in epoch ms, or null when unset or blank.
 * Throws on anything else than the formats above, including a day the
 * calendar does not have (`Date.parse` rolls 2026-02-30 into March).
 */
function deprecationDateOf(name: string, value: string | undefined): number | null {
  const raw = value?.trim() ?? '';
  if (!raw) return null;
  const match = ISO_DATE.exec(raw);
  const [y, m, d] = match ? [Number(match[1]), Number(match[2]), Number(match[3])] : [0, 0, 0];
  const day = new Date(Date.UTC(y, m - 1, d));
  const ms = Date.parse(raw);
  if (!match || day.getUTCFullYear() !== y || day.getUTCMonth() !== m - 1 || day.getUTCDate() !== d || Number.isNaN(ms)) {
    throw new Error(
      `Refusing to boot: ${name} "${raw}" is not a date. Use YYYY-MM-DD (midnight UTC) or an ISO 8601 ` +
        'date-time with a zone, e.g. 2026-01-31T00:00:00Z.',
    );
  }
  return ms;
}

/** The MCP OAuth adapters a deployment can select. */
export const MCP_OAUTH_PROVIDERS = ['workos'] as const;
export type McpOAuthProviderName = (typeof MCP_OAUTH_PROVIDERS)[number];

/** What the MCP server needs to verify an MCP connection's token and to point a client at the login. */
export interface McpOAuthConfig {
  provider: McpOAuthProviderName;
  /** The identity provider's issuer: an origin, no trailing slash. Every token's `iss`. */
  issuer: string;
  /** The MCP endpoint as customers reach it: the OAuth resource, and every token's `aud`. */
  resource: string;
  /** Where the protected-resource metadata (RFC 9728) of `resource` is published. */
  resourceMetadataUrl: string;
}

type McpOAuthEnv = Pick<ServerEnv, 'MCP_OAUTH_PROVIDER' | 'WORKOS_AUTHKIT_DOMAIN' | 'MCP_PUBLIC_URL'>;

const MCP_PATH = '/mcp';
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * A URL setting of the MCP login, parsed. https only, except on a loopback
 * host so the flow can be tried on a laptop. A trailing slash is tolerated;
 * anything that would silently change what tokens are checked against is not.
 */
function oauthUrl(name: string, raw: string | undefined): URL {
  const value = (raw ?? '').trim();
  if (!value) throw new Error(`Refusing to boot: ${name} is required when MCP_OAUTH_PROVIDER is set.`);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Refusing to boot: ${name} (${JSON.stringify(value)}) is not a URL.`);
  }
  const local = LOOPBACK.has(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error(`Refusing to boot: ${name} must be https (plain http only on a loopback host), got ${JSON.stringify(value)}.`);
  }
  if (url.username || url.password) throw new Error(`Refusing to boot: ${name} must not carry credentials.`);
  return url;
}

/**
 * The MCP OAuth settings, or null when MCP_OAUTH_PROVIDER is unset or blank
 * (the default, and every fork), in which case the other values are not read.
 * Throws on anything missing or malformed, because a login that cannot work
 * (a wrong issuer or audience fails every token in silence) must not be
 * served. `loadServerEnv` calls it, so that happens at boot. The API also
 * checks the public URL's host against MCP_ALLOWED_HOSTS when it builds the
 * adapter (`mcpOAuthSettings`), with the door's own Host comparison.
 */
export function mcpOAuth(env: McpOAuthEnv): McpOAuthConfig | null {
  const provider = (env.MCP_OAUTH_PROVIDER ?? '').trim().toLowerCase();
  if (!provider) return null;
  if (!(MCP_OAUTH_PROVIDERS as readonly string[]).includes(provider)) {
    throw new Error(
      `Refusing to boot: MCP_OAUTH_PROVIDER=${JSON.stringify(env.MCP_OAUTH_PROVIDER)} is not one of: ${MCP_OAUTH_PROVIDERS.join(', ')}. Leave it unset for API keys only.`,
    );
  }

  const issuerUrl = oauthUrl('WORKOS_AUTHKIT_DOMAIN', env.WORKOS_AUTHKIT_DOMAIN);
  if (trimSlashes(issuerUrl.pathname) !== '' || issuerUrl.search || issuerUrl.hash) {
    throw new Error(
      `Refusing to boot: WORKOS_AUTHKIT_DOMAIN must be an origin like https://auth.example.com, with no path, got ${JSON.stringify(env.WORKOS_AUTHKIT_DOMAIN)}.`,
    );
  }

  const resourceUrl = oauthUrl('MCP_PUBLIC_URL', env.MCP_PUBLIC_URL);
  if (`/${trimSlashes(resourceUrl.pathname)}` !== MCP_PATH || resourceUrl.search || resourceUrl.hash) {
    throw new Error(
      `Refusing to boot: MCP_PUBLIC_URL must be the /mcp endpoint customers reach, like https://mcp.example.com/mcp, got ${JSON.stringify(env.MCP_PUBLIC_URL)}.`,
    );
  }

  return {
    provider: provider as McpOAuthProviderName,
    issuer: issuerUrl.origin,
    resource: `${resourceUrl.origin}${MCP_PATH}`,
    resourceMetadataUrl: `${resourceUrl.origin}/.well-known/oauth-protected-resource${MCP_PATH}`,
  };
}

/** `value` without leading or trailing '/', in linear time. */
function trimSlashes(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === '/') start++;
  while (end > start && value[end - 1] === '/') end--;
  return value.slice(start, end);
}
