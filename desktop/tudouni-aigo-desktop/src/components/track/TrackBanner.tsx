import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { TriangleAlert } from 'lucide-react';
import { activeRuntime, useApp } from '@/state/store';
import { selectWorkspaceTracks } from '@/state/selectors/tracks';
import { effectiveSessionTrack } from '@/state/trackLanding';
import { useT } from '@/i18n/useT';
import { describeTrackFailure } from './useTracks';

/**
 * Under the session bar when the session's Track is archived or gone: the
 * conversation keeps working, it just no longer gets that Track's context, and
 * the two ways out (reopen the Track, or move the session out of it) are here.
 */
export function TrackArchivedBanner() {
  const t = useT();
  const key = useApp((s) => s.activeKey);
  // Shallow: `effectiveSessionTrack` allocates (see `useSessionTrack`).
  const track = useApp(
    useShallow((s) => {
      const rt = activeRuntime(s);
      return rt === null ? null : effectiveSessionTrack(rt.track, selectWorkspaceTracks(s));
    }),
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (key === null || track === null) return null;
  if (track.status !== 'archived' && track.status !== 'missing' && track.status !== 'broken') return null;
  const missing = track.status === 'missing';
  const broken = track.status === 'broken';

  async function run(work: () => Promise<{ ok: boolean } & Record<string, unknown>>) {
    setBusy(true);
    setProblem(null);
    const result = await work();
    setBusy(false);
    if (!result.ok) {
      setProblem(describeTrackFailure(t, result as never));
    }
  }

  return (
    <div className="trk-session-banner" role="status">
      <div className="trk-session-banner-row">
        <TriangleAlert size={13} aria-hidden />
        <span className="trk-session-banner-text">
          {missing
            ? t('sb.track.missingBanner')
            : broken
              ? t('sb.track.brokenBanner')
              : t('sb.track.archivedBanner', { name: track.title })}
        </span>
        {!missing && !broken ? (
          <button
            type="button"
            className="btn btn-secondary btn-compact"
            disabled={busy}
            onClick={() => void run(() => useApp.getState().trackAction('reopen', { trackId: track.id }))}
          >
            {t('sb.track.reopen')}
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn-ghost btn-compact"
          disabled={busy}
          onClick={() => void run(() => useApp.getState().bindSessionTrack(key, null))}
        >
          {t('sb.track.moveOut')}
        </button>
      </div>
      {problem !== null ? <div className="trk-session-banner-problem">{t('sb.track.failed', { reason: problem })}</div> : null}
    </div>
  );
}
