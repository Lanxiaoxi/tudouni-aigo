/**
 * The main window's half of the detached dock (dock-detached-window.md §3.4,
 * §4): opening and closing the dock window, handing the terminals over, keeping
 * the dock window's context current, and taking its messages back.
 *
 * **Installed from `main.tsx`, outside React, on purpose.** The main window can
 * be hidden in the tray while the dock window keeps working, and a hidden
 * renderer does not run effects on time (`splash.ts` measured 32.7 s). A store
 * subscription and event listeners are plain callbacks, so they keep running.
 *
 * The window is never opened or closed by the actions themselves: this module
 * derives it from `dockOpen && dockDetached` (once the launch has settled), so
 * every way of changing either flag — the head's pop-out button, the toggle,
 * the shortcuts, a restored preference — goes through the same hand-over.
 */
import { useApp } from '@/state/store';
import { activeRuntime } from '@/state/appView';
import type { AppStore } from '@/state/storeShape';
import { persistPrefs } from '@/state/prefs';
import { saveWorkspaceUi } from '@/state/workspaceDock/persist';
import { setDockWindowOps, type DockToMain } from '@/state/workspaceDock/windowRole';
import { isHosted } from '@/runtime/tauri';
import { isBootSettled } from '@/splash';
import { terminalHosts } from '@/components/dock/terminal/hostManager';
import { attachWorkspaceFile, insertPathIntoComposer } from '@/components/dock/dockActions';
import { followDetachedTerminals } from '@/components/dock/closeWorkspace';
import { ContextTracker, dockOutcome } from './context';
import { selectTrackAvail } from '@/state/selectors/tracks';

/** How long the dock window gets to finish its close flow after being asked. */
const CLOSE_DEADLINE_MS = 4000;

type Phase = 'none' | 'opening' | 'open' | 'closing';

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T | null> {
  if (!isHosted()) return null;
  const mod = await import('@tauri-apps/api/core');
  return mod.invoke<T>(cmd, args);
}

async function listen<T>(event: string, cb: (payload: T) => void): Promise<void> {
  if (!isHosted()) return;
  const mod = await import('@tauri-apps/api/event');
  await mod.listen<T>(event, (e) => cb(e.payload));
}

/** The fields whose identity decides whether the context may have moved. A
 *  cheap gate, because the subscription runs on every streamed token. */
function contextInputs(s: AppStore): unknown[] {
  const rt = activeRuntime(s);
  return [
    s.activeKey,
    rt?.workspace,
    rt?.session?.workspace,
    rt?.remoteWorkspaceId,
    s.remoteWorkspaces,
    s.sshHosts,
    s.uiLang,
    s.textSize,
    s.dockMode,
    s.dockTermVisible,
    s.dockTermMaximized,
    s.dockNavWidth,
    s.dockTermHeight,
    s.workspaceUi,
    s.dockPick,
    // The dock window borrows the Track list and availability (it has no runtime).
    s.tracks,
    selectTrackAvail(s),
  ];
}

function sameInputs(a: unknown[] | null, b: unknown[]): boolean {
  return a !== null && a.length === b.length && a.every((v, i) => v === b[i]);
}

let installed = false;

export function installDockBridge(): void {
  if (installed) return;
  installed = true;

  const tracker = new ContextTracker();
  let phase: Phase = 'none';
  let lastInputs: unknown[] | null = null;
  /** True while a change that came from the dock window is being written. */
  let fromDock = false;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;

  const wanted = (s: AppStore) => s.dockOpen && s.dockDetached && isBootSettled();

  const push = (pushToWindow = true) => {
    const payload = tracker.payload(useApp.getState());
    void invoke('dock_context_set', { payload, push: pushToWindow }).catch((err) =>
      console.warn('could not update the dock context:', err),
    );
  };

  /** Keep Rust's stored copy current after the dock window's own edits, so a
   *  reload of that window starts from them. Not pushed: it already has them. */
  const refreshStored = () => {
    if (refreshTimer !== null) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      if (phase === 'open' || phase === 'opening') push(false);
    }, 200);
  };

  const open = async () => {
    phase = 'opening';
    try {
      // **The order is the hard constraint (§4.1)**: every detach must be
      // answered before the dock window can attach, or a late detach would cut
      // the new owner off.
      await terminalHosts.suspend();
      tracker.update(useApp.getState());
      tracker.markOpened();
      await invoke('dock_context_set', { payload: tracker.payload(useApp.getState()) });
      await invoke('dock_window_open', { rect: useApp.getState().dockWindowRect });
      if (phase !== 'opening') return;
      phase = 'open';
    } catch (err) {
      // The window could not be created: fall back to docked, and take the
      // terminals back, rather than leaving a dock that is nowhere.
      console.warn('could not open the dock window:', err);
      phase = 'none';
      terminalHosts.resume();
      useApp.getState().setDockDetached(false);
      return;
    }
    reconcile();
  };

  const askClose = () => {
    phase = 'closing';
    tracker.command({ kind: 'close' });
    push();
    if (closeTimer !== null) clearTimeout(closeTimer);
    // A dock window that does not answer is destroyed anyway; the main
    // window's re-attach does not need its cooperation (§4.3).
    closeTimer = setTimeout(() => finish('gone'), CLOSE_DEADLINE_MS);
  };

  /** The dock window is going or gone, however that happened. */
  const finish = (kind: 'returning' | 'closed' | 'gone') => {
    if (phase === 'none') return;
    if (closeTimer !== null) clearTimeout(closeTimer);
    closeTimer = null;
    // Phase first: the store writes below must not read as "close it again".
    phase = 'none';
    const outcome = dockOutcome(kind);
    const s = useApp.getState();
    if (outcome.dockDetached === false) s.setDockDetached(false);
    // `setDockOpen(false)` would cancel the pick through the slice, which is
    // what it should do here too.
    s.setDockOpen(outcome.dockOpen);
    if (!outcome.dockOpen && s.dockPick !== null) s.cancelDockPick();
    terminalHosts.resume();
    void invoke('dock_window_close').catch(() => undefined);
  };

  /** Bring the window in line with the preference. */
  const reconcile = () => {
    const want = wanted(useApp.getState());
    if (want && phase === 'none') void open();
    else if (!want && phase === 'open') askClose();
  };

  useApp.subscribe((s) => {
    reconcile();
    if (phase !== 'open' && phase !== 'opening') {
      lastInputs = null;
      return;
    }
    const inputs = contextInputs(s);
    if (sameInputs(lastInputs, inputs)) return;
    lastInputs = inputs;
    if (fromDock) {
      tracker.update(s, { fromDock: true });
      refreshStored();
    } else if (tracker.update(s)) {
      push();
    }
  });

  /** Apply a change that came from the dock window. */
  const fromDockWindow = (write: () => void) => {
    fromDock = true;
    try {
      write();
    } finally {
      fromDock = false;
    }
  };

  const onMessage = (msg: DockToMain) => {
    switch (msg.t) {
      case 'prefs':
        fromDockWindow(() => {
          useApp.setState(msg.patch);
          persistPrefs(useApp.getState());
        });
        break;
      case 'workspace_ui':
        fromDockWindow(() => {
          const before = useApp.getState().workspaceUi;
          const after = { ...before };
          // Re-inserted at the end: the map's key order is its recency list.
          delete after[msg.workspaceId];
          if (msg.ui !== null) after[msg.workspaceId] = msg.ui;
          useApp.setState({ workspaceUi: after });
          saveWorkspaceUi(after);
        });
        break;
      case 'insert_path':
        insertPathIntoComposer(msg.path);
        break;
      case 'attach_file':
        attachWorkspaceFile(msg.path);
        break;
      case 'pick_end':
        fromDockWindow(() => {
          if (useApp.getState().dockPick !== null) useApp.setState({ dockPick: null });
        });
        // A file was chosen for the composer: the person's next act is there (D4).
        if (msg.done) void invoke('dock_window_focus_main').catch(() => undefined);
        break;
      case 'terminals_changed':
        // Suspended: bind if needed and reconcile only, which is what keeps
        // the counts (and the close confirmation) right.
        void followDetachedTerminals(msg.workspaceId).catch(() => undefined);
        break;
      case 'request_tracks':
        useApp.getState().requestTracks(msg.trackId);
        break;
      case 'rect':
        useApp.getState().setDockWindowRect(msg.rect);
        break;
      case 'returning':
      case 'closed':
        finish(msg.t);
        break;
    }
  };

  setDockWindowOps({
    close() {},
    dockIn() {},
    focus() {
      if (phase === 'open') void invoke('dock_window_focus').catch(() => undefined);
    },
    reveal(path) {
      if (phase !== 'open' && phase !== 'opening') return;
      tracker.command({ kind: 'reveal', path });
      push();
    },
    workspaceClosed(workspaceId) {
      if (phase !== 'open' && phase !== 'opening') return;
      tracker.command({ kind: 'workspace_closed', workspaceId });
      push();
    },
  });

  void listen<DockToMain>('dock://to-main', onMessage).catch(() => undefined);
  void listen<null>('dock://window-gone', () => finish('gone')).catch(() => undefined);

  // A launch that restores a detached dock: the subscription above opens it as
  // soon as `markBootSettled` bumps the store; this covers the case where the
  // launch had already settled before the bridge was installed.
  reconcile();
}
