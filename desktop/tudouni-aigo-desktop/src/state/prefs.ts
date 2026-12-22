/**
 * The window's presentation preferences: read once at module load, persisted
 * on change.
 *
 * This was the first block of `store.ts` that never needed the store: it reads
 * `localStorage`, validates what it finds against the shapes this build knows,
 * and writes the whole record back. The one store-shaped function here is
 * `persistPrefs`, which reads the fields off the state — and it takes that
 * state as an argument, so this file imports the store's **type** only.
 *
 * **The record shrank to the window's presentation.** The user data (task
 * templates, run history, saved hosts, remote workspaces, the remembered
 * workspace, the launch defaults) used to live in this same record, in the
 * opaque leveldb behind localStorage; it now follows the person —
 * `~/.tudouni/desktop.json`, handled by `desktopData.ts`. `persistPrefs`
 * still takes the whole state because the split is this module's concern, not
 * the callers': the call sites are unchanged, and the user-data half is
 * synced by the same call.
 *
 * The validators are deliberately defensive: localStorage outlives every
 * build, and a record from an older version must not take the sidebar down
 * with it.
 */
import { syncFromStore } from './desktopData';
import { clampDockNavWidth, clampDockTermHeight, clampDockWidth } from './workspaceDock/budget';
import type { DockMode } from './workspaceDock/uiState';
import { isDockWindow, type DockWindowRect } from './workspaceDock/windowRole';
import type { AppStore, QuietMode, SidebarBlockKey } from './store';

/**
 * The rail opens **folded**: five headings are a table of contents, and a list
 * that springs open on every start spends its pixels on blocks that usually
 * have nothing to say about this conversation yet. The first snapshot that
 * gives a block content unfolds it — once (`blockAutoExpanded`), and never
 * again after a person has folded it themselves (`blockTouched`).
 */
const EMPTY_BLOCKS: Record<SidebarBlockKey, boolean> = {
  goal: true,
  files: true,
  tasks: true,
  skills: true,
  jobs: true,
  mcp: true,
  ssh: true,
  track: true,
};

/**
 * The range a dragged rail width is allowed to land in — **one range for both
 * rails**, so the two cannot disagree about what "reset" and "as wide as it
 * goes" mean, and so a future change has one place to land.
 *
 * The floor keeps every row's own minimum readable (the right rail's MCP row
 * was measured to overflow below 201px — see `McpRow`; the left rail's own
 * narrow-window fallback is 216px, just above it), and the ceiling keeps a
 * maximally wide rail from eating the transcript: the composer's comfortable
 * floor is around 700px, and even both rails dragged to the ceiling together
 * still leave it on a window of the size this app is meant to run in. Both ends
 * are read back through this function on load, so a range change re-clamps what
 * an older build persisted rather than trusting it.
 */
export const RAIL_MIN = 208;
export const RAIL_MAX = 420;

export function clampRailWidth(px: number): number {
  if (!Number.isFinite(px)) return RAIL_MIN;
  return Math.min(RAIL_MAX, Math.max(RAIL_MIN, Math.round(px)));
}

/* ============================================================
   Preferences: read once, persisted on change
   ============================================================ */

/**
 * What the window remembers about itself — and only that. The user data moved
 * to `desktopData.ts` (`~/.tudouni/desktop.json`); the fields below are the
 * ones a *different window* would legitimately hold differently, and they
 * stay in the window's own storage.
 */
type Prefs = {
  /** Quiet mode as remembered. Reads a legacy `true`/`false` record from the
   *  boolean era: `true` meant the mode was on, which is `normal`. */
  quiet: QuietMode;
  sidebarVisible: boolean;
  leftbarVisible: boolean;
  /** The right rail's dragged width; `null` = the stylesheet's own default. */
  sidebarWidth: number | null;
  /** The left rail's dragged width; `null` = the stylesheet's own default. */
  leftbarWidth: number | null;
  blockCollapsed: Record<SidebarBlockKey, boolean>;
  blockTouched: Partial<Record<SidebarBlockKey, boolean>>;
  /** The left rail's session list, folded on its own. */
  sessionsCollapsed: boolean;
  /** The left rail's workspace list (local + remote), folded on its own. */
  workspacesCollapsed: boolean;
  /** The left rail's foot (the seven workbench buttons), folded on its own. */
  footCollapsed: boolean;
  /**
   * What dropping a Ticket card into Running does: ask, or take one answer.
   *
   * A **window preference**, not user data, and it stays in the window's own
   * storage for the reason the header gives: it is how this person drives the
   * board, and copying `~/.tudouni` to another machine must not carry a
   * "always run unattended" switch over with it. Losing it costs one dialog.
   */
  ticketStartMode: 'ask' | 'start' | 'run_now';
  /* The Workspace Dock's window-level state (docs/design/workspace-dock.md
     §9.1). The widths are the *preferences*: what is drawn is derived from them
     and from the window (`workspaceDock/budget.ts`) and never written back. */
  dockOpen: boolean;
  dockMode: DockMode;
  /** `null` = the budget module's default. */
  dockWidth: number | null;
  dockNavWidth: number | null;
  dockTermHeight: number | null;
  dockTermVisible: boolean;
  dockTermMaximized: boolean;
  /** The dock's display mode: `false` = docked in this window, `true` = its own
   *  window (dock-detached-window.md §3.1). Independent of `dockOpen`. */
  dockDetached: boolean;
  /** Where the detached window was, physical pixels; `null` = default place. */
  dockWindowRect: DockWindowRect | null;
  /** The left rail's session grouping: by Track, or the plain list. */
  trackGroup: 'track' | 'flat';
  /** Folded Track groups in the rail, by Track id (plus the two fixed groups). */
  trackFolds: Record<string, boolean>;
  /** Per workspace, the Track last chosen on purpose (default for a new session);
   *  `''` is "No Track" chosen on purpose. */
  trackLast: Record<string, string>;
};

/**
 * A remembered window rect, or `null`. Four finite numbers with a positive
 * size; anything else is a corrupted record. Whether it is still on a screen is
 * the Rust side's question (`dock_window_open`), which knows the monitors.
 */
export function sanitizeDockWindowRect(raw: unknown): DockWindowRect | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);
  const x = n(r.x);
  const y = n(r.y);
  const width = n(r.width);
  const height = n(r.height);
  if (x === null || y === null || width === null || height === null) return null;
  if (width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

/** A string-keyed map whose values are all of one primitive type; anything else is dropped. */
function sanitizeMap(raw: unknown, type: 'boolean' | 'string'): Record<string, boolean | string> {
  const out: Record<string, boolean | string> = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === type) out[key] = value as boolean | string;
  }
  return out;
}

/**
 * Read the record. `source` is for tests: a string (or `null` for "nothing
 * stored") instead of the window's localStorage.
 */
export function loadPrefs(source?: string | null): Prefs {
  const fallback: Prefs = {
    quiet: 'off',
    sidebarVisible: true,
    leftbarVisible: true,
    sidebarWidth: null,
    leftbarWidth: null,
    blockCollapsed: { ...EMPTY_BLOCKS },
    blockTouched: {},
    sessionsCollapsed: false,
    workspacesCollapsed: false,
    footCollapsed: true,
    ticketStartMode: 'ask',
    dockOpen: false,
    dockMode: 'explorer',
    dockWidth: null,
    dockNavWidth: null,
    dockTermHeight: null,
    dockTermVisible: true,
    dockTermMaximized: false,
    dockDetached: false,
    dockWindowRect: null,
    trackGroup: 'track',
    trackFolds: {},
    trackLast: {},
  };
  try {
    const raw = source !== undefined ? source : localStorage.getItem('aigo.prefs');
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<Prefs>;
    // Read off the raw record: a legacy build persisted a **boolean** from
    // when the mode was a toggle, and `Partial<Prefs>` would type the field
    // as `QuietMode` and hide that the old value is not one of the three.
    const quietRaw: unknown = (parsed as Record<string, unknown>).quiet;
    return {
      // `true` means the mode was on, which is `normal`. Anything else is `off`.
      quiet:
        quietRaw === 'normal' || quietRaw === 'simple' ? quietRaw : quietRaw === true ? 'normal' : 'off',
      sidebarVisible: parsed.sidebarVisible ?? fallback.sidebarVisible,
      leftbarVisible: parsed.leftbarVisible ?? fallback.leftbarVisible,
      // A number, or nothing. A non-number is not `NaN`-coerced and hoped for:
      // `clampRailWidth` would turn it into a real width and a corrupted record
      // would silently win over a stylesheet default, so the boundary is kept
      // at the parse.
      sidebarWidth:
        typeof parsed.sidebarWidth === 'number' && Number.isFinite(parsed.sidebarWidth)
          ? clampRailWidth(parsed.sidebarWidth)
          : fallback.sidebarWidth,
      // The left rail's, read back under exactly the same boundary — an older
      // build has no `leftbarWidth` at all, which is the `fallback` branch and
      // therefore the stylesheet's own default.
      leftbarWidth:
        typeof parsed.leftbarWidth === 'number' && Number.isFinite(parsed.leftbarWidth)
          ? clampRailWidth(parsed.leftbarWidth)
          : fallback.leftbarWidth,
      blockCollapsed: { ...EMPTY_BLOCKS, ...(parsed.blockCollapsed ?? {}) },
      blockTouched: parsed.blockTouched ?? {},
      // The same boundary as the two around it. A stored `false` is an answer
      // and must survive the launch; anything that is not a boolean is a
      // corrupted record, and `"false"` (truthy) would fold the side rail over
      // a preference the person never set.
      sessionsCollapsed:
        typeof parsed.sessionsCollapsed === 'boolean'
          ? parsed.sessionsCollapsed
          : fallback.sessionsCollapsed,
      workspacesCollapsed:
        parsed.workspacesCollapsed === true || parsed.workspacesCollapsed === false
          ? parsed.workspacesCollapsed
          : fallback.workspacesCollapsed,
      // A stored `false` is an answer ("leave it open") and must survive the
      // launch; the fallback is what a profile that never chose gets, and it is
      // now `true` (the drawer starts folded — see `footCollapsed`'s doc).
      footCollapsed:
        typeof parsed.footCollapsed === 'boolean' ? parsed.footCollapsed : fallback.footCollapsed,
      // Read off the union member by member rather than coerced: a corrupted
      // record must fall back to **asking**, never to running unattended.
      ticketStartMode:
        parsed.ticketStartMode === 'start' || parsed.ticketStartMode === 'run_now'
          ? parsed.ticketStartMode
          : 'ask',
      // The dock's fields are read under the same boundary as the rails': a
      // boolean or a finite number, or the fallback. A record from before the
      // dock existed has none of them, which is the fallback branch.
      dockOpen: typeof parsed.dockOpen === 'boolean' ? parsed.dockOpen : fallback.dockOpen,
      dockMode: parsed.dockMode === 'git' || parsed.dockMode === 'explorer' ? parsed.dockMode : fallback.dockMode,
      dockWidth:
        typeof parsed.dockWidth === 'number' && Number.isFinite(parsed.dockWidth)
          ? clampDockWidth(parsed.dockWidth)
          : fallback.dockWidth,
      dockNavWidth:
        typeof parsed.dockNavWidth === 'number' && Number.isFinite(parsed.dockNavWidth)
          ? clampDockNavWidth(parsed.dockNavWidth)
          : fallback.dockNavWidth,
      dockTermHeight:
        typeof parsed.dockTermHeight === 'number' && Number.isFinite(parsed.dockTermHeight)
          ? clampDockTermHeight(parsed.dockTermHeight)
          : fallback.dockTermHeight,
      dockTermVisible:
        typeof parsed.dockTermVisible === 'boolean' ? parsed.dockTermVisible : fallback.dockTermVisible,
      dockTermMaximized:
        typeof parsed.dockTermMaximized === 'boolean' ? parsed.dockTermMaximized : fallback.dockTermMaximized,
      dockDetached: typeof parsed.dockDetached === 'boolean' ? parsed.dockDetached : fallback.dockDetached,
      dockWindowRect: sanitizeDockWindowRect(parsed.dockWindowRect),
      trackGroup: parsed.trackGroup === 'flat' ? 'flat' : 'track',
      trackFolds: sanitizeMap(parsed.trackFolds, 'boolean') as Record<string, boolean>,
      trackLast: sanitizeMap(parsed.trackLast, 'string') as Record<string, string>,
    };
  } catch {
    return fallback;
  }
}

/**
 * Persist the window's presentation, and sync the user data.
 *
 * The record written here is the window's own half of the old `aigo.prefs`;
 * the user-data half goes to `~/.tudouni/desktop.json` through
 * `syncFromStore`, which is a no-op when nothing the file holds has moved.
 */
export function persistPrefs(s: AppStore, quiet?: { key: string; value: QuietMode }): void {
  // The detached dock window never writes: the main window is the one writer of
  // both this record and `desktop.json`, and the dock's edits reach it as
  // patches (dock-detached-window.md §3.2). Two writers of a whole-record
  // overwrite would undo each other.
  if (isDockWindow()) return;
  syncFromStore(s);
  try {
    localStorage.setItem(
      'aigo.prefs',
      JSON.stringify({
        // Quiet is per session now, so the remembered value is the active
        // session's — it is the one a person just changed, and it is what a
        // fresh session should start from.
        quiet: quiet ? quiet.value : s.sessions[s.activeKey ?? '']?.quiet ?? 'off',
        sidebarVisible: s.sidebarVisible,
        leftbarVisible: s.leftbarVisible,
        sidebarWidth: s.sidebarWidth,
        leftbarWidth: s.leftbarWidth,
        blockCollapsed: s.blockCollapsed,
        blockTouched: s.blockTouched,
        sessionsCollapsed: s.sessionsCollapsed,
        workspacesCollapsed: s.workspacesCollapsed,
        footCollapsed: s.footCollapsed,
        ticketStartMode: s.ticketStartMode,
        dockOpen: s.dockOpen,
        dockMode: s.dockMode,
        dockWidth: s.dockWidth,
        dockNavWidth: s.dockNavWidth,
        dockTermHeight: s.dockTermHeight,
        dockTermVisible: s.dockTermVisible,
        dockTermMaximized: s.dockTermMaximized,
        dockDetached: s.dockDetached,
        dockWindowRect: s.dockWindowRect,
        trackGroup: s.trackGroup,
        trackFolds: s.trackFolds,
        trackLast: s.trackLast,
      }),
    );
  } catch {
    /* Private mode: preferences simply do not persist. */
  }
}

export const prefs = loadPrefs();
