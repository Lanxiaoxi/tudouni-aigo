/**
 * The Track facts of one workspace, as the window holds them.
 *
 * **Per workspace, not per session.** Tracks live in `<workspace>/.tudouni/tracks`
 * and every child in that workspace answers the same list, so an answer that
 * lands on any session's connection is filed under the *workspace's* key (the
 * same `savedSessionsKey` the saved session lists use — a path alone does not name
 * the machine). Filing it under the answering child is the "the list changed
 * when I clicked another row" bug the saved lists already had once.
 */
import type { TrackDetail, TrackSummary } from '@/protocol/types';

export interface WorkspaceTracks {
  /** Every Track the runtime listed, broken ones included (`broken !== ''`). */
  list: TrackSummary[];
  /** Whether a list has ever arrived. `false` is "unknown", not "no Tracks". */
  loaded: boolean;
  /** Details by id: the context/files listings, budget and injected text. */
  details: Record<string, TrackDetail>;
  /** The refusal the newest answer carried, or `null`. */
  error: { code: string; message: string } | null;
  /** When the newest answer landed, epoch ms. */
  at: number;
}

/** The value for a workspace nothing has been heard about. A shared constant for
 *  the identity reason `NO_SAVED_SESSIONS` is one. */
export const NO_TRACKS: WorkspaceTracks = Object.freeze({
  list: [],
  loaded: false,
  details: {},
  error: null,
  at: 0,
}) as WorkspaceTracks;

/** What a Track action answered with. */
export type TrackResult =
  | { ok: true; trackId: string | null }
  | {
      ok: false;
      /** `offline`: no live session here. `old`: every runtime here predates
       *  Track. `timeout`: nothing answered. `refused`: the runtime said no. */
      reason: 'offline' | 'old' | 'timeout' | 'refused';
      code?: string;
      message?: string;
    };

/** Which dialog is up. One at a time, mounted once for the whole window. */
export type TrackDialogState =
  | { kind: 'create'; moveSessionId?: string; startSession?: boolean }
  | { kind: 'rename'; trackId: string }
  | { kind: 'archive'; trackId: string }
  | { kind: 'delete'; trackId: string };
