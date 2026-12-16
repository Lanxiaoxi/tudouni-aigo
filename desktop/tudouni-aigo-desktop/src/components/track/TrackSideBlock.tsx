import { useEffect, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { activeRuntime, useApp } from '@/state/store';
import { selectTrackAvail, selectWorkspaceTracks } from '@/state/selectors/tracks';
import { effectiveSessionTrack } from '@/state/trackLanding';
import { useT } from '@/i18n/useT';
import { formatRelative, formatTokensCompact } from '@/utils/format';
import { recentFiles } from '@/track/model';
import { trackStatusKey, TrackStatusDot } from './parts';

/** What the right rail's Track block needs to decide whether it exists. */
export function useSessionTrack() {
  // `effectiveSessionTrack` allocates whenever the list knows the Track, so the
  // subscription compares shallowly; by identity it would re-render for ever
  // (React #185) as soon as the session joins a listed Track.
  return useApp(
    useShallow((s) => {
      const rt = activeRuntime(s);
      return rt === null ? null : effectiveSessionTrack(rt.track, selectWorkspaceTracks(s));
    }),
  );
}

/**
 * The right rail's Track block: name, status, budget, the context files as quick
 * doors, a few recently changed files, and the way into the Track view. Drawn
 * only for a session that belongs to a Track — there is nothing to say otherwise.
 */
export function TrackSideBody() {
  const t = useT();
  const track = useSessionTrack();
  const tracks = useApp(selectWorkspaceTracks);
  const avail = useApp(selectTrackAvail);
  const requestTracks = useApp((s) => s.requestTracks);
  const openTrack = useApp((s) => s.openTrack);
  const id = track?.id ?? '';
  const detail = tracks.details[id];
  // The detail is what carries the file lists; ask once per Track and carrier.
  useEffect(() => {
    if (id !== '' && avail === 'ok' && detail === undefined) requestTracks(id);
  }, [id, avail, detail, requestTracks]);
  const recent = useMemo(
    () => (detail ? recentFiles(detail.context_files, detail.resource_files, 3) : []),
    [detail],
  );
  if (track === null) return null;
  const status = track.status;
  return (
    <div className="trk-side-block">
      <button type="button" className="trk-side-name" onClick={() => openTrack(track.id)} title={track.title}>
        <TrackStatusDot status={status} />
        <span className="trk-title-text">{track.title || t('track.untitled')}</span>
        <span className={`trk-status is-${status}`}>{t(trackStatusKey(status))}</span>
      </button>
      {detail ? (
        <div className={`trk-faint${detail.budget.over ? ' trk-over' : ''}`}>
          {t('track.meta.budget', { used: formatTokensCompact(detail.budget.used), limit: formatTokensCompact(detail.budget.limit) })}
        </div>
      ) : null}
      <div className="trk-side-sub">{t('sb.track.block.ctx')}</div>
      {detail === undefined || detail.context_files.length === 0 ? (
        <div className="trk-faint">{t('sb.track.block.noCtx')}</div>
      ) : (
        <ul className="trk-list">
          {detail.context_files.slice(0, 6).map((file) => (
            <li key={file.path}>
              <button type="button" className="trk-link" onClick={() => openTrack(track.id, file.path)}>
                <span className="trk-link-text">{file.path.replace(/^context\//, '')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {recent.length > 0 ? (
        <>
          <div className="trk-side-sub">{t('sb.track.block.recent')}</div>
          <ul className="trk-list">
            {recent.map((file) => (
              <li key={file.path}>
                <button type="button" className="trk-link" onClick={() => openTrack(track.id, file.path)}>
                  <span className="trk-link-text">{file.path}</span>
                  <span className="trk-faint">{formatRelative(file.mtimeMs)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <button type="button" className="btn btn-secondary btn-compact" onClick={() => openTrack(track.id)}>
        {t('sb.track.block.open')}
      </button>
    </div>
  );
}
