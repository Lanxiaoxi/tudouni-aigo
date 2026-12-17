import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ChevronRight,
  Code,
  Eye,
  FilePlus,
  FolderPlus,
  MessageSquare,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ScrollText,
  TextCursorInput,
  Trash2,
  TriangleAlert,
  Upload,
} from 'lucide-react';
import { useApp } from '@/state/store';
import { selectTrackAvail } from '@/state/selectors/tracks';
import { useT } from '@/i18n/useT';
import type { TKey } from '@/i18n';
import { Tip } from '@/components/ui/kit';
import { Markdown } from '@/components/ui/Markdown';
import { TreeIcon } from '@/components/dock/explorer/fileIcon';
import { ExplorerEditor, type EditorHandle } from '@/components/dock/explorer/ExplorerEditor';
import { ExplorerEntryDialog, type EntryAction } from '@/components/dock/explorer/ExplorerEntryDialog';
import { detectEol, EDIT_MAX_BYTES } from '@/state/workspaceDock/editModel';
import { chooseAttachmentFiles, uploadToWorkspace } from '@/runtime/tauri';
import { formatBytes, formatRelative, formatTokensCompact, sessionDisplayName } from '@/utils/format';
import type { TrackDetail } from '@/protocol/types';
import {
  buildTrackTree,
  recentFiles,
  trackDirPath,
  type TrackSection,
  type TrackTreeNode,
} from '@/track/model';
import {
  createTrackEntry,
  deleteTrackFile,
  listTrackDirs,
  readTrackFile,
  renameTrackFile,
  saveTrackFile,
  type TrackFileClient,
  type TrackFileText,
} from '@/track/files';
import { describeTrackFailure, useMemberCounts, useTrackedRows, useTrackHost, useWorkspaceTracks } from './useTracks';
import { TrackStatusDot, trackStatusKey } from './parts';
import { useAnchoredMenu } from './RailTracks';
import { registerTrackDrop } from './trackDrop';
import type { MenuItem } from '@/components/dock/ContextMenu';

function codeOf(err: unknown): string | null {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : null;
}
function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * The Track view: one Track's files, budget, members and lifecycle, in the
 * conversation column.
 *
 * Lifecycle goes to the runtime (`track_action`); **files go to the workspace
 * host** (`fs_*`), because a person's edit to `context/` is an ordinary file
 * write and the runtime only reads those files when it assembles a turn. The
 * view therefore re-asks for the detail after every file act and when the window
 * regains focus: nothing broadcasts a write made by a shell or another window.
 */
export function TrackView() {
  const t = useT();
  const open = useApp((s) => s.trackOpen);
  const tracks = useWorkspaceTracks();
  const avail = useApp(selectTrackAvail);
  const requestTracks = useApp((s) => s.requestTracks);
  const setBoard = useApp((s) => s.setBoard);
  const host = useTrackHost();
  const rows = useTrackedRows();
  const counts = useMemberCounts();
  const id = open?.id ?? '';
  const summary = tracks.list.find((item) => item.id === id);
  const detail = tracks.details[id];
  const [selected, setSelected] = useState<string | null>(open?.file ?? null);
  const [showInjected, setShowInjected] = useState(false);
  const [note, setNote] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [entry, setEntry] = useState<EntryAction | null>(null);
  // A row's pencil opens the file in the editor (source mode), rather than
  // only selecting it: `editRev` remounts the pane so a second press on the
  // same Markdown file still lands in source mode.
  const [editTarget, setEditTarget] = useState<string | null>(null);
  const [editRev, setEditRev] = useState(0);
  // Picking a file hands the preview pane back from the injected text.
  const pickFile = (rel: string | null) => {
    setShowInjected(false);
    setSelected(rel);
  };
  const editFile = (rel: string) => {
    pickFile(rel);
    setEditTarget(rel);
    setEditRev((n) => n + 1);
  };
  const writable = avail === 'ok' && summary?.status !== 'archived';

  useEffect(() => {
    if (open?.file !== undefined && open.file !== null) setSelected(open.file);
  }, [open?.id, open?.file]);

  const refresh = useCallback(() => {
    if (id !== '') requestTracks(id);
  }, [id, requestTracks]);
  useEffect(() => {
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh, avail]);

  const members = useMemo(() => rows.filter((row) => row.trackId === id), [rows, id]);
  const recent = useMemo(
    () => (detail ? recentFiles(detail.context_files, detail.resource_files, 5) : []),
    [detail],
  );
  // Folders come from the host, not the runtime: the detail lists files only,
  // so an empty folder (just made, or emptied) would be invisible otherwise.
  // Re-listed whenever a fresh detail arrives, which every file act asks for.
  const [dirs, setDirs] = useState<string[]>([]);
  const dirClient = host.client;
  const root = detail?.root;
  useEffect(() => {
    if (dirClient === undefined || root === undefined) {
      setDirs([]);
      return;
    }
    let live = true;
    void listTrackDirs(dirClient, root).then((found) => {
      if (live) setDirs(found);
    });
    return () => {
      live = false;
    };
  }, [dirClient, root, detail]);
  const ctxTree = useMemo(() => buildTrackTree(detail?.context_files ?? [], 'context', dirs), [detail, dirs]);
  const resTree = useMemo(() => buildTrackTree(detail?.resource_files ?? [], 'files', dirs), [detail, dirs]);

  async function act(action: 'pause' | 'resume' | 'archive' | 'reopen' | 'delete') {
    if (action === 'archive' || action === 'delete') {
      useApp.getState().setTrackDialog({ kind: action, trackId: id });
      return;
    }
    setBusy(true);
    const result = await useApp.getState().trackAction(action, { trackId: id });
    setBusy(false);
    setNote(result.ok ? null : { tone: 'error', text: describeTrackFailure(t, result) });
  }

  // Back goes where the person came from: the Tracks board when the view was
  // opened from it, otherwise the conversation.
  function goBack() {
    if (open?.fromBoard === true) {
      setBoard('tracks');
      requestTracks();
    } else setBoard(null);
  }

  function startSession() {
    setBoard(null);
    void useApp.getState().newSession(id);
  }

  // Copy local files into a Track folder (`files`, `context`, or a folder below
  // one of them). The picker button and an OS drop both land here.
  async function uploadInto(dirRel: string, paths: string[]) {
    if (!detail || host.workspaceId === null || paths.length === 0) return;
    const dir = trackDirPath(detail.root, dirRel);
    if (dir === null) return;
    setNote({ tone: 'info', text: t('dock.explorer.transfer.uploading', { n: paths.length, dir: dirRel }) });
    try {
      const outcomes = await uploadToWorkspace(host.workspaceId, dir, paths);
      const landed = outcomes.filter((o) => o.file !== null).length;
      const failed = outcomes.find((o) => o.error !== null);
      setNote(
        failed !== undefined && landed < outcomes.length
          ? { tone: 'error', text: t('dock.explorer.transfer.uploadPartial', { ok: landed, total: outcomes.length, reason: failed.error ?? '' }) }
          : { tone: 'info', text: t('dock.explorer.transfer.uploaded', { n: landed, dir: dirRel }) },
      );
    } catch (err) {
      setNote({ tone: 'error', text: t('dock.explorer.transfer.uploadFailed', { reason: messageOf(err) }) });
    }
    refresh();
  }

  async function upload() {
    const picked = await chooseAttachmentFiles();
    await uploadInto('files', picked);
  }

  // OS drop onto either tree. Registered once per mount; the ref keeps the
  // handler reading the current detail / host without re-registering, which
  // would race a drop in flight.
  const canDrop = host.canWrite && writable && host.workspaceId !== null && detail !== undefined;
  const [dropDir, setDropDir] = useState<string | null>(null);
  const dropLive = useRef({ canDrop, uploadInto });
  dropLive.current = { canDrop, uploadInto };
  useEffect(
    () =>
      registerTrackDrop({
        hover(target) {
          const dir = target !== null && dropLive.current.canDrop ? target.dir : null;
          setDropDir((current) => (current === dir ? current : dir));
        },
        drop(target, paths) {
          setDropDir(null);
          if (dropLive.current.canDrop) void dropLive.current.uploadInto(target.dir, paths);
        },
      }),
    [],
  );

  async function submitEntry(action: EntryAction, name: string) {
    const client = host.client as TrackFileClient | undefined;
    if (!client || !detail) throw new Error('not connected');
    if (action.type === 'create') {
      const rel = await createTrackEntry(client, detail.root, action.dir, name, action.kind);
      if (action.kind === 'file') setSelected(rel);
    } else if (action.type === 'rename') {
      const next = await renameTrackFile(client, detail.root, action.path, name);
      if (selected === action.path) setSelected(next);
    } else {
      await deleteTrackFile(client, detail.root, action.path);
      if (selected !== null && (selected === action.path || selected.startsWith(`${action.path}/`))) setSelected(null);
    }
    setEntry(null);
    refresh();
  }

  if (open === null || avail === 'old') {
    return (
      <section className="trk-view">
        <TrackHead title={t('track.title')} onBack={goBack} />
        <div className="trk-empty">{t(avail === 'old' ? 'track.old.hint' : 'track.view.notFound')}</div>
      </section>
    );
  }

  if (summary === undefined) {
    return (
      <section className="trk-view">
        <TrackHead title={t('track.title')} onBack={goBack} />
        <div className="trk-empty">{tracks.loaded ? t('track.view.notFound') : t('track.view.loading')}</div>
      </section>
    );
  }

  if (summary.broken !== '') {
    return (
      <section className="trk-view">
        <TrackHead title={summary.id} onBack={goBack} />
        <div className="trk-empty">{t('track.view.broken', { reason: summary.broken })}</div>
      </section>
    );
  }

  const archived = summary.status === 'archived';
  const budget = detail?.budget;
  const canAct = avail === 'ok' && !busy;
  return (
    <section className="trk-view" aria-label={summary.title}>
      <header className="trk-head">
        <Tip label={t('track.view.back')}>
          <button type="button" className="trk-back" aria-label={t('track.view.back')} onClick={goBack}>
            <ArrowLeft size={14} />
          </button>
        </Tip>
        <div className="trk-head-main">
          <h2 className="trk-title">
            <TrackStatusDot status={summary.status} />
            <span className="trk-title-text">{summary.title || t('track.untitled')}</span>
            <span className={`trk-status is-${summary.status}`}>{t(trackStatusKey(summary.status))}</span>
          </h2>
          <p className="trk-meta">
            {t('track.meta.created', { date: new Date(summary.created_at_ms).toLocaleDateString() })}
            {' · '}
            {t('track.meta.sessions', { n: counts.get(id) ?? 0 })}
            {budget ? (
              <>
                {' · '}
                <span className={budget.over ? 'trk-over' : undefined}>
                  {t('track.meta.budget', { used: formatTokensCompact(budget.used), limit: formatTokensCompact(budget.limit) })}
                </span>
              </>
            ) : null}
          </p>
        </div>
        <div className="trk-head-actions">
          {!archived ? (
            <button type="button" className="btn btn-primary btn-compact" disabled={!canAct} onClick={startSession} title={t('track.act.newSessionHint')}>
              <Plus size={12} />
              {t('track.act.newSession')}
            </button>
          ) : null}
          {summary.status === 'active' ? (
            <button type="button" className="btn btn-secondary btn-compact" disabled={!canAct} onClick={() => void act('pause')}>
              <Pause size={12} />
              {t('track.act.pause')}
            </button>
          ) : null}
          {summary.status === 'paused' ? (
            <button type="button" className="btn btn-secondary btn-compact" disabled={!canAct} onClick={() => void act('resume')}>
              <Play size={12} />
              {t('track.act.resume')}
            </button>
          ) : null}
          {!archived ? (
            <button type="button" className="btn btn-secondary btn-compact" disabled={!canAct} onClick={() => void act('archive')}>
              <Archive size={12} />
              {t('track.act.archive')}
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-secondary btn-compact" disabled={!canAct} onClick={() => void act('reopen')}>
                <ArchiveRestore size={12} />
                {t('track.act.reopen')}
              </button>
              <button type="button" className="btn btn-destructive btn-compact" disabled={!canAct} onClick={() => void act('delete')}>
                <Trash2 size={12} />
                {t('track.act.delete')}
              </button>
            </>
          )}
          {/* Rename lives in the Track's own menu (the rail's group head and the
              board's cards, right-click or `…`), not here. */}
        </div>
      </header>

      {avail === 'offline' ? <div className="trk-banner">{t('track.offline.hint')}</div> : null}
      {archived ? <div className="trk-banner">{t('track.view.archivedNote')}</div> : null}
      {budget?.over ? (
        <div className="trk-banner is-warn">
          <TriangleAlert size={13} />
          {t('track.budget.over')}
        </div>
      ) : null}
      {tracks.error !== null ? (
        <div className="trk-banner is-warn">{t('track.error.refused', { message: tracks.error.message || tracks.error.code })}</div>
      ) : null}
      {host.state === 'ready' && !host.canWrite && !archived ? <div className="trk-banner">{t('track.file.noWrite')}</div> : null}
      {note !== null ? (
        <div className={`trk-banner${note.tone === 'error' ? ' is-warn' : ''}`} role={note.tone === 'error' ? 'alert' : 'status'}>
          {note.text}
        </div>
      ) : null}

      <div className="trk-body scroll-fade">
        <div className="trk-main">
          <TrackSectionTree
            title={t('track.ctx.title')}
            hint={t('track.ctx.hint')}
            empty={t('track.ctx.empty')}
            section="context"
            nodes={ctxTree}
            detail={detail}
            selected={selected}
            onSelect={pickFile}
            onEdit={editFile}
            canWrite={host.canWrite && writable}
            onEntry={setEntry}
            droppable={canDrop}
            dropDir={dropDir}
          />
          <TrackSectionTree
            title={t('track.res.title')}
            hint={t('track.res.hint')}
            empty={t('track.res.empty')}
            section="files"
            nodes={resTree}
            detail={detail}
            selected={selected}
            onSelect={pickFile}
            onEdit={editFile}
            canWrite={host.canWrite && writable}
            onEntry={setEntry}
            onUpload={writable ? () => void upload() : undefined}
            droppable={canDrop}
            dropDir={dropDir}
          />
          <div className="trk-preview">
            {/* The injected text borrows the preview pane rather than growing the
                side card: the side column is narrow and already holds three
                cards, while this pane is the wide one and is idle until a file
                is picked. Picking a file (tree or "Recently changed") hands the
                pane back, see `pickFile`. */}
            {showInjected ? (
              <div className="trk-pane">
                <div className="trk-pane-bar">
                  <span className="trk-pane-path">{t('track.injected.title')}</span>
                  <span className="grow" />
                  <Tip label={t('lb.refreshSessions')}>
                    <button type="button" className="lb-icon" aria-label={t('lb.refreshSessions')} onClick={refresh}>
                      <RefreshCw size={12} />
                    </button>
                  </Tip>
                  <button type="button" className="btn btn-ghost btn-compact" onClick={() => setShowInjected(false)}>
                    {t('track.injected.hide')}
                  </button>
                </div>
                <div className="trk-pane-body">
                  <pre className="trk-pre mono">
                    {detail?.injection_text !== undefined && detail.injection_text !== ''
                      ? detail.injection_text
                      : t('track.injected.empty')}
                  </pre>
                </div>
              </div>
            ) : selected !== null && detail !== undefined ? (
              <TrackFilePane
                key={`${detail.id}:${selected}:${editRev}`}
                detail={detail}
                rel={selected}
                startInSource={editRev > 0 && editTarget === selected}
                client={host.client as TrackFileClient | undefined}
                canWrite={host.canWrite && writable}
                onSaved={refresh}
              />
            ) : (
              <div className="trk-empty">{t('track.file.pick')}</div>
            )}
          </div>
        </div>

        <aside className="trk-side">
          {detail !== undefined && detail.problems.length > 0 ? (
            <div className="trk-card">
              <div className="trk-card-title">{t('track.problems.title')}</div>
              <ul className="trk-problems">
                {detail.problems.map((problem) => (
                  <li key={`${problem.path}:${problem.code}`}>
                    {problem.path !== '' ? <span className="trk-mono">{problem.path}</span> : null}
                    <span>
                      {(`track.problem.${problem.code}` as TKey) in tKeys
                        ? t(`track.problem.${problem.code}` as TKey)
                        : problem.message}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="trk-card">
            <div className="trk-card-title">
              {t('track.members.title')}
              <span className="trk-count">{members.length}</span>
            </div>
            {members.length === 0 ? (
              <div className="trk-faint">{t('track.members.empty')}</div>
            ) : (
              <ul className="trk-list">
                {members.map((row) => (
                  <li key={row.id}>
                    <button
                      type="button"
                      className="trk-link"
                      title={row.id}
                      onClick={() => {
                        setBoard(null);
                        void useApp.getState().openSession(row.id);
                      }}
                    >
                      <MessageSquare size={12} aria-hidden />
                      <span className="trk-link-text">{sessionDisplayName(row, t('lb.untitled'))}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="trk-card">
            <div className="trk-card-title">{t('track.recent.title')}</div>
            {recent.length === 0 ? (
              <div className="trk-faint">{t('track.recent.empty')}</div>
            ) : (
              <ul className="trk-list">
                {recent.map((file) => (
                  <li key={file.path}>
                    <button type="button" className="trk-link" onClick={() => pickFile(file.path)}>
                      <span className="trk-link-text">{file.path}</span>
                      <span className="trk-faint">{formatRelative(file.mtimeMs)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* The door to what is injected stays with the other facts about the
              Track; the text itself opens in the preview pane on the left. */}
          <div className="trk-card trk-injected-card">
            <div className="trk-injected-bar">
              <button
                type="button"
                className="btn btn-ghost btn-compact"
                aria-pressed={showInjected}
                onClick={() => setShowInjected((on) => !on)}
              >
                <ScrollText size={12} />
                {showInjected ? t('track.injected.hide') : t('track.injected.show')}
              </button>
              <Tip label={t('lb.refreshSessions')}>
                <button type="button" className="lb-icon" aria-label={t('lb.refreshSessions')} onClick={refresh}>
                  <RefreshCw size={12} />
                </button>
              </Tip>
            </div>
          </div>
        </aside>
      </div>

      <ExplorerEntryDialog
        key={entry === null ? 'none' : `${entry.type}:${'path' in entry ? entry.path : entry.dir}`}
        action={entry}
        onCancel={() => setEntry(null)}
        onSubmit={submitEntry}
      />
    </section>
  );
}

/** Keys known to exist for problem codes: a code from a newer runtime falls back
 *  to the runtime's own sentence. */
const tKeys: Record<string, true> = {
  'track.problem.not_text': true,
  'track.problem.too_large': true,
  'track.problem.too_many': true,
  'track.problem.over_budget': true,
  'track.problem.unreadable': true,
};

function TrackHead({ title, onBack }: { title: string; onBack: () => void }) {
  const t = useT();
  return (
    <header className="trk-head">
      <button type="button" className="trk-back" aria-label={t('track.view.back')} onClick={onBack}>
        <ArrowLeft size={14} />
      </button>
      <div className="trk-head-main">
        <h2 className="trk-title">
          <span className="trk-title-text">{title}</span>
        </h2>
      </div>
    </header>
  );
}

/* ============================================================
   File trees
   ============================================================ */

function TrackSectionTree({
  title,
  hint,
  empty,
  section,
  nodes,
  detail,
  selected,
  onSelect,
  onEdit,
  canWrite,
  onEntry,
  onUpload,
  droppable,
  dropDir,
}: {
  title: string;
  hint: string;
  empty: string;
  section: TrackSection;
  nodes: TrackTreeNode[];
  detail: TrackDetail | undefined;
  selected: string | null;
  onSelect: (rel: string) => void;
  /** Open a file straight in the editor (source mode). */
  onEdit: (rel: string) => void;
  canWrite: boolean;
  onEntry: (action: EntryAction) => void;
  onUpload?: () => void;
  /** Whether an OS drop may land in this tree (see `trackDrop.ts`). */
  droppable: boolean;
  /** The Track-relative folder an OS drag is over right now, if any. */
  dropDir: string | null;
}) {
  const t = useT();
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [armed, setArmed] = useState<string | null>(null);
  // Right-click on a row: Edit / Rename / Delete. Rename lives here now that
  // the row's pencil means "edit", as it does in every other file list.
  const menu = useAnchoredMenu(title);
  const rowMenu = (e: React.MouseEvent, node: TrackTreeNode) => {
    e.preventDefault();
    if (!canWrite) return;
    const isDir = node.kind === 'dir';
    const kind = isDir ? 'dir' : 'file';
    const items: MenuItem[] = [];
    if (!isDir) {
      items.push({ id: 'edit', label: t('track.file.edit'), icon: <Pencil size={13} />, onSelect: () => onEdit(node.path) });
    }
    items.push({
      id: 'rename',
      label: t('track.file.rename'),
      icon: <TextCursorInput size={13} />,
      onSelect: () => onEntry({ type: 'rename', path: node.path, kind }),
    });
    items.push({
      id: 'delete',
      label: t('track.file.delete'),
      icon: <Trash2 size={13} />,
      danger: true,
      separatorBefore: true,
      onSelect: () => onEntry({ type: 'delete', path: node.path, kind }),
    });
    menu.openAt(e.clientX, e.clientY, items);
  };
  const problems = useMemo(() => {
    const map = new Map<string, { injected: boolean; problem: string }>();
    for (const file of detail?.context_files ?? []) map.set(file.path, { injected: file.injected, problem: file.problem });
    return map;
  }, [detail]);

  const render = (list: TrackTreeNode[], depth: number): React.ReactNode =>
    list.map((node) => {
      const isDir = node.kind === 'dir';
      const open = !(folded[node.path] ?? false);
      const flag = !isDir && section === 'context' ? problems.get(node.path) : undefined;
      const unfit = flag !== undefined && !flag.injected;
      return (
        <div key={node.path}>
          <div
            className={`trk-row${selected === node.path ? ' is-selected' : ''}${isDir && dropDir === node.path ? ' is-drop-target' : ''}`}
            style={{ paddingLeft: 6 + depth * 14 }}
            data-track-path={node.path}
            data-track-kind={node.kind}
            onContextMenu={(e) => rowMenu(e, node)}
          >
            <button
              type="button"
              className="trk-row-main"
              aria-expanded={isDir ? open : undefined}
              onClick={() => (isDir ? setFolded((f) => ({ ...f, [node.path]: open })) : onSelect(node.path))}
            >
              {isDir ? <ChevronRight size={11} className={`caret${open ? ' caret-open' : ''}`} aria-hidden /> : <span className="trk-caret-gap" />}
              <TreeIcon name={node.name} isDir={isDir} expanded={open} />
              <span className="trk-row-name">{node.name}</span>
              {unfit ? (
                <span className="trk-flag" title={flag?.problem !== '' ? flag?.problem : undefined}>
                  {t('track.file.notInjected')}
                </span>
              ) : null}
              {!isDir ? <span className="trk-faint">{formatBytes(node.size)}</span> : null}
            </button>
            {canWrite ? (
              <span className="trk-row-actions">
                {!isDir ? (
                  <Tip label={t('track.file.edit')}>
                    <button
                      type="button"
                      className="lb-icon"
                      aria-label={t('track.file.edit')}
                      onClick={() => onEdit(node.path)}
                    >
                      <Pencil size={11} />
                    </button>
                  </Tip>
                ) : null}
                <button
                  type="button"
                  className={`lb-icon${armed === node.path ? ' is-armed' : ''}`}
                  aria-label={armed === node.path ? t('track.file.deleteConfirm') : t('track.file.delete')}
                  onMouseLeave={() => setArmed((a) => (a === node.path ? null : a))}
                  onClick={() => {
                    if (armed === node.path) {
                      setArmed(null);
                      onEntry({ type: 'delete', path: node.path, kind: isDir ? 'dir' : 'file' });
                    } else setArmed(node.path);
                  }}
                >
                  <Trash2 size={11} />
                </button>
              </span>
            ) : null}
          </div>
          {isDir && open ? render(node.children, depth + 1) : null}
        </div>
      );
    });

  return (
    <div
      className={`trk-tree${dropDir === section ? ' is-drop-root' : ''}`}
      data-track-drop={droppable ? section : undefined}
    >
      <div className="trk-tree-head">
        <div>
          <span className="trk-card-title">{title}</span>
          <span className="trk-faint"> · {hint}</span>
        </div>
        <div className="trk-tree-tools">
          {canWrite ? (
            <>
              <Tip label={t('track.file.newFile')}>
                <button type="button" className="lb-icon" aria-label={t('track.file.newFile')} onClick={() => onEntry({ type: 'create', kind: 'file', dir: section })}>
                  <FilePlus size={13} />
                </button>
              </Tip>
              <Tip label={t('track.file.newFolder')}>
                <button type="button" className="lb-icon" aria-label={t('track.file.newFolder')} onClick={() => onEntry({ type: 'create', kind: 'dir', dir: section })}>
                  <FolderPlus size={13} />
                </button>
              </Tip>
            </>
          ) : null}
          {canWrite && onUpload !== undefined ? (
            <Tip label={t('track.file.upload')}>
              <button type="button" className="lb-icon" aria-label={t('track.file.upload')} onClick={onUpload}>
                <Upload size={13} />
              </button>
            </Tip>
          ) : null}
        </div>
      </div>
      {nodes.length === 0 ? <div className="trk-faint trk-pad">{empty}</div> : render(nodes, 0)}
      {menu.node}
    </div>
  );
}

/* ============================================================
   One file: preview, source, save
   ============================================================ */

type Loaded =
  | { state: 'loading' }
  | { state: 'error'; code: string | null; message: string }
  | { state: 'ok'; file: TrackFileText };

function TrackFilePane({
  detail,
  rel,
  client,
  canWrite,
  onSaved,
  startInSource = false,
}: {
  detail: TrackDetail;
  rel: string;
  client: TrackFileClient | undefined;
  canWrite: boolean;
  onSaved: () => void;
  /** Opened by a row's Edit: Markdown starts in source mode, not rendered. */
  startInSource?: boolean;
}) {
  const t = useT();
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const isMd = /\.(md|markdown)$/i.test(rel);
  const [mode, setMode] = useState<'rendered' | 'source'>(isMd && !startInSource ? 'rendered' : 'source');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<'conflict' | 'failed' | 'saved' | null>(null);
  const [failure, setFailure] = useState('');
  const [rev, setRev] = useState(0);
  const handle = useRef<EditorHandle>(null);
  const draft = useRef<string | null>(null);
  const base = useRef<{ mtimeMs: number | null; size: number }>({ mtimeMs: null, size: 0 });

  useEffect(() => {
    if (!client) return;
    let live = true;
    setLoaded({ state: 'loading' });
    readTrackFile(client, detail.root, rel).then(
      (file) => {
        if (!live) return;
        if (file.kind === 'text') base.current = { mtimeMs: file.mtimeMs, size: file.size };
        setLoaded({ state: 'ok', file });
      },
      (err: unknown) => {
        if (live) setLoaded({ state: 'error', code: codeOf(err), message: messageOf(err) });
      },
    );
    return () => {
      live = false;
    };
  }, [client, detail.root, rel, rev]);

  if (!client) return <div className="trk-empty">{t('track.file.loading')}</div>;
  if (loaded.state === 'loading') return <div className="trk-empty">{t('track.file.loading')}</div>;
  if (loaded.state === 'error') {
    return (
      <div className="trk-empty">
        {loaded.code === 'not_found' ? t('track.file.gone') : t('track.file.failed', { reason: loaded.message })}
      </div>
    );
  }
  const file = loaded.file;
  if (file.kind === 'binary') return <div className="trk-empty">{t('track.file.binary')}</div>;
  if (file.kind === 'non_utf8') return <div className="trk-empty">{t('track.file.nonUtf8')}</div>;

  const editable = canWrite && !file.truncated && file.size <= EDIT_MAX_BYTES;
  const shownText = draft.current ?? file.text;

  async function save() {
    if (!editable || handle.current === null || saving) return;
    const h = handle.current;
    const doc = h.snapshot();
    const text = h.text(detectEol(file.kind === 'text' ? file.text : ''));
    setSaving(true);
    setNotice(null);
    try {
      const next = await saveTrackFile(client as TrackFileClient, detail.root, rel, text, base.current);
      base.current = next;
      h.markSaved(doc);
      setLoaded({ state: 'ok', file: { kind: 'text', text, size: next.size, mtimeMs: next.mtimeMs, truncated: false } });
      draft.current = null;
      setNotice('saved');
      onSaved();
    } catch (err) {
      if (codeOf(err) === 'conflict') setNotice('conflict');
      else {
        setFailure(messageOf(err));
        setNotice('failed');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="trk-pane">
      <div className="trk-pane-bar">
        <span className="trk-mono trk-pane-path" title={rel}>
          {rel}
        </span>
        {dirty ? <span className="trk-flag">{t('track.file.dirty')}</span> : null}
        {!editable ? <span className="trk-faint">{t('track.file.readOnly')}</span> : null}
        <span className="grow" />
        {isMd ? (
          <div className="trk-seg" role="group">
            <button type="button" className={mode === 'rendered' ? 'is-on' : ''} aria-pressed={mode === 'rendered'} onClick={() => setMode('rendered')}>
              <Eye size={12} />
              {t('track.file.rendered')}
            </button>
            <button type="button" className={mode === 'source' ? 'is-on' : ''} aria-pressed={mode === 'source'} onClick={() => setMode('source')}>
              <Code size={12} />
              {t('track.file.source')}
            </button>
          </div>
        ) : null}
        <Tip label={t('track.file.reload')}>
          <button
            type="button"
            className="lb-icon"
            aria-label={t('track.file.reload')}
            onClick={() => {
              draft.current = null;
              setDirty(false);
              setNotice(null);
              setRev((n) => n + 1);
            }}
          >
            <RefreshCw size={12} />
          </button>
        </Tip>
        {editable && mode === 'source' ? (
          <button type="button" className="btn btn-primary btn-compact" disabled={!dirty || saving} onClick={() => void save()}>
            {t('track.file.save')}
          </button>
        ) : null}
      </div>
      {file.truncated ? <div className="trk-banner">{t('track.file.truncated')}</div> : null}
      {notice === 'conflict' ? <div className="trk-banner is-warn" role="alert">{t('track.file.conflict')}</div> : null}
      {notice === 'failed' ? <div className="trk-banner is-warn" role="alert">{t('track.file.failed', { reason: failure })}</div> : null}
      {notice === 'saved' && !dirty ? <div className="trk-banner" role="status">{t('track.file.saved')}</div> : null}
      <div className="trk-pane-body">
        {mode === 'rendered' && isMd ? (
          <div className="trk-md">
            <Markdown text={shownText} />
          </div>
        ) : editable ? (
          <ExplorerEditor
            ref={handle}
            path={rel}
            initial={shownText}
            baseline={file.text}
            ariaLabel={rel}
            onDirtyChange={(value) => {
              setDirty(value);
              if (value) setNotice(null);
            }}
            onSave={() => void save()}
            onDispose={(text, wasDirty) => {
              draft.current = wasDirty ? text : null;
            }}
          />
        ) : (
          <pre className="trk-pre mono">{shownText}</pre>
        )}
      </div>
    </div>
  );
}
