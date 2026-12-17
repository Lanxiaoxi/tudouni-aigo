import { useState, type ReactNode } from 'react';
import { ChevronDown, Ellipsis, FolderOpen, Pause, Pencil, Play, Plus, Archive, ArchiveRestore, Trash2 } from 'lucide-react';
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

/** `ContextMenu` wants viewport coordinates; a button's menu opens just under it,
 *  a right-click's menu opens at the pointer (`openAt`). */
export function useAnchoredMenu(label: string): {
  open: (anchor: HTMLElement, items: MenuItem[]) => void;
  openAt: (x: number, y: number, items: MenuItem[]) => void;
  node: ReactNode;
} {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  return {
    open: (anchor, items) => {
      const box = anchor.getBoundingClientRect();
      setMenu({ x: box.left, y: box.bottom + 2, items });
    },
    openAt: (x, y, items) => setMenu({ x, y, items }),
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
  if (track.status !== 'archived') {
    // First after Open: starting a conversation is the most common thing a
    // person wants from a Track's menu. The board is put away first so the new
    // session lands in the column rather than under the Tracks view.
    items.push({
      id: 'newSession',
      label: t('track.act.newSessionHint'),
      icon: <Plus size={13} />,
      onSelect: () => {
        useApp.getState().setBoard(null);
        void useApp.getState().newSession(track.id);
      },
    });
  }
  items.push({
    separatorBefore: true,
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

  function openMenu(anchor: HTMLElement) {
    // The default is marked in the menu, not captioned under the button: the
    // caption was one more line in a crowded rail, and it answered the question
    // before anyone asked it. Here it sits beside the choices it is one of.
    const mark = t('lb.track.default');
    const items: MenuItem[] = [];
    for (const track of joinable) {
      items.push({
        id: `t:${track.id}`,
        label: track.status === 'paused' ? `${track.title} (${t('lb.track.paused')})` : track.title,
        icon: <TrackStatusDot status={track.status} />,
        onSelect: () => void useApp.getState().newSession(track.id),
        ...(track.id === defaultId ? { detail: mark } : {}),
      });
    }
    items.push({
      id: 'none',
      label: t('lb.track.noJoin'),
      onSelect: () => void useApp.getState().newSession(null),
      separatorBefore: joinable.length > 0,
      ...(defaultId === '' ? { detail: mark } : {}),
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
    <div
      className={`lb-trk-head is-${track.status}`}
      // The same menu as the `…` button, at the pointer: without this the
      // webview's own Back / Refresh / Print menu is what a right-click shows.
      onContextMenu={(e) => {
        e.preventDefault();
        if (disabled) return;
        menu.openAt(e.clientX, e.clientY, trackLifecycleItems(t, track, can, onProblem));
      }}
    >
      {/* The whole name area is the fold toggle (no separate caret). Opening
          the Track view is in the menu (right-click or `…`). */}
      <button
        type="button"
        className="lb-trk-name"
        title={t(folded ? 'lb.track.unfold' : 'lb.track.fold', { name })}
        aria-expanded={!folded}
        onClick={onToggle}
      >
        <TrackStatusDot status={track.status} />
        {/* No "paused" word: the status dot (a hollow ring) already says it. */}
        <span className="lb-trk-title">{name}</span>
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
      <button type="button" className="lb-trk-name" aria-expanded={!folded} onClick={onToggle}>
        <span className="lb-trk-title">{label}</span>
      </button>
      <span className="lb-trk-count">{count}</span>
    </div>
  );
}
