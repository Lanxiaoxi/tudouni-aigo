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
