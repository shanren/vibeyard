# Session titles from the first user prompt

## Intent

New sessions are created with the placeholder name `会话 N` (translated `Session N`).
The only thing that renames them today is `parseTitle` in
`src/renderer/session-title.ts`, which scans PTY output for Claude Code's
`───── <title> ───` separator line. pi, opencode, codex, gemini and copilot never
print that line, so their sessions stay `会话 N` forever.

Give every new session a title derived from its **first user prompt**, the way the
CLI's own session title would, without depending on terminal output.

## Goals

- On a new session, once the first user prompt has been written to the session's
  transcript, rename the session (unless the user already renamed it) to a
  one-line truncation of that prompt.
- Work for every provider that has transcripts: claude, codex, copilot, gemini,
  pi, opencode.
- Respect the existing `autoTitleEnabled` preference and `userRenamed` flag.
- **Tabs are fixed width and compact**: every tab is the same fixed width
  (`140px`), and its label shows only the first **4 汉字-width** (8 display
  columns, CJK/fullwidth = 2, latin = 1) of the session name, `…` when cut.
- **Hovering a tab shows the full name**: the tab's native `title` tooltip
  carries the complete (stored) session name first, then the existing
  status / CLI-session-id lines. The stored session name may be much longer than
  the 4 汉字 shown in the tab: capped at 60 display columns with `…`.

## Non-goals

- No model call / summarisation; the title is a truncated first prompt.
- No change to `parseTitle` (kept as-is) and no change to global search indexing
  (`indexTranscript` keeps its current output).
- No re-titling of resumed sessions that keep their old `cliSessionId` (their
  persisted name is kept).
- No new preference.

## Constraints

- Title derivation is pure and unit-tested (`deriveSessionTitle`).
- Tab-label truncation is a pure renderer helper (`tabDisplayName`) so the
  display width is unit-testable and independent of CSS.
- First user message must be read per provider from its own transcript format;
  do not reuse the search index text (pi/opencode include assistant messages
  there).
- The transcript may not contain the first prompt at the moment the CLI session
  id arrives (e.g. Claude's SessionStart); retry a few times, stop when found,
  user-renamed, or session removed.

## Approaches

1. **Read the first user prompt from the transcript on `session:cliSessionId`**
   (chosen). Add `firstUserPrompt(transcriptPath)` to the provider layer, a
   `session:firstPromptTitle` IPC that returns the derived (cleaned, truncated)
   title, and a renderer retry loop wired from the `onCliSessionId` handler.
   Cross-provider, canonical (it is what the CLI actually received), no token
   cost, no PTY parsing.
2. **Capture the user's keystrokes in the renderer** as they are submitted to the
   PTY. Instant but fragile: xterm forwards raw control sequences, paste markers,
   arrow-key editing and TUI line editing, and programmatic prompts
   (`initialPrompt`) never pass through the renderer. Rejected.
3. **Ask the model to summarise the first prompt.** Better worded titles, but
   adds latency, token cost and provider-auth failure modes. Rejected by the user
   in favour of truncation.

## Design

- `src/shared/session-title.ts`:
  - `displayWidth(text: string): number` — CJK/fullwidth = 2, others = 1.
  - `truncateToDisplayColumns(text: string, columns: number): string` — takes as
    many leading characters as fit in `columns`, then appends `…` when the text
    was cut.
  - `deriveSessionTitle(text: string): string` — collapse whitespace/newlines to
    single spaces, trim, truncate to **60 display columns** with `…`
    (`AUTO_TITLE_COLUMNS = 60`). Empty/whitespace input → `''`.
  - `tabDisplayName(name: string): string` — first **8 display columns** (4 汉字)
    of the name + `…` when cut. Used by the tab renderer.
- Provider layer (`src/main/providers/provider.ts`): optional
  `firstUserPrompt?(transcriptPath: string): Promise<string | null>`.
  Implemented in claude, codex, copilot, gemini, pi, opencode providers (reuse
  each file's existing transcript parsing style; opencode adds a
  `readFirstUserText(id)` in `opencode-store.ts`).
- `src/main/ipc-handlers.ts`: `session:firstPromptTitle` handler
  `(providerId, cliSessionId, projectPath, configDir?) => Promise<string | null>`:
  resolve transcript via `provider.getTranscriptPath`, read first user prompt,
  return `deriveSessionTitle(prompt)` or `null`. Exposed in `preload.ts` as
  `window.rcode.session.firstPromptTitle(...)`.
- `src/renderer/session-title.ts`: new `autoTitleFromFirstPrompt(sessionId)`:
  skip if `autoTitleEnabled` is off or `session.userRenamed`; resolve the
  session's provider + project path + profile configDir; retry the IPC
  (immediate, then ~1.5s / 3s / 6s) until a title is returned; rename via
  `appState.renameSession(project.id, sessionId, title)` if the session still
  exists and is not user-renamed. Cancel pending retries when the session
  disappears or a new cliSessionId arrives for it.
- `src/renderer/index.ts`: in the `onCliSessionId` handler, after
  `clearTitleSession`, call `autoTitleFromFirstPrompt(sessionId, 'session-id')`.
  Also call it from the `onHookStatus` handler whenever a session reports
  `working`: pi and opencode get their CLI session id **preassigned at session
  creation** (so `onCliSessionId` never fires for them), and for every provider
  the transcript can exist before the first prompt is submitted, so the
  `session-id` attempt can run dry; the first `working` status means the prompt
  has been submitted and the title can be read (the call is guarded internally:
  no-op once titled, user-renamed, or already pending; a dry `working` run stops
  polling for that session until it is cleared).
- `src/renderer/components/tab-bar/tab-list.ts`:
  - visible `.tab-name` text uses `tabDisplayName(session.name)`;
  - `tab.title` for normal session tabs prepends the full `session.name` line to
    the existing `buildTooltip(status, cliSessionId)` output (file/diff tabs keep
    their path tooltip, which already shows the full path);
  - renaming still edits the full stored name.
- `src/renderer/styles/tabs.css`: `.tab-item` fixed at `width: 140px;
  flex: 0 0 140px;` (drop the 96px–220px min/max range); `#tab-list` keeps
  horizontal scroll; `.tab-name` keeps `overflow: hidden` + ellipsis as a
  backstop for provider icons and badges.

## Trade-offs / limits

- First prompt `/init` or a pasted blob yields a literal prefix as title; user
  can rename (and `userRenamed` then locks it).
- Tab labels are very short by design (4 汉字); the hover tooltip is where the
  full stored title lives (and the context menu / other panels still show more).
- File-reader/diff tabs are also capped to the 4-汉字 label (badge + short name,
  full path on hover).
