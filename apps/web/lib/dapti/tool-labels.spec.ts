/**
 * The steps under an answer: every dForms tool of the MCP catalog has a group
 * (or is hidden on purpose), internal helpers never show, repeats merge, and
 * the line under the steps says what Dapti does once they are done.
 */
import { describe, expect, it } from 'vitest';
import { CATALOG } from '@quill/mcp';
import { getMessages } from '@quill/shared';
import type { DaptiChatMessage, DaptiTool } from './chat-state';
import { DFORMS_WRITE_TOOLS } from './write-tools';
import {
  DAPTI_SLOW_STEP_MS,
  DFORMS_TOOL_GROUPS,
  daptiFoldedStep,
  daptiProgressLine,
  daptiStepGroup,
  daptiSteps,
  slowStepSeconds,
  type DaptiStepGroup,
} from './tool-labels';

const tool = (name: string, status: DaptiTool['status'] = 'done', startedAt?: number): DaptiTool => ({
  name,
  label: name,
  status,
  ...(startedAt !== undefined ? { startedAt } : {}),
});

const message = (over: Partial<DaptiChatMessage>): DaptiChatMessage => ({
  id: 'a1',
  role: 'assistant',
  text: '',
  tools: [],
  status: 'streaming',
  ...over,
});

describe('DFORMS_TOOL_GROUPS', () => {
  it('names every tool of the MCP catalog, and nothing else', () => {
    const catalog = [...new Set(CATALOG.map((t) => t.name))].sort();
    expect(Object.keys(DFORMS_TOOL_GROUPS).sort()).toEqual(catalog);
  });

  it('never hides a tool that writes', () => {
    for (const name of DFORMS_WRITE_TOOLS) expect(DFORMS_TOOL_GROUPS[name], name).not.toBeNull();
  });

  it('has a running and a done phrase for every group, in both languages', () => {
    const groups = new Set<DaptiStepGroup>(Object.values(DFORMS_TOOL_GROUPS).filter((g) => g !== null));
    groups.add('csvFile');
    groups.add('forms');
    for (const locale of ['en', 'es'] as const) {
      const copy = getMessages(locale).admin.home.dapti.steps.groups;
      for (const group of groups) {
        expect(copy[group].running, `${locale} ${group}`).toMatch(/\S/);
        expect(copy[group].done, `${locale} ${group}`).toMatch(/\S/);
      }
    }
  });
});

describe('daptiStepGroup', () => {
  it('reads the dforms_ names Dapti streams', () => {
    expect(daptiStepGroup('dforms_list_forms')).toBe('readForms');
    expect(daptiStepGroup('dforms_create_form')).toBe('createForm');
    expect(daptiStepGroup('dforms_delete_responses')).toBe('deleteResponses');
    expect(daptiStepGroup('dforms_set_destinations')).toBe('changeDestinations');
  });

  it('labels the CSV Dapti builds', () => {
    expect(daptiStepGroup('generate_csv')).toBe('csvFile');
  });

  it('hides read only helpers, the workbench, skills, reports and every other tool', () => {
    for (const name of [
      'dforms_get_form_guide',
      'dforms_whoami',
      'workbench_read_file_paginated',
      'load_skill',
      'artifacts_create_artifact',
      'tavily_search',
      'get_workspace_by_id',
      'create_form',
      '',
    ]) {
      expect(daptiStepGroup(name), name).toBeNull();
    }
  });

  it('still shows a dForms tool newer than this list, under a plain label', () => {
    expect(daptiStepGroup('dforms_some_future_tool')).toBe('forms');
  });
});

describe('daptiSteps', () => {
  it('keeps the order Dapti ran them in and drops the hidden ones', () => {
    const steps = daptiSteps([
      tool('load_skill'),
      tool('dforms_list_forms'),
      tool('dforms_get_form_guide'),
      tool('workbench_read_file_paginated'),
      tool('dforms_create_form'),
    ]);
    expect(steps.map((s) => s.group)).toEqual(['readForms', 'createForm']);
  });

  it('merges repeats of the same group into one step with a count', () => {
    const steps = daptiSteps([tool('dforms_list_forms'), tool('dforms_get_form'), tool('dforms_list_forms'), tool('dforms_update_form')]);
    expect(steps.map((s) => [s.group, s.count])).toEqual([
      ['readForms', 3],
      ['updateForm', 1],
    ]);
  });

  it('runs while any call of the group runs, and keeps when that call started', () => {
    const [step] = daptiSteps([tool('dforms_list_forms', 'done', 1_000), tool('dforms_get_form', 'running', 5_000)]);
    expect(step).toMatchObject({ group: 'readForms', status: 'running', startedAt: 5_000, count: 2 });
  });

  it('ends as its last call ended', () => {
    expect(daptiSteps([tool('dforms_update_form', 'failed'), tool('dforms_update_form', 'done')])[0]!.status).toBe('done');
    expect(daptiSteps([tool('dforms_update_form', 'done'), tool('dforms_update_form', 'unknown')])[0]!.status).toBe('unknown');
    expect(daptiSteps([tool('dforms_update_form', 'done'), tool('dforms_update_form', 'failed')])[0]!.status).toBe('failed');
  });
});

describe('daptiFoldedStep', () => {
  const done = ['dforms_list_forms', 'dforms_create_form', 'dforms_update_form', 'dforms_publish_form'].map((n) => tool(n));

  it('is the step that runs now, even when its group first ran earlier', () => {
    expect(daptiFoldedStep([...done, tool('dforms_update_form', 'running', 9_000)])).toMatchObject({
      group: 'updateForm',
      status: 'running',
      startedAt: 9_000,
      count: 2,
    });
  });

  it('is the longest running step when several run, so a slow one keeps its time in sight', () => {
    expect(daptiFoldedStep([...done, tool('dforms_get_form', 'running', 8_000), tool('dforms_update_form', 'running', 3_000)])?.group).toBe('updateForm');
    expect(daptiFoldedStep([...done, tool('dforms_get_form', 'running'), tool('dforms_update_form', 'running')])?.group).toBe('readForms');
  });

  it('is the step of the latest shown call once nothing runs', () => {
    expect(daptiFoldedStep([...done, tool('dforms_get_form'), tool('dforms_get_form_guide')])?.group).toBe('readForms');
    expect(daptiFoldedStep(done)?.group).toBe('publishForm');
  });

  it('is nothing for a turn with no shown step', () => {
    expect(daptiFoldedStep([])).toBeUndefined();
    expect(daptiFoldedStep([tool('load_skill'), tool('dforms_whoami', 'running', 1_000)])).toBeUndefined();
  });
});

describe('slowStepSeconds', () => {
  const now = 100_000;
  it('stays quiet for the first 10 seconds of a running step', () => {
    expect(slowStepSeconds({ group: 'createForm', status: 'running', count: 1, startedAt: now - DAPTI_SLOW_STEP_MS }, now)).toBeNull();
  });

  it('counts the seconds after that', () => {
    expect(slowStepSeconds({ group: 'createForm', status: 'running', count: 1, startedAt: now - 42_400 }, now)).toBe(42);
  });

  it('never counts a finished step or one with no start', () => {
    expect(slowStepSeconds({ group: 'createForm', status: 'done', count: 1, startedAt: now - 60_000 }, now)).toBeNull();
    expect(slowStepSeconds({ group: 'createForm', status: 'running', count: 1 }, now)).toBeNull();
  });
});

describe('daptiProgressLine', () => {
  it('thinks before any step', () => {
    expect(daptiProgressLine(message({}))).toBe('thinking');
  });

  it('says nothing while a step it shows runs', () => {
    expect(daptiProgressLine(message({ tools: [tool('dforms_list_forms', 'running')] }))).toBeNull();
  });

  it('writes the answer once every step is done and no text came yet', () => {
    expect(daptiProgressLine(message({ tools: [tool('dforms_list_forms', 'done'), tool('dforms_create_form', 'done')] }))).toBe('writing');
    expect(daptiProgressLine(message({ tools: [tool('dforms_create_form', 'failed')] }))).toBe('writing');
  });

  it('thinks while a hidden helper runs, so the turn never looks idle', () => {
    expect(daptiProgressLine(message({ tools: [tool('dforms_list_forms', 'done'), tool('load_skill', 'running')] }))).toBe('thinking');
    expect(daptiProgressLine(message({ tools: [tool('workbench_read_file_paginated', 'done')] }))).toBe('thinking');
  });

  it('says nothing once text arrives or the turn ends', () => {
    expect(daptiProgressLine(message({ text: 'Listo', tools: [tool('dforms_list_forms')] }))).toBeNull();
    expect(daptiProgressLine(message({ status: 'done', tools: [tool('dforms_list_forms')] }))).toBeNull();
  });
});
