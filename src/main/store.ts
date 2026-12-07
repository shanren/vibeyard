import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import type { PersistedState } from '../shared/types';

export type { SessionRecord, ProjectRecord, Preferences, PersistedState } from '../shared/types';

const STATE_DIR = path.join(os.homedir(), '.rcode');
const STATE_FILE = path.join(STATE_DIR, 'state.json');

/**
 * The product shipped as "Vibeyard" before 0.0.1 and kept everything in
 * `~/.vibeyard`. That directory is moved into place once, on first boot after
 * the rename, so nobody loses their projects and session history.
 * The literal is spelled out on purpose — grepping `vibeyard` should always
 * find this one line and nothing else.
 */
const LEGACY_STATE_DIR = path.join(os.homedir(), '.vibeyard');

function migrateLegacyStateDir(): void {
  try {
    if (fs.existsSync(STATE_DIR) || !fs.existsSync(LEGACY_STATE_DIR)) return;
    fs.renameSync(LEGACY_STATE_DIR, STATE_DIR);
    console.log('[store] migrated state directory from ~/.vibeyard to ~/.rcode');
  } catch (err) {
    // Different volume, permissions, or a file in the way: fall back to a copy
    // so a failed rename never leaves the user with an empty workspace.
    try {
      fs.cpSync(LEGACY_STATE_DIR, STATE_DIR, { recursive: true });
      console.log('[store] copied state directory from ~/.vibeyard to ~/.rcode');
    } catch (copyErr) {
      console.warn('[store] could not migrate ~/.vibeyard:', copyErr);
    }
  }
}

migrateLegacyStateDir();

let saveTimer: ReturnType<typeof setTimeout> | null = null;

function defaultState(): PersistedState {
  return {
    version: 1,
    projects: [],
    activeProjectId: null,
    preferences: { soundOnSessionWaiting: true, notificationsDesktop: true, debugMode: false, insightsEnabled: true, autoTitleEnabled: true, confirmCloseWorkingSession: true, closeToTray: true, statusChips: true, locale: 'en' },
  };
}

export function loadState(): PersistedState {
  for (const file of [STATE_FILE, STATE_FILE + '.tmp']) {
    try {
      if (!fs.existsSync(file)) continue;
      const raw = fs.readFileSync(file, 'utf-8');
      const parsed = JSON.parse(raw) as PersistedState;
      if (parsed.version !== 1) continue;
      if (file !== STATE_FILE) {
        console.warn('Recovered state from temp file');
      }
      return parsed;
    } catch {
      continue;
    }
  }
  console.warn('No valid state file found, using defaults');
  return defaultState();
}

export function saveState(state: PersistedState): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
  }
  lastState = state;
  saveTimer = setTimeout(() => {
    writeStateAtomically(state);
    saveTimer = null;
  }, 300);
}

let lastState: PersistedState | null = null;

/**
 * The state the renderer last pushed (read by main-process shutdown logic such as
 * the close-to-tray preference, which must not lag behind a debounced disk write).
 */
export function getLastState(): PersistedState | null {
  return lastState;
}

export function flushState(): void {
  if (lastState) {
    saveStateSync(lastState);
  }
}

export function saveStateSync(state: PersistedState): void {
  writeStateAtomically(state);
}

function writeStateAtomically(state: PersistedState): void {
  try {
    if (!fs.existsSync(STATE_DIR)) {
      fs.mkdirSync(STATE_DIR, { recursive: true });
    }
    const tmpFile = STATE_FILE + '.tmp';
    fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf-8');
    fs.renameSync(tmpFile, STATE_FILE);
  } catch (err) {
    console.error('Failed to save state:', err);
  }
}
