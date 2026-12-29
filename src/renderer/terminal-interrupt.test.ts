import { describe, it, expect } from 'vitest';
import { isInterruptBanner } from './terminal-interrupt';

describe('isInterruptBanner', () => {
  it('matches the Claude Code interrupt banner', () => {
    expect(isInterruptBanner('  \u23bf  Interrupted \u00b7 What should Claude do instead?\r\n', 'claude')).toBe(true);
    expect(isInterruptBanner('Interrupted by user\n', 'claude')).toBe(true);
    expect(isInterruptBanner('Interrupted\n', 'claude')).toBe(true);
    expect(isInterruptBanner('Interrupted \u00b7 What should Claude do instead?', undefined)).toBe(true);
  });

  it('matches the banner through ANSI styling', () => {
    expect(isInterruptBanner('\x1b[2m  \u23bf  \x1b[0m\x1b[31mInterrupted\x1b[0m \u00b7 What should Claude do instead?', 'claude')).toBe(true);
  });

  it('ignores the word Interrupted inside ordinary output', () => {
    // Real pytest summary line that used to fire the notification mid-run.
    const pytest = 'ERROR tests/test_board_stage.py\r\n!!!!!!!!!!!!!!!!!!! Interrupted: 1 error during collection !!!!!!!!!!!!!!!!!!!!\r\n';
    expect(isInterruptBanner(pytest, 'claude')).toBe(false);
    expect(isInterruptBanner('console.log("Interrupted")', 'claude')).toBe(false);
    expect(isInterruptBanner('a sync was Interrupted while running', 'claude')).toBe(false);
    expect(isInterruptBanner('  Interrupted: 1 error during collection', 'claude')).toBe(false);
  });

  it('never treats output from non-claude providers as an interrupt', () => {
    // pi's own abort message is "Operation aborted", and its status comes from
    // real lifecycle events; scanning its output for the banner is spurious.
    const banner = '  \u23bf  Interrupted \u00b7 What should Claude do instead?\n';
    expect(isInterruptBanner(banner, 'pi')).toBe(false);
    expect(isInterruptBanner(banner, 'codex')).toBe(false);
    expect(isInterruptBanner(banner, 'gemini')).toBe(false);
    expect(isInterruptBanner(banner, 'copilot')).toBe(false);
    expect(isInterruptBanner(banner, 'opencode')).toBe(false);
    expect(isInterruptBanner(banner, 'custom')).toBe(false);
  });
});
