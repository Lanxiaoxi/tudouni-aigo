/**
 * Workspace Dock slice (docs/design/workspace-dock.md §9).
 *
 * Two kinds of state, deliberately kept apart:
 *
 *   - **window** — open, mode, the three size preferences, the terminal's
 *     visibility. Persisted through `persistPrefs` with the other presentation
 *     prefs.
 *   - **per workspace** — `workspaceUi[workspaceId]`. Persisted in its own
 *     record, and never on a session bucket: two conversations in one directory
 *     share it, and closing one must not forget where the person was.
 *
 * **Two windows** (dock-detached-window.md §3.2, §4.5). The main window is the
 * only writer of storage. In the detached dock window this slice is an editor:
 * every change is applied locally and sent to the main window as a patch
 * (`sendToMain`), and closing the dock there runs that window's X flow. In the
 * main window, while the dock is detached, the actions change local state as
 * before — the bridge (`src/dock/bridge.ts`) pushes it to the other window and
 * opens or closes that window from `dockOpen && dockDetached` — and the ones a
 * person uses to *reach* the dock also bring its window to the front.
 */
import type { StoreContext } from '../storeContext';
import type { AppStore } from '../storeShape';
import { persistPrefs } from '../prefs';
import { clampDockNavWidth, clampDockTermHeight, clampDockWidth } from '../workspaceDock/budget';
import { saveWorkspaceUi } from '../workspaceDock/persist';
import { applyDockShortcut } from '../workspaceDock/shortcuts';
import {
  EMPTY_WORKSPACE_UI,
  withDirExpanded,
  withFileOpened,
  withFilePinned,
  withFilesClosed,
  withFilesMoved,
  withFilesRemoved,
  withWorkspaceUi,
  type WorkspaceUiState,
} from '../workspaceDock/uiState';
import {
  DOCK_PATCH_KEYS,
  dockWindowOps,
  isDockWindow,
  sendToMain,
  type DockWindowPrefsPatch,
} from '../workspaceDock/windowRole';

type DockSliceKeys =
  | 'setDockOpen'
  | 'toggleDock'
  | 'setDockMode'
  | 'startDockPick'
  | 'finishDockPick'
  | 'cancelDockPick'
  | 'runDockShortcut'
  | 'setDockWidth'
  | 'setDockNavWidth'
  | 'setDockTermHeight'
  | 'setDockTermVisible'
  | 'setDockTermMaximized'
  | 'setDockPane'
  | 'setDockDetached'
  | 'setDockWindowRect'
  | 'toggleWorkspaceDir'
  | 'setWorkspaceSelectedFile'
  | 'openWorkspaceFile'
  | 'pinWorkspaceFile'
  | 'closeWorkspaceFiles'
  | 'moveWorkspaceFiles'
  | 'removeWorkspaceFiles'
  | 'setWorkspaceGitSelection'
  | 'setWorkspaceActiveTerminal'
  | 'setWorkspaceSearch'
  | 'forgetWorkspaceUi';

export function workspaceDockSlice(ctx: StoreContext): Pick<AppStore, DockSliceKeys> {
  const { set, get } = ctx;

  /** Write a window-level patch and persist it (only when something changed). */
  const setWindow = (patch: Partial<AppStore>) => {
    const s = get();
    const changed = (Object.keys(patch) as (keyof AppStore)[]).some((k) => s[k] !== patch[k]);
    if (!changed) return;
    if (isDockWindow()) {
      // The dock window cannot hide itself by flipping a flag: closing is the X
      // flow (hand the terminals back first). Everything else is an edit for
      // the main window to store.
      const { dockOpen, ...rest } = patch;
      if (Object.keys(rest).length > 0) set(rest);
      const forward: DockWindowPrefsPatch = {};
      for (const key of DOCK_PATCH_KEYS) {
        if (key in rest) (forward as Record<string, unknown>)[key] = (rest as Record<string, unknown>)[key];
      }
      if (Object.keys(forward).length > 0) sendToMain({ t: 'prefs', patch: forward });
      if (dockOpen === false) dockWindowOps().close();
      return;
    }
    set(patch);
    persistPrefs(get());
  };

  /** Main window, dock detached and shown: bring its window to the front. */
  const focusDetached = () => {
    if (isDockWindow()) return;
    const s = get();
    if (s.dockDetached && s.dockOpen) dockWindowOps().focus();
  };

  /** Abandon a pending file choice (a no-op when there is none). */
  const clearPick = () => {
    if (get().dockPick === null) return;
    set({ dockPick: null });
    // The choice was the main window's; it has to forget it too.
    if (isDockWindow()) sendToMain({ t: 'pick_end', done: false });
  };

  const tabsOf = (workspaceId: string) => get().workspaceUi[workspaceId] ?? EMPTY_WORKSPACE_UI;

  /** Patch one workspace's state; a no-op patch writes nothing. */
  const patchWorkspace = (workspaceId: string, patch: Partial<WorkspaceUiState>) => {
    const before = get().workspaceUi;
    const after = withWorkspaceUi(before, workspaceId, patch);
    if (after === before) return;
    set({ workspaceUi: after });
    if (isDockWindow()) sendToMain({ t: 'workspace_ui', workspaceId, ui: after[workspaceId] ?? null });
    else saveWorkspaceUi(after);
  };

  return {
    setDockOpen(open) {
      // Closing the dock abandons a pending choice: nothing would be left on
      // screen to make it with.
      if (!open) clearPick();
      setWindow({ dockOpen: open });
      if (open) focusDetached();
    },

    toggleDock() {
      if (get().dockOpen) clearPick();
      setWindow({ dockOpen: !get().dockOpen });
    },

    setDockMode(mode) {
      // Showing a mode shows the dock: the mode switch is only reachable from a
      // shortcut or a control that has just opened it, and a mode change with
      // nothing visible would be a key that appears to do nothing.
      //
      // A file choice only makes sense in the Explorer, so leaving it cancels.
      if (mode !== 'explorer') clearPick();
      setWindow({ dockMode: mode, dockOpen: true });
      focusDetached();
    },

    startDockPick(pick) {
      // Window state, not persisted (see `DockPick`). The navigator half is shown
      // because the choice is made there, even if the single-column layout was
      // left on the viewer. Detached, the state reaches the other window with
      // the next context push, and the choice is made there (D4).
      set({ dockPick: pick, dockPane: 'navigator' });
      setWindow({ dockMode: 'explorer', dockOpen: true });
      focusDetached();
    },

    finishDockPick() {
      // Hands back what was pending so the caller acts on it exactly once; a
      // second click finds `null` and behaves like an ordinary selection.
      const pending = get().dockPick;
      if (pending !== null) {
        set({ dockPick: null });
        if (isDockWindow()) sendToMain({ t: 'pick_end', done: true });
      }
      return pending;
    },

    cancelDockPick() {
      clearPick();
    },

    runDockShortcut(action) {
      const { dockOpen, dockMode, dockTermVisible } = get();
      const patch = applyDockShortcut({ dockOpen, dockMode, dockTermVisible }, action);
      // The shortcut closed the dock or left the Explorer: the choice goes too.
      if (patch.dockOpen === false || (patch.dockMode !== undefined && patch.dockMode !== 'explorer')) {
        clearPick();
      }
      setWindow(patch);
      if (patch.dockOpen !== false) focusDetached();
    },

    setDockWidth(px) {
      setWindow({ dockWidth: px === null ? null : clampDockWidth(px) });
    },

    setDockNavWidth(px) {
      setWindow({ dockNavWidth: px === null ? null : clampDockNavWidth(px) });
    },

    setDockTermHeight(px) {
      setWindow({ dockTermHeight: px === null ? null : clampDockTermHeight(px) });
    },

    setDockTermVisible(visible) {
      setWindow({ dockTermVisible: visible });
      if (visible) focusDetached();
    },

    setDockTermMaximized(maximized) {
      setWindow({ dockTermMaximized: maximized });
    },

    setDockPane(pane) {
      // Not persisted: a relaunch starts at the navigator.
      if (get().dockPane !== pane) set({ dockPane: pane });
    },

    setDockDetached(detached) {
      if (isDockWindow()) return;
      setWindow({ dockDetached: detached });
    },

    setDockWindowRect(rect) {
      if (isDockWindow()) return;
      const cur = get().dockWindowRect;
      if (
        cur !== null &&
        rect !== null &&
        cur.x === rect.x &&
        cur.y === rect.y &&
        cur.width === rect.width &&
        cur.height === rect.height
      ) {
        return;
      }
      setWindow({ dockWindowRect: rect });
    },

    toggleWorkspaceDir(workspaceId, path, open) {
      const current = get().workspaceUi[workspaceId]?.expandedDirs ?? [];
      const next = withDirExpanded(current, path, open);
      if (next === current) return;
      patchWorkspace(workspaceId, { expandedDirs: next });
    },

    setWorkspaceSelectedFile(workspaceId, path) {
      const tabs = tabsOf(workspaceId);
      if (path === null) {
        const active = tabs.selectedFile;
        if (active !== null) patchWorkspace(workspaceId, withFilesClosed(tabs, (p) => p === active));
        return;
      }
      patchWorkspace(workspaceId, withFileOpened(tabs, path, true));
    },

    openWorkspaceFile(workspaceId, path, pin) {
      patchWorkspace(workspaceId, withFileOpened(tabsOf(workspaceId), path, pin));
    },

    pinWorkspaceFile(workspaceId, path) {
      patchWorkspace(workspaceId, withFilePinned(tabsOf(workspaceId), path));
    },

    closeWorkspaceFiles(workspaceId, paths) {
      const set = new Set(paths);
      patchWorkspace(workspaceId, withFilesClosed(tabsOf(workspaceId), (p) => set.has(p)));
    },

    moveWorkspaceFiles(workspaceId, from, to) {
      patchWorkspace(workspaceId, withFilesMoved(tabsOf(workspaceId), from, to));
    },

    removeWorkspaceFiles(workspaceId, root) {
      patchWorkspace(workspaceId, withFilesRemoved(tabsOf(workspaceId), root));
    },

    setWorkspaceGitSelection(workspaceId, selection) {
      patchWorkspace(workspaceId, { gitSelection: selection });
    },

    setWorkspaceActiveTerminal(workspaceId, terminalId) {
      patchWorkspace(workspaceId, { activeTerminalId: terminalId });
    },

    setWorkspaceSearch(workspaceId, query) {
      patchWorkspace(workspaceId, { searchQuery: query });
    },

    forgetWorkspaceUi(workspaceId) {
      const before = get().workspaceUi;
      if (!(workspaceId in before)) return;
      const after = { ...before };
      delete after[workspaceId];
      set({ workspaceUi: after });
      if (isDockWindow()) sendToMain({ t: 'workspace_ui', workspaceId, ui: null });
      else saveWorkspaceUi(after);
    },
  };
}
