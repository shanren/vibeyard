import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * opencode status reporting.
 *
 * opencode has no shell hooks either, but it loads JS plugins from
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
 * `~/.config` on platforms that do not define one.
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
 * Event mapping mirrors the hook events the other providers emit, so the status
 * machine sees the same vocabulary:
 *   session.idle            → Stop:completed
 *   permission/question ask → PermissionRequest:input
 *   permission/question end → PreToolUse:working
 *   session.error           → StopFailure:waiting
 *   streaming part / status → PreToolUse:working
 *
 * opencode does not await plugin promises, so every handler swallows its own
 * errors; status reporting must never disturb the session.
 */
export function buildOpencodeStatusPluginSource(): string {
  return `${OPENCODE_STATUS_PLUGIN_MARKER}
// Written by RCode. Subscribes to the opencode event bus and writes the
// \`Event:status\` file RCode's status pipeline already watches.
// Nothing happens when RCode did not spawn this opencode process.
//
// opencode imports these files as ES modules, so this must be ESM: a CommonJS
// \`module.exports\` here throws at import time and the plugin silently never
// loads.
import * as fs from 'node:fs';
import * as path from 'node:path';

const sessionId = process.env.RCODE_SESSION_ID;
const statusDir = process.env.RCODE_STATUS_DIR;

function write(event, status) {
  try {
    if (!sessionId || !statusDir) return;
    fs.mkdirSync(statusDir, { recursive: true });
    fs.writeFileSync(path.join(statusDir, sessionId + '.status'), event + ':' + status);
  } catch {
    // Status reporting must never disturb the session.
  }
}

export const RCodeOpencodeStatus = async (_ctx) => {
  return {
    event: async ({ event }) => {
      try {
        const type = event && event.type;
        if (!type) return;
        if (type === 'permission.asked' || type === 'question.asked') {
          write('PermissionRequest', 'input');
        } else if (type === 'session.error') {
          write('StopFailure', 'waiting');
        } else if (type === 'session.idle') {
          write('Stop', 'completed');
        } else if (
          type === 'permission.replied' ||
          type === 'question.replied' ||
          type === 'question.rejected' ||
          type === 'message.part.updated' ||
          type === 'session.status'
        ) {
          write('PreToolUse', 'working');
        }
      } catch {
        // ignore
      }
    },
  };
};

export default RCodeOpencodeStatus;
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
