/**
 * Asking the runtime to write one session's handoff summary.
 *
 * `summarize_session` is the one Track verb whose answer is not immediate: the
 * runtime validates, answers errors at once, and otherwise answers once, seconds
 * to a minute later, after a model call (docs/design/track-contract-3.md
 * section 4). What the person must be told differs by outcome, so the outcome is
 * decided here, once, from the store's `TrackResult`:
 *
 *   - `edited`: a hand-edited summary is there and `force` was not set. The
 *     person is asked; only a yes sends the request again with `force: true`.
 *   - `busy`: the session is running (or a summary of it is being written). The
 *     person is told to try later. **Never retried automatically**: the runtime
 *     said no on purpose, and a retry loop would queue model calls behind a run.
 *   - anything else is a failure with a sentence.
 */
import type { TrackActionKind } from '@/protocol/types';
import type { TrackResult } from '@/state/tracksState';
import { classifySummarize } from './model';

export type SummarizeOutcome =
  | { kind: 'ok' }
  | { kind: 'edited' }
  | { kind: 'busy'; result: Extract<TrackResult, { ok: false }> }
  | { kind: 'failed'; result: Extract<TrackResult, { ok: false }> };

/** The slice of the store's `trackAction` this uses; a test hands in a fake. */
export type TrackActor = (
  action: TrackActionKind,
  args: { trackId: string; sessionId: string; force: boolean },
) => Promise<TrackResult>;

/** The part of a history row the batch reads. */
export interface BatchRow {
  sessionId: string;
  file: { edited: boolean; stale: boolean } | null;
}

/** Why a row is left out of "generate all". */
export type BatchSkip = 'fresh' | 'edited';

/**
 * Which rows "generate all" asks for. A row without a summary, or whose summary
 * the runtime marks stale (written before the session's latest messages), is
 * due. A summary edited by hand is **never** in a batch: overwriting it needs the
 * person's yes for that one file, and a batch cannot ask it. Up to date means
 * the header's message count still equals the session's, which is what `stale`
 * says; the body hash only tells edited from not, so it is not used here.
 */
export function planBatch(rows: readonly BatchRow[]): { due: string[]; skipped: Array<{ sessionId: string; why: BatchSkip }> } {
  const due: string[] = [];
  const skipped: Array<{ sessionId: string; why: BatchSkip }> = [];
  for (const row of rows) {
    if (row.file === null) due.push(row.sessionId);
    else if (row.file.edited) skipped.push({ sessionId: row.sessionId, why: 'edited' });
    else if (row.file.stale) due.push(row.sessionId);
    else skipped.push({ sessionId: row.sessionId, why: 'fresh' });
  }
  return { due, skipped };
}

export interface BatchReport {
  written: string[];
  busy: string[];
  /** A summary turned out to be hand-edited between planning and asking: left alone. */
  edited: string[];
  failed: Array<{ sessionId: string; result: Extract<TrackResult, { ok: false }> }>;
  /** True when `shouldStop` ended the batch early. */
  stopped: boolean;
}

/**
 * Asks for the summaries of `due` **one after another**: each is a model call,
 * and running them side by side would trip rate limits and pile up cost the
 * person cannot see coming. Never sends `force`. A `busy` or failed session is
 * noted and the batch goes on; nothing is retried.
 */
export async function summarizeBatch(
  act: TrackActor,
  trackId: string,
  due: readonly string[],
  hooks: { onStart?: (sessionId: string) => void; onDone?: (sessionId: string, outcome: SummarizeOutcome) => void; shouldStop?: () => boolean } = {},
): Promise<BatchReport> {
  const report: BatchReport = { written: [], busy: [], edited: [], failed: [], stopped: false };
  for (const sessionId of due) {
    if (hooks.shouldStop?.()) {
      report.stopped = true;
      break;
    }
    hooks.onStart?.(sessionId);
    const outcome = await summarizeSession(act, trackId, sessionId, false);
    hooks.onDone?.(sessionId, outcome);
    if (outcome.kind === 'ok') report.written.push(sessionId);
    else if (outcome.kind === 'edited') report.edited.push(sessionId);
    else if (outcome.kind === 'busy') report.busy.push(sessionId);
    else report.failed.push({ sessionId, result: outcome.result });
  }
  return report;
}

/** One request, one outcome. `force` is sent as given: it is `true` only after the
 *  person agreed to overwrite, never by default. */
export async function summarizeSession(
  act: TrackActor,
  trackId: string,
  sessionId: string,
  force = false,
): Promise<SummarizeOutcome> {
  const result = await act('summarize_session', { trackId, sessionId, force });
  const kind = classifySummarize(result);
  if (result.ok || kind === 'ok') return { kind: 'ok' };
  if (kind === 'edited') return { kind: 'edited' };
  return { kind: kind === 'busy' ? 'busy' : 'failed', result };
}
