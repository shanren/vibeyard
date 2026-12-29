/**
 * OpenCode provider (`opencode`).
 *
 * Contract verified against `opencode --help` on a real install:
 *   opencode [<subcommand>] [flags] [<directory>]
 *     --session, -s <id>   Session ID to continue, or to create if it does not exist
 *     --continue, -c       Continue the last session
 *     --prompt <string>    Prompt to use
 *     --standalone / --server / --auto
 *
 * `--session` is create-or-resume, so RCode assigns the id at session creation
 * and passes it on every spawn: first spawn creates that session, later spawns
 * (app restart, "Restart session") resume it.
 *
 * Not implemented (declared off through `capabilities`): an Inspector event stream
 * (`inspectorEvents` — opencode writes no `.events` file), cost, context window,
 * config reading. Status *is* implemented, by a generated opencode plugin that
 * writes the same status files the hook-based providers write
 * (`opencode-status-plugin.ts`).
 */

import type { CliProvider } from './provider';
import type { CliProviderMeta, ProviderConfig, SettingsValidationResult } from '../../shared/types';
import { getFullPath } from '../pty-manager';
import { resolveBinary, validateBinaryExists } from './resolve-binary';
import type { TranscriptDescriptor } from './provider';
import { OPENCODE_PATH_PREFIX, listSessions, readFirstUserText, readSessionText, sessionExists } from './opencode-store';
import { installOpencodeStatusPlugin, opencodeStatusPluginInstalled } from './opencode-status-plugin';
import { STATUS_DIR } from '../status-dir';

const EMPTY_CONFIG: ProviderConfig = { mcpServers: [], agents: [], skills: [], commands: [] };
const binaryCache = { path: null as string | null };

export class OpencodeProvider implements CliProvider {
  readonly meta: CliProviderMeta = {
    id: 'opencode',
    displayName: 'OpenCode',
    binaryName: 'opencode',
    capabilities: {
      // `--session` creates or resumes, driven by the id we assign up front.
      sessionResume: true,
      preassignedSessionId: true,
      // OpenCode validates the id shape: `Error: Expected a string starting with "ses"`.
      sessionIdPrefix: 'ses_',
      // Its full-screen UI binds line scrolling to ctrl+alt+y / ctrl+alt+e by
      // default, which a terminal receives as ESC followed by the control char.
      // Verified against the real TUI: ESC+0x19 and ESC+0x05 both scroll one row.
      altScreenScroll: 'line',
      lineScrollKeys: { up: '', down: '' },
      contextWindow: false,
      // Satisfied by the generated status plugin (see installHooks).
      hookStatus: true,
      configReading: false,
      shiftEnterNewline: false,
      // The prompt travels through `--prompt`, available at spawn time.
      pendingPromptTrigger: 'startup-arg',
    },
    defaultContextWindowSize: 0,
  };

  resolveBinaryPath(): string {
    return resolveBinary('opencode', binaryCache);
  }

  validatePrerequisites(): boolean {
    return validateBinaryExists('opencode');
  }

  buildEnv(sessionId: string, baseEnv: Record<string, string>): Record<string, string> {
    const env = { ...baseEnv };
    env.PATH = getFullPath();
    // The status plugin reads these to know which session it is reporting for and
    // where the watcher looks for `<sessionId>.status` files.
    env.RCODE_SESSION_ID = sessionId;
    env.RCODE_STATUS_DIR = STATUS_DIR;
    return env;
  }

  buildArgs(opts: { cliSessionId: string | null; isResume: boolean; extraArgs: string; initialPrompt?: string }): string[] {
    const args: string[] = [];

    // Create-or-resume with the id RCode assigned to this session.
    if (opts.cliSessionId) {
      args.push('--session', opts.cliSessionId);
    } else if (opts.isResume) {
      // No id on record: continue the last session instead of starting fresh.
      args.push('--continue');
    }

    if (opts.extraArgs) args.push(...opts.extraArgs.split(/\s+/).filter(Boolean));
    if (opts.initialPrompt) args.push('--prompt', opts.initialPrompt);

    return args;
  }

  async installHooks(): Promise<void> {
    // opencode has no shell hooks; a marker-scoped plugin writes the same status
    // files the other providers' hooks write.
    installOpencodeStatusPlugin();
  }
  installStatusScripts(): void {}
  cleanup(): void {}

  async getConfig(): Promise<ProviderConfig> {
    return EMPTY_CONFIG;
  }

  getShiftEnterSequence(): string | null {
    return null;
  }

  // ---- On-disk session history -------------------------------------------
  // OpenCode stores sessions in a SQLite database (`opencode.db`), not in files.
  // Transcript paths are therefore pseudo paths carrying the session id; see
  // `opencode-store.ts` for the read-only access layer.

  async discoverTranscripts(): Promise<TranscriptDescriptor[]> {
    return listSessions().map((row) => ({
      cliSessionId: row.id,
      transcriptPath: OPENCODE_PATH_PREFIX + row.id,
      // `directory` is the absolute cwd OpenCode recorded, so the per-project
      // panel can attribute the session without any slug decoding.
      projectCwd: row.directory || undefined,
      mtimeMs: row.updatedMs,
    }));
  }

  getTranscriptPath(cliSessionId: string): string | null {
    // No file to hand out (a cross-provider handoff prompt would be misleading),
    // but the pseudo path doubles as an existence check for callers that need one.
    return sessionExists(cliSessionId) ? OPENCODE_PATH_PREFIX + cliSessionId : null;
  }

  async indexTranscript(transcriptPath: string): Promise<{ text: string; cwd: string }> {
    if (!transcriptPath.startsWith(OPENCODE_PATH_PREFIX)) return { text: '', cwd: '' };
    const id = transcriptPath.slice(OPENCODE_PATH_PREFIX.length);
    const row = listSessions().find((s) => s.id === id);
    return { text: readSessionText(id), cwd: row?.directory ?? '' };
  }

  async firstUserPrompt(transcriptPath: string): Promise<string | null> {
    if (!transcriptPath.startsWith(OPENCODE_PATH_PREFIX)) return null;
    const id = transcriptPath.slice(OPENCODE_PATH_PREFIX.length);
    return readFirstUserText(id);
  }

  validateSettings(): SettingsValidationResult {
    const installed = opencodeStatusPluginInstalled();
    return {
      statusLine: 'missing',
      hooks: installed ? 'complete' : 'missing',
      hookDetails: { statusPlugin: installed },
    };
  }

  reinstallSettings(): void {}
}
