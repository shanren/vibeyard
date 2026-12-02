import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as path from 'path';

/**
 * `isWin` and `app.isPackaged` are read at call time, so the platform/package mode
 * can be swapped per test.
 */
const env = vi.hoisted(() => ({
  isWin: true,
  isPackaged: false,
  appPath: '/repo',
}));

vi.mock('./platform', () => ({
  get isWin() {
    return env.isWin;
  },
}));

const mockImage = {
  isEmpty: vi.fn(() => false),
  resize: vi.fn(() => ({ resized: true }) as unknown as Electron.NativeImage),
};
const trays: any[] = [];

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return env.isPackaged;
    },
    getAppPath: () => env.appPath,
  },
  nativeImage: { createFromPath: vi.fn(() => mockImage) },
  Menu: { buildFromTemplate: vi.fn((template: unknown) => ({ template })) },
  Tray: class {
    setToolTip = vi.fn();
    setContextMenu = vi.fn();
    on = vi.fn();
    destroy = vi.fn();
    constructor(public image: unknown) {
      trays.push(this);
    }
  },
}));

import { nativeImage, Menu } from 'electron';
import {
  destroyTray,
  ensureTray,
  hasTray,
  trayIconPath,
  trayImage,
  trayMenuTemplate,
} from './tray';

const actions = () => ({ onOpen: vi.fn(), onQuit: vi.fn() });

beforeEach(() => {
  env.isWin = true;
  env.isPackaged = false;
  env.appPath = '/repo';
  mockImage.isEmpty.mockReturnValue(false);
  mockImage.resize.mockClear();
  trays.length = 0;
  vi.mocked(nativeImage.createFromPath).mockClear();
  vi.mocked(Menu.buildFromTemplate).mockClear();
});

afterEach(() => {
  destroyTray();
});

describe('trayIconPath', () => {
  it('reads the repository build directory in development', () => {
    expect(path.isAbsolute(trayIconPath())).toBe(true);
    expect(trayIconPath().endsWith(path.join('build', 'icon.png'))).toBe(true);
  });

  it('reads the extra resource in a packaged app, where build/ is not bundled', () => {
    env.isPackaged = true;
    const resources = process.resourcesPath;
    Object.defineProperty(process, 'resourcesPath', { value: '/res', configurable: true });
    try {
      expect(trayIconPath()).toBe(path.join('/res', 'icon.png'));
    } finally {
      Object.defineProperty(process, 'resourcesPath', { value: resources, configurable: true });
    }
  });
});

describe('trayImage', () => {
  it('leaves the icon alone on Windows, which picks the right bitmap per DPI', () => {
    expect(trayImage()).toBe(mockImage);
    expect(mockImage.resize).not.toHaveBeenCalled();
  });

  it('scales the icon where the platform draws it at its natural size', () => {
    env.isWin = false;
    expect(trayImage()).toEqual({ resized: true });
    expect(mockImage.resize).toHaveBeenCalledWith({ width: 22, height: 22 });
  });

  it('returns the empty image untouched so the caller can bail out', () => {
    mockImage.isEmpty.mockReturnValue(true);
    expect(trayImage()).toBe(mockImage);
    expect(mockImage.resize).not.toHaveBeenCalled();
  });
});

describe('trayMenuTemplate', () => {
  it('offers open and quit, in that order, separated by a rule', () => {
    const a = actions();
    const template = trayMenuTemplate(a) as any[];
    expect(template.map((item) => item.label ?? item.type)).toEqual([
      'Open RCode',
      'separator',
      'Quit RCode',
    ]);
    template[0].click();
    expect(a.onOpen).toHaveBeenCalledTimes(1);
    template[2].click();
    expect(a.onQuit).toHaveBeenCalledTimes(1);
  });
});

describe('ensureTray', () => {
  it('creates the icon once and reuses it on later closes', () => {
    const a = actions();
    expect(ensureTray(a)).toBe(true);
    expect(ensureTray(a)).toBe(true);
    expect(trays).toHaveLength(1);
    expect(hasTray()).toBe(true);
    expect(trays[0].setToolTip).toHaveBeenCalledWith('RCode');
    expect(Menu.buildFromTemplate).toHaveBeenCalledTimes(1);
  });

  it('routes a left click to the open action', () => {
    const a = actions();
    ensureTray(a);
    const [[event, handler]] = trays[0].on.mock.calls;
    expect(event).toBe('click');
    handler();
    expect(a.onOpen).toHaveBeenCalledTimes(1);
  });

  it('reports failure when the icon art is missing, so the window is not hidden', () => {
    mockImage.isEmpty.mockReturnValue(true);
    expect(ensureTray(actions())).toBe(false);
    expect(hasTray()).toBe(false);
    expect(trays).toHaveLength(0);
  });
});

describe('destroyTray', () => {
  it('destroys a live icon and allows a later one', () => {
    ensureTray(actions());
    const tray = trays[0];
    destroyTray();
    expect(tray.destroy).toHaveBeenCalledTimes(1);
    expect(hasTray()).toBe(false);

    expect(ensureTray(actions())).toBe(true);
    expect(trays).toHaveLength(2);
  });

  it('is a no-op when nothing was created', () => {
    expect(() => destroyTray()).not.toThrow();
    expect(hasTray()).toBe(false);
  });
});
