# Session Status Chips Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give pi and opencode a real status pipeline (so all six CLIs report completion) and add three global status chips to the title bar — 进行中 / 待处理 / 已完成 — each opening a `project · session` menu that switches to the session.

**Architecture:** Reuse the existing `<os.tmpdir()>/rcode/<sessionId>.status` file protocol that claude/codex/copilot/gemini already write to. pi gets a managed extension (`~/.pi/agent/extensions/rcode-status.ts`), opencode gets a managed plugin (`<configDir>/plugins/rcode-status.js`); both write the same `Event:status` files, so `hook-status.ts`, the IPC layer, and `session-activity.ts` need no pipeline changes. The renderer side is one new DOM-free selector plus one mount point in the existing title bar.

**Tech Stack:** TypeScript (main = CommonJS via `tsc`, renderer = esbuild IIFE bundle), vanilla DOM (no framework), Vitest, Electron.

**Spec:** `specs/2026-12-07-session-status-chips.md` (read it — especially §4 for the three-bucket definitions and §11 for the decisions made after review).

## Global Constraints

- **No new dependencies.** Both new CLIs are spoken to through hand-written generated source strings, exactly like `codex-hooks.ts` / `copilot-hooks.ts` do today.
- **Status file protocol is fixed:** `<STATUS_DIR>/<sessionId>.status`, content exactly `Event:status` (e.g. `Stop:completed`). `STATUS_DIR` is `<os.tmpdir()>/rcode`. Do not invent a second format.
- **Session id arrives via `RCODE_SESSION_ID`** (env), status dir via `RCODE_STATUS_DIR`. Generated extension/plugin code must do nothing at all when either is absent (a user running `pi`/`opencode` outside RCode must see zero side effects).
- **Generated files are marker-scoped.** Every file RCode writes into a shared third-party directory starts with `// @rcode-managed`. RCode only ever writes or replaces its own file and never deletes or rewrites anything else in that directory.
- **Installed-code failures must never break a spawn or a startup pass.** All FS work in installers is wrapped; the startup loop already try/catches each provider (`src/main/main.ts`, `runDeferredStartupWork`).
- **Colors only from design tokens** (`--app-status-working`, `--app-status-input`, `--app-status-completed`, `--vscode-disabledForeground`). No literal colors in CSS or TS.
- **All user-facing strings go through `t()`**, with both `src/renderer/locales/en.json` and `zh-CN.json` updated.
- **Tests build paths with `path.join`**, never forward-slash literals (CI runs windows-latest).
- **Commits use the repo's `/commit` command**, never a hand-written `git commit` (CLAUDE.md → Git Workflow).
- **Do not edit `CHANGELOG.md`** (auto-generated at release).

## Review Focus

Conditions the spec implies but no single task's happy-path tests would catch. Each line names the owning task whose tests pin it.

1. **A pi/opencode session that never reports** (extension not yet installed, extension throws at load, user's pi predates `agent_settled`) — it must appear in **no** bucket, never as 待处理. Owned by Task 6 (selector) + Task 7 (mount).
2. **pi auto-retry after `agent_end`** (retry / auto-compact / queued follow-up) — must not flash 已完成 in the middle of a run. Owned by Task 2: the immediate completion signal is `agent_settled`, and the `agent_end` path only fires through a debounce timer that any new `agent_start`/`tool_call` clears. Task 8 Step 2 verifies it for real.
3. **Esc-interrupted session** — must not land in 待处理. Owned by Task 1 (`isInterrupted`) + Task 6.
4. **Completion watched live vs. off-screen** — finishing while you are looking at it must NOT enter 已完成; finishing while you are elsewhere MUST. Owned by Task 6.
5. **200+ sessions / a session whose project was just deleted** — menu capped at 50 rows with a `还有 N 个` line, no dead rows, no crash. Owned by Task 6 (cap constant, removed-project filtering) + Task 7 (menu build).

---

### Task 1: Session activity accessors (`hasWorked` / `isInterrupted`)

**Files:**
- Modify: `src/renderer/session-activity.ts`
- Test: `src/renderer/session-activity.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `hasWorked(sessionId: string): boolean`, `isInterrupted(sessionId: string): boolean` — both read-only, both `false` for unknown ids. `SessionState` gains `worked: boolean`.

- [ ] **Step 1: Write the failing tests**

Add to `src/renderer/session-activity.test.ts` (follow that file's existing `beforeEach(() => _resetForTesting())` and imports):

```ts
it('hasWorked is false for a freshly initialised session', () => {
  initSession('s1');
  expect(hasWorked('s1')).toBe(false);
});

it('hasWorked becomes true once the session reports working, and stays true', () => {
  initSession('s1');
  setHookStatus('s1', 'working');
  expect(hasWorked('s1')).toBe(true);
  setHookStatus('s1', 'completed');
  expect(hasWorked('s1')).toBe(true);
});

it('isInterrupted reflects notifyInterrupt and is cleared by UserPromptSubmit', () => {
  initSession('s1');
  setHookStatus('s1', 'working');
  notifyInterrupt('s1');
  expect(isInterrupted('s1')).toBe(true);
  setHookStatus('s1', 'working', 'UserPromptSubmit');
  expect(isInterrupted('s1')).toBe(false);
});

it('hasWorked and isInterrupted are false for an unknown session', () => {
  expect(hasWorked('nope')).toBe(false);
  expect(isInterrupted('nope')).toBe(false);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/renderer/session-activity.test.ts`
Expected: FAIL — `hasWorked` / `isInterrupted` are not exported.

- [ ] **Step 3: Implement**

In `src/renderer/session-activity.ts`:

- Extend `interface SessionState` to `{ status: SessionStatus; interrupted: boolean; worked: boolean }`.
- In `initSession`, seed `worked: false`.
- In `setStatus`, before notifying: `if (status === 'working') state.worked = true;` (the early return already guarantees this runs only on an actual change).
- Export:

```ts
/** Has this session ever entered 'working'? Distinguishes "waiting on you" from "never reported". */
export function hasWorked(sessionId: string): boolean {
  return sessions.get(sessionId)?.worked === true;
}

/** True between an Esc interrupt and the next definitive hook event. */
export function isInterrupted(sessionId: string): boolean {
  return sessions.get(sessionId)?.interrupted === true;
}
```

`_resetForTesting` already clears the map, so both reset for free.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/renderer/session-activity.test.ts`
Expected: PASS (all pre-existing tests in the file still green).

- [ ] **Step 5: Commit**

Run `/commit`.

---

### Task 2: pi status extension

**Files:**
- Create: `src/main/providers/pi-status-extension.ts`
- Test: `src/main/providers/pi-status-extension.test.ts`
- Modify: `src/main/providers/pi-keybindings.ts` (export the agent dir helper — see Step 3)

**Interfaces:**
- Consumes: `STATUS_DIR` from `src/main/status-dir.ts` (created in Task 4 — this task does **not** import it; the extension reads the dir from env at runtime).
- Produces: `PI_STATUS_EXTENSION_MARKER`, `PI_STATUS_EXTENSION_FILE = 'rcode-status.ts'`, `piStatusExtensionPath(): string`, `buildPiStatusExtensionSource(): string`, `installPiStatusExtension(): boolean`, `piStatusExtensionInstalled(): boolean`.

- [ ] **Step 1: Write the failing test**

Create `src/main/providers/pi-status-extension.test.ts`:

```ts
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

  it('reports the six lifecycle events and never uses agent_end', () => {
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
    // fallback for pi builds that predate it, and any resumed work cancels it.
    expect(src).toContain("on('agent_end'");
    expect(src).toContain('SETTLE_FALLBACK_MS');
    expect(src).toContain('clearTimeout(');
    // Status values the existing pipeline understands.
    expect(src).toContain("'Stop', 'completed'");
    expect(src).toContain("'PermissionRequest', 'input'");
    expect(src).toContain('RCODE_SESSION_ID');
    expect(src).toContain('RCODE_STATUS_DIR');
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
    mock.writeFileSync.mockImplementation(() => { throw new Error('EPERM'); });
    expect(installPiStatusExtension()).toBe(false);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run src/main/providers/pi-status-extension.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/main/providers/pi-status-extension.ts`**

In `pi-keybindings.ts`, export the existing `agentDir()` as `piAgentDir()` (keep the internal use; do not change behaviour) so both features agree on `~/.pi/agent`.

Then in the new file export:

```ts
export const PI_STATUS_EXTENSION_MARKER = '// @rcode-managed';
export const PI_STATUS_EXTENSION_FILE = 'rcode-status.ts';
export function piStatusExtensionPath(): string;   // path.join(piAgentDir(), 'extensions', PI_STATUS_EXTENSION_FILE)
export function buildPiStatusExtensionSource(): string;
export function installPiStatusExtension(): boolean;   // true = wrote, false = already current or failed
export function piStatusExtensionInstalled(): boolean; // existsSync && content === source
```

`buildPiStatusExtensionSource()` returns this exact source (a single template literal; no dependencies on the RCode bundle):

```ts
// @rcode-managed
// Written by RCode. Reports pi lifecycle events as RCode session status by
// writing the same `Event:status` file every other provider's hooks write.
// Nothing happens when RCode did not spawn this pi process.
import * as fs from 'node:fs';
import * as path from 'node:path';

const SETTLE_FALLBACK_MS = 1500;
const sessionId = process.env.RCODE_SESSION_ID;
const statusDir = process.env.RCODE_STATUS_DIR;
let settleTimer: any = null;

function write(event: string, status: string): void {
  try {
    if (!sessionId || !statusDir) return;
    fs.mkdirSync(statusDir, { recursive: true });
    fs.writeFileSync(path.join(statusDir, sessionId + '.status'), event + ':' + status);
  } catch {
    // Status reporting must never disturb the session.
  }
}

function cancelSettle(): void {
  try {
    if (settleTimer) clearTimeout(settleTimer);
  } catch { /* ignore */ }
  settleTimer = null;
}

function markWorking(): void {
  cancelSettle();
  write('PreToolUse', 'working');
}

export default function (pi: any): void {
  const on = (name: string, handler: () => void): void => {
    try {
      pi.on(name, () => {
        try { handler(); } catch { /* ignore */ }
      });
    } catch {
      // Older pi builds do not know every event name; ignore unknown ones.
    }
  };

  on('session_start', () => write('SessionStart', 'waiting'));
  on('before_agent_start', markWorking);
  on('agent_start', markWorking);
  on('tool_call', markWorking);
  on('ui_prompt_start', () => write('PermissionRequest', 'input'));
  on('ui_prompt_end', markWorking);
  // `agent_settled` is final: pi will not continue on its own.
  on('agent_settled', () => { cancelSettle(); write('Stop', 'completed'); });
  // `agent_end` is NOT final (pi may retry, auto-compact and retry, or pick up
  // queued messages), so it only arms a timer — resumed work cancels it, and a
  // pi build without `agent_settled` still reports completion eventually.
  on('agent_end', () => {
    cancelSettle();
    try {
      settleTimer = setTimeout(() => { settleTimer = null; write('Stop', 'completed'); }, SETTLE_FALLBACK_MS);
      if (settleTimer && typeof settleTimer.unref === 'function') settleTimer.unref();
    } catch { /* ignore */ }
  });
  on('session_shutdown', () => { cancelSettle(); write('SessionEnd', 'completed'); });
}
```

`installPiStatusExtension()` = `mkdirSync(dirname, {recursive:true})` + `writeFileSync` when `piStatusExtensionInstalled()` is false; wrap the whole body in try/catch returning `false` on error.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/main/providers/pi-status-extension.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

Run `/commit`.

---

### Task 3: opencode status plugin

**Files:**
- Create: `src/main/providers/opencode-status-plugin.ts`
- Test: `src/main/providers/opencode-status-plugin.test.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: `OPENCODE_STATUS_PLUGIN_MARKER`, `OPENCODE_STATUS_PLUGIN_FILE = 'rcode-status.js'`, `opencodeConfigDir(): string`, `opencodeStatusPluginPath(): string`, `buildOpencodeStatusPluginSource(): string`, `installOpencodeStatusPlugin(): boolean`, `opencodeStatusPluginInstalled(): boolean`.

- [ ] **Step 1: Write the failing test**

Same shape as Task 2's test (mock `fs` + `os`), plus a config-dir precedence group:

```ts
it('resolves the config dir OPENCODE_CONFIG_DIR > XDG_CONFIG_HOME > ~/.config', () => {
  mock.env.mockReturnValue({ OPENCODE_CONFIG_DIR: '/custom/oc' });
  expect(opencodeConfigDir()).toBe('/custom/oc');
  mock.env.mockReturnValue({ XDG_CONFIG_HOME: '/xdg' });
  expect(opencodeConfigDir()).toBe(path.join('/xdg', 'opencode'));
  mock.env.mockReturnValue({});
  expect(opencodeConfigDir()).toBe(
    path.join(path.sep, 'home', 'u', '.config', 'opencode'),
  );
});

it('subscribes the event bus and maps completion + pending to status values', () => {
  const src = buildOpencodeStatusPluginSource();
  expect(src.startsWith(OPENCODE_STATUS_PLUGIN_MARKER)).toBe(true);
  expect(src).toContain('session.idle');
  expect(src).toContain('permission.asked');
  expect(src).toContain('question.asked');
  expect(src).toContain("'Stop', 'completed'");
  expect(src).toContain("'PermissionRequest', 'input'");
  expect(src).toContain('RCODE_SESSION_ID');
});
```

(Use `path.join` for every expected path — mock `process.env` via a `vi.hoisted` `env` fn and restore it in `afterEach`.)

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run src/main/providers/opencode-status-plugin.test.ts` → FAIL (module not found).

- [ ] **Step 3: Implement `src/main/providers/opencode-status-plugin.ts`**

```ts
export const OPENCODE_STATUS_PLUGIN_MARKER = '// @rcode-managed';
export const OPENCODE_STATUS_PLUGIN_FILE = 'rcode-status.js';
export function opencodeConfigDir(): string {
  const explicit = process.env.OPENCODE_CONFIG_DIR;
  if (explicit) return explicit;
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(base, 'opencode');
}
export function opencodeStatusPluginPath(): string; // join(opencodeConfigDir(), 'plugins', OPENCODE_STATUS_PLUGIN_FILE)
export function buildOpencodeStatusPluginSource(): string;
export function installOpencodeStatusPlugin(): boolean;
export function opencodeStatusPluginInstalled(): boolean;
```

Plugin source (CommonJS-style default export, no dependencies):

```js
// @rcode-managed
// Written by RCode. Subscribes to the opencode event bus and writes the
// `Event:status` file RCode's status pipeline already watches.
const fs = require('node:fs');
const path = require('node:path');

const sessionId = process.env.RCODE_SESSION_ID;
const statusDir = process.env.RCODE_STATUS_DIR;

function write(event, status) {
  try {
    if (!sessionId || !statusDir) return;
    fs.mkdirSync(statusDir, { recursive: true });
    fs.writeFileSync(path.join(statusDir, sessionId + '.status'), event + ':' + status);
  } catch {
    // Never disturb the session.
  }
}

module.exports = async function () {
  return {
    event: async ({ event }) => {
      try {
        const type = event && event.type;
        if (!type) return;
        if (type === 'session.idle') write('Stop', 'completed');
        else if (type === 'permission.asked' || type === 'question.asked') write('PermissionRequest', 'input');
        else if (type === 'session.error') write('StopFailure', 'waiting');
        else if (type === 'permission.replied' || type === 'question.replied' || type === 'question.rejected') write('PreToolUse', 'working');
        else if (type === 'message.part.updated' || type === 'session.status') write('PreToolUse', 'working');
      } catch {
        // ignore
      }
    },
  };
};
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/main/providers/opencode-status-plugin.test.ts` → PASS.

- [ ] **Step 5: Commit**

Run `/commit`.

---

### Task 4: Wire both providers (capabilities, install, validate, env)

**Files:**
- Create: `src/main/status-dir.ts`
- Modify: `src/main/hook-status.ts` (import + re-export `STATUS_DIR`)
- Modify: `src/main/providers/pi-provider.ts`
- Modify: `src/main/providers/opencode-provider.ts`
- Test: `src/main/providers/pi-provider.test.ts`, `src/main/providers/opencode-provider.test.ts`

**Interfaces:**
- Consumes: Task 2 (`installPiStatusExtension`, `piStatusExtensionInstalled`), Task 3 (`installOpencodeStatusPlugin`, `opencodeStatusPluginInstalled`).
- Produces: `STATUS_DIR` re-exported from `src/main/hook-status.ts` (unchanged name) and defined in `src/main/status-dir.ts`; both providers now report `capabilities.hookStatus === true` and set `RCODE_SESSION_ID` / `RCODE_STATUS_DIR` in `buildEnv`.

- [ ] **Step 1: Write the failing tests**

In `src/main/providers/pi-provider.test.ts`:

```ts
it('declares hook status support now that the status extension exists', () => {
  expect(new PiProvider().meta.capabilities.hookStatus).toBe(true);
});

it('injects the session id and status dir into the spawned environment', () => {
  const env = new PiProvider().buildEnv('sess-1', { PATH: '/bin' });
  expect(env.RCODE_SESSION_ID).toBe('sess-1');
  expect(env.RCODE_STATUS_DIR).toBe(STATUS_DIR);
});

it('validateSettings reports complete only when the extension is current', () => {
  mockExtensionInstalled(false);
  expect(new PiProvider().validateSettings().hooks).toBe('missing');
  mockExtensionInstalled(true);
  expect(new PiProvider().validateSettings().hooks).toBe('complete');
});
```

Mirror the same three cases in `opencode-provider.test.ts` with `OpencodeProvider`, plus one asserting `installHooks()` calls the installer:

```ts
it('installHooks writes the status plugin', async () => {
  await new OpencodeProvider().installHooks(null, '/proj');
  expect(mockInstallOpencodeStatusPlugin).toHaveBeenCalled();
});
```

(Mock the two installer modules with `vi.mock`; `STATUS_DIR` is imported from `../hook-status` in the test.)

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/main/providers/pi-provider.test.ts src/main/providers/opencode-provider.test.ts`
Expected: FAIL — `hookStatus` is `false`, env vars absent.

- [ ] **Step 3: Implement**

`src/main/status-dir.ts`:

```ts
import * as os from 'os';
import * as path from 'path';
/** Scratch directory short-lived CLI hook/extension processes write status files into. */
export const STATUS_DIR = path.join(os.tmpdir(), 'rcode');
```

`src/main/hook-status.ts`: replace the local `export const STATUS_DIR = ...` with `import { STATUS_DIR } from './status-dir';` plus `export { STATUS_DIR };` so every existing importer keeps working. Nothing else in that file changes.

`pi-provider.ts`:
- `capabilities.hookStatus: true`, and replace the `Pi` capability comment that says status hooks are unimplemented.
- `buildEnv(sessionId, baseEnv)`: after the `PATH` line add `env.RCODE_SESSION_ID = sessionId;` and `env.RCODE_STATUS_DIR = STATUS_DIR;`.
- `installHooks()`: keep `ensurePiLineScrollBindings()` and add `installPiStatusExtension();`.
- `validateSettings()`: return `{ statusLine: 'missing', hooks: piStatusExtensionInstalled() ? 'complete' : 'missing', hookDetails: { statusExtension: piStatusExtensionInstalled() } }`.

`opencode-provider.ts`: same four edits, calling `installOpencodeStatusPlugin` / `opencodeStatusPluginInstalled` and using `hookDetails: { statusPlugin: ... }`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/main/providers/pi-provider.test.ts src/main/providers/opencode-provider.test.ts src/main/hook-status.test.ts src/main/providers/opencode-store.test.ts`
Expected: PASS. `hook-status.test.ts` must stay green — it proves the `STATUS_DIR` move broke nothing.

- [ ] **Step 5: Commit**

Run `/commit`.

---

### Task 5: Unread clears on project switch too

**Files:**
- Modify: `src/renderer/session-unread.ts`
- Test: `src/renderer/session-unread.test.ts`

**Interfaces:**
- Consumes: `appState.on('project-changed')` (already emitted by `setActiveProject` in `src/renderer/state.ts`).
- Produces: no signature change.

- [ ] **Step 1: Write the failing test**

In `src/renderer/session-unread.test.ts` (it already has `setupProjects()`, `simulateStatusChange()`, `fireAppStateEvent()` and a mocked `./state`):

```ts
t('clears unread for the active session when the project switches', () => {
  setupProjects();
  // s2 (p2) completes while p1 is active → unread
  simulateStatusChange('s2', 'working');
  simulateStatusChange('s2', 'completed');
  expect(isUnread('s2')).toBe(true);
  // Switching to p2 emits only project-changed; s2 is now the visible session.
  mockAppState.activeProjectId = 'p2';
  fireAppStateEvent('project-changed', { projectId: 'p2' });
  expect(isUnread('s2')).toBe(false);
});
```

(If `fireAppStateEvent` is not exported to the test scope yet, use the file's existing listener-map accessor — do not invent a second event bus.)

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/renderer/session-unread.test.ts` → FAIL on the last assertion.

- [ ] **Step 3: Implement**

Extract the body of the existing `session-changed` handler into `clearActiveSessionUnread()` and register it for both events:

```ts
appState.on('session-changed', clearActiveSessionUnread);
appState.on('project-changed', clearActiveSessionUnread);
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run src/renderer/session-unread.test.ts` → PASS.

- [ ] **Step 5: Commit**

Run `/commit`.

---

### Task 6: Status-chip selector (pure) + preference plumbing

**Files:**
- Create: `src/renderer/components/status-chips.ts` (selector half only; the mount half is Task 7)
- Test: `src/renderer/components/status-chips.test.ts`
- Modify: `src/shared/types.ts` (Preferences), `src/renderer/state.ts` (renderer defaults), `src/main/store.ts` (main defaults)
- Modify: `src/renderer/locales/en.json`, `src/renderer/locales/zh-CN.json`
- Modify: `src/renderer/components/preferences/general-section.ts`
- Test: `src/main/store.test.ts` (default value)

**Interfaces:**
- Consumes: `hasWorked` / `isInterrupted` (Task 1), `SessionStatus` and `getStatus` from `../session-activity`, `isUnread` from `../session-unread`, `isCliSession` from `../session-utils`.
- Produces:
  - `export type StatusBucket = 'working' | 'pending' | 'completed'`
  - `export interface StatusBucketRow { sessionId: string; sessionName: string; projectId: string; projectName: string; providerId: string }`
  - `export interface StatusBucketInput { projects: ProjectRecord[]; statusOf: (id: string) => SessionStatus; changedAtOf: (id: string) => number; isUnread: (id: string) => boolean; hasWorked: (id: string) => boolean; isInterrupted: (id: string) => boolean }`
  - `export interface StatusBuckets { working: StatusBucketRow[]; pending: StatusBucketRow[]; completed: StatusBucketRow[] }`
  - `export function selectStatusBuckets(input: StatusBucketInput): StatusBuckets`
  - `export const STATUS_BUCKET_ROW_LIMIT = 50`
  - `Preferences.statusChips?: boolean` (absent ⇒ enabled)

- [ ] **Step 1: Write the failing selector tests**

Model the file on `src/renderer/components/active-sessions-panel.test.ts` (local `project()` factory, injected functions, no singletons):

```ts
const input = (over: Partial<StatusBucketInput> = {}): StatusBucketInput => ({
  projects: [],
  statusOf: () => 'idle',
  changedAtOf: () => 0,
  isUnread: () => false,
  hasWorked: () => false,
  isInterrupted: () => false,
  ...over,
});

it('buckets working / pending / completed from status alone', () => {
  const projects = [project('p1', 'Alpha', [{ id: 'a' }, { id: 'b' }, { id: 'c' }])];
  const r = selectStatusBuckets(input({
    projects,
    statusOf: id => ({ a: 'working', b: 'input', c: 'completed' } as const)[id as 'a'],
    isUnread: id => id === 'c',
  }));
  expect([r.working.length, r.pending.length, r.completed.length]).toEqual([1, 1, 1]);
});

it('an empty session that never worked is never pending', () => {
  const projects = [project('p1', 'Alpha', [{ id: 'a' }])];
  const r = selectStatusBuckets(input({ projects, statusOf: () => 'waiting', hasWorked: () => false }));
  expect(r.pending).toHaveLength(0);
});

it('a session that worked and then waits is pending', () => {
  const projects = [project('p1', 'Alpha', [{ id: 'a' }])];
  const r = selectStatusBuckets(input({
    projects, statusOf: () => 'waiting', hasWorked: () => true,
  }));
  expect(r.pending.map(x => x.sessionId)).toEqual(['a']);
});

it('an interrupted session is not pending', () => {
  const projects = [project('p1', 'Alpha', [{ id: 'a' }])];
  const r = selectStatusBuckets(input({
    projects, statusOf: () => 'waiting', hasWorked: () => true, isInterrupted: () => true,
  }));
  expect(r.pending).toHaveLength(0);
});

it('completed only when unread', () => {
  const projects = [project('p1', 'Alpha', [{ id: 'a' }, { id: 'b' }])];
  const r = selectStatusBuckets(input({
    projects, statusOf: () => 'completed', isUnread: id => id === 'a',
  }));
  expect(r.completed.map(x => x.sessionId)).toEqual(['a']);
});

it('excludes non-CLI sessions (file readers, diffs)', () => {
  const projects = [project('p1', 'Alpha', [{ id: 'a', type: 'file-reader' }])];
  const r = selectStatusBuckets(input({ projects, statusOf: () => 'working' }));
  expect(r.working).toHaveLength(0);
});

it('groups by project, orders groups by their newest row, rows by recency', () => {
  const projects = [
    project('p1', 'Alpha', [{ id: 'a1' }, { id: 'a2' }]),
    project('p2', 'Beta', [{ id: 'b1' }]),
  ];
  const r = selectStatusBuckets(input({
    projects,
    statusOf: () => 'working',
    changedAtOf: id => ({ a1: 10, a2: 30, b1: 20 } as Record<string, number>)[id] ?? 0,
  }));
  expect(r.working.map(x => x.sessionId)).toEqual(['a2', 'a1', 'b1']);
});

it('drops a session whose project is gone', () => {
  const r = selectStatusBuckets(input({ projects: [], statusOf: () => 'working' }));
  expect(r.working).toHaveLength(0);
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/renderer/components/status-chips.test.ts` → FAIL (module not found).

- [ ] **Step 3: Implement the selector**

`selectStatusBuckets` walks `input.projects` → `project.sessions`, skips non-CLI sessions, computes one bucket per session:

- `working` → `buckets.working`
- `input` → `buckets.pending`; `waiting` → `buckets.pending` only when `hasWorked(id) && !isInterrupted(id)`
- `completed` → `buckets.completed` only when `isUnread(id)`
- everything else → nowhere

Sorting: group rows by `projectId`; order groups by the maximum `changedAtOf` inside the group (desc); inside a group order by `changedAtOf` desc; ties by `projectName` then `sessionName` (`localeCompare`). Return rows already flattened in that order.

- [ ] **Step 4: Run to verify the selector passes**

Run: `npx vitest run src/renderer/components/status-chips.test.ts` → PASS.

- [ ] **Step 5: Write the failing preference-defaults test**

In `src/main/store.test.ts`, extend the existing default-state expectation:

```ts
expect(loadState().preferences.statusChips).toBe(true);
```

Run: `npx vitest run src/main/store.test.ts` → FAIL.

- [ ] **Step 6: Implement the preference**

- `src/shared/types.ts`: add `/** Title-bar session status chips (absent ⇒ enabled). */ statusChips?: boolean;` next to `closeToTray`.
- `src/renderer/state.ts` `defaultPreferences`: add `statusChips: true,`.
- `src/main/store.ts` default `preferences`: add `statusChips: true,`.
- `src/renderer/locales/en.json`: `general.statusChips: "Show session status chips in the title bar"`; `zh-CN.json`: `"在标题栏显示会话状态"`。
- `src/renderer/components/preferences/general-section.ts`: add a `toggleRow('pref-status-chips', t('general.statusChips'), appState.preferences.statusChips !== false)` after the close-to-tray row, with a `statusChipsCheckbox` module variable and an `appState.setPreference('statusChips', statusChipsCheckbox.checked)` line in `save()` — mirror the `closeToTray` pair exactly.

Run: `npx vitest run src/main/store.test.ts` → PASS.

- [ ] **Step 7: Commit**

Run `/commit`.

---

### Task 7: Chips in the title bar

**Files:**
- Modify: `src/renderer/components/status-chips.ts` (mount half)
- Modify: `src/renderer/components/title-bar.ts` (`renderTitleBar`)
- Modify: `src/renderer/index.ts` (init table)
- Modify: `src/renderer/icons.ts` (three glyphs)
- Modify: `src/renderer/styles/title-bar.css`
- Modify: `src/renderer/locales/en.json`, `zh-CN.json`
- Test: `src/renderer/components/status-chips.test.ts` (mount-level cases appended)

**Interfaces:**
- Consumes: Task 6's `selectStatusBuckets` + `STATUS_BUCKET_ROW_LIMIT`; `showContextMenu`, `MenuEntry` from `./context-menu`; `getStatus`, `hasWorked`, `isInterrupted`, `onChange` from `../session-activity`; `isUnread`, `onChange` from `../session-unread`; `appState`.
- Produces: `initStatusChips(): void`, `renderStatusChipsInto(container: HTMLElement): void`.

- [ ] **Step 1: Write the failing mount tests**

Append to `status-chips.test.ts`. Keep them DOM-free where possible: extract `buildChipMenuEntries(buckets, onPick, limit)` as a pure function and test it.

```ts
it('builds menu entries as "Project · session" and calls back with the ids', () => {
  const picked: Array<[string, string]> = [];
  const entries = buildChipMenuEntries(
    { working: [], pending: [], completed: [
      { sessionId: 's1', sessionName: 'Fix hooks', projectId: 'p1', projectName: 'vibeyard', providerId: 'pi' },
    ] },
    'completed',
    (projectId, sessionId) => picked.push([projectId, sessionId]),
  );
  const row = entries.find(e => !('separator' in e)) as MenuOption;
  expect(row.label).toBe('vibeyard · Fix hooks');
  row.action();
  expect(picked).toEqual([['p1', 's1']]);
});

it('caps the menu and appends a "还有 N 个" row', () => {
  const rows = Array.from({ length: STATUS_BUCKET_ROW_LIMIT + 5 }, (_, i) => ({
    sessionId: `s${i}`, sessionName: `n${i}`, projectId: 'p1', projectName: 'vibeyard', providerId: 'pi',
  }));
  const entries = buildChipMenuEntries({ working: rows, pending: [], completed: [] }, 'working', () => {});
  const labels = entries.filter(e => !('separator' in e)).map(e => (e as MenuOption).label);
  expect(labels).toHaveLength(STATUS_BUCKET_ROW_LIMIT + 1);
  expect(labels.at(-1)).toContain('5');
});

it('shows a single disabled row when the bucket is empty', () => {
  const entries = buildChipMenuEntries({ working: [], pending: [], completed: [] }, 'working', () => {});
  expect(entries).toHaveLength(1);
  expect((entries[0] as MenuOption).disabled).toBe(true);
});
```

Run: `npx vitest run src/renderer/components/status-chips.test.ts` → FAIL.

- [ ] **Step 2: Implement the mount half**

In `status-chips.ts` add:

```ts
export function buildChipMenuEntries(
  buckets: StatusBuckets,
  bucket: StatusBucket,
  onPick: (projectId: string, sessionId: string) => void,
): MenuEntry[];
export function initStatusChips(): void;
export function renderStatusChipsInto(container: HTMLElement): void;
```

Rules:
- `buildChipMenuEntries`: one `MenuOption` per row, `label` = `` `${projectName} · ${sessionName}` ``, `action` = `onPick(projectId, sessionId)`; a `{ separator: true }` inserted where `projectId` changes; rows beyond `STATUS_BUCKET_ROW_LIMIT` replaced by one disabled `t('titleBar.statusMore', { count })` row; an empty bucket yields one disabled `t('titleBar.statusEmpty<Bucket>')` row (no separators).
- `initStatusChips()`: keep `const changedAt = new Map<string, number>()`; on every `onChange` from `session-activity`, `changedAt.set(id, Date.now())` and re-render; also re-render on `session-unread.onChange` and on `appState` `project-added` / `project-removed` / `session-changed` / `session-removed` / `project-changed` / `preferences-changed` / `state-loaded` (the two removal events are what make a closed session's row disappear). Guard with `if (appState.preferences.statusChips === false) return;`.
- `renderStatusChipsInto(container)`: remembers `container`, clears it, appends three `<button class="status-chip" data-bucket="...">` with `icon + <span class="status-chip-count">N</span> + <span class="status-chip-label">…</span>`; `aria-disabled="true"` + `.empty` class + the empty-state copy as `title` when the count is 0 (not the native `disabled` property — Chromium shows no tooltip on a disabled button); `onclick` opens `showContextMenu(rect.left, rect.bottom + 2, buildChipMenuEntries(...))` where `onPick` runs `appState.setActiveProject(projectId)` then `appState.setActiveSession(projectId, sessionId)`.

- [ ] **Step 3: Mount it in the title bar**

In `title-bar.ts` `renderTitleBar`, after the `btn-add-project` append and before the `spacer`:

```ts
const chips = document.createElement('div');
chips.id = 'status-chips';
root.appendChild(chips);
renderStatusChipsInto(chips);
```

(Import `renderStatusChipsInto` from `./status-chips.js` — `status-chips.ts` must NOT import `title-bar.ts`, so there is no cycle.)

In `src/renderer/index.ts`, add `['status-chips', initStatusChips],` to the `inits` array (after `['title-bar', initTitleBar],`). `initStatusChips` must be importable and safe to call after the title bar has rendered.

- [ ] **Step 4: Add the glyphs and styles**

`icons.ts`: three `STROKE_ICON` exports alongside the existing ones —

```ts
export const ICON_STATUS_WORKING = STROKE_ICON('<circle cx="12" cy="12" r="8"/><path d="M12 12l4-2.5"/>');
export const ICON_STATUS_PENDING = STROKE_ICON('<circle cx="12" cy="12" r="8"/><path d="M9.6 9.3a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .9-1 1.6v.4"/><circle cx="12" cy="17" r="0.6" fill="currentColor"/>');
export const ICON_STATUS_COMPLETED = STROKE_ICON('<circle cx="12" cy="12" r="8"/><path d="m8.5 12.2 2.4 2.4 4.6-5"/>');
```

`styles/title-bar.css`: `.status-chip { display:inline-flex; align-items:center; gap:5px; height:22px; padding:0 8px; border-radius:var(--app-radius-sm); border:1px solid transparent; background:transparent; color:var(--app-text); font-size:var(--app-font-ui-size,13px); }` plus `.status-chip[data-bucket="working"] { color: var(--app-status-working); }` (same pattern for `pending` → `--app-status-input`, `completed` → `--app-status-completed`), `.status-chip.empty { color: var(--vscode-disabledForeground); cursor: default; }`, `.status-chip:not(.empty):hover { background: var(--vscode-toolbar-hoverBackground); }`. No literal colors.

- [ ] **Step 5: Add the i18n strings**

`en.json` under `titleBar`: `statusWorking: "Working"`, `statusPending: "Needs you"`, `statusCompleted: "Completed"`, `statusEmptyWorking: "Nothing is running"`, `statusEmptyPending: "Nothing is waiting on you"`, `statusEmptyCompleted: "No unseen completions"`, `statusMore: "{count} more…"`.
`zh-CN.json`: `"进行中"`, `"待处理"`, `"已完成"`, `"没有正在运行的对话"`, `"没有等你处理的对话"`, `"没有未查看的完成"`, `"还有 {count} 个…"`.
Confirm the interpolation syntax used elsewhere in the catalogs (`t('tab.tooltip.diff', { name })` exists) and match it.

- [ ] **Step 6: Run the tests and the build**

Run: `npx vitest run src/renderer/components/status-chips.test.ts src/renderer/project-status.test.ts src/renderer/session-unread.test.ts`
Then: `npm run build`
Expected: tests PASS, `tsc` for main/preload and the esbuild bundle succeed.

- [ ] **Step 7: Commit**

Run `/commit`.

---

### Task 8: Manual verification with the browser harness and real CLIs

**Files:** none (verification task; fix findings in the owning task's files).

**Interfaces:** none.

- [ ] **Step 1: Renderer-only check in the browser harness**

Run: `npm run dev:web:watch`, then `node dev/shot.js out.png`. Open `http://localhost:5173` if you need to click. Verify the three chips render in the title bar with counts and status colors, and that an empty bucket is dimmed and does not open a menu. Check the shot for page errors (the script reports them).

- [ ] **Step 2: Verify pi end-to-end**

Launch the app (`npm start`), open a pi session, and after the first prompt confirm: the extension file exists at `~/.pi/agent/extensions/rcode-status.ts`, and `<tmpdir>/rcode/<sessionId>.status` changes `PreToolUse:working` → `Stop:completed` when pi settles. Confirm the session leaves 进行中 and enters 已完成 (because you were not looking… switch to another tab first to make it unread).

- [ ] **Step 3: Verify opencode end-to-end**

Same check for `<opencodeConfigDir>/plugins/rcode-status.js` and its `.status` file. If opencode does not appear to load the plugin, capture the resolved config dir, note the finding in the spec's §9 risk 3, and adjust `opencodeConfigDir()` — do not silently ship a path the CLI never reads.

- [ ] **Step 4: Verify 待处理 and interrupt behaviour**

Trigger a permission prompt in a claude session → it appears under 待处理. Press Esc on a running session → it does NOT appear. Open a brand-new session and do nothing → 待处理 stays 0.

- [ ] **Step 5: Commit any fixes**

Run `/commit` if Step 3 required a code change.

---

### Task 9: Docs, review, and cleanup

**Files:**
- Modify: `CLAUDE.md`
- Modify: `specs/2026-12-07-session-status-chips.md` (status line → approved/implemented; record any deviation from Steps 3 of Task 8)

**Interfaces:** none.

- [ ] **Step 1: Update CLAUDE.md**

Add to the **Key Components** section a bullet for the status chips, and extend the **CLI Provider System** section: pi/opencode now declare `hookStatus: true`, and their status comes from a marker-scoped generated file (`~/.pi/agent/extensions/rcode-status.ts`, `<opencodeConfigDir>/plugins/rcode-status.js`) that writes the same `<STATUS_DIR>/<sessionId>.status` protocol — with the two traps recorded (pi must use `agent_settled`, never `agent_end`; `ui_prompt_start` is the "waiting for you" signal) and the fact that the "已完成" bucket is defined as completed-and-unread. Keep it to the density of the surrounding bullets.

- [ ] **Step 2: Run the full suite**

Run: `npm test`
Expected: PASS. If anything fails, fix it in the owning task's file and re-run.

- [ ] **Step 3: Review and simplify**

Run `/code-review`, then `/simplify` (CLAUDE.md → Post-Implementation). Apply what they find.

- [ ] **Step 4: Final commit**

Run `/commit`.
