import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Search } from 'lucide-react';
import { useApp } from '@/state/store';
import { selectTrackAvail } from '@/state/selectors/tracks';
import { useT } from '@/i18n/useT';
import type { TKey } from '@/i18n';
import { EmptyState } from '@/components/ui/kit';
import { formatRelative, formatTokensCompact } from '@/utils/format';
import type { TrackStatus, TrackSummary } from '@/protocol/types';
import { activityOf, trackDropFor } from '@/track/model';
import { describeTrackFailure, useMemberCounts, useWorkspaceTracks } from './useTracks';
import { TrackStatusDot } from './parts';
import { trackLifecycleItems, useAnchoredMenu } from './RailTracks';
import { useTrackDrag, type TrackDragState } from './useTrackDrag';

/** How long the sentence about a finished drop stays up. */
const NOTE_MS = 4000;

/**
 * Every Track of the workspace, in three lanes: active, paused, archived.
 * It is the management door (search, create, open); the rail's groups are the
 * daily one. A card can be carried to another lane, which runs the same
 * lifecycle action the card's right-click menu offers.
 */
export function TracksBoard() {
  const t = useT();
  const tracks = useWorkspaceTracks();
  const avail = useApp(selectTrackAvail);
  const counts = useMemberCounts();
  const openTrack = useApp((s) => s.openTrack);
  const [query, setQuery] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  // The cards' right-click menu: the same items as the rail's group head, so a
  // Track offers one menu wherever it is drawn.
  const menu = useAnchoredMenu(t('lb.track.menu'));
  const onMenu = (e: React.MouseEvent, item: TrackSummary) => {
    e.preventDefault();
    menu.openAt(e.clientX, e.clientY, trackLifecycleItems(t, item, avail === 'ok', setProblem));
  };

  const sections = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const usable = tracks.list.filter(
      (item) => needle === '' || item.title.toLowerCase().includes(needle) || item.id.includes(needle),
    );
    const sort = (list: TrackSummary[]) =>
      [...list].sort((a, b) => activityOf(b, []) - activityOf(a, []) || a.title.localeCompare(b.title));
    return {
      active: sort(usable.filter((item) => item.broken === '' && item.status === 'active')),
      paused: sort(usable.filter((item) => item.broken === '' && item.status === 'paused')),
      archived: sort(usable.filter((item) => item.broken === '' && item.status === 'archived')),
      broken: usable.filter((item) => item.broken !== ''),
    };
  }, [tracks.list, query]);
  const total = tracks.list.length;
  const shown = sections.active.length + sections.paused.length + sections.archived.length + sections.broken.length;

  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (note === null) return;
    const timer = window.setTimeout(() => setNote(null), NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [note]);

  /** Letting a card go over a lane: the same actions as the card's menu, never
   *  a verb of the gesture's own. Archiving asks first, like the menu does. */
  const applyDrop = useCallback(
    async (trackId: string, to: TrackStatus): Promise<void> => {
      const item = tracks.list.find((row) => row.id === trackId);
      if (item === undefined || item.broken !== '' || avail !== 'ok') return;
      const drop = trackDropFor(item.status, to);
      if (drop === null) return;
      setProblem(null);
      setNote(null);
      if (drop.kind === 'archive') {
        useApp.getState().setTrackDialog({ kind: 'archive', trackId });
        return;
      }
      for (const action of drop.actions) {
        const result = await useApp.getState().trackAction(action, { trackId });
        if (!result.ok) {
          setProblem(describeTrackFailure(t, result));
          return;
        }
      }
      setNote(t(`track.drop.announce.${drop.verb}` as TKey, { title: item.title || t('track.untitled') }));
    },
    [avail, t, tracks.list],
  );
  const { drag, lanesRef, onPointerDown, justDragged } = useTrackDrag(
    (trackId, to) => void applyDrop(trackId, to),
    avail === 'ok',
  );
  const laneProps = { counts, drag, onPointerDown, justDragged, onOpen: openTrack, onMenu };

  return (
    <section className="trk-board" aria-label={t('track.board.title')}>
      {/* No back arrow: the board is a toggle, opened and closed by its door in
          the session bar and the workbench row, like the session and ticket
          boards. */}
      <header className="trk-head">
        <div className="trk-head-main">
          <h2 className="trk-title">
            <span className="trk-title-text">{t('track.board.title')}</span>
            <span className="trk-count">{total}</span>
          </h2>
          <p className="trk-meta">{t('track.board.openHint')}</p>
        </div>
        <div className="trk-head-actions">
          <label className="trk-search">
            <Search size={12} aria-hidden />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('track.board.search')}
              aria-label={t('track.board.search')}
              spellCheck={false}
            />
          </label>
          {avail === 'ok' ? (
            <button
              type="button"
              className="btn btn-primary btn-compact"
              onClick={() => useApp.getState().setTrackDialog({ kind: 'create' })}
            >
              <Plus size={12} />
              {t('track.board.new')}
            </button>
          ) : null}
        </div>
      </header>

      {avail === 'old' ? <div className="trk-banner">{t('track.old.hint')}</div> : null}
      {avail === 'offline' ? <div className="trk-banner">{t('track.offline.hint')}</div> : null}
      {problem !== null ? (
        <div className="trk-banner is-warn" role="alert">
          {problem}
        </div>
      ) : null}

      {note !== null ? (
        <div className="trk-banner" role="status">
          {note}
        </div>
      ) : null}

      <div className="trk-body trk-lanes scroll-fade" ref={lanesRef}>
        {total === 0 ? (
          <EmptyState title={t('track.board.empty.title')} hint={t('track.board.empty.hint')} />
        ) : shown === 0 ? (
          <div className="trk-faint trk-pad">{t('track.board.noMatch')}</div>
        ) : (
          <>
            <BoardSection lane="active" title={t('track.board.section.active')} items={sections.active} {...laneProps} />
            <BoardSection lane="paused" title={t('track.board.section.paused')} items={sections.paused} {...laneProps} />
            <BoardSection lane="archived" title={t('track.board.section.archived')} items={sections.archived} {...laneProps} />
            {sections.broken.length > 0 ? (
              <div className="trk-section">
                <div className="trk-section-head">{t('track.status.broken')}</div>
                <div className="trk-cards">
                  {sections.broken.map((item) => (
                    <div key={item.id} className="trk-card-item is-broken">
                      <div className="trk-card-name trk-mono">{item.id}</div>
                      <div className="trk-faint">{t('track.view.broken', { reason: item.broken })}</div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
      {menu.node}
      {/* The card in flight, portalled to the body: the board's entrance animation
          would otherwise make a `position: fixed` child jump by its offset. */}
      {drag !== null
        ? createPortal(
            <div
              className="trk-drag-ghost"
              aria-hidden
              style={{ width: drag.width, transform: `translate3d(${drag.x + 12}px, ${drag.y + 10}px, 0)` }}
            >
              <span className="trk-drag-title">{drag.title}</span>
              <span className="trk-drag-hint">
                {(() => {
                  const over = drag.over === null ? null : trackDropFor(drag.status, drag.over);
                  return over === null ? t('track.drop.overNone') : t(`track.drop.verb.${over.verb}` as TKey);
                })()}
              </span>
            </div>,
            document.body,
          )
        : null}
    </section>
  );
}

function BoardSection({
  lane,
  title,
  items,
  counts,
  drag,
  onPointerDown,
  justDragged,
  onOpen,
  onMenu,
}: {
  lane: TrackStatus;
  title: string;
  items: TrackSummary[];
  counts: Map<string, number>;
  drag: TrackDragState | null;
  onPointerDown: (event: React.PointerEvent<HTMLElement>, card: { id: string; status: TrackStatus; title: string }) => void;
  justDragged: () => boolean;
  onOpen: (id: string) => void;
  onMenu: (e: React.MouseEvent, item: TrackSummary) => void;
}) {
  const t = useT();
  // The lane under the pointer lights up only when letting go there would do
  // something; every lane stays drawn (even empty) so there is somewhere to drop.
  const target = drag !== null && drag.over === lane && trackDropFor(drag.status, lane) !== null;
  return (
    <div className={`trk-section${target ? ' is-target' : ''}`} data-lane={lane}>
      <div className="trk-section-head">
        {title}
        <span className="trk-count">{items.length}</span>
      </div>
      <div className="trk-cards">
        {items.length === 0 ? <div className="trk-lane-empty trk-faint">{t('track.board.lane.empty')}</div> : null}
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`trk-card-item${drag?.trackId === item.id ? ' is-dragging' : ''}`}
            onPointerDown={(e) => onPointerDown(e, { id: item.id, status: item.status, title: item.title || t('track.untitled') })}
            onClick={() => {
              if (!justDragged()) onOpen(item.id);
            }}
            onContextMenu={(e) => onMenu(e, item)}
          >
            <span className="trk-card-name">
              <TrackStatusDot status={item.status} />
              <span className="trk-title-text">{item.title || t('track.untitled')}</span>
              {/* No status word: the section head above already says it. */}
            </span>
            <span className="trk-faint">
              {t('track.meta.sessions', { n: counts.get(item.id) ?? 0 })}
              {' · '}
              {t('track.board.card.files', { n: item.context_file_count })}
              {' · '}
              {formatTokensCompact(item.context_bytes)}B
            </span>
            <span className="trk-faint">{t('track.board.card.updated', { when: formatRelative(activityOf(item, [])) })}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
