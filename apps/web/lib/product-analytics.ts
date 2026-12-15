/**
 * PRODUCT ANALYTICS — this deployment's own telemetry about the people who USE
 * Dapta Forms (the admin dashboard), resolved from env and driven from the
 * browser.
 *
 * Not to be confused with `components/tracking/` — that renders the marketing
 * pixels a form OWNER configures on their own PUBLIC form page to measure THEIR
 * respondents. Different audience, different keys, different surface. This
 * module never runs on a public form page; respondents are not our users and
 * are never captured here.
 *
 * Zero new dependencies: the vendor's documented loader stub is inlined the
 * same way `tracking-scripts.tsx` does it, rather than pulling `posthog-js`
 * into an open-source repo for a feature that ships OFF.
 */

import { deploymentEnvironment, type DeploymentEnvironment } from '@quill/shared';
import { REPLAY_OPTIONS_JS, REPLAY_PRIVACY_JS } from './replay-privacy';

/**
 * The cookie that carries the browser's analytics session id to the server.
 * Written by the snippet below, read by `analytics-session.ts`.
 */
export const ANALYTICS_SESSION_COOKIE = 'quill_ph_session';

/** Vendor default ingestion host, used when nothing is configured. */
export const DEFAULT_ANALYTICS_HOST = 'https://us.i.posthog.com';

/**
 * Every event name this product emits carries this prefix — the browser half of
 * the same rule the API enforces in `AnalyticsEffects`. Telemetry lands in an
 * analytics project SHARED with the rest of Dapta, so an unprefixed name would
 * silently merge with another product's event of the same name.
 */
const EVENT_PREFIX = 'forms_';

/** Resolved browser-side analytics config. `key: null` means "off". */
export interface ResolvedProductAnalytics {
  /** Write-only ingestion key; null = analytics disabled, render nothing. */
  key: string | null;
  host: string;
  /**
   * Which deployment this is (`prd`, `dev` or `local`), from the host of
   * PUBLIC_APP_URL: the same verdict the API stamps on its own events.
   */
  environment: DeploymentEnvironment;
}

/** Environment shape — injectable so the resolve stays a pure, testable function. */
export type ProductAnalyticsEnv = Partial<
  Record<
    'NEXT_PUBLIC_PRODUCT_ANALYTICS_KEY' | 'NEXT_PUBLIC_PRODUCT_ANALYTICS_HOST' | 'PUBLIC_APP_URL',
    string | undefined
  >
>;

/** Who the events are about. Mirrors the fields `/v1/me` already returns. */
export interface AnalyticsIdentity {
  /** The member's email — the distinct id, shared with the rest of Dapta. */
  email: string | null;
  memberId: string;
  accountId: string;
  accountCode: string;
  role: string;
  /**
   * The account's first-touch acquisition tags, attached as GROUP properties so
   * every workspace-level funnel is sliceable by campaign. Absent for direct
   * traffic and for accounts that predate attribution — which is why they are
   * only registered when present (see `identifyMember`).
   */
  attribution?: Record<string, string | number | null | undefined> | null;
  /**
   * The landing's PostHog anonymous id, read back from the `quill_ph_id` cookie
   * the login route parked. Present only in the minutes after a login that
   * started on a landing CTA; aliased onto the person exactly once (see
   * `identifyMember`) so the landing visit and the platform session stop being
   * two unrelated people.
   */
  landingDistinctId?: string | null;
  /**
   * The person's referral code while the referral program is on (read off
   * their link in `/v1/me.referral`), set on the person as `referral_code`.
   * The API sets `referred_by` on each invitee, so the two join per referrer.
   */
  referralCode?: string | null;
}

/**
 * The attribution fields worth carrying into the analytics vendor, re-keyed to
 * the snake_case every other property here uses.
 *
 * An allowlist, not a copy of the blob: the column also holds `gclid`/`fbclid`,
 * which are per-click ids. Those would give each account a unique group-property
 * value, which is useless for grouping and needless data to hand a third party.
 */
const GROUP_ATTRIBUTION_FIELDS = [
  ['utmSource', 'utm_source'],
  ['utmMedium', 'utm_medium'],
  ['utmCampaign', 'utm_campaign'],
  ['utmContent', 'utm_content'],
  ['utmTerm', 'utm_term'],
] as const;

function clean(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Read the deployment's analytics config. Runs in a Server Component (env is
 * read at request time, server-side), so nothing here touches `window`.
 */
export function resolveProductAnalytics(
  // Cast: ProcessEnv only has an index signature, which TypeScript's weak-type
  // check rejects against the all-optional env type despite being compatible.
  env: ProductAnalyticsEnv = process.env as ProductAnalyticsEnv,
): ResolvedProductAnalytics {
  return {
    key: clean(env.NEXT_PUBLIC_PRODUCT_ANALYTICS_KEY),
    host: clean(env.NEXT_PUBLIC_PRODUCT_ANALYTICS_HOST) ?? DEFAULT_ANALYTICS_HOST,
    // PUBLIC_APP_URL is read at request time (it is not a NEXT_PUBLIC_ value),
    // so one image built once still tags each deployment by its own host.
    environment: deploymentEnvironment(env.PUBLIC_APP_URL),
  };
}

/**
 * Serialize a value for interpolation into an inline JS snippet. JSON encoding
 * neutralizes quotes/backslashes; escaping `<` prevents `</script>` breakout.
 */
function js(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

/**
 * The vendor loader stub + init for the ADMIN dashboard.
 *
 * `capture_pageview` is left ON (unlike the public form page, which is a
 * single-route multi-step SPA where one manual pageview is correct). The admin
 * is a genuine multi-route app: every navigation is a real page and its own
 * event, which is what makes "what does this account actually use" answerable
 * without instrumenting a single screen.
 *
 * `person_profiles: 'always'` so a member gets a person record even before
 * their first identified event, keeping the pre-login part of the session
 * attached to them.
 *
 * `environment` goes on EVERY event, autocaptured ones included, through
 * `before_send` rather than `register`. A registered super property is
 * persisted in the vendor's cookie, which this app shares on the apex domain
 * with the landing and with the other deployments: a development visit would
 * then label the next landing or production event `dev`, and the first
 * pageview of a session would still carry the previous deployment's value,
 * since it fires before a queued `register` replays. `before_send` is set at
 * init, persists nothing, and runs on each event as it leaves.
 *
 * Credentials and respondents' answers stay out of both the recordings and the
 * autocaptured events: `replay-privacy.ts` holds the rules and the mark a
 * screen puts on what it must hide. The browser console is not recorded: what
 * a library or the browser logs cannot be masked. Feature flags are off: the
 * admin reads none, and their request sends the first address this browser
 * opened, filters and all, without going through `before_send`. A survey or an
 * experiment targeted by flag needs that address cleaned first.
 */
export function buildAnalyticsSnippet(
  key: string,
  host: string,
  environment: DeploymentEnvironment,
): string {
  return (
    `!function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.crossOrigin="anonymous",p.async=!0,p.src=s.api_host.replace(".i.posthog.com","-assets.i.posthog.com")+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],u.toString=function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e},u.people.toString=function(){return u.toString(1)+".people (stub)"},o="init capture register register_once register_for_session unregister unregister_for_session getFeatureFlag getFeatureFlagPayload isFeatureEnabled reloadFeatureFlags updateEarlyAccessFeatureEnrollment getEarlyAccessFeatures on onFeatureFlags onSessionId getSurveys getActiveMatchingSurveys renderSurvey canRenderSurvey identify setPersonProperties group resetGroups setPersonPropertiesForFlags resetPersonPropertiesForFlags setGroupPropertiesForFlags resetGroupPropertiesForFlags reset get_distinct_id getGroups get_session_id get_session_replay_url alias set_config startSessionRecording stopSessionRecording sessionRecordingStarted captureException loadToolbar get_property getSessionProperty createPersonProfile opt_in_capturing opt_out_capturing has_opted_in_capturing has_opted_out_capturing clear_opt_in_out_capturing debug".split(" "),n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);` +
    // `loaded` runs once the real library is in place; a listener queued on the
    // stub before that is dropped and never fires. The listener mirrors the
    // live session id into a first-party cookie the server can read, so the
    // API's events link to this session's recording. It fires again on every
    // rotation, so the cookie never names a session that has ended.
    `!function(p){posthog.init(${js(key)},{api_host:${js(host)},person_profiles:'always',advanced_disable_feature_flags:true,enable_recording_console_log:false,session_recording:${REPLAY_OPTIONS_JS},before_send:function(e){p.event(e);if(e&&e.properties)e.properties.environment=${js(environment)};return e},loaded:function(ph){ph.onSessionId(function(id){document.cookie=${js(`${ANALYTICS_SESSION_COOKIE}=`)}+encodeURIComponent(id)+';path=/;SameSite=Lax'+(location.protocol==='https:'?';Secure':'')})}})}(${REPLAY_PRIVACY_JS});`
  );
}

/**
 * The minimal slice of the vendor's browser API this app calls. Typed by hand
 * because the loader stub installs `window.posthog` — there is no npm package
 * to import types from, and every method here exists on the stub's queue so it
 * is safe to call before the real script finishes loading.
 */
interface PosthogBrowser {
  identify(distinctId: string, properties?: Record<string, unknown>): void;
  alias(alias: string, original?: string): void;
  register(properties: Record<string, unknown>): void;
  group(type: string, key: string, properties?: Record<string, unknown>): void;
  capture(event: string, properties?: Record<string, unknown>): void;
  reset(): void;
}

function client(): PosthogBrowser | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { posthog?: PosthogBrowser }).posthog ?? null;
}

/**
 * Attach the identity to the current browser session.
 *
 * Three calls, each load-bearing:
 *
 *  - `identify(email)` — EMAIL, not member id, and deliberately so. The Dapta
 *    admin panel identifies people by email too, so a Dapta user who arrives at
 *    Forms is ONE person across both products and the "saw Forms in the admin
 *    panel → signed up" funnel is answerable at all. Keying on member id would
 *    make the same human two unrelated people.
 *  - `register(...)` — SUPER properties, merged into every event automatically,
 *    including the ones the vendor captures on its own (pageviews, clicks). The
 *    alternative (attaching them per manual capture) leaves autocaptured events
 *    unattributed, so "what did this account do" silently excludes most of the
 *    activity.
 *  - `group('forms_account', ...)` — activation belongs to a WORKSPACE, not a
 *    person. Without a group, account-level funnels can only be approximated by
 *    filtering a property. `forms_account` rather than `account` keeps our id
 *    space from colliding with another Dapta product's in the shared project.
 */
export function identifyMember(identity: AnalyticsIdentity): void {
  const ph = client();
  if (!ph || !identity.email) return;
  ph.identify(identity.email, {
    // The email as a person PROPERTY, not only as the distinct id: person lists
    // and recordings display the `email` property, so without it every Forms
    // user who never opened the Dapta app shows up as a bare id.
    email: identity.email,
    member_id: identity.memberId,
    account_id: identity.accountId,
    role: identity.role,
    ...(identity.referralCode ? { referral_code: identity.referralCode } : {}),
  });
  aliasLandingVisit(ph, identity.landingDistinctId, identity.email);
  ph.register({
    product: 'forms',
    account_id: identity.accountId,
    account_code: identity.accountCode,
    member_id: identity.memberId,
    role: identity.role,
  });
  ph.group('forms_account', identity.accountId, {
    account_code: identity.accountCode,
    // Campaign tags ride on the GROUP, not the person, because that is what
    // they describe: the workspace was acquired from a campaign, and every
    // member who later joins it inherits that fact. Attaching them per-event
    // instead would leave the vendor's autocaptured events unattributed, so
    // "which campaign produced accounts that finished onboarding" would only be
    // answerable across the handful of events we hand-instrument.
    ...campaignProperties(identity.attribution),
  });
}

/**
 * Join the landing visit to the person, once per landing id per browser.
 *
 * `alias(landingId)` files the landing's anonymous id under the person the
 * session just identified as — the cross-domain stitch the vendor's cookie
 * cannot make on its own. The landing id is never an identified id (the landing
 * has nobody to identify), which is exactly the case alias exists for.
 *
 * The latch is `localStorage`, keyed by the landing id itself: the cookie that
 * carries the id lives ten minutes and nothing can delete it server-side, so
 * every render inside that window would otherwise re-send the merge. When
 * storage is blocked the alias fires anyway — the vendor drops a repeated
 * merge on the floor, and a join that never happens is the only real loss.
 *
 * The person's email is passed as the alias ORIGINAL on purpose. Called from
 * the stub, the vendor replays queued `alias` calls before `identify`, so a
 * one-argument alias would resolve "the current id" to the landing id itself
 * (the landing and the app share one cookie on the apex domain). The vendor
 * then identifies the browser AS the landing id, and the later
 * `identify(email)` never merges: the visit and its recording end up on a
 * person with no email. With the original named, the order no longer matters.
 */
function aliasLandingVisit(
  ph: PosthogBrowser,
  landingId: string | null | undefined,
  email: string,
): void {
  // Aliasing an id to itself is a no-op the vendor turns into an identify.
  if (!landingId || landingId === email) return;
  try {
    const key = `dapta_forms_ph_alias:${landingId}`;
    if (window.localStorage.getItem(key)) return;
    window.localStorage.setItem(key, '1');
  } catch {
    // Private mode: fall through and alias anyway.
  }
  ph.alias(landingId, email);
}

/**
 * The campaign subset of the attribution blob, snake_cased (`utm_source`, ...).
 * Empty when absent. The account's FIRST touch, as `/v1/me` returns it: set on
 * the `forms_account` group, and on the events a page that already holds `me`
 * wants sliceable by campaign without a group join (the playbooks').
 */
export function campaignProperties(
  attribution: AnalyticsIdentity['attribution'],
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!attribution) return out;
  for (const [field, key] of GROUP_ATTRIBUTION_FIELDS) {
    const value = attribution[field];
    // Only non-empty STRINGS: the blob also carries a numeric `firstSeenAt`, and
    // a number arriving where a tag is expected would break grouping silently.
    if (typeof value === 'string' && value) out[key] = value;
  }
  return out;
}

/**
 * Emit one product-analytics event. The `forms_` prefix is added here, never at
 * the call site. A no-op when analytics is off or the script has not loaded —
 * telemetry never throws into a user-facing path.
 */
export function captureEvent(event: string, properties?: Record<string, unknown>): void {
  client()?.capture(`${EVENT_PREFIX}${event}`, properties);
}

/**
 * Drop the current identity. MUST run on logout: without it the next person to
 * use this browser inherits the previous member's distinct id and their events
 * are silently attributed to someone else.
 */
export function resetAnalytics(): void {
  client()?.reset();
}
