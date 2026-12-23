// @vitest-environment happy-dom
/**
 * The masks of the recordings and the autocaptured events, run as the browser
 * runs them: from the source the loader snippet carries.
 */
import { describe, expect, it } from 'vitest';
import { apiQueryString } from '@/app/admin/forms/[id]/submissions/filters';
import { PRIVATE, REPLAY_OPTIONS_JS, REPLAY_PRIVACY_JS } from './replay-privacy';

interface Privacy {
  text(s: string, e?: Element | null): string;
  input(s: string, e?: Element | null): string;
  attr(n: string, v: string, e?: Element | null): string;
  address(s: string): string;
  event(e: unknown): unknown;
}

const privacy = new Function(`return ${REPLAY_PRIVACY_JS}`)() as Privacy;

function el(html: string, selector = '[data-at]'): Element {
  document.body.innerHTML = html;
  return document.querySelector(selector)!;
}

const HOOK = 'https://hooks.example.com/catch/12/abc?api_key=s3cr3t';
/** A file preview as the API signs it: the original name rides in the query. */
const FILE =
  'https://files.example.com/uploads/a/9f3c.pdf?X-Amz-Expires=300&X-Amz-Signature=abc123&response-content-disposition=inline%3B%20filename%3D%22Ana%20Ruiz%20CV.pdf%22%3B%20filename%2A%3DUTF-8%27%27Ana%2520Ruiz.pdf&response-content-type=application%2Fpdf';

describe('the mark', () => {
  const marked = () => el(`<div class="x ${PRIVATE}"><a data-at href="/x">Blue</a></div>`);

  it('stars the text inside it and keeps its shape', () => {
    expect(privacy.text('Ana Ruiz', marked())).toBe('*** ****');
  });

  it('stars the attributes that hold words or addresses, not the layout', () => {
    for (const name of ['title', 'href', 'src', 'alt', 'value', 'aria-label', 'placeholder', 'data-value', 'srcdoc'])
      expect(privacy.attr(name, 'Blue', marked()), name).toBe('****');
    for (const name of ['class', 'style', 'id', 'type', 'd', 'viewBox']) expect(privacy.attr(name, 'Blue', marked()), name).toBe('Blue');
  });

  it('stars what it cannot place', () => {
    expect(privacy.text('Ana', null)).toBe('***');
    expect(privacy.input('Ana', undefined)).toBe('***');
    expect(privacy.attr('title', 'Ana', undefined)).toBe('***');
  });
});

describe('inputs', () => {
  it('are starred with no mark at all', () => {
    expect(privacy.input('Ana', el('<input data-at>'))).toBe('***');
  });

  it('read inside the readable mark, except a password or one inside the mark', () => {
    expect(privacy.input('What is your name?', el('<div data-replay-readable><textarea data-at></textarea></div>'))).toBe('What is your name?');
    expect(privacy.input('abc', el('<div data-replay-readable><input type="password" data-at></div>'))).toBe('***');
    expect(privacy.input('abc', el(`<div data-replay-readable><input class="${PRIVATE}" data-at></div>`))).toBe('***');
  });
});

describe('inside the readable mark', () => {
  const inside = () => el('<div data-replay-readable><textarea data-at></textarea></div>');

  it('a link of this app keeps its page; another site shows its host, for it may be a private endpoint', () => {
    const own = `Cambia ${location.origin}/f/citas`;
    const endpoint = 'Envía las respuestas a https://api.example.com/v1/leads/acme?x=1';
    for (const read of [privacy.input, privacy.text, (v: string, e: Element) => privacy.attr('title', v, e)]) {
      expect(read(own, inside())).toBe(own);
      expect(read(endpoint, inside())).toMatch(/^Envía las respuestas a https:\/\/api\.example\.com\*+$/);
    }
    const a = el('<div data-replay-readable><a data-at></a></div>');
    expect(privacy.attr('href', 'https://api.example.com/v1/leads/acme', a)).not.toContain('leads');
    expect(privacy.attr('href', `${location.origin}/f/citas`, a)).toBe(`${location.origin}/f/citas`);
  });

  it('a click on a link there sends the host only', () => {
    const url = 'https://api.example.com/v1/leads/acme';
    const e = {
      event: '$autocapture',
      properties: {
        $external_click_url: url,
        $elements_chain: `a:attr__href="${url}"nth-child="1"text="Ver";section.md:w-10:attr__data-replay-readable=""nth-child="2"`,
      },
    };
    const out = JSON.stringify(privacy.event(e));
    expect(out).toContain('api.example.com');
    expect(out).not.toContain('leads');
    expect(out).toContain('section.md:w-10');
    // The next event, from outside the mark, keeps the page of a docs link.
    const docs = 'https://docs.example.com/forms/share';
    expect(JSON.stringify(privacy.event({ event: '$autocapture', properties: { $external_click_url: docs } }))).toContain(docs);
  });

  it('an email or a phone field is starred at every keystroke, and an email in a text from its @', () => {
    for (const type of ['email', 'tel', 'password']) {
      const field = el(`<div data-replay-readable><input type="${type}" data-at></div>`);
      for (const s of ['a', 'ana', 'ana@exam', 'ana@example.com', '300555']) expect(privacy.input(s, field), type).toBe('*'.repeat(s.length));
    }
    expect(privacy.input('Avísale a ana@exam', inside())).toBe('Avísale a ********');
    // A recall token of the builder is not an email.
    expect(privacy.input('Hola @first_name', inside())).toBe('Hola @first_name');
  });

  it('webhooks, keys and emails stay starred', () => {
    for (const read of [privacy.input, privacy.text]) {
      const out = read(`Send ana@example.com to ${HOOK} with whsec_9f8e7d6c5b4a and A1b2C3d4E5f6G7h8I9j0K1, or https://example.com/t/A1b2C3d4E5f6G7h8I9j0K1`, inside());
      expect(out).not.toMatch(/ana@|catch|s3cr3t|9f8e|A1b2/);
      expect(out).toMatch(/^Send \*+ to https:\/\/hooks\.example\.com/);
    }
  });

  it('gives way to the private mark', () => {
    expect(privacy.text('Ana', el(`<div data-replay-readable><p class="${PRIVATE}" data-at></p></div>`))).toBe('***');
  });
});

describe('unmarked text', () => {
  const p = () => el('<p data-at></p>');

  it('reads as written', () => {
    for (const s of ['Create a form for my dental clinic', 'Crea un formulario: 5 preguntas, 2026-12-15 10:30', 'dforms.ai/f/demo'])
      expect(privacy.text(s, p())).toBe(s);
  });

  it('loses emails, keys and web addresses past their host', () => {
    const out = privacy.text(`Send ana@example.com to ${HOOK} with whsec_9f8e7d6c5b4a and A1b2C3d4E5f6G7h8I9j0K1`, p());
    expect(out).not.toMatch(/ana@|example\.com to|catch|s3cr3t|9f8e|A1b2/);
    expect(out).toContain('https://hooks.example.com');
    expect(out).toMatch(/^Send \*+ to /);
  });

  it('loses the key of a path with no host, as an endpoint echoes it', () => {
    const out = privacy.text('Cannot POST /hooks/sales?api_key=Kd93jfa82&page=2', p());
    expect(out).toBe('Cannot POST /hooks/sales?api_key=***&page=2');
  });
});

describe('unmarked attributes', () => {
  it('keep in-app links and pictures, without the filters of the address', () => {
    const a = el('<a data-at></a>');
    expect(privacy.attr('href', '/admin/forms/cm4x8k2p90001abcd1234efgh/edit?tab=connect', a)).toBe('/admin/forms/cm4x8k2p90001abcd1234efgh/edit?tab=connect');
    const own = `${location.origin}/admin/forms/3b2c1a00-0000-4000-8000-00000000e201/submissions`;
    expect(privacy.attr('href', `${own}?search=Ana`, a)).toBe(`${own}?search=***`);
    expect(privacy.attr('href', '?f.city=Lima&search=Ana&offset=25', a)).toBe('?f.city=***&search=***&offset=25');
    expect(privacy.attr('src', 'data:image/png;base64,AAAA', el('<img data-at>'))).toBe('data:image/png;base64,AAAA');
  });

  it('keep a docs link and lose a webhook or a key in a path', () => {
    const a = el('<a data-at></a>');
    expect(privacy.attr('href', 'https://docs.example.com/forms/share', a)).toBe('https://docs.example.com/forms/share');
    expect(privacy.attr('href', HOOK, a)).not.toMatch(/catch|s3cr3t/);
    expect(privacy.attr('href', 'https://example.com/t/A1b2C3d4E5f6G7h8I9j0K1', a)).not.toContain('A1b2');
  });
});

describe('the Export link of a filtered view', () => {
  const href = `/admin/forms/1/submissions/export${apiQueryString({ answers: JSON.stringify({ role: ['Nurse'] }), search: 'Ana', sort: 'oldest' })}`;

  it('carries neither the answers nor the search, in a recording or a click', () => {
    expect(href).toContain('Nurse');
    expect(privacy.attr('href', href, el('<a data-at></a>'))).toBe('/admin/forms/1/submissions/export?answers=***&search=***&sort=oldest');
    const e = { event: '$autocapture', properties: { $elements: [{ attr__href: href }], $elements_chain: `a:attr__href="${href}"nth-child="1"` } };
    const out = JSON.stringify(privacy.event(e));
    expect(out).not.toMatch(/Nurse|Ana/);
    expect(out).toContain('sort=oldest');
  });
});

describe('events', () => {
  it('lose an answer or a search in any address, in values and in keys', () => {
    const at = 'https://app.example.com/admin/forms/1/submissions?f.city=Lima&search=Ana%20Ruiz&sort=oldest';
    const e = {
      event: '$pageview',
      properties: { $current_url: at, $referrer: at, $heatmap_data: { [at]: [{ x: 1 }] }, count: 3, on: true, none: null },
      $set: { $current_url: at, email: 'member@example.com' },
      $set_once: { $initial_current_url: at },
    };
    const out = JSON.stringify(privacy.event(e));
    expect(out).not.toMatch(/Lima|Ana/);
    expect(out).toContain('sort=oldest');
    // Who the MEMBER is stays: it is how the person is found.
    expect(out).toContain('member@example.com');
    expect(e.properties).toMatchObject({ count: 3, on: true, none: null });
  });

  it('lose emails, keys and webhooks in what autocapture read', () => {
    const e = {
      event: '$autocapture',
      properties: {
        $el_text: 'Copy ana@example.com',
        $external_click_url: HOOK,
        $elements: [{ tag_name: 'a', $el_text: HOOK, attr__href: HOOK, attr__title: 'ana@example.com', attr__class: 'md:w-10' }],
        $elements_chain: `a.md:w-10:attr__class="md:w-10"attr__href="${HOOK}"attr__title="A1b2C3d4E5f6G7h8I9j0K1"nth-child="1"text="ana@example.com";div:nth-child="2"`,
      },
    };
    const out = JSON.stringify(privacy.event(e));
    expect(out).not.toMatch(/ana@|catch|s3cr3t|A1b2/);
    expect(e.properties.$elements[0]).toMatchObject({ tag_name: 'a', attr__class: 'md:w-10' });
    expect(e.properties.$elements_chain).toMatch(/^a\.md:w-10:attr__class="md:w-10"attr__href="https:\/\/hooks\.example\.com/);
    expect(e.properties.$elements_chain).toContain('nth-child="1"');
  });

  it('leave the recorder’s own event and odd values alone', () => {
    const snapshot = { event: '$snapshot', properties: { $snapshot_data: [{ data: 'x?search=1' }] } };
    expect(privacy.event(snapshot)).toBe(snapshot);
    expect(snapshot.properties.$snapshot_data[0]!.data).toBe('x?search=1');
    expect(privacy.event(null)).toBeNull();
    expect(privacy.event({ event: 'x' })).toEqual({ event: 'x' });
  });
});

describe('the recorder options', () => {
  const options = new Function('p', `return ${REPLAY_OPTIONS_JS}`)(privacy) as Record<string, unknown> & {
    maskCapturedNetworkRequestFn(r: { name?: string }): { name?: string };
  };

  it('decide the masking here, whatever the analytics project is set to', () => {
    expect(options).toMatchObject({
      maskAllInputs: true,
      maskTextSelector: '*',
      maskAllElementAttributes: false,
      recordHeaders: false,
      recordBody: false,
      captureJsonLd: false,
    });
    expect(options.maskTextFn).toBe(privacy.text);
    expect(options.maskInputFn).toBe(privacy.input);
    expect(options.maskAttributeFn).toBe(privacy.attr);
  });

  it('clean the page addresses and the requests the recorder lists', () => {
    expect(options.maskCapturedNetworkRequestFn({ name: `${location.origin}/x?search=Ana&a=1` }).name).toBe(`${location.origin}/x?search=***&a=1`);
    expect(options.maskCapturedNetworkRequestFn({ name: '/x?search=Ana&a=1' }).name).toBe('/x?search=***&a=1');
  });

  it('keep no query of a request to another site', () => {
    expect(options.maskCapturedNetworkRequestFn({ name: FILE }).name).toBe('https://files.example.com/uploads/a/9f3c.pdf?***');
    expect(options.maskCapturedNetworkRequestFn({ name: 'https://cdn.example.com/a.js' }).name).toBe('https://cdn.example.com/a.js');
  });

  it('hide the name of an uploaded file in any address', () => {
    expect(privacy.address(FILE)).not.toMatch(/Ana|Ruiz|abc123/);
    expect(privacy.attr('src', FILE, el('<img data-at>'))).not.toMatch(/Ana|Ruiz/);
  });
});
