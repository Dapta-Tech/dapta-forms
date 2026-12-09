import { describe, expect, it } from 'vitest';
import { findPlaybook } from '@quill/shared/playbooks';
import { hubEntry, recursosHomePath } from './hub-entry';

describe('hubEntry', () => {
  it.each([
    ['/admin/playbooks/formularios-que-venden-con-ia', null, false],
    ['/admin/playbooks/formularios-que-venden-con-ia?lang=es', 'es', false],
    ['/admin/playbooks/formularios-que-venden-con-ia?lang=en', 'en', false],
    ['/admin/playbooks/formularios-que-venden-con-ia?pdf=1', null, true],
    ['/admin/playbooks/formularios-que-venden-con-ia?lang=en&pdf=1', 'en', true],
    ['/admin/playbooks/formularios-que-venden-con-ia?lang=es&pdf=0', 'es', false],
    ['/admin/playbooks/formularios-que-venden-con-ia?lang=fr', null, false],
  ])('reads %s as a playbook, whatever its query', (next, playbookLocale, pdf) => {
    expect(hubEntry(next)).toEqual({ playbook: 'formularios-que-venden-con-ia', playbookLocale, pdf });
  });

  it('reads a slug that names no playbook as no hub entry', () => {
    expect(hubEntry('/admin/playbooks/no-such-playbook')).toBeNull();
  });

  it('reads a playbook that is not published yet as no hub entry', () => {
    const { publishedAt } = findPlaybook('hook-de-dolor')!;
    expect(hubEntry('/admin/playbooks/hook-de-dolor', publishedAt - 1)).toBeNull();
    expect(hubEntry('/admin/playbooks/hook-de-dolor', publishedAt)).not.toBeNull();
  });

  it.each([
    undefined,
    null,
    '',
    '/admin',
    '/admin/playbooks',
    '/admin/playbooks?lang=en',
    '/admin/playbooks/',
    '/admin/playbooks/a/b',
    '/admin/playbooks/Con-Mayusculas',
    '/admin/developers/keys',
    '/admin/forms/playbooks/x',
    'https://example.com/admin/playbooks/x',
    '//example.com/admin/playbooks/x',
    `/admin/playbooks/${'a'.repeat(200)}`,
  ])('reads %s as no hub entry', (next) => {
    expect(hubEntry(next)).toBeNull();
  });
});

describe('recursosHomePath', () => {
  it('lands on the Dapti home with the resource hub script for the playbook', () => {
    expect(recursosHomePath('hook-de-dolor', 'leads')).toBe('/admin?start=chat&flow=recursos&guide=hook-de-dolor&use_case=leads');
    expect(recursosHomePath('hook-de-dolor', null)).toBe('/admin?start=chat&flow=recursos&guide=hook-de-dolor');
  });

  it('carries the PDF asked for on the landing', () => {
    expect(recursosHomePath('hook-de-dolor', 'leads', { pdf: true })).toBe(
      '/admin?start=chat&flow=recursos&guide=hook-de-dolor&use_case=leads&pdf=1',
    );
    expect(recursosHomePath('hook-de-dolor', 'leads', { pdf: false })).not.toContain('pdf');
  });
});
