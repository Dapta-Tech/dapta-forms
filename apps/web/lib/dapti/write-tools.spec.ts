/**
 * The chat's list of writing tools is held to the MCP catalog the manifest is
 * built from: the `WRITE` class is exactly the tools with `write`.
 */
import { describe, expect, it } from 'vitest';
import { CATALOG } from '@quill/mcp';
import { bareDformsTool, DFORMS_WRITE_TOOLS, isDformsWriteTool } from './write-tools';

describe('DFORMS_WRITE_TOOLS', () => {
  it('is exactly the catalog tools that write', () => {
    const writes = CATALOG.filter((tool) => tool.write).map((tool) => tool.name);
    expect([...DFORMS_WRITE_TOOLS].sort()).toEqual([...writes].sort());
  });
});

describe('isDformsWriteTool', () => {
  it('reads the dforms_ names Dapti streams', () => {
    expect(isDformsWriteTool('dforms_create_form')).toBe(true);
    expect(isDformsWriteTool('dforms_update_form')).toBe(true);
    expect(isDformsWriteTool('dforms_list_forms')).toBe(false);
    expect(isDformsWriteTool('dforms_whoami')).toBe(false);
  });

  it('never counts a bare or foreign name, even when it matches a dForms tool', () => {
    expect(isDformsWriteTool('create_form')).toBe(false);
    expect(isDformsWriteTool('voice-agents_create_form')).toBe(false);
    expect(isDformsWriteTool('')).toBe(false);
    expect(isDformsWriteTool(undefined)).toBe(false);
  });

  it('strips the prefix only from dForms tools', () => {
    expect(bareDformsTool('dforms_get_form')).toBe('get_form');
    expect(bareDformsTool('tavily_search')).toBeNull();
    expect(bareDformsTool('dforms_')).toBeNull();
  });
});
