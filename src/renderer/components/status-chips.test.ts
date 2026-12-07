import { describe, it, expect } from 'vitest';
import { selectStatusBuckets, STATUS_BUCKET_ROW_LIMIT, type StatusBucketInput } from './status-chips';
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
