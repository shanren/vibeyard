import { describe, it, expect } from 'vitest';
import {
  buildChipMenuEntries,
  selectStatusBuckets,
  STATUS_BUCKET_ROW_LIMIT,
  type StatusBucketInput,
} from './status-chips';
import { isSeparator, type MenuEntry, type MenuOption } from './context-menu';

const isMenuOption = (e: MenuEntry): e is MenuOption => !isSeparator(e);
const offirst = (entries: MenuEntry[]): MenuOption => entries[0] as MenuOption;
import type { SessionStatus } from '../session-activity';
import type { ProjectRecord } from '../../shared/types';

// Minimal project/session factory — only the fields the selector reads.
const project = (
  id: string,
  name: string,
  sessions: Array<{ id: string; name?: string; type?: string; providerId?: string }>,
): ProjectRecord =>
  ({
    id,
    name,
    sessions: sessions.map((s) => ({
      id: s.id,
      name: s.name ?? s.id,
      type: s.type,
      providerId: s.providerId ?? 'claude',
    })),
  }) as unknown as ProjectRecord;

const input = (over: Partial<StatusBucketInput> = {}): StatusBucketInput => ({
  projects: [],
  statusOf: () => 'idle',
  changedAtOf: () => 0,
  isUnread: () => false,
  hasWorked: () => false,
  isInterrupted: () => false,
  ...over,
});

const statusMap = (m: Record<string, SessionStatus>) => (id: string): SessionStatus => m[id] ?? 'idle';

describe('selectStatusBuckets', () => {
  it('buckets working / pending / completed', () => {
    const projects = [project('p1', 'Alpha', [{ id: 'a' }, { id: 'b' }, { id: 'c' }])];
    const r = selectStatusBuckets(
      input({
        projects,
        statusOf: statusMap({ a: 'working', b: 'input', c: 'completed' }),
        isUnread: (id) => id === 'c',
      }),
    );
    expect(r.working.map((x) => x.sessionId)).toEqual(['a']);
    expect(r.pending.map((x) => x.sessionId)).toEqual(['b']);
    expect(r.completed.map((x) => x.sessionId)).toEqual(['c']);
  });

  it('a session that has never worked is never pending', () => {
    const projects = [project('p1', 'Alpha', [{ id: 'a' }])];
    const r = selectStatusBuckets(
      input({ projects, statusOf: () => 'waiting', hasWorked: () => false }),
    );
    expect(r.pending).toHaveLength(0);
  });

  it('a session that worked and then waits is pending', () => {
    const projects = [project('p1', 'Alpha', [{ id: 'a' }])];
    const r = selectStatusBuckets(
      input({ projects, statusOf: () => 'waiting', hasWorked: () => true }),
    );
    expect(r.pending.map((x) => x.sessionId)).toEqual(['a']);
  });

  it('an interrupted session is not pending', () => {
    const projects = [project('p1', 'Alpha', [{ id: 'a' }])];
    const r = selectStatusBuckets(
      input({ projects, statusOf: () => 'waiting', hasWorked: () => true, isInterrupted: () => true }),
    );
    expect(r.pending).toHaveLength(0);
  });

  it('completed only counts when it is also unread', () => {
    const projects = [project('p1', 'Alpha', [{ id: 'a' }, { id: 'b' }])];
    const r = selectStatusBuckets(
      input({ projects, statusOf: () => 'completed', isUnread: (id) => id === 'a' }),
    );
    expect(r.completed.map((x) => x.sessionId)).toEqual(['a']);
  });

  it('ignores non-CLI sessions (file readers, diff viewers)', () => {
    const projects = [project('p1', 'Alpha', [{ id: 'a', type: 'file-reader' }])];
    const r = selectStatusBuckets(input({ projects, statusOf: () => 'working' }));
    expect(r.working).toHaveLength(0);
  });

  it('groups by project, orders groups by their newest row, rows by recency', () => {
    const projects = [
      project('p1', 'Alpha', [{ id: 'a1' }, { id: 'a2' }]),
      project('p2', 'Beta', [{ id: 'b1' }]),
    ];
    const r = selectStatusBuckets(
      input({
        projects,
        statusOf: () => 'working',
        changedAtOf: (id) => ({ a1: 10, a2: 30, b1: 20 })[id] ?? 0,
      }),
    );
    expect(r.working.map((x) => x.sessionId)).toEqual(['a2', 'a1', 'b1']);
  });

  it('breaks ties by project then session name', () => {
    const projects = [
      project('p2', 'Beta', [{ id: 'b1', name: 'zeta' }]),
      project('p1', 'Alpha', [{ id: 'a1', name: 'omega' }]),
    ];
    const r = selectStatusBuckets(input({ projects, statusOf: () => 'working' }));
    expect(r.working.map((x) => x.projectName)).toEqual(['Alpha', 'Beta']);
  });

  it('carries the display fields the menu needs', () => {
    const projects = [project('p1', 'Alpha', [{ id: 'a', name: 'Fix hooks', providerId: 'pi' }])];
    const r = selectStatusBuckets(input({ projects, statusOf: () => 'working' }));
    expect(r.working[0]).toEqual({
      sessionId: 'a',
      sessionName: 'Fix hooks',
      projectId: 'p1',
      projectName: 'Alpha',
      providerId: 'pi',
    });
  });

  it('returns nothing when there are no projects', () => {
    const r = selectStatusBuckets(input({ projects: [], statusOf: () => 'working' }));
    expect(r).toEqual({ working: [], pending: [], completed: [] });
  });

  it('exposes a row limit for the menu', () => {
    expect(STATUS_BUCKET_ROW_LIMIT).toBe(50);
  });
});

describe('buildChipMenuEntries', () => {
  const row = (sessionId: string, sessionName: string, projectId = 'p1', projectName = 'vibeyard') => ({
    sessionId,
    sessionName,
    projectId,
    projectName,
    providerId: 'pi',
  });
  const empty = { working: [], pending: [], completed: [] };
  const opts = (rows: ReturnType<typeof row>[]) => rows.filter(isMenuOption);

  it('labels each row "project · session" and calls back with both ids', () => {
    const picked: Array<[string, string]> = [];
    const entries = buildChipMenuEntries(
      { ...empty, completed: [row('s1', 'Fix hooks')] },
      'completed',
      (projectId, sessionId) => picked.push([projectId, sessionId]),
    );
    const option = opts(entries)[0];
    expect(option.label).toBe('vibeyard · Fix hooks');
    option.action();
    expect(picked).toEqual([['p1', 's1']]);
  });

  it('inserts a separator where the project changes', () => {
    const entries = buildChipMenuEntries(
      { ...empty, working: [row('a', 'one'), row('b', 'two', 'p2', 'orca')] },
      'working',
      () => {},
    );
    expect(entries.filter(isSeparator)).toHaveLength(1);
  });

  it('caps the rows and appends a "N more" line', () => {
    const rows = Array.from({ length: STATUS_BUCKET_ROW_LIMIT + 5 }, (_, i) => row(`s${i}`, `n${i}`));
    const entries = buildChipMenuEntries({ ...empty, working: rows }, 'working', () => {});
    const options = opts(entries);
    expect(options).toHaveLength(STATUS_BUCKET_ROW_LIMIT + 1);
    expect(options.at(-1)?.label).toContain('5');
    expect(options.at(-1)?.disabled).toBe(true);
  });

  it('shows one disabled row when the bucket is empty', () => {
    const entries = buildChipMenuEntries(empty, 'working', () => {});
    expect(entries).toHaveLength(1);
    expect(offirst(entries).disabled).toBe(true);
  });
});

describe('per-bucket ordering', () => {
  const rowAt = (sessionId: string, projectId: string, projectName: string) => ({
    sessionId,
    sessionName: sessionId,
    projectId,
    projectName,
    providerId: 'pi',
  });

  it('orders each menu by that menu\'s own rows, not by other buckets', () => {
    const projects = [
      project('p1', 'Alpha', [{ id: 'a-done' }, { id: 'a-pending' }]),
      project('p2', 'Beta', [{ id: 'b-pending' }]),
    ];
    const changedAt: Record<string, number> = { 'a-done': 500, 'a-pending': 100, 'b-pending': 300 };
    const r = selectStatusBuckets(
      input({
        projects,
        statusOf: statusMap({ 'a-done': 'completed', 'a-pending': 'input', 'b-pending': 'input' }),
        changedAtOf: (id) => changedAt[id] ?? 0,
        isUnread: (id) => id === 'a-done',
      }),
    );
    // Alpha's newest row is a *completed* one; that must not lift its pending row
    // above Beta's newer pending row inside the pending menu.
    expect(r.completed.map((x) => x.sessionId)).toEqual(['a-done']);
    expect(r.pending.map((x) => x.projectName)).toEqual(['Beta', 'Alpha']);
  });
});
