/**
 * The dock context: what the main window hands the detached dock window
 * (dock-detached-window.md §3.3), and the bookkeeping that keeps the two
 * windows from undoing each other's edits.
 *
 * Pure (no Tauri, no xterm), so the rules are tested in Node.
 *
 * **Sections with revisions.** The payload is a full snapshot, but each part of
 * it carries a revision that the main window bumps only when *it* changed that
 * part (a session switch, a language change, the "+ attach file" pick, the
 * status bar's terminal toggle). A change that *came from* the dock window
 * moves the main window's baseline without a bump. The dock window applies a
 * section only when its revision moved, so a snapshot that crossed one of its
 * own edits in flight cannot roll that edit back.
 *
 * **Commands** are one-shot asks (show this file, close, a workspace went away).
 * They ride in the same payload with increasing ids; the dock window handles
 * ids it has not seen, and on its first read only those issued since the
 * window was opened (`cmdBase`), so an old command is never replayed into a
 * new window.
 */
import type { Lang } from '@/i18n';
import type { TextSize } from '@/textSize';
import type { AppStore } from '@/state/storeShape';
import { selectActiveWorkspaceKey } from '@/state/workspaceDock/selectors';
import { activeHostTarget } from '@/workspaceHost/target';
import type { DockMode, DockPick, WorkspaceUiState } from '@/state/workspaceDock/uiState';
import type { DockContext, DockTracks } from '@/state/workspaceDock/windowRole';
import { selectTrackAvail, selectWorkspaceTracks } from '@/state/selectors/tracks';

export const SECTIONS = ['workspace', 'look', 'dock', 'workspaceUi', 'pick', 'tracks'] as const;
export type Section = (typeof SECTIONS)[number];
export type SectionRevs = Record<Section, number>;

export type DockCommand =
  | { id: number; kind: 'reveal'; path: string }
  | { id: number; kind: 'close' }
  | { id: number; kind: 'workspace_closed'; workspaceId: string };

/** `DockCommand` without its id, for `ContextTracker.command`. */
export type DockCommandInput =
  | { kind: 'reveal'; path: string }
  | { kind: 'close' }
  | { kind: 'workspace_closed'; workspaceId: string };

export interface DockSectionValues {
  workspace: DockContext | null;
  look: { uiLang: Lang; textSize: TextSize };
  dock: {
    dockMode: DockMode;
    dockTermVisible: boolean;
    dockTermMaximized: boolean;
    dockNavWidth: number | null;
    dockTermHeight: number | null;
  };
  workspaceUi: Record<string, WorkspaceUiState>;
  pick: DockPick;
  /** The Track list of the main window's workspace: the dock window has no
   *  runtime of its own to ask for it. */
  tracks: DockTracks;
}

export interface DockContextPayload extends DockSectionValues {
  /** Monotonic per main-window document; the dock window ignores older ones. */
  epoch: number;
  rev: SectionRevs;
  cmds: DockCommand[];
  /** Commands with an id at or below this were issued before the current dock
   *  window was opened, and are not for it. */
  cmdBase: number;
}

/**
 * How the dock's state ends when its window goes away (D9):
 *   - `returning` (dock back in): docked and shown;
 *   - `closed` (X, Alt+F4) and `gone` (destroyed without saying, e.g. crashed):
 *     hidden, and the mode preference stays detached, so the next open pops
 *     the window out again.
 */
export function dockOutcome(kind: 'returning' | 'closed' | 'gone'): {
  dockOpen: boolean;
  dockDetached?: boolean;
} {
  return kind === 'returning' ? { dockOpen: true, dockDetached: false } : { dockOpen: false };
}

/** How many recent commands a payload carries. */
const MAX_COMMANDS = 16;

/** The main window's workspace as a context, or `null` when it cannot be named. */
export function workspaceOfMain(s: AppStore): DockContext | null {
  const key = selectActiveWorkspaceKey(s);
  if (key === null) return null;
  const target = activeHostTarget(s);
  if (target === null) return null;
  return { key, target };
}

export function sectionValues(s: AppStore): DockSectionValues {
  return {
    workspace: workspaceOfMain(s),
    look: { uiLang: s.uiLang, textSize: s.textSize },
    dock: {
      dockMode: s.dockMode,
      dockTermVisible: s.dockTermVisible,
      dockTermMaximized: s.dockTermMaximized,
      dockNavWidth: s.dockNavWidth,
      dockTermHeight: s.dockTermHeight,
    },
    workspaceUi: s.workspaceUi,
    pick: s.dockPick,
    // Details (listings, injected text) stay behind: the Explorer only needs
    // names and states, and the payload is re-sent on every change.
    tracks: { avail: selectTrackAvail(s), tracks: { ...selectWorkspaceTracks(s), details: {} } },
  };
}

/** What a section is compared by: small parts by value, the UI map by identity
 *  (it is replaced on every change and never mutated). Cheap, because the main
 *  window runs this on every store update while the dock is detached. */
function signature(section: Section, v: DockSectionValues): unknown {
  if (section === 'workspaceUi') return v.workspaceUi;
  // By value, without the details (they do not travel): two workspaces' lists
  // can share an `at`, so a timestamp alone would miss a workspace switch.
  if (section === 'tracks') {
    const { avail, tracks } = v.tracks;
    return JSON.stringify([avail, tracks.loaded, tracks.at, tracks.error, tracks.list]);
  }
  return JSON.stringify(v[section]);
}

/** The main window's side of the bookkeeping. */
export class ContextTracker {
  private epoch = 0;
  private nextCmd = 1;
  private cmds: DockCommand[] = [];
  private readonly rev: SectionRevs = { workspace: 0, look: 0, dock: 0, workspaceUi: 0, pick: 0, tracks: 0 };
  private baseline: Partial<Record<Section, unknown>> = {};
  private cmdBase = 0;

  /** A new dock window is being opened: earlier commands are not for it. */
  markOpened(): void {
    this.cmdBase = this.nextCmd - 1;
  }

  /**
   * Compare the store with what was last accounted for. Returns whether a
   * section changed **on the main window's side** (a push is due). With
   * `fromDock`, differences are taken as the dock window's own edits: the
   * baseline moves and nothing is bumped.
   */
  update(s: AppStore, options: { fromDock?: boolean } = {}): boolean {
    const values = sectionValues(s);
    let changed = false;
    for (const section of SECTIONS) {
      const sig = signature(section, values);
      if (section in this.baseline && this.baseline[section] === sig) continue;
      const first = !(section in this.baseline);
      this.baseline[section] = sig;
      if (first || options.fromDock) continue;
      this.rev[section] += 1;
      changed = true;
    }
    return changed;
  }

  /** Queue a one-shot command; it goes out with the next payload. */
  command(cmd: DockCommandInput): void {
    this.cmds = [...this.cmds, { ...cmd, id: this.nextCmd++ } as DockCommand].slice(-MAX_COMMANDS);
  }

  /** A full snapshot of the store, with a fresh epoch. */
  payload(s: AppStore): DockContextPayload {
    this.epoch += 1;
    return {
      ...sectionValues(s),
      epoch: this.epoch,
      rev: { ...this.rev },
      cmds: [...this.cmds],
      cmdBase: this.cmdBase,
    };
  }
}

/** The dock window's side: what it has already applied. */
export interface AppliedContext {
  epoch: number;
  rev: SectionRevs | null;
  lastCmd: number;
}

export function freshApplied(): AppliedContext {
  return { epoch: 0, rev: null, lastCmd: 0 };
}

/**
 * Apply a payload to the dock window's store. Writes go straight to the store
 * (not through the slice), so nothing applied here is echoed back as a patch.
 * Returns the commands to act on — none on the first read.
 */
export function applyContext(
  store: { getState(): AppStore; setState(patch: Partial<AppStore>): void },
  payload: DockContextPayload,
  applied: AppliedContext,
): { applied: AppliedContext; commands: DockCommand[] } {
  if (payload.epoch < applied.epoch) return { applied, commands: [] };
  const first = applied.rev === null;
  const moved = (section: Section) => first || payload.rev[section] > (applied.rev?.[section] ?? -1);

  const patch: Partial<AppStore> = {};
  if (moved('workspace')) patch.dockContext = payload.workspace;
  if (moved('look')) {
    patch.uiLang = payload.look.uiLang;
    patch.textSize = payload.look.textSize;
  }
  if (moved('dock')) Object.assign(patch, payload.dock);
  if (moved('workspaceUi')) patch.workspaceUi = payload.workspaceUi;
  // A payload from an older main window has no `tracks`: leave it as it was.
  if (moved('tracks') && payload.tracks !== undefined) patch.dockTracks = payload.tracks;
  if (moved('pick')) {
    patch.dockPick = payload.pick;
    // The choice is made in the Explorer's navigator (as `startDockPick` does).
    if (payload.pick !== null) {
      patch.dockMode = 'explorer';
      patch.dockPane = 'navigator';
    }
  }
  if (Object.keys(patch).length > 0) store.setState(patch);

  const maxId = payload.cmds.reduce((m, c) => Math.max(m, c.id), 0);
  // On the first read, only what was issued since this window was opened (a
  // "close" asked for while it was still starting must not be lost).
  const since = first ? payload.cmdBase : applied.lastCmd;
  const commands = payload.cmds.filter((c) => c.id > since);
  return {
    applied: { epoch: payload.epoch, rev: { ...payload.rev }, lastCmd: Math.max(applied.lastCmd, maxId) },
    commands,
  };
}
