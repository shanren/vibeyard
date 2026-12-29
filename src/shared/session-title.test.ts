import { describe, it, expect } from 'vitest';
import {
  AUTO_TITLE_COLUMNS,
  TAB_TITLE_COLUMNS,
  displayWidth,
  truncateToDisplayColumns,
  deriveSessionTitle,
  tabDisplayName,
} from './session-title';

describe('displayWidth', () => {
  it('counts CJK/fullwidth as 2 and latin as 1', () => {
    expect(displayWidth('修复登录')).toBe(8);
    expect(displayWidth('login')).toBe(5);
    expect(displayWidth('修复 a')).toBe(6);
  });
});

describe('truncateToDisplayColumns', () => {
  it('returns the text untouched when it fits', () => {
    expect(truncateToDisplayColumns('修复登录', 8)).toBe('修复登录');
  });

  it('cuts on a character boundary and appends an ellipsis', () => {
    expect(truncateToDisplayColumns('修复登录页样式', 8)).toBe('修复登录…');
  });

  it('does not split a wide character at the edge', () => {
    expect(truncateToDisplayColumns('修复登录', 7)).toBe('修复登…');
  });

  it('trims trailing spaces before the ellipsis', () => {
    expect(truncateToDisplayColumns('hello world', 6)).toBe('hello…');
  });
});

describe('deriveSessionTitle', () => {
  it('collapses whitespace and newlines to one line', () => {
    expect(deriveSessionTitle('  fix\n the\tbug  ')).toBe('fix the bug');
  });

  it('returns empty for blank input', () => {
    expect(deriveSessionTitle('   \n\t ')).toBe('');
  });

  it('caps long prompts at AUTO_TITLE_COLUMNS with an ellipsis', () => {
    const long = '修'.repeat(80);
    const title = deriveSessionTitle(long);
    expect(displayWidth(title)).toBe(AUTO_TITLE_COLUMNS + 1); // + ellipsis
    expect(title.endsWith('…')).toBe(true);
    expect(title).toBe('修'.repeat(AUTO_TITLE_COLUMNS / 2) + '…');
  });
});

describe('tabDisplayName', () => {
  it('shows 4 汉字 plus an ellipsis for longer Chinese titles', () => {
    expect(tabDisplayName('修复登录页样式')).toBe('修复登录…');
    expect(TAB_TITLE_COLUMNS).toBe(8);
  });

  it('keeps short titles whole', () => {
    expect(tabDisplayName('修复登录')).toBe('修复登录');
    expect(tabDisplayName('login')).toBe('login');
  });

  it('cuts latin titles at 8 columns', () => {
    expect(tabDisplayName('hello world')).toBe('hello wo…');
  });

  it('handles empty input', () => {
    expect(tabDisplayName('   ')).toBe('');
  });
});
