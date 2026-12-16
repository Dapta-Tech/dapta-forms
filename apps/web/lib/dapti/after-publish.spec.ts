/**
 * The steps after the first form is published (`after-publish.ts`): where
 * each connection button leads, the embed code and the QR file name read off
 * the public link, and the order of the steps in the script.
 */
import { describe, expect, it } from 'vitest';
import { advanceScript, beforeBuild, startScript, type DaptiScriptState } from './script';
import { GENERAL_SCRIPT } from './script-general';
import { connectionHref, embedSnippet, publicPathOf, slugOfPublicUrl } from './after-publish';

const URL_ = 'https://forms.example.com/acme/f/autos-ejemplo';

describe('connectionHref', () => {
  it('opens the exact connection of that form: its CRM and email cards, never the general list or the questions', () => {
    expect(connectionHref('crm', 'f1')).toBe('/admin/forms/f1/edit?tab=connect&focus=crm');
    expect(connectionHref('email', 'f1')).toBe('/admin/forms/f1/edit?tab=connect&focus=emails');
    expect(connectionHref('crm', 'a/b')).toBe('/admin/forms/a%2Fb/edit?tab=connect&focus=crm');
  });

  it('opens the calendar card itself: a calendar is connected once for the workspace', () => {
    expect(connectionHref('calendar', 'f1')).toBe('/admin/integrations?focus=calendar');
  });
});

describe('the public link, read for the embed and the QR', () => {
  it('reads the path and the slug of the published link', () => {
    expect(publicPathOf(URL_)).toBe('/acme/f/autos-ejemplo');
    expect(slugOfPublicUrl(URL_)).toBe('autos-ejemplo');
    expect(slugOfPublicUrl('not a url')).toBe('form');
  });

  it('builds the same embed code as the builder: the form at ?embed=1 and embed.js, the title escaped', () => {
    expect(embedSnippet({ url: URL_, title: 'Autos "Ejemplo"' })).toBe(
      [
        '<iframe data-dapta-forms src="https://forms.example.com/acme/f/autos-ejemplo?embed=1"',
        '        title="Autos &quot;Ejemplo&quot;" loading="lazy"',
        '        style="width:100%;border:0;min-height:480px;"></iframe>',
        '<script src="https://forms.example.com/embed.js" async></script>',
      ].join('\n'),
    );
  });
});

describe('the steps after publishing, in the script', () => {
  const at = (step: string, data: Record<string, unknown> = {}): DaptiScriptState => ({
    ...startScript(GENERAL_SCRIPT, { start: 'leads', formId: 'f1', ...data }),
    step,
    trail: ['website', 'build', 'next'],
  });
  const published = { published: { formId: 'f1', url: URL_ } };

  it('a published form moves the next steps on to where to share it', () => {
    expect(advanceScript(GENERAL_SCRIPT, at('next', published), 'next').step).toBe('share');
    // Not published: nothing comes after the next steps.
    expect(advanceScript(GENERAL_SCRIPT, at('next'), 'next').status).toBe('done');
  });

  it('then the badge, only with the referral program to offer, then the connections, then the end', () => {
    expect(advanceScript(GENERAL_SCRIPT, at('share', { ...published, badgeOffer: true }), 'share').step).toBe('badge');
    expect(advanceScript(GENERAL_SCRIPT, at('share', { ...published, badgeOffer: false }), 'share').step).toBe('connect');
    expect(advanceScript(GENERAL_SCRIPT, at('badge', published), 'badge').step).toBe('connect');
    expect(advanceScript(GENERAL_SCRIPT, at('connect', published), 'connect')).toMatchObject({ status: 'done', endedBy: 'finished' });
  });

  it('none of them is before the build: what is typed there carries no onboarding context', () => {
    for (const step of ['share', 'badge', 'connect']) expect(beforeBuild(at(step, published))).toBe(false);
  });
});
