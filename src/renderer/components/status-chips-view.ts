import { appState } from '../state';
import { getStatus, hasWorked, isInterrupted, onChange as onActivityChange } from '../session-activity';
import { isUnread, onChange as onUnreadChange } from '../session-unread';
import { t } from '../i18n';
import { hideContextMenu, isContextMenuOpen, showContextMenu } from './context-menu';
import {
  buildChipMenuEntries,
  EMPTY_LABEL_KEY,
  selectStatusBuckets,
  type StatusBucket,
  type StatusBuckets,
} from './status-chips';
import { ICON_STATUS_WORKING, ICON_STATUS_PENDING, ICON_STATUS_COMPLETED } from '../icons';

/**
 * Title-bar session status chips.
 *
 * Three buttons — 进行中 / 待处理 / 已完成 — each carrying a live count and
 * opening a `project · session` menu that switches to the session. The counts are
 * global (all projects), which is why they live in the title bar rather than in the
 * per-project tab bar.
 *
 * Everything about *which* session lands in *which* bucket is `selectStatusBuckets`;
 * this module only owns the timestamp bookkeeping, the DOM and the menu.
 */

const BUCKET_ORDER: StatusBucket[] = ['working', 'pending', 'completed'];

const ICONS: Record<StatusBucket, string> = {
  working: ICON_STATUS_WORKING,
  pending: ICON_STATUS_PENDING,
  completed: ICON_STATUS_COMPLETED,
};

const LABEL_KEY: Record<StatusBucket, string> = {
  working: 'titleBar.statusWorking',
  pending: 'titleBar.statusPending',
  completed: 'titleBar.statusCompleted',
};

/** Last status-change timestamp per session, so ordering needs no session-activity change. */
const changedAt = new Map<string, number>();
let host: HTMLElement | null = null;
/** Bucket whose menu is showing; only used to make a repeat click a toggle. */
let openBucket: StatusBucket | null = null;

function currentBuckets(): StatusBuckets {
  return selectStatusBuckets({
    // The title bar can render before state has loaded.
    projects: appState.projects ?? [],
    statusOf: getStatus,
    changedAtOf: (id) => changedAt.get(id) ?? 0,
    isUnread,
    hasWorked,
    isInterrupted,
  });
}

function openMenu(button: HTMLElement, bucket: StatusBucket): void {
  // Clicking the chip whose menu is already open closes it, the way every other
  // popup button in the app behaves; without this the menu was instead rebuilt
  // in place and read as "cannot be dismissed".
  if (openBucket === bucket && isContextMenuOpen()) {
    hideContextMenu();
    openBucket = null;
    return;
  }
  openBucket = bucket;

  const rect = button.getBoundingClientRect();
  showContextMenu(
    rect.left,
    rect.bottom + 2,
    buildChipMenuEntries(currentBuckets(), bucket, (projectId, sessionId) => {
      // Switching project first keeps the tab bar consistent with the session the
      // user is about to see; setActiveSession only marks it active inside a project.
      appState.setActiveProject(projectId);
      appState.setActiveSession(projectId, sessionId);
    }),
  );
}

function render(): void {
  if (!host) return;
  host.innerHTML = '';
  if (appState.preferences.statusChips === false) return;

  const buckets = currentBuckets();
  for (const bucket of BUCKET_ORDER) {
    const count = buckets[bucket].length;
    const label = t(LABEL_KEY[bucket]);

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'status-chip' + (count === 0 ? ' empty' : '');
    button.dataset.bucket = bucket;
    button.setAttribute('aria-label', `${label} (${count})`);
    // A natively disabled button shows no tooltip, so the empty state is
    // aria-disabled: the chip stays hoverable and can explain why it is empty.
    if (count === 0) {
      button.setAttribute('aria-disabled', 'true');
      button.title = t(EMPTY_LABEL_KEY[bucket]);
    } else {
      button.title = label;
    }
    button.innerHTML =
      `<span class="status-chip-icon" aria-hidden="true">${ICONS[bucket]}</span>` +
      `<span class="status-chip-count">${count}</span>` +
      `<span class="status-chip-label">${label}</span>`;
    if (count > 0) {
      button.addEventListener('click', (e) => {
        e.stopPropagation();
        openMenu(button, bucket);
      });
    }
    host.appendChild(button);
  }
}

/** Create the chips inside `container`; called by the title bar on every render. */
export function renderStatusChipsInto(container: HTMLElement): void {
  host = container;
  render();
}

export function initStatusChips(): void {
  onActivityChange((sessionId) => {
    changedAt.set(sessionId, Date.now());
    render();
  });
  onUnreadChange(render);
  appState.on('project-added', render);
  appState.on('project-removed', render);
  appState.on('session-changed', render);
  appState.on('session-removed', render);
  appState.on('project-changed', render);
  appState.on('state-loaded', render);
  // Both gates read live preference values: the visibility flag, and the locale the
  // labels are translated with.
  appState.on('preferences-changed', render);
}

/** @internal Test-only: drop the remembered timestamps. */
export function _resetForTesting(): void {
  changedAt.clear();
  host = null;
  openBucket = null;
}
