// @vitest-environment happy-dom
/**
 * The public phone field as a respondent uses it: keystrokes and pastes go
 * through real `input` events, and the stored value is what the form submits.
 *
 * The regression pinned here: an entry that carried its own country code
 * ('+57 314 544 3322', pasted or autofilled) was read as national digits and
 * cut at the country's length, so Colombia stored '+575731454433', a number
 * that passes every length check and reaches nobody.
 */
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { validateAnswerCode, type FormStep } from '@quill/engine';
import { PhoneInput } from './phone-input';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;

afterEach(() => {
  document.body.innerHTML = '';
});

function mount(defaultCountry: string) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  let stored = '';
  function Harness() {
    const [v, setV] = useState('');
    stored = v;
    return <PhoneInput value={v} onChange={setV} locale="es" defaultCountry={defaultCountry} autoFocus={false} />;
  }
  act(() => root.render(<Harness />));
  const input = host.querySelector('input.pf-phone__number') as HTMLInputElement;
  const put = (text: string) =>
    act(() => {
      setValue.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  return {
    /** One keystroke at a time, each appended to what the box shows. */
    type: (text: string) => {
      for (const ch of text) put(input.value + ch);
    },
    paste: put,
    stored: () => stored,
    shown: () => input.value,
    dial: () => host.querySelector('.pf-phone__dial')?.textContent,
    hint: () => host.querySelector('.pf-phone__hint')?.textContent ?? null,
  };
}

const step: FormStep = { key: 'phone', type: 'phone', required: true };

describe('PhoneInput: separators and country codes', () => {
  // [country, entry, stored E.164]
  const valid: Array<[string, string, string]> = [
    ['CO', '31 454 433 22', '+573145443322'],
    ['CO', '3145443322', '+573145443322'],
    ['CO', '314 544 3322', '+573145443322'],
    ['CO', '314-544-3322', '+573145443322'],
    ['CO', '+57 314 544 3322', '+573145443322'],
    ['CO', '0057 314 544 3322', '+573145443322'],
    ['US', '(555) 123-4567', '+15551234567'],
    ['US', '555.123.4567', '+15551234567'],
    ['US', '+1 (555) 123-4567', '+15551234567'],
    ['US', '1 555 123 4567', '+15551234567'],
    ['MX', '55 1234 5678', '+525512345678'],
    ['MX', '55-1234-5678', '+525512345678'],
    ['MX', '+52 55 1234 5678', '+525512345678'],
    ['ES', '612 34 56 78', '+34612345678'],
    ['ES', '612-34-56-78', '+34612345678'],
    ['ES', '+34 612 34 56 78', '+34612345678'],
  ];

  for (const [country, entry, e164] of valid) {
    it(`${country}: "${entry}" typed or pasted stores ${e164}`, () => {
      for (const how of ['type', 'paste'] as const) {
        const field = mount(country);
        field[how](entry);
        expect(field.stored(), how).toBe(e164);
        expect(field.hint(), how).toBeNull();
        expect(validateAnswerCode(step, field.stored()), how).toEqual({ ok: true });
        document.body.innerHTML = '';
      }
    });
  }

  it('shows the Colombian mobile from the report grouped and valid', () => {
    const field = mount('CO');
    field.type('31 454 433 22');
    expect(field.shown()).toBe('31 454 433 22');
    expect(field.dial()).toBe('+57');
  });

  it('keeps a "+" and a dial code on screen while it is typed, storing nothing yet', () => {
    const field = mount('CO');
    field.type('+5');
    expect(field.shown()).toBe('+5');
    expect(field.stored()).toBe('');
    field.type('2');
    // '+52' is a whole dial code: the country follows it and the box empties.
    expect(field.dial()).toBe('+52');
    expect(field.shown()).toBe('');
    field.type('5512345678');
    expect(field.stored()).toBe('+525512345678');
  });

  it('drops a pasted dial code that came without its "+"', () => {
    // Pasted or autofilled only: typed one key at a time, the box stops at the
    // country's ten digits before the code can be told from the number.
    const field = mount('CO');
    field.paste('57 314 544 3322');
    expect(field.stored()).toBe('+573145443322');
  });

  it('never reads a stray keystroke on a full number as a dial code', () => {
    // Brazil, area code 55: the number itself starts with the country's code.
    const br = mount('BR');
    br.paste('55 99123 4567');
    expect(br.stored()).toBe('+5555991234567');
    br.type('8');
    expect(br.stored()).toBe('+5555991234567');
    // Germany, area prefix 491.
    const de = mount('DE');
    de.paste('49112345678');
    expect(de.stored()).toBe('+4949112345678');
    de.type('9');
    expect(de.stored()).toBe('+4949112345678');
  });

  it('switches the country when a pasted number names another one', () => {
    const field = mount('CO');
    field.paste('+34 612 34 56 78');
    expect(field.dial()).toBe('+34');
    expect(field.stored()).toBe('+34612345678');
  });

  it('still flags a number that is too short, separators or not', () => {
    for (const [country, entry] of [
      ['CO', '314 544'],
      ['CO', '+57 314 544 33'],
      ['US', '(555) 123-45'],
      ['MX', '+52 55 1234'],
      ['ES', '612-34-56'],
    ] as const) {
      const field = mount(country);
      field.paste(entry);
      expect(field.hint(), entry).toBe('Introduce un número de teléfono válido.');
      document.body.innerHTML = '';
    }
    // Below the engine's floor (7 digits by default) the submit gate rejects it.
    const field = mount('CO');
    field.paste('+57 314 544');
    expect(validateAnswerCode(step, field.stored())).toEqual({ ok: false, code: 'phone' });
  });

  it('never stores more digits than the country issues', () => {
    const field = mount('CO');
    field.paste('314 544 3322 99');
    expect(field.stored()).toBe('+573145443322');
  });
});
