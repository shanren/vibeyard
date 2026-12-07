import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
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
  OPENCODE_STATUS_PLUGIN_MARKER,
  buildOpencodeStatusPluginSource,
  installOpencodeStatusPlugin,
  opencodeConfigDir,
  opencodeStatusPluginInstalled,
  opencodeStatusPluginPath,
} from './opencode-status-plugin';

const realEnv = { ...process.env };

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  process.env = { ...realEnv };
});

describe('opencode status plugin', () => {
  it('resolves the config dir OPENCODE_CONFIG_DIR > XDG_CONFIG_HOME > ~/.config', () => {
    process.env = { OPENCODE_CONFIG_DIR: path.join(path.sep, 'custom', 'oc') };
    expect(opencodeConfigDir()).toBe(path.join(path.sep, 'custom', 'oc'));

    process.env = { XDG_CONFIG_HOME: path.join(path.sep, 'xdg') };
    expect(opencodeConfigDir()).toBe(path.join(path.sep, 'xdg', 'opencode'));

    process.env = {};
    expect(opencodeConfigDir()).toBe(path.join(path.sep, 'home', 'u', '.config', 'opencode'));
  });

  it('writes into <configDir>/plugins', () => {
    process.env = { OPENCODE_CONFIG_DIR: path.join(path.sep, 'cfg') };
    expect(opencodeStatusPluginPath()).toBe(
      path.join(path.sep, 'cfg', 'plugins', 'rcode-status.js'),
    );
  });

  it('maps the event bus to the status values the pipeline understands', () => {
    const src = buildOpencodeStatusPluginSource();
    expect(src.startsWith(OPENCODE_STATUS_PLUGIN_MARKER)).toBe(true);
    expect(src).toContain('session.idle');
    expect(src).toContain('permission.asked');
    expect(src).toContain('question.asked');
    expect(src).toContain('session.error');
    expect(src).toContain("'Stop', 'completed'");
    expect(src).toContain("'PermissionRequest', 'input'");
    expect(src).toContain("'StopFailure', 'waiting'");
    expect(src).toContain('RCODE_SESSION_ID');
    expect(src).toContain('RCODE_STATUS_DIR');
  });

  it('is an ES module whose default export is the opencode plugin definition', () => {
    const src = buildOpencodeStatusPluginSource();
    // A CommonJS export in an ESM-parsed file throws at import time.
    expect(src).not.toMatch(/^\s*module\.exports/m);
    // Verified against a real opencode run: a bare function (or no) default export
    // makes opencode reject the plugin — the default must be the v2 definition
    // object carrying an id plus a setup function.
    expect(src).toMatch(/export const \w+ = async/);
    expect(src).toContain('export default {');
    expect(src).toContain("id: 'rcode-status'");
    expect(src).toContain('setup,');
  });

  it('skips writes when the status has not changed', () => {
    // Every write wakes the main process watcher (read + IPC); a streamed answer
    // emits many part updates but only a handful of status changes.
    const src = buildOpencodeStatusPluginSource();
    expect(src).toContain('lastPayload');
  });

  it('understands both opencode event vocabularies', () => {
    const src = buildOpencodeStatusPluginSource();
    // v1 names
    expect(src).toContain("'session.idle'");
    expect(src).toContain("'message.part.updated'");
    // v2 names
    expect(src).toContain("'session.execution.started'");
    expect(src).toContain("'session.execution.succeeded'");
    expect(src).toContain("'form.created'");
    expect(src).toContain('ctx.event.subscribe');
  });

  it('installs once and is idempotent when the file is already current', () => {
    process.env = { OPENCODE_CONFIG_DIR: path.join(path.sep, 'cfg') };
    mock.existsSync.mockReturnValue(false);
    expect(installOpencodeStatusPlugin()).toBe(true);
    expect(mock.writeFileSync).toHaveBeenCalledTimes(1);
    expect(mock.writeFileSync.mock.calls[0][0]).toBe(opencodeStatusPluginPath());

    mock.existsSync.mockReturnValue(true);
    mock.readFileSync.mockReturnValue(buildOpencodeStatusPluginSource());
    expect(installOpencodeStatusPlugin()).toBe(false);
    expect(mock.writeFileSync).toHaveBeenCalledTimes(1);
  });

  it('reports installed only when the file content is current', () => {
    mock.existsSync.mockReturnValue(false);
    expect(opencodeStatusPluginInstalled()).toBe(false);
    mock.existsSync.mockReturnValue(true);
    mock.readFileSync.mockReturnValue(buildOpencodeStatusPluginSource());
    expect(opencodeStatusPluginInstalled()).toBe(true);
    mock.readFileSync.mockReturnValue('stale');
    expect(opencodeStatusPluginInstalled()).toBe(false);
  });

  it('swallows write failures instead of throwing at startup', () => {
    mock.existsSync.mockReturnValue(false);
    mock.writeFileSync.mockImplementation(() => {
      throw new Error('EPERM');
    });
    expect(installOpencodeStatusPlugin()).toBe(false);
  });

  it('parses as JavaScript', async () => {
    const esbuild = await import('esbuild');
    expect(() =>
      esbuild.transformSync(buildOpencodeStatusPluginSource(), { loader: 'js' }),
    ).not.toThrow();
  });
});
