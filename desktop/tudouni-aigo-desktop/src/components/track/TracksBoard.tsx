import { useMemo, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { useApp } from '@/state/store';
import { selectTrackAvail } from '@/state/selectors/tracks';
import { useT } from '@/i18n/useT';
import type { TKey } from '@/i18n';
import { EmptyState } from '@/components/ui/kit';
import { formatRelative, formatTokensCompact } from '@/utils/format';
import type { TrackSummary } from '@/protocol/types';
import { activityOf } from '@/track/model';
import { useMemberCounts, useWorkspaceTracks } from './useTracks';
import { TrackStatusDot, trackStatusKey } from './parts';
import { trackLifecycleItems, useAnchoredMenu } from './RailTracks';

/**
 * Every Track of the workspace, in three sections: active, paused, archived.
 * It is the management door (search, create, open); the rail's groups are the
 * daily one.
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

      <div className="trk-body scroll-fade">
        {total === 0 ? (
          <EmptyState title={t('track.board.empty.title')} hint={t('track.board.empty.hint')} />
        ) : shown === 0 ? (
          <div className="trk-faint trk-pad">{t('track.board.noMatch')}</div>
        ) : (
          <>
            <BoardSection title={t('track.board.section.active')} items={sections.active} counts={counts} onOpen={openTrack} onMenu={onMenu} />
            <BoardSection title={t('track.board.section.paused')} items={sections.paused} counts={counts} onOpen={openTrack} onMenu={onMenu} />
            <BoardSection title={t('track.board.section.archived')} items={sections.archived} counts={counts} onOpen={openTrack} onMenu={onMenu} />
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
    </section>
  );
}

function BoardSection({
  title,
  items,
  counts,
  onOpen,
  onMenu,
}: {
  title: string;
  items: TrackSummary[];
  counts: Map<string, number>;
  onOpen: (id: string) => void;
  onMenu: (e: React.MouseEvent, item: TrackSummary) => void;
}) {
  const t = useT();
  if (items.length === 0) return null;
  return (
    <div className="trk-section">
      <div className="trk-section-head">
        {title}
        <span className="trk-count">{items.length}</span>
      </div>
      <div className="trk-cards">
        {items.map((item) => (
          <button key={item.id} type="button" className="trk-card-item" onClick={() => onOpen(item.id)} onContextMenu={(e) => onMenu(e, item)}>
            <span className="trk-card-name">
              <TrackStatusDot status={item.status} />
              <span className="trk-title-text">{item.title || t('track.untitled')}</span>
              <span className={`trk-status is-${item.status}`}>{t(trackStatusKey(item.status) as TKey)}</span>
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
