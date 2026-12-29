import { stripAnsi } from './ansi';
import { appState } from './state.js';
import type { ProviderId } from '../shared/types.js';

/** Matches a Claude Code separator line containing the conversation title */
const TITLE_RE = /─{3,}\s+(\S[^─]*\S)\s+─{2,}/;

/** Sessions that have already been titled (skip future parsing for performance) */
const titled = new Set<string>();

/** Parse conversation title from raw PTY output and auto-rename the session */
export function parseTitle(sessionId: string, rawData: string): void {
  if (titled.has(sessionId)) return;
  if (!appState.preferences.autoTitleEnabled) return;

  const clean = stripAnsi(rawData);

  // Process line-by-line to avoid matching text spanning across separate separator lines
  for (const line of clean.split(/\r?\n|\r/)) {
    const match = TITLE_RE.exec(line);
    if (!match) continue;

    const title = match[1].trim();
    if (!title) continue;

    titled.add(sessionId);

    // Find the session and check if user renamed it
    for (const project of appState.projects) {
      const session = project.sessions.find((s) => s.id === sessionId);
      if (session) {
        if (!session.userRenamed) {
          appState.renameSession(project.id, sessionId, title);
        }
        return;
      }
    }
    return;
  }
}

/** Retry delays (ms) for reading the first prompt from the transcript. */
export const FIRST_PROMPT_RETRY_DELAYS = [0, 800, 2000, 4000];

/** Sessions already titled from their first prompt (per cliSessionId). */
const promptTitled = new Set<string>();

/** Sessions whose prompt retries ended without a title (won't poll again). */
const promptExhausted = new Set<string>();

/** Pending retry timers per session, so clearSession can cancel them. */
const promptTimers = new Map<string, ReturnType<typeof setTimeout>[]>();

function cancelPromptRetries(sessionId: string): void {
  const timers = promptTimers.get(sessionId);
  if (!timers) return;
  for (const t of timers) clearTimeout(t);
  promptTimers.delete(sessionId);
}

/**
 * Title a session from its first user prompt (read out of the provider's
 * transcript by the main process).
 *
 * Called when the CLI session id arrives (`session-id`) and again whenever the
 * session reports `working` (`working`): providers create their transcript at
 * session start, before the user has typed the first prompt, so the first
 * attempt can run dry. All attempts are no-ops once the session is titled,
 * user-renamed, or already pending.
 */
export function autoTitleFromFirstPrompt(
  sessionId: string,
  trigger: 'session-id' | 'working' = 'working',
): void {
  if (!appState.preferences.autoTitleEnabled) return;
  if (promptTitled.has(sessionId) || promptExhausted.has(sessionId) || promptTimers.has(sessionId)) return;

  const entry = appState.findSessionWithProject(sessionId);
  if (!entry) return;
  const { session } = entry;
  if (session.userRenamed || !session.cliSessionId) return;

  const providerId = (session.providerId || 'claude') as ProviderId;
  const configDir = appState.profileConfigDir(providerId, session.profileId);
  const cliSessionId = session.cliSessionId;
  const timers: ReturnType<typeof setTimeout>[] = [];
  promptTimers.set(sessionId, timers);

  const finish = (): void => {
    clearTimeoutList(timers);
    if (promptTimers.get(sessionId) === timers) promptTimers.delete(sessionId);
  };

  const attempt = async (index: number): Promise<void> => {
    const current = appState.findSessionWithProject(sessionId);
    if (
      !current ||
      current.session.userRenamed ||
      current.session.cliSessionId !== cliSessionId ||
      !appState.preferences.autoTitleEnabled
    ) {
      finish();
      return;
    }

    let title: string | null = null;
    try {
      title = await window.rcode.session.firstPromptTitle(
        providerId,
        cliSessionId,
        current.project.path,
        configDir,
      );
    } catch {
      title = null;
    }

    // Re-check after the await: the session may have been closed, renamed, or
    // re-targeted while the transcript was being read.
    const after = appState.findSessionWithProject(sessionId);
    if (
      !after ||
      after.session.userRenamed ||
      after.session.cliSessionId !== cliSessionId ||
      !appState.preferences.autoTitleEnabled
    ) {
      finish();
      return;
    }

    if (title) {
      promptTitled.add(sessionId);
      finish();
      appState.renameSession(after.project.id, sessionId, title);
      return;
    }

    if (index + 1 < FIRST_PROMPT_RETRY_DELAYS.length) {
      if (promptTimers.get(sessionId) !== timers) {
        clearTimeoutList(timers);
        return;
      }
      timers.push(
        setTimeout(() => {
          void attempt(index + 1);
        }, FIRST_PROMPT_RETRY_DELAYS[index + 1]),
      );
      return;
    }

    // A `working` event means the first prompt was already submitted; if the
    // retries still found nothing, stop polling on later status events.
    if (trigger === 'working') promptExhausted.add(sessionId);
    finish();
  };

  void attempt(0);
}

function clearTimeoutList(timers: ReturnType<typeof setTimeout>[]): void {
  for (const t of timers) clearTimeout(t);
  timers.length = 0;
}

/** Clear a session's title tracking so it can be titled again (e.g., after /clear or session exit) */
export function clearSession(sessionId: string): void {
  titled.delete(sessionId);
  promptTitled.delete(sessionId);
  promptExhausted.delete(sessionId);
  cancelPromptRetries(sessionId);
}

/** @internal Test-only: reset all module state */
export function _resetForTesting(): void {
  titled.clear();
  promptTitled.clear();
  promptExhausted.clear();
  for (const [sessionId] of promptTimers) cancelPromptRetries(sessionId);
}
