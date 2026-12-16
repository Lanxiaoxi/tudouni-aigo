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
import { TRACK_REQUEST_ID_MIN_PROTOCOL, type UiTrackMsg } from '@/protocol/types';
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
  /** The `request_id` sent with the request (protocol 25), or `null` for an older
   *  runtime, which echoes nothing and is matched by kind and scope instead. */
  requestId: string | null;
  resolve: (result: TrackResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

let waiters: Waiter[] = [];
let nextRequest = 0;

/** How long an unanswered request is waited for. */
export const TRACK_ANSWER_MS = 10_000;

/** A fresh `request_id`. Unique per window, which is all the echo needs: the
 *  runtime only hands it back on the connection it came in on. */
export function newTrackRequestId(): string {
  nextRequest += 1;
  return `trq-${Date.now().toString(36)}-${nextRequest}`;
}

/** Whether the runtime behind a bucket echoes `request_id` on Track answers. */
export function echoesTrackRequestId(bucket: { session?: { protocol?: number } | null } | undefined): boolean {
  return (bucket?.session?.protocol ?? 0) >= TRACK_REQUEST_ID_MIN_PROTOCOL;
}

export function awaitTrackAnswer(
  kind: Waiter['kind'],
  scope: string,
  requestId: string | null = null,
  ms: number = TRACK_ANSWER_MS,
): Promise<TrackResult> {
  return new Promise<TrackResult>((resolve) => {
    const waiter: Waiter = {
      kind,
      scope,
      requestId,
      resolve,
      timer: setTimeout(() => {
        waiters = waiters.filter((item) => item !== waiter);
        resolve({ ok: false, reason: 'timeout' });
      }, ms),
    };
    waiters.push(waiter);
  });
}

function settle(waiter: Waiter | undefined, result: TrackResult): boolean {
  if (waiter === undefined) return false;
  waiters = waiters.filter((item) => item !== waiter);
  clearTimeout(waiter.timer);
  waiter.resolve(result);
  return true;
}

/** Resolve the waiter that sent `requestId`. An id nobody waits for any more (it
 *  timed out) settles nothing, which is the point: it cannot release a newer one. */
export function settleTrackRequest(requestId: string, result: TrackResult): boolean {
  return settle(waiters.find((item) => item.requestId === requestId), result);
}

/** Legacy matching for a runtime below 25: the oldest id-less waiter of this kind
 *  and scope. `false` when none waited. */
export function settleTrackWaiter(kind: Waiter['kind'], scope: string, result: TrackResult): boolean {
  return settle(
    waiters.find((item) => item.kind === kind && item.scope === scope && item.requestId === null),
    result,
  );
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

  const error = projectTrackError(msg.error);
  const refused: TrackResult | null =
    error === null ? null : { ok: false, reason: 'refused', code: error.code, message: error.message };

  // The key being present is the statement: this answers a bind. `bound: null` is
  // "moved out" when there is no error, and a refused bind (protocol 25) when there
  // is one, which must leave the session's binding as it was.
  if ('bound' in msg) {
    if (refused === null) {
      const next = projectSessionTrack(msg.bound);
      ctx.patch(key, { track: next });
      const workspace = bucket.session?.workspace ?? bucket.workspace;
      if (bucket.sessionId !== null && bucket.sessionId !== '') {
        rewriteSavedTrack(ctx, workspace, bucket.remoteWorkspaceId, bucket.sessionId, next?.id ?? null);
      }
    }
    const result: TrackResult = refused ?? { ok: true, trackId: projectSessionTrack(msg.bound)?.id ?? null };
    if (typeof msg.request_id === 'string') settleTrackRequest(msg.request_id, result);
    else if (!echoesTrackRequestId(bucket)) settleTrackWaiter('bind', key, result);
    return;
  }

  // `changed` is the statement that the verb happened. An `error` beside it (a
  // runtime below 25 that could not read the detail afterwards) is not a refusal:
  // reporting it as one makes a person retry a create that already succeeded.
  const result: TrackResult | null = msg.changed
    ? { ok: true, trackId: msg.changed.track_id ?? null }
    : refused;
  if (result === null) return;

  if (typeof msg.request_id === 'string') {
    settleTrackRequest(msg.request_id, result);
    return;
  }
  // From 25 on an answer without an id answers a request that sent none (a list
  // refresh): it updates the list above and settles nothing.
  if (echoesTrackRequestId(bucket)) return;
  // Legacy: guess the subject. A pending action is the likelier one, a pending
  // bind on this very connection the other (a runtime below 25 refuses a bind
  // without the `bound` key).
  if (msg.changed) {
    if (ws !== null) settleTrackWaiter('action', ws, result);
    return;
  }
  if (ws === null || !settleTrackWaiter('action', ws, result)) settleTrackWaiter('bind', key, result);
}

/** A `notice(code=track)`: a refusal sent before the runtime was asked anything (a
 *  malformed message, no session, no Track support). From 25 on it names the
 *  request; below it, it can only be a bind's (the legacy reading). */
export function landTrackNotice(
  bucket: { session?: { protocol?: number } | null } | undefined,
  key: string,
  msg: { code: string; text: string; request_id?: string },
): void {
  if (msg.code !== 'track') return;
  const result: TrackResult = { ok: false, reason: 'refused', message: msg.text };
  if (typeof msg.request_id === 'string') {
    settleTrackRequest(msg.request_id, result);
    return;
  }
  // A 25+ runtime's id-less track notice is about the Track itself (missing,
  // over its limit), not an answer to anything.
  if (echoesTrackRequestId(bucket)) return;
  settleTrackWaiter('bind', key, result);
}
