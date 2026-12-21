import { useEffect, useMemo } from 'react';
import { savedSessionsKey } from '@/state/savedSessionsKey';
import { useApp, selectSavedSessionsOf } from '@/state/store';
import { selectTrackAvail, selectWorkspaceTracks } from '@/state/selectors/tracks';
import { activeTrackWs } from '@/state/trackLanding';
import type { TrackResult } from '@/state/tracksState';
import { memberCounts } from '@/track/model';
import type { VmSessionListItem } from '@/runtime/adapt';
import type { Translate } from '@/i18n';
import { activeWorkspaceIdOf, useWorkspaceConnection, workspaceHosts, activeHostTarget } from '@/workspaceHost';

/** The Tracks of the workspace on screen, asked for once per workspace/carrier. */
export function useWorkspaceTracks(): ReturnType<typeof selectWorkspaceTracks> {
  const tracks = useApp(selectWorkspaceTracks);
  const avail = useApp(selectTrackAvail);
  const ws = useApp(activeTrackWs);
  const requestTracks = useApp((s) => s.requestTracks);
  useEffect(() => {
    if (avail === 'ok' && !tracks.loaded) requestTracks();
    // `ws` re-asks when the screen moves to another workspace.
  }, [avail, tracks.loaded, ws, requestTracks]);
  return tracks;
}

/**
 * The saved rows of the workspace on screen, with each row's Track taken from the
 * **live** session when this window has one open: its binding is the runtime's
 * latest answer, and the saved file may not have caught up with a bind yet.
 */
export function useTrackedRows(): VmSessionListItem[] {
  const saved = useApp((s) => selectSavedSessionsOf(s, s.activeKey));
  const liveKey = useApp((s) => {
    const ws = activeTrackWs(s);
    const parts: string[] = [];
    for (const key of s.order) {
      const b = s.sessions[key];
      if (!b || b.sessionId === null || b.sessionId === '') continue;
      const own = b.session?.workspace ?? b.workspace;
      if (ws !== null && savedSessionsKey(own, b.remoteWorkspaceId) !== ws) continue;
      parts.push(`${b.sessionId}\u0000${b.track?.id ?? ''}`);
    }
    return parts.join('\u0001');
  });
  return useMemo(() => {
    if (liveKey === '') return saved.active;
    const live = new Map<string, string | null>();
    for (const part of liveKey.split('\u0001')) {
      const [sessionId, trackId] = part.split('\u0000');
      live.set(sessionId, trackId === '' ? null : trackId);
    }
    return saved.active.map((row) =>
      live.has(row.id) && live.get(row.id) !== row.trackId ? { ...row, trackId: live.get(row.id) ?? null } : row,
    );
  }, [saved.active, liveKey]);
}

/** Sessions per Track. */
export function useMemberCounts(): Map<string, number> {
  const rows = useTrackedRows();
  return useMemo(() => memberCounts(rows, []), [rows]);
}

/** A sentence for a failed Track act. */
export function describeTrackFailure(t: Translate, result: Extract<TrackResult, { ok: false }>): string {
  switch (result.reason) {
    case 'offline':
      return t('track.error.offline');
    case 'old':
      return t('track.error.old');
    case 'timeout':
      return t('track.error.timeout');
    default:
      // The codes protocol 27 added each have a sentence of their own (`edited`
      // is not here: it is a question, answered by a dialog, not a sentence).
      switch (result.code) {
        case 'busy':
          return t('track.history.busy');
        case 'not_member':
          return t('track.history.err.not_member');
        case 'empty':
          return t('track.history.err.empty');
        case 'no_model':
          return t('track.history.err.no_model');
        case 'model':
          return t('track.history.err.model', { message: result.message ?? '' });
        default:
          return t('track.error.refused', { message: result.message ?? result.code ?? '' });
      }
  }
}

/**
 * The workspace host of the workspace on screen, for the Track view's file work.
 * Starts it on first use (the same lazy start the Dock performs) and reports
 * whether it can write: a host that predates `file_write` leaves the view
 * read-only rather than failing on every save.
 */
export function useTrackHost() {
  const workspaceId = useApp(activeWorkspaceIdOf);
  const connection = useWorkspaceConnection(workspaceId);
  useEffect(() => {
    if (workspaceId === null) return;
    const target = activeHostTarget(useApp.getState());
    if (target === null) return;
    const client = workspaceHosts.clientFor(target);
    if (client.connection.state === 'idle') void client.connect().catch(() => undefined);
  }, [workspaceId]);
  const ready = connection.state === 'ready';
  return {
    workspaceId,
    client: ready && workspaceId !== null ? workspaceHosts.get(workspaceId) : undefined,
    canWrite: ready && connection.capabilities?.file_write === true,
    state: connection.state,
  };
}
