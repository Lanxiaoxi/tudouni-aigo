/**
 * Where `ui(track)` lands, and how a Track request is awaited.
 *
 * Two rules decide the shape of this file:
 *
 *   - **The workspace owns the Tracks, not the connection that answered.** Any
 *     session's runtime can answer `track_list`, so the answer is filed under the
 *     workspace's key (`savedSessionsKey`, which names the machine too). A
 *     session's own *binding* is the one per-session fact, and it lands in that
 *     bucket (`init.track`, `ui(track).bound`).
 *   - **Nothing is optimistic.** An action resolves with what the runtime said,
 *     or with a timeout. The wire has no request id, so an answer is matched to
 *     the oldest waiter of the same kind and scope; that is exact for the one
 *     person pressing one button at a time and a harmless early release for two.
 */
import type { UiTrackMsg } from '@/protocol/types';
import {
  projectSessionTrack,
  type SessionTrack,
} from '@/runtime/adapt';
import { projectTrackDetail, projectTrackError, projectTrackList, summaryOf } from '@/track/project';
import { trackWorkspaceKey, type TrackSessionFact } from '@/track/model';
import { savedSessionsKey } from './savedSessionsKey';
import type { StoreContext } from './storeContext';
import type { AppStore } from './storeShape';
import { NO_TRACKS, type TrackResult, type WorkspaceTracks } from './tracksState';

/* ============================================================
   Reading the store
   ============================================================ */

/** The key the workspace of one bucket's Tracks is filed under. */
export function trackWsOfBucket(bucket: {
  workspace: string;
  session?: { workspace: string } | null;
  remoteWorkspaceId: string | null;
}): string | null {
  return trackWorkspaceKey(bucket, savedSessionsKey);
}

/** The workspace on screen, as a Track key, or `null`. */
export function activeTrackWs(s: AppStore): string | null {
  const bucket = s.activeKey === null ? null : (s.sessions[s.activeKey] ?? null);
  return bucket === null ? null : trackWsOfBucket(bucket);
}

/** Every live session, reduced to what the availability rule reads. */
export function trackFactsOf(s: Pick<AppStore, 'order' | 'sessions'>): TrackSessionFact[] {
  const out: TrackSessionFact[] = [];
  for (const key of s.order) {
    const bucket = s.sessions[key];
    if (!bucket) continue;
    const wsKey = trackWsOfBucket(bucket);
    if (wsKey === null) continue;
    out.push({ key, wsKey, ready: bucket.ready, protocol: bucket.session?.protocol ?? 0 });
  }
  return out;
}

/** What a session knows of its Track, with the status the **workspace's list**
 *  gives when it knows the Track (it is fresher than the handshake), and
 *  `missing` once a loaded list no longer holds it. */
export function effectiveSessionTrack(
  track: SessionTrack | null,
  tracks: WorkspaceTracks,
): SessionTrack | null {
  if (track === null) return null;
  const listed = tracks.list.find((item) => item.id === track.id);
  if (listed !== undefined) {
    // Unreadable is not gone: the runtime keeps the binding until it is repaired.
    if (listed.broken !== '') return { id: track.id, title: track.title, status: 'broken' };
    return { id: track.id, title: listed.title, status: listed.status };
  }
  if (tracks.loaded) return { id: track.id, title: track.title, status: 'missing' };
  return track;
}

/* ============================================================
   Awaiting an answer
   ============================================================ */

interface Waiter {
  kind: 'action' | 'bind';
  /** The workspace key (action) or the session key (bind). */
  scope: string;
  resolve: (result: TrackResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

let waiters: Waiter[] = [];

/** How long an unanswered request is waited for. */
export const TRACK_ANSWER_MS = 10_000;

export function awaitTrackAnswer(
  kind: Waiter['kind'],
  scope: string,
  ms: number = TRACK_ANSWER_MS,
): Promise<TrackResult> {
  return new Promise<TrackResult>((resolve) => {
    const waiter: Waiter = {
      kind,
      scope,
      resolve,
      timer: setTimeout(() => {
        waiters = waiters.filter((item) => item !== waiter);
        resolve({ ok: false, reason: 'timeout' });
      }, ms),
    };
    waiters.push(waiter);
  });
}

/** Resolve the oldest waiter of this kind and scope. `false` when none waited. */
export function settleTrackWaiter(kind: Waiter['kind'], scope: string, result: TrackResult): boolean {
  const waiter = waiters.find((item) => item.kind === kind && item.scope === scope);
  if (waiter === undefined) return false;
  waiters = waiters.filter((item) => item !== waiter);
  clearTimeout(waiter.timer);
  waiter.resolve(result);
  return true;
}

/** Test seam: drop every waiter without resolving it. */
export function resetTrackWaitersForTests(): void {
  for (const waiter of waiters) clearTimeout(waiter.timer);
  waiters = [];
}

/* ============================================================
   Landing
   ============================================================ */

/**
 * One `ui(track)` folded into a workspace's Track facts.
 *
 * A list **replaces**; a detail is **upserted** (and its summary refreshes the
 * list row, so a detail alone cannot leave the list stale); `delete` removes. The
 * `error` is the newest answer's, so a clean answer clears it.
 */
export function reduceTracks(prev: WorkspaceTracks, msg: UiTrackMsg, now: number): WorkspaceTracks {
  let list = prev.list;
  let loaded = prev.loaded;
  let details = prev.details;

  if (Array.isArray(msg.tracks)) {
    list = projectTrackList(msg.tracks);
    loaded = true;
    const ids = new Set(list.map((item) => item.id));
    details = Object.fromEntries(Object.entries(details).filter(([id]) => ids.has(id)));
  }

  const detail = msg.detail === undefined || msg.detail === null ? null : projectTrackDetail(msg.detail);
  if (detail !== null) {
    details = { ...details, [detail.id]: detail };
    const row = summaryOf(detail);
    list = list.some((item) => item.id === row.id)
      ? list.map((item) => (item.id === row.id ? row : item))
      : [...list, row];
  }

  const changed = msg.changed;
  if (changed && changed.action === 'delete' && typeof changed.track_id === 'string') {
    list = list.filter((item) => item.id !== changed.track_id);
    details = Object.fromEntries(Object.entries(details).filter(([id]) => id !== changed.track_id));
  }

  return { list, loaded, details, error: projectTrackError(msg.error), at: now };
}

/** Rewrite one saved session's Track in the window's saved lists. */
function rewriteSavedTrack(
  ctx: StoreContext,
  workspace: string,
  remoteWorkspaceId: string | null,
  sessionId: string,
  trackId: string | null,
): void {
  const key = savedSessionsKey(workspace, remoteWorkspaceId);
  ctx.set((s) => {
    const current = s.savedSessions[key];
    if (!current || !current.items.some((row) => row.id === sessionId)) return {};
    const items = current.items.map((row) => (row.id === sessionId ? { ...row, trackId } : row));
    return {
      savedSessions: {
        ...s.savedSessions,
        [key]: { ...current, items, active: items.filter((row) => !row.archived) },
      },
    };
  });
}

/** `ui(track)`, from the connection `key`. */
export function landTrack(ctx: StoreContext, key: string, msg: UiTrackMsg): void {
  const bucket = ctx.get().sessions[key];
  if (!bucket) return;
  const ws = trackWsOfBucket(bucket);
  if (ws !== null) {
    ctx.set((s) => ({
      tracks: { ...s.tracks, [ws]: reduceTracks(s.tracks[ws] ?? NO_TRACKS, msg, Date.now()) },
    }));
  }

  // The key being present is the statement: `bound: null` is "moved out", and an
  // absent key is an answer about something else.
  if ('bound' in msg) {
    const next = projectSessionTrack(msg.bound);
    ctx.patch(key, { track: next });
    const workspace = bucket.session?.workspace ?? bucket.workspace;
    if (bucket.sessionId !== null && bucket.sessionId !== '') {
      rewriteSavedTrack(ctx, workspace, bucket.remoteWorkspaceId, bucket.sessionId, next?.id ?? null);
    }
    settleTrackWaiter('bind', key, { ok: true, trackId: next?.id ?? null });
    return;
  }

  const error = projectTrackError(msg.error);
  if (error !== null) {
    const refused: TrackResult = { ok: false, reason: 'refused', code: error.code, message: error.message };
    // A refusal names no request. A pending action is the likelier subject; a
    // pending bind on this very connection is the other.
    if (ws === null || !settleTrackWaiter('action', ws, refused)) settleTrackWaiter('bind', key, refused);
    return;
  }
  if (msg.changed && ws !== null) {
    settleTrackWaiter('action', ws, { ok: true, trackId: msg.changed.track_id ?? null });
  }
}

/** A `notice(code=track)`: the runtime's refusal of a bind that carried no
 *  `ui(track)` (a missing `track` key, an archived or unknown Track). */
export function landTrackNotice(key: string, code: string, text: string): void {
  if (code !== 'track') return;
  settleTrackWaiter('bind', key, { ok: false, reason: 'refused', message: text });
}
