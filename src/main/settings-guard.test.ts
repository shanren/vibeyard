import { describe, it, expect, vi } from 'vitest';
import * as path from 'path';
import type { SettingsValidationResult } from '../shared/types';
import { isWin } from './platform';

const SCRIPT_DIR = path.join('/home/test', '.rcode', 'run');
const STATUSLINE_SCRIPT = path.join(SCRIPT_DIR, isWin ? 'statusline.cmd' : 'statusline.sh');

vi.mock('os', () => ({
  tmpdir: () => '/tmp',
  homedir: () => '/home/test',
}));

vi.mock('electron', () => ({
  BrowserWindow: {},
  ipcMain: { on: vi.fn(), once: vi.fn(), removeListener: vi.fn() },
}));

vi.mock('fs', () => ({
  mkdirSync: vi.fn(),
  writeFileSync: vi.fn(),
  readFileSync: vi.fn(),
  existsSync: vi.fn(),
  readdirSync: vi.fn(),
  statSync: vi.fn(),
  unlinkSync: vi.fn(),
  rmdirSync: vi.fn(),
  rmSync: vi.fn(),
  watch: vi.fn(),
}));

import { isRCodeStatusLine, shouldWarnStatusLine, settingsWarningFor } from './settings-guard';

describe('isRCodeStatusLine', () => {
  it('returns true for current statusline path', () => {
    expect(isRCodeStatusLine({ command: STATUSLINE_SCRIPT })).toBe(true);
  });

  it('returns true for legacy tmp-dir statusline path (unix)', () => {
    expect(isRCodeStatusLine({
      command: '/var/folders/_k/hyr0867141z9_6ghbmwh65g80000gn/T/rcode/statusline.sh',
    })).toBe(true);
  });

  it('returns true for legacy /tmp/rcode path', () => {
    expect(isRCodeStatusLine({ command: '/tmp/rcode/statusline.sh' })).toBe(true);
  });

  it('returns true for legacy windows tmp-dir statusline path', () => {
    expect(isRCodeStatusLine({
      command: 'C:\\Users\\test\\AppData\\Local\\Temp\\rcode\\statusline.cmd',
    })).toBe(true);
  });

  it('returns false for foreign statusline', () => {
    expect(isRCodeStatusLine({ command: '/usr/local/bin/some-other-tool.sh' })).toBe(false);
  });

  it('returns false for null/undefined', () => {
    expect(isRCodeStatusLine(null)).toBe(false);
    expect(isRCodeStatusLine(undefined)).toBe(false);
  });

  it('returns false for non-object', () => {
    expect(isRCodeStatusLine('string')).toBe(false);
  });

  it('returns false for object without command', () => {
    expect(isRCodeStatusLine({ url: 'http://example.com' })).toBe(false);
  });
});

describe('shouldWarnStatusLine', () => {
  const FOREIGN = '/usr/local/bin/other-tool.sh';
  const DIFFERENT_FOREIGN = '/opt/another/tool.sh';

  it('never warns when statusLine is RCode', () => {
    expect(shouldWarnStatusLine('rcode', null, null, null)).toBe(false);
    expect(shouldWarnStatusLine('rcode', 'granted', FOREIGN, null)).toBe(false);
    expect(shouldWarnStatusLine('rcode', 'declined', FOREIGN, null)).toBe(false);
  });

  it('suppresses warning when user declined the same foreign command', () => {
    expect(shouldWarnStatusLine('foreign', 'declined', FOREIGN, FOREIGN)).toBe(false);
  });

  it('warns when foreign command differs from previously declined one', () => {
    expect(shouldWarnStatusLine('foreign', 'declined', FOREIGN, DIFFERENT_FOREIGN)).toBe(true);
  });

  it('warns when user declined but consent command is unknown (legacy)', () => {
    expect(shouldWarnStatusLine('foreign', 'declined', null, FOREIGN)).toBe(true);
    expect(shouldWarnStatusLine('foreign', 'declined', undefined, FOREIGN)).toBe(true);
  });

  it('still warns about missing statusLine even if user declined', () => {
    expect(shouldWarnStatusLine('missing', 'declined', FOREIGN, null)).toBe(true);
  });

  it('warns when user has not yet decided', () => {
    expect(shouldWarnStatusLine('foreign', null, null, FOREIGN)).toBe(true);
    expect(shouldWarnStatusLine('foreign', undefined, null, FOREIGN)).toBe(true);
    expect(shouldWarnStatusLine('missing', null, null, null)).toBe(true);
  });

  it('warns when user granted but another tool overwrote it', () => {
    expect(shouldWarnStatusLine('foreign', 'granted', null, FOREIGN)).toBe(true);
  });
});

describe('settingsWarningFor', () => {
  // claude is the only provider that installs a statusLine (contextWindow: true)
  const CLAUDE_CAPS = { contextWindow: true, hookStatus: true };
  // pi / opencode: status hooks, but no statusLine and no context window
  const PI_CAPS = { contextWindow: false, hookStatus: true };

  const validation = (over: Partial<SettingsValidationResult> = {}): SettingsValidationResult => ({
    statusLine: 'rcode',
    hooks: 'complete',
    hookDetails: {},
    ...over,
  });

  it('warns when a context-window provider has no statusLine', () => {
    expect(settingsWarningFor(CLAUDE_CAPS, validation({ statusLine: 'missing' }), {}))
      .toEqual({ statusLine: 'missing', hooks: 'complete' });
  });

  it('warns when another tool overwrote a context-window provider statusLine', () => {
    expect(settingsWarningFor(CLAUDE_CAPS, validation({ statusLine: 'foreign' }), { statusLineConsent: 'granted' }))
      .toEqual({ statusLine: 'foreign', hooks: 'complete' });
  });

  it('does not flag a missing statusLine for a provider that has none', () => {
    // Regression: pi and opencode report statusLine 'missing' because they have
    // no statusLine at all. Warning about it produced a permanent, unfixable
    // "statusLine is not configured in Claude Code" banner on every spawn.
    expect(settingsWarningFor(PI_CAPS, validation({ statusLine: 'missing' }), {})).toBeNull();
  });

  it('still warns when a non-Claude provider is missing its status hooks', () => {
    expect(settingsWarningFor(PI_CAPS, validation({ statusLine: 'missing', hooks: 'missing' }), {}))
      .toEqual({ statusLine: 'rcode', hooks: 'missing' });
  });

  it('ignores the hooks check when the provider reports no hook status', () => {
    expect(settingsWarningFor(
      { contextWindow: false, hookStatus: false },
      validation({ hooks: 'missing' }),
      {},
    )).toBeNull();
  });

  it('warns about both problems at once', () => {
    expect(settingsWarningFor(CLAUDE_CAPS, validation({ statusLine: 'missing', hooks: 'partial' }), {}))
      .toEqual({ statusLine: 'missing', hooks: 'partial' });
  });
});
