/**
 * The context browser's pure half: the row list's sort and filter, and the
 * trailing note's line diff.
 *
 * The rows come from `ui(context_items)` in payload order; the browser may show
 * them that way or largest first, and may narrow them to one breakdown part.
 * The diff is a plain LCS over lines — the note is a few dozen lines, so the
 * quadratic table is a few thousand cells, and an exact diff beats a heuristic
 * one that sometimes marks an unchanged skill block as rewritten.
 */
import type { ContextRowWire } from '@/protocol/types';

/** The protocol the browser needs (`context_inspect` / `context_item_read`). */
export const CONTEXT_BROWSER_MIN_PROTOCOL = 26;

export type RowOrder = 'payload' | 'size';

export function viewRows(rows: ContextRowWire[], order: RowOrder, part: string | null): ContextRowWire[] {
  const kept = part === null ? rows.slice() : rows.filter((row) => row.part === part);
  if (order === 'size') {
    // Stable: equal rows keep payload order, so the list does not shuffle.
    return kept
      .map((row, index) => ({ row, index }))
      .sort((a, b) => b.row.tokens - a.row.tokens || a.index - b.index)
      .map(({ row }) => row);
  }
  return kept;
}

/** The parts present in a listing with their token totals, largest first. */
export function partTotals(rows: ContextRowWire[]): Array<{ key: string; tokens: number; count: number }> {
  const totals = new Map<string, { tokens: number; count: number }>();
  for (const row of rows) {
    const entry = totals.get(row.part) ?? { tokens: 0, count: 0 };
    entry.tokens += row.tokens;
    entry.count += 1;
    totals.set(row.part, entry);
  }
  return [...totals]
    .map(([key, value]) => ({ key, ...value }))
    .sort((a, b) => b.tokens - a.tokens);
}

export type DiffOp = 'same' | 'add' | 'del';
export interface DiffLine {
  op: DiffOp;
  text: string;
}

/** Above this many lines on either side the diff falls back to "all removed,
 *  all added" rather than building a table the size of the product. */
export const DIFF_LINE_LIMIT = 2000;

export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.split('\n');
  const b = after === '' ? [] : after.split('\n');
  if (a.length > DIFF_LINE_LIMIT || b.length > DIFF_LINE_LIMIT) {
    return [
      ...a.map((text) => ({ op: 'del' as const, text })),
      ...b.map((text) => ({ op: 'add' as const, text })),
    ];
  }
  // lcs[i][j] = longest common subsequence of a[i:] and b[j:].
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ op: 'same', text: a[i] });
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      out.push({ op: 'del', text: a[i++] });
    } else {
      out.push({ op: 'add', text: b[j++] });
    }
  }
  while (i < a.length) out.push({ op: 'del', text: a[i++] });
  while (j < b.length) out.push({ op: 'add', text: b[j++] });
  return out;
}

/** Whether a diff says anything: an unchanged note is not drawn as a diff. */
export function diffChanged(lines: DiffLine[]): boolean {
  return lines.some((line) => line.op !== 'same');
}
