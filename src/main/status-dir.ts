import * as os from 'os';
import * as path from 'path';

/**
 * Scratch directory where short-lived CLI hook/extension processes drop status
 * files. Lives outside `~/.rcode` because hooks run inside the CLI's process and
 * only need a writable temp dir; the main process watches it.
 *
 * Kept in its own module so provider code can reference it without importing
 * `hook-status.ts` (which pulls in Electron's BrowserWindow).
 */
export const STATUS_DIR = path.join(os.tmpdir(), 'rcode');
