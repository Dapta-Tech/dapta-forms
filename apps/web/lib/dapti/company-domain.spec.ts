import { describe, expect, it } from 'vitest';
import { companyDomain } from './company-domain';

describe('the website a signup email proposes', () => {
  it('is the domain of a company email', () => {
    expect(companyDomain('ana@acme.co')).toBe('acme.co');
    expect(companyDomain(' Ana@Ventas.Acme.com.co ')).toBe('ventas.acme.com.co');
  });

  it.each(['a@gmail.com', 'a@outlook.com', 'a@outlook.es', 'a@hotmail.com', 'a@hotmail.com.ar', 'a@yahoo.com.mx', 'a@icloud.com', 'a@live.com', 'a@proton.me'])(
    'is none for free mail: %s',
    (email) => {
      expect(companyDomain(email)).toBeNull();
    },
  );

  it.each([null, undefined, '', 'ana', 'ana@localhost', 'ana@example.com', 'a@b@acme.co'])('is none for %s', (email) => {
    expect(companyDomain(email)).toBeNull();
  });
});
