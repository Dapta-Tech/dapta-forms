import { describe, expect, it } from 'vitest';
import type { DaptiStreamEvent } from './sse';
import { createdFormId, formIdsInText, formReadBy, previewChangeFor, publishedFormIn, toolAnalyticsFor } from './preview-sync';

const result = (tool: string, data: Record<string, unknown> = {}): DaptiStreamEvent => ({
  type: 'tool_result',
  data: { tool, tool_name: tool, display_name: tool, success: true, ...data } as DaptiStreamEvent['data'],
});

describe('previewChangeFor', () => {
  it('shows the form a write names in its input', () => {
    expect(previewChangeFor(result('dforms_update_form', { input: { form_id: 'frm_1', config: {} } }))).toEqual({
      kind: 'form',
      formId: 'frm_1',
      created: false,
    });
    expect(previewChangeFor(result('dforms_publish_form', { input: { form_id: 'frm_1' } }))?.kind).toBe('form');
  });

  it('reads an input that arrives as a JSON string', () => {
    expect(previewChangeFor(result('dforms_update_form', { input: '{"form_id":"frm_2"}' }))).toMatchObject({ formId: 'frm_2' });
  });

  it('shows a new form, read from the create result', () => {
    expect(
      previewChangeFor(result('dforms_create_form', { input: { name: 'Leads' }, output: 'Created "Leads Q1" (frm_new). It is live now.' })),
    ).toEqual({ kind: 'form', formId: 'frm_new', created: true });
  });

  it('refreshes the form on screen when a write names no form', () => {
    expect(previewChangeFor(result('dforms_apply_brand_kit', { input: { workspace_id: 'x' } }))).toEqual({ kind: 'refresh' });
    expect(previewChangeFor(result('dforms_create_form', { output: 'Created … [truncated]' }))).toEqual({ kind: 'refresh' });
  });

  it('drops a deleted form', () => {
    expect(previewChangeFor(result('dforms_delete_form', { input: { form_id: 'frm_1' } }))).toEqual({ kind: 'deleted', formId: 'frm_1' });
  });

  it('ignores reads, failures, other events and tools of other servers', () => {
    expect(previewChangeFor(result('dforms_get_form', { input: { form_id: 'frm_1' } }))).toBeNull();
    expect(previewChangeFor(result('dforms_update_form', { input: { form_id: 'frm_1' }, success: false }))).toBeNull();
    expect(previewChangeFor({ type: 'tool_started', data: { tool: 'dforms_update_form' } })).toBeNull();
    expect(previewChangeFor(result('update_form', { input: { form_id: 'frm_1' } }))).toBeNull();
  });

  it('never takes an id that is not one', () => {
    expect(previewChangeFor(result('dforms_update_form', { input: { form_id: '../../v1/me' } }))).toEqual({ kind: 'refresh' });
  });
});

describe('previewChangeFor, what the preview follows', () => {
  it('never opens the preview for a write that changes nothing the form draws', () => {
    for (const tool of [
      'update_form_notification',
      'reset_form_notification',
      'set_destinations',
      'move_form',
      'ping_webhook',
      'set_form_slug',
      'delete_response',
      'delete_responses',
    ]) {
      expect(previewChangeFor(result(`dforms_${tool}`, { input: { form_id: 'frm_1' } })), tool).toEqual({ kind: 'quiet', formId: 'frm_1' });
    }
    // The workspace's own notifications name no form.
    expect(previewChangeFor(result('dforms_update_notification', { input: { kind: 'new_response' } }))).toEqual({
      kind: 'quiet',
      formId: null,
    });
  });

  it('says a folder or a link page write is about something other than a form', () => {
    for (const tool of [
      'create_folder',
      'rename_folder',
      'delete_folder',
      'create_link_page',
      'update_link_page',
      'duplicate_link_page',
      'delete_link_page',
    ]) {
      expect(previewChangeFor(result(`dforms_${tool}`, { input: { folder_id: 'fld_1', link_page_id: 'lp_1' } })), tool).toEqual({
        kind: 'elsewhere',
      });
    }
  });

  it('keeps following the writes that change how a form looks', () => {
    for (const tool of ['update_form', 'publish_form', 'revert_form', 'discard_draft']) {
      expect(previewChangeFor(result(`dforms_${tool}`, { input: { form_id: 'frm_1' } }))?.kind, tool).toBe('form');
    }
    for (const tool of ['update_brand_kit', 'apply_brand_kit', 'revert_brand_kit']) {
      expect(previewChangeFor(result(`dforms_${tool}`, { input: {} })), tool).toEqual({ kind: 'refresh' });
    }
  });

  it('still ignores a failed quiet or elsewhere write', () => {
    expect(previewChangeFor(result('dforms_update_form_notification', { input: { form_id: 'frm_1' }, success: false }))).toBeNull();
    expect(previewChangeFor(result('dforms_delete_folder', { input: { folder_id: 'f' }, success: false }))).toBeNull();
  });
});

describe('formReadBy', () => {
  it('names the one form a dForms read was about', () => {
    expect(formReadBy(result('dforms_get_form', { input: { form_id: 'frm_1' } }))).toBe('frm_1');
    expect(formReadBy(result('dforms_list_responses', { input: JSON.stringify({ form_id: 'frm_2', limit: 10 }) }))).toBe('frm_2');
    expect(formReadBy(result('dforms_get_form_analytics', { input: { form_id: 'frm_3' } }))).toBe('frm_3');
  });

  it('names none for a list-type read, a write, a failure, another tool or a bad id', () => {
    expect(formReadBy(result('dforms_list_forms', { input: {} }))).toBeNull();
    expect(formReadBy(result('dforms_get_form_analytics', { input: { form_ids: ['a', 'b'] } }))).toBeNull();
    expect(formReadBy(result('dforms_get_form_analytics', { input: { form_id: 'a', folder_id: 'f' } }))).toBeNull();
    expect(formReadBy(result('dforms_update_form', { input: { form_id: 'frm_1' } }))).toBeNull();
    expect(formReadBy(result('dforms_get_form', { input: { form_id: 'frm_1' }, success: false }))).toBeNull();
    expect(formReadBy(result('hubspot_get_contact', { input: { form_id: 'frm_1' } }))).toBeNull();
    expect(formReadBy(result('dforms_get_form', { input: { form_id: '../x' } }))).toBeNull();
    expect(formReadBy({ type: 'tool_started', data: { tool: 'dforms_get_form' } } as DaptiStreamEvent)).toBeNull();
  });
});

describe('createdFormId', () => {
  it('reads every wrapper the result can arrive in', () => {
    expect(createdFormId({ form: { id: 'frm_a' } })).toBe('frm_a');
    expect(createdFormId({ structuredContent: { form: { id: 'frm_b' } } })).toBe('frm_b');
    expect(createdFormId([{ type: 'text', text: 'Created "X" (frm_c).' }])).toBe('frm_c');
    expect(createdFormId('{"form":{"id":"frm_d","name":"X"}}')).toBe('frm_d');
    expect(createdFormId('[{"type":"text","text":"{\\"form\\":{\\"id\\":\\"frm_e\\",\\"name\\":\\"X\\"')).toBe('frm_e');
    expect(createdFormId('Created "A "quoted" name" (frm_f).')).toBe('frm_f');
    expect(createdFormId('Created "Encuesta "NPS" (2026)" (frm_01). It is live now.')).toBe('frm_01');
    expect(createdFormId('Created "Copia (v2)" (frm_g), a copy of frm_src. https://x')).toBe('frm_g');
    expect(createdFormId([{ type: 'text', text: 'Created "Encuesta (2026)" (frm_h).' }])).toBe('frm_h');
    expect(createdFormId(null)).toBeNull();
    expect(createdFormId(42)).toBeNull();
  });
});

describe('formIdsInText', () => {
  it('finds the builder links of an answer, in order', () => {
    expect(formIdsInText('link: /admin/forms/frm_1/edit\n...\nlink: /admin/forms/frm_2/edit?x=1')).toEqual(['frm_1', 'frm_2']);
    expect(formIdsInText('see /admin/forms')).toEqual([]);
  });
});

describe('publishedFormIn', () => {
  it('names the form a publish made live', () => {
    expect(publishedFormIn(result('dforms_publish_form', { input: { form_id: 'frm_1' }, output: 'Published.' }))).toBe('frm_1');
    expect(publishedFormIn(result('dforms_publish_form', { input: '{"form_id":"frm_2"}' }))).toBe('frm_2');
  });

  it('is null when nothing went live: no changes, a failure, another tool', () => {
    const input = { form_id: 'frm_1' };
    expect(publishedFormIn(result('dforms_publish_form', { input, output: '{"ok":true,"nothing_published":true}' }))).toBeNull();
    expect(publishedFormIn(result('dforms_publish_form', { input, output: [{ type: 'text', text: '{"nothing_published": true}' }] }))).toBeNull();
    expect(publishedFormIn(result('dforms_publish_form', { input, output: { nothing_published: true } }))).toBeNull();
    expect(publishedFormIn(result('dforms_publish_form', { input, success: false }))).toBeNull();
    expect(publishedFormIn(result('dforms_update_form', { input }))).toBeNull();
    expect(publishedFormIn({ type: 'tool_started', data: { tool: 'dforms_publish_form' } })).toBeNull();
  });
});

describe('toolAnalyticsFor', () => {
  it('counts a form created in the chat', () => {
    expect(toolAnalyticsFor(result('dforms_create_form', { output: 'Created "X" (frm_1).' }))).toEqual({
      event: 'form_created_in_chat',
      formId: 'frm_1',
    });
  });

  it('counts a tool of the rest of Dapta', () => {
    expect(toolAnalyticsFor(result('voice-agents_create_voice_agent'))).toEqual({
      event: 'dapta_action_in_chat',
      tool: 'voice-agents_create_voice_agent',
    });
  });

  it('counts nothing else', () => {
    expect(toolAnalyticsFor(result('dforms_update_form'))).toBeNull();
    expect(toolAnalyticsFor(result('voice-agents_x', { success: false }))).toBeNull();
    expect(toolAnalyticsFor({ type: 'tool_started', data: { tool: 'voice-agents_x' } })).toBeNull();
  });
});
