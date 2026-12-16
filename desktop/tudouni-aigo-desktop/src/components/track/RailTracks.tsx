import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Ellipsis, FolderOpen, Pause, Pencil, Play, Plus, Archive, ArchiveRestore, Trash2 } from 'lucide-react';
import { ContextMenu, type MenuItem } from '@/components/dock/ContextMenu';
import { Tip } from '@/components/ui/kit';
import { useApp } from '@/state/store';
import { selectDefaultTrackId, selectTrackAvail } from '@/state/selectors/tracks';
import { useT } from '@/i18n/useT';
import type { Translate } from '@/i18n';
import type { TrackActionKind, TrackSummary } from '@/protocol/types';
import { describeTrackFailure, useWorkspaceTracks } from './useTracks';
import { TrackStatusDot } from './parts';

/* ============================================================
   A small menu anchored under a button
   ============================================================ */

/** `ContextMenu` wants viewport coordinates; a button's menu opens just under it. */
export function useAnchoredMenu(label: string): {
  open: (anchor: HTMLElement, items: MenuItem[]) => void;
  node: ReactNode;
} {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  return {
    open: (anchor, items) => {
      const box = anchor.getBoundingClientRect();
      setMenu({ x: box.left, y: box.bottom + 2, items });
    },
    node:
      menu === null ? null : (
        <ContextMenu x={menu.x} y={menu.y} label={label} items={menu.items} onClose={() => setMenu(null)} />
      ),
  };
}

/** The menu a Track's own row offers. `can` is false when no live runtime here
 *  speaks Track: the read-only entries stay, the lifecycle ones go. */
export function trackLifecycleItems(
  t: Translate,
  track: TrackSummary,
  can: boolean,
  onProblem: (sentence: string | null) => void,
): MenuItem[] {
  const run = async (action: TrackActionKind) => {
    onProblem(null);
    const result = await useApp.getState().trackAction(action, { trackId: track.id });
    if (!result.ok) onProblem(describeTrackFailure(t, result));
  };
  const items: MenuItem[] = [
    {
      id: 'open',
      label: t('track.act.open'),
      icon: <FolderOpen size={13} />,
      onSelect: () => useApp.getState().openTrack(track.id),
    },
  ];
  if (!can || track.broken !== '') return items;
  items.push({
    id: 'rename',
    label: t('track.act.rename'),
    icon: <Pencil size={13} />,
    onSelect: () => useApp.getState().setTrackDialog({ kind: 'rename', trackId: track.id }),
  });
  if (track.status === 'active') {
    items.push({ id: 'pause', label: t('track.act.pause'), icon: <Pause size={13} />, onSelect: () => void run('pause') });
  } else if (track.status === 'paused') {
    items.push({ id: 'resume', label: t('track.act.resume'), icon: <Play size={13} />, onSelect: () => void run('resume') });
  }
  if (track.status !== 'archived') {
    items.push({
      id: 'archive',
      label: t('track.act.archive'),
      icon: <Archive size={13} />,
      onSelect: () => useApp.getState().setTrackDialog({ kind: 'archive', trackId: track.id }),
    });
  } else {
    items.push({ id: 'reopen', label: t('track.act.reopen'), icon: <ArchiveRestore size={13} />, onSelect: () => void run('reopen') });
    items.push({
      id: 'delete',
      label: t('track.act.delete'),
      icon: <Trash2 size={13} />,
      danger: true,
      separatorBefore: true,
      onSelect: () => useApp.getState().setTrackDialog({ kind: 'delete', trackId: track.id }),
    });
  }
  return items;
}

/* ============================================================
   New session: a split button and the sentence under it
   ============================================================ */

/**
 * "New session" with a dropdown for the Track. The main press follows the
 * default rule (docs/design/track.md 6.3, `defaultTrackFor`); the sentence under
 * it says which Track that is, so nobody has to guess where the new
 * conversation's context comes from.
 */
export function NewSessionSplit({ disabled }: { disabled: boolean }) {
  const t = useT();
  const tracks = useWorkspaceTracks();
  const avail = useApp(selectTrackAvail);
  const defaultId = useApp(selectDefaultTrackId);
  const menu = useAnchoredMenu(t('lb.track.chooseForNew'));
  const joinable = tracks.list.filter((item) => item.broken === '' && (item.status === 'active' || item.status === 'paused'));
  const showSplit = avail === 'ok';
  const defaultTitle = tracks.list.find((item) => item.id === defaultId)?.title ?? '';

  function openMenu(anchor: HTMLElement) {
    const items: MenuItem[] = [];
    for (const track of joinable) {
      items.push({
        id: `t:${track.id}`,
        label: track.status === 'paused' ? `${track.title} (${t('lb.track.paused')})` : track.title,
        icon: <TrackStatusDot status={track.status} />,
        onSelect: () => void useApp.getState().newSession(track.id),
      });
    }
    items.push({
      id: 'none',
      label: t('lb.track.noJoin'),
      onSelect: () => void useApp.getState().newSession(null),
      separatorBefore: joinable.length > 0,
    });
    items.push({
      id: 'create',
      label: t('lb.track.newTrack'),
      icon: <Plus size={13} />,
      onSelect: () => useApp.getState().setTrackDialog({ kind: 'create', startSession: true }),
    });
    menu.open(anchor, items);
  }

  return (
    <>
      <div className={`lb-new-split${showSplit ? ' has-caret' : ''}`}>
        <Tip label={t('lb.newSessionHint')}>
          <button type="button" className="lb-new-btn" disabled={disabled} onClick={() => void useApp.getState().newSession()}>
            <Plus size={15} />
            {t('lb.newSession')}
          </button>
        </Tip>
        {showSplit ? (
          <button
            type="button"
            className="lb-new-btn lb-new-caret"
            aria-label={t('lb.track.chooseForNew')}
            aria-haspopup="menu"
            disabled={disabled}
            onClick={(e) => openMenu(e.currentTarget)}
          >
            <ChevronDown size={14} />
          </button>
        ) : null}
      </div>
      {showSplit && tracks.loaded && tracks.list.length > 0 ? (
        <div className="lb-new-will" title={defaultTitle !== '' ? defaultTitle : undefined}>
          {defaultId !== '' ? t('lb.track.willJoin', { name: defaultTitle }) : t('lb.track.noJoin')}
        </div>
      ) : null}
      {menu.node}
    </>
  );
}

/* ============================================================
   Group heads and tags
   ============================================================ */

export function TrackTag({ title }: { title: string }) {
  const t = useT();
  if (title === '') return null;
  return (
    <span className="lb-trk-tag" title={t('lb.track.tag', { name: title })}>
      {title}
    </span>
  );
}

export function TrackGroupHead({
  track,
  count,
  folded,
  onToggle,
  disabled,
  can,
  onProblem,
}: {
  track: TrackSummary;
  count: number;
  folded: boolean;
  onToggle: () => void;
  disabled: boolean;
  can: boolean;
  onProblem: (sentence: string | null) => void;
}) {
  const t = useT();
  const menu = useAnchoredMenu(t('lb.track.menu'));
  const name = track.title || t('track.untitled');
  return (
    <div className={`lb-trk-head is-${track.status}`}>
      <button
        type="button"
        className="lb-trk-fold"
        aria-expanded={!folded}
        aria-label={t(folded ? 'lb.track.unfold' : 'lb.track.fold', { name })}
        onClick={onToggle}
      >
        <ChevronRight size={12} className={`caret${folded ? '' : ' caret-open'}`} />
      </button>
      <button
        type="button"
        className="lb-trk-name"
        title={name}
        disabled={disabled}
        onClick={() => useApp.getState().openTrack(track.id)}
      >
        <TrackStatusDot status={track.status} />
        <span className="lb-trk-title">{name}</span>
        {track.status === 'paused' ? <span className="lb-trk-flag">{t('lb.track.paused')}</span> : null}
      </button>
      <span className="lb-trk-count">{count}</span>
      <span className="lb-trk-actions">
        {track.status !== 'archived' && can ? (
          <Tip label={t('lb.track.newIn', { name })}>
            <button
              type="button"
              className="lb-icon"
              aria-label={t('lb.track.newIn', { name })}
              disabled={disabled}
              onClick={() => void useApp.getState().newSession(track.id)}
            >
              <Plus size={12} />
            </button>
          </Tip>
        ) : null}
        <button
          type="button"
          className="lb-icon"
          aria-label={t('lb.track.menu')}
          aria-haspopup="menu"
          disabled={disabled}
          onClick={(e) => menu.open(e.currentTarget, trackLifecycleItems(t, track, can, onProblem))}
        >
          <Ellipsis size={12} />
        </button>
      </span>
      {menu.node}
    </div>
  );
}

/** A plain group head with no Track behind it ("not in a Track", "archived"). */
export function FixedGroupHead({
  label,
  count,
  folded,
  onToggle,
}: {
  label: string;
  count: number;
  folded: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="lb-trk-head is-fixed">
      <button type="button" className="lb-trk-fold" aria-expanded={!folded} aria-label={label} onClick={onToggle}>
        <ChevronRight size={12} className={`caret${folded ? '' : ' caret-open'}`} />
      </button>
      <button type="button" className="lb-trk-name" onClick={onToggle}>
        <span className="lb-trk-title">{label}</span>
      </button>
      <span className="lb-trk-count">{count}</span>
    </div>
  );
}
