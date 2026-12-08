let activeMenu: HTMLElement | null = null;
let detachClose: (() => void) | null = null;

export interface MenuOption {
  label: string;
  action: () => void;
  danger?: boolean;
  disabled?: boolean;
}

/** A horizontal rule inside a menu, used to group related items (VS Code style). */
export interface MenuSeparator {
  separator: true;
}

export type MenuEntry = MenuOption | MenuSeparator;

export function isSeparator(entry: MenuEntry): entry is MenuSeparator {
  return (entry as MenuSeparator).separator === true;
}

export function showContextMenu(x: number, y: number, options: MenuEntry[]): void {
  // Also detaches the previous menu's listeners — see `hideContextMenu`.
  hideContextMenu();

  const menu = document.createElement('div');
  menu.className = 'board-context-menu';

  for (const opt of options) {
    if (isSeparator(opt)) {
      const rule = document.createElement('div');
      rule.className = 'board-context-menu-separator';
      menu.appendChild(rule);
      continue;
    }
    const item = document.createElement('div');
    item.className = 'board-context-menu-item';
    if (opt.danger) item.classList.add('danger');
    if (opt.disabled) item.classList.add('disabled');
    item.textContent = opt.label;
    if (!opt.disabled) {
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        hideContextMenu();
        opt.action();
      });
    }
    menu.appendChild(item);
  }

  // Position — clamp to viewport
  menu.style.left = `${Math.min(x, window.innerWidth - 180)}px`;
  menu.style.top = `${Math.min(y, window.innerHeight - options.length * 32 - 16)}px`;

  document.body.appendChild(menu);
  activeMenu = menu;

  // Dismiss on the next press anywhere else, or on Escape.
  //
  // This listens in the CAPTURE phase on purpose. Renderer code all over the app
  // calls `stopPropagation()` in its own click handlers (file-tree rows, git-panel
  // buttons, Explorer search rows, the Active Sessions panel, the branch switcher),
  // so a bubble-phase document listener never ran when the user clicked one of
  // them — which made the menu look impossible to dismiss except by picking one of
  // its own rows. Capture runs before any of those handlers, so nothing downstream
  // can swallow it. No `requestAnimationFrame` deferral is needed either: the
  // gesture that opened the menu already dispatched its `pointerdown`.
  const close = (e: Event) => {
    if (e instanceof KeyboardEvent) {
      if (e.key !== 'Escape') return;
    } else if (e.target instanceof Node && menu.contains(e.target)) {
      // Inside the menu: a row closes it via its own handler.
      return;
    }
    hideContextMenu();
  };
  document.addEventListener('pointerdown', close, true);
  document.addEventListener('keydown', close, true);
  detachClose = () => {
    document.removeEventListener('pointerdown', close, true);
    document.removeEventListener('keydown', close, true);
  };
}

export function hideContextMenu(): void {
  detachClose?.();
  detachClose = null;
  if (activeMenu) {
    activeMenu.remove();
    activeMenu = null;
  }
}

/** Whether a menu is currently on screen (used for click-again-to-close toggles). */
export function isContextMenuOpen(): boolean {
  return activeMenu !== null;
}
