/**
 * tracks slice: the Track verbs and the Track view's own state.
 *
 * The data itself (`tracks`) is a workspace fact filed by `landTrack`; this file
 * is only the things a person *does*: ask, act, move a session, open the view,
 * start a session under a Track. None of them is optimistic. An action sends a
 * message and resolves with what the runtime answered; the screen redraws from
 * the store the answer wrote.
 */
import { sendTo } from '@/runtime/bus';
import {
  historyAvailability,
  isHistoryAction,
  isRefAction,
  refsAvailability,
  SUMMARIZE_WAIT_MS,
  trackAvailability,
  type TrackAvailability,
} from '@/track/model';
import type { StoreContext } from '../storeContext';
import type { AppStore } from '../storeShape';
import { persistPrefs } from '../prefs';
import { waitForReady } from '../sessionRun';
import { isDockWindow, sendToMain } from '../workspaceDock/windowRole';
import type { TrackResult } from '../tracksState';
import { selectDefaultTrackId } from '../selectors/tracks';
import {
  activeTrackWs,
  awaitTrackAnswer,
  echoesTrackRequestId,
  newTrackRequestId,
  trackFactsOf,
  trackWsOfBucket,
} from '../trackLanding';

/** Why a request could not even be sent. */
function unavailable(a: TrackAvailability): TrackResult | null {
  if (a.kind === 'ok') return null;
  return { ok: false, reason: a.kind };
}

export function tracksSlice(
  ctx: StoreContext,
): Pick<
  AppStore,
  | 'requestTracks'
  | 'trackAction'
  | 'bindSessionTrack'
  | 'moveSessionToTrack'
  | 'openTrack'
  | 'setTrackDialog'
  | 'setTrackGroup'
  | 'toggleTrackFold'
  | 'newSession'
> {
  const { set, get } = ctx;

  /** The workspace's last deliberate choice, remembered for the default rule.
   *  `null` ("no Track") is a choice too and is stored as `''`: forgetting it
   *  would let an older Track come back as the default behind the person's back. */
  function rememberTrack(ws: string | null, id: string | null): void {
    if (ws === null) return;
    const value = id ?? '';
    if (get().trackLast[ws] === value) return;
    set({ trackLast: { ...get().trackLast, [ws]: value } });
    persistPrefs(get());
  }

  return {
    requestTracks(detailId) {
      // The detached dock window has no runtime: the main window asks, and the
      // answer comes back with the next context push.
      if (isDockWindow()) {
        sendToMain({ t: 'request_tracks', ...(detailId !== undefined && detailId !== '' ? { trackId: detailId } : {}) });
        return;
      }
      const s = get();
      const a = trackAvailability(trackFactsOf(s), activeTrackWs(s), s.activeKey);
      if (a.kind !== 'ok') return;
      sendTo(a.key, {
        v: 1,
        t: 'track_list',
        ...(detailId !== undefined && detailId !== '' ? { track_id: detailId } : {}),
      });
    },

    async trackAction(action, args) {
      const s = get();
      const ws = activeTrackWs(s);
      // The history verbs are unknown below protocol 27: only a runtime that has
      // them may carry one, so the carrier is chosen from those.
      const a = isRefAction(action)
        ? refsAvailability(trackFactsOf(s), ws, s.activeKey)
        : isHistoryAction(action)
          ? historyAvailability(trackFactsOf(s), ws, s.activeKey)
          : trackAvailability(trackFactsOf(s), ws, s.activeKey);
      const refused = unavailable(a);
      if (refused !== null || a.kind !== 'ok' || ws === null) {
        return refused ?? { ok: false, reason: 'offline' };
      }
      // A runtime that echoes `request_id` gets one, and only the answer naming it
      // settles this action; an older one is matched by kind and workspace.
      const requestId = echoesTrackRequestId(s.sessions[a.key]) ? newTrackRequestId() : null;
      // A summary is a model call: it is waited for far longer than a lifecycle verb.
      const answer = awaitTrackAnswer(
        'action',
        ws,
        requestId,
        action === 'summarize_session' ? SUMMARIZE_WAIT_MS : undefined,
      );
      sendTo(a.key, {
        v: 1,
        t: 'track_action',
        action,
        ...(args?.trackId !== undefined ? { track_id: args.trackId } : {}),
        ...(args?.title !== undefined ? { title: args.title } : {}),
        ...(args?.sessionId !== undefined ? { session_id: args.sessionId } : {}),
        ...(args?.force !== undefined ? { force: args.force } : {}),
        ...(args?.path !== undefined ? { path: args.path } : {}),
        ...(requestId !== null ? { request_id: requestId } : {}),
      });
      const result = await answer;
      // The answer carries the Track it changed; the whole list is asked for again
      // so a lifecycle change can never leave the rail's groups a step behind.
      if (result.ok) get().requestTracks();
      return result;
    },

    async bindSessionTrack(key, trackId) {
      const bucket = get().sessions[key];
      if (!bucket) return { ok: false, reason: 'offline' };
      const protocol = bucket.session?.protocol ?? 0;
      if (protocol > 0 && protocol < 24) return { ok: false, reason: 'old' };
      if (!bucket.ready) return { ok: false, reason: 'offline' };
      const requestId = echoesTrackRequestId(bucket) ? newTrackRequestId() : null;
      const answer = awaitTrackAnswer('bind', key, requestId);
      // `track` is always on the message: `null` is "move out", and the runtime
      // refuses a bind without the key rather than reading it as a move out.
      sendTo(key, {
        v: 1,
        t: 'track_bind',
        track: trackId,
        ...(requestId !== null ? { request_id: requestId } : {}),
      });
      const result = await answer;
      if (result.ok) rememberTrack(trackWsOfBucket(bucket), trackId);
      return result;
    },

    async moveSessionToTrack(sessionId, trackId) {
      const find = () =>
        get().order.find((key) => get().sessions[key]?.sessionId === sessionId) ?? null;
      let key = find();
      if (key === null) {
        // A saved session has no runtime to bind through, so it is opened first:
        // the binding is the session's own metadata and only its owner writes it.
        await get().openSession(sessionId);
        key = get().activeKey;
        if (key === null) return { ok: false, reason: 'offline' };
        const outcome = await waitForReady(ctx, key);
        if (outcome !== 'ready') return { ok: false, reason: outcome === 'timeout' ? 'timeout' : 'offline' };
      }
      return get().bindSessionTrack(key, trackId);
    },

    openTrack(id, file = null) {
      // Remember whether the Tracks board is where the person came from, so the
      // view's back arrow returns there instead of to the conversation.
      const fromBoard = get().board === 'tracks' || (get().board === 'track' && get().trackOpen?.fromBoard === true);
      set({ trackOpen: { id, file, fromBoard } });
      get().setBoard('track');
      get().requestTracks(id);
    },

    setTrackDialog(dialog) {
      set({ trackDialog: dialog });
    },

    setTrackGroup(mode) {
      set({ trackGroup: mode });
      persistPrefs(get());
    },

    toggleTrackFold(key, defaultFolded = key === 'archived') {
      const folds = get().trackFolds;
      // Absent means the group's default (archived groups start folded), so the
      // stored value is always an explicit choice.
      const current = folds[key] ?? defaultFolded;
      set({ trackFolds: { ...folds, [key]: !current } });
      persistPrefs(get());
    },

    async newSession(track) {
      const s = get();
      const ws = activeTrackWs(s);
      // `undefined` is "ask the default rule"; `null` is "no Track"; an id is a
      // Track. Both explicit answers become the workspace's last choice.
      const chosen = track === undefined ? selectDefaultTrackId(s) : track;
      const id = typeof chosen === 'string' && chosen !== '' ? chosen : null;
      if (track !== undefined) rememberTrack(ws, id);
      await get().openSession(null, undefined, id === null ? undefined : { track: id });
    },
  };
}
