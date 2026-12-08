// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { SessionStatus } from '../session-activity';
import type { ProjectRecord } from '../../shared/types';

const m = vi.hoisted(() => {
  const listeners = new Map<string, Array<(data?: unknown) => void>>();
  return {
    listeners,
    state: {
      projects: [] as unknown[],
      preferences: {} as { statusChips?: boolean },
      setActiveProject: vi.fn(),
      setActiveSession: vi.fn(),
      on: vi.fn((event: string, cb: (data?: unknown) => void) => {
        if (!listeners.has(event)) listeners.set(event, []);
        listeners.get(event)!.push(cb);
      }),
    },
    statuses: {} as Record<string, SessionStatus>,
    worked: new Set<string>(),
    interrupted: new Set<string>(),
    unread: new Set<string>(),
    activityListeners: [] as Array<(id: string, s: SessionStatus) => void>,
    unreadListeners: [] as Array<() => void>,
  };
});

vi.mock('../state', () => ({ appState: m.state }));
vi.mock('../session-activity', () => ({
  getStatus: (id: string) => m.statuses[id] ?? 'idle',
  hasWorked: (id: string) => m.worked.has(id),
  isInterrupted: (id: string) => m.interrupted.has(id),
  onChange: (cb: (id: string, s: SessionStatus) => void) => {
    m.activityListeners.push(cb);
    return () => {};
  },
}));
vi.mock('../session-unread', () => ({
  isUnread: (id: string) => m.unread.has(id),
  onChange: (cb: () => void) => {
    m.unreadListeners.push(cb);
    return () => {};
  },
}));

import { initStatusChips, renderStatusChipsInto, _resetForTesting } from './status-chips-view';
import { hideContextMenu } from './context-menu';

const project = (id: string, name: string, sessions: Array<{ id: string; name: string }>): ProjectRecord =>
  ({ id, name, sessions: sessions.map((s) => ({ ...s, providerId: 'claude' })) }) as unknown as ProjectRecord;

function chip(bucket: string): HTMLButtonElement {
  return document.querySelector(`#status-chips .status-chip[data-bucket="${bucket}"]`) as HTMLButtonElement;
}

function countOf(bucket: string): string {
  return document.querySelector(`#status-chips .status-chip[data-bucket="${bucket}"] .status-chip-count`)!
    .textContent!;
}

beforeEach(() => {
  _resetForTesting();
  hideContextMenu();
  document.body.innerHTML = '<div id="title-bar"></div>';
  m.state.projects = [
    project('p1', 'vibeyard', [
      { id: 'a', name: 'Fix hooks' },
      { id: 'b', name: 'Empty tab' },
    ]),
  ];
  m.state.preferences = {};
  m.statuses = {};
  m.worked.clear();
  m.interrupted.clear();
  m.unread.clear();
  m.state.setActiveProject.mockClear();
  m.state.setActiveSession.mockClear();
  initStatusChips();
});

describe('status chips view', () => {
  it('renders three chips in the title bar', () => {
    const host = document.getElementById('title-bar')!;
    const chips = document.createElement('div');
    chips.id = 'status-chips';
    host.appendChild(chips);
    renderStatusChipsInto(chips);

    expect(document.querySelectorAll('#status-chips .status-chip')).toHaveLength(3);
    expect(chip('working').textContent).toContain('Working');
    expect(chip('pending').textContent).toContain('Needs you');
    expect(chip('completed').textContent).toContain('Completed');
  });

  it('counts a working session and leaves empty buckets disabled', () => {
    m.statuses = { a: 'working' };
    const host = document.getElementById('title-bar')!;
    host.innerHTML = '';
    const chips = document.createElement('div');
    chips.id = 'status-chips';
    host.appendChild(chips);
    renderStatusChipsInto(chips);

    expect(countOf('working')).toBe('1');
    expect(chip('working').disabled).toBe(false);
    expect(countOf('completed')).toBe('0');
    expect(chip('completed').getAttribute('aria-disabled')).toBe('true');
  });

  it('treats a waiting session that never worked as nothing, not as pending', () => {
    m.statuses = { b: 'waiting' };
    const host = document.getElementById('title-bar')!;
    host.innerHTML = '';
    const chips = document.createElement('div');
    chips.id = 'status-chips';
    host.appendChild(chips);
    renderStatusChipsInto(chips);

    expect(countOf('pending')).toBe('0');
  });

  it('shows completed only while unread', () => {
    m.statuses = { a: 'completed' };
    m.unread.add('a');
    const host = document.getElementById('title-bar')!;
    host.innerHTML = '';
    const chips = document.createElement('div');
    chips.id = 'status-chips';
    host.appendChild(chips);
    renderStatusChipsInto(chips);
    expect(countOf('completed')).toBe('1');

    m.unread.clear();
    renderStatusChipsInto(chips);
    expect(countOf('completed')).toBe('0');
  });

  it('opens a project · session menu and switches on click', () => {
    m.statuses = { a: 'working' };
    const host = document.getElementById('title-bar')!;
    host.innerHTML = '';
    const chips = document.createElement('div');
    chips.id = 'status-chips';
    host.appendChild(chips);
    renderStatusChipsInto(chips);

    chip('working').dispatchEvent(new MouseEvent('click', { bubbles: true }));

    const row = [...document.querySelectorAll('.board-context-menu-item')].find((el) =>
      el.textContent?.includes('vibeyard · Fix hooks'),
    ) as HTMLElement | undefined;
    expect(row).toBeDefined();
    row!.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(m.state.setActiveProject).toHaveBeenCalledWith('p1');
    expect(m.state.setActiveSession).toHaveBeenCalledWith('p1', 'a');
  });

  it('closes the menu when the same chip is clicked again', () => {
    m.statuses = { a: 'working' };
    const host = document.getElementById('title-bar')!;
    host.innerHTML = '';
    const chips = document.createElement('div');
    chips.id = 'status-chips';
    host.appendChild(chips);
    renderStatusChipsInto(chips);

    chip('working').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(document.querySelector('.board-context-menu')).not.toBeNull();

    chip('working').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(document.querySelector('.board-context-menu')).toBeNull();
  });

  it('renders nothing when the preference is off', () => {
    m.state.preferences = { statusChips: false };
    m.statuses = { a: 'working' };
    const host = document.getElementById('title-bar')!;
    host.innerHTML = '';
    const chips = document.createElement('div');
    chips.id = 'status-chips';
    host.appendChild(chips);
    renderStatusChipsInto(chips);

    expect(document.querySelectorAll('#status-chips .status-chip')).toHaveLength(0);
  });
});

describe('status chips view — preferences and empty state', () => {
  it('re-renders when the preference flips, without waiting for a session event', () => {
    const host = document.getElementById('title-bar')!;
    const chips = document.createElement('div');
    chips.id = 'status-chips';
    host.appendChild(chips);
    renderStatusChipsInto(chips);
    expect(document.querySelectorAll('#status-chips .status-chip')).toHaveLength(3);

    m.state.preferences = { statusChips: false };
    for (const cb of m.listeners.get('preferences-changed') ?? []) cb();
    expect(document.querySelectorAll('#status-chips .status-chip')).toHaveLength(0);
  });

  it('explains an empty bucket on hover instead of looking mute', () => {
    const host = document.getElementById('title-bar')!;
    const chips = document.createElement('div');
    chips.id = 'status-chips';
    host.appendChild(chips);
    renderStatusChipsInto(chips);

    const button = chip('completed');
    // A natively disabled button shows no tooltip at all in Chromium, so the
    // empty state is expressed with aria-disabled and the title carries the why.
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.title).toContain('No unseen completions');
  });
});
