import { describe, expect, it, vi } from 'vitest';

vi.mock('../shortcuts.js', () => ({
  shortcutManager: { matchesAnyShortcut: () => false },
}));

vi.mock('./terminal-context-menu.js', () => ({
  showTerminalContextMenu: vi.fn(),
}));

const caps = vi.hoisted(() => ({
  claude: { hookStatus: true, contextWindow: true, configReading: true, shiftEnterNewline: true, sessionResume: true, inspectorEvents: true },
  pi: { hookStatus: true, contextWindow: false, configReading: false, shiftEnterNewline: false, sessionResume: true },
  custom: { hookStatus: false, contextWindow: false, configReading: false, shiftEnterNewline: false, sessionResume: false },
}));

vi.mock('../provider-availability.js', () => ({
  getProviderCapabilities: (id: string) => (caps as Record<string, unknown>)[id] ?? null,
  getProviderDisplayName: (id: string) => id,
}));

import { canInspectSession, isMcpToolEvent, parseMcpToolName } from './session-inspector-utils.js';

describe('parseMcpToolName', () => {
  it('parses Claude MCP tool names into server and tool labels', () => {
    expect(parseMcpToolName('mcp__memory__create_entities')).toEqual({
      rawToolName: 'mcp__memory__create_entities',
      server: 'memory',
      tool: 'create_entities',
      displayLabel: 'memory / create_entities',
    });
  });

  it('returns null for non-MCP or malformed tool names', () => {
    expect(parseMcpToolName('Bash')).toBeNull();
    expect(parseMcpToolName('mcp__memory')).toBeNull();
    expect(parseMcpToolName('mcp____tool')).toBeNull();
  });
});

describe('isMcpToolEvent', () => {
  it('only marks documented Claude tool hook event types as MCP tool events', () => {
    expect(isMcpToolEvent({ type: 'pre_tool_use', tool_name: 'mcp__github__search_repositories' })).toBe(true);
    expect(isMcpToolEvent({ type: 'permission_request', tool_name: 'mcp__github__search_repositories' })).toBe(true);
    expect(isMcpToolEvent({ type: 'permission_denied', tool_name: 'mcp__github__search_repositories' })).toBe(true);
    expect(isMcpToolEvent({ type: 'session_start', tool_name: 'mcp__github__search_repositories' })).toBe(false);
    expect(isMcpToolEvent({ type: 'tool_use', tool_name: 'Bash' })).toBe(false);
  });
});

describe('canInspectSession', () => {
  it('inspects a provider that publishes an event stream', () => {
    expect(canInspectSession({ type: undefined, providerId: 'claude' } as never)).toBe(true);
  });

  it('does not offer an Inspector whose timeline can never fill', () => {
    // pi reports status (hookStatus: true) but writes no .events file, so the tab
    // would open permanently empty.
    expect(canInspectSession({ type: undefined, providerId: 'pi' } as never)).toBe(false);
  });

  it('rejects non-CLI sessions', () => {
    expect(canInspectSession({ type: 'file-reader', providerId: 'claude' } as never)).toBe(false);
  });
});
