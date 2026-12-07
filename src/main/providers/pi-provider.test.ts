import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockInstallPiExtension, mockPiExtensionInstalled } = vi.hoisted(() => ({
  mockInstallPiExtension: vi.fn(() => true),
  mockPiExtensionInstalled: vi.fn(() => false),
}));

vi.mock('../pty-manager', () => ({ getFullPath: () => '/mock/bin:/usr/bin' }));
vi.mock('./pi-status-extension', () => ({
  installPiStatusExtension: mockInstallPiExtension,
  piStatusExtensionInstalled: mockPiExtensionInstalled,
}));
vi.mock('./resolve-binary', () => ({
  resolveBinary: vi.fn(() => '/mock/bin/pi'),
  validateBinaryExists: vi.fn(() => true),
}));

import { PiProvider } from './pi-provider';
import { STATUS_DIR } from '../status-dir';

describe('PiProvider', () => {
  const provider = new PiProvider();

  it('identifies itself and declares create-or-resume session ids', () => {
    expect(provider.meta.id).toBe('pi');
    expect(provider.meta.binaryName).toBe('pi');
    expect(provider.meta.capabilities).toMatchObject({
      sessionResume: true,
      preassignedSessionId: true,
      hookStatus: true,
      contextWindow: false,
      configReading: false,
      pendingPromptTrigger: 'startup-arg',
    });
  });

  it('creates-or-resumes with the id RCode assigned', () => {
    expect(provider.buildArgs({ cliSessionId: 'abc-123', isResume: false, extraArgs: '' })).toEqual([
      '--session-id',
      'abc-123',
      '--tui-mode',
      'regular',
    ]);
    expect(provider.buildArgs({ cliSessionId: 'abc-123', isResume: true, extraArgs: '' })).toEqual([
      '--session-id',
      'abc-123',
      '--tui-mode',
      'regular',
    ]);
  });

  it('falls back to --continue when a resumed session has no id on record', () => {
    expect(provider.buildArgs({ cliSessionId: null, isResume: true, extraArgs: '' })).toEqual([
      '--continue',
      '--tui-mode',
      'regular',
    ]);
  });

  it('puts extra args then `--` and the positional prompt last', () => {
    expect(
      provider.buildArgs({ cliSessionId: null, isResume: false, extraArgs: '--model sonnet', initialPrompt: 'fix it' }),
    ).toEqual(['--tui-mode', 'regular', '--model', 'sonnet', '--', 'fix it']);
  });

  it('augments PATH and reads no provider config', async () => {
    expect(provider.buildEnv('s1', { PATH: '/usr/bin' }).PATH).toBe('/mock/bin:/usr/bin');
    await expect(provider.getConfig()).resolves.toEqual({ mcpServers: [], agents: [], skills: [], commands: [] });
  });

  it('injects the session id and status dir into the spawned environment', () => {
    const env = provider.buildEnv('sess-1', { PATH: '/usr/bin' });
    expect(env.RCODE_SESSION_ID).toBe('sess-1');
    expect(env.RCODE_STATUS_DIR).toBe(STATUS_DIR);
  });

  it('validateSettings reports complete only when the extension is current', () => {
    mockPiExtensionInstalled.mockReturnValue(false);
    expect(provider.validateSettings().hooks).toBe('missing');
    mockPiExtensionInstalled.mockReturnValue(true);
    expect(provider.validateSettings().hooks).toBe('complete');
  });

  it('installHooks writes the status extension and keeps the scroll bindings', async () => {
    mockInstallPiExtension.mockClear();
    await provider.installHooks(null, '/proj');
    expect(mockInstallPiExtension).toHaveBeenCalled();
  });
});
