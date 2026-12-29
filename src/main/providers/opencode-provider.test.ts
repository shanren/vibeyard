import { describe, it, expect, vi } from 'vitest';

const { mockInstallOpencodePlugin, mockOpencodePluginInstalled } = vi.hoisted(() => ({
  mockInstallOpencodePlugin: vi.fn(() => true),
  mockOpencodePluginInstalled: vi.fn(() => false),
}));

vi.mock('../pty-manager', () => ({ getFullPath: () => '/mock/bin:/usr/bin' }));
vi.mock('./opencode-status-plugin', () => ({
  installOpencodeStatusPlugin: mockInstallOpencodePlugin,
  opencodeStatusPluginInstalled: mockOpencodePluginInstalled,
}));
vi.mock('./resolve-binary', () => ({
  resolveBinary: vi.fn(() => '/mock/bin/opencode'),
  validateBinaryExists: vi.fn(() => true),
}));

vi.mock('./opencode-store', () => ({
  OPENCODE_PATH_PREFIX: 'opencode:',
  listSessions: vi.fn(() => []),
  readFirstUserText: vi.fn(() => null),
  readSessionText: vi.fn(() => ''),
  sessionExists: vi.fn(() => false),
}));

import { OpencodeProvider } from './opencode-provider';
import { listSessions, readFirstUserText, readSessionText, sessionExists } from './opencode-store';
import { STATUS_DIR } from '../status-dir';

describe('OpencodeProvider', () => {
  const provider = new OpencodeProvider();

  it('identifies itself and declares create-or-resume session ids', () => {
    expect(provider.meta.id).toBe('opencode');
    expect(provider.meta.binaryName).toBe('opencode');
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
    expect(provider.buildArgs({ cliSessionId: 'sess-9', isResume: false, extraArgs: '' })).toEqual(['--session', 'sess-9']);
    expect(provider.buildArgs({ cliSessionId: 'sess-9', isResume: true, extraArgs: '' })).toEqual(['--session', 'sess-9']);
  });

  it('falls back to --continue when a resumed session has no id on record', () => {
    expect(provider.buildArgs({ cliSessionId: null, isResume: true, extraArgs: '' })).toEqual(['--continue']);
  });

  it('passes the prompt through --prompt, not positionally', () => {
    expect(
      provider.buildArgs({ cliSessionId: null, isResume: false, extraArgs: '--auto', initialPrompt: 'explain this' }),
    ).toEqual(['--auto', '--prompt', 'explain this']);
  });

  it('augments PATH and reads no provider config', async () => {
    expect(provider.buildEnv('s1', { PATH: '/usr/bin' }).PATH).toBe('/mock/bin:/usr/bin');
    await expect(provider.getConfig()).resolves.toEqual({ mcpServers: [], agents: [], skills: [], commands: [] });
  });
});

describe('OpencodeProvider on-disk history', () => {
  it('maps database rows onto transcript descriptors', async () => {
    vi.mocked(listSessions).mockReturnValue([
      { id: 'ses_a', directory: 'E:/work/app', title: 't', updatedMs: 1700 },
    ]);
    const found = await new OpencodeProvider().discoverTranscripts();
    expect(found).toEqual([
      { cliSessionId: 'ses_a', transcriptPath: 'opencode:ses_a', projectCwd: 'E:/work/app', mtimeMs: 1700 },
    ]);
  });

  it('reports a pseudo path only for sessions the database knows', () => {
    const provider = new OpencodeProvider();
    vi.mocked(sessionExists).mockReturnValue(true);
    expect(provider.getTranscriptPath('ses_a')).toBe('opencode:ses_a');
    vi.mocked(sessionExists).mockReturnValue(false);
    expect(provider.getTranscriptPath('ses_gone')).toBeNull();
  });

  it('reads transcript text through the store', async () => {
    vi.mocked(listSessions).mockReturnValue([{ id: 'ses_a', directory: 'E:/work/app', title: 't', updatedMs: 1 }]);
    vi.mocked(readSessionText).mockReturnValue('prior conversation');
    expect(await new OpencodeProvider().indexTranscript('opencode:ses_a')).toEqual({
      text: 'prior conversation',
      cwd: 'E:/work/app',
    });
    expect(await new OpencodeProvider().indexTranscript('not-a-pseudo-path')).toEqual({ text: '', cwd: '' });
  });

  it('reads the first user prompt through the store', async () => {
    vi.mocked(readFirstUserText).mockReturnValue('why is the build red');
    expect(await new OpencodeProvider().firstUserPrompt('opencode:ses_a')).toBe('why is the build red');
    expect(await new OpencodeProvider().firstUserPrompt('not-a-pseudo-path')).toBeNull();
  });

  it('injects the session id and status dir into the spawned environment', () => {
    const env = new OpencodeProvider().buildEnv('sess-1', { PATH: '/usr/bin' });
    expect(env.RCODE_SESSION_ID).toBe('sess-1');
    expect(env.RCODE_STATUS_DIR).toBe(STATUS_DIR);
  });

  it('validateSettings reports complete only when the plugin is current', () => {
    mockOpencodePluginInstalled.mockReturnValue(false);
    expect(new OpencodeProvider().validateSettings().hooks).toBe('missing');
    mockOpencodePluginInstalled.mockReturnValue(true);
    expect(new OpencodeProvider().validateSettings().hooks).toBe('complete');
  });

  it('installHooks writes the status plugin', async () => {
    mockInstallOpencodePlugin.mockClear();
    await new OpencodeProvider().installHooks(null, '/proj');
    expect(mockInstallOpencodePlugin).toHaveBeenCalled();
  });
});
