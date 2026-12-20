/**
 * @quill/types — the typed contract shared by the API and the web app.
 * Zod schemas are the single source of truth: the API re-validates every
 * request against them, and the web forms derive their client-side validation
 * from the same schema (never trust the client; validate on both sides).
 */
import { z } from 'zod';
import {
  CONDITION_OPS,
  FORM_BACKGROUND_STYLES,
  FORM_BADGE_SIZES,
  FORM_BANNER_SCOPES,
  FORM_BANNER_SIZES,
  FORM_BUTTON_STYLES,
  FORM_CLIENT_LOGO_SCOPES,
  FORM_CONTENT_ALIGNS,
  FORM_CONTENT_WIDTHS,
  FORM_DENSITIES,
  FORM_FIELD_TYPES,
  FORM_FONTS,
  FORM_LAYOUTS,
  FORM_LOGO_POSITIONS,
  FORM_LOGO_SIZES,
  FORM_OPTION_LAYOUTS,
  FORM_PROGRESS_STYLES,
  FORM_RADII,
  FORM_REVEAL_LOADERS,
  FORM_REVEAL_SIZES,
  FORM_STEP_WIDTHS,
  FORM_TRANSITIONS,
  HELPER_FORMATS,
  isImageIcon,
  isSafeHttpUrl,
  isSafeImageUrl,
  upgradeHttpImageUrl,
} from '@quill/engine';
import { submissionVisitSchema, submissionVisitViewSchema } from './submission-visit';
import {
  GOHIGHLEVEL_CUSTOM_FIELD_DATA_TYPES,
  GOHIGHLEVEL_STANDARD_FIELD_KEYS,
  GOHIGHLEVEL_UTM_KEYS,
} from './gohighlevel';

export * from './submission-visit';
export * from './link-page';
export * from './gohighlevel';

/** A URL rendered into `<img src>` — reject script protocols (XSS defense-in-depth). */
const safeImageUrl = z
  .string()
  .max(2048)
  .refine(isSafeImageUrl, { message: 'Image URL protocol not allowed.' });

/**
 * A form's background image: https only, because an http image on the https
 * form page is mixed content. A plain `http:` value is UPGRADED to `https:`,
 * not refused, so a config saved before the rule keeps parsing (invariant #4)
 * and is stored the way browsers already load it. Everything else
 * `safeImageUrl` allows (https, `data:image/`, relative and protocol-relative
 * paths) is kept; script protocols stay refused. Logos, icons and the og
 * image keep `safeImageUrl`.
 */
const httpsBackgroundImageUrl = z
  .string()
  .max(2048)
  .transform(upgradeHttpImageUrl)
  .refine(isSafeImageUrl, { message: 'Image URL protocol not allowed.' });

// --- Identity enums (kept from the platform, portable across SQLite & PG) ----

export const membershipRole = ['member', 'admin', 'owner'] as const;
export type MembershipRole = (typeof membershipRole)[number];

/**
 * Account-level role (on `member`). `owner` administers the whole workspace
 * (+ transfer/delete), `admin` manages members and everyone's resources,
 * `member` is staff scoped to their own resources.
 */
export const accountRole = ['owner', 'admin', 'member'] as const;
export type AccountRole = (typeof accountRole)[number];

/** Member lifecycle within a workspace. */
export const memberStatus = ['active', 'invited', 'disabled'] as const;
export type MemberStatus = (typeof memberStatus)[number];

// --- Form field kinds --------------------------------------------------------

/** The step/field kinds a form may ask (mirrors @quill/engine FORM_FIELD_TYPES). */
export const formFieldType = FORM_FIELD_TYPES;
export type FormFieldType = (typeof formFieldType)[number];

// --- Form config (versioned JSON blob that drives the whole public flow) ------

const optionSchema = z.object({
  label: z.string().min(1).max(200),
  value: z.string().min(1).max(200),
  points: z.number().int().optional(),
  /**
   * An emoji/short glyph OR an image URL. The cap is generous enough for a real
   * CDN URL (it was 64 — emoji-sized — before images were an option), and any
   * value that LOOKS like an image must also be a safe one, so a hostile config
   * cannot reach the renderer's `<img src>` with a script protocol.
   */
  icon: z
    .string()
    .max(512)
    .refine((v) => !isImageIcon(v) || isSafeImageUrl(v), {
      message: 'Icon image URL protocol not allowed.',
    })
    .nullable()
    .optional(),
});

/**
 * Visibility-condition operators (mirrors the engine's `CONDITION_OPS`). Absent
 * on a stored condition = `in`, so every pre-operator config still parses.
 */
export const conditionOp = z.enum(CONDITION_OPS);
export type ConditionOp = z.infer<typeof conditionOp>;

/**
 * A show/hide condition. ADDITIVE, back-compat: `op`/`value`/`min`/`max` are all
 * optional and a bare `{field, values}` keeps its original `in` ("matches any
 * of") meaning. `values` is optional (numeric ops eq/gt/lt/between omit it); the
 * engine's `conditionHolds` treats an absent `values` as an empty match. Kept
 * optional (not `.default([])`) so the inferred type matches the engine's
 * `StepCondition.values?: string[]` — otherwise FormConfig fails to assign.
 */
const conditionSchema = z.object({
  field: z.string().min(1),
  values: z.array(z.string()).optional(),
  /** Comparison operator; absent = `in`. Numeric ops apply to slider/number fields. */
  op: conditionOp.optional(),
  /** Operand for `eq` / `gt` / `lt`. */
  value: z.number().optional(),
  /** Lower bound for `between` (inclusive). */
  min: z.number().optional(),
  /** Upper bound for `between` (inclusive). */
  max: z.number().optional(),
});

/**
 * A forward branching rule (additive, back-compat): when the owning step's
 * answer intersects `values`, jump to `target` (a step key) or skip to the end
 * (`target: null`). The engine only honors forward jumps, so a config can never
 * loop; unknown/backward targets are ignored at runtime.
 */
const gotoRuleSchema = z.object({
  values: z.array(z.string()).min(1),
  target: z.string().min(1).max(64).nullable(),
});

const sliderScoringSchema = z.object({
  min: z.number(),
  max: z.number(),
  points: z.number().int(),
});

const clientLogoSchema = z.object({
  name: z.string().min(1).max(80),
  src: safeImageUrl.nullable().optional(),
});

/**
 * A CSS color value flowing into an inline custom property (`--pf-primary`,
 * `--pf-banner-bg`, …) on the public renderer. Constrain the format (hex /
 * rgb(a) / hsl(a) / named) so a value like `red;} body{...` can't break out of
 * the color context — CSS-injection defense-in-depth on top of the 32-char cap
 * (L2).
 *
 * Declared here, above the first schema that uses it: these are plain `const`
 * bindings evaluated top-to-bottom at module load, so a schema built before
 * this line would hit the temporal dead zone.
 */
const cssColor = z
  .string()
  .max(32)
  .refine(
    (v) =>
      /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(v) ||
      /^(?:rgb|rgba|hsl|hsla)\([0-9.,%\s/-]+\)$/.test(v) ||
      /^[a-zA-Z]+$/.test(v),
    { message: 'Color must be a hex, rgb(a)/hsl(a), or named CSS color.' },
  );

export const formRevealSchema = z.object({
  enabled: z.boolean().optional(),
  headline: z.string().max(300).nullable().optional(),
  subtitle: z.string().max(500).nullable().optional(),
  // --- Reveal extensions (all optional; back-compat) -------------------------
  /** How long the processing interstitial plays before the result (ms). */
  durationMs: z.number().int().min(500).max(30_000).optional(),
  /** Outcome subtitle template; `[key]` tokens interpolate from the answers. */
  subtitleTemplate: z.string().max(200).nullable().optional(),
  /** Pre-warm the booking embed while the interstitial plays. */
  prewarm: z.boolean().optional(),
  /**
   * Presentation (ADDITIVE — all optional). Absent on every axis resolves to
   * the historical spinner-over-a-bar look, so a stored reveal keeps rendering
   * exactly as it does today. See `resolveRevealPresentation` in @quill/engine.
   */
  loader: z.enum(FORM_REVEAL_LOADERS).optional(),
  loaderSize: z.enum(FORM_REVEAL_SIZES).optional(),
  textSize: z.enum(FORM_REVEAL_SIZES).optional(),
  accentBackground: z.boolean().optional(),
  /** `versus` only — the two marks' labels. Absent falls back to localized copy. */
  versusYouLabel: z.string().max(40).nullable().optional(),
  versusMatchLabel: z.string().max(40).nullable().optional(),
  /** `versus` only — the live status line under the match. `''` removes it. */
  versusStatusLabel: z.string().max(40).nullable().optional(),
});

/**
 * A `scheduler` step embeds a booking page (Calendly in v1; the embed also
 * supports HubSpot Meetings) mid-form. The respondent picks a slot inline and,
 * when they book, the step is answered — so a required scheduler blocks
 * "Continue" until a booking is made, and logic can route "on booking → submit"
 * exactly like any other step. All fields optional/additive (back-compat).
 */
export const formSchedulerSchema = z.object({
  /**
   * Scheduling provider. v1 shipped Calendly; the embed also supports HubSpot
   * Meetings and dCal (Dapta's own scheduler).
   */
  // Spelled out rather than `z.enum(bookingProvider)`: that const is declared
  // further down this file, and a forward reference here is evaluated at import
  // time, before it exists. The two lists must move together.
  provider: z.enum(['calendly', 'hubspot_meetings', 'dcal']).optional(),
  /**
   * The picked event type's stable id, used by the builder's picker: Calendly's
   * URI, or dCal's own event-type id. Not a URL on purpose, because neither
   * provider's id is one.
   */
  eventTypeUri: z.string().max(500).nullable().optional(),
  /** Its display name, stored so the builder can label it without a lookup. */
  eventTypeName: z.string().max(200).nullable().optional(),
  /** The public scheduling page embedded in the form (the event type's scheduling_url). */
  url: z
    .string()
    .url()
    .refine(isSafeHttpUrl, { message: 'scheduler url must use http(s).' })
    .nullable()
    .optional(),
  /** Hide the event-type details panel in the embed ("Show event details? → No"). */
  hideEventDetails: z.boolean().optional(),
  /** Prefill the booking form from collected answers (name/email/phone). */
  prefill: z.boolean().optional(),
  /**
   * Which earlier question feeds each field the booking page asks for, keyed by
   * Calendly's own prefill id: `name`, `email`, or `a1`/`a2`/… for the event
   * type's custom questions (`phone` is still accepted from earlier configs and
   * routes to the legacy a1 slot). Values are step keys; absent entries fall
   * back to the conventional answer keys, so a form already using
   * firstname/lastname/email needs no mapping at all.
   */
  prefillMap: z.record(z.string().max(64), z.string().max(64).nullable()).optional(),
});

export const formStepSchema = z.object({
  key: z.string().min(1).max(64),
  type: z.enum(formFieldType),
  question: z.string().max(500).optional(),
  /**
   * The description under the question. Plain text up to 1000 characters was
   * the original cap; a markdown description carries image URLs and longer
   * scenarios, so the cap is 10000 (relaxing it is additive).
   */
  helper: z.string().max(10000).nullable().optional(),
  /**
   * ADDITIVE. `'markdown'` reads `helper` as rich text (see `parseRichText` in
   * @quill/engine); absent or `'plain'` shows it as written.
   */
  helperFormat: z.enum(HELPER_FORMATS).optional(),
  placeholder: z.string().max(200).nullable().optional(),
  required: z.boolean().optional(),
  buttonText: z.string().max(80).nullable().optional(),
  options: z.array(optionSchema).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().optional(),
  default: z.number().optional(),
  sliderScoring: z.array(sliderScoringSchema).optional(),
  showWhen: conditionSchema.nullable().optional(),
  hideWhen: conditionSchema.nullable().optional(),
  /** Forward branching rules on this step's answer (jump to a step / skip to end). */
  goto: z.array(gotoRuleSchema).optional(),
  /** Choice select mode (`multiple_choice` only): 'multiple' = checkboxes, else single. */
  selectionMode: z.enum(['single', 'multiple']).optional(),
  points: z.number().int().optional(),
  flowGroup: z.enum(['qualification', 'lead_capture']).optional(),
  corporateEmailOnly: z.boolean().optional(),
  phoneMinDigits: z.number().int().positive().optional(),
  /** `textarea` step: shortest answer accepted, in characters. Absent = no floor. */
  minChars: z.number().int().positive().max(10000).optional(),
  /** `textarea` step: longest answer accepted, in characters. Absent = no ceiling. */
  maxChars: z.number().int().positive().max(10000).optional(),
  /** `file` step: extensions the owner accepts, lowercase, no dot. Absent = the deployment's own list. */
  allowedTypes: z.array(z.string().min(1).max(12)).max(40).optional(),
  /** `file` step: the owner's size limit in MB, clamped down to UPLOAD_MAX_FILE_MB server-side. */
  maxSizeMb: z.number().int().positive().max(1024).optional(),
  // --- Builder + runtime extensions (all optional; back-compat) -------------
  /** Dynamic question: pick the text from the answer to this earlier field. */
  questionField: z.string().min(1).max(64).nullable().optional(),
  /** value → question text (a `*` key is the fallback); `[field]` interpolated. */
  questionVariants: z.record(z.string(), z.string().max(500)).optional(),
  fields: z.array(z.string().min(1).max(64)).max(4).optional(),
  placeholders: z.record(z.string(), z.string().max(200)).optional(),
  /**
   * ADDITIVE. `name` steps on the `vertical` layout only: a visible label above
   * each input, keyed like `placeholders` (the sub-field keys of `fields`,
   * firstname and lastname by default). Ignored on `slides` and on any other
   * step type. See `nameFieldLabels` in @quill/engine.
   */
  fieldLabels: z.record(z.string(), z.string().max(200)).optional(),
  sliderLabelVariants: z.record(z.string(), z.string().max(80)).optional(),
  sliderUnitLabel: z.string().max(80).nullable().optional(),
  /** ADDITIVE. Absent falls back to `showIcons` — see `resolveOptionLayout`. */
  optionLayout: z.enum(FORM_OPTION_LAYOUTS).optional(),
  /** @deprecated Superseded by `optionLayout`; still read as the fallback. */
  showIcons: z.boolean().optional(),
  showForPersonalEmailOnly: z.boolean().optional(),
  terminal: z.boolean().optional(),
  triggersReveal: z.boolean().optional(),
  /**
   * Hidden step (ADDITIVE): never rendered as a visible question — the engine's
   * `visibleSteps` skips it — but its answer can be supplied via a matching URL
   * parameter and carried into the submission. Not shown for `message` steps.
   */
  hidden: z.boolean().optional(),
  /** Seeds the answer when neither the URL nor the person supplied one. */
  defaultValue: z.string().max(512).optional(),
  /**
   * Screen group (ADDITIVE). Consecutive steps sharing this id show on ONE
   * screen in the slides layout, with one button. Absent (every config saved
   * before screens existed) = the step has a screen of its own. Ignored on
   * one page. Unrelated to `flowGroup`, which is the scoring phase. Listed
   * here because zod strips unknown keys on save: without it an author would
   * silently lose their screens. See `screenIds` in @quill/engine.
   */
  screenGroup: z.string().min(1).max(64).optional(),
  /**
   * ADDITIVE. Column width on the one-page form; only the `vertical` layout
   * reads it. Absent = `'full'`. Two consecutive `half` steps share a row; a
   * `half` on a type that cannot be half, or with no half neighbour, renders
   * full width (not rejected here). See `onePageRows` in @quill/engine.
   */
  width: z.enum(FORM_STEP_WIDTHS).optional(),
  /**
   * `phone` step: ISO 3166-1 alpha-2 the public country picker defaults to
   * (e.g. "CO"). ADDITIVE — absent = the locale-based default. Two-char cap so a
   * bad value can only fall back, never break the lookup.
   */
  phoneDefaultCountry: z.string().max(2).nullable().optional(),
  /**
   * Per-question scoring switch (ADDITIVE — V5-B2). `false` excludes this step
   * from `computeScore` while the rest of the form still scores; absent/`true`
   * is the historical behavior, so every stored config keeps its score. The
   * form-level `scoring.enabled` still wins: off means nothing scores.
   */
  scoringEnabled: z.boolean().optional(),
  /**
   * `reveal` step: its own headline / subtitle / duration (ADDITIVE — V5-B3).
   * The legacy `config.reveal` + `config.revealAfterStep` pair still works and
   * still describes the form's single interstitial; a `reveal` STEP is the way
   * to have several, positioned by where it sits in `steps`.
   */
  reveal: formRevealSchema.nullable().optional(),
  /**
   * `scheduler` step: the embedded booking config (ADDITIVE — V6). Provider +
   * event-type scheduling URL + prefill/display options. See formSchedulerSchema.
   */
  scheduler: formSchedulerSchema.nullable().optional(),
}).superRefine((stepValue, ctx) => {
  // A floor above the ceiling describes a question nobody can answer. The
  // editor already refuses to write the pair; this is the gate for anything
  // that reaches the API by another road (import, a hand-written PUT).
  const { minChars, maxChars } = stepValue;
  if (minChars != null && maxChars != null && minChars > maxChars) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['maxChars'],
      message: 'maxChars must be greater than or equal to minChars.',
    });
  }
});
export type FormStepInput = z.infer<typeof formStepSchema>;

export const formCoverSchema = z.object({
  enabled: z.boolean().optional(),
  /** A sticky banner line shown above the form — scoped by `bannerScope`. */
  bannerText: z.string().max(200).nullable().optional(),
  /**
   * Where `bannerText` renders (ADDITIVE): `'cover'` confines it to the cover
   * screen; absent — every legacy config — keeps it above every screen.
   */
  bannerScope: z.enum(FORM_BANNER_SCOPES).optional(),
  /**
   * The banner strip's own look (ADDITIVE). Absent on any axis keeps the
   * derived tint + padding the stylesheet has always applied, so no published
   * form's banner changes by upgrading.
   */
  bannerColor: cssColor.nullable().optional(),
  bannerTextColor: cssColor.nullable().optional(),
  bannerSize: z.enum(FORM_BANNER_SIZES).optional(),
  eyebrow: z.string().max(200).nullable().optional(),
  badge: z.string().max(200).nullable().optional(),
  headline: z.string().max(300).nullable().optional(),
  subheadline: z.string().max(500).nullable().optional(),
  ctaText: z.string().max(80).nullable().optional(),
  trustBadge: z.string().max(200).nullable().optional(),
  logo: safeImageUrl.nullable().optional(),
  clientLogos: z.array(clientLogoSchema).max(24).optional(),
  /**
   * Whether the "trusted by" marquee renders (ADDITIVE). Absent — every legacy
   * config — means shown, so switching it off never deletes the logos.
   */
  showClientLogos: z.boolean().optional(),
  /**
   * WHICH surfaces the marquee renders on (ADDITIVE): the cover alone (absent —
   * every legacy config, and where it has always rendered), the reveal
   * interstitial alone, or both.
   */
  clientLogosScope: z.enum(FORM_CLIENT_LOGO_SCOPES).optional(),
});

/**
 * An author-supplied typeface. This repo has no asset storage, so the source is
 * a URL the deployment fetches — the same shape every other image in the config
 * takes. Restricted to http(s) because it becomes an `@font-face src`.
 */
export const customFontSchema = z.object({
  name: z.string().min(1).max(64),
  url: z
    .string()
    .max(2048)
    .refine(isSafeHttpUrl, { message: 'Font URL must use http(s).' }),
});

/**
 * Per-form branding + design. Everything beyond the original three fields is
 * OPTIONAL and resolves, when absent, to the pre-design look (`resolveDesign` /
 * `formThemeVars`) — config invariant #4: extend v1, never break it. A form
 * published before any of this existed must keep parsing and keep rendering
 * identically, which is what the engine's legacy-default tests pin down.
 */
export const formBrandingSchema = z.object({
  primaryColor: cssColor.nullable().optional(),
  logo: safeImageUrl.nullable().optional(),
  clientLogos: z.array(clientLogoSchema).max(24).optional(),

  // Color. Setting `background` locks the form's light/dark theme.
  background: cssColor.nullable().optional(),
  foreground: cssColor.nullable().optional(),
  backgroundStyle: z.enum(FORM_BACKGROUND_STYLES).optional(),
  backgroundImage: httpsBackgroundImageUrl.nullable().optional(),
  backgroundOverlay: z.number().min(0).max(100).optional(),

  // Typography.
  fontFamily: z.enum(FORM_FONTS).optional(),
  customFont: customFontSchema.nullable().optional(),

  // Shape & controls.
  radius: z.enum(FORM_RADII).optional(),
  buttonStyle: z.enum(FORM_BUTTON_STYLES).optional(),
  // Additive: the label colour of a SOLID button. Absent / null / blank keeps
  // the automatic contrast colour; ignored for `outline` and `soft`.
  buttonTextColor: cssColor.nullable().optional(),
  buttonFullWidth: z.boolean().optional(),
  progressStyle: z.enum(FORM_PROGRESS_STYLES).optional(),

  // Layout.
  logoSize: z.enum(FORM_LOGO_SIZES).optional(),
  logoPosition: z.enum(FORM_LOGO_POSITIONS).optional(),
  badgeSize: z.enum(FORM_BADGE_SIZES).optional(),
  contentAlign: z.enum(FORM_CONTENT_ALIGNS).optional(),
  contentWidth: z.enum(FORM_CONTENT_WIDTHS).optional(),
  transition: z.enum(FORM_TRANSITIONS).optional(),
  /**
   * ADDITIVE. Whether the one-page form paints its header (the form logo, or the
   * form name when there is no logo) above the questions. Only the `vertical`
   * layout reads it; `slides` ignores it. Absent = `true`, the behavior every
   * form had before this field existed.
   */
  showHeader: z.boolean().optional(),
  /**
   * ADDITIVE. How tightly the one-page form packs its questions; only the
   * `vertical` layout reads it. `compact` drops the lines between questions
   * and spaces fields 16 px apart. Absent = `'comfortable'`. Per form, not
   * part of the brand kit.
   */
  density: z.enum(FORM_DENSITIES).optional(),

  /** Editor bookkeeping — which preset was last applied. Never read at render. */
  themePreset: z.string().max(32).nullable().optional(),
  /** Social-share card. Absent = generated from the branding above. */
  ogImage: safeImageUrl.nullable().optional(),
});

// --- Workspace brand kit ------------------------------------------------------

/**
 * The branding fields a workspace brand kit carries — the identity subset of
 * `formBrandingSchema` (logo, client logos, the three colors, typography, shape,
 * button style). Per-form presentation fields (cover copy, layout, background
 * image, ogImage, …) deliberately stay per-form. This list is the single source
 * of truth for what an "apply" overwrites on a form's `config.branding` — keep
 * it in sync with `brandKitSchema` below.
 */
export const BRAND_KIT_FIELDS = [
  'logo',
  'clientLogos',
  'primaryColor',
  'background',
  'foreground',
  'fontFamily',
  'customFont',
  'radius',
  'buttonStyle',
] as const;
export type BrandKitField = (typeof BRAND_KIT_FIELDS)[number];

/**
 * A workspace's brand kit (stored per account, `account_branding.config`).
 * Forms SNAPSHOT it — merged into `config.branding` at creation and on an
 * explicit apply — so the engine, public renderer, and og-image pipeline never
 * see anything but a plain per-form branding object. Every field is optional:
 * absent means "the kit does not set this axis" and the form keeps its own
 * value (or the platform default).
 */
export const brandKitSchema = z.object({
  logo: safeImageUrl.nullable().optional(),
  clientLogos: z.array(clientLogoSchema).max(24).optional(),
  primaryColor: cssColor.nullable().optional(),
  /** Setting `background` locks the light/dark theme of forms it is applied to. */
  background: cssColor.nullable().optional(),
  foreground: cssColor.nullable().optional(),
  fontFamily: z.enum(FORM_FONTS).optional(),
  customFont: customFontSchema.nullable().optional(),
  radius: z.enum(FORM_RADII).optional(),
  buttonStyle: z.enum(FORM_BUTTON_STYLES).optional(),
});
export type BrandKit = z.infer<typeof brandKitSchema>;

// --- Outcome extensions (booking + answer-forced overrides) ------------------

/**
 * Scheduling providers an outcome can hand off to after the form completes.
 *
 * `dcal` is Dapta's own scheduler (dforms' sibling product). It needs no
 * connected credential at all, unlike the other two: it projects the SAME
 * identity service this app does, so the author's own session is what lists
 * their event types, and the booking page it embeds is a plain URL.
 */
export const bookingProvider = ['hubspot_meetings', 'calendly', 'dcal'] as const;
export type BookingProvider = (typeof bookingProvider)[number];

/**
 * Scheduling handoff for an outcome: the renderer embeds/links the provider's
 * booking page after this outcome resolves. Same http(s)-only guard as
 * `redirectUrl` — the URL flows into navigation/an embed (XSS defense-in-depth).
 */
export const outcomeBookingSchema = z.object({
  provider: z.enum(bookingProvider),
  url: z
    .string()
    .url()
    .refine(isSafeHttpUrl, { message: 'booking url must use http(s).' }),
  /** Prefill the booking form from collected answers (name/email). */
  prefill: z.boolean().optional(),
});
export type OutcomeBooking = z.infer<typeof outcomeBookingSchema>;

/**
 * An answer-forced outcome rule: when the answer to `field` matches, this
 * outcome wins REGARDLESS of score (e.g. a slider answer <= 0 forces the P0
 * outcome). All specified clauses must hold; at least one clause is required.
 */
export const outcomeOverrideSchema = z
  .object({
    field: z.string().min(1).max(64),
    /** Match when the (string/array) answer intersects these values. */
    values: z.array(z.string().max(200)).optional(),
    /** Match when the numeric answer is <= this bound. */
    maxValue: z.number().optional(),
    /** Match when the numeric answer is >= this bound. */
    minValue: z.number().optional(),
  })
  .refine((r) => r.values !== undefined || r.maxValue !== undefined || r.minValue !== undefined, {
    message: 'An override rule needs values, maxValue, or minValue.',
  });
export type OutcomeOverride = z.infer<typeof outcomeOverrideSchema>;

export const formOutcomeSchema = z.object({
  id: z.string().min(1).max(64),
  // Empty label is allowed: the builder creates a range before the user names it,
  // and the renderer/ScoreBar fall back to `#<n>`. Relaxing min(1) is a superset
  // (every previously-valid config still parses) and keeps autosave from 400-ing
  // the moment "Add a range" is clicked.
  label: z.string().max(200),
  minScore: z.number().int().optional(),
  /**
   * Upper bound of this range, INCLUSIVE (ADDITIVE). Absent = the range runs
   * open-ended upwards, which is what every stored config does today: ranges
   * used to be implicit, each one ending wherever the next one began, so a
   * config could only be read by looking at its neighbours. Authors could not
   * type a range, only the number it started at, and the span they actually got
   * was printed back at them from somewhere else on the row.
   *
   * `resolveOutcome` reads this bound and NOT a derived one, so a config
   * carrying no `maxScore` resolves exactly as it did before this field existed.
   * The last range is meant to stay absent — a score above every bound must
   * still land somewhere.
   */
  maxScore: z.number().int().optional(),
  // http(s) only: the renderer navigates here (`window.location`), so a
  // `javascript:`/`data:` URL — which `.url()` alone would accept — is a stored
  // XSS vector. Guarded again at the sink in the renderer (belt-and-braces).
  redirectUrl: z
    .string()
    .url()
    .refine(isSafeHttpUrl, { message: 'redirectUrl must use http(s).' })
    .nullable()
    .optional(),
  // --- Outcome extensions (all optional; back-compat) ------------------------
  /**
   * Per-outcome thank-you body (V4-16). Rendered as the done-screen body when
   * set (falling back to the shared thank-you body); `label` stays the heading.
   * Plain text with `[field]` tokens interpolated by the renderer.
   */
  message: z.string().max(2000).nullable().optional(),
  /** Scheduling handoff (HubSpot Meetings / Calendly) shown for this outcome. */
  booking: outcomeBookingSchema.nullable().optional(),
  /**
   * Hold the thank-you screen this long before this outcome's redirect fires
   * (ADDITIVE — V5-B1). Absent = 0 when this outcome has its own
   * `redirectUrl`; the form-level ending's delay is inherited only when the
   * URL is inherited too — the delay belongs to the URL pairing (the engine's
   * `resolveEnding` is the resolver).
   */
  redirectDelayMs: z.number().int().min(0).max(60_000).optional(),
  /**
   * Answer-forced rules: when ANY rule matches the answers, this outcome wins
   * over score bucketing (outcomes are scanned in declared order).
   */
  overrides: z.array(outcomeOverrideSchema).optional(),
});

// --- Submission destinations (pluggable CRM / webhook sync) ------------------

/** The configurable destination kinds a form may deliver submissions to. */
export const destinationType = ['webhook', 'hubspot', 'google-sheets', 'salesforce', 'gohighlevel'] as const;
export type DestinationType = (typeof destinationType)[number];

/** A property map: form stepKey / utmKey -> external property name. */
const propertyMapSchema = z.record(z.string().min(1).max(200), z.string().min(1).max(200));

/**
 * What ONE answer writes to: a property, or several.
 *
 * A single string was the shape for a long time and stays valid, so every
 * stored config keeps parsing. The array exists because one answer legitimately
 * feeds more than one CRM property — a use-case field that a reporting property
 * mirrors, say — and a record keyed by step key can only hold one value per
 * key, so the workaround was a SECOND destination. That second destination is
 * invisible to the integrations screen (it reads the first) and is never
 * delivered by the booking sync (same), which made it config that looks correct
 * in an audit and writes nothing.
 */
const propertyTargetsSchema = z.union([
  z.string().min(1).max(200),
  z.array(z.string().min(1).max(200)).min(1).max(20),
]);

/** stepKey -> one property or several. Read it through {@link propertiesFor}. */
const fieldMapSchema = z.record(z.string().min(1).max(200), propertyTargetsSchema);

/**
 * The properties one mapping targets, as a list — the single reader for both
 * stored shapes, so no call site has to remember that a string is also valid.
 * Blank entries are dropped, so a half-typed row never writes an empty property.
 */
export function propertiesFor(target: string | string[] | undefined | null): string[] {
  if (target == null) return [];
  const list = Array.isArray(target) ? target : [target];
  return list.map((p) => p.trim()).filter((p) => p.length > 0);
}

/**
 * Webhook destination — POST each submission as JSON to a URL, optionally HMAC
 * signed. The secret is server-side config, never leaked to the public renderer
 * (the API strips `destinations` before serving a public form).
 */
export const webhookDestinationSchema = z.object({
  type: z.literal('webhook'),
  /**
   * Stable per-destination id (additive). Minted on first save and round-tripped
   * by the admin UI so `mergeWebhookSecrets` can match a masked-secret write to
   * its stored counterpart by IDENTITY, not array position — correct even when
   * multiple webhooks are reordered or one is deleted. Optional for back-compat
   * (legacy configs have none; the merge self-heals by minting one on save).
   */
  id: z.string().max(64).optional(),
  enabled: z.boolean().default(false),
  /**
   * Which submission phases fire this webhook (additive; default = both).
   * `partial` = a partial submission past the lead-capture threshold;
   * `complete` = a finished submission. Absent/empty is treated as BOTH for
   * back-compat with configs saved before per-event triggers existed.
   */
  events: z.array(z.enum(['partial', 'complete'])).optional(),
  settings: z.object({
    // https-only, with ONE exception: plain http for localhost/127.0.0.1 (local
    // dev catcher). Mirrors the admin UI validation — keep the two in sync.
    url: z
      .string()
      .url()
      .refine(
        // Already a valid URL per .url(); prefix checks avoid the URL global
        // (not in this package's lib set).
        (v) => v.startsWith('https://') || /^http:\/\/(localhost|127\.0\.0\.1)([:/?#]|$)/.test(v),
        { message: 'Webhook URL must use https (plain http is allowed only for localhost).' },
      ),
    /** HMAC-SHA256 signing secret (optional). */
    secret: z.string().max(500).nullable().optional(),
    /** Header the signature is sent in (defaults to `X-Forms-Signature`). */
    signatureHeader: z.string().max(128).nullable().optional(),
    /** Per-request timeout in ms (defaults to 10s). */
    timeoutMs: z.number().int().positive().max(60_000).optional(),
  }),
});
export type WebhookDestination = z.infer<typeof webhookDestinationSchema>;

/**
 * Whether a stored destination can deliver anything at all.
 *
 * A Google Sheets destination is stored while the author is still setting it
 * up (switched on, no spreadsheet yet, or no complete column), so their work
 * survives a reload. Such a destination is skipped at enqueue time rather
 * than handed to an adapter that could only record a no-op for every
 * submission. Every other type is deliverable as stored.
 */
export function destinationIsDeliverable(destination: {
  type: string;
  settings?: unknown;
  columns?: unknown;
}): boolean {
  if (destination.type !== 'google-sheets') return true;
  const settings = (destination.settings ?? {}) as { spreadsheetId?: unknown };
  if (typeof settings.spreadsheetId !== 'string' || !settings.spreadsheetId.trim()) return false;
  const columns = Array.isArray(destination.columns) ? destination.columns : [];
  return columns.some(
    (c) => typeof c === 'object' && c !== null && isWritableSheetColumn(c as { header?: string }),
  );
}

/** Submission phases a destination can subscribe to. */
export const destinationEvents = ['partial', 'complete'] as const;
export type DestinationEvent = (typeof destinationEvents)[number];

/**
 * The CRM destinations whose ABSENT `events` means complete-only.
 *
 * Salesforce was complete-only before `events` existed on it, for a reason of
 * its own: a partial carries whatever the respondent typed so far, and the
 * CREATE path has to invent a last name and a company for a Lead that lacks
 * them, so a partial would mint a placeholder record for every visitor who
 * typed an email and left. Every Salesforce config stored before the switch
 * has no `events`, and must keep behaving exactly as it did. HighLevel starts
 * the same way: partials are something the author turns on.
 */
const COMPLETE_ONLY_BY_DEFAULT: ReadonlySet<string> = new Set(['salesforce', 'gohighlevel']);

/**
 * Resolve whether a destination should fire for a given phase.
 *
 *   google-sheets            complete only, whatever `events` says
 *   salesforce, gohighlevel  `events` absent or empty: complete only
 *   webhook, hubspot         `events` absent or empty: both (back-compat)
 *   any of the last four     an explicit `events` is respected as written
 *
 * The CRM cards write `events` explicitly when the author touches the
 * "send partial responses too" switch, so a stored config without it always
 * means the default of its kind.
 */
export function destinationFiresForPhase(
  destination: { type: string; events?: DestinationEvent[] | undefined },
  phase: DestinationEvent,
): boolean {
  // A spreadsheet is APPEND-ONLY, which makes a partial a different thing here
  // than it is anywhere else. A webhook receiving a partial and then the
  // complete can reconcile them on its own key; a CRM upserts onto the same
  // contact. A sheet cannot: it would hold one row from halfway through the
  // form and a second, fuller row underneath, with nothing in either saying
  // they are the same person. So this destination is complete-only, and it is
  // decided here rather than left to a default, because the schema's absent
  // `events` means BOTH and that default is wrong for exactly this kind.
  if (destination.type === 'google-sheets') return phase === 'complete';
  const events = destination.events;
  if (!events || events.length === 0) {
    return COMPLETE_ONLY_BY_DEFAULT.has(destination.type) ? phase === 'complete' : true;
  }
  return events.includes(phase);
}

/**
 * The submission phases a CRM destination listens to (additive). Absent means
 * the default of its kind (see `destinationFiresForPhase`): both for HubSpot,
 * complete only for Salesforce and HighLevel.
 */
const crmEventsSchema = z.array(z.enum(['partial', 'complete'])).optional();

/**
 * HubSpot destination — upsert the respondent as a contact and (on complete)
 * attach a Note. The private-app token is a server-side env secret
 * (`HUBSPOT_PRIVATE_APP_TOKEN`), NOT stored in the form config.
 */
/** Bounds for the unfinished rows a CRM destination keeps (`drafts`). */
const DRAFT_ROWS = 200;
const draftText = z.string().max(200);
const draftValue = z.string().max(500);

export const hubspotDestinationSchema = z.object({
  type: z.literal('hubspot'),
  enabled: z.boolean().default(false),
  /** Which phases sync (additive). Absent = both, as before the switch existed. */
  events: crmEventsSchema,
  settings: z
    .object({
      note: z.boolean().optional(),
      /**
       * The MIRROR FORM in the portal that represents this Dapta form
       * (ADDITIVE). Set = every completed submission is also posted there,
       * which is what produces a "Form submission" activity on the contact —
       * the one that names the form and lists the properties it set. A Note,
       * which is all this destination could make before, does neither.
       *
       * Written by the API when the destination is saved, not by the author and
       * not by the adapter: creating the form needs a HubSpot call, and
       * recording its guid needs the database, which `@quill/destinations` does
       * not have. Absent = no activity, and nothing else changes.
       */
      formGuid: z.string().max(64).nullable().optional(),
      /**
       * Whether to record the activity at all — the author's intent, as opposed
       * to `formGuid`, which is what the API made for them.
       *
       * Kept apart so turning the switch off STOPS posting without destroying
       * the form: its past submissions are activities on real contacts, and
       * deleting it to represent "off" would erase history the author never
       * asked to lose. Turning it back on reuses the same form.
       */
      formActivity: z.boolean().optional(),
      /**
       * What the mirror form was built from, so a save can tell whether it is
       * stale without asking HubSpot. The Connect tab autosaves, and rebuilding
       * on every keystroke would hammer the portal for nothing.
       */
      formSignature: z.string().max(4000).optional(),
    })
    .default({}),
  /** stepKey -> contact property, or several (one SHOULD be `email` unless a
   *  scheduler supplies the address). */
  fieldMappings: fieldMapSchema.default({}),
  /** utm_source/medium/campaign/term/content -> contact property. */
  utmMappings: propertyMapSchema.default({}),
  /** Contact property to receive the score (complete submissions). */
  scoreProperty: z.string().max(200).nullable().optional(),
  /** Contact date property to receive the submitted date. */
  dateProperty: z.string().max(200).nullable().optional(),
  /**
   * The IANA zone that names the CALENDAR DAY whenever this destination writes
   * to a `date`-type property (submitted date, booking date — any of them).
   * Blank/absent = UTC, the platform default.
   *
   * One zone per destination, not per property: "which zone are days named in"
   * is a single question, and two properties answering it differently would be
   * a config error, not an intent. `datetime`-type targets never use it — they
   * receive the exact instant and HubSpot renders it in the portal's zone.
   *
   * ADDITIVE. Predates `bookingSync.dateTimezone`, which covered only the
   * booking day; readers fall back to it so stored configs keep their zone.
   */
  dayTimezone: z.string().max(64).optional(),
  // --- HubSpot extensions (all optional; back-compat) ------------------------
  /** stepKey -> (answer value -> property value): translate answers on the way out. */
  valueMaps: z
    .record(z.string().min(1).max(200), z.record(z.string().max(200), z.string().max(200)))
    .optional(),
  /** Contact property to receive the resolved outcome id/label. */
  outcomeProperty: z.string().max(200).nullable().optional(),
  /** Fixed property values stamped on every synced contact. */
  staticProperties: z.record(z.string().min(1).max(200), z.string().max(500)).optional(),
  /**
   * Rows the author started on the Connect tab and has not finished (a key
   * with no property yet, a fixed value with no property, a value-map row with
   * one side empty). Stored so they survive a reload; never read by a delivery
   * or the mirror form, which see only the complete mappings above.
   */
  drafts: z
    .object({
      mappings: z.array(z.object({ key: draftText, property: draftText })).max(DRAFT_ROWS).optional(),
      statics: z.array(z.object({ key: draftText, value: draftValue })).max(DRAFT_ROWS).optional(),
      valueMaps: z
        .array(
          z.object({
            stepKey: draftText,
            rows: z.array(z.object({ from: draftValue, to: draftValue })).max(DRAFT_ROWS),
          }),
        )
        .max(DRAFT_ROWS)
        .optional(),
    })
    .optional(),
  /** Derive the company name from the respondent's email domain. */
  inferCompanyFromEmail: z.boolean().optional(),
  /**
   * Booking sync — which contact properties receive the booking facts when a
   * visitor books a meeting through a `scheduler` step (the `booking_sync`
   * outbox flow). All optional; absent = booking sync is a no-op for this
   * destination.
   *  - `stageProperty` is set to `stageValue` verbatim (e.g. a sales-stage
   *    enum internal value) — the "demo booked" stage stamp.
   *  - `dateProperty` receives the CALENDAR DAY THE LEAD BOOKED ON as
   *    UTC-midnight epoch-ms (HubSpot `date`-type properties require midnight
   *    UTC). The day the booking happened, NOT the day of the meeting — the
   *    two differ whenever someone books ahead, and this property is what
   *    monthly "meetings booked" reporting counts by.
   *  - `dateTimezone` is the IANA zone that day is computed in. Blank/absent =
   *    UTC, the platform default. A portal reporting in `America/Bogota` needs
   *    it set, or every booking from 19:00 local onwards lands on tomorrow.
   *  - `hoursProperty` receives the exact meeting start as epoch-ms (a
   *    HubSpot `datetime`-type property).
   */
  bookingSync: z
    .object({
      stageProperty: z.string().max(200).optional(),
      stageValue: z.string().max(200).optional(),
      dateProperty: z.string().max(200).optional(),
      hoursProperty: z.string().max(200).optional(),
      /** IANA zone the booking DAY is computed in (`dateProperty`). Blank = UTC. */
      dateTimezone: z.string().max(64).optional(),
    })
    .optional(),
});
export type HubspotDestination = z.infer<typeof hubspotDestinationSchema>;

/**
 * What fills ONE cell of a spreadsheet row.
 *
 * `answer` names a step by its key; `utm` names one of the five campaign keys;
 * the rest take no key. Unlike a CRM mapping, which is a record keyed by the
 * question, this is a LIST: a spreadsheet's columns are ordered, and the order
 * is the author's to choose rather than whatever a record happens to iterate in.
 */
export const sheetColumnSource = [
  'answer',
  'utm',
  'score',
  'outcome',
  'submitted_at',
  'form_name',
  'submission_id',
] as const;
export type SheetColumnSource = (typeof sheetColumnSource)[number];

export const sheetColumnSchema = z.object({
  /**
   * The text in the header row. Stored rather than derived, because the author
   * can rename a column without the question changing, and because a sheet that
   * already has data must keep the heading its existing rows were written under.
   *
   * May be empty: a column the author has added but not named yet is stored
   * as it is, so it survives a reload, and is left out of the sheet (row 1 and
   * every delivered row alike) until it has a heading. See
   * `isWritableSheetColumn`.
   */
  header: z.string().max(200),
  source: z.enum(sheetColumnSource),
  /** The step key (`answer`) or the campaign key (`utm`). Unused by the rest. */
  key: z.string().min(1).max(64).optional(),
});
export type SheetColumn = z.infer<typeof sheetColumnSchema>;

/**
 * A column that goes into the sheet: one with a heading. Nothing else.
 *
 * The ONE rule for which columns exist in the sheet and in what order, used
 * by the header row, every delivered row, the create call, the editor's
 * column letters and `destinationIsDeliverable`, so all of them always agree.
 * A heading with no answer chosen yet is written (its heading in row 1, an
 * empty cell in every row) rather than skipped: skipping it would shift every
 * column after it the moment the answer is picked. This is also what every
 * config written before the rule existed meant by `{header, source:'answer'}`
 * with no key. A column with no heading has nothing to put in row 1, so it is
 * stored (the author's work survives a reload) and not written.
 */
export function isWritableSheetColumn(column: { header?: string; source?: string; key?: string }): boolean {
  return !!column.header?.trim();
}

/** The columns that go into the sheet, in order. */
export function writableSheetColumns<T extends { header?: string; source?: string; key?: string }>(
  columns: readonly T[] | undefined,
): T[] {
  return (columns ?? []).filter(isWritableSheetColumn);
}

/** One cell position of the sheet: the column behind it and the heading row 1 holds there. */
export interface SheetCell<T> {
  column: T;
  /** The heading in row 1 at this position. */
  header: string;
  /**
   * The column has no heading right now, but dForms wrote one at this position
   * before: the position is HELD (row 1 keeps the old heading, the cell is
   * delivered empty) so the columns after it do not shift.
   */
  held: boolean;
}

/**
 * The cells of one sheet row, in order: `writableSheetColumns`, plus the
 * positions a column with a cleared heading still holds.
 *
 * `written` is the row 1 dForms has on record for the SAME spreadsheet and
 * tab (see `writtenSheetHeaders`). Without it this is exactly
 * `writableSheetColumns`.
 *
 * Why positions are held: an author renaming column B clears its heading
 * first. Dropping the column at that moment moved every later column one cell
 * to the left, for row 1 and for any response delivered before the new name
 * was typed. A column that stands at a position `written` covers keeps it
 * instead: row 1 is left alone there and its cell is delivered empty, until
 * the column gets a heading again or is deleted for real. A column that never
 * had a heading holds nothing and stays out, as before.
 *
 * WHICH unnamed column holds a position is decided by POSITION, not by
 * reading headings ahead. The columns are laid over `written` left to right:
 * a named column takes the next position, an unnamed one either holds the
 * next position or is not in the sheet at all. Of all the ways to do that,
 * the one that changes the sheet least is taken, counting:
 *   - a named column whose position holds a different heading in `written`
 *     (it was renamed or moved): one change;
 *   - a position of `written` no column stands on any more (its column was
 *     deleted): one change;
 *   - a named column past the end of `written` (appended): no change.
 * On a tie the unnamed column is left out, which is what a column that was
 * added and never named should be.
 *
 * Comparing by position is what makes two identical headings side by side
 * work. `[A, X, X]` with the first X cleared is `[A, _, X]`: looking ahead by
 * text saw "the next heading is X, and so is this position" and took the
 * cleared column for a new one, so row 1 was rewritten and the third column
 * moved. By position, holding it leaves every column where it was (no
 * change), and dropping it leaves a written position with no column (one
 * change), so it is held.
 *
 * THE LIMIT. Columns have no identity beyond their place in the list, so an
 * edit that both moves columns and clears a heading before it is saved can
 * only be read as the smallest change that explains it. Whatever is chosen,
 * this function is the single answer: row 1, every delivered row and the
 * card's letters are all built from it, so they agree with each other even
 * then.
 */
export function sheetCells<T extends { header?: string; source?: string; key?: string }>(
  columns: readonly T[] | undefined,
  written?: readonly string[] | null,
): SheetCell<T>[] {
  const list = columns ?? [];
  const named = list.map((c) => isWritableSheetColumn(c));
  if (!written?.length || named.every(Boolean)) {
    return list
      .filter((_, i) => named[i])
      .map((column) => ({ column, header: column.header!.trim(), held: false }));
  }
  const n = list.length;
  const w = written.length;
  // cost[i][p]: the least change for columns i.. when p positions are taken.
  // holds[i][p]: whether unnamed column i holds position p in that best case.
  const cost: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(n + 1).fill(0));
  const holds: boolean[][] = Array.from({ length: n }, () => new Array<boolean>(n + 1).fill(false));
  for (let p = 0; p <= n; p++) cost[n]![p] = Math.max(0, w - p);
  for (let i = n - 1; i >= 0; i--) {
    for (let p = 0; p <= i; p++) {
      if (named[i]) {
        const moved = p < w && written[p] !== list[i]!.header!.trim() ? 1 : 0;
        cost[i]![p] = moved + cost[i + 1]![p + 1]!;
        continue;
      }
      const out = cost[i + 1]![p]!;
      const held = p < w ? cost[i + 1]![p + 1]! : Number.POSITIVE_INFINITY;
      holds[i]![p] = held < out;
      cost[i]![p] = Math.min(out, held);
    }
  }
  const cells: SheetCell<T>[] = [];
  for (let i = 0; i < n; i++) {
    const column = list[i]!;
    const p = cells.length;
    if (named[i]) cells.push({ column, header: column.header!.trim(), held: false });
    else if (holds[i]![p]) cells.push({ column, header: written[p]!, held: true });
  }
  return cells;
}

/**
 * The row 1 dForms has on record for the spreadsheet and tab this destination
 * points at, or null when it has none (or has it for another target). Read
 * from the STORED destination: the API owns these fields.
 *
 * That is `headerSnapshot` (what dForms wrote there) or, for a row 1 that is
 * somebody else's, `headerForeign` (the headings these columns stood for when
 * dForms found it may not write them). Either one says which positions the
 * columns occupy, which is all `sheetCells` needs it for.
 */
export function writtenSheetHeaders(destination: object | null | undefined): string[] | null {
  const settings = (destination as { settings?: unknown } | null | undefined)?.settings;
  if (!settings || typeof settings !== 'object') return null;
  const { spreadsheetId, sheetTitle, headerSnapshot, headerForeign } = settings as {
    spreadsheetId?: unknown;
    sheetTitle?: unknown;
    headerSnapshot?: unknown;
    headerForeign?: unknown;
  };
  if (typeof spreadsheetId !== 'string' || !spreadsheetId.trim()) return null;
  const tab = typeof sheetTitle === 'string' ? sheetTitle.trim() : '';
  for (const recorded of [headerSnapshot, headerForeign]) {
    if (!recorded || typeof recorded !== 'object') continue;
    const snap = recorded as { spreadsheetId?: unknown; sheetTitle?: unknown; headers?: unknown };
    if (snap.spreadsheetId !== spreadsheetId.trim()) continue;
    if ((typeof snap.sheetTitle === 'string' ? snap.sheetTitle : '') !== tab) continue;
    if (!Array.isArray(snap.headers)) continue;
    return snap.headers.filter((h): h is string => typeof h === 'string');
  }
  return null;
}

/**
 * The row 1 to count a destination's columns against: what dForms has on
 * record (`writtenSheetHeaders`) or, when it never recorded anything, the
 * headings of the columns as they are stored now.
 *
 * The fallback is for a destination saved before snapshots existed. Its
 * stored columns ARE what its row 1 was written from, so the first edit made
 * to it (clearing a middle heading, say) is protected like any later one,
 * instead of shifting the columns once and being protected from then on.
 * Null for a destination with no spreadsheet.
 */
export function sheetBaselineHeaders(destination: object | null | undefined): string[] | null {
  const recorded = writtenSheetHeaders(destination);
  if (recorded) return recorded;
  const entry = (destination ?? {}) as { settings?: unknown; columns?: unknown };
  const spreadsheetId = (entry.settings as { spreadsheetId?: unknown } | undefined)?.spreadsheetId;
  if (typeof spreadsheetId !== 'string' || !spreadsheetId.trim()) return null;
  const columns = Array.isArray(entry.columns) ? (entry.columns as { header?: unknown }[]) : [];
  return columns
    .filter((c) => c && typeof c.header === 'string' && c.header.trim())
    .map((c) => (c.header as string).trim());
}

/**
 * At most this many columns in one row. Well under a sheet's own limit; it
 * exists so a crafted config cannot make one delivery build an enormous row.
 */
export const MAX_SHEET_COLUMNS = 200;

/** Where a spreadsheet destination writes, and a list of row-1 headings there. */
const sheetHeaderStateSchema = z.object({
  spreadsheetId: z.string().min(1).max(200),
  /** `''` is the first tab, the same as an absent `sheetTitle`. */
  sheetTitle: z.string().max(200),
  headers: z.array(z.string().max(200)).max(MAX_SHEET_COLUMNS),
});

/**
 * Append every submission to a Google Sheet as a new row.
 *
 * The credential is NOT here. Like the HubSpot token, it is held per account in
 * `account_integration` (the OAuth refresh token the consent flow returned) and
 * exchanged for a short-lived access token by the API at delivery time. Nothing
 * about Google's client lives in a form's config.
 */
export const googleSheetsDestinationSchema = z.object({
  type: z.literal('google-sheets'),
  enabled: z.boolean().default(false),
  settings: z
    .object({
      /**
       * The spreadsheet's own id, as it appears in its URL. Stored rather than
       * the URL: the URL carries a fragment and query of its own that change as
       * the author clicks around their own document.
       */
      spreadsheetId: z.string().min(1).max(200).nullable().optional(),
      /** The tab written to, by its visible name. Absent writes to the first tab. */
      sheetTitle: z.string().max(200).nullable().optional(),
      // An ABSENT spreadsheet is a destination the author switched on and has
      // not finished: stored so the switch survives a reload, never delivered
      // to (see `destinationIsDeliverable`).
      /**
       * The header row dForms last wrote (or found already in place), and
       * where. Bookkeeping the API owns, like HubSpot's `formSignature`: a
       * caller's copy is discarded on every save and this is set from the
       * stored row and the Sheets call's result. It is what lets a later edit
       * to the columns rewrite row 1 while a row 1 that holds anything else
       * is never touched.
       */
      headerSnapshot: sheetHeaderStateSchema.optional(),
      /**
       * The headings dForms last found it may NOT write to row 1 (row 1 held
       * something else), and where. Owned by the API like `headerSnapshot`:
       * it only spares a sheet a re-read on every unrelated save.
       */
      headerForeign: sheetHeaderStateSchema.optional(),
      /**
       * The headings whose sync last failed for a reason that will not fix
       * itself (the spreadsheet is gone, access was revoked, Google is not
       * connected), and when. API-owned: saves skip Google for these headings
       * for a while instead of paying a failed call each time.
       */
      headerBroken: sheetHeaderStateSchema
        .extend({ reason: z.string().max(40), at: z.number().int().nonnegative() })
        .optional(),
    })
    .default({}),
  /**
   * The row, left to right. Empty means the destination is not configured yet:
   * the delivery degrades to a no-op rather than inventing a column order.
   *
   * Deliberately NOT derived from a submission's own answers at delivery time.
   * Two respondents answer different optional questions, so a row built from
   * whatever one of them happened to fill in would put the same question in a
   * different column on every line, and nothing downstream could read the sheet.
   */
  columns: z.array(sheetColumnSchema).max(MAX_SHEET_COLUMNS).default([]),
});
export type GoogleSheetsDestination = z.infer<typeof googleSheetsDestinationSchema>;

/**
 * Salesforce destination: find the respondent by email and write them to the
 * connected org, without creating a duplicate.
 *
 * The connection (My Domain plus an External Client App's consumer key and
 * secret, Client Credentials Flow) lives in `account_integration`, encrypted,
 * and is exchanged for an access token by the API at delivery time. Nothing
 * about the org's credentials lives in a form's config.
 *
 * Every mapping names a field of the LEAD object by its API name (`Company`,
 * `LeadSource`, `Industry__c`). When the email already belongs to a Contact the
 * delivery updates that Contact instead, writing only the mapped fields that
 * also exist on Contact, so one Lead-only field cannot fail the whole update.
 */
export const salesforceDestinationSchema = z.object({
  type: z.literal('salesforce'),
  enabled: z.boolean().default(false),
  /** Which phases deliver (additive). Absent = complete only, as before the switch existed. */
  events: crmEventsSchema,
  /** stepKey -> one Lead field or several (one SHOULD be `Email`). */
  fieldMappings: fieldMapSchema.default({}),
  /** utm_source/medium/campaign/term/content -> Lead field. */
  utmMappings: propertyMapSchema.default({}),
  /** Lead field to receive the score. */
  scoreField: z.string().max(200).nullable().optional(),
  /** Lead date or datetime field to receive the submitted date. */
  dateField: z.string().max(200).nullable().optional(),
  /**
   * The IANA zone that names the CALENDAR DAY when `dateField` is a `date`
   * field. Blank/absent = UTC. A `datetime` field receives the exact instant.
   */
  dayTimezone: z.string().max(64).optional(),
  /** Fixed values stamped on every record written (e.g. `LeadSource`). */
  staticFields: z.record(z.string().min(1).max(200), z.string().max(500)).optional(),
  /**
   * Rows the author started and has not finished (a question with no field
   * yet, a fixed value with no field). Stored so they survive a reload; never
   * read by a delivery, which sees only the complete mappings above.
   */
  drafts: z
    .object({
      mappings: z.array(z.object({ key: draftText, field: draftText })).max(DRAFT_ROWS).optional(),
      statics: z.array(z.object({ field: draftText, value: draftValue })).max(DRAFT_ROWS).optional(),
    })
    .optional(),
});
export type SalesforceDestination = z.infer<typeof salesforceDestinationSchema>;

/** A standard contact field of HighLevel, by its upsert key. */
const goHighLevelStandardTargetSchema = z.object({
  kind: z.literal('standard'),
  field: z.enum(GOHIGHLEVEL_STANDARD_FIELD_KEYS),
});

/**
 * A custom field of the location. `dataType` is any type GHL reports, not only
 * the mappable ones: which type a mapping may target is an AUTHORING rule
 * (`goHighLevelSlotAccepts`, which the API is to check on save and the adapter
 * at delivery), so narrowing it later never makes a stored config stop parsing.
 */
export const goHighLevelCustomFieldTargetSchema = z.object({
  kind: z.literal('custom'),
  /** What the upsert takes. */
  id: z.string().trim().min(1).max(100),
  /** GHL's `fieldKey` (`contact.utm_source`), kept to show the row without asking GHL. */
  key: z.string().max(200),
  /** The type when it was chosen, kept to validate the row without asking GHL. */
  dataType: z.enum(GOHIGHLEVEL_CUSTOM_FIELD_DATA_TYPES),
});
export type GoHighLevelCustomFieldTarget = z.infer<typeof goHighLevelCustomFieldTargetSchema>;

/** Where one answer goes: a standard field or a custom field. */
export const goHighLevelFieldTargetSchema = z.discriminatedUnion('kind', [
  goHighLevelStandardTargetSchema,
  goHighLevelCustomFieldTargetSchema,
]);
export type GoHighLevelFieldTarget = z.infer<typeof goHighLevelFieldTargetSchema>;

/** A constant written on every contact. */
const goHighLevelStaticFieldSchema = z.object({
  target: goHighLevelFieldTargetSchema,
  value: z.string().max(500),
});
export type GoHighLevelStaticField = z.infer<typeof goHighLevelStaticFieldSchema>;

/**
 * HighLevel (GoHighLevel) destination: upsert the respondent as a contact of
 * the connected sub-account, then add the fixed tags.
 *
 * The connection (a Private Integration token and the Location ID) lives in
 * `account_integration` under the `gohighlevel` provider, encrypted, and is
 * read by the API at delivery time. Nothing about it lives in a form's config.
 *
 * Unlike Salesforce, a mapping target is not a bare name: a standard field and
 * a custom field are told apart, and a custom field is named by its id (what
 * the upsert takes) with its key and type kept alongside. The score, the
 * submitted date and the UTMs go to custom fields only. Which custom-field
 * types each mapping may target (`goHighLevelSlotAccepts`) and whether a
 * standard field suits a question's type (`GOHIGHLEVEL_STANDARD_FIELDS`
 * `sources`) are authoring rules the API is to check on save, not parse
 * rules, so a stored config keeps parsing if either list changes.
 *
 * Precedence when two sources write one field: the mappings, then the UTMs,
 * then the date and the score; `staticFields` only fill what is still empty.
 * An empty answer is never sent, so it never clears a value GHL already has.
 */
export const goHighLevelDestinationSchema = z.object({
  type: z.literal('gohighlevel'),
  enabled: z.boolean().default(false),
  /** Which phases deliver. Absent = complete only; the card writes it explicitly. */
  events: crmEventsSchema,
  /** stepKey -> the fields its answer fills (one question can fill several). */
  fieldMappings: z
    .record(z.string().min(1).max(200), z.array(goHighLevelFieldTargetSchema).min(1).max(20))
    .default({}),
  /** utm_* -> a text custom field. */
  utmMappings: z.record(z.enum(GOHIGHLEVEL_UTM_KEYS), goHighLevelCustomFieldTargetSchema).default({}),
  /** A number custom field to receive the score. */
  scoreField: goHighLevelCustomFieldTargetSchema.nullable().optional(),
  /** A date custom field to receive the submitted day. */
  dateField: goHighLevelCustomFieldTargetSchema.nullable().optional(),
  /** The IANA zone that names the submitted DAY. Blank/absent = UTC. */
  dayTimezone: z.string().max(64).optional(),
  /** Fixed values, each filling its field only when nothing else did. */
  staticFields: z.array(goHighLevelStaticFieldSchema).max(DRAFT_ROWS).optional(),
  /** Added to the contact after the upsert; never removes one it already has. */
  tags: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
  /** The contact's `source`. Absent or blank: `dForms: {form name}`. */
  source: z.string().max(200).nullable().optional(),
  /**
   * Rows the author started and has not finished (a question with no field
   * yet, a fixed value with no field). Stored so they survive a reload; never
   * read by a delivery.
   */
  drafts: z
    .object({
      mappings: z
        .array(z.object({ key: draftText, target: goHighLevelFieldTargetSchema.nullable().optional() }))
        .max(DRAFT_ROWS)
        .optional(),
      statics: z
        .array(z.object({ target: goHighLevelFieldTargetSchema.nullable().optional(), value: draftValue }))
        .max(DRAFT_ROWS)
        .optional(),
    })
    .optional(),
});
export type GoHighLevelDestination = z.infer<typeof goHighLevelDestinationSchema>;

export const formDestinationSchema = z.discriminatedUnion('type', [
  webhookDestinationSchema,
  hubspotDestinationSchema,
  googleSheetsDestinationSchema,
  salesforceDestinationSchema,
  goHighLevelDestinationSchema,
]);
export type FormDestination = z.infer<typeof formDestinationSchema>;

/** Rejection message for a second HubSpot destination (see `hasExtraHubspotDestination`). */
export const ONE_HUBSPOT_DESTINATION_MESSAGE =
  'Only one HubSpot destination per form. Map several properties from the same question instead.';

/** How many HubSpot entries a (loosely typed) destinations array carries. */
function hubspotCount(destinations: unknown): number {
  if (!Array.isArray(destinations)) return 0;
  let n = 0;
  for (const d of destinations) if (isRecord(d) && d.type === 'hubspot') n += 1;
  return n;
}

/**
 * True when a proposed destination list would ADD a HubSpot entry beyond the
 * first — the thing no form may be authored with.
 *
 * The comparison against `stored` is load-bearing, not defensive. Several
 * screens edit one field and write the WHOLE array back (the builder's
 * per-question property picker and its field-key rename both do), so a form
 * that already carries two round-trips two on every unrelated save. A guard on
 * the count alone would reject those writes and make the per-question picker
 * unusable on precisely the forms this rule exists to clean up — while telling
 * the author to "map several properties from the same question", which is what
 * they were doing. So the rule is: never go UP. Staying at two is allowed;
 * Connect still collapses to one when it saves.
 *
 * A second HubSpot destination is a trap rather than a feature, because the
 * three readers resolve the pair three different ways:
 *
 *   - the Connect screen edits the FIRST, regardless of `enabled`;
 *   - submit delivers EVERY destination whose `enabled !== false`;
 *   - booking resolves the FIRST ENABLED one.
 *
 * So the second is always invisible in the admin, and which of the two is doing
 * anything depends on flags that screen never shows — on a disabled-first pair
 * it is the second that runs bookings. That disagreement is why the guard below
 * ignores `enabled` entirely. Forms carrying two were a workaround from when a
 * field mapping was one question → one property; a mapping now fans out to
 * several, so the workaround has no remaining use case.
 *
 * Deliberately NOT a `formConfigSchema` refinement: this is an AUTHORING rule,
 * and folding it into the parse would make the stored configs of forms that
 * already carry two stop loading — breaking reads and deliveries for exactly
 * the forms that need fixing. Write paths call this; readers stay tolerant.
 *
 * Duplicating a form deliberately does NOT call this. A duplicate copies stored
 * state rather than authoring new state, and refusing to copy a form would take
 * the legacy forms hostage instead of fixing them — while silently dropping the
 * extra destination would delete a delivery that IS still running at submit
 * time. The copy therefore inherits the violation, and gets fixed the same way
 * the original does: by opening Connect.
 */
export function hasExtraHubspotDestination(destinations: unknown, stored?: unknown): boolean {
  const next = hubspotCount(destinations);
  // One is always fine. Past that, only an INCREASE is refused — and an absent
  // or unreadable `stored` counts as zero, so a create refuses anything over one.
  return next > 1 && next > hubspotCount(stored);
}

/** Rejection message for a second Salesforce destination. */
export const ONE_SALESFORCE_DESTINATION_MESSAGE =
  'Only one Salesforce destination per form. Map several fields from the same question instead.';

/** Rejection message for a second HighLevel destination. */
export const ONE_GOHIGHLEVEL_DESTINATION_MESSAGE =
  'Only one HighLevel destination per form. Map several fields from the same question instead.';

/**
 * The destination kinds a form may carry at most one of, each with the
 * sentence that refuses a second, in the order they are checked. The rule is
 * {@link hasExtraHubspotDestination}'s, for the same reason: two destinations
 * writing the same record from one submission race each other, and the editor
 * only ever shows the first.
 */
export const ONE_PER_FORM_DESTINATIONS = {
  hubspot: ONE_HUBSPOT_DESTINATION_MESSAGE,
  salesforce: ONE_SALESFORCE_DESTINATION_MESSAGE,
  gohighlevel: ONE_GOHIGHLEVEL_DESTINATION_MESSAGE,
} as const satisfies Partial<Record<DestinationType, string>>;
export type OnePerFormDestinationType = keyof typeof ONE_PER_FORM_DESTINATIONS;

/** How many entries of `type` a (loosely typed) destinations array carries. */
function countOfType(destinations: unknown, type: string): number {
  return Array.isArray(destinations) ? destinations.filter((d) => isRecord(d) && d.type === type).length : 0;
}

/**
 * True when a proposed destination list would ADD a `type` entry beyond the
 * first. Only an increase is refused, so a whole-array write that adds nothing
 * never 400s; an absent or unreadable `stored` counts as zero.
 */
export function hasExtraDestinationOfType(
  type: OnePerFormDestinationType,
  destinations: unknown,
  stored?: unknown,
): boolean {
  const next = countOfType(destinations, type);
  return next > 1 && next > countOfType(stored, type);
}

/**
 * The first one-per-form rule a proposed list breaks, with its message, or
 * null. What the write paths call, so a kind added to
 * {@link ONE_PER_FORM_DESTINATIONS} is enforced everywhere at once.
 */
export function extraOnePerFormDestination(
  destinations: unknown,
  stored?: unknown,
): { type: OnePerFormDestinationType; message: string } | null {
  for (const [type, message] of Object.entries(ONE_PER_FORM_DESTINATIONS) as [OnePerFormDestinationType, string][]) {
    if (hasExtraDestinationOfType(type, destinations, stored)) return { type, message };
  }
  return null;
}

/** {@link hasExtraDestinationOfType} for Salesforce. */
export function hasExtraSalesforceDestination(destinations: unknown, stored?: unknown): boolean {
  return hasExtraDestinationOfType('salesforce', destinations, stored);
}

/**
 * Sentinel returned in place of a stored webhook signing secret on every ADMIN
 * READ (GET /v1/forms/:id and the create/update/duplicate/destinations
 * responses) so the plaintext secret never leaves the server. It doubles as the
 * "unchanged" marker on WRITE: when the integrations UI submits this value back
 * (the operator left the field untouched), the server keeps the stored secret —
 * see `mergeWebhookSecrets`. Distinctive so a real secret can never collide.
 */
export const WEBHOOK_SECRET_MASK = '__DAPTA_FORMS_SECRET_KEEP__';

/**
 * The `action` a delivery gets when it came from the admin's "Send test" button
 * rather than a respondent.
 *
 * Lives HERE, in the contract package, because both ends read it and neither can
 * import the other's home: the API stamps it through @quill/db, and the admin —
 * a browser bundle — reads it to badge the row. A test delivery mislabelled as a
 * real one would have somebody debugging a submission that never happened.
 */
export const WEBHOOK_PING_ACTION = 'ping';

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Isomorphic UUID (Web Crypto in Node 20+ and modern browsers) with a fallback. */
function newDestinationId(): string {
  const g = globalThis as unknown as { crypto?: { randomUUID?: () => string } };
  return (
    g.crypto?.randomUUID?.() ??
    `wh_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
  );
}

/**
 * Return a copy of a destinations array with every non-empty webhook signing
 * secret replaced by `WEBHOOK_SECRET_MASK` (so a READ never exposes plaintext).
 * Destinations with no secret are returned untouched. Defensive against loosely
 * typed stored JSON — non-webhook / malformed entries pass through unchanged.
 */
export function maskDestinationSecrets(destinations: unknown): unknown {
  if (!Array.isArray(destinations)) return destinations;
  return destinations.map((d) => {
    if (!isRecord(d) || d.type !== 'webhook' || !isRecord(d.settings)) return d;
    const secret = d.settings.secret;
    if (typeof secret === 'string' && secret.length > 0) {
      return { ...d, settings: { ...d.settings, secret: WEBHOOK_SECRET_MASK } };
    }
    return d;
  });
}

/** Return a copy of a form config with its destinations' webhook secrets masked. */
export function maskConfigSecrets(config: unknown): unknown {
  if (!isRecord(config) || !('destinations' in config)) return config;
  return { ...config, destinations: maskDestinationSecrets(config.destinations) };
}

/**
 * Merge an incoming destinations array against the currently-stored one: any
 * webhook whose incoming secret is `WEBHOOK_SECRET_MASK` keeps the stored secret
 * (the UI left the field untouched). A real string overwrites it; an empty
 * string / null clears it.
 *
 * Matching is by STABLE ID (M3): each webhook carries an `id` (minted here on
 * first save and round-tripped by the admin UI), so a masked-secret write is
 * paired with its stored counterpart by identity — correct even when multiple
 * webhooks are reordered or one is deleted. Legacy configs with no ids fall back
 * to positional matching among webhook entries and self-heal (an id is minted
 * and persisted on this write).
 */
export function mergeWebhookSecrets(incoming: unknown[], existing: unknown): unknown[] {
  const storedWebhooks = (Array.isArray(existing) ? existing : []).filter(
    (d): d is Record<string, unknown> => isRecord(d) && d.type === 'webhook',
  );
  const storedById = new Map<string, Record<string, unknown>>();
  for (const w of storedWebhooks) {
    if (typeof w.id === 'string' && w.id.length > 0) storedById.set(w.id, w);
  }
  let positional = 0; // fallback cursor for legacy (id-less) configs
  return incoming.map((d) => {
    if (!isRecord(d) || d.type !== 'webhook') return d;
    const id = typeof d.id === 'string' && d.id.length > 0 ? d.id : newDestinationId();
    const settings = isRecord(d.settings) ? d.settings : {};
    // Prefer a stable-id match; fall back to positional for id-less legacy configs.
    const prev =
      (typeof d.id === 'string' ? storedById.get(d.id) : undefined) ?? storedWebhooks[positional];
    positional += 1;
    if (settings.secret === WEBHOOK_SECRET_MASK) {
      const prevSecret = isRecord(prev?.settings) ? prev!.settings.secret : undefined;
      return { ...d, id, settings: { ...settings, secret: prevSecret ?? null } };
    }
    return { ...d, id };
  });
}

// --- Analytics / marketing tag ids (rendered by the public page) -------------

/**
 * Third-party tracking ids for the public form page. All optional, loosely
 * validated strings (each vendor has its own id format; the renderer only ever
 * interpolates them into vendor snippets, never executes them as markup).
 */
export const formTrackingSchema = z.object({
  /** Google Tag Manager container id (e.g. GTM-XXXXXXX). */
  gtmId: z.string().max(32).nullable().optional(),
  /** Meta (Facebook) Pixel id. */
  metaPixelId: z.string().max(32).nullable().optional(),
  /** PostHog project API key. */
  posthogKey: z.string().max(128).nullable().optional(),
  /** PostHog host override (self-hosted / EU cloud). */
  posthogHost: z
    .string()
    .max(256)
    .url()
    .refine(isSafeHttpUrl, 'must be an http(s) URL')
    .nullable()
    .optional(),
  /** HubSpot tracking code portal id. */
  hubspotTrackingId: z.string().max(32).nullable().optional(),
});
export type FormTracking = z.infer<typeof formTrackingSchema>;

// --- Spam protection (a challenge before the final submit) -------------------

/**
 * Per-form spam protection. Absent, null or `captcha: false` is OFF, which is
 * every config saved before this existed, so all of them keep rendering and
 * submitting exactly as they did.
 *
 * `captcha` asks the respondent's browser for a human check on the FINAL submit
 * and has the API verify it before anything is written. While it is on, a
 * partial answer is still saved but no destination is sent it: only a verified
 * complete submission is delivered.
 *
 * `strict` (ignored unless `captcha` is true) shows the check to everyone and
 * adds two server-side checks, a hidden field and a minimum fill time.
 *
 * Nothing here takes effect on a deployment without challenge keys: the API is
 * the only authority on whether the check can run at all.
 */
export const formSpamProtectionSchema = z.object({
  captcha: z.boolean().optional(),
  strict: z.boolean().optional(),
});
export type FormSpamProtection = z.infer<typeof formSpamProtectionSchema>;

/**
 * The challenge a public form must pass before its final submit, as the API
 * hands it to the renderer. Present only when the deployment has keys AND the
 * published form turned the check on; the renderer runs nothing without it.
 * The site key is public by design (the widget cannot run without it).
 */
export const publicCaptchaSchema = z.object({
  provider: z.literal('turnstile'),
  siteKey: z.string().min(1),
  /** Strict mode: the check is visible to everyone and a hidden field rides the submit. */
  strict: z.boolean().optional(),
});
export type PublicCaptcha = z.infer<typeof publicCaptchaSchema>;

/**
 * The value the browser stamps on its challenge and the API expects back from
 * the verifier: the session id, reduced to what the widget accepts (letters,
 * digits, `_` and `-`, at most 255). A token minted for one session therefore
 * cannot complete another. Both halves call this so they can never disagree.
 */
export function captchaCData(sessionId: string): string {
  return sessionId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 255);
}

/**
 * The action the browser stamps on its challenge and the API requires back:
 * a token minted for any other action (another form product, a login) fails.
 */
export const CAPTCHA_ACTION = 'submit';

// --- Acquisition attribution (first touch, persisted on the account) ---------

/**
 * FIRST-TOUCH acquisition context for an account — what the browser saw the
 * very first time this visitor arrived, on the landing or the app.
 *
 * The landing captures this shape and forwards it on the CTA as query
 * parameters — in snake_case, the URL convention (`utm_source`), which
 * `parseAttribution` below maps onto these camelCase field names. The web parks
 * the result across the login round-trip and the API persists it to
 * `account.attribution` (migration 0010) with a write-once claim.
 *
 * ONE shape for the column, deliberately: a second schema would let a writer
 * store keys the documented reader strips, and the mismatch would be silent —
 * `parse` returns `{}` for unknown keys rather than throwing.
 *
 * FIRST touch, never last: the values are written on the first visit and never
 * overwritten, so a user who arrives from an ad, leaves, and returns via a
 * bookmark is still credited to the ad. Every field is optional — direct
 * traffic legitimately carries none of them, and an account that predates this
 * feature has the whole blob NULL. Absent means "not known", never "direct";
 * the two are told apart by `account.created_at`, not by this shape.
 *
 * This is UNTRUSTED input: it originates in the browser and anyone can put
 * anything in a query string. Lengths are capped so a hostile URL cannot bloat
 * the row, unknown keys are stripped by zod, and nothing here is ever used for
 * authorization or rendered as markup.
 */
export const attributionSchema = z.object({
  utmSource: z.string().max(128).nullable().optional(),
  utmMedium: z.string().max(128).nullable().optional(),
  utmCampaign: z.string().max(128).nullable().optional(),
  utmContent: z.string().max(128).nullable().optional(),
  utmTerm: z.string().max(128).nullable().optional(),
  /**
   * Paid-click ids Google and Meta append to an ad destination. They reconcile a
   * signup with a row of ad spend when the UTM set alone is ambiguous, and the
   * existing Dapta booking links already carry them. Longer cap: a real `fbclid`
   * runs well past 200 characters.
   */
  gclid: z.string().max(512).nullable().optional(),
  fbclid: z.string().max(512).nullable().optional(),
  /** `document.referrer` as the browser reported it; '' (blank) is normalized to null. */
  referrer: z.string().max(512).nullable().optional(),
  /** Path-only entry point (never the query string — it can carry PII). */
  landingPath: z.string().max(512).nullable().optional(),
  /**
   * The referral code of the referral link the person arrived through (`?ref=`).
   * Kept here so it rides the same hops as the UTMs; the sign-in callback hands
   * it to the person-level referral claim, which looks it up and credits the
   * link's owner. Codes are 8 characters; the cap only bounds a hostile URL.
   */
  referralCode: z.string().max(32).nullable().optional(),
  /**
   * RESERVED — epoch-ms of that first visit, as the CLIENT clock reported it.
   * Structurally unwritable today: `ATTRIBUTION_QUERY_MAP` only carries the
   * string-valued fields, so nothing can populate a number. Kept because the
   * landing already computes it and a reader must keep parsing rows that have it.
   */
  firstSeenAt: z.number().int().nonnegative().nullable().optional(),
});
export type Attribution = z.infer<typeof attributionSchema>;

/** The versioned config blob. `version` gates future migrations of the shape. */
/**
 * Form-level ending (V5-B1): the defaults an outcome may override. `redirectUrl`
 * is http(s)-only for the same stored-XSS reason as the per-outcome one — the
 * renderer navigates to it.
 */
export const formEndingSchema = z.object({
  headline: z.string().max(200).nullable().optional(),
  body: z.string().max(2000).nullable().optional(),
  redirectUrl: z
    .string()
    .url()
    .refine(isSafeHttpUrl, { message: 'redirectUrl must use http(s).' })
    .nullable()
    .optional(),
  redirectDelayMs: z.number().int().min(0).max(60_000).optional(),
  /**
   * Append the visitor's `utm_*` params to every redirect (the ending's, an
   * outcome's own and the post-booking one). Absent = off. A `utm_*` key the
   * owner already wrote into the URL is never overwritten.
   */
  forwardUtm: z.boolean().optional(),
});
export type FormEndingInput = z.infer<typeof formEndingSchema>;

/**
 * A member's PUBLIC PAGE (`/[accountCode]/[handle]`), stored as one JSON blob on
 * `member.profile`.
 *
 * The route shape has existed since the first public form URL, but nothing was
 * ever built at the handle level — only `[handle]/[slug]` — so a handle URL was
 * a real 404. This is the contract behind it.
 *
 * `enabled` defaults to FALSE and the whole column defaults to NULL, which
 * together mean the page keeps 404-ing until someone deliberately turns it on.
 * Publishing a page about a person as a side-effect of a schema migration would
 * be the wrong default in every sense.
 *
 * Versioned like the form config, and extended the same way: add optional
 * fields, never repurpose one.
 */
export const memberProfileLinkSchema = z.object({
  label: z.string().trim().min(1).max(60),
  url: z
    .string()
    .trim()
    .max(2048)
    .refine(isSafeHttpUrl, { message: 'Link URL must use http(s).' }),
});

/** The languages the admin UI ships. Kept here so the API, the web app and the
 *  data layer all narrow against one list rather than three copies of it. */
export const localeSchema = z.enum(['en', 'es']);
export type LocaleInput = z.infer<typeof localeSchema>;

/** Body of `PUT /v1/me/locale`. */
export const memberLocaleSchema = z.object({ locale: localeSchema });

export const memberProfileSchema = z.object({
  version: z.literal(1),
  /** Off until someone turns it on — absent/false keeps today's 404. */
  enabled: z.boolean().default(false),
  headline: z.string().trim().max(120).nullable().optional(),
  bio: z.string().trim().max(600).nullable().optional(),
  links: z.array(memberProfileLinkSchema).max(6).optional(),
  /**
   * Which of the member's PUBLISHED forms to list, by slug. Absent means "all
   * of them"; an empty array means "none", and the two are deliberately
   * different — an author who unlists everything must not get every form back.
   */
  formSlugs: z.array(z.string().trim().min(1).max(120)).max(50).nullable().optional(),
  /** Reuses the form design vocabulary rather than inventing a second one. */
  branding: formBrandingSchema.nullable().optional(),
});

export type MemberProfile = z.infer<typeof memberProfileSchema>;
export type MemberProfileLink = z.infer<typeof memberProfileLinkSchema>;

/** One published form as the public profile page lists it. */
export interface PublicProfileForm {
  slug: string;
  name: string;
  /** The form's own cover headline, when it has one worth showing. */
  headline?: string | null;
}

/** What `GET /v1/public/profiles/:accountCode/:handle` returns. */
export interface PublicProfile {
  handle: string;
  displayName: string | null;
  avatarUrl: string | null;
  headline: string | null;
  bio: string | null;
  links: MemberProfileLink[];
  forms: PublicProfileForm[];
  branding: z.infer<typeof formBrandingSchema> | null;
}

export const formConfigSchema = z.object({
  version: z.literal(1),
  /**
   * PUBLIC title (ADDITIVE). Separate from `form.name`, the private label in the
   * dashboard. Absent — every legacy config — falls back to the name, so no
   * published form changes. Deliberately NOT under `branding`: the brand kit
   * snapshots that object across forms, and a title is per-form by definition.
   */
  title: z.string().max(200).nullable().optional(),
  branding: formBrandingSchema.nullable().optional(),
  cover: formCoverSchema.nullable().optional(),
  /**
   * Presentation layout for the public form (ADDITIVE — absent on every legacy
   * config, which then renders as `'slides'`, exactly as it always has).
   */
  layout: z.enum(FORM_LAYOUTS).optional(),
  /**
   * The language the public form renders its chrome in: buttons, progress,
   * thank-you copy, the confirmation email. ADDITIVE: absent or null = Auto,
   * the visitor's browser decides, exactly as before this field existed. An
   * explicit `?lang` on the URL still wins over both.
   */
  language: localeSchema.nullable().optional(),
  /**
   * Form-level button copy overriding the localized defaults (ADDITIVE).
   * A step's own `buttonText` still wins for that step; the cover CTA keeps
   * `cover.ctaText`. Blank or null = the stock label for the language.
   */
  labels: z
    .object({
      back: z.string().max(80).nullable().optional(),
      next: z.string().max(80).nullable().optional(),
      submit: z.string().max(80).nullable().optional(),
    })
    .nullable()
    .optional(),
  steps: z.array(formStepSchema).default([]),
  scoring: z.object({ enabled: z.boolean().optional() }).nullable().optional(),
  outcomes: z.array(formOutcomeSchema).optional(),
  /**
   * Form-level ending, overridable per outcome (ADDITIVE — V5-B1). Absent on
   * every legacy config, which then renders exactly as before: the built-in
   * thank-you copy, and redirects only where an outcome sets one.
   */
  ending: formEndingSchema.nullable().optional(),
  /**
   * Pluggable submission destinations (CRM/webhook sync via the durable outbox).
   * ADDITIVE — absent on every legacy config; the renderer never receives it.
   */
  destinations: z.array(formDestinationSchema).optional(),
  reveal: formRevealSchema.nullable().optional(),
  /** Third-party tracking ids (ADDITIVE — absent on every legacy config). */
  tracking: formTrackingSchema.nullable().optional(),
  /**
   * Spam protection (ADDITIVE: absent on every legacy config, which means off).
   * Staged with the draft and applied on Publish, like `tracking`. The public
   * API strips it: the renderer only ever acts on `PublicForm.captcha`.
   */
  spamProtection: formSpamProtectionSchema.nullable().optional(),
  /**
   * BUILDER-ONLY node positions for the Logic canvas, keyed by step key
   * (ADDITIVE — absent on every legacy config and on every form whose author
   * never dragged a node). The engine and both renderers ignore it entirely.
   * Coordinates are `.finite()` on purpose: a NaN reaching the config would
   * fail this schema and take the whole form's autosave down with it.
   */
  logicLayout: z
    .record(z.string(), z.object({ x: z.number().finite(), y: z.number().finite() }))
    .optional(),
  partialSubmitAfterStep: z.number().int().positive().optional(),
  /**
   * WHERE the reveal interstitial plays (1-based over `steps`; ADDITIVE —
   * mirrors partialSubmitAfterStep). Absent = the engine falls back to the
   * legacy `triggersReveal`, then defaults to after the last step. See
   * `revealAfterKey` in @quill/engine.
   */
  revealAfterStep: z.number().int().positive().optional(),
});
export type FormConfig = z.infer<typeof formConfigSchema>;

/** An empty but valid v1 config — the shape a freshly-created form starts with. */
export const EMPTY_FORM_CONFIG: FormConfig = { version: 1, steps: [] };

// --- Form CRUD (admin) -------------------------------------------------------

/**
 * Optimistic lock for the editor's writes: the `updatedAt` the client loaded
 * or last received. The API answers 409 `STALE` (with the current row) when
 * the form was written since. Absent = no check, which is what a client built
 * before this field existed sends.
 */
export const expectedUpdatedAtSchema = z.number().int().nonnegative().optional();

export const formInputSchema = z.object({
  name: z.string().min(1).max(200),
  /** Optional; auto-slugified from name (unique per account) when omitted. */
  slug: z.string().min(1).max(80).optional(),
  config: formConfigSchema.optional(),
  expectedUpdatedAt: expectedUpdatedAtSchema,
});
export type FormInput = z.infer<typeof formInputSchema>;

/** Body of POST /v1/forms/:id/publish (all optional; an empty body publishes unguarded). */
export const publishFormInputSchema = z.object({ expectedUpdatedAt: expectedUpdatedAtSchema });
export type PublishFormInput = z.infer<typeof publishFormInputSchema>;

// --- Form folders (0021) -------------------------------------------------------

/** A folder name: trimmed, 1 to 80 characters. Unique per account without regard to case (the API answers 409 NAME_TAKEN). */
export const folderNameSchema = z.string().trim().min(1).max(80);
/** Body of POST /v1/folders and PATCH /v1/folders/:id. */
export const folderInputSchema = z.object({ name: folderNameSchema });
export type FolderInput = z.infer<typeof folderInputSchema>;

export const folderViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type FolderView = z.infer<typeof folderViewSchema>;

/** Body of PATCH /v1/forms/:id/folder: the key is required, null unfiles. */
export const formFolderPatchSchema = z.object({ folderId: z.string().min(1).nullable() });
export type FormFolderPatch = z.infer<typeof formFolderPatchSchema>;

/** POST /v1/forms may file the new form straight into a folder (PUT /v1/forms/:id never moves it). */
export const formCreateInputSchema = formInputSchema.extend({
  folderId: z.string().min(1).nullable().optional(),
  /**
   * `false` creates the form UNPUBLISHED: `config` is stored as its draft and
   * the public link shows that the form is not published yet, until
   * POST /v1/forms/:id/publish makes the draft live. Absent or `true`: live at
   * once, as every create was before the field.
   */
  publish: z.boolean().optional(),
});
export type FormCreateInput = z.infer<typeof formCreateInputSchema>;

/**
 * Body of PUT /v1/forms/:id/slug: the form's new public URL segment.
 *
 * Shape validation (the character rules) is `validateFormSlug` in @quill/engine
 * and runs in the data layer, so a slug that gets past this bound still comes
 * back as a typed SLUG_INVALID rather than a 500. What this pins is the
 * CEILING, 80, which the engine's `FORM_SLUG_MAX_LENGTH` mirrors on purpose.
 */
export const formSlugInputSchema = z.object({
  slug: z.string().trim().min(1).max(80),
});
export type FormSlugInput = z.infer<typeof formSlugInputSchema>;

export const formViewSchema = z.object({
  id: z.string(),
  accountId: z.string(),
  name: z.string(),
  slug: z.string(),
  config: formConfigSchema,
  /** Unpublished working copy (ADDITIVE; null when no draft is pending). */
  draftConfig: formConfigSchema.nullable().optional(),
  /** Epoch-ms of the last publish (ADDITIVE; null when never published). */
  publishedAt: z.number().nullable().optional(),
  /** The folder the form is filed in (ADDITIVE, 0021; null = unfiled). */
  folderId: z.string().nullable().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type FormView = z.infer<typeof formViewSchema>;

/** Public shape of a published form (no internal ids leaked beyond the slug). */
export const publicFormSchema = z.object({
  slug: z.string(),
  name: z.string(),
  config: formConfigSchema,
  /**
   * The deployment's per-file ceiling in MB, for a form that asks for a file.
   * The renderer needs it to tell a visitor "up to 10 MB" before they pick a
   * 40 MB video, and only the API knows the number. Absent on a deployment
   * with no storage, which is also one that cannot have published such a form.
   */
  uploadMaxMb: z.number().int().positive().optional(),
  /**
   * The human check the final submit must pass. Absent on a form that did not
   * turn it on and on a deployment with no challenge keys; the renderer loads
   * nothing from the challenge provider without it.
   */
  captcha: publicCaptchaSchema.optional(),
  /**
   * Whether this form carries the "Made with dForms" attribution (the badge and
   * the thank-you CTA), decided by the API from the workspace's choice and its
   * paid verdict (`showAttribution` in @quill/shared). The deployment rule
   * (`NEXT_PUBLIC_SIGNUP_URL` / `NEXT_PUBLIC_HIDE_BADGE`) still applies on top.
   * Absent (an API older than the setting) reads as true: exactly as before.
   */
  showAttribution: z.boolean().optional(),
});
export type PublicForm = z.infer<typeof publicFormSchema>;

// --- Submissions -------------------------------------------------------------

/**
 * One submission's answers: fieldName -> value. Most values are scalars (or a
 * string[] for multi-select); the reserved `utm` key carries a flat string map
 * of the URL's `utm_*` params (additive — captured from the public URL, never a
 * new column: it rides inside the free-form answers JSON).
 *
 * A `file` answer rides in that same string map as
 * `{ key, name, size, mime }`. `size` is a string because this record holds
 * strings, which is exactly why the shape needed no migration and no column.
 * `parseFileAnswer` in @quill/engine is the only thing that should read it.
 */
export const submissionAnswersSchema = z.record(
  z.string(),
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.array(z.string()),
    z.record(z.string(), z.string()),
    z.null(),
  ]),
);
export type SubmissionAnswers = z.infer<typeof submissionAnswersSchema>;

/**
 * Body of POST /v1/public/forms/:accountCode/:slug/uploads: the browser asking
 * for permission to upload one file.
 *
 * Everything here is a CLAIM by an anonymous client, including `size` and
 * `mime`. The API checks the claim against the published config before signing
 * anything, and checks the object itself again on submit. A client that lies
 * gets a signature it cannot use.
 */
export const uploadPresignSchema = z.object({
  /** Same per-session id the submission will carry; it scopes the object key. */
  sessionId: z.string().min(1).max(200),
  /** Which question this file answers. Must be a `file` step on the published form. */
  stepKey: z.string().min(1).max(64),
  /** The respondent's own filename. Stored in the answer, never in the key. */
  name: z.string().min(1).max(255),
  size: z.number().int().positive(),
  mime: z.string().min(1).max(200),
});
export type UploadPresignInput = z.infer<typeof uploadPresignSchema>;

/** What the browser gets back: where to PUT, and what the answer must carry. */
export const uploadPresignResultSchema = z.object({
  url: z.string(),
  key: z.string(),
  /** Header the PUT must send verbatim; it is inside the signature. */
  contentType: z.string(),
  expiresInSec: z.number().int().positive(),
});
export type UploadPresignResult = z.infer<typeof uploadPresignResultSchema>;

/**
 * How a stored file may be shown. Decided by the API from the file's extension,
 * which is the one thing about an upload that was verified (the magic-byte
 * check compares the bytes against it). Never from the answer's `mime`, which
 * is whatever the browser typed and nothing ever checked.
 */
export const previewKindSchema = z.enum(['image', 'pdf', 'text', 'docx', 'none']);
export type PreviewKind = z.infer<typeof previewKindSchema>;

/**
 * What the dashboard gets when it asks for one uploaded file.
 *
 * `url` always downloads, and is what the download control uses. `previewUrl`
 * exists only for a type the API decided is safe to render, and `kind` says
 * which viewer to point at it. The dashboard is TOLD what it may show rather
 * than asking, so nothing on the client can turn an upload into a page by
 * naming a type.
 */
export const submissionFileSchema = z.object({
  /** The respondent's own filename, the only name worth showing. */
  name: z.string(),
  /** Size in bytes as a string, matching how it rides in the answers map. */
  size: z.string(),
  kind: previewKindSchema,
  url: z.string(),
  previewUrl: z.string().nullable(),
});
export type SubmissionFile = z.infer<typeof submissionFileSchema>;

export const submissionSchema = z.object({
  /** Per-session id (sessionStorage) tying events + the submission together. */
  sessionId: z.string().min(1).max(200),
  data: submissionAnswersSchema,
  /** True for an intermediate (partial) save; false/absent = final submit. */
  partial: z.boolean().optional(),
  /**
   * The language the respondent actually saw (the page resolved `?lang`, the
   * form language and the browser; the API knows none of those). Drives the
   * confirmation email. Absent = the form language, then English.
   */
  locale: localeSchema.optional(),
  /**
   * The challenge token for a form with spam protection on. Required by the API
   * on a COMPLETE submit of such a form, ignored everywhere else. Never stored
   * and never logged. 2048 is the provider's own ceiling.
   */
  captchaToken: z.string().max(2048).optional(),
  /**
   * The hidden field of a form in strict mode. A person never sees it, so any
   * value is a bot's. Top-level on purpose: it must never reach `data`, the
   * stored answers.
   */
  hp: z.string().max(1024).optional(),
  /**
   * The page the form was answered on (see `submissionVisitSchema`). Tolerant:
   * a malformed visit is dropped field by field and never fails the submit.
   * Top-level for the same reason as `hp`: it is not an answer.
   */
  visit: submissionVisitSchema,
  /**
   * A random id the renderer mints per response (same life as `sessionId`),
   * used as the product-analytics distinct id of the one event about a
   * response, so it can be joined with the page the form redirects to. Not an
   * answer and never stored. Tolerant: anything but a UUID is dropped, never
   * refused, so a malformed value cannot fail a submit.
   */
  analyticsId: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    .optional()
    .catch(undefined),
});
export type SubmissionInput = z.infer<typeof submissionSchema>;

export const submissionViewSchema = z.object({
  id: z.string(),
  formId: z.string(),
  sessionId: z.string(),
  data: submissionAnswersSchema,
  score: z.number().int(),
  startedAt: z.number(),
  completedAt: z.number().nullable(),
  partialAt: z.number().nullable(),
  /** Where it was answered, as the dashboard may see it (never the HubSpot cookie). */
  visit: submissionVisitViewSchema.nullable().optional(),
});
export type SubmissionView = z.infer<typeof submissionViewSchema>;

// --- Funnel events -----------------------------------------------------------

export const formEventType = [
  'view',
  'start',
  'step_view',
  'step_complete',
  'partial_submit',
  'submit',
] as const;
export type FormEventType = (typeof formEventType)[number];

export const formEventSchema = z.object({
  sessionId: z.string().min(1).max(200),
  type: z.enum(formEventType),
  stepIndex: z.number().int().min(0).nullable().optional(),
  /**
   * The step's authored key (stable identity), alongside `stepIndex` (position
   * in THIS session's visible-step order, which shifts under show/hide/goto
   * logic). The drop-off table needs the key to attribute a view to the actual
   * question shown rather than to whichever config step sits at that position.
   */
  stepKey: z.string().min(1).max(64).nullable().optional(),
});
export type FormEventInput = z.infer<typeof formEventSchema>;

// --- Booking callbacks (scheduling handoff on the public surface) ------------

/**
 * The public booking callback: the renderer reports a meeting booked through an
 * outcome's scheduling embed (HubSpot Meetings / Calendly / dCal) so it can be
 * tied to the session's submission. Persisted as a `booking_event` row; delivery
 * to destinations is a later, outbox-driven concern.
 */
export const bookingCallbackSchema = z.object({
  /** Per-session id (sessionStorage) tying the booking to its submission. */
  sessionId: z.string().min(1).max(200),
  provider: z.enum(bookingProvider),
  /** Provider URI of the scheduled event (Calendly event / HubSpot meeting). */
  eventUri: z.string().url().max(2048).optional(),
  /** Provider URI of the invitee record. */
  inviteeUri: z.string().url().max(2048).optional(),
  /**
   * The booking's own identifier, for a provider that names it rather than
   * addressing it: dCal reports a `uid`, which is what its API reads a booking
   * back by and what its reschedule and cancel links are built from.
   *
   * Kept APART from `eventUri` instead of widening that field, because
   * `eventUri` is validated as a URL and every reader of it (the HubSpot
   * booking sync fetches it) treats it as one. A uid in that field would be
   * either rejected by the schema or fetched as an address, and both are worse
   * than a second optional field.
   */
  bookingUid: z.string().min(1).max(200).optional(),
  /** Scheduled start as an ISO 8601 datetime. */
  startTime: z.string().datetime({ offset: true }).optional(),
});
export type BookingCallbackInput = z.infer<typeof bookingCallbackSchema>;

// --- Analytics (funnel + per-step drop-off) ----------------------------------
// ADDITIVE: new exports only. These describe the admin analytics dashboard
// response (GET /v1/forms/:id/analytics) — a funnel summary plus a
// question-by-question drop-off table (a cover row + one row per configured
// step). Computed server-side from form_event + submission; works identically
// on SQLite and Postgres.

/** One row of the question-by-question drop-off table. */
export const dropoffRowSchema = z.object({
  /** -1 for the synthetic cover/landing row, otherwise the 0-based step index. */
  stepIndex: z.number().int(),
  /** The step's field key (null for the cover row). */
  key: z.string().nullable(),
  /** Human label for the row (the step question, or the cover title). */
  question: z.string(),
  /** True for the synthetic cover/landing row. */
  isCover: z.boolean(),
  /** Sessions that viewed this step (form views for the cover row). */
  views: z.number().int(),
  /** Sessions lost between this row and the next (never negative). */
  dropoff: z.number().int(),
  /** Drop-off as a percentage of this row's views (1 decimal). */
  dropoffPercent: z.number(),
});
export type DropoffRow = z.infer<typeof dropoffRowSchema>;

/**
 * One day of the Trends series — every metric for that bucket, so the chart can
 * switch the plotted metric without another round trip. Buckets are whole UTC
 * days; the range is gap-filled, so a day with no activity is present with zeros
 * (a missing day would draw a misleading straight line across it).
 */
export const trendPointSchema = z.object({
  /**
   * Epoch ms of UTC midnight of the CALENDAR DAY this bucket names, in the
   * zone the response was resolved in (`range.timeZone`). Render it in UTC.
   */
  t: z.number().int(),
  /** Unique sessions that viewed the form that day. */
  views: z.number().int(),
  /** Unique sessions that reached the first question that day. */
  starts: z.number().int(),
  /** Submissions completed that day. */
  submissions: z.number().int(),
  /** submissions / starts for that day (1 decimal); null when starts=0. */
  completionRate: z.number().nullable(),
  /** Median whole seconds open→complete that day; null when not derivable. */
  timeToComplete: z.number().int().nullable(),
});
export type TrendPoint = z.infer<typeof trendPointSchema>;

/** The funnel summary + drop-off table for a form over an optional date range. */
export const analyticsResponseSchema = z.object({
  /** Unique sessions that viewed the form (distinct session_id on `view`). */
  views: z.number().int(),
  /** Unique sessions that reached the first question (`step_view` idx 0). */
  starts: z.number().int(),
  /** Count of completed submissions (completedAt set). */
  submissions: z.number().int(),
  /**
   * submissions / starts as a percentage (1 decimal), capped at 100; null when
   * there were no starts in the window (no denominator — a rate nobody can
   * compute, which 0% would misstate next to a real Submissions count).
   */
  completionRate: z.number().nullable(),
  /**
   * MEDIAN whole seconds from form open (first `view`) to completion, or null
   * when no completed session in range had a derivable open time. Null is NOT
   * zero: reporting 0s for a submission whose open beacon was lost is exactly
   * the fabricated fact this metric was rewritten to remove.
   */
  timeToComplete: z.number().int().nullable(),
  /** Partial-only submissions (partialAt set, completedAt null). */
  partialSubmits: z.number().int(),
  /**
   * Unique sessions that booked a meeting (scheduler step / booking outcome).
   * For a form whose conversion is the meeting, this is the real bottom of the
   * funnel — Submissions alone under-reports it.
   */
  bookings: z.number().int(),
  /**
   * What the drop-off funnel body counts per step: `viewed` (slides — reached
   * the step) or `answered` (vertical — completed it; every question is
   * visible on load there, so "viewed" would flatten into Views).
   */
  dropoffMode: z.enum(['viewed', 'answered']),
  /** Cover row + one row per configured step. */
  dropoff: z.array(dropoffRowSchema),
  /** Gap-filled per-day series for the Trends chart (oldest → newest). */
  trends: z.array(trendPointSchema),
  /** Echoes the resolved range (epoch ms) so the client can render it. */
  range: z.object({
    from: z.number().nullable(),
    to: z.number().nullable(),
    /** The zone the day buckets were named in (absent on older responses = UTC). */
    timeZone: z.string().optional(),
  }),
});
export type AnalyticsResponse = z.infer<typeof analyticsResponseSchema>;

// --- Several forms at once (GET /v1/analytics/forms and /summary) ------------
// ADDITIVE. The same metric definitions as `AnalyticsResponse`, one row per
// form, plus the group's totals. A total that is a rate is computed from the
// summed numerator and denominator (never an average of the rows' rates), and
// the group's median time is the median of every completed response's time.

/** The headline funnel of one form, as `AnalyticsResponse` defines each metric. */
export interface FormFunnelMetrics {
  views: number;
  starts: number;
  submissions: number;
  /** submissions / starts as a percentage (1 decimal), capped at 100; null without starts. */
  completionRate: number | null;
  /** Median whole seconds from open to completion; null when none is derivable. */
  timeToComplete: number | null;
  partialSubmits: number;
  bookings: number;
}

export interface FormsAnalyticsRow extends FormFunnelMetrics {
  id: string;
  name: string;
  folderId: string | null;
}

export interface FormsAnalyticsResponse {
  /** One page of forms, most submissions first (then most views, then name). */
  forms: FormsAnalyticsRow[];
  /** Every form in the scope summed, not only this page. */
  totals: FormFunnelMetrics & { forms: number };
  /** Requested form ids that are not forms of this workspace. */
  missing: string[];
  /** Forms in the scope, before limit and offset. */
  total: number;
  limit: number;
  offset: number;
  range: { from: number | null; to: number | null; timeZone: string };
}

/** One choice question of a form, as the several-forms summary counts it. */
export interface FormsSummaryChoice {
  key: string;
  type: string;
  label: string;
  /** Responses that answered it. */
  answered: number;
  multiple: boolean;
  /** Every option, most chosen first; percent of the people who answered. */
  options: Array<{ value: string; label: string; count: number; percent: number }>;
}

export interface FormsSummaryRow {
  id: string;
  name: string;
  folderId: string | null;
  /** Responses the filter matches. */
  total: number;
  completed: number;
  partial: number;
  /** The form's choice questions (single or multiple choice, dropdown), in form order. */
  questions: FormsSummaryChoice[];
  /** Answering questions that are not choices (written, scale, file, booking): read them per form. */
  otherQuestions: number;
}

export interface FormsSummaryResponse {
  /** One page of forms, most responses first (then name). */
  forms: FormsSummaryRow[];
  /** Every form in the scope summed, not only this page. */
  totals: { forms: number; total: number; completed: number; partial: number };
  missing: string[];
  total: number;
  limit: number;
  offset: number;
}

// --- Submissions listing (paginated + filtered) ------------------------------
// ADDITIVE: the admin submissions table response. `status` narrows to complete
// or partial; `from`/`to` bound by startedAt; `limit`/`offset` paginate.

export const submissionStatusFilter = ['all', 'completed', 'partial'] as const;
export type SubmissionStatusFilter = (typeof submissionStatusFilter)[number];

export const submissionsPageSchema = z.object({
  items: z.array(submissionViewSchema),
  /** Total rows matching the filter (before pagination). */
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});
export type SubmissionsPage = z.infer<typeof submissionsPageSchema>;

// --- Member management (workspace roster) ------------------------------------

/** Create a workspace: a name is the only thing a person types. */
export const workspaceCreateSchema = z.object({
  name: z.string().trim().min(1, 'A name is required.').max(80),
});
export type WorkspaceCreateInput = z.infer<typeof workspaceCreateSchema>;

/** Rename the current workspace. */
export const workspaceRenameSchema = z.object({
  name: z.string().trim().min(1, 'A name is required.').max(80),
});
export type WorkspaceRenameInput = z.infer<typeof workspaceRenameSchema>;

/**
 * An IANA timezone name the runtime knows (`America/Bogota`, `UTC`). The
 * regex keeps the shape honest before `Intl` is asked, and `Intl` is the
 * source of truth: a zone this server cannot resolve is rejected here rather
 * than silently read as UTC everywhere later.
 */
export const timeZoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)*$/, 'Not a timezone name.')
  .refine(
    (zone) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: zone });
        return true;
      } catch {
        return false;
      }
    },
    { message: 'Unknown timezone.' },
  );

/** PATCH /v1/workspaces/current/timezone: set, clear (null), or seed only while unset. */
export const workspaceTimezoneSchema = z.object({
  timezone: timeZoneSchema.nullable(),
  /** True = a write-once claim from the browser's zone; false/absent = an explicit choice. */
  onlyIfUnset: z.boolean().optional(),
});
export type WorkspaceTimezoneInput = z.infer<typeof workspaceTimezoneSchema>;

export const memberInviteSchema = z.object({
  email: z.string().email().max(320),
  role: z.enum(['admin', 'member']).optional(),
  displayName: z.string().max(200).nullable().optional(),
});
export type MemberInvite = z.infer<typeof memberInviteSchema>;

export const memberPatchSchema = z
  .object({
    role: z.enum(accountRole).optional(),
    status: z.enum(memberStatus).optional(),
  })
  .refine((v) => v.role !== undefined || v.status !== undefined, {
    message: 'Provide a role or status to change.',
  });
export type MemberPatch = z.infer<typeof memberPatchSchema>;

// --- Notification settings (Settings → Notifications) ------------------------

/** Hard ceiling on the notice's recipient list, enforced here and in the editor. */
export const NOTIFICATION_RECIPIENTS_MAX = 5;

/**
 * Who the new-submission notice goes to. `null` restores inheritance (a form
 * falls back to its account, an account falls back to the owner inbox); an
 * EMPTY array is a deliberate "notify the owner only" and stops inheriting.
 *
 * Duplicates are rejected rather than tolerated: one email is enqueued per
 * address with a per-address idempotency key, so two rows holding the same
 * mailbox would collide on that key and the managed transport would drop the
 * second copy with no error and no log.
 */
const notificationRecipientsSchema = z
  .array(z.string().trim().email().max(320))
  .max(NOTIFICATION_RECIPIENTS_MAX)
  .refine((list) => new Set(list.map((a) => a.toLowerCase())).size === list.length, {
    message: 'Each address can only be listed once.',
  });

/**
 * The write body for a notification email's per-account settings: toggle it on/
 * off, override the subject/body, and set who the notice goes to. `subject`/
 * `body` are PLAIN TEXT with `{{token}}` markers; passing `null` resets that
 * field to the shipped default, `undefined` (absent) leaves it untouched. The
 * `emailKey` itself is a path param the API validates against the notifications
 * catalog (kept out of this contract so the package boundary stays
 * one-directional). Every field is optional: an empty patch is a harmless no-op.
 */
export const notificationSettingPatchSchema = z.object({
  enabled: z.boolean().optional(),
  subject: z.string().max(300).nullable().optional(),
  body: z.string().max(8000).nullable().optional(),
  recipients: notificationRecipientsSchema.nullable().optional(),
});
export type NotificationSettingPatchInput = z.infer<typeof notificationSettingPatchSchema>;

export const meResponseSchema = z.object({
  accountId: z.string(),
  accountCode: z.string(),
  memberId: z.string(),
  handle: z.string().nullable(),
  displayName: z.string().nullable(),
  email: z.string().nullable(),
  role: z.enum(accountRole),
  status: z.enum(memberStatus),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

/** Problem-details error body (RFC 7807-ish) the API returns. */
export const apiErrorSchema = z.object({
  error: z.string(),
  message: z.string(),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

/* ---------------------------------------------------------------------------
 * Reading the inbound tags off a request.
 *
 * The wire format is snake_case because that is the URL convention every ad
 * platform emits (`utm_source`, `gclid`). The STORED format is `attributionSchema`
 * above. This is the one place the two are mapped, so neither side has to know
 * about the other's casing.
 * ------------------------------------------------------------------------- */

/**
 * Inbound query key -> stored field, with the cap that field allows.
 *
 * The cap is applied by TRUNCATING before validation, not by letting zod reject:
 * a single over-long value (a hostile URL, or just a very long `fbclid`) would
 * otherwise fail the whole parse and discard the campaign along with it. The spec
 * case "never returns null because a value was too long" pins that.
 */
/**
 * Only the STRING-valued fields can appear in the map. `attributionSchema` also
 * has the numeric `firstSeenAt`, and the loop below assigns a string — mapping it
 * would make `safeParse` fail and silently drop the ENTIRE payload. The compiler
 * refuses it instead.
 */
type AttributionStringKey = {
  [K in keyof Attribution]-?: NonNullable<Attribution[K]> extends string ? K : never;
}[keyof Attribution];

const ATTRIBUTION_QUERY_MAP = [
  ['utm_source', 'utmSource', 128],
  ['utm_medium', 'utmMedium', 128],
  ['utm_campaign', 'utmCampaign', 128],
  ['utm_content', 'utmContent', 128],
  ['utm_term', 'utmTerm', 128],
  ['gclid', 'gclid', 512],
  ['fbclid', 'fbclid', 512],
  ['referrer', 'referrer', 512],
  ['landing_path', 'landingPath', 512],
  ['ref', 'referralCode', 32],
] as const satisfies ReadonlyArray<readonly [string, AttributionStringKey, number]>;

/** The query parameters this product reads. Everything else is ignored. */
export const ATTRIBUTION_QUERY_KEYS: ReadonlyArray<string> = ATTRIBUTION_QUERY_MAP.map(([q]) => q);

/**
 * Normalize inbound query params into the stored shape, or `null` when there is
 * nothing worth storing.
 *
 * Returning `null` for "no keys present" is load-bearing: the column is written
 * once and never again, so persisting `{}` for an untagged direct visit would
 * SPEND first touch and the real campaign could never be recorded afterwards.
 *
 * An allowlist rather than "copy every query param": anyone can craft a link, so
 * this input is attacker-supplied, and it lands in a column that later feeds a
 * CRM. Nothing here is ever used for authorization or rendered as markup.
 */
export function parseAttribution(
  params: Readonly<Record<string, string | string[] | undefined | null>>,
): Attribution | null {
  const out: Record<string, string> = {};
  for (const [queryKey, field, cap] of ATTRIBUTION_QUERY_MAP) {
    const raw = params[queryKey];
    // A repeated param (`?utm_source=a&utm_source=b`) arrives as an array. Take
    // the FIRST: last-wins would let an appended duplicate override the real one.
    const value = (Array.isArray(raw) ? raw[0] : raw) ?? '';
    const trimmed = String(value).trim();
    if (!trimmed) continue;
    out[field] = trimmed.slice(0, cap);
  }
  if (Object.keys(out).length === 0) return null;
  const parsed = attributionSchema.safeParse(out);
  return parsed.success ? parsed.data : null;
}

/**
 * The stored blob re-keyed to snake_case, for the product-analytics wire.
 *
 * The column stores camelCase, but every other property this product sends is
 * snake_case (`form_id`, `is_first_publish`), and the analytics project is shared
 * with the rest of the Dapta estate — property naming there is a cross-product
 * contract, not a local style choice. Non-string values are dropped, so a numeric
 * field can never arrive where a tag is expected.
 */
export function attributionEventProps(attribution: Attribution): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [queryKey, field] of ATTRIBUTION_QUERY_MAP) {
    const value = attribution[field];
    if (typeof value === 'string' && value) out[queryKey] = value;
  }
  return out;
}

/* ---------------------------------------------------------------------------
 * ONBOARDING — the wizard a brand-new workspace sees before its dashboard.
 *
 * Three questions and a template pick. The answers describe WHO the workspace is
 * for; the bookkeeping fields describe HOW FAR they got, which is the half that
 * makes drop-off answerable at all.
 * ------------------------------------------------------------------------- */

/**
 * Question 1 — "what best describes your role?".
 *
 * `other` is LAST on purpose. It is an escape hatch, not a peer of the real
 * answers, and a list that buries it mid-way (as Typeform's does, at 7 of 8)
 * makes people scan past their own role to find it.
 */
export const ONBOARDING_ROLES = [
  'sales',
  'marketing',
  'support',
  'product',
  'founder',
  'engineering',
  'hr',
  'operations',
  'other',
] as const;
export type OnboardingRole = (typeof ONBOARDING_ROLES)[number];

/**
 * The industry question — the Dapta IAM's own bank, verbatim.
 *
 * Fifty-two values, and every one of them is an `option_value` from the IAM's
 * `pre_signup` stage. Forms used to carry eleven buckets of its own invention,
 * which read fine on the screen and made the two products' data impossible to
 * join: the same company was `software` here and `computer_software` there, and
 * no report could span both. Matching the values is what lets a Forms account be
 * segmented with the lead score Dapta has already computed for it.
 *
 * Fifty-two is not too many BECAUSE the screen is a searchable dropdown — that
 * component exists precisely for a list nobody scans. Two of the old buckets have
 * no equivalent in the bank (`ecommerce`, `manufacturing`); migration 0012
 * records where they went.
 *
 * Ordered as the IAM orders them, so a diff against the bank stays readable.
 */
export const ONBOARDING_INDUSTRIES = [
  'accounting',
  'airlines_aviation',
  'alternative_dispute_resolution',
  'alternative_medicine',
  'animation',
  'apparel_fashion',
  'architecture_planning',
  'arts_crafts',
  'automotive',
  'aviation_aerospace',
  'banking',
  'biotechnology',
  'broadcast_media',
  'building_materials',
  'business_supplies',
  'capital_markets',
  'chemicals',
  'civic_social',
  'civil_engineering',
  'commercial_real_estate',
  'computer_security',
  'computer_games',
  'computer_hardware',
  'computer_networking',
  'computer_software',
  'construction',
  'consumer_electronics',
  'consumer_goods',
  'consumer_services',
  'education_management',
  'financial_services',
  'health_wellness',
  'hospital_healthcare',
  'hospitality',
  'it_services',
  'insurance',
  'internet',
  'law_practice',
  'legal_services',
  'marketing_advertising',
  'medical_practice',
  'nonprofit',
  'real_estate',
  'restaurants',
  'retail',
  'telecommunications',
  'other',
  'events_services',
  'higher_education',
  'human_resources',
  'information_services',
  'professional_training_coaching',
] as const;
export type OnboardingIndustry = (typeof ONBOARDING_INDUSTRIES)[number];

/**
 * The CRM question — the IAM's `crm_usage` bank, minus one duplicate.
 *
 * The bank ships `none` ("Ninguno/None") AND `no_crm` ("I don't use CRM"): the
 * same answer twice, with the same score. Offering both would split the one
 * segment that matters most — the people with nowhere to send a lead — across two
 * values, so only `none` survives here.
 *
 * Asked ONLY of someone who did not arrive from Dapta, and it is the one answer
 * that is immediately actionable rather than descriptive: Forms already syncs to
 * HubSpot, so "hubspot" on day one is a connection to offer, not a segment to
 * file away.
 */
/**
 * "How many leads do you get a month?" — the IAM's `contacts_per_month` bank,
 * values verbatim.
 *
 * Forms asked nothing like this before, on the grounds that a form can be for
 * anything and lead volume is a lead-gen question. It is here now because the
 * cold cohort is being qualified, not just profiled — and taking the IAM's own
 * buckets means a Forms answer and a Dapta answer land in the same histogram
 * instead of two that cannot be added together.
 *
 * Skipped for anyone arriving from Dapta: they answered it at signup.
 */
export const ONBOARDING_LEAD_VOLUMES = [
  '0_50',
  '51_200',
  '201_500',
  '501_1000',
  '1001_5000',
  '5000_plus',
] as const;
export type OnboardingLeadVolume = (typeof ONBOARDING_LEAD_VOLUMES)[number];

/**
 * "Where do your leads come from?" — Forms' own question. The IAM has no
 * equivalent.
 *
 * That absence is the interesting part: it is the ONE question here that Dapta
 * cannot answer on someone's behalf, so it is asked of BOTH cohorts. Everything
 * else the wizard collects is either already in the IAM's bank or specific to
 * building a form; this is the only genuinely new signal Forms contributes back.
 *
 * `none` sits first rather than last, unlike the `other` escape hatch elsewhere:
 * "I don't have leads yet" is a real and common answer for a brand-new account,
 * not a fallback for people whose answer is missing from the list.
 */
export const ONBOARDING_LEAD_SOURCES = [
  'none',
  'facebook_ads',
  'google_ads',
  'outbound',
  'internal_lists',
  'other',
] as const;
export type OnboardingLeadSource = (typeof ONBOARDING_LEAD_SOURCES)[number];

export const ONBOARDING_CRMS = [
  'none',
  'hubspot',
  'odoo',
  'clientify',
  'ghl',
  'bitrix24',
  'salesforce',
  'activecampaign',
  'pipedrive',
  'zoho_crm',
  'escala',
  'other',
] as const;
export type OnboardingCrm = (typeof ONBOARDING_CRMS)[number];

/**
 * Question 3 — "what do you want to use Forms for?".
 *
 * Deliberately 1:1 with the templates below (minus `other`): the question IS the
 * template picker, answered a screen early. Answer `leads` and the lead
 * qualifier is already selected on the next screen, so the momentum never breaks.
 */
export const ONBOARDING_USE_CASES = ['leads', 'feedback', 'event', 'application', 'other'] as const;
export type OnboardingUseCase = (typeof ONBOARDING_USE_CASES)[number];

/**
 * The starting points offered at the end of the wizard.
 *
 * `blank` is not a template — it is the honest "start from scratch" choice, and
 * it resolves to an empty form rather than to a config. Keeping it in the same
 * union is what lets `template` record what the person actually picked instead
 * of going NULL and being indistinguishable from an abandon.
 */
export const FORM_TEMPLATE_IDS = [
  'lead-qualifier',
  'customer-feedback',
  'event-registration',
  'application',
  'blank',
] as const;
export type FormTemplateId = (typeof FORM_TEMPLATE_IDS)[number];

/** Which use case pre-selects which template. `other` pre-selects nothing. */
export const USE_CASE_TEMPLATE: Readonly<Record<OnboardingUseCase, FormTemplateId | null>> = {
  leads: 'lead-qualifier',
  feedback: 'customer-feedback',
  event: 'event-registration',
  application: 'application',
  other: null,
};

/**
 * The wizard's screens, in order. `lastStep` names the furthest one REACHED, so
 * these are the buckets a drop-off report groups by.
 *
 * ORDER IS LOAD-BEARING, twice over: `lastStep` is only ever allowed to advance
 * along this array (see `furthestStep` in @quill/db), and the cohorts below are
 * both subsequences of it. Reordering this list silently re-buckets every
 * drop-off report ever run.
 *
 * Not every person sees every screen — see `ONBOARDING_COHORTS`.
 */
export const ONBOARDING_STEPS = [
  'phone',
  // NO LONGER ASKED, and deliberately still here. Accounts onboarded before this
  // release carry `lastStep: 'role'` and a stored `role`, and the whole blob is
  // validated with one `safeParse` — dropping the value from this union would
  // make those rows unreadable and take `industry`, `useCase` and every
  // drop-off breadcrumb down with it. It costs one array entry to keep them.
  'role',
  'industry',
  'crm',
  'lead_volume',
  'lead_source',
  'use_case',
  'template',
] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/**
 * Who is asked what.
 *
 * The rule is one line: never ask for something Dapta AI already holds. Its
 * `pre_signup` bank covers industry, CRM and lead volume, and its signup takes a
 * phone number — so a customer arriving from the platform is asked none of those
 * four. Re-asking them is the clearest possible way to tell someone that the two
 * products do not talk to each other.
 *
 * Two questions survive for everyone, for opposite reasons:
 *
 *  - `lead_source` — the IAM has NO equivalent, so nobody can answer it on the
 *    person's behalf. It is the only genuinely new signal Forms contributes back.
 *  - `use_case` — Dapta's `dapta_goals` asks about voice and text agents, not
 *    about what someone wants a FORM for, and this answer is what preselects a
 *    template on the very next screen.
 *
 * The cold cohort answers six. That is a deliberate trade of raw signups for
 * qualified ones, and it is measurable rather than arguable: `lastStep` is
 * written on every advance, so `lastStep: 'phone'` with no completion is exactly
 * the number that says what the first screen costs.
 *
 * `role` is in neither list — no longer asked, kept in the union above so
 * already-stored answers still parse.
 */
export const ONBOARDING_COHORTS = {
  /** No Dapta account behind this signup — nothing is known, so everything is asked. */
  cold: ['phone', 'industry', 'crm', 'lead_volume', 'lead_source', 'use_case'],
  /** Came from Dapta AI. Only what Dapta cannot answer for them. */
  dapta: ['lead_source', 'use_case'],
} as const satisfies Readonly<Record<string, readonly OnboardingStep[]>>;
export type OnboardingCohort = keyof typeof ONBOARDING_COHORTS;

/**
 * A path through the wizard that overrides the cohort's question list. Absent is
 * the ordinary path.
 *
 * `hub` is someone who signed up on their way to a playbook from the resource
 * hub: they came for a resource, so they get two questions whatever their
 * cohort. The cohort is still resolved and recorded: it says who they are, this
 * says what they were asked.
 */
export const ONBOARDING_FLOWS = ['hub'] as const;
export type OnboardingFlow = (typeof ONBOARDING_FLOWS)[number];

/**
 * Where the first form is born when the wizard ends: from the template picked
 * (the default), or in the chat with Dapti, where the deployment has it on.
 * `chat` completes the wizard and creates no form: the person describes it to
 * Dapti on the home instead.
 */
export const ONBOARDING_STARTS = ['template', 'chat'] as const;
export type OnboardingStart = (typeof ONBOARDING_STARTS)[number];

/**
 * The two questions of the `hub` flow: the same pair the `dapta` cohort answers.
 *
 * Neither has a home in the IAM question bank, so a cold signup on this flow
 * sends the IAM nothing at all (no partial answers, no lead score) and no phone
 * number. Both travel to the contact sync flow in its trigger body.
 */
export const ONBOARDING_HUB_STEPS = ONBOARDING_COHORTS.dapta;

/** The questions asked of one person: the flow's list when there is one, else the cohort's. */
export function onboardingSteps(
  cohort: OnboardingCohort,
  flow?: OnboardingFlow | null,
): readonly OnboardingStep[] {
  return flow === 'hub' ? ONBOARDING_HUB_STEPS : ONBOARDING_COHORTS[cohort];
}

/**
 * Why an answer is missing.
 *
 * `null` alone cannot tell "we never asked" from "we asked and they skipped" from
 * "Dapta holds it". The third is the one that matters: the IAM has no endpoint
 * that returns a person's answers yet (`GET /onboarding/responses/:userId` is a
 * 404 today), so skipping those screens leaves the column empty for the entire
 * Dapta cohort. Recording the REASON keeps that hole legible and turns the
 * eventual fix into a backfill query instead of a re-survey.
 */
export const ONBOARDING_ANSWER_SOURCES = ['asked', 'skipped', 'dapta'] as const;
export type OnboardingAnswerSource = (typeof ONBOARDING_ANSWER_SOURCES)[number];

/**
 * The most a person can write in the wizard in their own words: what they want
 * the form for (`purpose`, under the use case `other`) and an industry the list
 * does not have (`industryText`, under the industry `other`).
 *
 * Both sit BESIDE their closed list, never in it: the list keeps `other`, which
 * is what the Dapta IAM and HubSpot take. The text is for Dapti alone.
 */
export const ONBOARDING_TEXT_MAX = 200;

/**
 * One of those texts in a request body. On one line and cut at the limit rather
 * than refused, and anything that is no text reads as absent: it comes from a
 * wizard nobody can skip, where a 400 is a dead end. An EMPTY text is kept
 * apart from an absent one: it clears what was written before.
 */
const onboardingText = z
  .string()
  .transform((text) =>
    text
      .replace(/[\p{Cc}\s]+/gu, ' ')
      .trim()
      .slice(0, ONBOARDING_TEXT_MAX)
      // A cut in the middle of an emoji leaves half of it, which is not valid text.
      .replace(/[\uD800-\uDBFF]$/, '')
      .trimEnd(),
  )
  .nullable()
  .optional()
  .catch(undefined);

/**
 * `account.onboarding` (migration 0011) — the wizard's working state AND result.
 *
 * Every field is optional because this row is written on EVERY step advance, not
 * only at the end. A half-filled blob is the normal, expected shape: it is the
 * record of someone who is still mid-wizard, or who left. Requiring the answers
 * would mean nothing is stored until completion, and an abandoned onboarding
 * would leave no trace — which is precisely the thing this column exists to
 * measure.
 *
 * Answers are stored RAW, with no score attached. Weighting them is a decision
 * to make against real data later; baking a guess into the column now would make
 * it unrecoverable.
 *
 * The API validates against this before writing, so an enum value the product
 * does not offer can never reach the column even though the request body is
 * client-supplied.
 */
export const accountOnboardingSchema = z.object({
  version: z.literal(1),
  role: z.enum(ONBOARDING_ROLES).nullable().optional(),
  industry: z.enum(ONBOARDING_INDUSTRIES).nullable().optional(),
  /** The industry in their own words, only beside `industry: 'other'`. */
  industryText: onboardingText,
  useCase: z.enum(ONBOARDING_USE_CASES).nullable().optional(),
  /** What they want the form for in their own words, only beside `useCase: 'other'`. */
  purpose: onboardingText,
  crm: z.enum(ONBOARDING_CRMS).nullable().optional(),
  leadVolume: z.enum(ONBOARDING_LEAD_VOLUMES).nullable().optional(),
  leadSource: z.enum(ONBOARDING_LEAD_SOURCES).nullable().optional(),
  /**
   * E.164, as the phone input produces it. Stored on the ACCOUNT rather than the
   * member because that is where every other wizard answer lives and the wizard's
   * only member IS the owner; a per-person number belongs on `member` the day a
   * second person can answer this.
   *
   * Never rendered on a public surface — `member.profile` is the public page and
   * this is deliberately not in it.
   */
  phone: z.string().trim().max(32).nullable().optional(),
  template: z.enum(FORM_TEMPLATE_IDS).nullable().optional(),
  /** The language the wizard was finished in: the one they read the options in. */
  locale: z.enum(['en', 'es']).nullable().optional().catch(undefined),
  /** Which set of screens this person was shown — cold, or arriving from Dapta. */
  cohort: z.enum(['cold', 'dapta']).nullable().optional(),
  /** The path that shortened the wizard, if one did (see `ONBOARDING_FLOWS`). */
  flow: z.enum(ONBOARDING_FLOWS).nullable().optional(),
  /**
   * Why each unasked answer is unasked. Absent means "asked and answered".
   * See `ONBOARDING_ANSWER_SOURCES` — the point is that a NULL industry on a
   * Dapta account is a pointer, not a gap. One exception: a step a `flow` left
   * out, which nobody holds an answer for, has no entry.
   */
  sources: z
    .record(z.enum(ONBOARDING_STEPS), z.enum(ONBOARDING_ANSWER_SOURCES))
    .nullable()
    .optional(),
  /** The furthest screen REACHED — the drop-off bucket. */
  lastStep: z.enum(ONBOARDING_STEPS).nullable().optional(),
  /**
   * Every screen reached, in order, deduped. `lastStep` alone cannot tell a
   * straight run from one that went back and forth, and back-navigation is a
   * usability signal worth keeping. Capped at the step count so a crafted body
   * cannot grow the row.
   */
  stepsSeen: z.array(z.enum(ONBOARDING_STEPS)).max(ONBOARDING_STEPS.length).optional(),
  /** Epoch-ms the wizard was first opened, for time-to-complete. */
  startedAt: z.number().int().nonnegative().nullable().optional(),
  /**
   * The form the winning claim created, recorded so a LOSING claim (a
   * double-submit, a second tab) can be sent to that exact form.
   *
   * Written after the create, because the claim has to run first — only its
   * winner may create anything. Guessing instead, by taking the account's
   * oldest form, sends the loser to an unrelated pre-existing form with the
   * first-run tour armed on it.
   */
  formId: z.string().nullable().optional(),
  /**
   * True when `formId` is the onboarding DEMO draft earlier versions made for
   * the chat path, not a form the person chose. Nothing writes it any more.
   * Analytics read it to keep those demos out of "has this workspace made its
   * first form": the demo existed before the person had made anything.
   */
  formIsDemo: z.boolean().optional(),
  /**
   * The member whose wizard handed over to the chat with Dapti, where their
   * first form is made (the guided onboarding). While it is on, the dashboard
   * shows this person no menu. Written by the winning claim only. Absent on
   * every wizard that ended anywhere else and on every account from before
   * this field: those always have the menu.
   */
  guidedBy: z.string().max(100).nullable().optional(),
  /**
   * Epoch-ms the guided onboarding ended: the person left it for later, or
   * their workspace published its first form. Written once, never cleared, so
   * every device agrees and the menu never goes away again.
   */
  guidedEndedAt: z.number().int().nonnegative().nullable().optional(),
  /**
   * Epoch-ms the workspace's first published form was celebrated in the chat
   * (the confetti). Written once by the call that claims it, never cleared:
   * a reload, another device or a later publish never celebrates again.
   */
  celebratedAt: z.number().int().nonnegative().nullable().optional(),
  /**
   * Epoch-ms the guided person answered "No, thanks" to the offer of a guide
   * to build their form. Apart from `guidedEndedAt`, which "I'll finish later"
   * also writes: only this one keeps a guide from making the offer again.
   * Written once, never cleared.
   */
  guideOfferDeclinedAt: z.number().int().nonnegative().nullable().optional(),
});
export type AccountOnboarding = z.infer<typeof accountOnboardingSchema>;

/**
 * The PATCH body: a partial the client may send as it advances.
 *
 * `version` is deliberately NOT accepted — it is stamped server-side. A client
 * that could set it could park a blob the reader will not understand.
 * `stepsSeen` is likewise server-derived (appended from `lastStep`), so the
 * ordering cannot be forged into a straight run that never happened.
 */
export const onboardingProgressSchema = z.object({
  role: z.enum(ONBOARDING_ROLES).nullable().optional(),
  industry: z.enum(ONBOARDING_INDUSTRIES).nullable().optional(),
  /** The industry in their own words, only beside `industry: 'other'`. */
  industryText: onboardingText,
  useCase: z.enum(ONBOARDING_USE_CASES).nullable().optional(),
  /** What they want the form for in their own words, only beside `useCase: 'other'`. */
  purpose: onboardingText,
  crm: z.enum(ONBOARDING_CRMS).nullable().optional(),
  leadVolume: z.enum(ONBOARDING_LEAD_VOLUMES).nullable().optional(),
  leadSource: z.enum(ONBOARDING_LEAD_SOURCES).nullable().optional(),
  phone: z.string().trim().max(32).nullable().optional(),
  template: z.enum(FORM_TEMPLATE_IDS).nullable().optional(),
  lastStep: z.enum(ONBOARDING_STEPS).nullable().optional(),
  /** An unknown value reads as absent: it must never cost the screen's answers. */
  flow: z.enum(ONBOARDING_FLOWS).optional().catch(undefined),
});
export type OnboardingProgressInput = z.infer<typeof onboardingProgressSchema>;

/**
 * The complete body: which starting point to create the first form from, plus
 * the answers the wizard is holding.
 *
 * The answers ride along rather than being left to the last PATCH, and that is
 * what closes the race between them. The template screen arms its CTA the moment
 * question three is answered, so the completion can be in flight ~300ms behind
 * that answer's PATCH — and both write the same JSON column by
 * read-modify-write. If the claim's read wins, `useCase` is written by nobody:
 * the exact field the template recommendation and every "why this template"
 * query are built on. Carrying it here means the claim's single guarded
 * statement writes the complete answer set itself, and nothing is left to
 * arrive in time.
 *
 * `locale` is what the wizard rendered in, so the form gets the same name as the
 * card that was clicked. Optional: a caller that omits it gets the registry's
 * English default rather than a 400.
 */
export const onboardingCompleteSchema = z.object({
  template: z.enum(FORM_TEMPLATE_IDS),
  role: z.enum(ONBOARDING_ROLES).nullable().optional(),
  industry: z.enum(ONBOARDING_INDUSTRIES).nullable().optional(),
  /** The industry in their own words, only beside `industry: 'other'`. */
  industryText: onboardingText,
  useCase: z.enum(ONBOARDING_USE_CASES).nullable().optional(),
  /** What they want the form for in their own words, only beside `useCase: 'other'`. */
  purpose: onboardingText,
  crm: z.enum(ONBOARDING_CRMS).nullable().optional(),
  leadVolume: z.enum(ONBOARDING_LEAD_VOLUMES).nullable().optional(),
  leadSource: z.enum(ONBOARDING_LEAD_SOURCES).nullable().optional(),
  phone: z.string().trim().max(32).nullable().optional(),
  /**
   * Which screens this person was shown, and why the unasked ones were unasked.
   * Sent from the wizard because the wizard is what resolved the cohort — the API
   * never probes the IAM itself (that would need `IAM_BASE_URL` in its configmap,
   * which the web already has).
   */
  cohort: z.enum(['cold', 'dapta']).optional(),
  locale: z.enum(['en', 'es']).optional(),
  /**
   * The three fields of a signup from the resource hub. All optional and all
   * tolerant: a bad value reads as absent rather than refusing the completion,
   * which would trap the person in the wizard.
   */
  flow: z.enum(ONBOARDING_FLOWS).optional().catch(undefined),
  /** The slug of the playbook they were on their way to: it is emailed to them. */
  playbook: z.string().max(120).optional().catch(undefined),
  /** The language they were reading the hub in, when the link said so. */
  playbookLocale: z.enum(['en', 'es']).optional().catch(undefined),
  /**
   * `chat`: the first form is born in the chat with Dapti, so the completion
   * creates none (`template` is then only recorded). Tolerant like the hub
   * fields: a bad value reads as the template path.
   */
  start: z.enum(ONBOARDING_STARTS).optional().catch(undefined),
  /**
   * `false`: the signup is on its way somewhere else (a `next` destination such
   * as the landing's «Connect your agent»), so the chat does not lead this
   * person: the guided onboarding stays off (`guidedBy`) and their menu is
   * there at once. The name is from when the chat path built a demo form; no
   * value builds one any more. Tolerant like the fields above.
   */
  demo: z.boolean().optional().catch(undefined),
});
export type OnboardingCompleteInput = z.infer<typeof onboardingCompleteSchema>;
