import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import {
  ChevronDown,
  ChevronRight,
  CornerDownLeft,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FilePlus,
  FolderPlus,
  GitCompare,
  Layers,
  Paperclip,
  Pencil,
  RefreshCw,
  Trash2,
  Search,
  Terminal,
  X,
} from 'lucide-react';
import { useApp } from '@/state/store';
import { useT } from '@/i18n/useT';
import { Tip, EmptyState } from '@/components/ui/kit';
import {
  copyInWorkspace,
  downloadFromWorkspace,
  isHosted,
  openFilePath,
  revealLocalFile,
  uploadToWorkspace,
} from '@/runtime/tauri';
import { selectTrackAvail, selectWorkspaceTracks } from '@/state/selectors/tracks';
import { trackDirPath } from '@/track/model';
import { copyText } from '@/utils/clipboard';
import { useWorkspaceUi } from '@/state/workspaceDock/selectors';
import { ancestorsOf } from '@/state/workspaceDock/dataCache';
import {
  NO_DECOR,
  decorFromStatus,
  hasRepos,
  letterTone,
  pickDiffSource,
  statusEntries,
} from '@/state/workspaceDock/gitModel';
import {
  buildTreeRows,
  isPathVisible,
  terminalDirFor,
  treeKeyAction,
  wantedDirs,
  type EntryRow,
  type TreeRow,
} from '@/state/workspaceDock/treeModel';
import type { HostEntry } from '@/workspaceHost';
import type { DockModuleProps } from '../modules';
import { ContextMenu, type MenuItem } from '../ContextMenu';
import { useDataState, useGitWhenStale, useHostClient, useWorkspaceCache } from '../data';
import { attachWorkspaceFile, insertPathIntoComposer, requestTerminalAt } from '../dockActions';
import { isBool, usePersistedPref } from '../dockPrefs';
import { beginPathDrag, dragJustEnded } from './dragFile';
import { registerExplorerDrop, type ExplorerDropTarget } from './explorerDrop';
import { gitLetterLabel } from '../git/letters';
import { TreeIcon } from './fileIcon';
import { ExplorerEntryDialog, type EntryAction } from './ExplorerEntryDialog';
import { childPath, createDirFor, isSameOrUnder, parentOf, remapPath } from '@/state/workspaceDock/editModel';
import { dropDraftsUnder, moveDrafts, requestEdit } from '@/state/workspaceDock/editDrafts';

const SEARCH_DEBOUNCE_MS = 200;
const SEARCH_LIMIT = 200;
const INDENT_PX = 14;

interface MenuState {
  x: number;
  y: number;
  row: EntryRow;
}

/** How long a drag rests on a closed folder before it opens (VS Code's feel). */
const DROP_EXPAND_MS = 600;

/** The line under the tools that reports an upload or a download. */
type TransferNote =
  | { kind: 'busy'; text: string }
  | { kind: 'done'; text: string; reveal?: string }
  | { kind: 'error'; text: string };

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * The Explorer's left half: a lazy file tree, a name search and the row menu
 * (docs/design/workspace-dock.md 5.2, 5.4).
 *
 * Listings and the Git letters come from the workspace's shared data cache, so a
 * mode switch or a session switch inside the workspace reloads nothing, and an
 * event refreshes only the directories it touched.
 */
export function ExplorerNav({ workspace, capabilities, columns }: DockModuleProps) {
  const t = useT();
  const id = workspace.workspaceId;
  const ui = useWorkspaceUi(id);
  const client = useHostClient(id);
  const cache = useWorkspaceCache(id);
  const data = useDataState(cache);
  const toggleDir = useApp((s) => s.toggleWorkspaceDir);
  const openFile = useApp((s) => s.openWorkspaceFile);
  const moveFiles = useApp((s) => s.moveWorkspaceFiles);
  const removeFiles = useApp((s) => s.removeWorkspaceFiles);
  const setGitSelection = useApp((s) => s.setWorkspaceGitSelection);
  const setSearchPref = useApp((s) => s.setWorkspaceSearch);
  const setDockPane = useApp((s) => s.setDockPane);
  const setDockMode = useApp((s) => s.setDockMode);
  const dockPick = useApp((s) => s.dockPick);
  const finishDockPick = useApp((s) => s.finishDockPick);
  const cancelDockPick = useApp((s) => s.cancelDockPick);

  const [showHidden, setShowHidden] = usePersistedPref('explorer.showHidden', false, isBool);
  const [focused, setFocused] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  /* ---------------- new / rename / delete ---------------- */
  const canWrite = capabilities.fileWrite === true;
  const [entryAction, setEntryAction] = useState<EntryAction | null>(null);
  const entryKey = useRef(0);

  function openEntry(action: EntryAction) {
    entryKey.current += 1;
    setEntryAction(action);
  }

  /** Run the dialog's action against the host. Throws the host's error so the
   *  dialog can show it; the tree itself follows through the cache. */
  async function submitEntry(action: EntryAction, name: string) {
    if (!client) throw new Error(t('dock.explorer.entry.failed', { reason: 'not connected' }));
    if (action.type === 'create') {
      const target = childPath(action.dir, name);
      const entry = await client.fsCreate(target, action.kind);
      // Open every folder on the way so the new entry is visible.
      for (const dir of ancestorsOf(entry.path)) toggleDir(id, dir, true);
      void cache?.ensureDir(parentOf(entry.path), true);
      if (action.kind === 'dir') {
        toggleDir(id, entry.path, true);
      } else {
        requestEdit(id, entry.path);
        selectFile(entry.path, true);
      }
      setFocused(entry.path);
    } else if (action.type === 'rename') {
      const target = childPath(parentOf(action.path), name);
      if (target === action.path) {
        setEntryAction(null);
        return;
      }
      const entry = await client.fsRename(action.path, target);
      moveDrafts(id, action.path, entry.path);
      for (const dir of ancestorsOf(entry.path)) toggleDir(id, dir, true);
      // Open folders under the old name stay open under the new one.
      for (const dir of ui.expandedDirs) {
        const moved = remapPath(dir, action.path, entry.path);
        if (moved !== null) {
          toggleDir(id, dir, false);
          toggleDir(id, moved, true);
        }
      }
      // Open tabs under the old name follow it.
      moveFiles(id, action.path, entry.path);
      void cache?.ensureDir(parentOf(action.path), true);
      void cache?.ensureDir(parentOf(entry.path), true);
      setFocused(entry.path);
    } else {
      await client.fsDelete(action.path);
      dropDraftsUnder(id, action.path);
      removeFiles(id, action.path);
      for (const dir of ui.expandedDirs) if (isSameOrUnder(dir, action.path)) toggleDir(id, dir, false);
      void cache?.ensureDir(parentOf(action.path), true);
    }
    setEntryAction(null);
  }

  /* ---------------- file transfers (OS drop in, download out) ---------------- */
  const [dropTarget, setDropTarget] = useState<ExplorerDropTarget | null>(null);
  const [transfer, setTransfer] = useState<TransferNote | null>(null);
  const isRemote = workspace.remoteWorkspaceId !== null;

  // The latest values the registered handler reads: the registration itself is
  // per workspace, and re-registering on every render would race the drop.
  const live = useRef({ cache, id, t, toggleDir, expanded: ui.expandedDirs });
  live.current = { cache, id, t, toggleDir, expanded: ui.expandedDirs };

  useEffect(() => {
    let expandTimer: number | null = null;
    let expandFor: string | null = null;
    const stopExpand = () => {
      if (expandTimer !== null) window.clearTimeout(expandTimer);
      expandTimer = null;
      expandFor = null;
    };

    const off = registerExplorerDrop(id, {
      hover(target) {
        setDropTarget((current) =>
          current?.dir === target?.dir && current?.rowPath === target?.rowPath ? current : target,
        );
        // Resting on a closed folder opens it, so a deep folder can be reached
        // in one drag.
        const folder = target !== null && target.rowPath !== null && target.rowPath === target.dir ? target.dir : null;
        if (folder === expandFor) return;
        stopExpand();
        if (folder === null || live.current.expanded.includes(folder)) return;
        expandFor = folder;
        expandTimer = window.setTimeout(() => {
          live.current.toggleDir(live.current.id, folder, true);
          expandTimer = null;
        }, DROP_EXPAND_MS);
      },
      drop(target, paths) {
        stopExpand();
        setDropTarget(null);
        void uploadInto(target.dir, paths);
      },
    });
    return () => {
      stopExpand();
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function uploadInto(dir: string, paths: string[]) {
    const { t: tr, cache: c, id: wsId } = live.current;
    const where = dir === '' ? tr('dock.explorer.transfer.root') : dir;
    setTransfer({ kind: 'busy', text: tr('dock.explorer.transfer.uploading', { n: paths.length, dir: where }) });
    try {
      const outcomes = await uploadToWorkspace(wsId, dir, paths);
      const landed = outcomes.filter((o) => o.file !== null);
      const failed = outcomes.filter((o) => o.file === null);
      // The tree's own watcher would get there; asking now makes the new file
      // appear without depending on it.
      void c?.ensureDir(dir, true);
      if (dir !== '') live.current.toggleDir(wsId, dir, true);
      if (failed.length === 0) {
        setTransfer({ kind: 'done', text: tr('dock.explorer.transfer.uploaded', { n: landed.length, dir: where }) });
      } else {
        setTransfer({
          kind: 'error',
          text: tr('dock.explorer.transfer.uploadPartial', {
            ok: landed.length,
            total: outcomes.length,
            reason: failed[0]?.error ?? '',
          }),
        });
      }
    } catch (err) {
      setTransfer({ kind: 'error', text: tr('dock.explorer.transfer.uploadFailed', { reason: messageOf(err) }) });
    }
  }

  /* ---------------- add to a Track (a copy, never a reference) ---------------- */
  const tracks = useApp(selectWorkspaceTracks);
  const trackAvail = useApp(selectTrackAvail);
  const requestTracks = useApp((s) => s.requestTracks);
  // The list is asked for once the workspace speaks Track, so the menu has names.
  useEffect(() => {
    if (trackAvail === 'ok' && !tracks.loaded) requestTracks();
  }, [trackAvail, tracks.loaded, requestTracks]);

  async function copyToTrack(path: string, trackId: string, title: string, section: 'context' | 'files') {
    // Track roots are `.tudouni/tracks/<id>`; `trackDirPath` refuses anything else,
    // so a bad id in the list can never become a write outside the Track.
    const dir = trackDirPath(`.tudouni/tracks/${trackId}`, section);
    if (dir === null) return;
    setTransfer({ kind: 'busy', text: t('dock.explorer.track.copying', { name: path, track: title }) });
    try {
      const [outcome] = await copyInWorkspace(id, [path], dir);
      if (outcome === undefined || outcome.error !== null || outcome.path === null) {
        setTransfer({ kind: 'error', text: t('dock.explorer.track.failed', { reason: outcome?.error ?? '' }) });
      } else {
        const where = `${section}/${outcome.name ?? ''}`;
        setTransfer({
          kind: 'done',
          text:
            outcome.skipped > 0
              ? t('dock.explorer.track.copiedSkipped', { track: title, path: where, n: outcome.files, skipped: outcome.skipped })
              : t('dock.explorer.track.copied', { track: title, path: where, n: outcome.files }),
        });
      }
    } catch (err) {
      setTransfer({ kind: 'error', text: t('dock.explorer.track.failed', { reason: messageOf(err) }) });
    }
    // The Track's counts and budget come from the runtime; the tree shows `.tudouni`
    // only with hidden files on, and refreshes it if it is open.
    requestTracks(trackId);
    void cache?.ensureDir(dir, true);
  }

  function trackMenu(row: EntryRow): MenuItem | null {
    if (trackAvail !== 'ok' || !isHosted()) return null;
    // Copying a Track's own file into a Track is a move inside `.tudouni`, not this gesture.
    if (row.path === '.tudouni' || row.path.startsWith('.tudouni/')) return null;
    const open = tracks.list.filter((tr) => tr.broken === '' && tr.status !== 'archived');
    const children: MenuItem[] =
      open.length === 0
        ? [{ id: 'track-none', label: t('dock.explorer.track.none'), disabled: true, onSelect: () => undefined }]
        : open.map((tr) => ({
            id: `track-${tr.id}`,
            label: tr.title,
            children: [
              {
                id: 'context',
                label: t('dock.explorer.track.toContext'),
                title: t('dock.explorer.track.toContextHint'),
                onSelect: () => void copyToTrack(row.path, tr.id, tr.title, 'context'),
              },
              {
                id: 'files',
                label: t('dock.explorer.track.toFiles'),
                title: t('dock.explorer.track.toFilesHint'),
                onSelect: () => void copyToTrack(row.path, tr.id, tr.title, 'files'),
              },
            ],
            onSelect: () => undefined,
          }));
    return {
      id: 'addToTrack',
      label: t('dock.explorer.menu.addToTrack'),
      icon: <Layers size={13} />,
      children,
      onSelect: () => undefined,
    };
  }

  async function downloadRow(path: string) {
    setTransfer({ kind: 'busy', text: t('dock.explorer.transfer.downloading', { name: path }) });
    try {
      const saved = await downloadFromWorkspace(id, path);
      setTransfer(
        saved === null ? null : { kind: 'done', text: t('dock.explorer.transfer.downloaded', { path: saved }), reveal: saved },
      );
    } catch (err) {
      setTransfer({ kind: 'error', text: t('dock.explorer.transfer.downloadFailed', { reason: messageOf(err) }) });
    }
  }

  /* ---------------- search ---------------- */
  const [input, setInput] = useState(ui.searchQuery);
  const [query, setQuery] = useState(ui.searchQuery.trim());
  const [hits, setHits] = useState<{ entries: HostEntry[]; truncated: boolean } | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchTick, setSearchTick] = useState(0);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      setQuery(input.trim());
      setSearchPref(id, input);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [input, id, setSearchPref]);

  useEffect(() => {
    if (query === '' || !client) {
      setHits(null);
      setSearching(false);
      setSearchError(null);
      return;
    }
    let live = true;
    setSearching(true);
    client
      .fsSearch(query, { limit: SEARCH_LIMIT })
      .then((d) => {
        if (!live) return;
        setHits({ entries: Array.isArray(d.results) ? d.results : [], truncated: d.truncated === true });
        setSearchError(null);
      })
      .catch((err: unknown) => {
        if (live) setSearchError(messageOf(err));
      })
      .finally(() => {
        if (live) setSearching(false);
      });
    return () => {
      live = false;
    };
  }, [client, query, searchTick]);

  // A change on disk can add or remove a match.
  useEffect(() => {
    if (cache === null) return;
    return cache.onInvalidate((n) => {
      if (n.files) setSearchTick((x) => x + 1);
    });
  }, [cache]);

  /* ---------------- rows ---------------- */
  const inSearch = query !== '';
  const treeRows = useMemo(
    () => buildTreeRows(data.dirs, ui.expandedDirs, showHidden),
    [data.dirs, ui.expandedDirs, showHidden],
  );
  const searchRows = useMemo<EntryRow[]>(
    () =>
      (hits?.entries ?? [])
        .filter((e) => isPathVisible(e.path, showHidden))
        .map((e) => ({
          type: 'entry',
          path: e.path,
          name: e.name,
          depth: 0,
          kind: e.kind,
          expanded: false,
          hidden: e.hidden,
          loading: false,
        })),
    [hits, showHidden],
  );
  const rows: readonly TreeRow[] = inSearch ? searchRows : treeRows;

  // Load what the open directories need; a fresh one is skipped by the cache.
  const wanted = useMemo(() => wantedDirs(treeRows), [treeRows]);
  useEffect(() => {
    if (cache === null || inSearch) return;
    for (const dir of wanted) void cache.ensureDir(dir);
  }, [cache, wanted, data.dirs, inSearch]);

  // The tree's Git letters share the status the Git page draws.
  useGitWhenStale(cache, capabilities.git, data);
  const status = data.git.status;
  const decor = useMemo(
    () => (hasRepos(status) ? decorFromStatus(statusEntries(status)) : NO_DECOR),
    [status],
  );

  /* ---------------- selection and focus ---------------- */
  const items = useMemo(() => rows.filter((r): r is EntryRow => r.type === 'entry'), [rows]);
  const focusPath =
    (focused !== null && items.some((r) => r.path === focused) ? focused : null) ??
    (ui.selectedFile !== null && items.some((r) => r.path === ui.selectedFile) ? ui.selectedFile : null) ??
    items[0]?.path ??
    null;

  // Bring the selected row into view once it exists (a jump from the Git page).
  const scrolledFor = useRef<string | null>(null);
  useEffect(() => {
    const target = ui.selectedFile;
    if (target === null || scrolledFor.current === target || inSearch) return;
    const el = rowElement(listRef.current, target);
    if (el === null) return;
    scrolledFor.current = target;
    el.scrollIntoView({ block: 'nearest' });
  }, [ui.selectedFile, treeRows, inSearch]);

  function reveal(path: string) {
    for (const dir of ancestorsOf(path)) toggleDir(id, dir, true);
  }

  /** `pin: false` is a single click: it opens the transient preview tab, which
   *  the next single click replaces. A double click or a new file keeps it. */
  function selectFile(path: string, pin = false) {
    // Choosing for the composer: hand the file over and leave the Explorer as it
    // was (the selection stays where the person had it).
    if (finishDockPick() === 'attach') {
      attachWorkspaceFile(path);
      return;
    }
    openFile(id, path, pin);
    if (columns === 'single') setDockPane('viewer');
  }

  function activate(row: EntryRow) {
    setFocused(row.path);
    if (row.kind === 'dir') {
      if (inSearch) {
        // A directory hit ends the search: the tree is the answer.
        setInput('');
        setQuery('');
        reveal(row.path);
        toggleDir(id, row.path, true);
        return;
      }
      toggleDir(id, row.path);
      return;
    }
    if (inSearch) reveal(row.path);
    selectFile(row.path);
  }

  function focusRow(path: string) {
    setFocused(path);
    rowElement(listRef.current, path)?.focus();
  }

  function openMenuAt(row: EntryRow, x: number, y: number) {
    setFocused(row.path);
    setMenu({ x, y, row });
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const row = items.find((r) => r.path === focusPath);
    if (row && (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) {
      e.preventDefault();
      const box = rowElement(listRef.current, row.path)?.getBoundingClientRect();
      openMenuAt(row, (box?.left ?? 0) + 24, (box?.bottom ?? 0) - 4);
      return;
    }
    const action = treeKeyAction(rows, focusPath, e.key);
    if (action === null) return;
    // A search list is flat: Left/Right have nothing to open or close.
    if (inSearch && (action.type === 'expand' || action.type === 'collapse')) return;
    e.preventDefault();
    if (action.type === 'focus') focusRow(action.path);
    else if (action.type === 'expand') toggleDir(id, action.path, true);
    else if (action.type === 'collapse') toggleDir(id, action.path, false);
    else {
      const target = items.find((r) => r.path === action.path);
      if (target) activate(target);
    }
  }

  /* ---------------- the row menu ---------------- */
  function menuItems(row: EntryRow): MenuItem[] {
    const isFile = row.kind !== 'dir';
    const out: MenuItem[] = [
      {
        id: 'copy',
        label: t('dock.explorer.menu.copyPath'),
        icon: <Copy size={13} />,
        onSelect: () => void copyText(row.path),
      },
      {
        id: 'insert',
        label: t('dock.explorer.menu.insertPath'),
        icon: <CornerDownLeft size={13} />,
        onSelect: () => insertPathIntoComposer(row.path),
      },
    ];
    if (isFile) {
      out.push({
        id: 'attach',
        label: t('dock.explorer.menu.attach'),
        icon: <Paperclip size={13} />,
        onSelect: () => attachWorkspaceFile(row.path),
      });
    }
    const toTrack = trackMenu(row);
    if (toTrack !== null) out.push(toTrack);
    out.push({
      id: 'terminal',
      label: t('dock.explorer.menu.terminal'),
      icon: <Terminal size={13} />,
      onSelect: () => requestTerminalAt(terminalDirFor(row.path, row.kind)),
    });
    const source =
      capabilities.git && hasRepos(status) && isFile ? pickDiffSource(statusEntries(status), row.path) : null;
    if (source !== null) {
      out.push({
        id: 'diff',
        label: t('dock.explorer.menu.diff'),
        icon: <GitCompare size={13} />,
        onSelect: () => {
          setGitSelection(id, { path: row.path, source });
          setDockMode('git');
          if (columns === 'single') setDockPane('viewer');
        },
      });
    }
    // A remote file has no local path to open, so its door out is a download
    // to a place the person picks.
    if (isFile && isRemote && isHosted()) {
      out.push({
        id: 'download',
        label: t('dock.explorer.menu.download'),
        icon: <Download size={13} />,
        onSelect: () => void downloadRow(row.path),
      });
    }
    if (canWrite) {
      const dir = createDirFor(row.path, row.kind);
      out.push(
        {
          id: 'newFile',
          label: t('dock.explorer.menu.newFile'),
          icon: <FilePlus size={13} />,
          onSelect: () => openEntry({ type: 'create', kind: 'file', dir }),
        },
        {
          id: 'newFolder',
          label: t('dock.explorer.menu.newFolder'),
          icon: <FolderPlus size={13} />,
          onSelect: () => openEntry({ type: 'create', kind: 'dir', dir }),
        },
        {
          id: 'rename',
          label: t('dock.explorer.menu.rename'),
          icon: <Pencil size={13} />,
          onSelect: () => openEntry({ type: 'rename', path: row.path, kind: row.kind }),
        },
        {
          id: 'delete',
          label: t('dock.explorer.menu.delete'),
          icon: <Trash2 size={13} />,
          danger: true,
          onSelect: () => openEntry({ type: 'delete', path: row.path, kind: row.kind }),
        },
      );
    }
    // Only a local workspace has a file the OS can open; the host never offers
    // this (`system_open` is always false), and a remote path means nothing here.
    if (isFile && workspace.remoteWorkspaceId === null && isHosted()) {
      out.push({
        id: 'open',
        label: t('dock.explorer.menu.open'),
        icon: <ExternalLink size={13} />,
        onSelect: () => void openFilePath(workspace.root, row.path).catch(() => undefined),
      });
    }
    return out;
  }

  /* ---------------- drawing ---------------- */
  const count = hits === null ? null : searchRows.length;

  return (
    <div
      className={`dock-explorer${dropTarget !== null && dropTarget.rowPath === null ? ' is-drop-root' : ''}`}
      data-explorer-workspace={id}
      onKeyDown={(e) => {
        // Esc leaves the choosing state; the search box's own Esc (clearing its
        // text) runs first and cancels the event.
        if (e.key === 'Escape' && dockPick !== null && !e.defaultPrevented) {
          e.preventDefault();
          cancelDockPick();
        }
      }}
    >
      {dockPick === 'attach' ? (
        <div className="dock-pick" role="status">
          <Paperclip size={13} aria-hidden="true" />
          <span className="dock-pick-text">{t('dock.explorer.pick.attach')}</span>
          <button type="button" className="btn btn-ghost btn-compact" onClick={cancelDockPick}>
            {t('common.cancel')}
          </button>
        </div>
      ) : null}
      <div className="dock-tools">
        <label className="input dock-search">
          <Search size={13} aria-hidden="true" />
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && input !== '') {
                e.preventDefault();
                setInput('');
                setQuery('');
              } else if (e.key === 'ArrowDown' && items.length > 0) {
                e.preventDefault();
                focusRow(items[0]!.path);
              }
            }}
            placeholder={t('dock.explorer.search.placeholder')}
            aria-label={t('dock.explorer.search.label')}
            spellCheck={false}
          />
          {input !== '' ? (
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-compact"
              aria-label={t('dock.explorer.search.clear')}
              onClick={() => {
                setInput('');
                setQuery('');
              }}
            >
              <X size={12} />
            </button>
          ) : null}
        </label>
        <Tip label={showHidden ? t('dock.explorer.hidden.hide') : t('dock.explorer.hidden.show')}>
          <button
            type="button"
            className={`btn btn-ghost btn-icon btn-compact${showHidden ? ' is-on' : ''}`}
            aria-label={showHidden ? t('dock.explorer.hidden.hide') : t('dock.explorer.hidden.show')}
            aria-pressed={showHidden}
            onClick={() => setShowHidden(!showHidden)}
          >
            {showHidden ? <Eye size={13} /> : <EyeOff size={13} />}
          </button>
        </Tip>
        {canWrite ? (
          <>
            <Tip label={t('dock.explorer.newFile')}>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-compact"
                aria-label={t('dock.explorer.newFile')}
                onClick={() => {
                  const row = items.find((r) => r.path === focusPath);
                  openEntry({ type: 'create', kind: 'file', dir: row ? createDirFor(row.path, row.kind) : '' });
                }}
              >
                <FilePlus size={13} />
              </button>
            </Tip>
            <Tip label={t('dock.explorer.newFolder')}>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-compact"
                aria-label={t('dock.explorer.newFolder')}
                onClick={() => {
                  const row = items.find((r) => r.path === focusPath);
                  openEntry({ type: 'create', kind: 'dir', dir: row ? createDirFor(row.path, row.kind) : '' });
                }}
              >
                <FolderPlus size={13} />
              </button>
            </Tip>
          </>
        ) : null}
        <Tip label={t('dock.explorer.refresh')}>
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-compact"
            aria-label={t('dock.explorer.refresh')}
            onClick={() => {
              cache?.invalidateAll();
              setSearchTick((x) => x + 1);
            }}
          >
            <RefreshCw size={13} />
          </button>
        </Tip>
      </div>

      {transfer !== null ? (
        <div
          className={`dock-transfer is-${transfer.kind}`}
          role={transfer.kind === 'error' ? 'alert' : 'status'}
          aria-live="polite"
        >
          <span className="dock-transfer-text" title={transfer.text}>
            {transfer.text}
          </span>
          {transfer.kind === 'done' && transfer.reveal !== undefined ? (
            <button
              type="button"
              className="btn btn-ghost btn-compact"
              onClick={() => void revealLocalFile(transfer.reveal ?? '')}
            >
              {t('dock.explorer.transfer.reveal')}
            </button>
          ) : null}
          {transfer.kind !== 'busy' ? (
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-compact"
              aria-label={t('dock.explorer.transfer.dismiss')}
              onClick={() => setTransfer(null)}
            >
              <X size={12} />
            </button>
          ) : null}
        </div>
      ) : null}

      {inSearch ? (
        <div className="dock-tree-status" aria-live="polite">
          {searchError !== null
            ? t('dock.explorer.search.error', { message: searchError })
            : count === null || (searching && count === 0)
              ? t('dock.explorer.search.searching')
              : hits?.truncated
                ? t('dock.explorer.search.countMore', { n: count })
                : t('dock.explorer.search.count', { n: count })}
        </div>
      ) : null}

      <div
        ref={listRef}
        className="dock-tree"
        role="tree"
        aria-label={t('dock.explorer.tree')}
        onKeyDown={onKeyDown}
      >
        {inSearch && hits !== null && searchRows.length === 0 && !searching ? (
          <EmptyState compact title={t('dock.explorer.search.none', { q: query })} />
        ) : null}
        {rows.map((row) =>
          row.type === 'note' ? (
            <div
              key={row.path}
              role="presentation"
              className={`dock-tree-note${row.note === 'error' ? ' is-error' : ''}`}
              style={{ paddingLeft: 8 + row.depth * INDENT_PX + 18 }}
            >
              {row.note === 'loading' ? t('dock.explorer.loading') : null}
              {row.note === 'empty' ? t('dock.explorer.empty') : null}
              {row.note === 'truncated' ? t('dock.explorer.truncated') : null}
              {row.note === 'error' ? (
                <>
                  <span>{t('dock.explorer.error', { message: row.detail ?? '' })}</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-compact"
                    onClick={() => void cache?.ensureDir(row.dir, true)}
                  >
                    {t('dock.explorer.retry')}
                  </button>
                </>
              ) : null}
            </div>
          ) : (
            <TreeItem
              key={row.path}
              row={row}
              inSearch={inSearch}
              selected={ui.selectedFile === row.path}
              dropping={dropTarget !== null && dropTarget.rowPath !== null && dropTarget.dir === row.path}
              focusable={focusPath === row.path}
              letter={row.kind === 'dir' ? '' : (decor.letters.get(row.path) ?? '')}
              changed={row.kind === 'dir' && decor.dirs.has(row.path)}
              setSize={items.length}
              onActivate={() => {
                if (!dragJustEnded()) activate(row);
              }}
              onPin={() => {
                // The click before it already opened the preview tab.
                if (row.kind !== 'dir' && dockPick === null) openFile(id, row.path, true);
              }}
              onMenu={(x, y) => openMenuAt(row, x, y)}
              onFocusRow={() => setFocused(row.path)}
            />
          ),
        )}
      </div>

      {menu !== null ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label={t('dock.explorer.menu.label')}
          items={menuItems(menu.row)}
          onClose={() => setMenu(null)}
        />
      ) : null}

      {entryAction !== null ? (
        <ExplorerEntryDialog
          key={entryKey.current}
          action={entryAction}
          onCancel={() => setEntryAction(null)}
          onSubmit={submitEntry}
        />
      ) : null}
    </div>
  );
}

function rowElement(root: HTMLElement | null, path: string): HTMLElement | null {
  if (root === null) return null;
  for (const el of root.querySelectorAll<HTMLElement>('[data-tree-path]')) {
    if (el.dataset.treePath === path) return el;
  }
  return null;
}

interface TreeItemProps {
  row: EntryRow;
  inSearch: boolean;
  selected: boolean;
  /** An OS drag is over this folder (or a file inside it): the drop lands here. */
  dropping: boolean;
  focusable: boolean;
  letter: string;
  changed: boolean;
  setSize: number;
  onActivate: () => void;
  /** A double click: keep the file's tab open. */
  onPin: () => void;
  onMenu: (x: number, y: number) => void;
  onFocusRow: () => void;
}

function TreeItem({ row, inSearch, selected, dropping, focusable, letter, changed, onActivate, onPin, onMenu, onFocusRow }: TreeItemProps) {
  const t = useT();
  const isDir = row.kind === 'dir';
  const parent = inSearch ? row.path.slice(0, Math.max(0, row.path.length - row.name.length - 1)) : '';

  function onContextMenu(e: MouseEvent<HTMLDivElement>) {
    e.preventDefault();
    onMenu(e.clientX, e.clientY);
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (isDir) return;
    beginPathDrag(e, row.path, row.name);
  }

  return (
    <div
      role="treeitem"
      aria-level={row.depth + 1}
      aria-expanded={isDir && !inSearch ? row.expanded : undefined}
      aria-selected={selected}
      aria-label={row.name}
      tabIndex={focusable ? 0 : -1}
      data-tree-path={row.path}
      data-tree-kind={row.kind}
      className={`dock-tree-row${selected ? ' is-selected' : ''}${dropping ? ' is-drop-target' : ''}${row.hidden ? ' is-hidden-file' : ''}`}
      style={{ paddingLeft: 8 + row.depth * INDENT_PX }}
      onClick={onActivate}
      onDoubleClick={onPin}
      onFocus={onFocusRow}
      onContextMenu={onContextMenu}
      onPointerDown={onPointerDown}
    >
      <span className="dock-tree-twist" aria-hidden="true">
        {isDir && !inSearch ? row.expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} /> : null}
      </span>
      <span className="dock-tree-icon" aria-hidden="true">
        <TreeIcon name={row.name} isDir={isDir} expanded={row.expanded} />
      </span>
      <span className="dock-tree-name">{row.name}</span>
      {parent !== '' ? <span className="dock-tree-parent">{parent}</span> : null}
      {letter !== '' ? (
        <span
          className={`dock-letter is-${letterTone(letter)}`}
          title={gitLetterLabel(t, letter)}
          aria-label={gitLetterLabel(t, letter)}
        >
          {letter}
        </span>
      ) : null}
      {changed ? (
        <span className="dock-dot" title={t('dock.explorer.hasChanges')} aria-label={t('dock.explorer.hasChanges')} />
      ) : null}
    </div>
  );
}
