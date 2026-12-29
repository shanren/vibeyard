import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as path from 'path';

const mock = vi.hoisted(() => ({
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
  writeFileSync: vi.fn(),
  mkdirSync: vi.fn(),
  homedir: vi.fn(() => path.join(path.sep, 'home', 'u')),
}));

vi.mock('fs', () => ({
  existsSync: mock.existsSync,
  readFileSync: mock.readFileSync,
  writeFileSync: mock.writeFileSync,
  mkdirSync: mock.mkdirSync,
}));
vi.mock('os', () => ({ homedir: mock.homedir }));

import {
  PI_STATUS_EXTENSION_MARKER,
  buildPiStatusExtensionSource,
  installPiStatusExtension,
  piStatusExtensionInstalled,
  piStatusExtensionPath,
} from './pi-status-extension';

beforeEach(() => vi.clearAllMocks());

describe('pi status extension', () => {
  it('lands in the pi global extension directory', () => {
    expect(piStatusExtensionPath()).toBe(
      path.join(path.sep, 'home', 'u', '.pi', 'agent', 'extensions', 'rcode-status.ts'),
    );
  });

  it('reports the lifecycle events the status pipeline understands', () => {
    const src = buildPiStatusExtensionSource();
    expect(src.startsWith(PI_STATUS_EXTENSION_MARKER)).toBe(true);
    expect(src).toContain("on('session_start'");
    expect(src).toContain("on('agent_start'");
    expect(src).toContain("on('tool_call'");
    expect(src).toContain("on('ui_prompt_start'");
    expect(src).toContain("on('ui_prompt_end'");
    expect(src).toContain("on('agent_settled'");
    expect(src).toContain("on('session_shutdown'");
    // `agent_settled` is the immediate signal; `agent_end` is only a debounced
    // fallback for pi builds that predate it, and resumed work cancels it.
    expect(src).toContain("on('agent_end'");
    expect(src).toContain('SETTLE_FALLBACK_MS');
    expect(src).toContain('clearTimeout(');
    // Status values the existing pipeline understands.
    expect(src).toContain("'Stop', 'completed'");
    expect(src).toContain("'StopFailure', 'waiting'");
    expect(src).toContain("'PermissionRequest', 'input'");
    expect(src).toContain('RCODE_SESSION_ID');
    expect(src).toContain('RCODE_STATUS_DIR');
  });

  it('settles only when pi is really idle and reports aborts as waiting', () => {
    const src = buildPiStatusExtensionSource();
    // Esc abort arrives as agent_settled with aborted:true; reporting it as
    // completed would fire a wrong "has completed" notification.
    expect(src).toContain('event && event.aborted');
    // pi 1.10 fires agent_end before auto-retry / auto-compaction; the fallback
    // timer must not write completed while pi is still streaming/compacting.
    expect(src).toContain('ctx.isIdle()');
    expect(src).toContain('if (!idle) return;');
  });

  it('skips writes when the status has not changed', () => {
    // Every write wakes the main process watcher (read + IPC); tool calls are
    // frequent and most of them resolve to the same 'working' status.
    const src = buildPiStatusExtensionSource();
    expect(src).toContain('lastPayload');
  });


  it('installs once and is idempotent when the file is already current', () => {
    mock.existsSync.mockReturnValue(false);
    expect(installPiStatusExtension()).toBe(true);
    expect(mock.writeFileSync).toHaveBeenCalledTimes(1);
    expect(mock.writeFileSync.mock.calls[0][0]).toBe(piStatusExtensionPath());
    expect(mock.writeFileSync.mock.calls[0][1]).toBe(buildPiStatusExtensionSource());

    mock.existsSync.mockReturnValue(true);
    mock.readFileSync.mockReturnValue(buildPiStatusExtensionSource());
    expect(installPiStatusExtension()).toBe(false);
    expect(mock.writeFileSync).toHaveBeenCalledTimes(1);
  });

  it('reports installed only when the file content is current', () => {
    mock.existsSync.mockReturnValue(false);
    expect(piStatusExtensionInstalled()).toBe(false);
    mock.existsSync.mockReturnValue(true);
    mock.readFileSync.mockReturnValue(buildPiStatusExtensionSource());
    expect(piStatusExtensionInstalled()).toBe(true);
    mock.readFileSync.mockReturnValue('stale');
    expect(piStatusExtensionInstalled()).toBe(false);
  });

  it('swallows write failures instead of throwing at startup', () => {
    mock.existsSync.mockReturnValue(false);
    mock.writeFileSync.mockImplementation(() => {
      throw new Error('EPERM');
    });
    expect(installPiStatusExtension()).toBe(false);
  });
});
