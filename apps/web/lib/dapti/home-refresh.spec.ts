import { describe, expect, it } from 'vitest';
import { isDformsWriteResult, replyWroteDforms } from './home-refresh';

describe('isDformsWriteResult', () => {
  it('is true for a dForms write that went through, by either name field', () => {
    expect(isDformsWriteResult({ type: 'tool_result', data: { tool: 'dforms_create_form', success: true } })).toBe(true);
    expect(isDformsWriteResult({ type: 'tool_result', data: { tool_name: 'dforms_delete_responses' } })).toBe(true);
  });

  it('is false for a read, a failed write, another product\'s tool or a write still running', () => {
    expect(isDformsWriteResult({ type: 'tool_result', data: { tool: 'dforms_list_forms', success: true } })).toBe(false);
    expect(isDformsWriteResult({ type: 'tool_result', data: { tool: 'dforms_delete_form', success: false } })).toBe(false);
    expect(isDformsWriteResult({ type: 'tool_result', data: { tool: 'voice-agents_create_voice_agent', success: true } })).toBe(false);
    expect(isDformsWriteResult({ type: 'tool_started', data: { tool: 'dforms_create_form' } })).toBe(false);
  });
});

describe('replyWroteDforms', () => {
  it('reads the steps of a stored answer', () => {
    expect(replyWroteDforms({ tools: [{ name: 'dforms_list_forms', status: 'done' }, { name: 'dforms_delete_response', status: 'done' }] })).toBe(true);
    expect(replyWroteDforms({ tools: [{ name: 'dforms_delete_form', status: 'failed' }] })).toBe(false);
    expect(replyWroteDforms({ tools: [] })).toBe(false);
  });
});
