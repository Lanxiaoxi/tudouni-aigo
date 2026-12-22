/**
 * Track selectors. Every one returns a stored value, a shared constant or a
 * primitive, never a fresh object: zustand compares by identity and a selector
 * that allocates re-renders for ever without committing.
 */
import { defaultTrackFor, historyAvailability, refsAvailability, trackAvailability, type TrackRef } from '@/track/model';
import { activeRuntime } from '../appView';
import type { AppStore } from '../storeShape';
import { NO_TRACKS, type WorkspaceTracks } from '../tracksState';
import { activeTrackWs, effectiveSessionTrack, trackFactsOf } from '../trackLanding';

/** The Tracks of the workspace on screen. */
export function selectWorkspaceTracks(s: AppStore): WorkspaceTracks {
  // The detached dock window has no sessions: it shows the main window's list.
  if (s.dockTracks) return s.dockTracks.tracks;
  const ws = activeTrackWs(s);
  return ws === null ? NO_TRACKS : (s.tracks[ws] ?? NO_TRACKS);
}

/** `ok`: a live session can carry Track messages; `old`: the runtime here
 *  predates Track; `offline`: nothing live to ask. */
export function selectTrackAvail(s: AppStore): 'ok' | 'old' | 'offline' {
  if (s.dockTracks) return s.dockTracks.avail;
  return trackAvailability(trackFactsOf(s), activeTrackWs(s), s.activeKey).kind;
}

/** Like `selectTrackAvail`, for the session-history verbs (protocol 27): `old`
 *  when every live runtime here predates them. */
export function selectHistoryAvail(s: AppStore): 'ok' | 'old' | 'offline' {
  return historyAvailability(trackFactsOf(s), activeTrackWs(s), s.activeKey).kind;
}

/** Like `selectTrackAvail`, for the reference verbs (protocol 28). */
export function selectRefsAvail(s: AppStore): 'ok' | 'old' | 'offline' {
  return refsAvailability(trackFactsOf(s), activeTrackWs(s), s.activeKey).kind;
}

/** The key that would carry a Track message for the workspace on screen, or `''`. */
export function selectTrackCarrier(s: AppStore): string {
  const a = trackAvailability(trackFactsOf(s), activeTrackWs(s), s.activeKey);
  return a.kind === 'ok' ? a.key : '';
}

/** What the focused session says about its Track, status refreshed from the list. */
export function focusedTrackRef(s: AppStore): TrackRef | null {
  const bucket = activeRuntime(s);
  if (bucket === null || bucket.track === null) return null;
  const effective = effectiveSessionTrack(bucket.track, selectWorkspaceTracks(s));
  return effective === null ? null : { id: effective.id, status: effective.status };
}

/** The Track a new session joins by default (track.md 6.3), or `''`. */
export function selectDefaultTrackId(s: AppStore): string {
  if (selectTrackAvail(s) !== 'ok') return '';
  const ws = activeTrackWs(s);
  const tracks = selectWorkspaceTracks(s);
  if (!tracks.loaded) return '';
  const last = ws === null ? null : (s.trackLast[ws] ?? null);
  return defaultTrackFor(focusedTrackRef(s), tracks.list, last).id ?? '';
}
