import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { getPublicForm } from '@/lib/api';
import { publicLocale } from '@/lib/locale';
import { canonicalFor, PUBLIC_FORM_ROBOTS } from '@/lib/public-form-path';
import { getMessages, t } from '@quill/shared';
import { resolveFormLayout, publicTitle } from '@quill/engine';
import { DocumentLang } from '@/components/document-lang';
import { formLoadsHubspotTracking, resolveTracking } from '@/components/tracking/resolve-tracking';
import { TrackingScripts } from '@/components/tracking/tracking-scripts';
import { EmbedHeightReporter } from '@/components/public/embed-height-reporter';
import { FormRenderer } from './form-renderer';
import { VerticalFormRenderer } from './vertical-form-renderer';

/**
 * SEO/OG metadata for the public form — the form name as the title and a
 * localized description (the form's cover subheadline when present, else a
 * templated fallback), and always `noindex` (see `PUBLIC_FORM_ROBOTS`).
 */
export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ accountCode: string; handle: string; slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const { accountCode, handle, slug } = await params;
  const form = await getPublicForm(accountCode, slug);
  if (!form) return { robots: PUBLIC_FORM_ROBOTS };
  const query = await searchParams;
  const lang = typeof query.lang === 'string' ? query.lang : undefined;
  // Never published (no live step): the page says only that, so the metadata
  // names nothing of the form either (not its private name, not its card).
  if (!Array.isArray(form.config.steps) || form.config.steps.length === 0) {
    const locale = await publicLocale(lang, form.config.language ?? null);
    return { title: getMessages(locale).renderer.notPublishedTitle, robots: PUBLIC_FORM_ROBOTS };
  }
  // NOTE: this function deliberately does NOT redirect, even though it runs
  // before the page and looks like the earlier, better place to do it. Next 16
  // has already begun streaming by the time either one resolves, so a redirect
  // thrown here comes out exactly as soft as the one in the page body: an RSC
  // payload plus a `<meta http-equiv="refresh">`, answered with 200. It would
  // buy nothing, and it would cost the tag below, because throwing means never
  // returning metadata at all. So the redirect stays in the page (for people,
  // whose browsers follow it) and this function keeps naming the canonical URL
  // (for everything that does not run scripts).
  // The same rule as the page body: ?lang, then the form's language, then
  // the browser. The description must agree with the page it describes.
  const locale = await publicLocale(lang, form.config.language ?? null);
  // The author-set public title wins over the private dashboard name.
  const title = publicTitle(form.config, form.name);
  const description =
    form.config.cover?.subheadline ?? t(getMessages(locale).growth.seoForm, { name: title });

  // An author-supplied card wins outright; otherwise the sibling
  // `opengraph-image` route renders one from the form's own branding, and Next
  // wires it up automatically when `images` is left undefined.
  const custom = form.config.branding?.ogImage?.trim();
  const images = custom ? [{ url: custom }] : undefined;

  // The one URL this form should be known by: the neutral segment and the
  // current slug. The middle segment is decorative (the lookup above is
  // `getPublicForm(accountCode, slug)`, so `/acme/anything-at-all/my-form`
  // serves the form), and because it is now a fixed word rather than whatever
  // was typed, naming it here is stable: every spelling points at the same
  // address instead of minting a "canonical" of its own.
  //
  // Emitted when the request is not already that URL: a retired slug (the
  // redirect beside it is client-side, so this is the only signal a crawler, a
  // link checker or a social unfurler gets), or a link that still names a
  // member, which keeps serving the form where it is. No query string on it: a
  // canonical naming `?utm_source=...` would ask crawlers to index a
  // campaign's copy of the page as the original.
  const { canonical } = canonicalFor({ accountCode, handle, slug }, form.slug);

  return {
    title,
    description,
    robots: PUBLIC_FORM_ROBOTS,
    ...(canonical ? { alternates: { canonical } } : {}),
    openGraph: { title, description, type: 'website', ...(images ? { images } : {}) },
    twitter: {
      // A generated 1200×630 card deserves the large format; only a form with
      // neither would fall back to the small one, and there is no such form.
      card: 'summary_large_image',
      title,
      description,
      ...(images ? { images } : {}),
    },
  };
}

/**
 * Re-serialize the query string for the canonical redirect, verbatim.
 *
 * Every parameter is forwarded, not a known subset, and this is the whole point
 * of the function. Dropping the query on OUR OWN redirect is precisely how the
 * platform lost campaign attribution once already: the UTMs never reached the
 * page they were pointed at, and the identity provider got the blame for weeks.
 * A renamed slug is the same trap with a fresh coat of paint, and it also
 * carries `?embed=1` (an iframe on someone else's site) and `?step=N` (a
 * half-finished form somebody bookmarked).
 *
 * Repeated keys are appended rather than collapsed: Next hands those over as an
 * array, and `?tag=a&tag=b` must arrive as it left.
 */
function searchSuffix(query: Record<string, string | string[] | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (Array.isArray(value)) for (const one of value) params.append(key, one);
    else if (value !== undefined) params.append(key, value);
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

/**
 * Send a retired slug to the form's current URL, or return and let the caller
 * carry on. `canonical` is the slug the API reports for the form itself, which
 * differs from the requested one only when the alias ledger resolved it (the
 * author renamed the link; see migration 0017).
 *
 * The target is always the neutral `/{accountCode}/f/{slug}`, whatever middle
 * segment the visitor arrived with: a redirect we issue must not hand a
 * member's name back, and it keeps visitor input out of the `Location` header
 * (a handle of `%0d%0a` arrives decoded, as a real CRLF, and once made Node
 * answer 500). `accountCode` is still forwarded as it arrived, encoded: a
 * retired ACCOUNT code resolves transparently today, with no redirect
 * anywhere, and quietly rewriting it here would be a second behaviour change
 * smuggled in beside this one.
 */
function redirectToCanonical(
  route: { accountCode: string; handle: string; slug: string },
  canonical: string,
  query: Record<string, string | string[] | undefined>,
): void {
  const { redirect } = canonicalFor(route, canonical);
  if (redirect) permanentRedirect(`${redirect}${searchSuffix(query)}`);
}

// Public form page. The Server Component fetches the published config; the
// interactive multi-step flow is a client island (FormRenderer).
export default async function PublicFormPage({
  params,
  searchParams,
}: {
  params: Promise<{ accountCode: string; handle: string; slug: string }>;
  // Typed wide, not as { lang, embed }: the redirect below has to forward
  // EVERY parameter it was given, including ones this page never reads.
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { accountCode, handle, slug } = await params;
  const query = await searchParams;
  const lang = typeof query.lang === 'string' ? query.lang : undefined;
  // Embedded render (?embed=1): same form, sized by its content instead of the
  // viewport, reporting its height to the host page's embed.js (iframe embeds).
  const embedded = query.embed === '1';

  const form = await getPublicForm(accountCode, slug);
  if (!form) notFound();
  // ?lang, then the form's own language (Auto = absent), then the browser.
  const locale = await publicLocale(lang, form.config.language ?? null);

  // Reached through a slug this form USED to answer to: the author renamed the
  // link and the alias ledger resolved the old one (see migration 0017). Move
  // the visitor onto the current URL rather than leaving the form living at two
  // addresses. Next resolves this on the client (see the note in
  // `generateMetadata`), so it moves a browser and nothing else; the canonical
  // tag is what speaks to everything else. A link that only names a member in
  // the middle segment is NOT moved: it serves the form where it is and leaves
  // the correction to that tag (see `canonicalFor`).
  redirectToCanonical({ accountCode, handle, slug }, form.slug, query);

  // Never published: the live version has no steps (the form was created
  // unpublished, or is still blank). Its draft is never read here, so nothing
  // of it can leak; the link says the form is not published instead of
  // drawing an empty form, and loads none of its tracking.
  if (!Array.isArray(form.config.steps) || form.config.steps.length === 0) {
    const m = getMessages(locale).renderer;
    return (
      <div lang={locale} className={embedded ? 'pf-embed-root' : undefined}>
        <DocumentLang locale={locale} />
        {embedded ? <EmbedHeightReporter /> : null}
        {/* Embedded, the reporter measures this root: a viewport min-height
            would pin the host's frame open, so the notice keeps its own size. */}
        <main
          data-testid="form-not-published"
          className={`mx-auto flex max-w-md flex-col items-center justify-center gap-3 px-6 text-center ${
            embedded ? 'py-12' : 'min-h-dvh'
          }`}
        >
          <h1 className="text-2xl font-semibold">{m.notPublishedTitle}</h1>
          <p className="text-muted-foreground">{m.notPublishedBody}</p>
        </main>
      </div>
    );
  }

  // Third-party tags for the PUBLIC page only (admin renders none): per-form
  // config.tracking over NEXT_PUBLIC_* env defaults; nothing configured
  // renders nothing (zero third-party requests).
  const tracking = resolveTracking(form.config.tracking);

  // The config decides the presentation: slides (the original one-question-per-
  // screen walk) or vertical (one page). Same engine, same submit contract.
  const Renderer = resolveFormLayout(form.config) === 'vertical' ? VerticalFormRenderer : FormRenderer;

  return (
    <>
      <DocumentLang locale={locale} />
      <TrackingScripts tracking={tracking} />
      {embedded ? <EmbedHeightReporter /> : null}
      {/* The wrapper class relaxes the renderers' viewport-height rules so the
          document's height IS the content's — what the reporter measures. */}
      {/* The form's OWN language, declared on its subtree.
          `<html lang>` in the root layout carries the ADMIN's choice, which a
          respondent never made and usually has no cookie for. Stamping it here
          means a Spanish form reached with `?lang=es` is announced as Spanish to
          a screen reader and offered to a translator as Spanish, whatever the
          document element says, and an author previewing their own form does not
          relabel it with their dashboard preference. `DocumentLang` puts it on
          the document too, where the browser's translator reads it. */}
      <div lang={locale} className={embedded ? 'pf-embed-root' : undefined}>
        {/* The "Made with dForms" attribution is NOT a document footer:
            the renderers place it inside `.pf` themselves. As a sibling here it
            started exactly where the first `100dvh` viewport ended, so it was
            below the fold on every slides form and past the whole scroll on a
            vertical one. See `components/made-with-badge.tsx`. */}
        <Renderer
          accountCode={accountCode}
          slug={slug}
          name={publicTitle(form.config, form.name)}
          config={form.config}
          locale={locale}
          uploadMaxMb={form.uploadMaxMb}
          // Spam protection: present only when the API says this form's final
          // submit must pass the human check. The builder preview never passes it.
          captcha={form.captcha}
          // The page it is answered on goes with each submit (#199). Whether a
          // direct link may send its own HubSpot cookie is the FORM's tracking
          // ID, never the deployment default: that code only runs here because
          // this form asked for it.
          visitCapture={{ hubspotTracking: formLoadsHubspotTracking(form.config.tracking) }}
          // A reload of this tab picks the response in progress back up. The
          // builder preview never passes it.
          resume
          // The workspace's "Made with dForms" setting, as the API decided it.
          // Absent on an older API: the renderers then show it, as before.
          showAttribution={form.showAttribution}
        />
      </div>
    </>
  );
}
