import * as fs from 'fs';
import * as path from 'path';

/**
 * RCode-generated files that live in a third-party CLI's own configuration
 * directory (pi's extensions, opencode's plugins).
 *
 * Both features need the same three rules, so they live here rather than being
 * copied per provider: write only when the content differs (an install runs at
 * every startup), create the directory, and never throw — a read-only home
 * directory must not take the app down.
 */
export function isManagedFileCurrent(file: string, source: string): boolean {
  try {
    if (!fs.existsSync(file)) return false;
    return fs.readFileSync(file, 'utf8') === source;
  } catch {
    return false;
  }
}

/**
 * Write `source` to `file` when it is missing or stale.
 * @returns true when a write happened.
 */
export function writeManagedFileIfChanged(file: string, source: string): boolean {
  try {
    if (isManagedFileCurrent(file, source)) return false;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, source);
    return true;
  } catch {
    return false;
  }
}
