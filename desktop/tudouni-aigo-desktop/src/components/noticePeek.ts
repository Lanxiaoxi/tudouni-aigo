import type { NoteTone } from '@/state/entries';

/**
 * When the notice capsule unrolls by itself to show a note that just arrived.
 *
 * Kept apart from `NoticeCenter.tsx` so the two questions that are easy to get
 * wrong, "is this arrival news?" and "how long does it stay?", can be asserted
 * without a window.
 */

/** How long a peek stays open. Long enough to read one line, short enough that
 *  a burst of diagnostics does not park a banner over the stream. */
export const PEEK_MS = 3500;

/** A failure is the one note a person should not miss, so it lingers longer. */
export const PEEK_MS_ERROR = 6000;

/** Where the capsule last looked: which session, and how many notes it held. */
export interface PeekCursor {
  key: string | null;
  count: number;
}

/**
 * Whether the move from `prev` to `next` is a note *arriving* rather than the
 * ledger being rebuilt under the capsule.
 *
 * Every "no" here is a case where the note count changes without anything
 * having just happened:
 *   - **first look** (`prev` null): the capsule was just mounted, for example
 *     coming back from a board view. Whatever it holds is backlog, and the
 *     badge already speaks for it.
 *   - **another session**: switching sessions swaps the whole entry list.
 *   - **count did not grow**: a new conversation cleared the list.
 *   - **nothing unread**: `session_load` rebuilds the entries and moves the
 *     read ledger in the same patch, so a reopened session has no unread notes.
 *   - **popover open**: the list is on screen already, and `markNotesRead`
 *     is about to clear the badge.
 */
export function shouldPeek(
  prev: PeekCursor | null,
  next: PeekCursor,
  unread: number,
  open: boolean,
): boolean {
  if (prev === null) return false;
  if (prev.key !== next.key) return false;
  if (next.count <= prev.count) return false;
  if (unread <= 0) return false;
  return !open;
}

export function peekDuration(tone: NoteTone | undefined): number {
  return tone === 'error' ? PEEK_MS_ERROR : PEEK_MS;
}

/** The colour family a peek wears. `degraded` shares the amber of `warn`, as
 *  the rows in the popover do; everything else stays on the accent. */
export function peekTone(tone: NoteTone | undefined): 'warn' | 'error' | null {
  if (tone === 'error') return 'error';
  if (tone === 'warn' || tone === 'degraded') return 'warn';
  return null;
}
