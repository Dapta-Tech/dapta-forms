/**
 * Inbound acquisition context — the mapping in @quill/types between the URL's
 * snake_case tags and the camelCase shape stored on `account.attribution`.
 *
 * Tested from here rather than from the types package: `packages/types` ships no
 * test runner (its `test` script is a placeholder), and adding one would mean a
 * new devDependency plus a lockfile change in a PR that should stay surgical. The
 * web is the side that reads these tags off a real request, so this is the
 * closest real consumer.
 */
import { describe, it, expect } from 'vitest';
import { parseAttribution, attributionEventProps, attributionSchema, ATTRIBUTION_QUERY_KEYS } from '@quill/types';
import {
  attributionHandoffQuery,
  crossOriginReferer,
  referralCodeOfLink,
  sanitizeLandingDistinctId,
} from './attribution';

describe('parseAttribution — snake_case URL in, camelCase blob out', () => {
  it('maps the UTM set and the paid-click ids onto the stored field names', () => {
    // The landing appends snake_case (the ad-platform convention); the column
    // stores camelCase (what `attributionSchema` has always declared).
    expect(
      parseAttribution({
        utm_source: 'landing',
        utm_medium: 'cpc',
        utm_campaign: 'launch',
        utm_term: 'forms',
        utm_content: 'hero',
        gclid: 'abc123',
        fbclid: 'xyz789',
      }),
    ).toEqual({
      utmSource: 'landing',
      utmMedium: 'cpc',
      utmCampaign: 'launch',
      utmTerm: 'forms',
      utmContent: 'hero',
      gclid: 'abc123',
      fbclid: 'xyz789',
    });
  });

  it('produces a value the documented reader accepts', () => {
    // The whole point of collapsing to one schema: whatever the writer stores,
    // `attributionSchema.parse` must return it intact rather than stripping it to
    // `{}` because the casing disagreed.
    const parsed = parseAttribution({ utm_source: 'landing', gclid: 'abc' })!;
    expect(attributionSchema.parse(parsed)).toEqual(parsed);
  });

  it('drops any key not on the allowlist', () => {
    // The input is attacker-supplied — anyone can craft a link — and it lands in a
    // column that later feeds a CRM.
    expect(parseAttribution({ utm_source: 'x', evil: 'drop me', password: 'hunter2' })).toEqual({
      utmSource: 'x',
    });
  });

  it('returns null when nothing is present, so first touch is not burned', () => {
    // The column is write-once. Persisting `{}` on a direct visit would spend
    // first touch and the real campaign could never be recorded afterwards.
    expect(parseAttribution({})).toBeNull();
    expect(parseAttribution({ utm_source: '', utm_medium: '   ' })).toBeNull();
    expect(parseAttribution({ unrelated: 'value' })).toBeNull();
  });

  it('trims, and TRUNCATES rather than failing the whole parse', () => {
    // A single over-long value (a hostile URL, or just a very long fbclid) must
    // not discard the campaign alongside it.
    const out = parseAttribution({ utm_campaign: '  spaced  ', fbclid: 'a'.repeat(900) })!;
    expect(out.utmCampaign).toBe('spaced');
    expect(out.fbclid).toHaveLength(512);
  });

  it('never returns null because a value was too long', () => {
    // Guards the cap table against drifting past the schema's own `.max()`: if it
    // ever did, safeParse would fail and the whole payload would be dropped.
    const hostile = Object.fromEntries(ATTRIBUTION_QUERY_KEYS.map((k) => [k, 'z'.repeat(4096)]));
    expect(parseAttribution(hostile)).not.toBeNull();
  });

  it('takes the FIRST value of a repeated param', () => {
    // Last-wins would let an appended duplicate override the real campaign.
    expect(parseAttribution({ utm_source: ['real', 'injected'] })).toEqual({ utmSource: 'real' });
  });

  it('records referrer and landing path, which catch untagged in-product buttons', () => {
    expect(
      parseAttribution({ referrer: 'https://app.example.com/home', landing_path: '/admin' }),
    ).toEqual({
      referrer: 'https://app.example.com/home',
      landingPath: '/admin',
    });
  });
});

describe('attributionHandoffQuery — hop 1, the seam that already broke', () => {
  /** What the login route does with whatever hop 1 emitted. */
  const receive = (query: string) => {
    const sp = new URLSearchParams(query);
    return parseAttribution(Object.fromEntries([...new Set(sp.keys())].map((k) => [k, sp.getAll(k)])));
  };

  it('round-trips every tag through both hops', () => {
    // The regression this pins: emitting the PARSED (camelCase) shape here loses
    // every utm_* tag while gclid/fbclid survive, because only those two keys are
    // spelled the same in both casings. Nothing throws, no other test fails, and
    // the write-once claim is then spent on a half-empty blob.
    const query = attributionHandoffQuery(
      { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'launch', gclid: 'CJ0abc' },
      null,
      null,
    );
    expect(receive(query)).toEqual({
      utmSource: 'google',
      utmMedium: 'cpc',
      utmCampaign: 'launch',
      gclid: 'CJ0abc',
    });
  });

  it('emits nothing for an untagged visit, so no cookie is set downstream', () => {
    expect(attributionHandoffQuery({}, null, null)).toBe('');
    expect(attributionHandoffQuery({ unrelated: 'x' }, null, null)).toBe('');
  });

  it('carries a cross-origin referer and drops a same-origin one', () => {
    expect(receive(attributionHandoffQuery({}, 'https://ads.example.com/x', 'forms.example.com'))).toEqual(
      { referrer: 'https://ads.example.com/x' },
    );
    // Same origin says nothing, and storing it would spend first touch.
    expect(attributionHandoffQuery({}, 'https://forms.example.com/pricing', 'forms.example.com')).toBe('');
  });

  it('keeps the first of a repeated param across the hop', () => {
    expect(receive(attributionHandoffQuery({ utm_source: ['real', 'injected'] }, null, null))).toEqual({
      utmSource: 'real',
    });
  });

  it('caps a forwarded value so the redirect cannot carry a huge Location header', () => {
    const query = attributionHandoffQuery({ utm_source: 'a'.repeat(4096) }, null, null);
    expect(new URLSearchParams(query).get('utm_source')).toHaveLength(512);
  });

  it('carries the landing PostHog id beside the tags', () => {
    const query = attributionHandoffQuery(
      { utm_source: 'google', ph_id: '0198a1b2-c3d4-7e89' },
      null,
      null,
    );
    expect(new URLSearchParams(query).get('ph_id')).toBe('0198a1b2-c3d4-7e89');
    // ...and it never leaks into the attribution parse on the far side.
    expect(receive(query)).toEqual({ utmSource: 'google' });
  });

  it('an id alone is still worth a hop — it spends no claim', () => {
    // parseAttribution over an id-only query stays null, so the login route
    // parks no attribution cookie: nothing here can burn first touch.
    const query = attributionHandoffQuery({ ph_id: 'ph-abc' }, null, null);
    expect(query).toBe('ph_id=ph-abc');
    expect(receive(query)).toBeNull();
  });

  it('drops a hostile id rather than forwarding it', () => {
    expect(attributionHandoffQuery({ ph_id: '"><script>x' }, null, null)).toBe('');
    const query = attributionHandoffQuery({ utm_source: 'g', ph_id: '"><script>x' }, null, null);
    expect(new URLSearchParams(query).get('ph_id')).toBeNull();
  });
});

describe('sanitizeLandingDistinctId — attacker-composable, vendor-shaped', () => {
  it('accepts the shapes the landing snippet can actually mint', () => {
    expect(sanitizeLandingDistinctId('0198a1b2-c3d4-7e89-a1b2-c3d4e5f60718')).toBe(
      '0198a1b2-c3d4-7e89-a1b2-c3d4e5f60718',
    );
    expect(sanitizeLandingDistinctId('$device:0198a1b2-c3d4')).toBe('$device:0198a1b2-c3d4');
    expect(sanitizeLandingDistinctId('  ph-abc  ')).toBe('ph-abc');
  });

  it('refuses everything else', () => {
    expect(sanitizeLandingDistinctId(undefined)).toBeNull();
    expect(sanitizeLandingDistinctId('')).toBeNull();
    expect(sanitizeLandingDistinctId('a b')).toBeNull();
    expect(sanitizeLandingDistinctId('"><img src=x>')).toBeNull();
    expect(sanitizeLandingDistinctId('x'.repeat(201))).toBeNull();
  });

  it('takes the first of a repeated param, like every other inbound key', () => {
    expect(sanitizeLandingDistinctId(['real', 'injected'])).toBe('real');
  });
});

describe('crossOriginReferer', () => {
  it('treats a malformed referer as absent', () => {
    expect(crossOriginReferer('not a url', 'forms.example.com')).toBeUndefined();
    expect(crossOriginReferer(null, 'forms.example.com')).toBeUndefined();
  });

  it('keeps a referer when our own host is unknown', () => {
    // A self-host with no PUBLIC_APP_URL and no proxy headers: better to record the
    // referer than to silently treat every visit as internal.
    expect(crossOriginReferer('https://ads.example.com/x', null)).toBe('https://ads.example.com/x');
  });
});

describe('ref: the referral code rides the same hops as the UTMs', () => {
  /** What the login route does with whatever hop 1 emitted. */
  const receive = (query: string) => {
    const sp = new URLSearchParams(query);
    return parseAttribution(Object.fromEntries([...new Set(sp.keys())].map((k) => [k, sp.getAll(k)])));
  };

  it('is on the allowlist, stored as referralCode', () => {
    expect(ATTRIBUTION_QUERY_KEYS).toContain('ref');
    expect(parseAttribution({ ref: 'k7m2p9qx' })).toEqual({ referralCode: 'k7m2p9qx' });
    expect(parseAttribution({ ref: 'k7m2p9qx', utm_source: 'whatsapp' })).toEqual({
      referralCode: 'k7m2p9qx',
      utmSource: 'whatsapp',
    });
  });

  it('a bare referral link is worth a hop on its own, and survives both hops', () => {
    const query = attributionHandoffQuery({ ref: 'k7m2p9qx' }, null, null);
    expect(new URLSearchParams(query).get('ref')).toBe('k7m2p9qx');
    expect(receive(query)).toEqual({ referralCode: 'k7m2p9qx' });
  });

  it('keeps the first of a repeated ref and caps a hostile one', () => {
    expect(receive(attributionHandoffQuery({ ref: ['first', 'second'] }, null, null))).toEqual({ referralCode: 'first' });
    expect(parseAttribution({ ref: 'r'.repeat(500) })!.referralCode).toHaveLength(32);
  });
});

describe('resp: the id of the campaign response rides the same hops, and stops there', () => {
  const RESP = '3f2b8c1e-9a4d-4c2b-8e7f-0a1b2c3d4e5f';
  const receive = (query: string) => {
    const sp = new URLSearchParams(query);
    return parseAttribution(Object.fromEntries([...new Set(sp.keys())].map((k) => [k, sp.getAll(k)])));
  };

  it('is on the allowlist, stored lowercase as responseId beside the tags', () => {
    expect(ATTRIBUTION_QUERY_KEYS).toContain('resp');
    expect(parseAttribution({ resp: RESP.toUpperCase(), utm_source: 'recursos' })).toEqual({ responseId: RESP, utmSource: 'recursos' });
  });

  it('survives the root page hop and the login route', () => {
    const query = attributionHandoffQuery({ resp: RESP, utm_source: 'recursos', next: '/admin/playbooks/x' }, null, null);
    expect(new URLSearchParams(query).get('resp')).toBe(RESP);
    expect(receive(query)).toEqual({ responseId: RESP, utmSource: 'recursos' });
  });

  it('drops anything that is not a response id, and a junk one alone spends nothing', () => {
    expect(parseAttribution({ resp: 'not-an-id', utm_source: 'recursos' })).toEqual({ utmSource: 'recursos' });
    expect(parseAttribution({ resp: `${RESP}x` })).toBeNull();
    expect(parseAttribution({ resp: "1' OR '1'='1" })).toBeNull();
  });

  it('never rides an analytics event or the data layer', () => {
    expect(attributionEventProps({ responseId: RESP, utmSource: 'recursos' })).toEqual({ utm_source: 'recursos' });
  });
});

describe('referralCodeOfLink', () => {
  it('reads the code off a referral link, and nothing off anything else', () => {
    expect(referralCodeOfLink('https://landing.example.test/?ref=k7m2p9qx')).toBe('k7m2p9qx');
    expect(referralCodeOfLink('https://app.example.test/start?x=1&ref=k7m2p9qx')).toBe('k7m2p9qx');
    expect(referralCodeOfLink('https://landing.example.test/')).toBeNull();
    expect(referralCodeOfLink('not a url')).toBeNull();
    expect(referralCodeOfLink(undefined)).toBeNull();
  });
});
