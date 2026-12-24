# @quill/shared

## 0.1.0

### Minor Changes

- 6579900: Settings moved behind the profile button, and became Account settings.

  The rail is Home · Forms · Submissions · Analytics · Integrations. Bottom-left
  sits a profile button (avatar, name, email) whose menu lists the account
  entries under an "Account settings" eyebrow (Workspaces · Brand kit ·
  Notifications · Public page) and Log out, the way the Dapta app's admin panel
  does it. `/admin/account` is the area behind it, with the same four entries as
  a sub-nav:

  - **Workspaces**: every workspace the person belongs to, as cards (role,
    active member count, Current / Invited badges) with Open (switch into it),
    Manage (members and invitations of THAT workspace, without switching; hidden
    on an invitation, which is accepted by opening) and New workspace. Managing
    a workspace by id sends the API a per-call workspace header instead of the
    cookie; every action carries the id explicitly.
  - **Workspace detail**: rename, Members table (role change, Activate /
    Deactivate, Remove for owners; admins may retract invitations) and
    Invitations table (pending invitations from the identity service with
    Resend, plus locally invited members), invite dialog.
  - **Brand kit**, **Notifications**, **Public page** (with the person's identity
    fields) moved from `/admin/branding` and `/admin/settings`; both old URLs
    redirect. Brand kit and Notifications name the workspace they act on.
  - i18n: `admin.chrome.profileMenu.*`, `admin.account.*` (EN + ES);
    `admin.chrome.nav.branding/settings`, `admin.chrome.signOut/viewPublic`,
    `admin.settings.appearance*` and the orphaned settings headings are gone.

- 35d1586: List every form's webhook on the account's integrations page — and make failed deliveries visible at all.

  The Connections page offers HubSpot and Calendly, the two things you connect once
  per account. Webhooks are configured per form, so they were nowhere on it: the
  only way to answer "which of my forms send data out, and where?" was to open each
  form's Connect tab in turn. The dashboard's own shortcut to that page has always
  been labelled "Integrations & webhooks", a promise the page did not keep.

  It keeps it now. Below the connections grid — a separate section, not a fourth
  card, because a webhook has no token and no connection state to report — sits an
  inventory: one row per webhook, with the form that owns it, the endpoint, whether
  a signing secret is set, which submission phases it fires on, whether it is
  enabled, and a link into that form's Connect tab. Editing stays with the form.
  Disabled webhooks are listed rather than hidden; one that quietly stopped firing
  is the case worth finding here. A form that stores two webhooks shows two rows,
  because two is a legal configuration and an inventory that rounds it down would
  disagree with what is stored.

  Fixing the delivery column turned up a bug that predates it. The admin matched an
  outbox row to a form by a top-level `formId` in its payload, but destination rows
  carry `{ destination, ctx }` with the id in `ctx` — so **no webhook or HubSpot
  failure had ever been visible in the admin**, including in the per-form "deliveries
  that did not land" panel built to show exactly that. Only `booking_sync` rows
  matched, which is why every test passed over the hole. The matcher now reads both
  shapes. That panel starts working on forms where it had always rendered nothing,
  and the account inventory can show a failure count without any new storage: same
  rows, same account scope in SQL, grouped per form.

  There is deliberately no "healthy" badge. Successful deliveries are not queried,
  so a queue with no failures cannot be told apart from a webhook that has never
  run, and claiming health for the second is worse than saying nothing.

  Adds `admin.connections.webhooks` to the message catalog in both locales.

- 8985783: A "Dapta Agents" door in the admin rail, and the public badge signs itself as
  Forms again.

  **The attribution pill reads "Made with Dapta Forms" and draws the Forms `F`.**
  Copy and mark move together (`growth.madeWith` in both locales, `BrandMark` in
  `made-with-badge.tsx`), and so does the destination: the published image now
  defaults `NEXT_PUBLIC_LANDING_URL` to the Forms landing on the platform's site,
  with the trailing slash the host requires to keep the query string. The pill's
  `utm_medium` is `form-button` (was `badge`); the thank-you CTA keeps
  `confirmation`. Reports filtering on the medium have to accept both spellings
  across the release date. Nothing changes for a fork: the loop is still gated on
  `NEXT_PUBLIC_SIGNUP_URL` and hidden by `NEXT_PUBLIC_HIDE_BADGE`.

  **"Dapta Agents" in the admin nav.** Last item of the rail, on every viewport
  (expanded, 64px collapsed, mobile drawer), rendered only when the deployment
  sets `NEXT_PUBLIC_PLATFORM_URL`, so a fork's rail carries no dead item. It is a
  plain anchor to a new tab with the same trailing arrow as the app-switcher rows,
  never `aria-current`, tagged `utm_source=forms&utm_medium=sidebar` through the
  new `lib/suite.ts` helper that the app-switcher now shares. The switcher's
  first row is renamed to "Dapta Agents" too, so one destination has one name.

  The confirmation CTA drops its em dash ("Get Dapta Forms, free").

- 41ec9f2: Branded date picker for the analytics custom range.

  The From and To fields behind the "Custom" chip on a form's Analytics page were
  OS-native date inputs, so their popup came from the browser: unthemed, off-brand,
  and different on every platform. They are now a token-styled trigger plus a mini
  calendar popover that follows the light and dark theme like every other admin
  control, with the accent used for the selected day and a rim on today.

  The calendar opens on the current value (or today), pages by month, starts the
  week on Monday for Spanish and Sunday for English, and is fully keyboard
  operable: arrows move by day and week, Home and End jump to the week's ends,
  PageUp and PageDown page months (Shift pages years), Enter picks, Escape closes
  and returns focus to the field. A clear button empties the field. Bounds are
  unchanged (From cannot pass To, To cannot pass today, all in UTC like the server),
  and Apply still swaps a reversed range before it reaches the URL.

  New catalog keys under `admin.datePicker` (placeholder, dialog label, previous
  and next month, clear) in both locales.

- 91dd383: In-app announcements: Dapti's announcement runs from December 10 through January 10 (Bogota time), with its light and dark animation, and the integrations one now ends December 9. An announcement can set `completesOnVisit: false` for a route everyone lands on (the home): there a visit completes nothing, the pop-up shows on that route too, and its button files the follow itself. `GET /v1/me/announcement` carries `completesOnVisit`.

  An announcement animation can carry words and come once per language (`visual.localized`): the files are `{src}-{locale}-{light|dark}`, and the dashboard loads the reader's language. Dapti's animation shows a real prompt and the form Dapti builds from it, in Spanish and in English.

- 7e71117: The API reference behind the new API docs page under Developers.

  - `API_REFERENCE`: every route an API key may call (44), with its area, parameters, an example request and an example answer, plus `apiEndpoints()`, `apiCurl()`, `apiAnchor()` and `apiDisplayPath()` to render it. Also the error codes, the limits (120 requests a minute per key, 10 active keys per person per workspace) and what a key cannot do.
  - `admin.apiDocs` in English and Spanish, keyed by the same route strings, so a route or a parameter without its text does not compile.
  - The API checks the reference in its own tests: the documented routes must equal the key allowlist in both directions, every example body goes through the real handler with a key and passes the strict validation, every example answer only names fields the handler returns, and the example 400 is the one the API really sends.

- 8961511: The admin API now returns each form's links: `publicUrl` and `editorUrl`.

  An agent working through the API had no way to hand a person the form it just
  built: the link was never in a response, so it had to guess the shape, and most
  guesses were wrong. Every route that returns a form (`POST /v1/forms`,
  `GET /v1/forms/:id`, each item of `GET /v1/forms`, `PUT /v1/forms/:id`,
  `PUT /v1/forms/:id/slug`, duplicate and publish, plus the `current` form of a
  409 `STALE` answer) now carries both:

  - `publicUrl` is the form's public link, the same one the dashboard copies: the
    workspace's current public code (its vanity slug once it claims one) and the
    form's current slug, so it follows a rename.
  - `editorUrl` opens the form in the builder.

  Both are absolute URLs on `PUBLIC_APP_URL`. A deployment that leaves it empty
  gets `null` for both, and nothing else changes.

  To keep one rule for the link, `publicFormPath` and `PUBLIC_FORM_SEGMENT` moved
  from the web app into `@quill/shared`, next to a new `formEditorPath` and a
  `formLinks` helper that joins both onto the app URL; the web re-exports them
  from where it always imported them. `@quill/db` gains `getAccountPublicCode`,
  which reads one workspace's canonical public code.

- 04d39c0: Revert a form to its previously published version, by API or from the editor.

  Publishing directly is safe because it can be undone in one click.

  - Every publish now keeps the live config it replaces (`previous_config`) and
    when that version went live (`previous_published_at_ms`: the last publish,
    or the form's creation for a form that was live before its first publish).
  - `POST /v1/forms/:id/revert` puts the previous version back live, and the
    version it replaces becomes the previous, so reverting twice undoes the
    revert. The destinations the form has now are kept, and a pending draft is
    not touched. With nothing to go back to it answers 409 `NOTHING_TO_REVERT`.
    An API key may call it. The public form serves the reverted version as soon
    as the call returns.
  - Form responses carry `previousPublishedAt` (epoch-ms, or null when there is
    nothing to revert to). The stored version itself stays on the server.
  - In the editor, the Publish button gains a menu with "Revert to the previous
    published version". It shows when that version went live, is disabled while
    there is none, and asks first in a dialog that names the date and says the
    draft does not change.
  - `@quill/db` gains `revertForm` and `FormRow.previousPublishedAt`;
    `@quill/shared` gains the `admin.publish` revert copy (EN + ES).

- 373627e: Paying Dapta AI workspaces can turn off the "Made with dForms" attribution.

  **One rule.** `showAttribution` in `@quill/shared` decides, from the
  workspace's choice and its cached paid verdict: the attribution is hidden only
  when the workspace asked for it and the deployment runs `PREMIUM_FEATURES=open`
  or the verdict reads paid and is under `ATTRIBUTION_VERDICT_MAX_AGE_MS` (30
  days) old. A stale verdict fails closed: the attribution shows again until a
  member opens dForms. So does one stamped more than
  `ATTRIBUTION_VERDICT_MAX_SKEW_MS` (5 minutes) in the future. The deployment rule (`NEXT_PUBLIC_SIGNUP_URL`,
  `NEXT_PUBLIC_HIDE_BADGE`) still applies on top.

  **Data.** Migration 0028 adds `account.hide_attribution` (0/1, default 0, so
  every existing workspace keeps showing it), `account.dapta_paid` (1/0, null
  until seen) and `account.dapta_paid_checked_at`. The choice and the verdict are
  kept apart, so a lapsed subscription keeps the choice and brings the
  attribution back on its own. `getAttributionSwitch`, `setHideAttribution` and
  `cacheDaptaPaid` read and write them; a projected membership (and a staff
  grant) can carry `paid`, which is written with the time of the read, and a
  read without one keeps the old verdict.

  **Payloads.** `PublicForm` and `PublicLinkPage` gain an optional
  `showAttribution`; absent reads as shown, exactly as before.

  **Emails.** `SubmissionNotifier.sendSubmissionReceived` and
  `sendSubmissionConfirmed` take an optional `{ growthCta: false }` that sends
  the email with no growth button and no text line, decided at send time.

  **Config.** `PREMIUM_FEATURES` is optional now. Read it through
  `vanityPremiumMode` (unset is `open`, as it always was) or
  `attributionPremiumMode` (unset is `locked` when `iamWorkspacesEnabled`, that
  is `IAM_BASE_URL` with `AUTH_PROVIDER=workos`, else `open`).

  **Copy.** `admin.attributionSetting` (the Brand kit row) and
  `admin.editor.design.badgeSizeHiddenHint`, in English and Spanish.

- 5a29839: New i18n strings for transport-resilient autosave: `admin.editor.saveOffline`, `admin.integrations.saveOffline`, and `admin.integrations.saveRetrying` (EN + ES) — shown when a save request never reaches the server and autosave is retrying on its own.
- 4a38827: Forms can render the attribution badge at a smaller size, chosen in the Design panel. Existing forms are unchanged.

  The "Made with" pill is fixed at one size on every public surface, and on a form
  run as a paid-traffic landing page it is the loudest thing on screen that is not
  the author's own brand. Design now offers it as an axis, `badgeSize`, beside the
  logo controls: two values, Small and Medium.

  Two values rather than three. `logoSize` carries a Large because the host's own
  logo is the point of the page; nobody has asked for the attribution to be bigger
  than it already is, and every value is CSS plus a toggle segment forever.

  Medium is the default and is the size the pill has always rendered at, so an
  absent value resolves to the exact pixels a published form already shows. That
  is the same additive-config rule every other design axis follows.

  Small shrinks the pill AND the wrapper around it. Shrinking the pill alone would
  leave the space it used to fill, and the resulting hole reads worse than the
  larger badge did. The wrapper has four context-dependent paddings (the base, the
  cover footer, the one-page layout, and the wide band where the pill attaches
  under the centred card), and all four come down together.

  The badge needs no new props: the design attributes are stamped on the form root
  and the pill is a descendant of it on all five of its call sites, so the live
  preview and the public page pick the size up at once. The builder canvas is not
  one of them, because it never draws the badge at all.

  It stays a per-form setting rather than joining the workspace brand kit, which
  carries identity (logo, colors, type, shape) and deliberately excludes every
  size token.

- bb7077e: An authorable promo banner, a reveal screen with a look, and client logos that
  can leave the cover.

  `cover.bannerColor`, `cover.bannerTextColor` and `cover.bannerSize` give the
  promo strip a fill, a text colour and one of three heights. Absent on any axis
  keeps the derived tint and padding the stylesheet has always applied.

  `formRevealSchema` gains a presentation: `loader` picks the animation
  (`spinner` — the default and the existing look — `bar`, `versus`, or `none`),
  `loaderSize` and `textSize` scale the mark and the copy across four steps,
  `accentBackground` floods the screen with the form's accent, and
  `versusYouLabel` / `versusMatchLabel` / `versusStatusLabel` name the two sides
  of the `versus` layout and the live status under the match. The new pure helper
  `resolveRevealPresentation` owns the defaults so the builder canvas and the
  public renderer cannot disagree about them. The `md` mark is pinned to the size
  this screen has always drawn, so an unconfigured reveal — and every form's
  submitting screen, which shares the same spinner — is unchanged.

  `cover.clientLogosScope` chooses where the "trusted by" marquee renders: the
  cover (absent — every existing config, and the only place it has ever shown),
  the reveal interstitial, or both. Resolved by the new pure helper
  `showClientLogosOn`, which keeps the existing `showClientLogos` master switch
  deciding first.

  **Behaviour change:** the one-page (`vertical`) layout now honours
  `cover.showClientLogos`. It previously ignored the toggle entirely, so a stored
  config with `layout: 'vertical'` and `showClientLogos: false` was still showing
  its marquee; after this it is hidden, as the slides layout already did.

  `@quill/shared` also exports `blendHex`, the TS twin of CSS `color-mix`, so the
  editor can run a contrast readout against a surface the stylesheet derives
  rather than stores.

- 67bd1e2: The booking date property records the day the lead BOOKED, and a form may carry
  only one HubSpot destination.

  **Behaviour change:** `hubspot.bookingSync.dateProperty` now receives the
  calendar day the booking happened, not the day of the meeting. The two differ
  whenever someone books ahead, and this property is what monthly "meetings
  booked" reporting counts by — a demo booked Aug 31 for Sep 3 was landing in
  September. The meeting's own start time is unaffected: it has always been, and
  remains, `hoursProperty`.

  Two consequences follow from the same change. The day is no longer gated on a
  resolvable meeting start — a provider that reports no start time still tells us
  a booking happened, so the date is written and only `hoursProperty` is skipped
  (this restores parity with the pilot this flow replaced). And the new
  `bookingSync.dateTimezone` chooses the IANA zone that day is floored in;
  blank/absent stays UTC, the platform default, so no stored config changes
  meaning. A portal reporting in `America/Bogota` should set it, or every booking
  from 19:00 local onwards is recorded on tomorrow. An unusable zone warns and
  falls back to UTC rather than failing the delivery.

  `@quill/types` also exports `hasExtraHubspotDestination` and
  `ONE_HUBSPOT_DESTINATION_MESSAGE`: a form may be written with at most one
  HubSpot destination. A second one is a trap because the three readers resolve
  the pair three different ways: the Connect screen edits the FIRST regardless of
  `enabled`, submit delivers EVERY enabled destination, and booking resolves the
  first ENABLED one. The second is therefore always invisible in the admin, and
  which of the two is doing anything depends on flags that screen never shows —
  on a disabled-first pair it is the second that runs bookings. It was a workaround
  from when a field mapping was one question → one property; a mapping now fans
  out to several, so the case is covered. Enforced on the two paths that AUTHOR a
  destinations array (`PUT /v1/forms/:id/destinations` and `POST /v1/forms`);
  `PUT /v1/forms/:id` stages a draft, and drafts strip the key. Deliberately NOT
  in `formConfigSchema` — a form that already stores two must keep parsing and
  stay editable, which is how it gets fixed — and deliberately not on duplicate,
  which copies stored state rather than authoring it, so the copy inherits the
  violation instead of becoming uncopyable. Multiple webhooks are unaffected.

  The rule is "never go UP", not "never hold two": `hasExtraHubspotDestination`
  takes the STORED array as its second argument and refuses only an increase.
  Several screens edit one field and write the whole array back — the builder's
  per-question property picker and its field-key rename both do — so a form that
  already carries two round-trips two on every unrelated save, and a count-only
  guard would refuse those writes and make the picker unusable on precisely the
  forms this rule exists to clean up.

  The Connect screen now says so: a form storing more than one HubSpot destination
  shows a notice on the HubSpot card that the extra one is invisible, is not
  running at booking time, and will be dropped when the tab next saves — the
  collapse was already the behaviour, silently.

- 11af0cd: Button text color, phone placeholder and no phone focus on a one-page form.

  - `branding.buttonTextColor` (`formBrandingSchema` and `FormBranding`): optional, nullable, validated as a CSS color. The label color of a solid button (`buttonStyle` resolved to `solid`): the Next / Submit button and the CTA of the final screen. Absent, `null` or blank keeps the automatic color that contrasts with `primaryColor`; ignored for `outline` and `soft`. Not part of the brand kit.
  - A `phone` step's `placeholder` now replaces the automatic number mask when it is not blank; absent or blank keeps the mask, which still follows the country.
  - On the one-page layout no question takes focus on load, the phone included, so an embedded form no longer scrolls its host page. Slides is unchanged.
  - i18n (EN + ES): `admin.editor.design.buttonTextColor`, `buttonTextAuto`, `buttonTextLowContrast`.
  - MCP: `branding.buttonTextColor` in the config schema with its description; the `phone` step type explains its placeholder.

- 61067f7: A `checkbox` question type: one native box with text beside it, for a consent line such as "I accept the privacy policy".

  - `FORM_FIELD_TYPES` gains `'checkbox'` (last), so `formFieldType`, the API v1 schema and the MCP schema accept it. No new step fields: `question` is the text beside the box, `required` blocks submit until it is checked, `helper` is an optional line under it.
  - Links in the text as `[text](https://url)`. Only http(s) links render as links (new tab); any other scheme stays literal text. Engine: `parseInlineLinks`, `inlineLinksPlainText`, `isCheckboxChecked`, `isHiddenStep`.
  - Checked stores `true`; unchecked stores nothing (never `false`). `canonicalizeAnswer` turns `'true'` into `true`. A checkbox question is shown as written: no `[key]` tokens and no question variants.
  - Validation: `validateAnswerCode` returns the new code `'consent'` for a required box left unchecked and `'option'` for any other value; `validateAnswer` says "Check the box to continue.". i18n: `renderer.errors.consent` (EN + ES).
  - `hidden`, `defaultValue` and URL prefill have no effect on a checkbox: it always shows and always starts unchecked.
  - `goto` and `terminal` have no effect on a checkbox either: `resolveGoto` and `answeredPath` skip them, and `resolveStepDisplay` drops both from the resolved step.
  - Answers: a check in the table, the CSV, the response panel, the owner email and the MCP; the column header shows the links as their text (`stepLabel`, `summarizeAnswersByStep`). `stepLabel` accepts an optional `type`.
  - MCP `get_form_guide`: the `checkbox` step type and a note that its question takes no placeholders.

- d555b23: Connect page: on the hosted dForms MCP (or where a fork sets `MCP_CLAUDE_DIRECTORY_URL` to its own listing), the Claude tab starts at the connector's page in Claude's directory (open it, click Connect, log in), with the custom connector folded underneath for organizations that turn the directory off. Claude Code opens with a note that the same Claude account already carries the connector, and a button to the listing. On any other MCP address (dev, self-hosted), both tabs read exactly as before.
- 73be7ec: Copy for the new "Connect your agent" page and the Tools page, in English and Spanish.

  - `admin.developers.connect`: the connector guide (log in with your account, no API key) with steps for Claude, ChatGPT, Claude Code, Codex, Cursor, OpenClaw and Hermes, the open-app actions, the walkthrough copy and the sign-in it shows.
  - `admin.developers.tools`: the Tools page, with a plain-language line and an example request for every MCP tool, keyed by the tool's name.
  - `admin.home.agentBanner` and `admin.home.agentCard`: the home banner and the "Connect your agent" card.
  - `admin.chrome.nav`: `developers` reads "Connect your agent", a new `tools` entry, and the platform door reads "Sales AI Agents".
  - Removed: `admin.developers.keys`, `admin.developers.guide`, `admin.developerDocs`, `admin.apiDocsPage` and `admin.chrome.developersMenu`, whose screens are gone. `admin.apiDocs` stays: the REST reference specs still use it.

- 310f098: Connections tells the truth about a server-supplied token, and the Trends chart
  stops distorting itself.

  **The chart was stretched, not styled that way.** It drew a fixed 720-unit
  viewBox with `preserveAspectRatio="none"` into a container roughly twice that
  wide, so every mark was scaled ~2x horizontally and not at all vertically. The
  tell was the isolated-day marker: a `<circle>` rendered as an ellipse, and
  horizontal strokes came out twice as thick as vertical ones. The viewBox now
  tracks the measured container width, so one unit is one pixel and nothing is
  scaled. Date ticks follow that width too — a fixed three-tick rule left a wide
  chart with two labels and a gap between them.

  **The metric picker was the last native `<select>` in the admin**, so the
  operating system drew its chevron hard against the control's border and its
  popup ignored the theme. It uses the shared `Select` now, like every other
  control.

  **"Not connected" was wrong whenever the deployment supplied the token.** A
  provider can be fully working through its env fallback while
  `account_integration` is empty — the page reported the empty table and said
  nothing about the working integration, which reads as broken. `GET
/v1/integrations` now also returns which providers the server supplies, and the
  page has a third state for it that explains connecting your own replaces it for
  that account. Env knowledge stays in the API; `@quill/db` still never reads the
  environment.

  Also: the Connect buttons line up. The action row had no `mt-auto`, so HubSpot's
  two-line description pushed its button a line below Calendly's. And the two
  providers get real brand marks instead of a generic sync/calendar glyph —
  inline SVG, because a fork has to render with no CDN reachable.

  New `admin.connections` strings in EN and ES: `serverProvided`,
  `serverProvidedTitle`, `serverProvidedBody`.

- bdc9341: Copy for the dCal card on the Connections page, and a sentence for every way a
  Salesforce connection can fail (a timeout, a role that may not connect).
- 310f098: Two new cover toggles, and an editor topbar that stops overflowing.

  `cover.bannerScope` chooses where the promo banner renders — every screen (the
  default, and what every existing config keeps doing) or the cover alone.
  `cover.showClientLogos` switches the "trusted by" marquee off without deleting
  the logos; only an explicit `false` hides it, so existing configs still show
  theirs. Both are additive optional fields, resolved by the new pure helpers
  `showBanner` and `showClientLogos`.

  The editor topbar no longer wraps its controls onto a second line or pushes
  Publish off-screen: the form-name input is now the bar's only elastic child,
  and the tab labels, link labels and publish pill each reveal at the width where
  they actually fit rather than all at once.

- 9550e22: Create a form without publishing it: `POST /v1/forms` and the `create_form` MCP tool take an optional `publish` (default `true`, so every existing caller keeps getting a live form).

  With `publish: false` the config, after every check a live create runs, is stored as the form's draft, and the live config is an empty shell (its language, layout, look and destinations, no steps; the public read serves only its language). Nobody can answer the form until `POST /v1/forms/{id}/publish` (or `publish_form`) makes the draft live, so an agent can show the user the form first and publish it only once they agree.

  - **Public link of a form never published**: it now says the form is not published yet, in the form's language, instead of drawing an empty form, and loads none of its tracking. The draft is never read there.
  - **Status everywhere**: the forms list, the header of a form's screens, the builder's link, embed and QR controls, the preview's address bar and the chat preview say "Not published" for a form whose live version has no steps. `GET /v1/forms` reports `liveStepCount` for that.
  - **Nothing reaches a form never published**: its public link refuses answers, funnel events and booking callbacks (404 `NOT_PUBLISHED`), so nothing is stored, delivered or counted; its metadata and share card name nothing of it; the member profile page and the public link page leave it out until it goes live (the link page editor still lists it). The public read of it serves only its language: no name, no look.
  - **Legacy forms**: any form whose live version has no step (a blank form never filled, or one published empty) is treated the same way: its link shows the notice, takes no answers and stays off the profile and link pages. It had nothing to answer before either; the notice replaces an empty form.
  - **First publish** of a form never published keeps no previous version, so there is nothing to revert it back to (a revert used to empty it again).
  - **Duplicate** of a form never published is unpublished too and keeps its draft (it used to copy an empty form).
  - **Discard on a form never published** leaves it empty and still unpublished (there is no live version to go back to); `discard_draft` says so and points at `delete_form`.
  - `@quill/db`: `createForm` takes `draftConfig`; `unpublishedShell`; `FormSummary.liveStepCount`; `listLinkPageForms(db, accountId, { liveOnly })`.
  - i18n: `admin.forms.statusNotPublished*`, `admin.editor.preview.notLive*`, `renderer.notPublished*`, `home.daptiHome.notPublished`, `admin.apiDocs.params.formPublish` (EN + ES).

- a463b72: `@quill/shared`: English and Spanish copy for the CRM cards' "send partial responses too" switch, its Salesforce warning and the Google Sheets complete-only note. `@quill/mcp`: the published form config schema keeps `events` on HubSpot and Salesforce destinations, and `set_destinations` describes it and each kind's default.
- cec133e: Add `admin.home.dapti` in both catalogs: the copy of the chat with Dapti that leads the home when a deployment turns it on (title, form suggestions, composer, tool and status lines, the "keep going in the builder" fallback and the labels of the chat's blocks).
- 41a53c7: Add `admin.home.daptiHome` in both catalogs: the copy around the chat with Dapti on the home (the live preview of the form it writes, the Chat and Preview tabs on a phone, "Open in the builder" and the history of conversations).
- 2c57409: Copy for three cards of the Dapti chat: the live form and the draft pictured on the publish card ("Published" / "Draft", how many design settings change), the figures and ranking of `dcb-metrics`, and the responses of `dcb-responses` ("N of M responses", "See all in Submissions").
- 38b217b: Add `admin.home.dapti.usage` in both catalogs: the copy of what a person spends on the chat with Dapti (the free messages counter, Dapta credits and what they are, the screen once the free messages of the day are used up with its buttons, and the one-time note about what Dapti remembers).
- 4dbb819: Copy for the Dapti home's chips and for choice cards that take several options,
  in both locales.

  Each chip of the empty chat (`admin.home.dapti.suggestions`) is now an object
  with an `id`, the short `label` the person reads and sends, and the full
  `prompt` Dapti receives in the turn's context: a complete draft with a cover,
  the brand, a background, options as cards with an emoji or an image, a slider
  and a reveal where the case asks for them. The chips are a lead form, a
  feedback form, a quiz that scores leads and the week's results.

  Adds `admin.home.dapti.choice.multiHint`, `multiConfirm` and
  `multiConfirmCount` for a `dcb-select` with `multiple: true`.

- 05d14e3: Dapti's choice cards show what each option sets before the person picks it.

  A `dcb-select` that offers fonts, colors or logos is drawn as a grid of
  previews instead of plain rows (`apps/web/lib/dapti/choice-preview.ts`,
  `dapti-choice.tsx`):

  - **Fonts**: each option set in its own face, with a sample line (the form's
    first question, or "Aa Bb Cc 123"), and the font in use marked "Current".
  - **Colors**: a swatch, the hex, and a sample button in that color whose text
    reads on it; the color in use marked "Current".
  - **Logos**: each image on a checkerboard, picked in the grid and sent with
    "Use this logo"; "Another logo" asks Dapti for a different one. Images are
    drawn only in an `<img>` (https or `data:image`), an http one is named by
    its site, and one that fails to load shows its site instead.
  - On a desktop or tablet, pointing at a font (or a color of a card Dapti named
    a color card) draws it on the live preview beside the chat, labelled
    "Preview only, not saved"; nothing is written.

  The card says what it offers with new optional fields (`kind: font | color |
logo` on the card; `font`, `color`, `image`, `hint`, `current` on each
  option). A card without them still gets a preview when two or more labels are
  exactly dForms fonts or a label carries a six digit hex; any other card is the
  plain list it was.

  - i18n: `admin.home.dapti.choice.*` and `admin.home.daptiHome.choicePreviewing`
    (EN + ES).

- bd76ebe: Copy for what became of an answered Dapti confirm card, in English and Spanish: working on it while the turn that answers the yes runs, done with the chosen button named, may have run when the turn stopped while its change may have run, and not finished when it stopped without running it. The upgrade card says the person went on in Lite once chosen.
- 277a86f: Add copy to `admin.home.dapti` in both catalogs for the chat on the home: "taking longer than usual" beside Thinking, what the chat says when Dapti stops responding and it stops waiting, what a conversation says for a stored question with no stored answer (with "Ask again"), and the screen reader text while a kept conversation opens.
- 9d818bd: Dapti chat: two new strings for a public form link inside the text of an answer, the tooltip and screen reader name of its copy icon ("Copy link", "Copiar link") and the note that it opens in a new tab.
- 6dfa238: New catalog keys for a more compact chat with Dapti on a phone and a clearer
  publish card.

  `home.daptiHome.previewMore` names the phone preview's overflow button (Restart,
  the note that nothing is submitted, Close). `home.dapti.confirmCard.discard` is the
  publish card's short "Discard" / "Descartar". Under `home.dapti.renders`, the
  publish card's design rows: `diffLabel`, `diffColor`, `diffFont`, `diffLogo`,
  `diffTo`, `colorPair`, `colorDefault`, `logoAdded`, `logoRemoved`,
  `logoFrom`, `logoTo`, `fontFileChanged`, `diffMoreOne`, `diffMoreOther`, and
  `colorNames` (twelve plain color names, English and Spanish).

- de9306e: Announcements can carry a narrated video (`visual.narrated`): one file per language for both themes, played by the person with sound and native controls. Dapti's announcement uses it, and its copy gains an optional `docsHref` for a "Read the docs" link. New strings for the link and for the "What is Dapti?" button in Dapti's chat, in English and Spanish.
- 94504f1: Copy for the onboarding script that opens on a demo form on the Dapti home,
  in both locales.

  A person who finishes the wizard choosing Dapti now sees the demo form the
  wizard built: Dapti names what it has one by one (cover, logo, background,
  options with emoji or images, slider, reveal), the preview walks through it
  screen by screen, and three buttons follow: "Adapt it to my business",
  "Change the questions" and "Publish as is".

  Adds `admin.home.dapti.script.demo.*` in both locales.

- 3852176: Copy for the resource hub's onboarding script on the Dapti home, in both
  locales.

  A new account that signs up on its way to a playbook and chooses Dapti lands
  on the home instead of the playbook: a greeting that names the guide's
  account, a summary of the guide with "Open the guide" and "Download the PDF",
  guides it has not read yet, and one offer by its use case (a feedback form, or
  a form to qualify leads). Someone who asked for the PDF on the landing gets it
  downloaded once on arrival, with a notice and a large button in case the
  browser blocked it.

  Adds `admin.home.dapti.script.recursos.*` in both locales.

- 02b81a0: Copy for the second wave of the Dapti onboarding script, in both locales.

  - `admin.home.dapti.script.demo.adaptNoWebsite`: "Adapt it to my business"
    after "I don't have a website", saying there is none so Dapti adapts the
    demo without asking for it again.
  - `admin.home.dapti.script.recursos`: the recommendations question names the
    topics of the guides (`recsAskTopics`, `recsAskOther`, `topics`) instead of
    their titles; the offer gains event and applications forms (`offerEvent`,
    `offerApplications`) and two buttons, "Yes, build it" and "No, thanks"
    (`offerYes`, `offerNo`), with Dapti's goodbye after a No (`offerDeclined`).

  Removes `recsAsk`, `offerLeadsCta` and `offerFeedbackCta`.

- 114dff8: Copy for Dapti's scripted onboarding on the home, in both locales.

  A person who finishes the wizard choosing "Build it with Dapti" now gets fixed
  steps the page draws by itself: paste your website (or "I don't have a
  website"), the brand read from it, the form being built with each capability
  named as it happens, and what to do next with "Publish and copy the link"
  first. The format, background and cover cards show a small moving picture of
  each option.

  Adds `admin.home.dapti.script.*` and the option names under
  `admin.home.dapti.choice` (`layoutSlides`, `layoutVertical`,
  `backgroundSolid`, `backgroundPhoto`, `backgroundGradient`, `coverWith`,
  `coverWithout`) in both locales.

- c27fe09: Copy for the Dapti preview's draft-first label ("Unpublished draft" / "Borrador sin publicar"), its close button, and the dot on a phone's Preview tab when a turn changed or opened the form.
- c28dc85: Make dark the theme, and light the opt-in — no more "System".

  The colour scheme had three values and the third one served nobody. `System`
  followed the OS by stamping no `data-theme` at all, so a viewer on a light-mode
  machine got a dashboard neither they nor we had chosen, and the choice they
  thought they had made was really a choice not to make one. The product is
  authored dark, an unbranded public form is pinned dark regardless of any cookie
  (`lib/form-design.ts`), and the one surface that followed the OS was the admin
  chrome — the only place the inconsistency could show.

  Dark is now the default and light is a deliberate opt-in. The sidebar control
  becomes a two-state flip instead of a three-state cycle, and the Settings picker
  names both. `admin.chrome.theme.system` is gone from the message catalog in both
  locales.

  No migration: `isThemePref` no longer recognises `system`, and `getThemePref`
  already falls back to `dark` for anything it does not recognise, so a browser
  still carrying the old cookie lands on the new default rather than on a scheme
  that can no longer be selected.

  The token sheet's `@media (prefers-color-scheme: light)` block stays. Dapta Forms
  can no longer reach it — the root layout now always stamps `dark` or `light` —
  but it is the fallback for a self-host that embeds these tokens without our
  layout, which would otherwise be stuck on the dark base with no way to opt out.

- 9b42f40: Every integration carries its own delivery log, and a delivery can be read back.

  **The failure list was loud in the wrong place.** The Connect tab rendered one
  flat "Deliveries that did not land" block, sitting loose between the integrations
  and Tracking and mixing all four outbox kinds. It answered "something is broken"
  without answering "which of these three integrations", and on a form with a dead
  endpoint its retries pushed Tracking and Emails off the screen — the diagnosis
  was louder than everything it was diagnosing. Each card now owns its history, so
  the reason a webhook is failing is read beside the URL that is failing.

  The log does not live _inside_ the card either. A card is a settings form, and
  twenty-five rows of history in the middle of one buries the endpoint URL the
  reader came for. The card carries a single line — a count, red when something
  failed — and the log opens in a dialog where a long list is free to be long.

  **It is a history, not a failure list.** The queue never deleted its `done` rows;
  nothing had ever asked for them, so a webhook that works and a webhook that has
  never fired looked identical. `listFormDeliveries` takes `kinds` and `statuses`
  (defaulting to the original failures-only answer, so existing callers are
  unaffected), and the `kinds` filter runs in SQL — which is what makes asking for
  landed rows viable at all, since they are most of the table. A new
  `(account_id, kind, updated_at)` index serves that read; the only index this
  table had served the worker's opposite question.

  **Deliveries can now be read back.** Three nullable columns record the request
  body actually sent and the status and body that came back. The enqueued `payload`
  is not those bytes, and only those bytes answer the question every webhook
  debugging session opens with. `NULL` means NOT RECORDED — an older row, or a kind
  whose adapter has no single request to report — never "an empty body was sent".
  Both bodies are truncated on write. An attempt that reports no transcript leaves
  the stored one alone, so the last retry of a host that stopped resolving cannot
  erase what the endpoint used to say.

  **Test deliveries are listed.** The admin's "Send test" is synchronous and never
  passed through the queue, so the log stayed empty during exactly the session it
  exists to help — wiring up an endpoint, when the test is often the only delivery
  that has run. It is a real signed POST, so it is recorded, badged as a test, and
  written already-terminal so the worker can never send it a second time.

  **Email rows can be attributed to a form.** `SubmissionNotification` never
  carried `formId` — it was used to resolve the template and then dropped — so no
  email delivery could be traced to the form that sent it. Additive; rows enqueued
  before this stay unattributable.

- d2a4351: Add `deploymentEnvironment` and `deploymentHost`: they read a deployment's public URL and say whether it is production (`prd`), a development or staging install (`dev`), or a local one (`local`).
- 0217bf8: A "Developers" page in the admin, where each person manages the API keys of their workspace.

  - New rail item "Developers" (code icon) between Integrations and Docs, in the open and collapsed rail and in the mobile drawer, active on `/admin/developers`.
  - The page lists keys with their name, last four characters, creation date and last use. A member sees their own keys; an owner or admin sees every active key of the workspace and who created each one.
  - Creating a key asks for a name (1 to 60 characters) and then shows the full key once, with a copy button and a warning that it cannot be shown again. Closing the dialog drops it.
  - Revoking asks for confirmation and takes the key off the list. Reaching ten active keys shows a clear limit message (`KEY_LIMIT`).
  - Empty state that explains what a key is, an error state when the list cannot load, and no horizontal scroll at 375 px.
  - The page is built against the `/v1/api-keys` contract of the API v1 spec. The docs section is a placeholder (`DeveloperDocs`) until the guide and the agent skill land.
  - i18n: `admin.chrome.nav.developers`, `admin.developers.*` and `admin.developerDocs.*` (EN + ES).

- 468262a: The dForms look: the admin, the editor and the forms list wear the new brand, and the forms list reports each form's publish state.

  - **Tokens** (`@quill/shared`): `tokens.css` is rewritten around paper, ink and
    Signal Green (`--signal`), with `--score` for points, `--warning` for work
    that is not live yet, and `--panel` / `--sidebar` as work surfaces. Light and
    dark are both defined. This is the look of the admin; a public form does not
    read it for its base colours (see "Existing forms" below).
  - **Existing forms do not change.** A form published before the rebrand stored
    no colours, and an absent colour keeps meaning what it always meant: the dark
    ground, Signal White text and Program Lime accent, with Figtree. `DEFAULT_ACCENT`
    and `DEFAULT_CANVAS` in `@quill/shared` keep their old values, an unbranded
    public form is still pinned dark, and `public-form.css` owns the dark palette
    a form's own colours are drawn over instead of following the app's new tokens.
    The `legacy-markup` snapshots confirm it: the only differences in the rendered
    markup are the attribution text and the full stop below.
  - **New forms are born with the dForms look** (`@quill/engine`):
    `withNewFormBranding` writes a white ground, ink text and Signal Green into the
    config of a form created from nothing (the dashboard and `POST /v1/forms`, and
    the onboarding wizard), filling only what the caller left out. A copy of a form
    keeps its original's look. The editor shows the dForms preset card as selected.
  - The first-run wizard is a `.pf` surface that is the product's own screen, not
    a customer's form, so it wears the dForms colours (white, ink, Signal Green)
    written inline on its root instead of the dark ground a public form now owns.
  - **Theme presets** (`@quill/engine`): a `dforms` preset leads the list. The
    `control-room` preset keeps its id, so a form that stored it still shows its
    card as selected.
  - **Forms list** (`@quill/db`): `listForms` returns `hasDraft`, true while a
    form holds unpublished changes. It is computed in SQL from
    `draft_config IS NOT NULL`, so the draft itself is never read. `GET /v1/forms`
    documents the field, and the list shows it as a Published or Unpublished
    changes chip beside each form's submissions and completion figures.
  - **Editor**: one top bar with Build, Logic, Design and Connect as tabs, the
    unpublished chip beside the name, compact question rows with their points, a
    flat settings panel, a narrow Design panel beside a larger preview, and
    Connect in two columns. No control was removed.
  - **Submissions and Analytics**: one header for a form's screens ("Forms / the
    form's name" with its publish state, then Edit, Submissions, Analytics and
    Integrations as tabs), with each screen's own controls on its right: the
    workspace timezone and the CSV export on Submissions, the date range on
    Analytics. The table draws a sheet's grid and keeps its checkboxes away
    until Select is pressed, its selection bar floats over the foot of the page, a
    response reads as a flat list of questions and details, the Summary lays its
    cards out in two columns, and Analytics shows its figures as one band above
    Trends and then the drop-off list, both drawn in Signal Green. No control
    was removed.
  - **Search in the submissions table** (`@quill/db`): `SubmissionFilter` takes
    `search`, a case-insensitive substring looked for in the form's written
    answers (text, contact and URL questions; a name by its first and last name
    together). It is one more filter, so the table, the CSV export, the Summary
    and its answer search all follow it. The API reads it as `?search=` on those
    routes; the page keeps it in its own URL, shows it as a chip, and offers it
    as a box in the header of the Submissions screen and in the bar of the
    full-screen sheet. Accents are not folded.
  - **Summary**: every text card opens with its latest answers and "Show more",
    the contact questions (name, email, phone) included; they used to show a
    search box and nothing else. The panel a card opens has the Delete button
    the table's panel has, and deleting there refreshes the cards.
  - The fallback wordmark on a public form (a form with no logo) no longer appends
    a full stop to the form's name, for every form: on someone else's form it read
    as a typo in their title.
  - **No monospaced face**: the admin no longer loads a monospaced font or uses
    `font-mono`; URLs, keys, hex values and code samples are set in the sans.
  - **Name**: the product reads dForms everywhere a person sees it: invitation
    emails, the webhook note, the onboarding logo, the HubSpot mirror form's
    suffix ("<form> (dForms)", renamed in place the next time a form's mirror
    syncs) and the page title. A build is Dapta's own when
    `NEXT_PUBLIC_PRODUCT_NAME` is `dForms` or the old `Dapta Forms`, and shows
    `dForms` either way.
  - **Home**: the shortcuts no longer float in a column beside the list. The two
    that repeated the rail (Integrations, Analytics) are gone, and the two that
    lead somewhere the rail does not (Brand kit, Public page) form one band under
    the list, the width of the figures above it.
  - **Account settings**: a two-line statement header like Home's, and every
    screen without nested cards. A workspace opens with its tile, name, a Current
    chip and its id, then its name and timezone side by side, its tabs with Add
    member on the same row, and flat tables. Brand kit lays its settings out as
    rows (what it is on the left, the control on the right) with the three
    colours as swatches, the preview in a grey well and "Apply to existing forms"
    beside them; the preview shows how a NEW form would look (white, ink and
    Signal Green for what the kit leaves out). Notifications keeps both emails on
    the page and puts the live preview beside the fields from `xl`. Public page
    and Preferences use the same rows. No control, `data-testid` or heading the
    e2e specs read was removed. The Members and Invitations tables no longer make
    the page scroll sideways on a narrow screen.
  - **Email preview as an inbox**: the email preview, on Account settings and on a
    form's Connect tab, has an expand button that opens a mock of an inbox: the
    subject under its label, the sender, and the message on the grey page an HTML
    email draws itself on, with the answers as the two-column table the real email
    carries. It follows what you type. It draws no third-party logo and says it is
    a mock.
  - **Icons**: the admin draws its icons from a generated `icons.css` (built from
    `lucide-static` by `pnpm --filter @quill/web icons`) instead of `primeicons`.
    Class names are unchanged.
  - **QR codes**: on the Dapta brand the code carries the dForms mark in its
    centre, at error correction level H so it still scans.
  - The attribution pill under a public form reads "Made with dForms", and the
    sign-up line on the thank-you screen "Get dForms, free".
  - i18n: `admin.forms.col*`, `admin.forms.status*`, `admin.forms.noCompletion`,
    `admin.submissions.selectMode`, `admin.submissions.selectModeDone`,
    `admin.submissions.filters.searchResponses*`, `admin.submissions.filters.searchChip`,
    `admin.brandKit.notSetShort`, `admin.notifications.previewExpand`,
    `admin.notifications.previewMock.*` (EN + ES). `admin.home.integrations*` and
    `admin.home.analytics*` are removed; `admin.account.subtitle` and
    `admin.brandKit.subtitle` are shorter.

- 7eea7be: Record the page a form is answered on, and pass the landing's HubSpot visit along with it.

  An embedded form used to reach HubSpot without the visitor's tracking cookie
  (`hubspotutk`) and without the page it sat on, so the contact lost its original
  source and its earlier page views; it even lost the landing's UTM parameters,
  since the iframe only reads its own fixed `src`. The host page's `embed.js` can
  read all of that, and now answers when the form asks for it: at mount, and again
  right before each partial and complete submit, so the cookie is the one current
  at that moment. A bare iframe, or an old cached script, costs the submit at most
  150 ms and saves with the referrer as the page; a page that sets
  `data-dapta-forms-context="off"` on the iframe passes nothing. The script reads
  cookies and never writes one, leaves the cookie out when the visitor opted out of
  HubSpot tracking, and answers only our frames, at the origin of their `src`.

  On a direct link the page is the form's own URL without its prefill parameters,
  and the form's own `hubspotutk` goes along when the form loads its own HubSpot
  tracking ID.

  - `@quill/types`: `submissionSchema.visit`, a tolerant `submissionVisitSchema`
    (every field is checked on its own and dropped when it fails; a malformed visit
    never refuses a submission), `parseSubmissionVisit`, and the dashboard's safe
    view, `submissionVisitViewSchema` / `toSubmissionVisitView`, which carries a
    "HubSpot cookie received" flag (`hubspotCookie`) and never the cookie.
    `submissionViewSchema` gains `visit`.
  - `@quill/db`: migration 0023 adds the nullable `submission.visit` column in both
    dialects. `upsertSubmission` stores it with COALESCE, so a later save without a
    visit keeps the one already stored, and returns the merged row. The dashboard
    read side maps it to the safe view.
  - `@quill/destinations`: `DestinationContext.visit` (the contract's
    `SubmissionVisit`), and `formTitle`, the public title that names a page which
    reported none. The HubSpot mirror submission
    sends `hutk`, `pageUri`, `pageName` and `pageId` as its context, leaves out any
    empty key, and after a 400 retries once with the context it always sent; the
    Note names the page, the delivery detail says `+visit`, the cookie never
    reaches a log, and a cookie from another portal is reported. The webhook
    envelope gains a top-level `visit` (`pageUri`, `pageName`, `embedded`, and
    `hutk` when there is one), covered by the signature. The delivery history shows
    that body, and the receiver's answer, with the cookie hidden (`scrubHutk`), so
    a receiver that echoes its request cannot put it on screen. Without a visit,
    both send exactly what they sent before.
  - `@quill/shared`: the Page row, the HubSpot chip and the CSV's Page URL column,
    and the help of the HubSpot form submission switch and of the HubSpot tracking
    ID, in English and Spanish.

- e877d55: Feedback round (V2): graceful variable interpolation (sweeps orphaned
  punctuation when a `[field]` resolves empty); country-code phone input
  (bundled ISO 3166-1 data + E.164 value + subscriber-digit validation);
  branded admin dropdown combobox; account-level integration connect flow with
  AES-256-GCM encrypted-at-rest token storage (`account_integration` table,
  migration 0004, per-account token resolution with env fallback); Typeform-style
  per-form HubSpot mapping with smart auto-map; editable notification email
  templates (subject/body with `{{token}}` interpolation, escaped); webhook
  per-event triggers (`events: partial|complete`); soft banner styling; HubSpot
  booking-embed fallback.
- 59f1bbf: Feedback round (V3): authored step order is now authoritative at runtime —
  `runtimeSteps` no longer partitions steps into qualification-first /
  lead-capture-last, so the public form renders questions exactly as ordered
  in the editor (`flowGroup` continues to drive scoring exclusion only).
  Per-form email template overrides: `notification_setting` gains a nullable
  `form_id` (migration 0005, partial unique indexes on both dialects), repo
  helpers accept a form scope, and resolution merges form → account → stock
  per field. Shared i18n grows catalogs for the editor Connect tab (tracking
  pixels UI), guided HubSpot mapping copy, branded confirm dialogs, the @
  token picker, per-form email overrides, and localized name-step placeholder
  defaults (EN + ES).
- cbcef9c: Open an uploaded file in the dashboard instead of only downloading it.

  Every signed URL was an attachment, so the filename in the submissions table
  put a copy on disk and nothing else. An owner reading fifty applications ended
  up with fifty files in a downloads folder to read fifty documents. The filename
  now opens a dialog that shows the file, with the download inside it.

  Images, PDFs and plain text are drawn by the browser from the URL itself. Word
  documents are converted in the dashboard and shown in a frame that can run
  nothing, which is what makes it safe to render a stranger's document without
  picking through its markup first. The conversion is readable rather than exact,
  it loses columns and page furniture, and the dialog says so instead of implying
  the layout survived. Anything else, a spreadsheet or an archive or a Word file
  older than 2007, downloads on the first click as before: a dialog whose only
  content is a download button is a click of ceremony in front of the thing the
  person already asked for.

  What may be shown, and as what, is decided by the API from the file's
  EXTENSION, and the URL that renders it carries a Content-Type derived from the
  same place. The type recorded on the answer is not used for this and never
  could be: it is the string the browser typed when it asked to upload, nothing
  on the way in checked it, and it is also what the bucket stored. A real image
  whose answer claims to be a page would otherwise have been served as one. The
  extension is the single claim about an upload that was verified, against the
  file's own leading bytes, before it was accepted.

  Both URLs are still minted per click and live minutes, so nothing durable is
  rendered into a table of fifty rows. The download control re-mints rather than
  reusing the URL the dialog opened with, because a dialog can sit open longer
  than a signature lives and the download is the one action that must not fail
  after someone has decided to keep the file. A preview that expires offers a
  reload rather than a broken frame.

  The two upload routes are described in the OpenAPI document for the first time.

- 8009d2d: Groundwork for a "file" question type: object storage, presigned uploads, and
  server-side verification.

  This is the backend half. The type exists in the engine and the API, but no
  builder gallery entry and no public input render it yet, so no form can ask for
  a file until the renderer lands.

  The file never travels through the app. The browser asks the API for permission
  (`POST /v1/public/forms/:accountCode/:slug/uploads`, behind the same per-IP rate
  limit as the rest of the public surface), gets a presigned PUT that can write one
  key for a few minutes with one exact content type, and uploads straight to the
  bucket. That is what lets a 10 MB file exist at all: the current path caps the
  request body at 1 MB in the server action and 100 kb in the API.

  Two prefixes carry the difference between "a stranger wrote this" and "we
  checked it":

  - `incoming/{accountId}/{formId}/{sessionId}/{uuid}.{ext}` is the only place a
    browser may write. A bucket lifecycle rule expires it, so a visitor who
    uploads and abandons the form costs nothing.
  - `uploads/` is written by the API alone, after verification, and is the only
    prefix a stored submission ever points at.

  On submit, every file answer is checked before anything is persisted or scored:
  the object exists, its REAL size is within the limit (the size the client
  claimed is not evidence), its key is under this session's own staging prefix, and
  its first bytes match the extension it arrived under. A format with no signature
  to check, such as .txt or .csv, is accepted only under an extension that is
  genuinely signature-free. Executables and active documents (html, svg) are
  refused whatever the form owner configured. Verification is idempotent, so a
  partial save followed by a complete submit promotes the file once.

  Nothing in the bucket is public. Downloads are minted per click as short-lived
  signed URLs and always as an attachment, so an uploaded page cannot execute on
  an origin of ours. Deletion removes every VERSION of an object, because a
  versioned bucket turns an ordinary delete into a recoverable delete marker.

  Configuration is one variable in the normal case. `STORAGE_BUCKET` turns the
  feature on and the AWS SDK finds the pod's own role, so there is no key to
  configure; `STORAGE_PROVIDER=none` is an explicit off switch for a deployment
  that has a bucket but does not want the feature. Unset, which is the default and
  every bare fork, means the question type does not exist and the deployment boots
  and runs exactly as before. `UPLOAD_MAX_FILE_MB` (10 by default) is a ceiling a
  form owner can lower but never raise, and `STORAGE_REGION`, `STORAGE_ENDPOINT`
  and `STORAGE_FORCE_PATH_STYLE` cover S3-compatible storage.

  An answer rides in the existing answers JSON as `{ key, name, size, mime }`, so
  there is no migration and no new column. `parseFileAnswer` is the only reader of
  that shape; answer summaries print the respondent's own filename and never the
  object key, which keeps it out of notification emails and CSV exports.

- 40fe6fe: The file question, end to end: build it, answer it, download it.

  The storage groundwork shipped separately; this is the half a person can see.
  A form owner adds a "File upload" question from the builder gallery, a visitor
  picks a file and watches it upload, and the owner opens it from the submissions
  table.

  **Builder.** The gallery gets a File upload tile in the Text group. Its settings
  are four preset groups (documents, images, spreadsheets, archives) over a plain
  extension field, because "pdf, doc, docx, odt, rtf" is not a decision a form
  author wants to make and a bare text box is how a question nobody can answer
  gets published. Ticking a preset writes its extensions into the same list the
  field edits, so the two never disagree. The size field caps at the deployment's
  own ceiling, which the API reports rather than the dashboard assuming. An empty
  type list is called out, since it is almost never what the author meant.

  The canvas preview draws the real drop zone rather than a text placeholder: the
  canvas is the only place an author checks their work before publishing, and a
  question that previewed as an empty input would be lying about what it is.

  **Public form.** The upload starts the moment a file is chosen, not on Continue,
  so a visitor with a 9 MB document is watching a progress bar instead of a frozen
  button. It uses XMLHttpRequest because fetch still cannot report upload
  progress, and a progress bar is the whole difference between this feeling broken
  and feeling normal on a slow connection. Size and extension are checked in the
  browser first as a courtesy, and again on the server as the actual rule. Both
  layouts carry it, slides and vertical.

  The bytes go straight from the browser to the bucket. The presign request goes
  through a server action so the visitor's own address still reaches the API's
  rate limiter, and so no embed origin ever needs adding to an allowlist.

  **Submissions table.** A file answer renders as its filename with a download
  control instead of `[object Object]`, which is what the generic cell formatter
  produced. The signed URL is fetched on click rather than rendered into the page:
  a table of fifty rows would otherwise carry fifty short-lived credentials in its
  HTML, most of them expired before anyone clicked one. The endpoint behind it
  resolves the submission through a join on the caller's own account, so a guessed
  id from another workspace returns nothing rather than a working link.

  **Deployments with no bucket.** The tile is offered but disabled, with the
  reason on it, and the public input renders nothing at all. A bare fork sees a
  question type it cannot use rather than one that fails on the first click.

  Copy is EN and ES throughout. HubSpot auto-mapping suggests no property for a
  file question and no longer lets the words in "upload your company logo" map a
  PDF into a text property; the webhook test body carries the real answer shape.

- b8322ea: First-run onboarding wizard, behind `ONBOARDING_WIZARD` (**default on**).

  A brand-new workspace is asked three questions — role, industry, and what they
  want to use Forms for — and then picks the template its first form is built from,
  replacing the demo form that used to be seeded for everyone. The two are mutually
  exclusive by construction: the seed only writes into an account with zero forms,
  so `ONBOARDING_WIZARD` suppresses it rather than relying on operators to switch
  both correctly.

  > **Upgrading a self-hosted deployment:** because the flag defaults to on, this
  > release also turns `SEED_DEMO_FORM` inert — a new workspace gets the wizard and
  > the template it picks, not the seeded demo form. Set `ONBOARDING_WIZARD=false`
  > to keep the previous behaviour.
  - `@quill/types`: `accountOnboardingSchema` and the answer enums, the template id
    union, and the use-case → template mapping.
  - `@quill/db`: migration 0011 (`account.onboarding`, `account.onboarding_completed_at`,
    backfilled so accounts that predate the wizard are never sent through it), the
    progress/claim repository, and four form templates.
  - `@quill/shared`: `admin.onboarding.*` copy in English and Spanish.
  - `@quill/config`: the `ONBOARDING_WIZARD` flag.

  Progress is written on every step advance, not only at completion, so an
  abandoned onboarding leaves a record — `account.onboarding.lastStep` joins to the
  first-touch tags already on `account.attribution`, which makes drop-off per
  campaign a single query.

- 310f098: A real design system for a form, replacing a single accent color.

  `branding` gains fifteen optional axes — `background`, `foreground`,
  `backgroundStyle`/`backgroundImage`/`backgroundOverlay`, `fontFamily` +
  `customFont`, `radius`, `buttonStyle`, `buttonFullWidth`, `progressStyle`,
  `logoSize`, `logoPosition`, `contentAlign`, `contentWidth`, `transition` — plus
  `themePreset` (editor bookkeeping) and `ogImage`. Every one is optional and
  resolves, when absent, to the look the renderer already had: `resolveDesign`
  keeps that mapping in one frozen table (`LEGACY_FORM_DESIGN`) so no published
  form changes appearance, pinned by tests.

  `resolveDesign` and `designAttributes` (`@quill/engine/form-design`) are the
  single answer to "what does this form look like", shared by the public renderer,
  the live preview and the builder canvas. Two axes are cross-validated rather
  than trusted: an `image` background with no usable URL falls back to `solid`,
  and a `custom` typeface with an incomplete source falls back to the brand face,
  so a combination that renders as a blank page cannot be reached even from a
  hand-edited config.

  **Colors are rendered exactly as chosen — nothing is corrected.** `formThemeVars`
  paints the author's color everywhere, because a silently substituted color reads
  as a bug: you set lime, the page shows olive, and nothing you click explains it.
  Legibility is handled where the author can act on it, in the editor: risky pairs
  are measured and warned about, with `suggestReadable` offering a readable
  alternative in one click, and the decision stays theirs. The only derived value
  left is the label ON a solid accent, since nobody picks the color of button text.

  Nor is any text accent-coloured. Three rules used to be — the cover eyebrow, the
  slider's value, and the dot after the form name — which meant a bright or pale
  brand color silently erased whatever it was applied to. The accent is now only
  ever a fill or a border, so the whole class of problem is gone rather than warned
  about.

  **Bug fixed in `@quill/shared`'s color math:** `clampAccent` took no background
  and always lightened toward white, which was correct only because the public
  form was always dark. On a light ground it pushed a pale color further into
  unreadable and then reported it as safe. The corrected walk (ground-aware
  direction) now lives in one place and backs both `clampAccent` and
  `suggestReadable`. `accentWasAdjusted` is removed — the render path it served no
  longer exists.

  New: `suggestReadable`, `contrastRatio`, `contrastGrade`, `isLightColor`,
  `readableOn`, `resolveThemeMode`, and `formThemeVars`, which derives the
  supporting tokens (card, muted, border) by mixing the author's ground toward
  their text — so an arbitrary background gets a coherent palette instead of a
  fixed light or dark one.

  Setting a background LOCKS the form's theme: it stops following the visitor's
  light/dark preference. A page cannot honour both an author's chosen palette and
  an OS setting without one of them being wrong, and the author is the one who saw
  the result.

- acb8823: Folders and keyboard search on the forms list.

  A workspace with more than a screenful of forms had one flat list and no
  way to find or group anything. The forms page is now one list grouped by
  folder, searchable from the keyboard.

  - **Folders** (`form_folder`, migration 0021): flat, one level, named only,
    unique per workspace without regard to case, alphabetical. A form is filed
    in at most one (`form.folder_id`, null = unfiled, which every existing form
    is). Deleting a folder unfiles its forms and never deletes them. Any active
    member may organise forms, the same rule as creating them.
  - **API**: `GET/POST /v1/folders`, `PATCH/DELETE /v1/folders/:id` (409
    `NAME_TAKEN`, idempotent delete), `PATCH /v1/forms/:id/folder` (`{ folderId
| null }`), `POST /v1/forms` accepts `folderId`, duplicating keeps the
    folder, `GET /v1/forms` returns `folderId`. Moving never touches
    `updated_at`.
  - **List**: "Unfiled" first, then each folder as a collapsible section (the
    fold is remembered per browser) with its count, a "New form" that creates
    straight into it, and Rename / Delete behind a kebab. Rows drag onto a
    section by their grip; the row kebab's "Move to folder" is the keyboard
    route to the same move. Without folders the list looks exactly as before,
    and every row keeps its test ids.
  - **Search**: a search box over the loaded list, focused with Ctrl/Cmd+K or
    `/` (outside inputs), matching name or link without case or accents,
    highlighting the hit, hiding sections without one, Escape clears, arrows
    walk the rows and Enter opens the editor.
  - `@quill/types`: `folderInputSchema`, `folderViewSchema`,
    `formFolderPatchSchema`, `formCreateInputSchema`, `formViewSchema.folderId`.
    `@quill/db`: `NAME_TAKEN` on `CrudResult`, `folders.ts`.
  - i18n: `admin.forms.search*`, `admin.forms.*folder*`, `dialog.deleteFolderTitle` (EN + ES).

- 42ec808: A form can name its language and its button copy.

  Until now the public form's chrome (Start, Back, Next, Submit, the progress
  counter, the thank-you copy, the confirmation email) followed each visitor's
  browser, with no way for the author to decide. Two additive config fields fix
  that; a form saved before they existed renders exactly as it did.

  - `config.language` (`en` | `es`, absent = Auto). Precedence on the public
    page: `?lang=` on the URL, then the form's language, then the browser,
    then English. The page description, the social card, the `lang` attribute
    on the form's subtree and the respondent's confirmation email follow the
    same resolution (the submission now carries the locale the respondent saw).
  - `config.labels` (`back`, `next`, `submit`, up to 80 characters each) at the
    form level. A step's own `buttonText` still wins for that step; the cover
    keeps `cover.ctaText`. `resolveFormLabels(config, locale)` in `@quill/shared`
    is the single resolver both renderers and the builder preview use.
  - Design tab: a Language selector (Auto / English / Spanish) and Button text
    fields (Submit only on the one-page layout) at the top of the panel, with
    the stock copy of the chosen language as placeholders. The live preview and
    the Preview modal render in the FORM's language, not the editor's.
  - New forms are stamped with their author's language (dashboard "New form"
    and the onboarding wizard alike). Existing forms stay on Auto.
  - The public error boundary and the 404 speak the visitor's language.
  - i18n: `admin.editor.design.language*` / `labels*` / `label*`, and
    `renderer.error*` / `notFound*` (EN + ES).

- 0a83bde: `[name]` is the respondent's full name, and redirect URLs take placeholders.

  - `@quill/engine`: `interpolate` reads `[name]` as `firstname` and `lastname` joined by one space (no stray space when one is missing). An answer stored under `name` itself still wins, so a form whose own step is keyed `name` reads exactly as before. New `fullNameToken`, `tokenText`, `respondentFullName` and `interpolateUrl`, which fills `[key]` tokens in a redirect URL with each value percent-encoded. `resolveEnding` takes the answers as an optional third argument and then returns the redirect URL filled in. New `stripUrlTokens` and `redirectUrlFor`: with `{ embedded: true }` (a fourth argument to `resolveEnding`) every query parameter that carries a token is dropped whole, so an embedded form's redirect never holds an answer.
  - `@quill/notifications`: a `{{respondentName}}` token for both submission emails (subject, text and HTML body), the full name by the same rule. Absent when the form asked for no name, so a line that only carries it is dropped like any other empty token.
  - `@quill/shared`: the token's label in English and Spanish, the redirect URL hints mention placeholders and that an embedded form does not send them, and the API reference lists `respondentName` among the notification tokens.

- 93c6966: English and Spanish copy for the HighLevel connection card (setup steps, scopes, fields, connected, replace and rejected states) and the per-form HighLevel card (groups, warnings, tags, source, fixed values; the partials switch uses the shared CRM copy).
- dc73f54: A form's Connect tab can now set up its Google Sheets destination: create a spreadsheet for the form in one click (named after the form, with its header row already written), or choose one you already have in Google Drive, then pick the tab and say what each column holds. The column plan starts from the form's own questions, in the form's own order.

  There is no field to paste a spreadsheet link into, on purpose. The app asks Google only for access to the files it creates and the ones you choose, so a pasted link to any other spreadsheet could not be opened.

  A spreadsheet destination now fires on completed submissions only. A sheet is append-only, so a partial would land as one row from halfway through the form with a fuller row underneath it, and nothing in either saying they are the same person. Every other destination kind is unchanged.

- ef213f9: Google Sheets connects through Google's own consent flow, the first provider whose credential is not pasted.

  `account_integration` gains the `google-sheets` provider. What it stores is the OAuth refresh token the flow hands back; the client id and secret that redeem it stay in the deployment's environment (`GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI`), so the storage contract is unchanged: one opaque, encrypted secret per account. No migration: `provider` is a text column.

  All three variables unset leaves the integration off, exactly as a missing token does for the other providers.

  The consent asks for the `drive.file` scope only, the one Google classes as non-sensitive, so a self-hosted deployment's consent screen needs no Google verification. `GOOGLE_PICKER_API_KEY` is optional and turns on choosing an existing spreadsheet; without it a form can still have one created for it. `GOOGLE_PICKER_APP_ID` is read off the client id when unset.

  The connections page gains the Google Sheets card that starts that flow, so the copy catalog gains its strings in English and Spanish. The page subtitle no longer names the two providers it used to list, which went stale the moment a third one joined them.

- 63b7eb5: Split "is the growth loop on?" from "where does it point?". `growthTarget` gates
  on `NEXT_PUBLIC_SIGNUP_URL` exactly as before — unset still renders no badge and
  no CTA — but the destination now prefers `NEXT_PUBLIC_LANDING_URL` when the
  deployment sets one. Both surfaces address a stranger, so a landing page suits
  them better than a login screen.
- 310f098: Say why a HubSpot sync cannot work, and let an author test a webhook without
  waiting for a respondent.

  **A form with no email address silently never syncs.** HubSpot's upsert is keyed
  on email — it matches a contact by address and creates one when there is none —
  so a submission that carries no address arrives with nothing to identify. That
  delivery resolves as a permanent no-op: no error, no retry, no contact, and
  nothing an author would ever look at. The editor now says so while the form is
  being built, before any lead is lost. New pure helper `emailSourceFor(config)`
  returns where an address could come from: an `email` question (a hidden one
  counts — it still captures `?email=`), else a scheduler, since Calendly collects
  the invitee's address at booking. A question wins over a scheduler because it
  does not depend on anyone booking.

  The Connect tab also explains what the sync actually does. "Map a question to a
  property" never told anyone the contact is matched by email and created when
  absent, which is the single rule that decides whether a lead lands.

  **Webhook test delivery.** A new admin-only endpoint posts one sample body to the
  form's configured webhook — the real payload shape with sample answers built
  from the form's own steps, signed the same way, carrying `test: true` and a
  `test-submission` id so a receiver cannot mistake it for a lead. It runs through
  the real `WebhookDestination`, which is the point: an endpoint that makes the
  SERVER fetch a URL the USER supplied is the textbook internal-network probe, and
  reusing the adapter means the SSRF guard cannot be forgotten. Private, reserved
  and cloud-metadata addresses are refused with no request leaving the process.
  Loopback is permitted only when the stored hostname is literally `localhost` —
  the same carve-out the URL validator makes for a local catcher — so an https
  host that merely resolves to 127.0.0.1 stays blocked.

  New `admin.integrations` strings in EN and ES for the email gate, the sync
  explanation, and the test button.

- f7875dc: The identity service's workspaces ARE the workspaces.

  Until now one local `account` was born per identity-service ACCOUNT (the billing
  layer above workspaces): a person with three workspaces upstream had exactly one
  here, and a workspace created here was invisible upstream. From migration 0015 on,
  `account.external_id` means the upstream WORKSPACE id and the local
  `account`/`member` rows are a projection of what the identity service says: read
  on login (at most once per TTL), on demand when the switcher opens, and after
  every write, which goes upstream first.

  - `packages/db/src/workspaces.ts`: `projectMemberships`, `projectRoster`,
    `rebindLegacyAccount`, `pickHomeAccount`, `createLocalWorkspace`,
    `humanHasCompletedOnboarding`. Three additive columns: `account.iam_account_id`,
    `account.synced_at`, `member.iam_workspace_user_id`.
  - Home is the workspace the person opened LAST, in either app: the upstream
    `feature_flags.last_workspace`, which this product now also writes on every
    switch. Pre-0015 rows are rebound lazily on the next login of anyone whose token
    names that upstream account, keeping their id, public code and forms.
  - New: create a workspace (upstream first, under the caller's own account, then
    projected), rename it, refresh the list; the switcher is always visible and is
    where "New workspace" lives.
  - Members: the roster is re-projected from the upstream `users[]`; invitations,
    their email and their acceptance live upstream; removals and role changes go
    upstream first. Pending invitations are listed and can be resent.
  - Roles: `OWNER` → owner, `MEMBER` holding `workspace_admin` → admin, any other →
    member; one function (`roleFromIam`) so a future `forms` permission component
    changes exactly one place.
  - Onboarding is per person, not per workspace: someone who finished the wizard is
    not sent through it again for a workspace projected from upstream.
  - Upstream is the authority on status: a membership disabled locally BEFORE
    `IAM_BASE_URL` was set is revived on that person's next login if upstream
    still lists them active. Disable them upstream (or via Settings, which now
    writes upstream) instead.
  - Without `IAM_BASE_URL` (every fork, plain local dev) nothing changes: the same
    operations act on local rows only.

- f90861f: In-app announcements. `@quill/shared` adds the announcement list (`ANNOUNCEMENTS`), the rule that picks the one a person gets and where it shows (`pickAnnouncement`: within its dates, allowed on the deployment; the pop-up until closed or followed, the rail mark until its page is opened, the banner while it runs) and the EN and ES copy. `@quill/db` adds migration 0029, a new `announcement_state` table on SQLite and Postgres that stores, per person and announcement, when the pop-up was first seen, closed and followed, with its repository functions.
- 6855ca8: Connect HubSpot, Google Sheets and Salesforce from a form's Connect tab, and keep a spreadsheet's header row in line with its columns.

  - `@quill/types`: a Google Sheets destination's `settings` may carry `headerSnapshot`, the header row dForms last wrote and where. The API owns it and ignores any value a client sends.
  - `@quill/shared`: new copy for connecting in place, for a member who cannot connect, and for each header-row outcome. Every mention of the account page now says Integrations (Integraciones in Spanish), and the Spanish copy uses tú throughout (the last voseo forms are gone).

- 4635f39: Integrations copy (EN and ES).

  - New keys: `admin.integrations.historySheetsTitle`, `historyAttentionCount` (replaces `historyFailedCount`), `historyActions.*`, `historyProviders.*`, `historyReasons.*`; `admin.connections.dcalHow`, `dcalUnavailable`; `admin.editor.resultsHelp.redirectUtmOff`, `redirectUtmOn`.
  - The Integrations page subtitle and its per-form note name the Connect tab, which is what the tab is called.
  - The Connect tab's integrations subtitle mentions spreadsheets too.
  - "Not available on this deployment" no longer says "such as production": it reads the same on a self-hosted install.
  - Spanish: the connect `forbidden` message says "propietario o administrador" like the rest of the app, and "aquí" replaces "acá".

- eee1507: The workspace link page through the MCP and the API reference.

  - `@quill/mcp`: two tools, `get_link_page` (read only: the stored page or null, the workspace's forms, the brand kit, `public_url` and `live`) and `update_link_page` (replaces the whole page, `page: null` deletes it; destructive and open world, so the agent confirms first). Both run the REST handlers in process and any member can use them. A form button naming a form outside the workspace answers `NOT_FOUND` instead of being dropped. The catalog now has 49 tools.
  - `@quill/shared`: `GET /v1/link-page` and `PUT /v1/link-page` in `API_REFERENCE` under a new `linkPage` area, their EN and ES docs prose and Tools page copy, and `linkPageUrl()` for the page's public address.

- be7d8d1: Long text questions can require a minimum number of characters and cap the maximum, with a live counter on the public form.

  A question like "tell us about your project" is answered in one word often
  enough that the answer stops being worth reading, and there was nothing an
  author could do about it: the only lever was Required, which a single character
  satisfies.

  A long text question now carries its own `minChars` and `maxChars`, both
  optional. The slider's `min` and `max` live on the same step and are a different
  pair entirely, which is why these have names of their own rather than reusing
  those.

  The floor stops the respondent from continuing, so it is a rule and not a
  suggestion, and it comes with a live character counter. Without the counter the
  minimum is an invisible wall: you write, you press Continue, and you are bounced
  without ever having been told how much was missing. The counter appears only
  when the question actually sets a limit, so a question with none looks exactly
  as it always has.

  Falling short and running over now say so. They used to have no way to be said
  at all, and the nearest existing message, "this field is required", is a plain
  untruth when somebody has written ten characters. Both messages ship in English
  and Spanish.

  The ceiling is also enforced when the submission arrives, because the submission
  contract put no bound on an answer string at all and a request that skips the
  browser could carry any payload. The floor stays browser side, matching how
  Required and the phone minimum have always worked. A floor above a ceiling is
  refused when the form is saved, and the editor squeezes each box against the
  other so the pair can never be typed in the first place.

  Nothing changes for a long text question that sets no limits: no counter, no cap
  on typing, no new way for an answer to be rejected.

- b2f6840: Name the growth campaign after the product: `UTM_CAMPAIGN` is now
  `made-with-dforms` (it was `made-with-dapta`). Every "Made with dForms" pill
  and thank-you CTA link carries the new value from this release on, so a report
  on the campaign has to accept both values across the release date.

  `SignupMedium` gains `link-page`, the pill at the foot of a workspace link page.

- 3913165: The MCP page can show two ways in. When the web runs with `MCP_OAUTH_PROVIDER` set like the API's and `MCP_PUBLIC_URL` set to the API's value (the audience of every token), a chat path comes first: copy the MCP URL, add it as a connector in Claude.ai or ChatGPT (the steps of both side by side) and sign in, with no key. The API key guide follows as the path for terminal agents (Claude Code, Codex, Cursor), and the note that chat apps cannot connect yet goes away. Without either value, the page stays as it was. New catalog keys in English and Spanish: `admin.developers.subtitleOauth`, `admin.developers.guide.chat` and `admin.developers.guide.terminal`.
- ee7cab6: The dForms guides (playbooks) through the MCP and the in-app assistant.

  - `@quill/mcp`: two read-only tools any member can use, `list_playbooks` (the published guides newest first, by language and gallery tab, each with its link in dForms and, when the host keeps it, whether the person already read it) and `get_playbook` (one guide in full as markdown, without the reader's media markers, cut at 12,000 characters with `truncated: true`, plus its link and PDF; an unknown slug or one not published yet answers `NOT_FOUND`). Their source is the gallery's own catalog, so a new playbook shows up with the release that publishes it. Neither writes anything: reading a guide does not mark it opened. A host may implement the optional `FormsBackend.playbookState` for the member's language and the guides they opened. The catalog now has 58 tools.
  - `@quill/shared`: copy for the two tools on the Tools page (a new Guides group), Dapti's step label for them, and the message the resource hub's onboarding sends for the person when they ask for more guides ("Recommend me other guides").

- af7d5c2: The MCP no longer answers OK when it did something other than what an agent
  asked.

  - `discard_draft` (new tool) throws away an unpublished draft so the form goes
    back to its live version. `revert_form` now says it only rolls back a
    publish and must never be used to undo unpublished edits.
  - `list_responses` and `get_form_analytics` refuse a `from` or `to` they
    cannot read (an impossible day, a word, epoch seconds), a `from` after `to`
    and an unknown `time_zone`, instead of reading everything.
  - `get_form`, `list_forms` and every form result carry `is_live` and
    `live_step_count`; a form never published with a step is named in the
    summary so its empty link is not shared.
  - `create_form` and `update_form` refuse, path by path, what the API would
    otherwise change without a word: unknown fields, repeated step keys, option
    values and outcome ids, a `goto` or condition naming a step that does not
    exist, `@score` with op `in`, a min above its max. `update_form` refuses to
    drop the form's `branding` (`BRANDING_MISSING`, `null` removes it on
    purpose) and warns when it ignores `destinations`; `create_form` says when it
    filled `branding` in. A problem of these kinds the form already had in the
    config the agent read is saved as it was, with a warning; one the API
    refuses anyway says it came with the form. The REST API keeps its v1
    behaviour.
  - A `publish_form` with no draft pending answers `nothing_published`, and a
    retry after it went through answers that instead of `STALE`.
  - `list_responses` gives each answer its `step_key` and `type`, each completed
    response its `outcome`, and keeps answers to removed steps (`step_removed`).
  - `get_form_analytics` warns when the funnel does not add up (responses
    created through the API), flags `daily_truncated`, and names the first
    drop-off row "(form opened)".
  - `list_forms` matches names without regard to accents, `get_form` leaves
    `destinations` out of the config, and the guide's config schema speaks of
    `create_form` and `update_form` (`formConfigJsonSchema('mcp')`).
  - `@quill/mcp`: `FormsBackend.discardDraft`, and the optional
    `FormListItem.liveStepCount`, `ResponseItem.outcome` and
    `ResponseAnswer.stepKey`, `type` and `stepRemoved`.
  - `@quill/db`: `discardDraft` and `listLiveStepCounts`.
  - `@quill/engine`: `summarizeAnswersByStep`, the summary rows with each
    step's key and type; `summarizeAnswers` is built on it and unchanged.
  - `@quill/shared`: `POST /v1/forms/:id/discard-draft` in the API reference,
    with its description in English and Spanish. An API key may call it.

- 55beb72: The dForms MCP server: `POST /mcp` on the API, with the workspace API keys (`Authorization: Bearer dforms_...`).

  - New `@quill/mcp` package: ten tools (`whoami`, `list_forms`, `get_form`, `create_form`, `update_form`, `publish_form`, `revert_form`, `list_responses`, `get_form_analytics`, `get_form_guide`), each with a title and the read-only, destructive, idempotent and open-world hints. No delete tools. Stateless Streamable HTTP on the official TypeScript SDK, serving 2026-07-28 clients and 2025-era `initialize` clients.
  - The tools run the API's own form handlers in process, so an agent is held to every rule the web and the REST API apply: the workspace comes from the key (another workspace's form is `NOT_FOUND`), the member's current role, the strict API-key validation and the normalized config. A refused config answers `VALIDATION_FAILED` with every problem and its path. Forms created through the MCP record `created_via = 'mcp'`, and their product events carry `via: 'mcp'`.
  - The door refuses anonymous requests (401 with a `Bearer` challenge), bad or revoked keys (401, never downgraded), credentials in the URL (400), browser origins outside `MCP_ALLOWED_ORIGINS` (403), a `Host` outside `MCP_ALLOWED_HOSTS` when set (403), anything but a JSON `POST` (405, 415), and a key past its bucket (429 with `Retry-After`). Write tools have a tighter bucket and every call has a timeout. One audit line per tool call, with the key prefix and a hash of the redacted arguments, never the key or any content.
  - Responses come back inside `respondent_supplied`, cleaned of control characters, HTML and markdown links and cut to length. Analytics come back with the definition of every metric.
  - `@quill/mcp/guide` holds the config JSON Schema, the rules and the examples, shared with the API skill zip.
  - `@quill/config`: `MCP_ENABLED`, `MCP_ALLOWED_ORIGINS`, `MCP_ALLOWED_HOSTS`, `MCP_RATE_LIMIT_CAPACITY`, `MCP_RATE_LIMIT_REFILL_PER_SEC`, `MCP_WRITE_RATE_LIMIT_CAPACITY`, `MCP_WRITE_RATE_LIMIT_REFILL_PER_SEC` and `MCP_TOOL_TIMEOUT_MS`, all optional; a blank value reads as unset.
  - `@quill/shared`: the setup guide on the MCP page now connects Claude Code, Codex and Cursor to the MCP server (the key in `DFORMS_API_KEY`, then each agent's entry, with a one-click link for Cursor), in English and Spanish. The skill zip stays as the way in for agents without MCP. The web app reads the address at runtime from `MCP_PUBLIC_URL`, else the public API address plus `/mcp`.

- 6a396f5: The MCP page (API keys) now opens with a three-step guide to connect an agent: download the skill, create a key, give both to the agent.

  - Step 1 holds the skill download that used to sit at the bottom of the page. Without a public API address it says the download is not available yet.
  - Step 2 opens the same create-key dialog as the button above the list.
  - Step 3 has a tab per agent (Claude Code, Codex, Cursor) with the command that installs the skill, the line that sets `DFORMS_API_KEY` and a first prompt to paste, each with a copy button. The commands come from the same source as the skill's `INSTALL.md`, so the page and the zip never disagree.
  - Each step shows as done from what the page knows: the download was clicked in this browser, you have a key of your own, one of the listed keys has been used.
  - A note says that Claude in the browser and ChatGPT connect through the dForms MCP, not with a key.
  - After a key is created, the dialog also shows the `export DFORMS_API_KEY=...` line with that key, ready to copy. It disappears with the dialog, like the key.

- 310f098: Metrics accuracy: Starts now count sessions that started answering (`start` OR `step_complete`) instead of "saw the first question", which degenerated into Views on cover-less and vertical forms; a Bookings card joins the Analytics dashboard (unique booked sessions, cohort-anchored); the vertical layout's drop-off funnel counts answers (`step_complete`) instead of views, since every question is visible on load there; and the builder's question spine nudges authors to set a partial-capture point after their email question when none is configured.
- c6007cb: Correct the funnel metrics and add the Trends series.

  Four dashboard metrics were wrong at runtime and are now fixed: Starts derive from
  the first-question view (`step_view` idx 0) instead of the cover-only `start`
  event, so a form without a cover no longer reports 0 starts and 0% completion;
  Views count distinct sessions, so an in-tab refresh no longer inflates them; and
  Time to complete is the median of open→complete (anchored on the session's first
  `view`) rather than an average of `completed_at − started_at`, which was 0
  whenever no partial had been persisted. Each metric now windows by its own
  timestamp initially — since revised, see below.

  New: the analytics response carries a gap-filled per-day `trends` series holding
  every metric per bucket, backing a Trends chart with a metric selector.

  Revised: every metric now windows by the session's COHORT ANCHOR (its earliest
  `form_event`, falling back to `started_at`) instead of its own per-metric
  timestamp. Windowing each metric independently let a session start before a
  query range and complete inside it, contributing a submission with no matching
  start — the mechanism behind completion rates rendering above 100% and a
  session's activity splitting across a UTC-midnight trend boundary. A session now
  belongs to exactly one window, in every metric, by construction.

  Fixed: the drop-off table could attribute a view to the wrong question on any
  form using show/hide/goto conditional logic — the renderer's `step_index` is a
  position in that SESSION's visible-step order, which shifts under conditional
  logic, but the table mapped it positionally onto the form's authored step order.
  `form_event` gains an additive `step_key` column; the renderer now tags every
  step event with the step's stable key, and the drop-off table groups by key when
  present (falling back to the old positional mapping only for rows recorded
  before this migration).

  `completionRate` and `timeToComplete` are nullable: null (not 0%/0s) when there
  is no denominator or no derivable duration in the window — a fabricated zero
  was indistinguishable from a real one.

  Breaking: the analytics response field `avgTimeToComplete` is renamed
  `timeToComplete` (it is a median, not an average) and both `timeToComplete` and
  `completionRate` are now `number | null`. `@quill/db` replaces `eventTypeCounts` /
  `submissionAggregates` / `stepViewCounts`'s old `Map<number, number>` with
  `uniqueViewCount`, `startCount`, `completedSubmissions`, `partialCount`,
  `dailyViewSessions`, `dailyStartSessions`, and a `stepViewCounts` returning
  `{ byKey, byIndex }`. `@quill/shared` swaps the analytics range presets
  (`rangeLast7`/`rangeLast30`/`rangeLast90` → `rangeToday`/`rangeWeek`/`rangeMonth`/
  `rangeYear`) and adds the Trends + landing-row + range-empty strings in both
  locales. `formEventSchema` gains an optional `stepKey`.

  Additive migrations: `0003_metrics_indexes` indexes the metrics read path
  (`submission(form_id, completed_at)`, `form_event(form_id, session_id, type)`);
  `0004_form_event_step_key` adds the nullable `step_key` column.

- 64f3baa: A workspace can keep several link pages, up to 20 (one per trade fair, one for the Instagram bio, one per country). The default page keeps answering at `/{accountCode}`; every other page answers at `/{accountCode}/p/{slug}`.

  - `@quill/db`: a new `link_page` table and a `link_page_alias` ledger (migration `0027_link_pages`, both dialects, additive). The migration copies every existing `account.link_page` into a default page with the slug `main` and the exact same content, so every existing page keeps its address and what it shows. `account.link_page` stays readable as a fallback for one release and is kept in step with the default page. Exactly one default page per workspace (a partial unique index), slugs unique per workspace, at most 20 pages, the default page cannot be deleted, and a renamed slug keeps redirecting to the new one.
  - `@quill/types`: `linkPageSlugSchema` (the vanity slug rules and reserved words), the create, update and duplicate bodies, `LinkPageSummary`, `LINK_PAGE_MAX_PAGES`, and an optional `colors` field on a page (its own primary, background and text colours over the brand kit; absent keeps the kit's). `PublicLinkPage` gains `pageSlug` and `isDefault`.
  - `@quill/shared`: `linkPageUrl()` takes the page, the API reference documents `/v1/link-pages`, and the catalog gains the page list and the editor's name, address and colour fields, in English and Spanish.
  - `@quill/mcp`: `list_link_pages`, `create_link_page`, `duplicate_link_page` and `delete_link_page`; `get_link_page` and `update_link_page` take an optional `page_id` (the default page when absent, as before) and `update_link_page` can rename a page, change its slug or make it the default.

- dd911c2: Submission notifications can be sent to up to five addresses, set per account and overridden per form.

  The new-submission notice had no audience to configure. It went to the account
  owner because the send path looked the owner up, so a team that runs on email
  rather than a CRM had to forward it by hand or wire a webhook into an
  automation tool to do what a field should do.

  Settings → Notifications now carries a **Send to** list on that email, and the
  same control appears on a form's Connect tab, where a form can set its own.
  Addresses are rows with add and remove, not a comma-separated box, so a
  malformed one is marked where it is rather than reported as "something failed".
  Five is the ceiling, enforced by the API and not only by the browser, which also
  rejects a malformed address and the same mailbox listed twice.

  Each address gets its **own** email rather than sharing a To line, and each one
  is its own queued row: an address that bounces retries by itself, without
  costing the other four their delivery, and every copy shows up separately in
  the form's delivery history.

  Inheritance is per field, like the subject and body beside it. A form with no
  list of its own follows the account's, and the card says so. Emptying the list
  on one form is a decision rather than a blank: that form notifies the owner
  alone while the account keeps telling everyone else. An account that configures
  nothing keeps receiving exactly what it received before, at the owner's address,
  in one email.

  - `notification_setting.recipients` (migration 0022, both dialects): a JSON
    array in TEXT, like `reminder_lead_minutes` on the same table. `null`
    inherits, `[]` is the stored "owner only", a list replaces.
  - `notificationSettingPatchSchema` gains `recipients`, shared by the account PUT
    and the per-form PUT. It is refused on `submission_confirmed`, which is
    addressed to the respondent and would never read it.
  - The submission email's idempotency key now names its addressee. The single
    key it carried before would have had a de-duplicating transport drop every
    copy but the first, with no error and no log.
  - i18n: `admin.notifications.recipients*` (EN + ES).

- 0124b1c: Map a booking's own fields from the question panel. A scheduler step answers with
  a booking — the meeting time under its own key, the invitee's name and phone under
  theirs — but the builder offered one unlabelled "Map to" picker that bound only
  the first of those and never said which. `bookingFieldsFor` names the whole set so
  the question panel and the Connect screen read one list.
- 07a3454: After the first form is published in the guided onboarding with Dapti, the chat celebrates it once per workspace (confetti, or only a short line with reduced motion), then offers three steps that can each be skipped: where to share it (the link, the embed code or the QR, copied or downloaded right in the chat), removing the badge by inviting friends with the referral link, and connecting a CRM, email or calendar, each button opening that exact card. It works the same whether the form was published from the chat's button, from Dapti's own card or in the builder. The account's onboarding record keeps `celebratedAt`, so a reload or another device never celebrates again.
- e7c8bf7: The first-run wizard can leave the first form to the chat with Dapti. `onboardingCompleteSchema` takes an optional `start` (`template` or `chat`, from the new `ONBOARDING_STARTS`); with `chat` the completion stores the answers and creates no form. `admin.onboarding.templates` gains the copy of that option in both catalogs.
- 7b087af: Cohort-aware onboarding wizard + Dapta-estate sync.

  - `@quill/types`: the onboarding blob and steps grow `phone`, `crm`,
    `lead_volume`, `lead_source`, a `cohort` (`cold`/`dapta`) and per-answer
    `sources`; the industry enum becomes the IAM's 52-value bank.
  - `@quill/db`: migration 0012 rewrites stored industry answers to the new
    bank (a stale enum value would otherwise take the whole blob down on read);
    new outbox kind `dapta_sync`.
  - `@quill/shared`: EN/ES copy for the new questions.
  - `@quill/config`: optional `IAM_BASE_URL`, `IAM_API_KEY`,
    `DAPTA_SYNC_FLOW_URL`, `DAPTA_SYNC_FLOW_KEY` (all unset = feature off).

- b1eb4c5: The onboarding of someone on their way to a guide talks about the guide: `admin.onboarding.hub` holds the wizard's third stage ("Your guide"), the eyebrow of its two questions, its last screen ("Open my guide") the wait while it opens ("Opening your guide…") and the helper of its use case question (`useCaseHelper`, about what is recommended after the guide, not a first form), in English and Spanish. Saying "No, thanks" to Dapti's offer to build a form after the guide now ends the guided onboarding, so the whole menu is back and the offer does not come again.
- f8d9901: The onboarding keeps what a person writes in their own words: `purpose`, beside the use case `other`, and `industryText`, beside the industry `other`, each up to 200 characters, plus the `locale` the wizard was finished in. The closed lists keep `other`. The onboarding demo draft is no longer built: its templates are gone, `recordOnboardingFormId` no longer takes `{ demo }`, and the demos that already exist stay as they are. The wizard copy promises the first form, not a sample one.
- d5c86f5: While the chat with Dapti leads a new workspace's first form, the dashboard shows no menu, no notices and no pop-ups, only a slim bar with the language, log out and "I'll finish later". The menu comes back when the first form is published or the person leaves it for later, and stays back on every device. Workspaces from before this, invited members and any other way of starting see no difference.
- 451908b: Onboarding wizard copy follows the quiz-parity rework: the phone screen's
  `skip` string is gone (no question is skippable any more), and `leadVolume`
  trades its bucket option labels for a single `unit` label ("leads / month")
  shown beside the slider's number. The buckets still exist as STORED values —
  only the copy for rendering them as choices is removed.
- b188d93: The first-run wizard ends on one button. Its last screen (`admin.onboarding.templates`)
  no longer lists templates or a separate Dapti card: `question` and `helper`
  now promise a sample form ("We'll build you a sample form" / "Te armamos un
  form de ejemplo") and `cta` reads "Create my form" / "Crear mi form". The keys
  only the old screen read are removed: `recommended`, `chatTitle`,
  `chatDescription`, `chatCta` and `orTemplate`. `options` stays, since the API
  names the created form from it.
- c16d0d3: The guided onboarding with Dapti starts with the person's website instead of a demo form: their brand to confirm, one card with the questions to approve or add to, and their own form built on screen in stages, then publish it or finish later. Without a website it asks about the business; with questions of their own it uses exactly those. A message typed on the way, a reload or a build that stops halfway keeps everything answered and always leaves a button to go on.
- b8ff7fb: One-page forms built for an embed can drop their chrome: the header, the answered counter, and a count that started above zero.

  - `branding.showHeader` (new, optional). Only the `vertical` layout reads it. `false` removes the header above the questions (the form logo, or the form name when there is no logo), and the logo on the reveal and submitting screens. Absent or `true` keeps today's header. `slides` ignores it. `resolveDesign` resolves it to `true` when absent; no new `data-pf-*` attribute, so existing markup is unchanged. It is not part of the brand kit.
  - `progressStyle: "none"` on a one-page form now hides the whole progress strip, the "X of N answered" label included, not only the bar. Any other value keeps the bar and the label. A one-page form that already stores `"none"` loses its counter.
  - The answered counter no longer counts a value the page put there: a question's `defaultValue` and a URL prefill only count once the person touches the question. A terminal question with a default or a prefill no longer cuts the page on load.
  - Design tab: a "Show header" switch on one-page forms, and the progress toggle offered there with two options (Bar, Hidden). i18n: `admin.editor.design.showHeader` and `showHeaderHint` (EN + ES).
  - MCP `get_form_guide`: descriptions for `branding.showHeader` and `branding.progressStyle` in `config_schema`, and a rule for embedded one-page forms.

- f790dda: One-page forms can look like a regular web form: two short fields side by side, a label above each name input, and compact spacing.

  - `steps[].width` (new, optional: `'full' | 'half'`). Only the `vertical` layout reads it. Two consecutive `half` steps share a row from 640 px wide and stack below that; three in a row make a pair plus a full row, never three columns. Only `text`, `email`, `phone`, `url` and `dropdown` can be half; any other type, a hidden step, or a half step with no half neighbour renders full width. Pairing runs on the live walk, after logic. Engine: `FORM_STEP_WIDTHS`, `HALF_WIDTH_TYPES`, `canHalfWidth`, `onePageRows`.
  - `steps[].fieldLabels` (new, optional, keyed like `placeholders`). On a `name` step in the `vertical` layout, a visible label above each input; the question title stays for screen readers and the response column. A sub-field with no label shows the localized default. Engine: `nameFieldLabels`. Ignored on slides and on any other step type.
  - `branding.density` (new, optional: `'comfortable' | 'compact'`). `compact` drops the lines between questions and spaces fields 16 px apart. `resolveDesign` resolves it to `comfortable` when absent; `designAttributes` is unchanged (the vertical renderer adds `data-pf-density="compact"` itself), so existing markup is byte-identical. Not part of the brand kit. Slides ignores it.
  - Editor: a Width toggle (Full, Half) on short questions of one-page forms, a Label field per name sub-field, and a Density toggle in Design. i18n: `admin.editor.design.density`, `densityHint`, `densityComfortable`, `densityCompact`, `admin.editor.nameStep.label`, `labelHint` (EN + ES).
  - MCP `get_form_guide`: descriptions for `steps.[].width`, `steps.[].fieldLabels` and `branding.density` in `config_schema`, and a rule on making a one-page form look like a regular web form.

- 310f098: Choice questions can now render their options as a card grid, on purpose.

  The grid already existed but was reachable only through `showIcons`, a flag no
  editor control ever set — so in practice only the seeded demo form had it. It is
  now `optionLayout: 'list' | 'cards'`, chosen from a "Show options as" toggle on
  the question. `showIcons` is deprecated and still read as the fallback by the new
  `resolveOptionLayout`, so a config saved before this keeps its grid.

  Each option's `icon` may be an emoji or an image URL, and the two are rendered
  differently rather than identically: `isImageIcon` tells them apart, a glyph
  centres in a circle, and an image gets a rectangle it letterboxes into with
  `object-fit: contain` — so a wide logo is no longer cropped to its middle by a
  circular mask. A broken image URL falls back to the glyph treatment instead of a
  torn-image box. The icon cap grew from 64 to 512 characters to fit a real CDN
  URL, and any icon that looks like an image must also pass `isSafeImageUrl`.

  Uploading an image is not part of this — icons are an emoji or a URL, matching
  how the form logo and client logos already work.

- 11435a8: An option without an icon no longer falls back to its label's initials.

  - `@quill/engine`: `resolveOptionIcon` returns `{ kind: 'none' }` for an option with no icon (absent, empty or blank) on both layouts, instead of a glyph with the label's initials. An image on a list still degrades to the initials, and emoji, letters and images on cards are unchanged. `ResolvedOptionIcon` gains the `none` variant.
  - `@quill/shared`: the rail item `admin.chrome.nav.developers` reads MCP in English and Spanish, and `admin.developers.title` is MCP too. New `admin.developers.skill` (`title`, `body`) for the skill download on the API keys page. The Letters hint of the icon picker says an empty value shows no icon.

- 310f098: Finishes the option-card work: a real icon picker, centred cards, a canvas that
  matches the chosen layout, and logos confined to cards.

  The Icon field was a raw text box, which told an author nothing about emoji or
  initials being valid — so it only ever received URLs. It is now a picker with a
  tab per kind: an emoji library (a curated local set, no new dependency), one or
  two letters, and an image URL.

  `resolveOptionIcon` becomes the single answer to "what do I draw for this
  option", shared by the public renderer, the builder canvas and the live preview
  so the three cannot disagree. It also enforces that images are card-only: in a
  list an image URL degrades to the label's initials rather than rendering as a
  sliver, which means an already-saved list+URL config can't show the broken
  combination either. The editor matches by dropping the Image tab under List.

  Cards are laid out with wrapping centred flex instead of a fixed three-track
  grid, which had stranded a single card in the left third and pinned two cards to
  the left edge. Any count now centres, and the per-row count adapts to the width.

  `optionInitials` supplies the fallback glyph: up to two letters from the first
  two words ("HubSpot Sales" → "HS", "Hubspot" → "H").

- c97e73e: An option's stored value follows its label, and every pointer follows the value.

  A choice option carries two strings: the label a respondent reads, and the value
  stored in the answer. The builder has always written the value for you, but only
  in the settings panel. The canvas, which is where people actually type, changed
  the label and left the value on the `option_1` / `option_2` it was created with.
  The result was a form that read properly on screen and stored answers nobody
  could read, and authors reasonably concluded the value was a box they had failed
  to fill in.

  Both surfaces now go through one place, so they cannot disagree again. Rewording
  a label rewrites the value with it, until you write a value yourself, after which
  it is yours and stays exactly as you left it.

  Renaming a value is not a field edit, because a value is named by string from
  seven other places, none of which complains when it stops matching: a branch
  simply never fires again. The rename now carries all of them, so a reworded label
  cannot silently break a form:

  - `showWhen` / `hideWhen` values on any step whose condition reads this one;
  - `goto` jump values on the step that owns the options;
  - the keys of `questionVariants` and `sliderLabelVariants`, including the
    comma-joined composite keys a multi-select variant uses;
  - outcome override values;
  - the step's `defaultValue`, which seeds the answer and simply stops seeding.

  Two options can legitimately hold the same value, because both Add buttons mint
  one from the list length and a delete-then-add repeats a sibling's. The rename
  therefore moves the option by position and only repoints when the token is
  actually leaving the step, so a row nobody touched is never dragged along. Add
  now dedupes, so the duplicate stops being minted in the first place.

  Values already out in the world do not move. Anything the live config serves,
  plus anything a HubSpot value map points at, stays put while its label is
  reworded freely: answers already collected carry those tokens, and the CRM
  mapping is keyed by them. Options added afterwards are not in the live config, so
  theirs still follow, and a form still being built has nothing locked at all.

  The stored values now sit behind a "Stored values" disclosure rather than in a
  column beside every label. It opens on its own when a value has stopped tracking
  its label, so a value chosen deliberately, to match a CRM enum say, is never
  hidden from the person who chose it. Editing one by hand commits on blur and
  refuses a value another option on the question already stores, rather than
  silently merging two answers onto one token.

  Forms whose values are stuck on `option_1` heal on the next label edit: the
  created placeholder counts as unwritten, not as a value somebody chose.

- 310f098: Builder: dropdown and multiple-choice questions can now import their options from a spreadsheet paste — one or two columns (option + optional score), TSV/CSV/semicolon or one-per-line, with automatic header detection (EN/ES), per-row validation that never blocks the rest of the paste, duplicate de-duplication, and replace/append modes.
- a6b7fcf: Pilot-port feature set: per-outcome booking embeds (HubSpot Meetings / Calendly) with a booking callback and durable booking→CRM sync via the outbox; answer-forced outcome overrides; reveal screen duration/subtitle templates/prewarm; per-form tracking config (GTM, Meta Pixel, PostHog, HubSpot); HubSpot destination value maps, outcome property, static properties, company inference and bookingSync; draft→publish workflow (form.draft_config/published_at, additive migration 0003 + booking_event table); respondent confirmation email wiring; normalizeConfig now preserves additive top-level config fields; i18n EN+ES for all new surfaces.
- 91847eb: Give a form two independently editable logos. `resolveFormLogos` resolves the
  form's own logo (`branding.logo`) and the cover screen's (`cover.logo`) as
  separate axes, where `null` means "show none" and an absent value inherits — so
  clearing a logo removes it instead of falling through to the other surface's,
  and a logo snapshotted from a workspace brand kit is finally visible and
  editable from the Design tab. Configs written before this render unchanged.
- d1e9944: Retune the platform's default look, and make the light theme a real one.

  **Tokens.** The accent now has three jobs and three values instead of one:
  `--primary` is the FILL, `--primary-ink` the LETTERS, `--primary-edge` the LINES.
  That third one is what the light theme was missing — the raw lime measures 1.27:1
  on paper, so every border, focus ring and selected outline drawn with it was an
  indicator nobody could see. `formThemeVars` now emits `--pf-primary-edge` for an
  authored form too, clamped only when the author's colour would have been
  invisible: a colour that already reads is passed through untouched, exactly like
  `--pf-primary` itself.

  `--faint` gains a real value on dark (it measured 4.28:1 on `--muted`, under AA
  for the 10px it carries) and `--brand-ink` / `--brand-ink-foreground` arrive as
  the one pair in the file that does NOT flip with the theme — a ground for fixed
  colour third-party artwork, which cannot follow a scheme it does not know about.

  The dark block is now `:root, [data-theme='dark']` rather than `:root` alone. One
  declaration, no second copy, and it makes the palette re-establishable on a
  SUBTREE: that is what lets a public form pin itself to the product default inside
  an admin document that chose light.

  **Engine.** `DEFAULT_FORM_FONT` moves to Figtree, and `FORM_FONTS` swaps `visby`
  for `figtree`. The retired value never left an unpushed branch, so no stored
  config references it. The list may only ever hold freely-redistributable faces —
  `next/font` bakes every curated face into the build and therefore into the
  repository, so a licensed commercial face cannot be a member of this union no
  matter how well it reads.

  **Db.** The seeded demo form's accent stops being stock Tailwind indigo. Its job
  is to show that a form carries its OWNER's brand, and the colour nobody picked
  made the largest saturated object on the builder screen look like an unstyled
  default sitting next to our own Publish.

- 8672c81: Playbooks: a catalog of free resources for the in-app gallery and the landing's resource hub, with per-person reading state.

  - `@quill/shared/playbooks` (a new subpath, kept out of the package root so the
    bodies never reach a client bundle): `PLAYBOOKS`, `PLAYBOOK_CATEGORIES`
    (`ventas`, `marketing`, `ads`, `agentes`), `publishedPlaybooks`,
    `findPlaybook`, `playbookBody`, `isPlaybookNew`, `isPlaybookPromised`. Each
    playbook is a markdown file in `content/playbooks/` with its front matter
    (`slug`, `category`, `title`, `summary`, `publishedAt`, `promisedBy`,
    `template`, optional `thumbnailVideo`, `thumbnailPoster`, `thumbnailMotif`)
    and a `<!-- muro -->` line between the public preview and the rest.
    `pnpm --filter @quill/shared playbooks` turns them into
    `src/playbooks.generated.ts`; a spec fails when the two disagree.
  - `@quill/db`: migration 0035 adds `playbook_state` (person key, slug, first
    and last open), with `listPlaybookStates`, `recordPlaybookSeen` and the
    reserved `PLAYBOOK_GALLERY_SLUG` for the gallery visit. Keyed by the person,
    like the announcements (ADR 0006).
  - The API serves `GET /v1/me/playbooks` (with `?category=`),
    `GET /v1/me/playbooks/:slug`, `POST /v1/me/playbooks/:slug/seen` and
    `POST /v1/me/playbooks/seen` to signed-in people only, and
    `GET /v1/public/playbooks` (previews, and the whole body of a promised
    playbook) without auth. Opening a playbook captures `forms_playbook_viewed`.

- 1b95c17: Playbooks: a card that invites to try the Dapta product a section presents.

  - A line of its own, `<!-- dapta: <product> | <text> -->`, places the card.
    `product` is `whatsapp`, `voice`, `notetaker` or `flows`.
    `parsePlaybookDaptaMarker` and `PLAYBOOK_DAPTA_PRODUCTS` come from the
    package root, and the catalog build refuses a malformed marker or one that
    is missing in a language. `GET /v1/public/playbooks` keeps the markers in
    `teaser` and `rest` as written, for the landing to draw.
  - The reader draws it only on a deployment with `NEXT_PUBLIC_PLATFORM_URL`,
    and each click is `forms_playbook_dapta_clicked`. The PDFs carry it too.
  - "The secret to selling on autopilot with AI": the WhatsApp, voice, meeting
    notes and flows sections say what they do in the title, present Dapta as an
    example in the text, and close with the card. The old anchors still work.

- f80a059: Playbooks in Spanish and English.

  - The catalog is written once per language, in `content/playbooks/es/` and
    `content/playbooks/en/`, with the same slugs. `@quill/shared/playbooks` adds
    `PLAYBOOK_LOCALES` (`es`, `en`), `PLAYBOOK_BASE_LOCALE` (`es`),
    `isPlaybookLocale`, `PLAYBOOK_CATALOG` (each language's playbooks) and
    `localizedPlaybook`, which gives a playbook in the language asked for, or
    the Spanish one with `fallback: true`. Each playbook carries its `locale`.
    `PLAYBOOKS` stays the Spanish list.
  - `pnpm --filter @quill/shared playbooks` now refuses a playbook missing in
    one language or present only in a translation, a translation whose
    `category`, `publishedAt` or `promisedBy` differ from the Spanish file, inline
    media markers that do not name the same assets in the same order, a
    thumbnail in one language only, and a root-relative thumbnail outside its
    language's folder (`/playbooks/<locale>/<slug>...`).
  - `playbookMediaFiles` and `playbookMediaStill` take the language: the files
    of a marker live in `/playbooks/inline/<locale>/<slug>/`.
  - New `admin.playbooks.contentLanguage` and `admin.playbooks.fallback` copy, in
    both catalogs, for the ES / EN toggle of the gallery and the reader.

- fa5a249: Playbooks: inline animations and images inside the body.

  - A line of its own, `<!-- anim: <slug>/<name> | <alt> -->` (a muted loop) or
    `<!-- img: <slug>/<name> | <alt> -->` (a still), places a figure in the
    text. The alt is required and may hold a `|`; `slug` and `name` are
    `[a-z0-9-]+`. The files live in the web app under
    `/playbooks/inline/<slug>/`: `<name>.webm`, `<name>.mp4` and
    `<name>-poster.webp` for an animation, `<name>.webp` for an image.
  - `parsePlaybookMediaMarker`, `playbookMediaMarker`, `playbookMediaIn`,
    `playbookMediaFiles`, `playbookMediaStill`, `stripHtmlComments` and
    `PLAYBOOK_MEDIA_BASE` from the package root; `playbookMedia` from
    `@quill/shared/playbooks`.
  - `pnpm --filter @quill/shared playbooks` refuses a marker that does not
    parse, names another playbook, is indented or shares its line with text,
    and any HTML comment that never closes.
  - `playbookReadingMinutes` no longer counts HTML comments, the markers
    included, as words. `GET /v1/public/playbooks` keeps the markers in `teaser`
    and `rest` exactly as written, for the landing to draw.

- a108dfd: Playbooks: the copy of the PDF download, `admin.playbooks.pdf` in both catalogs (the reader's button, the notice of an automatic download and the closing line of the file).
- f2afb47: Playbooks: `playbookOutline` (the `## ` headings of the rest, skipping code blocks), `playbookReadingMinutes` (the whole body at `PLAYBOOK_WORDS_PER_MINUTE`, 200, rounded up) and `playbookPublishedDate` (the publication day in Bogota, `YYYY-MM-DD`).

  `GET /v1/public/playbooks` now answers in the shape the landing's resource hub reads: `teaser` (was `preview`), `publishedAt` as `YYYY-MM-DD`, plus `outline` and `readingMinutes` for every playbook. `rest`, `thumbnailVideo` and `thumbnailPoster` are left out when absent instead of sent as null, so the rest of a playbook no guide promises never travels, not even as a key.

- 5fb406d: Playbooks in the app: the copy of the gallery and its reader, and the thumbnails of the catalog.

  - `admin.playbooks` in both locales (title, tabs, card states, reader) and
    `admin.chrome.nav.playbooks` for the new rail item.
  - `AnnouncementRailItem` now also takes `playbooks`, so the rail's "New" badge
    can mark the gallery while a person has playbooks they have not seen.
  - The nine playbooks point `thumbnailVideo` and `thumbnailPoster` at their
    loops under `/playbooks/` in the web app.

- 310f098: Build the public member page the handle URL always promised.

  `/[accountCode]/[handle]` has existed in the routing shape since the first
  public form link, but nothing was ever built at that level — only
  `[handle]/[slug]` — so trimming a form link back to see "who is this" hit a real 404. It was never broken; it was never written.

  `memberProfileSchema` is the contract (versioned like the form config, extended
  the same way: add optional fields, never repurpose one), stored as one JSON blob
  on a new nullable `member.profile` column. One column rather than a
  bio/links/design column each, matching the `form.config` pattern — which is
  exactly why this is the only schema change in the whole branch.

  **Nothing is published by default.** The column defaults to NULL and `enabled`
  defaults to false, and the endpoint returns 404 for a missing member, a missing
  profile and a disabled one alike. A migration that quietly published a page
  about every member would be the wrong default in every sense.

  `formSlugs` absent lists every published form; `formSlugs: []` lists none, and
  the two are deliberately different — an author who unlists everything must not
  get everything back. Only a form's name and slug cross the boundary: no steps,
  no destination config, no drafts.

  The page reuses `resolveDesign` and the public stylesheet rather than inventing
  a second set of colours and typefaces, so a profile and the forms it links to
  can be made to match. Handles match case-insensitively, since a handle URL gets
  typed by hand far more often than a slug does.

  Migration `0008_member_profile` in both dialects. Additive and nullable: old
  code ignores the column entirely, so deploy order does not matter and a rollback
  needs no down-migration.

- cd486b8: New catalog strings for the editor's Publish control, in English and Spanish.

  `admin.publish.saving` is its label while an edit is being saved ("Saving..." / "Guardando..."). `admin.publish.blockedSaving`, `blockedRetrying`, `blockedSaveFailed`, `blockedConflict` and `blockedEmpty` are the reasons it gives when it cannot be pressed. A fork that adds its own language needs these six keys.

- 6b5a3ff: Texts of the publish card in the chat: what the draft changes in one line, where
  each picture is in the form, how many questions it has, "See the form" and
  the line for a form deleted since.
- a4877c4: Add the `admin.chrome.nav.help` message ("Help" / "Ayuda") and rail group helpers in `nav`: `isNavGroupActive`, `initialNavGroupOpen` and `navGroupStorageKey`. The admin rail now gathers Tools and Docs under one Help group.
- 1bfeaa1: A form can forward the visitor's UTM parameters to its redirect (#310).

  **Config.** The form-level `ending` takes an optional `forwardUtm` boolean. Absent or `false` changes nothing, so every stored config keeps behaving as before.

  **Engine.** `appendUtm(url, utm)` appends the `utm_*` entries of `utm` to a URL. It ignores every other key, never overwrites a `utm_*` key the owner already wrote (compared case-insensitively), keeps the existing query bytes and the `#hash`, and returns the URL unchanged when there is nothing to append or it does not parse. `forwardedUtm(config, utm)` hands the UTMs through only when `ending.forwardUtm` is on. `resolveEnding` takes a `utm` option and `redirectUrlFor` an optional `utm` argument; both append the UTMs after the `[key]` tokens are filled or stripped.

  **Renderers.** With `forwardUtm` on, both layouts append the same UTMs the submission carried (the form's own, else the landing's) to every redirect: the ending's, an outcome's own `redirectUrl`, and the redirect after a booking, immediate or delayed. The UTMs are forwarded on an embedded form too, because they are campaign data, not answers. The `http(s)` check still runs on the final URL.

  **Editor.** The ending panel shows a "Forward UTM parameters" switch as soon as the form or any score range has a redirect. The redirect hints, in the ending panel and the outcomes dialog, now warn that an answer such as an email placed in the URL ends up in the destination site's browser history and server logs. English and Spanish.

  **Agent docs.** The API skill and the MCP guide document `ending.forwardUtm` and the same privacy warning.

- 68b0195: Referral program, first step: a personal referral link, off by default behind `REFERRAL_PROGRAM`.

  - `@quill/db` adds migration 0030, a new `referrer` table on SQLite and Postgres keyed by the person (not the workspace), with a unique short random code and empty columns for the program's later steps.
  - `@quill/api`: with `REFERRAL_PROGRAM=true`, `GET /v1/me` carries `referral: { enabled, link, count, goal }`, the same link in every workspace the person belongs to. The link points at the landing when the deployment has one, else the app, as `/?ref=<code>`. The person's code is created the first time it is asked for. Off, or with no URL to link to, it is `{ enabled: false }` and nothing is stored.
  - `@quill/web`: an "Invite friends" entry in the left menu with the progress (0/5), opening a dialog with the link, a copy button and sharing to WhatsApp, email and X with the message already written in English or Spanish. Product analytics records `referral_link_copied` and `referral_link_shared` with the channel.
  - `@quill/shared` adds the referral link and share-link builders and the EN and ES copy.

- bbde00f: Referral program: 5 referrals unlock hiding the "Made with dForms" badge, for life.

  - `@quill/db` adds migration 0032, a nullable `account.hide_attribution_chosen_at` on SQLite and Postgres: when the workspace last saved the attribution switch (either way), NULL when it never did. `setHideAttribution` stamps it. New helpers `markReferralUnlocked`, `applyReferralUnlock` and `isAccountReferralUnlocked`. A workspace created for a referral-unlocked owner (projection or local create) starts hidden.
  - `@quill/api`: the referral that brings a person to 5 sets `referrer.unlocked_at` once, hides the badge on every workspace they own that never chose, and sends `referral_unlocked`. `ReferralService.afterCredit` is the one hook every referral source calls. The badge rule's referral source is real: a workspace is unlocked when any of its owners holds an unlock, with no expiry, next to the paid verdict, so the public form, link pages, `/v1/me.attributionBadge` and the emails all obey and `PUT /v1/account/attribution-badge` accepts hiding it. `GET /v1/me` adds `referral.unlocked`; `GET /v1/account/attribution-badge` adds `referralUnlocked`. A refusal keeps the `DAPTA_SUBSCRIPTION_REQUIRED` code.
  - `@quill/web`: while locked and the program is on, an owner sees "Invite 5 or pay for Dapta AI" under the badge switch in Brand kit and in the form's Design panel, with a replica of the badge, a progress bar and their link with a copy button. Unlocked by a referral, the switch works and says why.
  - `@quill/shared` adds the EN and ES copy, and the Spanish share dialog names the badge «Hecho con dForms».

- a79683f: Put the brand on the reveal screen, and stop making people retype HubSpot values
  by hand.

  **The reveal screen shows the form's logo.** It was the last of three blockers
  named for migrating the live forms over (the top banner and the cover logo landed
  already). The logo comes from `branding.logo` — the FORM's logo, not the cover's;
  the reveal is a phase inside the form, not its front door. Both renderers show it,
  and so does the `submitting` screen they draw inline, so it does not blink out at
  the moment of submission. The builder canvas draws its own reveal, so it shows the
  logo too — a preview that disagrees with the published form is the bug, not a
  follow-up.

  `FormLogo` gained `fallback="none"` for this. Its text fallback prints the FORM
  NAME, which is the author's internal name; a respondent must never be shown
  "Q3 paid-ads lead gen v2" because an image 404'd. A form with no logo renders
  byte-identically to before.

  **The HubSpot property picker now carries each property's allowed values**, and
  two places that made you type an internal value exactly — static properties, and
  the right-hand side of a value map — became dropdowns.

  - Values ride along only for enumeration properties; the key is omitted, not
    empty, so the response doesn't gain ~400 empty arrays. Options HubSpot marks
    `hidden` are dropped: it hides them from its own pickers, so offering one lets
    you configure a write HubSpot then rejects.
  - Their order is HubSpot's own and is never re-sorted — a picklist's order carries
    meaning (stages, seniority, sizes). Properties themselves stay sorted by label.
  - A value map is keyed by QUESTION, and a question can be mapped to several
    properties. The offered values are the **intersection** of those properties',
    not the union: the adapter writes one translated value to all of them, so a
    value only one accepts is a guaranteed half-written contact. A hint under the
    header names the targets, so a text box on a fanned-out question reads as a
    reason rather than a broken picker.
  - A stored value the list doesn't contain opens in text mode showing that value.
    In a dropdown it would render as an empty box — still configured, still saved,
    and looking unset.
  - Nothing constrains the value (no mapping, a text property, a portal without the
    picker configured)? The same free-text input as before. No config shape changed.

  **Value-map groups collapse**, showing the question and how many translations are
  inside. A fifty-value industry map turned this panel into a scroll with no
  landmarks. A group with nothing filled in yet stays open — there is nothing to
  summarise, and collapsing the rows out from under someone who just picked a
  question would be worse than the scroll.

  The growth badge now reads **"Powered by Dapta"** ("Con tecnología de Dapta"),
  naming the platform rather than this one product.

- 115e213: Salesforce as a submission destination. A workspace connects its org once with
  Client Credentials (My Domain, consumer key, consumer secret, stored encrypted
  as one value), and each form maps questions, UTMs, score, submission date and
  fixed values to Lead fields. A delivery finds the respondent by email first
  (a Contact, then an unconverted Lead) and updates it, and creates a Lead only
  when neither exists, so a person who answers twice is not duplicated (two
  submissions from one email at the same instant can still race; an org's own
  duplicate rules close that). Transient refusals (the API limit, lock
  contention, a query timeout) are retried. Complete submissions only.
- 9779aac: Score-sourced visibility conditions: a show/hide rule can reference the reserved
  `@score` source (the running score over the steps before the one being decided),
  offered in the builder as "Score so far" with numeric operators. Adds the public
  form title (`config.title`, additive) resolved everywhere through the new
  `publicTitle()` helper, surfaces it in the profile listing, and corrects the
  destination port's idempotency-key documentation.
- 4f3077a: Screens in the builder: several questions on one slides screen.

  The layout copy now says what slides do with screens, in the create-form
  dialog and in Design: "One screen at a time. Group questions to show several
  on one screen." (`forms.layoutSlidesDesc`, `admin.editor.layout.slidesHint`).
  A new `admin.editor.layout.screensIgnored` note sits under the layout picker on
  One page when the form has screens: they only apply to Slides, and they are
  kept, so switching back restores them. Both locales.

- 53ff215: Draw the share card in the form's own design — and fix the card that was never drawing the form at all.

  Every form on the platform was unfurling as the same image: a near-black
  rectangle with the word "Form" on it. The route reads `params` — which is a
  Promise in this major — synchronously, so `accountCode` and `slug` were both
  `undefined`, the lookup went to `/v1/public/forms/undefined/undefined`, took the
  404, and rendered the "no form" fallback. Nothing about it was a colour bug: the
  card had simply never seen a form. `generateMetadata` on the same page awaits its
  params, which is why the unfurl's title was right while its image was not.

  With the form actually in hand, the card is now generated from that form's own
  design rather than from a two-colour approximation of it — the palette and its
  whole derived surface ladder, the typeface, the corner radius, the button style,
  the background treatment, the logo and its placement, the content alignment, and
  the progress signal, all read through the same `resolveDesign` and
  `@quill/shared` colour helpers the page itself renders with. A form that turned
  progress off does not get a progress bar on its card; a form with square corners
  gets a square card. A form that set no branding is drawn on the product's own
  console palette, the same call `formDesignProps` already makes when it pins an
  unbranded form to the dark theme.

  The author's logo is drawn only when the author also chose the background. A logo
  is artwork with a fixed colour and no idea what is behind it; on a ground the
  author picked, that pairing is one they have seen, and on the product console it
  is a coin flip a URL cannot settle. Backing it with a white plate was worse than
  omitting it — `dapta-mark.png` is white artwork (mean luminance of its opaque
  pixels: 236/255), so the plate meant to rescue a dark logo erased a light one.
  Without one the Dapta Forms mark takes the rail instead.

  Two things Satori cannot do are handled rather than hoped for. It reads no WebP —
  the format most CMSs now serve — so an author's logo is fetched, type-checked and
  dropped when undecodable, with a timeout, a size cap and a private-address refusal
  around a fetch that is now server-side. And it needs font binaries in a format
  `next/font` does not emit, so the nine curated faces are vendored as TrueType
  under the same OFL that already lets the build redistribute them.

  The card also describes itself now: `og:image:alt` was the literal string "Form"
  for every form on the platform, because a route file's `alt` export is a
  constant and cannot see which form it is rendering. It comes from
  `generateImageMetadata` instead, which moves the image's URL from
  `…/opengraph-image` to `…/opengraph-image/card`. Responses carry a ten-minute
  shared-cache window so a link pasted into a busy channel is not re-rendered per
  reader.

  Adds `growth.shareCardSteps` and `growth.shareCardUntitled` to the message
  catalog in both locales.

- 002d388: Optional spam protection: a human check before a form's final submit, verified by the API.

  A form owner turns it on per form in the Connect tab, and it applies on Publish. It
  runs right above the button that ends the form (the one-page Submit, or the last
  step's button in slides), loading once the person has started and that button is on
  screen, so the page never changes for it; a finish with no button (a single choice
  that advances by itself, a reveal or a scheduler as the last step) runs it on the
  submitting screen instead. In Automatic mode most people never see it; in Strict
  mode everyone sees the check, and the API adds two checks of its own: a hidden
  field no person can reach, and a minimum fill time of 2 s from the session's first
  view (a session with no recorded view is never blocked).

  With protection on, one rule: a partial is saved and never delivered; a complete
  is verified, then saved and delivered. The submissions endpoint is public, so the
  API is the gate: a complete without a valid token is refused with 403 and nothing
  is written, whoever sends it. When the check cannot run (the widget fails, or the
  provider is down), the answers are kept as a partial and the respondent is asked
  to try again. The booking callback can no longer upsert a CRM contact for a session
  that has not completed when the sync runs, unless the booking provider itself
  returned the invitee.

  - `@quill/types`: `formConfigSchema.spamProtection` (additive, absent is off),
    `publicFormSchema.captcha`, `submissionSchema.captchaToken` and `hp`, and
    `captchaCData` and `CAPTCHA_ACTION`, the session stamp and the action both
    halves compare.
  - `@quill/config`: `CAPTCHA_SITE_KEY`, `CAPTCHA_SECRET_KEY`, `CAPTCHA_PROVIDER`
    (`none` is a kill switch) and `CAPTCHA_VERIFY_TIMEOUT_MS`, plus `captchaSettings`.
    Both keys unset is the default and means the feature does not exist; one key
    without the other refuses to boot.
  - `@quill/db`: the account webhook inventory says whether the owning form has the
    switch on, and `firstSessionViewAt` reads a session's first view.
  - `@quill/shared`: the respondent copy (the check's prompt, its failure and outage
    messages, the reload notice for a page opened before protection was turned on,
    and localized `RATE_LIMITED` and `ANSWER_TOO_LONG`, which respondents used to
    read in English) and the editor copy, in English and Spanish.

- c265f0f: Type-to-find in the workspace switcher, and estate-wide access for the
  deployment's staff.

  - The switcher's menu has a search box (from six workspaces, or always for
    staff): typing filters your own workspaces instantly. Own workspaces list
    first; the ones you hold by access grant carry a Staff badge.
  - `IAM_STAFF_DOMAINS` (comma-separated email domains; unset = nobody, every
    fork) names the deployment's staff. With the identity service configured,
    a person on one of those domains ALSO searches the whole estate, the way the
    Dapta app's sidebar does (`GET /workspace/search?query=`), and can enter any
    workspace of it. Nothing is projected by looking: entering one re-reads the
    workspace upstream, projects it (no onboarding stamp, no demo form, no signup
    event) and mints an `admin` row marked `member.access_grant = 'staff'`.
  - Migration 0016: `member.access_grant` (nullable). Grant rows are excluded
    from rosters and member counts (a customer's team list never shows staff),
    never send the wizard to the staff member, are never pruned by the
    membership projection, and turn into a real membership the moment upstream
    names the person. "First member" (demo form, signup) counts real memberships
    only, so an account a grant created ahead of its owner still welcomes the
    owner.
  - API: `GET /v1/workspaces/search?q=&page=`, `POST
/v1/workspaces/estate/:workspaceId/enter`; `/v1/me` carries `staff` and
    `accessGrant`.

- 8aadbbc: `admin.submissions.filters`: the copy for filtering and sorting the
  submissions from the column headings (the funnel's name, the menus, the chips
  above the table, the no-match state and the Summary's bar links), in English
  and Spanish. `statusAll`, `statusCompleted` and `statusPartial` are gone with
  the status buttons they labelled: the Status column filters now.
- f2db0fa: i18n: `admin.submissions.summary.*` (EN + ES) for the Summary tab of
  Submissions: the Summary | Responses switch, the per-question cards (the
  multi-select note, the slider average, files uploaded, meetings booked, the
  empty question) and the per-question answer search (label, placeholder,
  matches, no matches, show more, anonymous respondent, and its two failures).
- d85aeb5: A `url` question type: a single-line input that only accepts a web address.

  It sits in the builder's Text group ("Website"), between long text and the
  slider. It is not a contact field: `LEAD_CAPTURE_TYPES` and `isContactType` are
  unchanged, it lands in the qualification flow group, and it does not score.

  Validation is a pure regex, no `new URL`, so the engine stays free of platform
  APIs and both apps agree on the verdict. `acme.com`, `www.acme.com/x?y=1`,
  `https://acme.com:8443/p` and `http://x.io` pass; `acme`, `ftp://acme.com`,
  `javascript:alert(1)`, `https://` and `acme .com` are rejected with the new
  `url` validation code (`renderer.errors.url` in the catalog, en + es). Empty is
  still the required check's job, as for every other type.

  The stored value always carries a scheme. `normalizeUrl(raw)` trims and prepends
  `https://` when no `http(s)://` prefix is present (idempotent), and
  `canonicalizeAnswer(step, value)` applies it to `url` answers that pass the
  validator (a typo like `acme` stays as typed, so the error is about what was
  written) and is the identity for everything else. The public renderers call it at their commit
  points, right before `validateAnswerCode`, so the Enter path and the button path
  hand the same shape to the engine, the partial save and the CRM, and a HubSpot
  `website` property receives a full URL. `createEmptyStep('url')` seeds the
  placeholder `https://` to hint at that shape.

- 8e84fcf: The language of the product is a setting you can change.

  The admin has been translated into English and Spanish since the first-run
  wizard, but the wizard was the only thing that ever chose: it read the browser's
  `Accept-Language` once, stored it, and there was no control anywhere to change
  it afterwards. Anyone whose browser asked for the wrong one, or who simply
  changed their mind, was stuck with it.

  Account settings has a fifth entry, Preferences, and the choice lives there. It
  is the area's only per-person setting, so unlike its four neighbours it names no
  workspace: your language follows you into every workspace you open, and a
  teammate reading the same workspace in the other language is not a conflict. It
  is not admin-gated either, for the same reason.

  The whole admin re-renders immediately, not just the page carrying the control.
  The two options are written each in its own language ("English", "Español") and
  never translate, because the person most likely to be looking for this control
  is the one who cannot currently read the page it is on.

  Details worth knowing:

  - `PUT /v1/me/locale` is the new endpoint. Scoped to the caller's own
    membership, which is what makes it safe not to gate: there is no parameter
    through which one person could set another's language.
  - The choice is stored on the member row, not only in a browser cookie. That is
    what makes it a user setting rather than a per-device one, and `member.locale`
    is also what selects the language of the submission notification emails an
    account sends. That column has been read for those emails all along and never
    written, so until now every one of them went out in English.
  - Signing in on a browser that has no cookie yet now picks the stored choice up,
    instead of starting over in English.
  - `<html lang>` carries the language actually being rendered. It was hardcoded
    `en`, so a Spanish dashboard had been telling screen readers, translation
    tools and search engines it was English. Public forms declare their own
    language on their own subtree, which is decided by `?lang=` and the visitor's
    browser as before: an author's dashboard preference does not follow a
    respondent.
  - A member who has never chosen still renders in English, exactly as today.

- 310f098: Forms can now render as a single vertical page, not only as slides.

  `config.layout: 'slides' | 'vertical'` (additive — absent means `'slides'`, so
  every published form renders exactly as before; `resolveFormLayout` is the one
  place that default lives). The vertical renderer walks the same pure engine
  (`runtimeSteps` recomputed on every answer), so skip-logic, goto jumps, dynamic
  question variants and branch closing all apply live on the one page.

  Layout-specific behavior: the cover renders as a hero header (no Start gate,
  its CTA text is unused), reveal steps never play mid-page (one reveal plays
  after Submit, before the result), a terminal step with an answer hides
  everything after it instead of auto-submitting, schedulers embed inline and
  lazy-mount near the viewport, and validation is inline on blur plus a
  submit-time sweep that scrolls to the first invalid question.

  Funnel events keep their metric semantics across layouts: `step_view` fires
  when a question enters the viewport (index 0 on load matches a cover-less
  slides form, so Starts stays comparable), `step_complete` when a question first
  holds a valid answer, `partial_submit` when the threshold answer becomes valid.

  The builder follows: a layout picker in the create dialog and the Design tab,
  the canvas drops the per-step progress bar and Next button on vertical, the
  cover CTA field is replaced by a note, the reveal switch explains where it
  actually plays, and the Design-tab preview sketches the one-page shape.

- 310f098: Say why a webhook test delivery failed.

  The toast read `Test failed: webhook delivery failed: HTTP 400` — true, and
  useless. A status code alone sends the author to check the wrong thing.

  `WebhookHttpError` now carries the status and a truncated copy of the endpoint's
  own response body, which names the real reason far more often than the code does.
  Its `message` is byte-identical to what the adapter always threw, because the
  outbox stores that string and two tests assert on it — it is a contract, not
  prose.

  The classification is deliberately conservative. Only 405/501 lets us state that
  POST is refused, because that is the one status which actually says so. A 400
  means the endpoint read the request and rejected the body; claiming the method
  was wrong there would be right often enough to be trusted and wrong often enough
  to waste an afternoon. So 4xx copy states what we send — POST, `application/json`
  — and lets the endpoint's own message do the rest.

- 26acd7b: New `get_website_branding` MCP tool and `GET /v1/branding/website` route: they read a public website and report its logo candidates (each with a confidence), brand, background and text colors, typefaces mapped to a dForms `fontFamily`, and site name, with a `suggested` object ready for `update_brand_kit` or a form's branding. The fetch only reaches public addresses (ports 80 and 443, every resolved address checked on the connection itself and on each redirect), within 8 seconds and 1.5 MB, and stores nothing. The form config guide now describes the per form background image (`branding.backgroundStyle` "image", `backgroundImage`, `backgroundOverlay`), the brand kit tools say the kit has none, and `update_form` warns when an image would not show or is served over http.
- 310f098: Workspace brand kit: one place to define the account's look, snapshotted into
  forms.

  `brandKitSchema` (types) is the identity subset of a form's branding — logo,
  client logos, the three colors, typography, radius, button style — with
  `BRAND_KIT_FIELDS` as the single source of truth for what an apply overwrites.
  The kit is stored per account in the new additive `account_branding` table
  (migration 0009, both dialects), and forms snapshot it: new forms merge it into
  their initial config, and `applyBrandKit` merges only the kit-managed fields
  into each selected form's live config AND a pending draft (so publishing can't
  silently undo the brand), backing up the previous branding in the new
  `form.brand_backup` column so `revertBrandKit` is an exact one-level undo.
  Nothing resolves live at render — the engine and public renderer are untouched.

- 7654c59: Account settings names workspaces by the same id the Dapta app does.

  - `/admin/account/workspaces/<id>` now carries the identity service's workspace id when the workspace was projected from one (the local account id otherwise). Both ids are accepted; a link with the local id of a projected workspace redirects to the canonical one.
  - The workspace page shows that id in its header with a copy control, so support threads, the admin panel and the two apps all name a workspace the same way.
  - Workspace rows (`GET /v1/workspaces`, the search) carry `workspaceId` (the upstream id, null for local-only accounts) next to `accountId`; the API itself still speaks `accountId` everywhere.
  - Account settings, Workspaces: the deployment's staff search the whole estate from the cards page too, the same way the rail switcher does; estate workspaces appear under their own heading with Open only.

- 4e8fa20: Add the workspace link page: one public page per workspace at
  `/{accountCode}`, with the workspace's logo, name and bio, an ordered column of
  buttons that mixes the forms the team chose with custom links, and a row of
  social icons (Instagram, X, YouTube, TikTok, WhatsApp).

  `linkPageSchema` is the contract, versioned like the form config. Socials are
  normalized on the way in: a handle or a link without its scheme becomes an
  `https://` link on that network's own hosts (handles follow each network's
  rules, so `@your.brand` works on Instagram and TikTok). A WhatsApp number must
  be entered with its country code (`+` or `00`), is stored as digits and opens
  as a `wa.me` click-to-chat link; `parseStoredLinkPage` and `linkPageToInput`
  read a stored page back. `LINK_PAGE_MAX_BODY_BYTES` is the body ceiling the
  save route accepts, above the largest page the schema allows. A form
  button points at the form by id, so renaming its link never drops it, and a
  deleted form drops out of the page instead of leaving a broken button.
  `resolveLinkPage` decides what the page shows, for the public page and the
  editor's preview alike. The brand kit styles the page live, on top of the
  colours a new form is born with.

  Stored as one JSON blob on a new nullable `account.link_page` column (migration
  `0025_workspace_link_page`, both dialects). Additive: nothing is published by
  the migration, and the page answers 404 until someone in the workspace turns it
  on.

  The catalog gains the page's public strings (`linkPage`) and its editor
  (`admin.linkPage`), in English and Spanish.

- 916b80a: Answer workspace-wide questions in one call. `list_forms` takes `counts`, a `from`/`to` window, `time_zone` and `sort: "responses"`, and then returns each form's responses (total, completed, partial, the latest one and the counts inside the window), counted in one grouped query, so a model ranks every form at once. `get_form_analytics` and `get_form_summary` also take `form_ids`, a `folder_id` or neither (the whole workspace) and return one row per form with the totals of the group, backed by the new `GET /v1/analytics/forms` and `GET /v1/analytics/forms/summary` routes. Without the new arguments every tool and `GET /v1/forms` answer exactly as before. With one `form_id`, `get_form_analytics` and `get_form_summary` return the same data as before, but their published output schemas now mark the one-form fields (`form_id`, `metrics`, `dropoff`, `total`, `questions`) optional, since a several-forms answer carries `forms` and `totals` instead. The answer summary now reads a question key or option value named like an object member (`toString`, `__proto__`) as plain data.
- baf3301: Switching workspace now shows a full-screen "Switching to {name}" state and lands on the new workspace's home with an empty chat with Dapti. Adds the switch copy (`switchingTo` and the `switchError*` strings: failed, forbidden, membership, not found, unsaved) to `admin.chrome.workspaces` in English and Spanish.
- 2f17c60: A workspace timezone: every date in the admin, the analytics day cuts and the CSV local columns read in one shared zone.

  Until now every timestamp in the dashboard was rendered on the server's clock
  (UTC) and the analytics buckets were UTC days, so a team in Bogota read its
  evening submissions as tomorrow's. The workspace now carries one IANA zone
  (`account.timezone`, migration 0020) that everyone in it shares.

  - **Default**: the first owner or admin to open the dashboard while the zone
    is unset seeds it from their browser (a write-once claim, so two admins in
    different zones cannot flip it), with a toast saying where to change it.
    Staff entering an estate workspace never seed it. Until then dates read in
    UTC, exactly as before.
  - **Two places to change it**, both writing the same column through
    `PATCH /v1/workspaces/current/timezone` (admin/owner): Account settings,
    under the workspace name, and a dropdown beside the submissions filter.
    A member sees the zone with a lock and the note that only an admin can
    change it.
  - **Dates**: the forms list, the submissions table, the delivery history,
    the webhook health line and the brand kit stamp all go through
    `formatDateTime` / `formatDate` in `@quill/shared` (Intl only; an unknown
    zone renders as UTC with a warning, never a 500).
  - **Analytics**: day buckets are named in the workspace zone inside SQL
    (`(col + offset) / 86400000` with the offset picked by a CASE over the DST
    boundaries of the queried window), the range presets and custom dates cut
    at local midnight, the picker's "today" is the zone's today, `?tz=` can
    override per request, the response echoes `range.timeZone`, and a caption
    under the trends chart names the zone.
  - **CSV export** keeps `started_at` / `completed_at` in UTC (`Z`) and adds
    `started_at_local` / `completed_at_local` as ISO with the zone offset
    (`2026-09-03T18:30:15-05:00`).
  - `@quill/shared`: `datetime.ts` (`isValidTimeZone`, `resolveTimeZone`,
    `tzOffsetMs`, `localDayIndex`, `zonedMidnightMs`, `dayBoundsInZone`,
    `isoDateInZone`, `utcOffsetSegments`, `formatDateTime`, `formatDate`,
    `formatIsoWithOffset`). `@quill/types`: `timeZoneSchema`,
    `workspaceTimezoneSchema`, `analyticsResponseSchema.range.timeZone`.
  - i18n: `admin.settings.workspaceTimezone*`, `admin.submissions.timezone*`,
    `admin.analytics.timezoneNote`, `admin.chrome.timezoneAutoSet` (EN + ES).

### Patch Changes

- 38633bb: API v1 follow-ups from the review of the second wave.

  - With an API key, any config the editor produces can be read with `GET /v1/forms/:id` and saved back unchanged with `PUT`: `message` and `scheduler` steps may have a blank title, like `reveal` (the editor saves them that way), and `branding.clientLogos` and a slider's `sliderUnitLabel` pass when they equal what the form already stores, so a brand kit changed after the form was made, or a template's slider unit, no longer breaks the round trip. Legacy fields still answer `UNSUPPORTED_FIELD`.
  - The "Customer feedback" template carries its processing screen as a reveal step, the shape the builder edits, instead of the legacy form-level reveal.
  - A key follows its member: disabling or removing a member, or the identity service marking them inactive or no longer listing them, revokes their API keys in the same transaction. Reactivating the member does not bring the old keys back, and `GET /v1/api-keys` never lists the keys of a member who is not active. `@quill/db` gains `runAtomically` and `revokeKeysOfInactiveMembersSql`.
  - The "How to use the API" section of the Developers page (EN and ES) explains error paths with the body prefix, the editor defaults a key may send back, that `PUT /v1/forms/:id` ignores `destinations`, and that a revert takes no body, answers 200 with the form and that every form carries `previousPublishedAt`.

- ae642c8: Builder copy for hiding the attribution from the Design tab: `admin.editor.design.badgeOff` ("Off" / "Oculto") and `badgeOffHint` (the choice reaches every form and page of the workspace, and their emails). The Brand kit attribution hint now says the setting applies to all of them at once, with no need to apply the kit.
- 36a183e: A form's background image is https only. The config schema upgrades an `http://` background image to `https://` instead of refusing it, so a form saved before the rule keeps validating, and `resolveDesign` applies the same upgrade (`upgradeHttpImageUrl`) so the public form, the builder preview, the Dapti publish preview and the og image all show the image over https. The builder says when a typed http link will be used as https, and the MCP guide describes the field as https only. The `logo`, option icon and `ogImage` fields keep their current rules.
- 2364cd1: A checkbox with no text no longer shows its internal key: its description becomes the box text, or a localized "I agree" when it has neither. Adds `checkboxText` and the `renderer.checkboxDefault` message.
- c9cdb1e: `set_destinations` reports what the save did to the spreadsheet's header row.

  - The MCP tool `set_destinations` returns `sheet_header_row`, the same outcome the REST route returns as `sheetHeaders`: `written`, `unchanged`, `stale`, `foreign` (row 1 holds something dForms did not write and was left untouched, with what it holds under `sheet_supplied`) or `failed` with its reason. An agent that changes a Google Sheets destination's columns can now tell that row 1 was left alone. The tool description and the agent guide say so, and describe the Google Sheets destination.
  - New catalog strings, in English and Spanish, for what a member is told where an action is for owners and admins, and for a connect attempt that failed with no specific reason.

- 4c94c6e: A spreadsheet column whose heading is cleared keeps its place in the sheet.

  - New `sheetCells(columns, written)` and `writtenSheetHeaders(destination)` in `@quill/types`. A column with no heading still stays out of the sheet, unless dForms already wrote a heading at its position: then the position is held (row 1 keeps the old heading, the cell is delivered empty) until the column is named again or deleted. Renaming a middle column no longer moves the columns after it one cell to the left while the new name is being typed.
  - The Google Sheets adapter takes the row 1 dForms last wrote (`writtenHeaders`) and builds each delivered row from the same cells.
  - New catalog strings for the held column's note and the dismiss button of the "your last change was not saved" notice, in English and Spanish.
  - `sheetCells` decides which unnamed column holds a position by position (the layout that changes the sheet least), not by reading headings ahead, so clearing the first of two identical headings no longer shifts the column after it. New `sheetBaselineHeaders(destination)`: the row 1 on record, or for a destination saved before anything was recorded, the stored columns' own headings, so the first edit to an older config is protected too. `writtenSheetHeaders` also reads what was recorded for a row 1 that is not dForms' own.

- f09c56c: One rule for which spreadsheet columns are in the sheet: a column is written if and only if it has a heading.

  - `@quill/types`: a Google Sheets column's `header` may be empty, so a column the author has added but not named yet can be stored. `isWritableSheetColumn` (a heading, nothing else), `writableSheetColumns` and `destinationIsDeliverable` are the one rule every reader uses. A heading with no answer chosen yet is written, with empty cells, which is also what configs with `{header, source: 'answer'}` and no key always meant. Configs stored before this keep parsing unchanged.
  - `@quill/types`: a Sheets destination may also carry `headerForeign`, API-owned bookkeeping for a row 1 it found it may not write, so a failed header sync is retried and a foreign row is not re-read on every save.
  - `@quill/types`: HubSpot and Salesforce destinations may carry `drafts`, the rows an author started and has not finished, stored so they survive a reload and never read by a delivery or the HubSpot mirror form. A Sheets destination may carry `headerBroken`, API-owned, so a sync that failed for good is not retried on every save.
  - `@quill/db`: `duplicateForm` and `withoutOwnedMirrorState` also drop the Google Sheets header bookkeeping (`headerSnapshot`, `headerForeign`, `headerBroken`), which only the API writes.
  - `@quill/db`: `updateFormDestinations` takes an optional `expectedUpdatedAt` for a compare-and-swap write, refused as `STALE` when another write landed since the read. Without it, the write is unchanged.
  - `@quill/destinations`: the Google Sheets adapter writes only the columns that rule names, so a delivered row always lines up with row 1.
  - `@quill/shared`: copy for a column with no heading and for one with nothing chosen to fill it, for a row 1 that fell out of date, for a sheet with no named column, for a change lost after leaving the tab, and a short label for the save pill, in English and Spanish.

- 5eda202: Connect's tracking help text now says when each event actually fires.

  The Meta Pixel field read "Fires a PageView on your Meta pixel to measure
  campaigns", which left the obvious question unanswered: is that the initial
  page load or the thank-you page? There is nothing to configure, because there
  are two events and the sentence named one of them. Since the pixel started
  firing a Lead on completion, the sentence was not merely incomplete, it was
  wrong.

  It now names both: a PageView when the form loads, and a Lead when someone
  completes it.

  The GTM field had the same gap two centimetres away. It described loading the
  container but never mentioned the form_lead event pushed to the dataLayer on
  completion, which is the event anyone using GTM instead of the raw pixel would
  want to build a trigger on.

- 11d453b: Copy for a provider this deployment cannot connect.
- 68f6238: Copy for the error screens of the dashboard and the onboarding, in English and Spanish.
- 17ebb8e: Dapti chat cards: the color choice card no longer draws a sample button, so its "Continue" string is gone from both catalogs.
- 3808bc9: Dapti's catalog: the line the onboarding demo's preview shows before anything is built ("Dapti is building your form"), the row above it that names what is being built, and the chat's "New messages" button, in English and Spanish.
- 80a20fa: Dapti chat cards: a new string in both catalogs for a publish card whose Discard button was clicked but whose answer discarded nothing ("Answered below" / "Respondido abajo"), so the card never says the changes were discarded when they were not.
- 12c97fd: The rail's first row reads "Dapti" where the home is the chat with Dapti.

  - i18n: `admin.chrome.nav.dapti` ("Dapti", EN + ES), the label of the home's row
    on a deployment with the chat on. `admin.chrome.nav.home` stays for a
    deployment without it, which keeps "Home" and the house icon.
  - Playbook `formularios-que-venden-con-ia` (EN + ES): after setup you land on
    the chat with Dapti, no longer on "Home" / "Inicio".

- 5952acc: Dapti chat cards: new strings in both catalogs for what a confirm card's buttons say in the person's bubble (Confirm, Cancel, Discard the changes, Keep it as a draft) and for a publish card whose draft was discarded or kept as a draft.
- d69e261: HubSpot date writes now follow the target property's type. A shared destination-level `dayTimezone` (IANA zone, blank = UTC) names the calendar day for every `date`-type property the destination writes (the submitted date and the booking date), while `datetime`-type targets receive the exact instant and never use it. The submit-time adapter takes `datePropertyType` and `dayTimezone` options, a meeting-time property that turns out to be `date`-typed gets the meeting day instead of a value HubSpot rejects, and the shared `dayMidnightMs`/`utcMidnightMs` helpers move into `@quill/destinations`. The editor reveals a searchable timezone picker beside each date-type pick, all instances editing the one shared value; `bookingSync.dateTimezone` remains as the read fallback so stored configs keep their zone.
- a155476: `dcalClose` replaces `dcalHide` for the dCal steps dialog.
- d25eef2: A delivery the provider refused is no longer shown as delivered.

  When Salesforce, HubSpot or Google Sheets refused a response for good (a
  validation error such as a last name that is too long, a sheet that no longer
  exists, a CRM that is not connected, a response with no email to key on), the
  delivery was recorded as `done` and the form's history showed it as
  "Delivered", even though the lead never arrived. Those rows are now recorded
  as `skipped`, with the provider's reason, and are never retried.

  - `@quill/db`: `markOutboxSkipped` accepts an optional `transcript`, so a
    skipped row keeps what was sent and what the provider answered, the same
    way `done`, retried and `failed` rows already do. Without one, the stored
    transcript is left alone.
  - `@quill/shared`: the history label for a skipped row reads "Not delivered"
    ("No entregada") instead of "Skipped" ("Omitida"), and the Spanish history
    help text speaks to the reader with "tú".

- f229279: The copy of the Developers page "How to use the API" section lives in the shared catalog (`admin.developerDocs`), in English and Spanish, replacing the earlier placeholder.
- 1d39e94: A "Docs" item in the rail, in the reader's language.

  The left nav gains a permanent "Docs" entry (book icon) right above "Dapta
  Agents". It opens the Forms documentation in a new tab: the English site for
  an English interface, the Spanish site for a Spanish one. The URL lives in the
  message catalog (`admin.chrome.docsHref`) because the shell only receives the
  localized messages, and it carries the same in-app UTM tags as the other suite
  doors (`utm_source=forms`, `utm_medium=sidebar`).

  - i18n: `admin.chrome.docsHref` and `admin.chrome.nav.docs` (EN + ES).

- 31c6e69: An embedded form's redirect now leaves at the top level instead of inside the iframe.

  A form that ends in a redirect used to assign `window.location.href`. Embedded
  on someone else's site that navigates the FRAME, so the destination had to
  survive being framed by a third party. Checkout pages refuse to: a Stripe
  Payment Link answers "Stripe Checkout is not able to run in an iFrame" and hangs
  on its own skeleton forever, so the visitor submitted the form and went nowhere.

  All six redirect sites (immediate, delayed, and post-booking, in both the paged
  and the vertical renderer) now go through `navigateTop`, which asks the host
  page to navigate itself via `embed.js` and falls back to navigating the top
  directly when no acknowledgement comes back. Exactly one of the two ever runs:
  starting both races two navigations of the same document, and WebKit resolves
  that race by cancelling both.

  `embed.js` gained the matching handler. It is served with `max-age=0`, so an
  embedded page picks it up on its next load with no change to the snippet. A host
  still serving an older copy is covered by the direct fallback, as is a bare
  iframe pasted with no script at all.

  Framing is detected from the window, not from `?embed=1`, so an iframe pasted
  without the flag is fixed too. Unframed forms are untouched: one
  `window.location.href`, and nothing posted to anyone.

- bbf5cdf: A question screen keeps its Continue button on screen. A long option list (or a
  screen of several questions) scrolls inside the card instead of pushing the
  button below the fold; the Build canvas shows the same cap. The editor gets a
  Results link that opens the form's responses.

  Notification emails wear the dForms brand: an accent bar, the wordmark (served
  from `PUBLIC_APP_URL`, with the name as type when there is none), a bordered
  card, a ruled answers table and real links. The message now names its language,
  so the transactional service's footer matches the body, and the page's side
  padding sits on `<body>`, which also insets that footer.

  Both submission emails end with a green "Create your form, free" button (in the
  email's language) when the deployment has the growth loop on, the same rule as
  the "Made with" badge. The API now reads `NEXT_PUBLIC_SIGNUP_URL`,
  `NEXT_PUBLIC_LANDING_URL` and `NEXT_PUBLIC_HIDE_BADGE` too; the links carry
  `utm_medium=email-receipt` or `email-notice`.

- a6ae6f7: Groundwork for a HighLevel destination. Nothing can connect or deliver to HighLevel yet, and no screen offers it.

  - `@quill/types`: a `gohighlevel` destination type with its schema (mappings to a standard contact field or to a custom field by id, key and type; UTMs, score and submitted date to custom fields; `dayTimezone`, `staticFields`, `tags`, `source`, `drafts`, `events`), the standard field catalog, the custom field types, which ones each kind of mapping may target (`goHighLevelSlotAccepts`), and the shapes the connect and fields routes and the adapter will use. At most one per form, through `extraOnePerFormDestination`, which also carries the HubSpot and Salesforce rules with their messages unchanged.
  - `@quill/types`: `destinationFiresForPhase` reads an explicit `events` on HubSpot and Salesforce destinations too. Without one, HubSpot still fires on both phases and Salesforce on complete only, so every stored config behaves as before. A HighLevel destination without `events` fires on complete only. Google Sheets stays complete only.
  - `@quill/db`: `gohighlevel` is an integration provider and an outbox kind.
  - `@quill/destinations`: the factory turns a `gohighlevel` delivery into a named no-op until the adapter exists.
  - `@quill/mcp`: the form config JSON Schema (the guide's `config_schema` and the skill's `form-config.schema.json`) leaves out the HighLevel destination and the `events` of HubSpot and Salesforce destinations, which the editor has no control for yet. A refusal for a provider no deployment can connect yet gets its own hint instead of the one that sends the user to whoever runs the deployment.
  - `@quill/shared`: reserved HighLevel copy in English and Spanish: the provider name, the connection errors and the delivery history reasons.

- d6427bf: Agents can configure a HighLevel destination through the MCP.

  - `@quill/mcp`: `list_integrations` lists HighLevel with the connected sub-account (`label`, `locationId`, last 4 of the token), names it in `not_connected` when it is not, adds `rejected` (connected, but the provider stopped accepting the credential: HighLevel after a 401 or 403) and `integrations_url`, the dashboard page where an owner or admin connects it by pasting a Private Integration token. No tool connects it.
  - `@quill/mcp`: new tool `list_gohighlevel_fields`: the standard contact fields and the sub-account's mappable custom fields (`id`, `key`, `name`, `dataType`, `options`), with `refresh` to skip the 5-minute copy, and `enabled: false` with `reason` (`not_connected`, `rejected`), a sentence and the dashboard page when it cannot list them.
  - `@quill/mcp`: `set_destinations` and `create_form` describe the HighLevel destination (standard and custom targets, tags, source, UTMs to text fields, the score to a number field, the submitted date to a date field, no fixed value on email or phone, `events` with partials off by default), and the guide's `config_schema` and the skill's `form-config.schema.json` publish its variant. A HighLevel refusal for a workspace that has not connected it carries the usual hint: hand the user the page, then send the call again.
  - `@quill/shared`: the API reference documents `GET /v1/integrations/gohighlevel/fields`, in English and Spanish, and the MCP tool catalog names the new tool.

- 7867595: Staff search never offers a workspace the identity service no longer has. `searchProjectedAccounts` leaves out accounts whose id is not an upstream workspace (`local:`, `dev:`, or a parked `legacy:` one), and `projectMemberships` takes `gone` on an inactive membership: the workspace itself no longer exists upstream, so the person's staff access grant there is disabled too, only on an account the projection confirmed (`synced_at`). The catalogs gain the switcher's estate entry errors (`enterErrorNotFound`, `enterErrorMembershipNotActive`, `enterErrorForbidden`, `enterErrorFailed`), `manageErrorWorkspaceGone`, and Dapti's `unavailableWorkspace` ("Dapti is not available in this workspace").
- 036d5fd: Build and maintain the HubSpot mirror form when the integration is saved.

  `hubspotDestinationSchema.settings` gains two more optional fields beside
  `formGuid`: `formActivity`, the author's switch, and `formSignature`, what the
  mirror was last built from.

  They are separate on purpose. Turning the switch off STOPS posting; it does not
  delete the form, whose past submissions are activities on real contacts —
  deleting it to represent "off" would erase history nobody asked to lose, and
  turning it back on reuses the same form rather than orphaning them. The
  signature exists because the Connect tab autosaves: without it, every keystroke
  would rebuild a form in the customer's portal. It covers the mapped properties
  AND the form's name, since the name is what labels the activity, and a renamed
  form whose mirror still carries the old title is the confusion this feature
  exists to remove.

  Adds `admin.integrations.formActivity*` to the message catalog in both locales,
  including the line shown when HubSpot refuses — a missing scope has to say so
  where the author turned the switch on, not in a log.

- c3a3154: Member roles are fully editable from this product when the identity service is
  behind a workspace, and removal follows its rule.

  - Demoting an admin to member now works: the identity service replaces a
    membership's role, so "make them a member" assigns its `workspace_editor`
    system role (what the Dapta app's role dialog does when a non-admin role is
    picked). Promotion assigns `workspace_admin` as before. Both are resolved BY
    NAME from the upstream role catalog (`GET /role`, cached 5 min) because the
    ids differ per environment. Inviting as member sends the editor role too, so
    what the invitee lands with is what the inviter picked, in both apps.
  - `workspace_owner` upstream reads as `admin` here (alongside `workspace_admin`).
  - Making someone an owner (or un-owning them) is a 409: ownership is a
    membership TYPE upstream, not a role, and nothing this product calls transfers it.
  - Removing a member is OWNER-only, the identity service's rule, on the local
    path too so a fork and an identity-backed deployment agree. Admins still
    invite, promote, demote, disable, and may retract an invitation that has not
    been accepted (an `invited` row is not a membership yet).
  - `listWorkspacesForIdentity` rows carry `memberCount` (active members), for
    the workspace cards in Account settings.
  - The web API client takes a per-call `{ workspace }` override so a workspace can
    be managed by id without switching into it; a 403 on an override never resets
    the cookie's workspace.

- 7682569: Stop the Connect tab from deleting a form's other webhooks.

  A form may legitimately store several webhooks — only HubSpot is capped at one —
  but the Connect tab's webhook card reads the FIRST and used to be the only one
  the save path wrote back. So on a form with two, any edit made on that tab
  deleted the second: not just an edit to the webhook, but a HubSpot toggle or a
  tracking field, because autosave rewrites the whole `destinations` array. It
  happened silently and could not be noticed, since the deleted webhook was never
  rendered on that screen.

  The save path now carries every webhook the card does not edit, verbatim and in
  its stored order, on all three of its branches — including the one where clearing
  the URL removes the first webhook, which must not take its siblings with it. They
  sit beside the edited one rather than at the end, because a destination's index
  in that array is part of its delivery idempotency key.

  The card says so too, in the slot that survives the card being switched off — the
  state where it matters most, since flipping that switch is itself an edit. Unlike
  the HubSpot notice it sits next to, this one reports something kept rather than
  something about to be lost, and points at the account's Integrations page, where
  all of a form's webhooks are now listed.

  Not fixed here: the card still edits only the first webhook. Making it manage
  several means add/remove controls and a test-delivery endpoint that can be told
  which webhook to ping — a change to the API contract, not to this screen.

  Adds `admin.integrations.carriedWebhooks*` to the message catalog in both locales.

- 476e9f3: MCP tools tell the truth about integrations that cannot deliver.

  - `set_destinations` reports `warnings`: every enabled entry that was saved but delivers nothing yet, because its provider is not connected or a spreadsheet entry has no sheet or no headed column. A refusal with `INTEGRATION_NOT_CONNECTED` carries the dForms integrations page, since connecting Google or Salesforce only happens in a browser. Its description now covers Google Sheets and Salesforce, with the Salesforce destination shape.
  - `create_form` is held to the same rule for the destinations in its config, and reports a spreadsheet destination with no sheet yet in `warnings`.
  - `list_integrations` names all four providers (HubSpot, Calendly, Google Sheets, Salesforce), lists the ones not connected and the ones the deployment cannot connect (`unavailable`, reported there only, never as connected or not connected), and says whether the deployment has dCal.
  - New `list_event_types` tool with a `provider` of `calendly` or `dcal`. Calendly event types are listed as before. dCal event types need a signed-in Dapta session, which no MCP credential carries, so `dcal` answers with that reason and the editor as the place to pick the event. `list_calendly_event_types` keeps working unchanged under its first name.
  - The form guide documents `dcal` as a scheduler provider and says new scheduler steps default to it.
  - The API docs describe the new refusal and the `unavailable` and `dcal` fields of `GET /v1/integrations`.

- 5ddb599: The MCP door trims the trailing slashes of an `Origin` (the request header and the `MCP_ALLOWED_ORIGINS` entries) with a linear loop instead of a backtracking regex, so a long run of slashes in a request can no longer stall it. The comparison is unchanged: trimmed, lower case, no trailing slash. `@quill/shared` now exports `trimTrailing` and `trimChar`, and the web app's public API and MCP addresses use `trimTrailing` too. The MCP test harness answers its 500s as plain text, and the MCP page spec reads the rendered text through an HTML parser instead of stripping tags with a regex.
- 1e99da0: MCP copy and contracts catch up with every destination and scheduler.

  - `list_event_types` takes a required `provider` (`calendly` or `dcal`) with no default: new scheduler steps default to dCal while a step with no provider reads as Calendly, so no default fits every caller. A call without it is refused. `list_calendly_event_types` is unchanged.
  - An `INTEGRATION_NOT_CONNECTED` refusal for a provider the deployment cannot connect at all (Google Sheets without a Google OAuth client) gets its own hint, on `set_destinations` and `create_form`: there is no page to hand over and no retry, so the destination is left out or switched off until whoever runs the deployment sets it up.
  - Descriptions that listed only webhooks and HubSpot (`get_form`, `update_form`) now name Google Sheets and Salesforce too, and the `INVALID_API_KEY` hint no longer sends the user to a dashboard screen for API keys that is gone.
  - The Tools page names Google Sheets, Salesforce and dCal in the integrations group, `list_integrations`, `set_destinations` and `list_event_types`, in English and Spanish.

- d956ad6: Follow-ups to the MCP QA fixes, from their review.

  - `update_form` no longer says a problem the form already had "is saved as it
    was" when the save changes it. A repeated option value, step key or outcome
    id is renamed, a rule to a missing step (or to the step itself) is removed
    and an unknown field is dropped: each warning now names that exact change
    (for example, the option value saved as `otro_2`) and points at
    `discard_draft`. Only what the API stores untouched still reads "saved as it
    was".
  - `get_form_analytics` counts the days of a range the way the API does (local
    days in the range's time zone), so `daily_truncated` is true whenever the
    daily series was cut, also for epoch-ms bounds.
  - `get_form_analytics` tells apart more submissions than starts (responses
    created through the API) from more starts than views (page views that never
    reached dForms), each with its own warning.
  - The API reference example for `POST /v1/forms/:id/discard-draft` shows
    `updatedAt` after `publishedAt`, as a real discard leaves it.

- 32d67b3: MCP results say the role a call acts with, and whether the person is staff of the deployment.

  - `workspace.access` on every tool result, on `whoami` and on `list_my_workspaces`
    is now the member's own role (`owner`, `admin` or `member`), or `staff`
    through a staff access grant. It used to say `member` for every member, so
    an agent read a workspace owner as a plain member and refused brand kit and
    settings changes the person was allowed to make.
  - Every tool result's `workspace` carries `staff: true` when the person is
    staff of the deployment, through a grant or as a member of their own. The
    summary line names the access too: `In workspace "Acme" (owner): ...`.
  - `list_my_workspaces` adds `can_search` (this connection can search and
    enter any workspace), and its `staff` now says whether the person is staff,
    as `whoami` does: a staff person pinned to one workspace gets `staff: true`
    and `can_search: false`.
  - `McpStaffAccess.pinned`: staff access that reaches one workspace only (the
    in-app assistant) reports `can_search: false` and never offers a search.
  - `McpConnection.isStaff`: a host that pins a staff person to one workspace
    (no `staff` access to other workspaces) can still report them as staff. It
    is reported only; it opens nothing.
  - `@quill/shared`: `admin.chrome.workspaces.current` and `currentStaff`, the
    phone top bar's workspace chip (EN + ES).

- 65f8aa8: Add the `admin.integrations.nameFirstPart` and `nameLastPart` labels (EN and ES), used to name the two answers of a name question in the destination pickers.
- bf97c38: A new option in the builder is called "Opción N" on a form in Spanish and
  "Option N" on one in English. It follows the form's language, whatever the
  editor's; a form with no language set takes the editor's. The stored value is
  `option_N` in both.
- adcca51: The first form built in the onboarding fits the person better. Dapti now knows
  the CRM they use, so the form asks for an email, and the country of their
  phone, so the phone question starts on its dial code. A website corrected in
  the chat is read again, and only one card waits at a time. Text placed straight
  on a background photo uses the form's text color, so it stays readable.
- dfc514f: The owner notice now carries the answers, a working submissions link and a real HTML body.

  Until now the "new submission" email told the owner that someone answered and
  nothing else: the answers were never passed to the template, the
  `{{formLink}}` token had no producer (so the "View submissions" line always
  dropped out and custom templates looked half rendered), and the HTML body was
  a bare `<p>` with `<br/>` separators, which most clients showed as plain text.

  - `summarizeAnswers(config, answers)` in the engine resolves a submission to
    `{label, value}` rows in step order: the question the respondent actually
    saw, option values mapped back to their labels, multi-selects joined with
    commas, bookings as `YYYY-MM-DD HH:mm UTC`, values capped at 2000 characters.
  - New `{{answers}}` token, available in both submission emails and included
    by default in the owner notice only (blank line, the answers, blank line,
    then the link). In text it renders one `Label: value` line per answer; in
    HTML a two-column table with every cell escaped.
  - `{{formLink}}` now points the owner at `PUBLIC_APP_URL/admin/forms/:id/submissions`
    (absent in a bare fork without `PUBLIC_APP_URL`; never on the respondent receipt).
  - Every email is a complete responsive HTML document (doctype, viewport,
    600px card, system font stack, real `</body></html>` so the transactional
    service can splice its footer). Stock and custom bodies follow one rule: a
    line is dropped only when it has tokens and all of them resolved empty, so
    blank spacer lines and sign-offs survive. Runs of blank lines left behind by
    dropped lines collapse to one, and leading or trailing blank lines are
    trimmed.
  - Migration 0019 appends `{{answers}}` to every custom owner-notice body that
    lacks it (account and per-form rows), so templates edited before the token
    existed also get the answers. Idempotent.
  - An owner without an email no longer enqueues a row that fails five times;
    rows already queued with no recipient are skipped once instead of retried.
  - Settings and the Connect tab show an "Answers" variable chip and a permanent
    notice on the owner notice when its body lacks `{{answers}}`; the preview
    sample shows the answers block. The respondent card no longer offers the
    `{{formLink}}` chip, which that email never produces. The chip label reads
    "Submissions link".
  - i18n: `admin.notifications.tokenAnswers`, `answersMissing` (EN + ES).

- 835dd6b: Add `parsePhoneEntry`, which reads a phone entry against the selected country: separators never count, and an entry that names its own country code (`+57 314 544 3322`, `0057 ...`) is split at the code instead of being read as national digits. A bare code with no `+` is dropped only from a whole new number (typed into an empty box, pasted or autofilled over the old one), never from a keystroke added to the number on screen, so a full Brazilian number whose area code is 55 survives a stray digit. Also adds `PHONE_NSN_MAX` and the `phoneMinDigitsCapped` editor string.
- 09ff2e1: Text for the card that opens the form from the chat on a phone ("View my form").
- b9de331: Playbooks: the nine playbooks now place their animations and images inline
  (41 `anim` and `img` markers), and the catalog build reads comments more
  strictly.

  - `pnpm --filter @quill/shared playbooks` reads what follows the close of a
    multi-line HTML comment with the same rules as a whole line (a marker there
    must be valid, a comment opened there must close), and refuses a comment
    that wraps the `<!-- muro -->` line.
  - `playbookOutline` leaves out the `## ` headings inside an HTML comment, on
    one line or several, as the reader does.

- fb735cd: A Product Hunt review row in the left menu, under "Remove badge", on Dapta's own builds only (forks never show it). Two lines, "Like dForms?" over "Review on Product Hunt" ("¿Te gusta dForms?" over "Reseña en Product Hunt"), with the Product Hunt mark and a light orange tint; the full sentence is its tooltip, and the collapsed rail shows the mark alone. It opens `PRODUCT_HUNT_REVIEW_URL` in a new tab and records `product_hunt_review_clicked`.
- 883ebd2: A completed response is now checked against the form it answers.

  `validateSubmission(config, answers)` walks the path the answers actually took
  (`answeredPath`: skip logic, forward jumps, cut at the first terminal step) and
  runs `validateAnswerCode` on every step on it, the same check the renderers run
  on each button. The API calls it on every complete, so an option the question
  does not have or a missing required answer is refused with `INVALID_ANSWERS`
  instead of being stored with an outcome. Steps off the path, hidden steps, URL
  prefills nobody saw and UTMs are never read, and partial saves are not checked.

  `renderer.errors.invalid_answers` is the respondent's copy for that refusal, in
  English and Spanish. `recordSettledDelivery` also records a `skipped` delivery,
  which the owner notice now uses when it has nobody to address.

- f689309: Add the `admin.publish.saveFirst` message (EN + ES): shown when Publish could not land the pending autosave, so nothing was published.
- b20f134: The referral banner's long copy at 0 referrals ends with an exclamation: "for free!" in English,
  "¡gratis!" in Spanish.
- 3bc0d8e: Referral program: a livelier dialog and a glowing empty bar. At 0 of 5 the bar's dot glows dForms green with a pulsing halo and a faint green shimmer runs down the track to the flag; the track is a faint green road at every count, and 1 to 4 keep the fire colours. The dialog wears the banner's green laser beam (one shared class, now with two heads half a lap apart, in the banner too), a green glow behind its header, green step numbers, a fire ring pulsing round the mini form's badge, a green "Copy link" and brand-tinted shares (WhatsApp green, email in the app's primary, X neutral). The badge replica is a soft green chip wherever it shows (banner, dialog, badge switch, celebration). On a phone the link field keeps its 44 px height. The left-menu entry is now "Remove badge" / "Quitar sello" with the banner's race flag as its icon, read as "Remove badge, 0 of 5 referrals". All new motion stops under reduced motion.
- 3795497: Referral program: the top banner. `GET /v1/me` carries `referral.bannerVisible`: true while the campaign runs, the person is below the goal and holds no referral unlock, the workspace has no fresh paid Dapta AI verdict, and the person has not closed the banner in the last 7 days. `POST /v1/me/referral/banner/dismiss` closes it for the person, in every workspace, for 7 days (session only; API keys are refused). The dashboard draws a 48 px strip at the top of the main area (not in the form builder): the badge itself, crossed out by a fire line as the count grows, a "?" popover that shows where the badge appears, a flowing bar to a race flag, and Copy link, Share and close. CSS-only motion, off under reduced motion; container-query layout down to 320 px. New web event `referral_banner_dismissed`; `referral_link_copied` and `referral_link_shared` now carry `surface` (`menu` or `banner`). The Spanish share dialog names the badge «Hecho con dForms».
- 1d871cf: Referral program: live moments in the dashboard. A toast when the person's referral count went up since the last count they saw in this browser ("Someone joined with your link. 3 to go"), and a one-time celebration when they reach the goal: the badge pill burns away under the fire line, with sparks and the race flag, a link to the badge setting and Close (still under reduced motion). The last state seen is kept per person in localStorage; the first sight only remembers it, so nothing shows for referrals or an unlock that came before. The count is read again on window focus and when the tab comes back, never on a timer. Events `referral_toast_shown {count}` and `referral_celebration_shown`. Mounted in the admin shell on every page, the form builder included; nothing renders while the program is off.
- e7aa7f6: Copy for a required Salesforce Lead field that nothing fills.
- e23e13a: Scheduler step: pick from the list, or paste the event's link.

  The event-type picker lists what the connected Calendly user owns or hosts,
  and nothing else. A team round robin that user is not a host of never
  appeared, and a workspace with no connection had no list at all. Two changes:

  - The picker's last option is "Other event: paste its link". It takes the
    event page link, that link with Calendly's own query on it, or the whole
    inline-embed snippet; all three store the same url the picker would have.
    A link to an event the list already has picks that event instead. Without a
    connection the panel keeps its connect prompt and adds "Or paste the event
    link instead". Autofill stays at name and email for a linked event, and the
    hint says why.
  - The picker now says whose list it is ("Showing the event types {email}
    owns or hosts"), and the Calendly card in Integrations says the same.
    Connecting or disconnecting a token drops the cached list at once, so a
    re-connect as another user shows that user's events immediately instead of
    after five minutes. Same for HubSpot's property list.

  i18n: `admin.editor.settings.schedulerScopedTo`, `schedulerOtherEvent`,
  `schedulerLink*`, `schedulerMapLinkHint`; `admin.integrations.calendlyScopeNote`
  (EN + ES).

- 1438b3d: Scheduler step: the event-type list loads on the first try, and looks like it is loading.

  A scheduler step added from the question gallery sat on "Loading event
  types…" until the author left the step and came back, or reloaded. The list
  was fetched through a server action from the panel's mount effect, and on
  that one path the call never left the browser. The list now comes over a
  same-origin GET (`/admin/integrations/calendly/event-types`), which also
  keeps a read from queueing behind autosaves. A request that fails or hangs
  shows "Could not load your event types" with Try again, and the paste-a-link
  option stays reachable.

  While it loads, the panel shows a skeleton in the picker's own shape instead
  of a line of text, with the loading text kept for screen readers.

  i18n: `admin.editor.settings.schedulerListError`, `schedulerRetry` (EN + ES).

- 339e6d8: i18n: `admin.chrome.workspaces.searchClear` and `admin.account.workspaces.searchClear` (EN + ES), the label of the clear button in the workspace switcher search and the workspace cards search.
- 7d47477: Trim trailing slashes and anchor dashes with a linear loop instead of a backtracking regex, so a long run of the same character can never stall the API reference or the form links.
- 92a5de1: New catalog strings, in English and Spanish, for the Google Sheets card's attached state: where responses go, the "Open sheet" button, "Change sheet" and the confirmation asked before another spreadsheet replaces the attached one.
- 245cb9d: A slider nobody touched has no value. The form used to send the number its
  handle starts on, a 0 most of the time, as if the person had chosen it. Now it
  shows a prompt until it is moved, tapped or set with the keyboard, a required
  one asks for an answer, and a 0 chosen on purpose is still saved.
- 98b9031: Staff access grants never replace a membership and never hold a working API key.

  - `grantStaffAccess` only mints or reuses a grant row. A member row of the person that is not a grant (active, invited, or disabled by the workspace owner) is left untouched and the call throws the new `StaffGrantRefused` (`code: 'MEMBERSHIP_NOT_ACTIVE'`). A pending invitation by email is no longer adopted as the grant; it stays a member invite.
  - `pickHomeAccount` takes `{ includeGrants: false }` to never land on a grant row.
  - `findApiKeyPrincipal` returns the member's `accessGrant`; `listApiKeys` leaves out keys whose member is a grant row; a grant that becomes a real membership in `projectMemberships` has its API keys revoked.
  - New catalog keys: `admin.developers.keys.staffAccess` and `admin.settings.manageErrorMembershipNotActive`, in English and Spanish.

- 6f8004c: API keys a staff access grant holds are a workspace's keys like any other.

  - `listApiKeys` lists keys whose member is a staff access grant row, with the new `createdBy.staff: true`.
  - A grant that becomes a real membership in `projectMemberships` keeps its API keys: they become that member's keys, with the member's role.
  - `findApiKeyPrincipal`'s `accessGrant` is informational now: a grant's key authenticates.
  - New catalog key `admin.developers.keys.createdByStaff`; `admin.developers.keys.staffAccess` now explains what a key created through staff access is, in English and Spanish.

- 59054fe: Staff requests stop crawling, and the staff search finds workspaces by what staff actually hold.

  - A staff person's workspace refresh no longer pages through the whole estate (to a staff token the unscoped upstream search answers with every workspace there is; reading thousands of rows on every TTL and every switcher open made each request take 10 to 50 seconds). It now reads the workspaces of their own upstream account (the search scoped with `accountId`) plus, in parallel, every workspace this database already knows them in, so revoked memberships are still disabled and a grant whose workspace now names them still becomes the real membership. A membership in someone else's account that was never projected is found when they enter it from the estate search, which projects that one workspace directly.
  - The staff search also matches the accounts this database already projected by workspace name, member email or form name (the identity service only knows names, and staff usually hold a form link or the customer's address). Such rows say why they matched (the email, or "Form: name"), in the switcher and on the Account settings cards.

- 4c64373: i18n: labels for the submissions response panel and the full-screen sheet (EN + ES): `viewResponse`, `responseTitle`, `prevResponse`, `nextResponse`, `closeResponse`, `responsePosition`, `answersTitle`, `detailsTitle`, `noAnswer`, `colStarted`, `responseId`, `utmTitle`, `answeredCount`, `sheetOpen`, `sheetClose`, `colResponse`, `colActions` and `scoreValue` under `admin.submissions`.
- 5b33838: i18n: labels for the submissions table tools (EN + ES) under `admin.submissions`: `pageSize`, `selectResponse`, `selectPage`, `selectedCount`, `selectedCountOne`, `exportSelected`, `clearSelection`, `bulkDeleteTitle`, `bulkDeleteTitleOne`, `bulkDeleteBody`, `bulkDeleteFailed` and `resizeColumn`.
- db072e3: The onboarding tour's last step no longer says nothing is live until you publish.

  A form answers at its link from the moment it is created; what waits for a publish are the edits. The step now reads "Your edits are saved as a draft. They go live on your form's link when you publish.", in English and Spanish, which also agrees with the "Published" state shown on the control it points at.

- 7fe4744: Dashboard fixes from the August 2026 UI review: every button shows a pointer
  cursor again (Tailwind v4 had dropped it), Home's shareable link is the member's
  public page and only while it is published, long outcome labels no longer spill
  over the score bar, and a workspace card opens Manage from anywhere on the card.
