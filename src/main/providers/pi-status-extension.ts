import * as fs from 'fs';
import * as path from 'path';
import { piAgentDir } from './pi-keybindings';
import { isManagedFileCurrent, writeManagedFileIfChanged } from './managed-file';

/**
 * pi status reporting.
 *
 * pi has no shell hooks, so RCode ships a tiny extension into pi's own global
 * extension directory (`~/.pi/agent/extensions/`). The extension writes the exact
 * same `<STATUS_DIR>/<sessionId>.status` file every other provider's hooks write,
 * which means `hook-status.ts` and the whole IPC/renderer status pipeline need no
 * pi-specific branch.
 *
 * The generated file is marker-scoped and idempotent: RCode only ever writes or
 * replaces its own file, never anything else in that directory.
 */
export const PI_STATUS_EXTENSION_MARKER = '// @rcode-managed';
export const PI_STATUS_EXTENSION_FILE = 'rcode-status.ts';

export function piStatusExtensionPath(): string {
  return path.join(piAgentDir(), 'extensions', PI_STATUS_EXTENSION_FILE);
}

/**
 * Source of the generated extension.
 *
 * Two event choices are load-bearing and must not be "simplified":
 *
 * - Completion comes from `agent_settled`, not `agent_end`. pi may auto-retry,
 *   auto-compact and retry, or pick up queued follow-up messages after
 *   `agent_end`; only `agent_settled` means pi will not continue on its own.
 *   `agent_end` is kept as a *debounced* fallback for pi builds that predate
 *   `agent_settled`: a timer is armed there and any resumed work cancels it, so
 *   neither path can flash "completed" in the middle of a run.
 * - Waiting for the user comes from `ui_prompt_start`/`ui_prompt_end`, which pi
 *   fires around `ctx.ui.confirm/select/input/editor`. Pressing Esc ends the run
 *   through `agent_settled` with `aborted: true` — that leaves pi waiting for
 *   the user, not completed.
 * - The `agent_end` fallback writes `completed` only while pi reports itself
 *   idle: pi 1.10 fires `agent_end` before auto-retry / auto-compaction, which
 *   can outlast the fallback timer.
 *
 * The extension does nothing at all when RCode did not spawn the process (both
 * env vars absent), and every handler is wrapped so status reporting can never
 * disturb the user's session.
 */
export function buildPiStatusExtensionSource(): string {
  return `${PI_STATUS_EXTENSION_MARKER}
// Written by RCode. Reports pi lifecycle events as RCode session status by
// writing the same \`Event:status\` file every other provider's hooks write.
// Nothing happens when RCode did not spawn this pi process.
import * as fs from 'node:fs';
import * as path from 'node:path';

const SETTLE_FALLBACK_MS = 1500;
const sessionId = process.env.RCODE_SESSION_ID;
const statusDir = process.env.RCODE_STATUS_DIR;
let settleTimer: any = null;
// Every write wakes RCode's watcher (a read plus an IPC). Tool calls are frequent
// and most resolve to the same 'working', so only write a change.
let lastPayload = '';

function write(event: string, status: string): void {
  try {
    if (!sessionId || !statusDir) return;
    const payload = event + ':' + status;
    if (payload === lastPayload) return;
    lastPayload = payload;
    fs.mkdirSync(statusDir, { recursive: true });
    fs.writeFileSync(path.join(statusDir, sessionId + '.status'), payload);
  } catch {
    // Status reporting must never disturb the session.
  }
}

function cancelSettle(): void {
  try {
    if (settleTimer) clearTimeout(settleTimer);
  } catch {
    // ignore
  }
  settleTimer = null;
}

function markWorking(): void {
  cancelSettle();
  write('PreToolUse', 'working');
}

export default function (pi: any): void {
  const on = (name: string, handler: (event?: any, ctx?: any) => void): void => {
    try {
      pi.on(name, (event: any, ctx: any) => {
        try {
          handler(event, ctx);
        } catch {
          // ignore
        }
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
  // Final: pi will not continue on its own. An abort (Esc) means pi is waiting
  // for the user's next prompt, not done.
  on('agent_settled', (event) => {
    cancelSettle();
    if (event && event.aborted) write('StopFailure', 'waiting');
    else write('Stop', 'completed');
  });
  // Not final (retry / auto-compact / queued messages follow), so only arm a
  // timer; resumed work cancels it, and a pi build without \`agent_settled\`
  // still reports completion eventually.
  on('agent_end', (_event, ctx) => {
    cancelSettle();
    try {
      settleTimer = setTimeout(() => {
        settleTimer = null;
        // pi 1.10 emits agent_end before auto-retry / auto-compaction, and the
        // continuation can outlast this timer. Writing \`completed\` then flashes
        // a bogus completion mid-run; only settle while pi is actually idle.
        if (ctx && typeof ctx.isIdle === 'function') {
          let idle = false;
          try {
            idle = ctx.isIdle();
          } catch {
            return;
          }
          if (!idle) return;
        }
        write('Stop', 'completed');
      }, SETTLE_FALLBACK_MS);
      if (settleTimer && typeof settleTimer.unref === 'function') settleTimer.unref();
    } catch {
      // ignore
    }
  });
  on('session_shutdown', () => {
    cancelSettle();
    write('SessionEnd', 'completed');
  });
}
`;
}

/** True only when our file exists and its content is the current source. */
export function piStatusExtensionInstalled(): boolean {
  return isManagedFileCurrent(piStatusExtensionPath(), buildPiStatusExtensionSource());
}

/** Write the extension when it is missing or stale. @returns true when a write happened. */
export function installPiStatusExtension(): boolean {
  return writeManagedFileIfChanged(piStatusExtensionPath(), buildPiStatusExtensionSource());
}
