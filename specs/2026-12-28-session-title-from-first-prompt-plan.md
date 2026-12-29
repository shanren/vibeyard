# Session Titles From First Prompt — Implementation Plan

**Goal:** Auto-title every session from its first user prompt (all providers), show
the first 4 汉字-width of the title in a fixed 140px tab, and show the full title
on hover.

**Architecture:** Shared pure display-width helpers (`src/shared/session-title.ts`);
per-provider `firstUserPrompt()` transcript readers; one IPC
(`session:firstPromptTitle`) + preload binding; renderer retry flow in
`session-title.ts` wired from `onCliSessionId` / `working` hook status; tab render
uses the shared short-name helper + full-name tooltip; pi/opencode status
extensions report their CLI session id so the renderer learns it.

**Tech Stack:** TypeScript, Electron IPC, Vitest, vanilla renderer DOM.

**Spec:** `specs/2026-12-28-session-title-from-first-prompt.md`

## Global Constraints

- Never commit (per CLAUDE.md).
- Tab label: first 8 display columns (4 汉字) + `…` when cut; full name on hover.
- Stored title: collapsed whitespace, truncated to 60 display columns with `…`.
- `.tab-item` fixed at 140px.
- Follow existing tests co-located `*.test.ts`; `MAX_SESSION_NAME_LENGTH = 60`.

## Review Focus

- Prompts containing `\n---\n` must not be cut at the separator (read the first
  user message directly, don't split index text).
- Prompts that are empty/whitespace only, or whose transcript exists before the
  first prompt (pi SessionStart) must retry and then title on the first `working`.
- User-renamed sessions must never be auto-titled, on any trigger.
- A session removed / re-created with a new cliSessionId while retries are in
  flight must not be renamed by a stale response.

---

### Task 1: Shared title helpers

**Files:**
- Create: `src/shared/session-title.ts`
- Test: `src/shared/session-title.test.ts`

**Interfaces (produces):**
- `AUTO_TITLE_COLUMNS = 60`
- `TAB_TITLE_COLUMNS = 8`
- `displayWidth(text: string): number`
- `truncateToDisplayColumns(text: string, columns: number): string`
- `deriveSessionTitle(text: string): string`
- `tabDisplayName(name: string): string`

- [ ] Write failing tests: CJK width (汉字 = 2), `tabDisplayName('修复登录页样式') === '修复登录…'`, `tabDisplayName('修复登录') === '修复登录'`, latin cut at 8 + `…`, `deriveSessionTitle('  a\n b  ') === 'a b'`, long text cut to ≤ 60 cols + `…`, empty → `''`.
- [ ] Implement, run `npx vitest run src/shared/session-title.test.ts`.

### Task 2: Provider `firstUserPrompt`

**Files:**
- Modify: `src/main/providers/provider.ts` (optional `firstUserPrompt?(transcriptPath: string): Promise<string | null>`)
- Modify: `claude-provider.ts`, `codex-provider.ts`, `copilot-provider.ts`, `gemini-provider.ts`, `pi-provider.ts`, `opencode-provider.ts`
- Modify: `src/main/providers/opencode-store.ts` (add `readFirstUserText(id: string): string | null`)
- Test: extend each provider's existing search test file / `opencode-store.test.ts`

**Interfaces:** consumers later call `provider.firstUserPrompt?.(path)` → first user-role message's plain text, or `null`.

- [ ] Failing tests per provider (temp file or mocked `fs.promises.readFile`): first user message returned, assistant-only transcript → null, block arrays handled.
- [ ] Implement per provider (pi filters `message.role === 'user'`; opencode SQLite filters `role === 'user'`).
- [ ] Run provider tests.

### Task 3: (dropped) Session-id reporting for pi and opencode

While implementing it turned out pi/opencode declare `preassignedSessionId: true`,
so the renderer already has their `cliSessionId` at creation and the `working`
hook-status trigger covers titling. No extension/plugin change is needed (and
the opencode plugin stays untouched per CLAUDE.md's unverified-plugin warning).

### Task 4: IPC + preload

**Files:**
- Modify: `src/main/ipc-handlers.ts`: `ipcMain.handle('session:firstPromptTitle', async (_e, providerId, cliSessionId, projectPath, configDir?) => string | null)` — catch errors → null.
- Modify: `src/preload/preload.ts`: type + impl `session.firstPromptTitle(...)`.

### Task 5: Renderer auto-title flow

**Files:**
- Modify: `src/renderer/session-title.ts`: `autoTitleFromFirstPrompt(sessionId, trigger?)`, cancel timers in `clearSession(sessionId)` and `_resetForTesting()`.
- Modify: `src/renderer/index.ts`: call from `onCliSessionId` (`'session-id'`) and from `onHookStatus` when `status === 'working'` (`'working'`).
- Test: `src/renderer/session-title.test.ts` (fake timers; mock `window.rcode.session.firstPromptTitle`).

- [ ] Tests: immediate title applied; retries until found; respects `autoTitleEnabled`; skips `userRenamed`; stale cliSessionId ignored; `clearSession` cancels timers.
- [ ] Implement, run tests.

### Task 6: Tab label, tooltip, fixed width

**Files:**
- Modify: `src/renderer/components/tab-bar/tab-list.ts` (label via `tabDisplayName`, tooltip includes full `session.name`; update `tab.title` refresh on status change too)
- Modify: `src/renderer/styles/tabs.css` (`.tab-item` fixed `140px`)
- Test: `src/renderer/components/tab-bar/tab-list.test.ts` (export `buildTooltip` / test tooltip includes full name).

### Task 7: Verification

- [ ] `npm test` full suite passes.
- [ ] `npm run build` succeeds.
