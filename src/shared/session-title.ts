/**
 * Display-width helpers for session titles.
 *
 * Titles are shown in fixed-width tabs and fixed-width menus, so truncation has
 * to be measured in terminal-style columns (CJK/fullwidth = 2, everything else
 * = 1), not UTF-16 code units — a 10-汉字 title is 10 chars but 20 columns wide.
 */

/** Max display columns kept for a stored auto-generated session title. */
export const AUTO_TITLE_COLUMNS = 60;

/** Max display columns shown in a tab label (≈ 4 汉字; the rest is on hover). */
export const TAB_TITLE_COLUMNS = 8;

function charWidth(cp: number): number {
  if (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff)
  ) {
    return 2;
  }
  return 1;
}

export function displayWidth(text: string): number {
  let width = 0;
  for (const ch of text) width += charWidth(ch.codePointAt(0)!);
  return width;
}

/**
 * Cut `text` to at most `columns` display columns, appending `…` when anything
 * was dropped. The ellipsis itself is not counted against `columns`.
 */
export function truncateToDisplayColumns(text: string, columns: number): string {
  if (displayWidth(text) <= columns) return text;
  let width = 0;
  let out = '';
  for (const ch of text) {
    const w = charWidth(ch.codePointAt(0)!);
    if (width + w > columns) break;
    out += ch;
    width += w;
  }
  return out.trimEnd() + '…';
}

/** Session title derived from the first user prompt: one line, capped width. */
export function deriveSessionTitle(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  if (!oneLine) return '';
  return truncateToDisplayColumns(oneLine, AUTO_TITLE_COLUMNS);
}

/** Compact label for a tab: first 4 汉字-width (8 columns), `…` when cut. */
export function tabDisplayName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '';
  return truncateToDisplayColumns(trimmed, TAB_TITLE_COLUMNS);
}
