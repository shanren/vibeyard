import { stripAnsi } from './ansi.js';

// Claude Code prints this banner after the user interrupts a run with Esc:
//   ⎿  Interrupted · What should Claude do instead?
//   Interrupted by user
// The match is deliberately line-anchored: the bare word "Interrupted" shows
// up in ordinary output all the time (pytest's "Interrupted: 1 error during
// collection", source code, docs, agent prose). A substring check on it
// flipped running sessions to "waiting" and fired a bogus desktop
// notification mid-run.
const INTERRUPT_BANNER_RE =
  /^[ \t]*(?:[\u23bf\u2514\u25cf\u2022-][ \t]*)?Interrupted(?:[ \t]*$|[ \t]*(?:\u00b7|by[ \t]+user\b))/m;

/**
 * True when a PTY chunk carries a genuine interrupt banner.
 *
 * Only Claude Code is checked: every other provider reports status through
 * real lifecycle events (hooks / status plugins), never by printing this
 * banner, so scanning their output for it can only produce false positives.
 */
export function isInterruptBanner(chunk: string, providerId?: string): boolean {
  if ((providerId ?? 'claude') !== 'claude') return false;
  if (!chunk.includes('Interrupted')) return false;
  return INTERRUPT_BANNER_RE.test(stripAnsi(chunk));
}
