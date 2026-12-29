import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockLoad = vi.fn();
const mockSave = vi.fn();
const mockFirstPromptTitle = vi.fn();

vi.stubGlobal('window', {
  rcode: {
    store: { load: mockLoad, save: mockSave },
    session: { firstPromptTitle: mockFirstPromptTitle },
  },
});

let uuidCounter = 0;
vi.stubGlobal('crypto', {
  randomUUID: () => `uuid-${++uuidCounter}`,
});

vi.mock('./session-cost.js', () => ({
  getCost: vi.fn().mockReturnValue(null),
  restoreCost: vi.fn(),
}));

vi.mock('./session-context.js', () => ({
  restoreContext: vi.fn(),
}));

import { appState, _resetForTesting as resetAppState } from './state';
import {
  parseTitle,
  clearSession,
  _resetForTesting,
  autoTitleFromFirstPrompt,
  FIRST_PROMPT_RETRY_DELAYS,
} from './session-title';

beforeEach(() => {
  vi.useRealTimers();
  mockFirstPromptTitle.mockReset();
  _resetForTesting();
  resetAppState();
  uuidCounter = 0;
});

function addProjectAndSession(sessionName = 'Session 1') {
  appState.addProject('Test', '/test');
  const project = appState.activeProject!;
  const session = appState.addSession(project.id, sessionName)!;
  return { project, session };
}

describe('parseTitle', () => {
  it('extracts title from a valid separator line', () => {
    const { project, session } = addProjectAndSession();
    parseTitle(session.id, '───────────── my-conversation-title ──');
    const updated = project.sessions.find((s) => s.id === session.id)!;
    expect(updated.name).toBe('my-conversation-title');
  });

  it('handles ANSI-wrapped separator lines', () => {
    const { project, session } = addProjectAndSession();
    parseTitle(session.id, '\x1b[90m───────────── styled-title ──\x1b[0m');
    const updated = project.sessions.find((s) => s.id === session.id)!;
    expect(updated.name).toBe('styled-title');
  });

  it('ignores data without separator pattern', () => {
    const { project, session } = addProjectAndSession();
    parseTitle(session.id, 'Hello, how can I help you?');
    const updated = project.sessions.find((s) => s.id === session.id)!;
    expect(updated.name).toBe('Session 1');
  });

  it('does not extract text spanning across separate separator lines', () => {
    const { project, session } = addProjectAndSession();
    parseTitle(session.id, '────────────────────\r\n› i got a feedback from a user\r\n────────────────────');
    const updated = project.sessions.find((s) => s.id === session.id)!;
    expect(updated.name).toBe('Session 1');
  });

  it('does not extract text between separator lines joined by \\r', () => {
    const { project, session } = addProjectAndSession();
    parseTitle(session.id, '────────────────────\reliran\r────────────────────');
    const updated = project.sessions.find((s) => s.id === session.id)!;
    expect(updated.name).toBe('Session 1');
  });

  it('ignores plain separator lines without a title', () => {
    const { project, session } = addProjectAndSession();
    parseTitle(session.id, '────────────────────────────────────────────────────');
    const updated = project.sessions.find((s) => s.id === session.id)!;
    expect(updated.name).toBe('Session 1');
    // Should still be able to pick up a real title later
    parseTitle(session.id, '───────────── real-title ──');
    expect(project.sessions.find((s) => s.id === session.id)!.name).toBe('real-title');
  });

  it('skips rename when userRenamed is true', () => {
    const { project, session } = addProjectAndSession();
    appState.renameSession(project.id, session.id, 'My Custom Name', true);
    parseTitle(session.id, '───────────── auto-title ──');
    const updated = project.sessions.find((s) => s.id === session.id)!;
    expect(updated.name).toBe('My Custom Name');
  });

  it('stops scanning after first title found', () => {
    const { project, session } = addProjectAndSession();
    parseTitle(session.id, '───────────── first-title ──');
    parseTitle(session.id, '───────────── second-title ──');
    const updated = project.sessions.find((s) => s.id === session.id)!;
    expect(updated.name).toBe('first-title');
  });

  it('respects autoTitleEnabled preference', () => {
    const { project, session } = addProjectAndSession();
    appState.setPreference('autoTitleEnabled', false);
    parseTitle(session.id, '───────────── should-not-apply ──');
    const updated = project.sessions.find((s) => s.id === session.id)!;
    expect(updated.name).toBe('Session 1');
  });
});

describe('clearSession', () => {
  it('allows re-scanning after clear', () => {
    const { project, session } = addProjectAndSession();
    parseTitle(session.id, '───────────── first-title ──');
    expect(project.sessions.find((s) => s.id === session.id)!.name).toBe('first-title');
    clearSession(session.id);
    parseTitle(session.id, '───────────── second-title ──');
    expect(project.sessions.find((s) => s.id === session.id)!.name).toBe('second-title');
  });
});

describe('_resetForTesting', () => {
  it('clears all state', () => {
    const { project, session } = addProjectAndSession();
    parseTitle(session.id, '───────────── a-title ──');
    _resetForTesting();
    // After reset, same session can be titled again
    parseTitle(session.id, '───────────── new-title ──');
    expect(project.sessions.find((s) => s.id === session.id)!.name).toBe('new-title');
  });
});

describe('autoTitleFromFirstPrompt', () => {
  function addSessionWithCliId(cliId = 'cli-1', providerId?: string) {
    appState.addProject('Test', '/test');
    const project = appState.activeProject!;
    const session = appState.addSession(project.id, 'Session 1', undefined, providerId as never)!;
    appState.updateSessionCliId(project.id, session.id, cliId);
    return { project, session };
  }

  async function flushAsync(): Promise<void> {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  }

  it('renames the session from the first user prompt', async () => {
    const { project, session } = addSessionWithCliId('cli-abc');
    mockFirstPromptTitle.mockResolvedValue('fix the login bug');

    autoTitleFromFirstPrompt(session.id, 'session-id');
    await flushAsync();

    expect(mockFirstPromptTitle).toHaveBeenCalledWith('claude', 'cli-abc', '/test', undefined);
    expect(project.sessions.find((s) => s.id === session.id)!.name).toBe('fix the login bug');
  });

  it('passes the pinned profile config dir', async () => {
    appState.profiles.push({ id: 'prof-1', name: 'Work', providerId: 'claude', configDir: '/cfg', managed: true });
    appState.addProject('Test', '/test');
    const project = appState.activeProject!;
    const session = appState.addSession(project.id, 'Session 1', undefined, 'claude', 'prof-1')!;
    appState.updateSessionCliId(project.id, session.id, 'cli-abc');
    mockFirstPromptTitle.mockResolvedValue('profiled title');

    autoTitleFromFirstPrompt(session.id, 'session-id');
    await flushAsync();

    expect(mockFirstPromptTitle).toHaveBeenCalledWith('claude', 'cli-abc', '/test', '/cfg');
    expect(project.sessions.find((s) => s.id === session.id)!.name).toBe('profiled title');
  });

  it('retries until the transcript has the first prompt', async () => {
    vi.useFakeTimers();
    const { project, session } = addSessionWithCliId();
    mockFirstPromptTitle
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('retried title');

    autoTitleFromFirstPrompt(session.id, 'session-id');
    await flushAsync();
    expect(mockFirstPromptTitle).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(FIRST_PROMPT_RETRY_DELAYS[1]);
    expect(mockFirstPromptTitle).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(FIRST_PROMPT_RETRY_DELAYS[2]);
    expect(mockFirstPromptTitle).toHaveBeenCalledTimes(3);
    expect(project.sessions.find((s) => s.id === session.id)!.name).toBe('retried title');
  });

  it('respects autoTitleEnabled preference', async () => {
    appState.setPreference('autoTitleEnabled', false);
    const { project, session } = addSessionWithCliId();
    mockFirstPromptTitle.mockResolvedValue('should not apply');

    autoTitleFromFirstPrompt(session.id, 'session-id');
    await flushAsync();

    expect(mockFirstPromptTitle).not.toHaveBeenCalled();
    expect(project.sessions.find((s) => s.id === session.id)!.name).toBe('Session 1');
  });

  it('skips sessions the user renamed', async () => {
    const { project, session } = addSessionWithCliId();
    appState.renameSession(project.id, session.id, 'My Name', true);
    mockFirstPromptTitle.mockResolvedValue('auto title');

    autoTitleFromFirstPrompt(session.id, 'session-id');
    await flushAsync();

    expect(mockFirstPromptTitle).not.toHaveBeenCalled();
    expect(project.sessions.find((s) => s.id === session.id)!.name).toBe('My Name');
  });

  it('ignores a stale result after the user renamed or the session closed', async () => {
    const { project, session } = addSessionWithCliId();
    let resolveTitle!: (v: string | null) => void;
    mockFirstPromptTitle.mockReturnValue(new Promise((r) => { resolveTitle = r; }));

    autoTitleFromFirstPrompt(session.id, 'session-id');
    await flushAsync();
    appState.renameSession(project.id, session.id, 'Manual', true);
    resolveTitle('too late');
    await flushAsync();

    expect(project.sessions.find((s) => s.id === session.id)!.name).toBe('Manual');
  });

  it('clearSession cancels pending retries', async () => {
    vi.useFakeTimers();
    const { session } = addSessionWithCliId();
    mockFirstPromptTitle.mockResolvedValue(null);

    autoTitleFromFirstPrompt(session.id, 'session-id');
    await flushAsync();
    expect(mockFirstPromptTitle).toHaveBeenCalledTimes(1);

    clearSession(session.id);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mockFirstPromptTitle).toHaveBeenCalledTimes(1);
  });

  it('stops retrying on later working events after a working-triggered attempt ran dry', async () => {
    vi.useFakeTimers();
    const { session } = addSessionWithCliId();
    mockFirstPromptTitle.mockResolvedValue(null);

    autoTitleFromFirstPrompt(session.id, 'working');
    await vi.advanceTimersByTimeAsync(60_000);
    const calls = mockFirstPromptTitle.mock.calls.length;
    expect(calls).toBe(FIRST_PROMPT_RETRY_DELAYS.length);

    autoTitleFromFirstPrompt(session.id, 'working');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mockFirstPromptTitle).toHaveBeenCalledTimes(calls);
  });
});
