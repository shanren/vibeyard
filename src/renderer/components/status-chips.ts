import type { ProjectRecord } from '../../shared/types';
import type { SessionStatus } from '../session-activity';
import { isCliSession } from '../session-utils';
import { t } from '../i18n';
import type { MenuEntry } from './context-menu';

/**
 * Status chips: one global rollup of what every open CLI session is doing,
 * rendered in the title bar and opened as a `project · session` menu.
 *
 * The three buckets are not simply three statuses:
 *
 * - 进行中 is `working`.
 * - 待处理 is `input` (a permission/question prompt), plus `waiting` **only** for a
 *   session that has actually worked at some point and is not sitting in the
 *   interrupted state. `initSession` seeds every spawn to `waiting` and the
 *   SessionStart hook also maps to `waiting`, so the raw status alone would put
 *   every brand-new tab in "needs you".
 * - 已完成 is `completed` **and unread**: completion is sticky until the next
 *   prompt, so listing every completed session would recreate the original
 *   problem with a green dot. Entering the session clears the unread flag and the
 *   row leaves the list.
 */
export type StatusBucket = 'working' | 'pending' | 'completed';

export interface StatusBucketRow {
  sessionId: string;
  sessionName: string;
  projectId: string;
  projectName: string;
  providerId: string;
}

export interface StatusBucketInput {
  projects: ProjectRecord[];
  statusOf: (sessionId: string) => SessionStatus;
  /** Timestamp of the session's last status change; drives ordering. */
  changedAtOf: (sessionId: string) => number;
  isUnread: (sessionId: string) => boolean;
  hasWorked: (sessionId: string) => boolean;
  isInterrupted: (sessionId: string) => boolean;
}

export interface StatusBuckets {
  working: StatusBucketRow[];
  pending: StatusBucketRow[];
  completed: StatusBucketRow[];
}

/** Rows the menu will render before collapsing the rest into a "N more" line. */
export const STATUS_BUCKET_ROW_LIMIT = 50;

export function selectStatusBuckets(input: StatusBucketInput): StatusBuckets {
  const collected: Array<{ bucket: StatusBucket; row: StatusBucketRow & { changedAt: number } }> = [];

  for (const project of input.projects) {
    for (const session of project.sessions) {
      if (!isCliSession(session)) continue;
      const bucket = bucketFor(session.id, input);
      if (!bucket) continue;
      collected.push({
        bucket,
        row: {
          sessionId: session.id,
          sessionName: session.name,
          projectId: project.id,
          projectName: project.name,
          providerId: session.providerId ?? 'claude',
          changedAt: input.changedAtOf(session.id) || 0,
        },
      });
    }
  }

  const result: StatusBuckets = { working: [], pending: [], completed: [] };
  for (const bucket of BUCKETS) {
    result[bucket] = orderForMenu(collected.filter((c) => c.bucket === bucket).map((c) => c.row));
  }
  return result;
}

const BUCKETS: StatusBucket[] = ['working', 'pending', 'completed'];

type OrderedRow = StatusBucketRow & { changedAt: number };

/**
 * Group by project so one project's conversations stay together, order the groups
 * by their freshest row, then order inside the group by recency. Ties fall back to
 * names so a menu never reshuffles between renders.
 *
 * Applied per bucket: ordering the buckets against each other would let a very
 * recent *completed* row lift its project's *pending* row above a newer pending row
 * in another project, so the pending menu would look unsorted.
 */
function orderForMenu(rows: OrderedRow[]): StatusBucketRow[] {
  const byRecency = (a: OrderedRow, b: OrderedRow): number =>
    b.changedAt - a.changedAt ||
    a.projectName.localeCompare(b.projectName) ||
    a.sessionName.localeCompare(b.sessionName);

  const groups = new Map<string, OrderedRow[]>();
  for (const row of rows) {
    const group = groups.get(row.projectId);
    if (group) group.push(row);
    else groups.set(row.projectId, [row]);
  }

  return [...groups.values()]
    .map((group) => group.sort(byRecency))
    .sort((a, b) => byRecency(a[0], b[0]))
    .flat()
    .map(({ changedAt: _changedAt, ...display }) => display);
}

function bucketFor(sessionId: string, input: StatusBucketInput): StatusBucket | null {
  const status = input.statusOf(sessionId);
  switch (status) {
    case 'working':
      return 'working';
    case 'input':
      return 'pending';
    case 'waiting':
      return input.hasWorked(sessionId) && !input.isInterrupted(sessionId) ? 'pending' : null;
    case 'completed':
      return input.isUnread(sessionId) ? 'completed' : null;
    default:
      return null;
  }
}

/**
 * Menu entries for one bucket: `project · session` rows, a rule where the project
 * changes, and a single disabled row when there is nothing to show.
 *
 * Pure and DOM-free so the row/label/limit rules are unit-tested without a menu.
 */
export function buildChipMenuEntries(
  buckets: StatusBuckets,
  bucket: StatusBucket,
  onPick: (projectId: string, sessionId: string) => void,
): MenuEntry[] {
  const rows = buckets[bucket];
  const emptyKey = EMPTY_LABEL_KEY[bucket];
  if (rows.length === 0) {
    return [{ label: t(emptyKey), action: () => {}, disabled: true }];
  }

  const shown = rows.slice(0, STATUS_BUCKET_ROW_LIMIT);
  const entries: MenuEntry[] = [];
  let lastProjectId: string | null = null;
  for (const row of shown) {
    if (lastProjectId !== null && row.projectId !== lastProjectId) {
      entries.push({ separator: true });
    }
    lastProjectId = row.projectId;
    entries.push({
      label: `${row.projectName} · ${row.sessionName}`,
      action: () => onPick(row.projectId, row.sessionId),
    });
  }

  const hidden = rows.length - shown.length;
  if (hidden > 0) {
    entries.push({ label: t('titleBar.statusMore', { count: hidden }), action: () => {}, disabled: true });
  }
  return entries;
}

export const EMPTY_LABEL_KEY: Record<StatusBucket, string> = {
  working: 'titleBar.statusEmptyWorking',
  pending: 'titleBar.statusEmptyPending',
  completed: 'titleBar.statusEmptyCompleted',
};
