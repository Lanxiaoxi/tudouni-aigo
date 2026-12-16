import { useState } from 'react';
import { ChevronDown, Layers, Plus } from 'lucide-react';
import type { MenuItem } from '@/components/dock/ContextMenu';
import { Tip } from '@/components/ui/kit';
import { activeRuntime, useApp } from '@/state/store';
import { selectTrackAvail, selectWorkspaceTracks } from '@/state/selectors/tracks';
import { effectiveSessionTrack } from '@/state/trackLanding';
import { useT } from '@/i18n/useT';
import { describeTrackFailure } from './useTracks';
import { useAnchoredMenu } from './RailTracks';
import { TrackStatusDot } from './parts';

/**
 * The session bar's Track tag. Press the name to open the Track view; the caret
 * moves the session to another Track or out. A session in no Track gets a quiet
 * "+ Track" instead. Hidden on a runtime that predates Track: a control whose
 * message would be dropped silently is worse than none.
 */
export function SessionTrackTag() {
  const t = useT();
  const key = useApp((s) => s.activeKey);
  const avail = useApp(selectTrackAvail);
  const tracks = useApp(selectWorkspaceTracks);
  const track = useApp((s) => {
    const rt = activeRuntime(s);
    return rt === null ? null : effectiveSessionTrack(rt.track, selectWorkspaceTracks(s));
  });
  const ready = useApp((s) => activeRuntime(s)?.ready ?? false);
  const menu = useAnchoredMenu(t('sb.track.change'));
  const [problem, setProblem] = useState<string | null>(null);
  if (key === null || !ready || avail === 'old') return null;
  if (avail !== 'ok' && track === null) return null;

  const move = (id: string | null) => {
    setProblem(null);
    void useApp.getState().bindSessionTrack(key, id).then((result) => {
      if (!result.ok) setProblem(t('sb.track.failed', { reason: describeTrackFailure(t, result) }));
    });
  };

  function openMenu(anchor: HTMLElement) {
    const items: MenuItem[] = tracks.list
      .filter((item) => item.broken === '' && item.status !== 'archived' && item.id !== track?.id)
      .map((item) => ({
        id: `mv:${item.id}`,
        label: t('sb.track.moveTo', { name: item.title }),
        icon: <Layers size={13} />,
        title: t('sb.track.moveHint'),
        onSelect: () => move(item.id),
      }));
    items.push({
      id: 'new',
      label: t('sb.track.newTrack'),
      icon: <Plus size={13} />,
      separatorBefore: items.length > 0,
      onSelect: () => useApp.getState().setTrackDialog({ kind: 'create', moveSessionId: useApp.getState().sessions[key as string]?.sessionId ?? undefined }),
    });
    if (track !== null) {
      items.push({ id: 'out', label: t('sb.track.moveOut'), title: t('sb.track.moveHint'), onSelect: () => move(null) });
    }
    menu.open(anchor, items);
  }

  if (track === null) {
    return (
      <>
        <Tip label={t('sb.track.addHint')}>
          <button
            type="button"
            className="sb-track-add"
            aria-haspopup="menu"
            disabled={avail !== 'ok'}
            onClick={(e) => openMenu(e.currentTarget)}
          >
            <Plus size={11} aria-hidden />
            {t('sb.track.add')}
          </button>
        </Tip>
        {menu.node}
      </>
    );
  }

  const missing = track.status === 'missing';
  return (
    <span className={`sb-track is-${track.status}`} title={problem ?? undefined}>
      <Tip label={t('sb.track.open', { name: track.title })}>
        <button
          type="button"
          className="sb-track-name"
          disabled={missing}
          onClick={() => useApp.getState().openTrack(track.id)}
        >
          <TrackStatusDot status={track.status} />
          <span className="sb-track-text">{track.title || t('track.untitled')}</span>
        </button>
      </Tip>
      <button
        type="button"
        className="sb-track-caret"
        aria-label={t('sb.track.change')}
        aria-haspopup="menu"
        disabled={avail !== 'ok'}
        onClick={(e) => openMenu(e.currentTarget)}
      >
        <ChevronDown size={11} />
      </button>
      {menu.node}
    </span>
  );
}
