import { app, Menu, Tray, nativeImage } from 'electron';
import * as path from 'path';
import { isWin } from './platform';

/**
 * The status-area (tray) icon that holds the app while its window is hidden.
 *
 * Closing the window no longer quits — it hides the window and keeps every PTY
 * alive — so this icon is the *only* way back to the app. Two consequences are
 * load-bearing:
 *
 * - it is created lazily, on the first close, so a launch that never hides pays
 *   nothing for it (startup latency is a hard requirement here), and
 * - `ensureTray` reports whether it actually exists, because hiding a window whose
 *   only affordance failed to appear would strand the app.
 */

export interface TrayActions {
  /** Bring the window back: left click, or the first menu item. */
  onOpen: () => void;
  /** Really quit — the same confirmed path as Cmd+Q / File ▸ Quit. */
  onQuit: () => void;
}

let tray: Tray | null = null;

/**
 * Where the tray art lives. `build/` is not part of the asar bundle, so a packaged
 * app reads the icon from `extraResources` (see package.json); a dev run reads the
 * repository file, resolved from this module's own location exactly like the
 * window icon in main.ts (so the answer does not depend on how Electron was
 * launched).
 */
export function trayIconPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'icon.png')
    : path.join(__dirname, '..', '..', '..', 'build', 'icon.png');
}

/**
 * The tray image, scaled only where the platform renders it at its natural size.
 * Windows picks the right bitmap for the display's DPI out of a large icon, while
 * the macOS status bar and Linux AppIndicator draw whatever pixels they are given
 * (a 1024px app icon would fill a quarter of the screen).
 */
export function trayImage(): Electron.NativeImage {
  const image = nativeImage.createFromPath(trayIconPath());
  if (image.isEmpty()) return image;
  return isWin ? image : image.resize({ width: 22, height: 22 });
}

/** DOM-free menu spec, so the tray's labels and wiring can be asserted in tests. */
export function trayMenuTemplate(actions: TrayActions): Electron.MenuItemConstructorOptions[] {
  return [
    { label: 'Open RCode', click: () => actions.onOpen() },
    { type: 'separator' },
    { label: 'Quit RCode', click: () => actions.onQuit() },
  ];
}

/**
 * Create the tray icon once. Returns false when it cannot be created (art missing,
 * no status area), which the caller must treat as "do not hide the window".
 */
export function ensureTray(actions: TrayActions): boolean {
  if (tray) return true;
  const image = trayImage();
  if (image.isEmpty()) return false;
  try {
    tray = new Tray(image);
  } catch (err) {
    console.warn('Tray icon unavailable:', err);
    tray = null;
    return false;
  }
  tray.setToolTip('RCode');
  tray.setContextMenu(Menu.buildFromTemplate(trayMenuTemplate(actions)));
  tray.on('click', () => actions.onOpen());
  return true;
}

export function hasTray(): boolean {
  return tray !== null;
}

/** Dropped on quit so Windows does not leave a ghost icon behind. */
export function destroyTray(): void {
  if (!tray) return;
  try {
    tray.destroy();
  } catch {
    // Already gone (shell teardown ordering); nothing to clean up.
  }
  tray = null;
}
