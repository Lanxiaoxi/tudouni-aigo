/**
 * The detached Workspace Dock window's entry (`dock.html`,
 * dock-detached-window.md §4.1).
 *
 * Marks the document as the dock window first, so the store becomes an editor
 * that never writes storage; then pulls the context the main window left in
 * Rust (an event sent before this window listened would be lost), and listens
 * for the later pushes and for the window's own close request.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import '@/styles/index.css';

import { useApp } from '@/state/store';
import {
  markDockWindow,
  sendToMain,
  setDockToMainSender,
  setDockWindowOps,
  type DockToMain,
} from '@/state/workspaceDock/windowRole';
import { selectActiveWorkspaceKey } from '@/state/workspaceDock/selectors';
import { forgetWorkspaceData } from '@/state/workspaceDock/dataCache';
import { workspaceHosts } from '@/workspaceHost';
import { isHosted } from '@/runtime/tauri';
import { terminalHosts } from '@/components/dock/terminal/hostManager';
import { applyContext, freshApplied, type DockCommand, type DockContextPayload } from './context';
import { DockApp } from './DockApp';

markDockWindow();

async function tauriEvent() {
  return import('@tauri-apps/api/event');
}

setDockToMainSender((msg: DockToMain) => {
  if (!isHosted()) return;
  void tauriEvent()
    .then((mod) => mod.emitTo('main', 'dock://to-main', msg))
    .catch((err) => console.warn('could not reach the main window:', err));
});

/* ---------------- leaving: dock back in, or close ---------------- */

let leaving = false;

/**
 * Hand the terminals back, then tell the main window, which destroys this one.
 * The detach has to be answered before the main window re-attaches, or it
 * would cut the main window off again (§4.2).
 */
async function leave(kind: 'returning' | 'closed'): Promise<void> {
  if (leaving) return;
  leaving = true;
  try {
    await terminalHosts.detachAll();
  } finally {
    sendToMain({ t: kind });
  }
}

setDockWindowOps({
  close: () => void leave('closed'),
  dockIn: () => void leave('returning'),
  focus() {},
  reveal() {},
  workspaceClosed() {},
});

/* ---------------- the context ---------------- */

let applied = freshApplied();

function runCommand(cmd: DockCommand): void {
  switch (cmd.kind) {
    case 'close':
      void leave('closed');
      break;
    case 'reveal': {
      // The tree, the selection and the mode came with the context; the pane is
      // this window's own.
      useApp.setState({ dockMode: 'explorer', dockPane: 'viewer' });
      break;
    }
    case 'workspace_closed':
      // The main window ends the host; this window only lets go of its views,
      // its cached data and its client.
      terminalHosts.disposeWorkspace(cmd.workspaceId);
      forgetWorkspaceData(cmd.workspaceId);
      workspaceHosts.release(cmd.workspaceId);
      break;
  }
}

function onContext(payload: DockContextPayload | null): void {
  if (payload === null || typeof payload !== 'object') return;
  const result = applyContext(useApp, payload, applied);
  applied = result.applied;
  for (const cmd of result.commands) runCommand(cmd);
}

async function wire(): Promise<void> {
  if (!isHosted()) return;
  const event = await tauriEvent();
  await event.listen<DockContextPayload>('dock://context', (e) => onContext(e.payload));
  await event.listen('dock://close-requested', () => void leave('closed'));
  // Pulled after listening, so nothing falls between the two.
  const core = await import('@tauri-apps/api/core');
  onContext(await core.invoke<DockContextPayload | null>('dock_context_get'));

  // The window's place, for the next launch (D7). Debounced; a minimized or
  // maximized window's coordinates are not a place to restore to.
  const win = (await import('@tauri-apps/api/window')).getCurrentWindow();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const report = () => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(async () => {
      timer = null;
      try {
        if ((await win.isMinimized()) || (await win.isMaximized())) return;
        const pos = await win.outerPosition();
        const size = await win.outerSize();
        sendToMain({ t: 'rect', rect: { x: pos.x, y: pos.y, width: size.width, height: size.height } });
      } catch {
        /* The window is going away. */
      }
    }, 300);
  };
  await win.onMoved(report);
  await win.onResized(report);
}

void wire().catch((err) => console.warn('the dock window could not wire itself up:', err));

/* ---------------- terminal counts in the main window ---------------- */

// The main window's terminal manager is suspended while this window owns the
// terminals; a change here (created, closed) is its cue to re-list.
{
  let last: unknown = null;
  terminalHosts.subscribe(() => {
    const ws = selectActiveWorkspaceKey(useApp.getState());
    if (ws === null) return;
    const list = terminalHosts.terminals(ws.workspaceId);
    if (list === last) return;
    const lastIds = Array.isArray(last) ? (last as { id: string; state: string }[]).map((x) => x.id + x.state).join() : null;
    last = list;
    if (lastIds === list.map((x) => x.id + x.state).join()) return;
    sendToMain({ t: 'terminals_changed', workspaceId: ws.workspaceId });
  });
}

const host = document.getElementById('root');
if (!host) throw new Error('#root not found');

createRoot(host).render(
  <StrictMode>
    <DockApp />
  </StrictMode>,
);
