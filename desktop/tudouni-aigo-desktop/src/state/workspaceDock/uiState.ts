/**
 * The Dock's per-workspace UI state (docs/design/workspace-dock.md §9.2).
 *
 * **Keyed by workspace, not by session.** Two conversations in one directory
 * share a file tree and a terminal, and switching between them must not move
 * either; closing a session must not forget where the person was. So none of
 * this hangs off a session bucket.
 *
 * Everything here is a pure function over plain data, for two reasons: the
 * rules (fold, evict, sanitise a stored record) are the part that is invisible
 * when wrong, and the store slice and the tests then share one implementation.
 */

import { isSameOrUnder, remapPath } from './editModel';

/** The upper half's two modes; the terminal is not one of them (§2.3). */
export type DockMode = 'explorer' | 'git';

/** In single-column layout, which half is on screen. */
export type DockPane = 'navigator' | 'viewer';

/**
 * Why the Explorer is open as a file chooser, or `null` for the plain browser
 * (design 5.4: the composer's "attach file" entry opens the Explorer in a
 * selection state). Window-level and not persisted: a relaunch must not start
 * waiting for a choice nobody asked for.
 */
export type DockPick = null | 'attach';

/** Which comparison a Git diff shows (§6.3). */
export type GitDiffSource = 'worktree' | 'index' | 'untracked';

export interface GitSelection {
  path: string;
  source: GitDiffSource;
}

export interface WorkspaceUiState {
  /** Workspace-relative paths of the directories that are open. */
  expandedDirs: readonly string[];
  /** The file the Explorer's viewer shows: the active tab, always one of
   *  `openFiles` (or `null` when no tab is open). */
  selectedFile: string | null;
  /** The Explorer's tabs, left to right. */
  openFiles: readonly string[];
  /** The one transient ("preview") tab, which the next single-click replaces;
   *  `null` when every tab is pinned. Always one of `openFiles`. */
  previewFile: string | null;
  /** The change the Git viewer shows, and which diff of it. */
  gitSelection: GitSelection | null;
  /** The terminal the Dock's tab strip had focused. May name a terminal that no
   *  longer exists after a host restart, so the module validates it. */
  activeTerminalId: string | null;
  /** The Explorer's file-name filter. */
  searchQuery: string;
}

/** A shared constant: store selectors must return a stable identity. */
export const EMPTY_WORKSPACE_UI: WorkspaceUiState = Object.freeze({
  expandedDirs: Object.freeze([]) as readonly string[],
  selectedFile: null,
  openFiles: Object.freeze([]) as readonly string[],
  previewFile: null,
  gitSelection: null,
  activeTerminalId: null,
  searchQuery: '',
});

/** The most tabs one workspace keeps; opening past it closes the oldest. */
export const MAX_OPEN_FILES = 30;

/** How many workspaces' UI state is remembered; the least recently touched go first. */
export const MAX_REMEMBERED_WORKSPACES = 48;
/** A workspace that expands more directories than this stops remembering new ones. */
export const MAX_EXPANDED_DIRS = 2000;

const SOURCES: readonly GitDiffSource[] = ['worktree', 'index', 'untracked'];

function stringOrNull(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}

/** One stored record, read back defensively: storage outlives every build. */
export function sanitizeWorkspaceUi(raw: unknown): WorkspaceUiState {
  if (typeof raw !== 'object' || raw === null) return EMPTY_WORKSPACE_UI;
  const r = raw as Record<string, unknown>;
  const dirs = Array.isArray(r.expandedDirs)
    ? [...new Set(r.expandedDirs.filter((d): d is string => typeof d === 'string' && d !== ''))].slice(
        0,
        MAX_EXPANDED_DIRS,
      )
    : [];
  let git: GitSelection | null = null;
  if (typeof r.gitSelection === 'object' && r.gitSelection !== null) {
    const g = r.gitSelection as Record<string, unknown>;
    const path = stringOrNull(g.path);
    if (path !== null && SOURCES.includes(g.source as GitDiffSource)) {
      git = { path, source: g.source as GitDiffSource };
    }
  }
  const tabs = normaliseTabs(
    Array.isArray(r.openFiles) ? r.openFiles.filter((f): f is string => typeof f === 'string' && f !== '') : [],
    stringOrNull(r.selectedFile),
    stringOrNull(r.previewFile),
  );
  return {
    expandedDirs: dirs,
    ...tabs,
    gitSelection: git,
    activeTerminalId: stringOrNull(r.activeTerminalId),
    searchQuery: typeof r.searchQuery === 'string' ? r.searchQuery : '',
  };
}

export function sanitizeWorkspaceUiMap(raw: unknown): Record<string, WorkspaceUiState> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const out: Record<string, WorkspaceUiState> = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (id === '') continue;
    out[id] = sanitizeWorkspaceUi(value);
  }
  return out;
}

function sameState(a: WorkspaceUiState, b: WorkspaceUiState): boolean {
  return (
    a.selectedFile === b.selectedFile &&
    a.previewFile === b.previewFile &&
    a.openFiles.length === b.openFiles.length &&
    a.openFiles.every((f, i) => f === b.openFiles[i]) &&
    a.activeTerminalId === b.activeTerminalId &&
    a.searchQuery === b.searchQuery &&
    a.gitSelection?.path === b.gitSelection?.path &&
    a.gitSelection?.source === b.gitSelection?.source &&
    a.expandedDirs.length === b.expandedDirs.length &&
    a.expandedDirs.every((d, i) => d === b.expandedDirs[i])
  );
}

/**
 * Apply a patch to one workspace's state.
 *
 * Returns **the same map** when nothing changed, so a no-op write neither
 * re-renders nor rewrites storage. A touched workspace moves to the end of the
 * map (the most recent), and the oldest are dropped past the cap — an object's
 * key order is the recency list, which is why the ids are never integer-like.
 */
export function withWorkspaceUi(
  map: Record<string, WorkspaceUiState>,
  workspaceId: string,
  patch: Partial<WorkspaceUiState>,
): Record<string, WorkspaceUiState> {
  if (workspaceId === '') return map;
  const before = map[workspaceId] ?? EMPTY_WORKSPACE_UI;
  const after: WorkspaceUiState = { ...before, ...patch };
  if (sameState(before, after)) return map;
  const rest: Record<string, WorkspaceUiState> = { ...map };
  delete rest[workspaceId];
  const next: Record<string, WorkspaceUiState> = { ...rest, [workspaceId]: after };
  const ids = Object.keys(next);
  for (const id of ids.slice(0, Math.max(0, ids.length - MAX_REMEMBERED_WORKSPACES))) delete next[id];
  return next;
}

/* ---------------- the Explorer's tabs ---------------- */

type Tabs = Pick<WorkspaceUiState, 'openFiles' | 'selectedFile' | 'previewFile'>;

/**
 * Bring three stored fields back into agreement: no duplicates, at most
 * `MAX_OPEN_FILES`, the active file is a tab (a record from before tabs only
 * has `selectedFile`, which becomes the one tab), a tab is active whenever
 * there is one, and the preview tab is a real tab.
 */
export function normaliseTabs(open: readonly string[], selected: string | null, preview: string | null): Tabs {
  let files = [...new Set(open)];
  if (selected !== null && !files.includes(selected)) files.push(selected);
  if (files.length > MAX_OPEN_FILES) {
    // Keep the active one; drop the oldest of the rest.
    const rest = files.filter((f) => f !== selected);
    const keep = new Set(rest.slice(rest.length - (MAX_OPEN_FILES - (selected === null ? 0 : 1))));
    files = files.filter((f) => f === selected || keep.has(f));
  }
  return {
    openFiles: files,
    selectedFile: selected ?? files[0] ?? null,
    previewFile: preview !== null && files.includes(preview) ? preview : null,
  };
}

/**
 * Open `path` as the active tab. An already-open file is only activated (and
 * pinned when `pin`). Otherwise an unpinned open **replaces** the current
 * preview tab in its slot — single-clicking down a tree does not pile up tabs —
 * and a pinned one is inserted after the active tab.
 */
export function withFileOpened(tabs: Tabs, path: string, pin: boolean): Tabs {
  const { openFiles, selectedFile, previewFile } = tabs;
  if (openFiles.includes(path)) {
    return normaliseTabs(openFiles, path, pin && previewFile === path ? null : previewFile);
  }
  let files: string[];
  if (!pin && previewFile !== null) {
    files = openFiles.map((f) => (f === previewFile ? path : f));
  } else {
    files = [...openFiles];
    const at = selectedFile === null ? -1 : files.indexOf(selectedFile);
    files.splice(at < 0 ? files.length : at + 1, 0, path);
  }
  return normaliseTabs(files, path, pin ? previewFile : path);
}

/** Turn the preview tab `path` into an ordinary one (a no-op for others). */
export function withFilePinned(tabs: Tabs, path: string): Tabs {
  return tabs.previewFile === path ? { ...tabs, previewFile: null } : tabs;
}

/** Close the tabs `which` picks; the active one, if closed, hands over to its
 *  right-hand neighbour (the left one at the end of the strip). */
export function withFilesClosed(tabs: Tabs, which: (path: string) => boolean): Tabs {
  const { openFiles, selectedFile, previewFile } = tabs;
  const files = openFiles.filter((f) => !which(f));
  if (files.length === openFiles.length) return tabs;
  let selected = selectedFile;
  if (selected !== null && which(selected)) {
    selected = null;
    const at = openFiles.indexOf(selectedFile as string);
    for (let i = at + 1; i < openFiles.length && selected === null; i++) if (!which(openFiles[i]!)) selected = openFiles[i]!;
    for (let i = at - 1; i >= 0 && selected === null; i--) if (!which(openFiles[i]!)) selected = openFiles[i]!;
  }
  return normaliseTabs(files, selected, previewFile !== null && which(previewFile) ? null : previewFile);
}

/** Every tab under `from` follows a rename to `to`. */
export function withFilesMoved(tabs: Tabs, from: string, to: string): Tabs {
  const move = (p: string) => remapPath(p, from, to) ?? p;
  const files = tabs.openFiles.map(move);
  if (files.every((f, i) => f === tabs.openFiles[i])) return tabs;
  return normaliseTabs(
    files,
    tabs.selectedFile === null ? null : move(tabs.selectedFile),
    tabs.previewFile === null ? null : move(tabs.previewFile),
  );
}

/** Close every tab that is `root` or inside it (a delete). */
export function withFilesRemoved(tabs: Tabs, root: string): Tabs {
  return withFilesClosed(tabs, (p) => isSameOrUnder(p, root));
}

/** The directory list with `path` opened or closed (toggled when `open` is omitted). */
export function withDirExpanded(
  dirs: readonly string[],
  path: string,
  open?: boolean,
): readonly string[] {
  const has = dirs.includes(path);
  const want = open ?? !has;
  if (want === has) return dirs;
  if (!want) return dirs.filter((d) => d !== path);
  if (dirs.length >= MAX_EXPANDED_DIRS) return dirs;
  return [...dirs, path];
}
