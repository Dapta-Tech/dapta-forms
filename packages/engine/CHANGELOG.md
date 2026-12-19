# @quill/engine

## 0.1.0

### Minor Changes

- 310f098: Give the question panel a hierarchy, and surface the URL prefill nobody could
  find.

  The panel was seventeen sections in one flat scroll, all weighted the same, so
  the two controls an author touches constantly sat beside the one that renames an
  answer key and cascades through every condition, goto, variant and CRM mapping.
  Conditional visibility, dynamic question, behaviour flags, the field key and
  per-question scoring now live in a collapsed **Advanced settings** group.

  **Skip-logic stays out of it.** Forward rules (`goto`) are the reason someone
  picks this over a plain form builder; burying them would hide the product's own
  argument. Show/hide conditions moved in, per the same judgement applied the other
  way: they are declarative and rarely revisited once set.

  **The badges are load-bearing, not decoration.** A collapsed group that hid a
  question being conditional, terminal or hidden would be strictly worse than the
  flat list it replaces — the author would see a clean question and have no idea it
  behaves differently. The header names what is configured inside, in the same
  vocabulary the left spine already uses, and the group opens on its own when
  anything is set.

  **URL prefill existed and was invisible.** `capturePrefill` already seeds any
  declared field key from the query string, visible questions included — the
  runtime has done this all along. What never existed was any way to learn that the
  parameter _is_ the field key. The new row states it and shows a copyable example
  built from the question's own type and options, so a choice question does not
  demonstrate itself with an email address. A `name` step shows both of its
  subfield parameters, because showing one would be wrong. A key beginning `utm_`
  gets a warning instead of an example: those are captured separately as campaign
  data, so prefill silently does nothing for them.

  **New: a default answer.** `defaultValue` on a step, seeded by `captureDefaults`
  in both renderers with the precedence `default < URL < what the person types`. A
  campaign link carrying `?email=` has to beat a default the author set months
  earlier, or the link would quietly do nothing. `name` and `scheduler` steps take
  none — one writes two subfields, the other's answer is a booking.

  The per-question HubSpot mapping leaves the panel. The Connect tab already
  carries the full mapping with auto-map, custom rows and value maps; two places to
  set the same thing is how they drift apart.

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

- b612c96: A new scheduler step is a dCal scheduler. It is Dapta's own, it needs no
  credential to connect, and the respondent never retypes what the form already
  asked; Calendly stays one pick away in the panel.

  `createEmptyStep` writes the provider EXPLICITLY, and every reader still
  resolves an absent one to Calendly. That split is the whole of the back-compat
  story: a scheduler authored before dCal existed carries no provider, and reading
  the absent value as dCal would silently repoint all of them at a booking page
  that is not theirs.

- 531f8d9: Add dCal as a third scheduling provider, beside Calendly and HubSpot Meetings.
  `bookingProvider` and `formSchedulerSchema.provider` accept `dcal`, and the
  public booking callback gains an optional `bookingUid`: dCal names a booking
  rather than addressing it, and `eventUri` is validated as a URL and fetched as
  one by the HubSpot booking sync, so a uid could not share that field.

  dCal needs no connected credential. It projects the same identity service this
  app does, so the author's own session is what lists their event types, and the
  page it embeds is a plain URL.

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

- e50736f: A form's public link can be renamed, and the old link keeps working.

  The third segment of a form's URL (`/{accountCode}/{handle}/{slug}`) was
  written once, derived from the form's name at creation, with nothing in the
  product to change it. It is editable now, from a pencil beside Copy link in the
  builder's topbar: the one place that already shows the URL is where people go to
  change it.

  Renaming does not break what is already published. The previous slug is retired
  into a new `form_alias` ledger rather than dropped, so a QR code on a printed
  flyer, a campaign email already sent, an iframe embedded on someone else's site
  and a CRM property holding the old URL all keep resolving. The public page then
  sends the visitor on to the canonical URL, forwarding the query string untouched
  so campaign parameters, `?embed=1` and `?step=N` survive the hop.

  That redirect resolves in the browser rather than as a redirect status: Next 16
  has already begun streaming by the time the page resolves the form, so the
  response is a 200 carrying a client-side redirect. Alongside it the page emits
  `<link rel="canonical">` naming the current URL, which is what a crawler, a link
  checker or a social unfurler reads. A retired slug therefore still points
  everything at one address, but non-browser clients learn it from the tag, not
  from a status code.

  Details worth knowing:

  - `PUT /v1/forms/{id}/slug` is the new endpoint. 409 `SLUG_TAKEN` when another
    form in the account holds the slug (as its current one OR as one it retired),
    409 `SLUG_INVALID` on shape. Any member of the account may call it, the same
    gate as editing the form.
  - A `slug` sent to `PUT /v1/forms/{id}` now renames through the same path, so
    the field that predates this feature retires the old value too instead of
    silently discarding it. Its own contract is unchanged: it still slugifies what
    it is given rather than rejecting it, and it now applies before the rest of
    the request so a refused slug leaves the form untouched.
  - New form slugs skip values another form retired. Handing one out would let a
    new form quietly inherit somebody else's already-published traffic.
  - Member public pages list forms by slug (`profile.formSlugs`). They now match a
    form's retired slugs too, so a rename cannot drop a form off a page that
    listed it, and pages saved before this heal themselves.
  - Deleting a form releases the slugs it retired.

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

- 0a83bde: `[name]` is the respondent's full name, and redirect URLs take placeholders.

  - `@quill/engine`: `interpolate` reads `[name]` as `firstname` and `lastname` joined by one space (no stray space when one is missing). An answer stored under `name` itself still wins, so a form whose own step is keyed `name` reads exactly as before. New `fullNameToken`, `tokenText`, `respondentFullName` and `interpolateUrl`, which fills `[key]` tokens in a redirect URL with each value percent-encoded. `resolveEnding` takes the answers as an optional third argument and then returns the redirect URL filled in. New `stripUrlTokens` and `redirectUrlFor`: with `{ embedded: true }` (a fourth argument to `resolveEnding`) every query parameter that carries a token is dropped whole, so an embedded form's redirect never holds an answer.
  - `@quill/notifications`: a `{{respondentName}}` token for both submission emails (subject, text and HTML body), the full name by the same rule. Absent when the form asked for no name, so a line that only carries it is dropped like any other empty token.
  - `@quill/shared`: the token's label in English and Spanish, the redirect URL hints mention placeholders and that an embedded form does not send them, and the API reference lists `respondentName` among the notification tokens.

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

- de8df64: Add `config.logicLayout` — builder-only node positions for the Logic canvas,
  keyed by step key.

  Additive and optional, so every existing config keeps parsing and every
  published form renders identically. The engine and both renderers ignore it
  entirely: nothing about how a form RUNS may depend on where its author dragged a
  box. An absent entry is the normal case — the canvas lays itself out from step
  order, and a stored position is only ever an override of that.

  Because the key is a step key it is a POINTER, and both places that move
  pointers now move it too: `renameStepKey` carries a position across a rename,
  and `normalizeConfig` remaps it through the same rename map as `goto[].target`
  and prunes entries whose step is gone. Without that a rename or a delete would
  leave a node pinned to coordinates its step no longer occupies — the exact kind
  of stale lie the canvas exists to remove. Coordinates are validated `.finite()`
  so a NaN can never reach the config and fail the whole form's autosave.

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

- 0124b1c: Map a booking's own fields from the question panel. A scheduler step answers with
  a booking — the meeting time under its own key, the invitee's name and phone under
  theirs — but the builder offered one unlabelled "Map to" picker that bound only
  the first of those and never said which. `bookingFieldsFor` names the whole set so
  the question panel and the Connect screen read one list.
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

- 2c41cb0: Webhook payloads now carry a permanent link to every uploaded file.

  Until now a file answer reached a webhook as `{ key, name, size, mime }`, and the
  key points into a private bucket the receiver cannot read, so the file could only
  be opened from the dashboard. Every file answer in the webhook `data` now also has
  a `url`, in both the partial and the complete delivery. The change is additive:
  `key`, `name`, `size` and `mime` are exactly as before.

  The link lives on the deployment's public web address (`PUBLIC_APP_URL`), as
  `/file/<token>`, and opens without signing in. PDFs and images open in the
  browser; every other file downloads under its original name. Which of the two
  is decided by the file extension, never by the type the browser declared at
  upload. Each click is redirected to a fresh signed URL that lives a few minutes,
  so the bucket stays private and nothing long-lived is ever stored.

  The link does not expire. It stops working when the submission is deleted, or
  when the signing key changes, which revokes every link already sent at once.
  Treat it as a secret: whoever holds it can open the file.

  - `@quill/destinations`: `DestinationContext` gains an optional `fileLinks` map
    (step key to link). Only the webhook adapter reads it, adding each link as
    `url` on the matching answer; `data` itself is never modified, so the stored
    submission and the HubSpot destination see the answers exactly as before.
  - `@quill/config`: new optional `FILE_LINK_SECRET`. Unset, the signing key is
    derived from `FORMS_ENCRYPTION_KEY`, so a deployment that already has that key
    needs no new configuration. With neither set, or with `PUBLIC_APP_URL` empty,
    payloads carry no `url` and the link route answers 404; nothing else changes.
  - `@quill/engine`: `file` and `files` are reserved public slugs, so no account
    can claim a code that the link route would shadow.
  - `@quill/db`: `getSubmissionAnswersUnscoped`, the answers of one submission by
    id, for the link route only (its signed token is the authorization).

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

- 1bfeaa1: A form can forward the visitor's UTM parameters to its redirect (#310).

  **Config.** The form-level `ending` takes an optional `forwardUtm` boolean. Absent or `false` changes nothing, so every stored config keeps behaving as before.

  **Engine.** `appendUtm(url, utm)` appends the `utm_*` entries of `utm` to a URL. It ignores every other key, never overwrites a `utm_*` key the owner already wrote (compared case-insensitively), keeps the existing query bytes and the `#hash`, and returns the URL unchanged when there is nothing to append or it does not parse. `forwardedUtm(config, utm)` hands the UTMs through only when `ending.forwardUtm` is on. `resolveEnding` takes a `utm` option and `redirectUrlFor` an optional `utm` argument; both append the UTMs after the `[key]` tokens are filled or stripped.

  **Renderers.** With `forwardUtm` on, both layouts append the same UTMs the submission carried (the form's own, else the landing's) to every redirect: the ending's, an outcome's own `redirectUrl`, and the redirect after a booking, immediate or delayed. The UTMs are forwarded on an embedded form too, because they are campaign data, not answers. The `http(s)` check still runs on the final URL.

  **Editor.** The ending panel shows a "Forward UTM parameters" switch as soon as the form or any score range has a redirect. The redirect hints, in the ending panel and the outcomes dialog, now warn that an answer such as an email placed in the URL ends up in the destination site's browser history and server logs. English and Spanish.

  **Agent docs.** The API skill and the MCP guide document `ending.forwardUtm` and the same privacy warning.

- 9779aac: Score-sourced visibility conditions: a show/hide rule can reference the reserved
  `@score` source (the running score over the steps before the one being decided),
  offered in the builder as "Score so far" with numeric operators. Adds the public
  form title (`config.title`, additive) resolved everywhere through the new
  `publicTitle()` helper, surfaces it in the profile listing, and corrects the
  destination port's idempotency-key documentation.
- 59a4a66: Screens: several questions on one slides screen.

  An optional `screenGroup` on each step puts consecutive steps that share it on
  one screen of the slides layout, with one button. Absent, which every stored
  config is, means a screen of its own, so every form saved before this renders
  and walks exactly as it did. Logic keys, scoring, CSV, the Summary tab, emails,
  webhook and CRM mapping and the analytics API keep working per question.

  - `@quill/types`: `formStepSchema.screenGroup` (additive, 1 to 64 characters).
    The API must know it before or together with the web: a schema without it
    strips the field on save and the author silently loses their screens.
  - `@quill/engine`: one definition of a screen, shared by the renderer, the
    builder and the server score. `authoredScreens` and `screenIds` (a run of two
    or more consecutive steps with the same id; `reveal`, `scheduler` and `file`
    always stand alone, hidden steps are transparent, a run of one means nothing,
    the same id in two separate runs makes two screens, and the one-page layout
    ignores every id), `runtimeScreens`, `screensActive`, `canShareScreen`,
    `SOLO_SCREEN_TYPES` and `MAX_SCREEN_SIZE` (10, the builder's cap; the engine
    does not cap). A jump from a question on a screen now runs when the
    respondent leaves the screen, so the whole screen is still shown and scored
    and the first rule from the top that goes somewhere wins (one that goes
    nowhere is ignored, as it always was); a target inside a screen, even one
    logic hides, lands on its first visible question. `normalizeScreenGroups` (also run
    by `normalizeConfig`) keeps ids only where they make a screen and returns the
    same array when nothing changes, and `setScreenBoundary` joins or splits the
    boundary above a question. A legacy reveal after a question on a screen
    becomes a step after the whole screen.

- 0b8b150: `isFilterableChoiceStep(step)` tells which steps the submissions table filters
  by: single and multiple choice, and dropdown. `summarizeFacets(steps, counts)`
  turns the database's `FacetCounts` into what the header filters offer: the
  total, how many are completed and partial, and per choice step each option
  with its count and percent, in the form's option order (then any stored value
  an option no longer carries, most picked first).
- 504224b: `summarizeSubmissions(steps, rows)` builds the submissions Summary: one entry
  per answering step, in form order, with how many responses answered it. Choice
  and dropdown steps count each option (labels resolved from the stored values,
  most chosen first, unchosen options at zero, a multi-select counted per option
  so its percentages can add past 100); a slider gets its average and a
  distribution (one bar per value, or ten ranges when there are more than ten
  values); text, name, email, phone and URL steps list their latest answers with
  who answered and when; file and booking steps count how many answered.
  `summaryAnswer`, `summaryRespondent`, `summaryAnswerFields` and
  `isTextSummaryStep` serve the per-question answer search.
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

### Patch Changes

- 36a183e: A form's background image is https only. The config schema upgrades an `http://` background image to `https://` instead of refusing it, so a form saved before the rule keeps validating, and `resolveDesign` applies the same upgrade (`upgradeHttpImageUrl`) so the public form, the builder preview, the Dapti publish preview and the og image all show the image over https. The builder says when a typed http link will be used as https, and the MCP guide describes the field as https only. The `logo`, option icon and `ogImage` fields keep their current rules.
- 2769426: A required question answered with only spaces is now refused as missing, on the form and on submit, the same way a name question already was. An optional question left blank is unchanged.
- 2364cd1: A checkbox with no text no longer shows its internal key: its description becomes the box text, or a localized "I agree" when it has neither. Adds `checkboxText` and the `renderer.checkboxDefault` message.
- 919dbdb: A dCal scheduler no longer counts as a form's email source. Calendly's invitee
  is fetched back after a booking; dCal's is not, and its booked message carries
  no address on purpose, so a form whose only contact source was a dCal scheduler
  reported its CRM contact key as covered while every lead failed to sync with
  "no respondent email resolvable". It now reports no source at all, which is
  what sends the author to add an email question. Making dCal the default is what
  turned this from an opt-in path into the common one.
- d58e464: Scoring rejects an array answer where the form asks for one choice.

  A choice step that is not multi-select used to score every element of an array
  answer, and a repeated token was counted once per occurrence, so a crafted or
  replayed answer could inflate the total and land the respondent in a higher
  outcome bucket. `validateAnswer` now refuses an array on a single-choice step
  and refuses repeated tokens on any choice step, and `optionPoints` returns zero
  for that shape and dedupes tokens before summing. Stored configs are untouched;
  a recomputed score for an affected submission can move down.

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

- 88795e5: `validateSubmission` names the missing sub-field of a name step (`firstname`, `lastname`) and lists its fields, instead of the step's own key, which a name step never stores under.
- bfb3d2c: Submissions table and CSV: the Name question shows the answer.

  A `name` step stores its answer as flat `firstname`/`lastname` entries and
  never under its own key. The submissions table and the CSV export read every
  column as `data[step.key]`, so the Name column was blank for every form with a
  name question, since the first release, on every account. The notification
  email was never affected: it already joined the sub-fields.

  The engine now exposes `nameAnswer(step, answers)` ("First Last", empty when
  unanswered) and the email summary, the table cell (and its hover title) and the
  CSV column all read through it. No data changes: existing rows already carry
  the sub-fields, so old submissions show their names right away.

- 505df64: `resolveEnding`: the redirect delay now inherits from the form-level ending only
  when the redirect URL itself was inherited. An outcome that brings its own URL
  with no delay of its own resolves to 0 (redirect immediately) — which is what
  the outcomes dialog has always displayed for an untouched field. Previously the
  form-level delay leaked under an outcome-level URL, so the public form held the
  thank-you screen that the editor said it would skip; a delay orphaned by a
  cleared form-level URL leaked the same way.
- 4751222: Add `phoneMinDigitsFor`: a phone step's `phoneMinDigits` is never held above what the answer's country issues. A floor of 12 on a Colombian number (10 national digits) used to reject every real mobile with "Enter a valid phone number"; both validators, on Next and on submit, now cap it at the country's maximum.
- e802b03: Export `stepLabel`, `formatAnswerValue` and `formatAnswerCell` from the answer summary.

  The submissions CSV and the admin submissions table now read answers the way the owner notification email already did: a step is headed by its question (trimmed, falling back to the key), an option prints its label instead of the stored value, a file prints its name, and every value is trimmed. `formatAnswerValue(step, value, { separator, timeZone })` joins a multi-select with `; ` by default and reads a booking in `timeZone` (UTC by default); the email summary keeps its `, ` and UTC. `formatAnswerCell` is the same, except that a boolean prints as a check or nothing, the way the submissions table shows it.

- c50ed94: Forwarded UTMs are stricter: a redirect only receives plain `utm_*` keys (letters, digits and `_` after the prefix, 64 characters at most), at most 10 of them, and none whose value is over 200 characters. The 10 are counted after dropping the keys the owner already wrote into the URL. A bracket key such as `utm_source[]` is no longer appended, so it can no longer win over a `utm_source` the owner wrote into the URL.
- d62a3b5: Reserve `preview` and `onboarding` as public slugs. Both are static routes at
  the root of the web app, so a vanity slug with either name would have been
  shadowed by them.
- b8fcd1c: Adds `stepQuestionText`: a step's question as plain text for admin labels. A checkbox reads its description when its text is empty and shows inline links as their text.
- a8235c6: Managed email notifications now retry transient failures for just over two
  hours with the default five attempts. Retries keep the original idempotency
  key. Permanent refusals appear as skipped in delivery history. Existing failed
  deliveries stay failed.

  A malformed receipt address skips the receipt without changing the submitted
  answers or switching to a different recipient.

- cf9eb95: Let an outcome carry the range it covers, instead of implying it.

  An outcome stored only where it STARTED. Its end was read off whichever
  neighbour started next, so a range was never something an author typed — it was
  something they inferred, from a badge on the far side of the row they were
  editing, showing a number derived from a different row. Widening a range meant
  changing someone else's threshold, and two ranges could quietly claim the same
  score, leaving one of them dead with nothing on screen saying so.

  `formOutcomeSchema` gains an optional integer `maxScore`: the inclusive upper
  bound. Absent means the range runs open-ended upwards, which is exactly how
  every stored range behaved before the field existed. `resolveOutcome` reads the
  STORED bound and never a derived one, so a config carrying no `maxScore` at all
  resolves to the same outcome it always did — pinned by a test, because that is
  the whole back-compat claim. The top range is meant to stay unbounded: something
  has to catch a score above every ceiling.

  Adds three pure helpers to `@quill/engine`, so the several screens that draw a
  range stop each deriving it for themselves:

  - `outcomeRanges` — the span each outcome covers, filling in the implicit end
    for configs written before `maxScore`. Order-independent: the implicit end is
    the smallest start above this one, not "the next array element".
  - `overlappingOutcomes` — indexes whose span collides with an earlier one. Never
    a legitimate state: only one outcome can win a score, so the other is dead.
    Ranges with no explicit bounds tile by construction, so no already-stored form
    starts reporting one.
  - `outcomeGaps` — scores between the ranges that match nothing. A real choice
    (those respondents see the form's own ending), so it is reported and not
    refused. It invents no floor below the lowest range; scores go negative and the
    bottom of the scale is not this function's to guess.

- c465635: Validate every visible question on the last submitted slide before saving
  a completed form or sending a receipt. Later slides remain excluded.
- 916b80a: Answer workspace-wide questions in one call. `list_forms` takes `counts`, a `from`/`to` window, `time_zone` and `sort: "responses"`, and then returns each form's responses (total, completed, partial, the latest one and the counts inside the window), counted in one grouped query, so a model ranks every form at once. `get_form_analytics` and `get_form_summary` also take `form_ids`, a `folder_id` or neither (the whole workspace) and return one row per form with the totals of the group, backed by the new `GET /v1/analytics/forms` and `GET /v1/analytics/forms/summary` routes. Without the new arguments every tool and `GET /v1/forms` answer exactly as before. With one `form_id`, `get_form_analytics` and `get_form_summary` return the same data as before, but their published output schemas now mark the one-form fields (`form_id`, `metrics`, `dropoff`, `total`, `questions`) optional, since a several-forms answer carries `forms` and `totals` instead. The answer summary now reads a question key or option value named like an object member (`toString`, `__proto__`) as plain data.
