/**
 * Which window this document is, and the seams between the two windows the
 * Workspace Dock can live in (dock-detached-window.md §3).
 *
 * Pure module state with injected effects — no Tauri import — so the store
 * slice can consult it and a test can drive it in Node:
 *
 *   - `isDockWindow()` is set once by the detached dock's entry
 *     (`src/dock/main.tsx`). In that window the store is an **editor** of the
 *     dock's state, never a writer of storage: `persistPrefs` and
 *     `saveWorkspaceUi` become no-ops and the slice sends patches to the main
 *     window instead, so localStorage keeps exactly one writer.
 *   - `sendToMain` is how the dock window talks to the main one
 *     (`dock://to-main`); the dock entry installs the real sender.
 *   - `dockWindowOps` is what the slice calls when an action has to reach the
 *     other window (open, close, focus, dock back in). Each window installs
 *     its own implementation; with none installed the calls do nothing.
 */
import type { DockMode, DockPick, WorkspaceUiState } from './uiState';
import type { ActiveWorkspaceKey } from './selectors';
import type { WorkspaceTarget } from '@/workspaceHost/connection';
import type { WorkspaceTracks } from '../tracksState';

/**
 * The workspace the detached dock window shows. Only ever set in that window:
 * there the dock follows the main window's workspace (D2) instead of deriving
 * it from sessions it does not have.
 */
export interface DockContext {
  key: ActiveWorkspaceKey;
  /** Includes the remote connection (possibly a password): memory only. */
  target: WorkspaceTarget;
}

/**
 * The Track facts of that workspace, as the main window knows them. Only ever
 * set in the dock window: it has no runtime of its own to ask (a Track list
 * comes only from a live session's runtime), so it borrows the main window's
 * answer and availability instead of reading as permanently offline.
 */
export interface DockTracks {
  avail: 'ok' | 'old' | 'offline';
  tracks: WorkspaceTracks;
}

let dockWindow = false;

/** True in the detached dock window's document. */
export function isDockWindow(): boolean {
  return dockWindow;
}

/** Called by the dock window's entry before anything renders (and by tests). */
export function markDockWindow(on = true): void {
  dockWindow = on;
}

/** A window rectangle in physical pixels (what the Rust side places). */
export interface DockWindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The window-level dock fields the dock window may edit. */
export interface DockWindowPrefsPatch {
  dockMode?: DockMode;
  dockNavWidth?: number | null;
  dockTermHeight?: number | null;
  dockTermVisible?: boolean;
  dockTermMaximized?: boolean;
}

export const DOCK_PATCH_KEYS = [
  'dockMode',
  'dockNavWidth',
  'dockTermHeight',
  'dockTermVisible',
  'dockTermMaximized',
] as const satisfies readonly (keyof DockWindowPrefsPatch)[];

/** Messages from the dock window to the main one (§3.4). */
export type DockToMain =
  | { t: 'prefs'; patch: DockWindowPrefsPatch }
  | { t: 'workspace_ui'; workspaceId: string; ui: WorkspaceUiState | null }
  | { t: 'insert_path'; path: string }
  | { t: 'attach_file'; path: string }
  /** The pending pick ended in the dock window: `done` = a file was chosen
   *  (focus goes back to the main window), else it was abandoned. */
  | { t: 'pick_end'; done: boolean }
  | { t: 'terminals_changed'; workspaceId: string }
  /** Ask the main window to re-list the Tracks (and one Track's detail). */
  | { t: 'request_tracks'; trackId?: string }
  | { t: 'rect'; rect: DockWindowRect }
  /** Dock back in; the terminals have been detached. */
  | { t: 'returning' }
  /** Closed with X; the terminals have been detached. */
  | { t: 'closed' };

type Sender = (msg: DockToMain) => void;
let sender: Sender | null = null;

export function setDockToMainSender(fn: Sender | null): void {
  sender = fn;
}

export function sendToMain(msg: DockToMain): void {
  sender?.(msg);
}

/**
 * What an action does when it has to reach the other window. Opening and
 * closing the detached window is not here: the main window's bridge derives
 * both from `dockOpen && dockDetached`, so no caller can forget one.
 */
export interface DockWindowOps {
  /** Dock: run the X flow (hand the terminals back, then close). */
  close(): void;
  /** Main: bring the detached window to the front. */
  focus(): void;
  /** Dock: hand the terminals back and dock into the main window. */
  dockIn(): void;
  /** Main: the detached Explorer should show this file's viewer. */
  reveal(path: string): void;
  /** Main: this workspace's host was closed on purpose; let it go. */
  workspaceClosed(workspaceId: string): void;
}

const NO_OPS: DockWindowOps = {
  close() {},
  focus() {},
  dockIn() {},
  reveal() {},
  workspaceClosed() {},
};
let ops: DockWindowOps = NO_OPS;

export function setDockWindowOps(next: DockWindowOps | null): void {
  ops = next ?? NO_OPS;
}

export function dockWindowOps(): DockWindowOps {
  return ops;
}

/** The pick field travels in the context too; re-exported for the payload. */
export type { DockPick };
