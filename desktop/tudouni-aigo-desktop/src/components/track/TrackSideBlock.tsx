import { useEffect, useMemo } from 'react';
import type { TrackStatus } from '@/protocol/types';
import { useShallow } from 'zustand/react/shallow';
import { activeRuntime, useApp } from '@/state/store';
import { selectTrackAvail, selectWorkspaceTracks } from '@/state/selectors/tracks';
import { effectiveSessionTrack } from '@/state/trackLanding';
import { useT } from '@/i18n/useT';
import { formatRelative, formatTokensCompact } from '@/utils/format';
import { useState } from 'react';
import { FileText, LoaderCircle } from 'lucide-react';
import { handoffGate, recentFiles } from '@/track/model';
import { summarizeSession } from '@/track/summarize';
import { trackStatusKey, TrackStatusDot } from './parts';
import { describeTrackFailure } from './useTracks';
import { Tip } from '@/components/ui/kit';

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
 * "Generate handoff summary" for the session on screen: the same act as the
 * Track view's per-row button, aimed at this session (protocol 27). The request
 * goes through a live runtime of the workspace that speaks 27 (this session's own
 * when it does), and the summary is written by that runtime's model.
 *
 * Greyed, with the reason as the tooltip, when the session is not in a Track that
 * takes writes, has not started, or has no live runtime that can do it. An
 * `edited` answer asks before overwriting; `busy` is said once and not retried.
 */
function HandoffButton({ trackId, trackStatus }: { trackId: string; trackStatus: TrackStatus | 'missing' | 'broken' }) {
  const t = useT();
  const sessionId = useApp((s) => activeRuntime(s)?.sessionId ?? null);
  const ready = useApp((s) => activeRuntime(s)?.ready === true);
  const protocol = useApp((s) => activeRuntime(s)?.session?.protocol ?? 0);
  const [running, setRunning] = useState(false);
  const [note, setNote] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [askOverwrite, setAskOverwrite] = useState(false);
  const gate = handoffGate({ trackId, trackStatus, sessionId, ready, protocol });

  async function run(force: boolean) {
    if (!gate.ok || sessionId === null || running) return;
    setRunning(true);
    setNote(null);
    const outcome = await summarizeSession(
      (action, args) => useApp.getState().trackAction(action, args),
      trackId,
      sessionId,
      force,
    );
    setRunning(false);
    if (outcome.kind === 'ok') setNote({ tone: 'info', text: t('track.history.saved') });
    else if (outcome.kind === 'edited') setAskOverwrite(true);
    else if (outcome.kind === 'busy') setNote({ tone: 'error', text: t('track.history.busy') });
    else setNote({ tone: 'error', text: describeTrackFailure(t, outcome.result) });
  }

  const reason = gate.ok ? t('sb.track.handoffHint') : t(`sb.track.handoff.${gate.why}` as const);
  return (
    <>
      <Tip label={reason}>
        <button
          type="button"
          className="btn btn-secondary btn-compact"
          disabled={!gate.ok || running}
          aria-label={t('sb.track.handoff')}
          onClick={() => void run(false)}
        >
          {running ? <LoaderCircle size={12} className="sb-spinner" aria-hidden /> : <FileText size={12} aria-hidden />}
          {running ? t('track.history.generating') : t('sb.track.handoff')}
        </button>
      </Tip>
      {note !== null ? (
        <div className={note.tone === 'error' ? 'trk-session-banner-problem' : 'trk-faint'} role={note.tone === 'error' ? 'alert' : 'status'}>
          {note.text}
        </div>
      ) : null}
      {askOverwrite ? (
        <div className="trk-session-banner-problem" role="alertdialog" aria-label={t('track.history.editedTitle')}>
          <div>{t('track.history.editedBody')}</div>
          <button
            type="button"
            className="btn btn-destructive btn-compact"
            onClick={() => {
              setAskOverwrite(false);
              void run(true);
            }}
          >
            {t('track.history.editedConfirm')}
          </button>
          <button type="button" className="btn btn-ghost btn-compact" onClick={() => setAskOverwrite(false)}>
            {t('common.cancel')}
          </button>
        </div>
      ) : null}
    </>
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
      <HandoffButton trackId={track.id} trackStatus={status} />
    </div>
  );
}
