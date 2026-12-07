import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * opencode status reporting.
 *
 * opencode has no shell hooks, but it loads JS plugins from
 * `<configDir>/plugins/` and exposes an event bus to them. RCode ships a small
 * plugin that subscribes to that bus and writes the same
 * `<STATUS_DIR>/<sessionId>.status` file every other provider's hooks write, so
 * the existing watcher → IPC → renderer status pipeline needs no opencode branch.
 *
 * The generated file is marker-scoped and idempotent: RCode only ever writes or
 * replaces its own file.
 */
export const OPENCODE_STATUS_PLUGIN_MARKER = '// @rcode-managed';
export const OPENCODE_STATUS_PLUGIN_FILE = 'rcode-status.js';

/**
 * opencode's configuration directory.
 *
 * `OPENCODE_CONFIG_DIR` wins when set (that is the override opencode itself and
 * other host apps use); otherwise the XDG base directory, falling back to
 * `~/.config` on platforms that do not define one. Verified against opencode's
 * docs: global plugins load from `~/.config/opencode/plugins/`.
 */
export function opencodeConfigDir(): string {
  const explicit = process.env.OPENCODE_CONFIG_DIR;
  if (explicit) return explicit;
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(base, 'opencode');
}

export function opencodeStatusPluginPath(): string {
  return path.join(opencodeConfigDir(), 'plugins', OPENCODE_STATUS_PLUGIN_FILE);
}

/**
 * Source of the generated plugin.
 *
 * Shape is load-bearing and was verified against a real opencode run, not guessed:
 *
 * - The file is an ES module.
 * - The `default` export must be the v2 definition object (`id` + `server` +
 *   `setup`). A bare function as `default`, or no `default` at all, makes
 *   opencode reject the plugin outright: "Plugin must export a default definition
 *   with an id and an effect or setup function."
 * - v1 calls the exported factory with a context and expects the returned object's
 *   `event` handler; v2's `setup(ctx)` hands out `ctx.event.subscribe(...)`. The
 *   plugin supports both from one event mapping.
 *
 * Event mapping covers both major versions, because the same file may be loaded by
 * either: v1 emits `session.idle` / `permission.asked` / `message.part.updated`,
 * v2 emits `session.execution.*` / `session.next.*` / `permission.asked` /
 * `form.created`.
 */
export function buildOpencodeStatusPluginSource(): string {
  return `${OPENCODE_STATUS_PLUGIN_MARKER}
// Written by RCode. Subscribes to the opencode event bus and writes the
// \`Event:status\` file RCode's status pipeline already watches.
// Nothing happens when RCode did not spawn this opencode process.
import * as fs from 'node:fs';
import * as path from 'node:path';

const sessionId = process.env.RCODE_SESSION_ID;
const statusDir = process.env.RCODE_STATUS_DIR;
// Every write wakes RCode's watcher (a read plus an IPC). A streamed answer emits
// many part updates that all resolve to 'working', so only write a change.
let lastPayload = '';

function write(event, status) {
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

function handle(type) {
  try {
    if (!type) return;
    // Waiting on the user.
    if (type === 'permission.asked' || type === 'question.asked' || type === 'form.created') {
      write('PermissionRequest', 'input');
      return;
    }
    // Turn over.
    if (type === 'session.idle' || type === 'session.execution.succeeded') {
      write('Stop', 'completed');
      return;
    }
    if (type === 'session.error' || type === 'session.execution.failed') {
      write('StopFailure', 'waiting');
      return;
    }
    if (type === 'session.execution.interrupted') {
      write('StopFailure', 'waiting');
      return;
    }
    // Work in progress.
    if (
      type === 'permission.replied' ||
      type === 'question.replied' ||
      type === 'question.rejected' ||
      type === 'message.part.updated' ||
      type === 'session.status' ||
      type === 'session.execution.started' ||
      type === 'session.next.prompt.admitted' ||
      type === 'session.next.step.started' ||
      type === 'session.next.tool.called' ||
      type === 'session.next.tool.progress' ||
      type === 'session.next.retried'
    ) {
      write('PreToolUse', 'working');
    }
  } catch {
    // ignore
  }
}

// v1 contract: the exported factory returns hooks whose 'event' receives {event}.
export const RCodeOpencodeStatus = async (_ctx) => ({
  event: async ({ event }) => handle(event && event.type),
});

// v2 contract: setup receives a context with an event subscription stream.
async function setup(ctx) {
  try {
    if (!ctx || !ctx.event || typeof ctx.event.subscribe !== 'function') {
      return async () => {};
    }
    const controller = new AbortController();
    const consuming = (async () => {
      try {
        for await (const input of ctx.event.subscribe({ signal: controller.signal })) {
          if (controller.signal.aborted) break;
          handle(input && input.type);
        }
      } catch {
        // Subscription failures must not fail plugin unload.
      }
    })();
    return async () => {
      try {
        controller.abort();
        await consuming;
      } catch {
        // ignore
      }
    };
  } catch {
    return async () => {};
  }
}

export default {
  id: 'rcode-status',
  server: RCodeOpencodeStatus,
  setup,
};
`;
}

/** True only when our file exists and its content is the current source. */
export function opencodeStatusPluginInstalled(): boolean {
  const file = opencodeStatusPluginPath();
  try {
    if (!fs.existsSync(file)) return false;
    return fs.readFileSync(file, 'utf8') === buildOpencodeStatusPluginSource();
  } catch {
    return false;
  }
}

/**
 * Write the plugin when it is missing or stale.
 * @returns true when a write happened.
 */
export function installOpencodeStatusPlugin(): boolean {
  const file = opencodeStatusPluginPath();
  try {
    if (opencodeStatusPluginInstalled()) return false;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, buildOpencodeStatusPluginSource());
    return true;
  } catch {
    // A read-only config directory must not take the app down at startup.
    return false;
  }
}
