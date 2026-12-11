/**
 * What removing a workspace from the list does to its Dock resources
 * (docs/design/workspace-dock.md 9.4: "closing a workspace handles its
 * terminals explicitly").
 *
 * Kept apart from `dockActions.ts` on purpose: this module pulls in the real
 * terminal manager (and with it xterm), which the pure helpers and their tests
 * must not need.
 */
import { hostTargetOfWorkspaceId, workspaceHosts } from '@/workspaceHost';
import { useApp } from '@/state/store';
import { forgetWorkspaceData } from '@/state/workspaceDock/dataCache';
import { terminalHosts } from './terminal/hostManager';
import { dockWindowOps } from '@/state/workspaceDock/windowRole';

/** Terminals of this workspace that still have a live process. */
export function runningTerminalCount(workspaceId: string): number {
  return terminalHosts.terminals(workspaceId).filter((term) => term.state === 'running').length;
}

/**
 * The detached dock window changed a workspace's terminals. While it owns
 * them this window's manager is suspended, and only `TerminalDock` (which is
 * not drawn here then) ever binds a workspace: without this, a workspace first
 * used in the dock window would count zero terminals here, and removing it
 * would end its running commands without asking (dock-detached-window.md §8).
 *
 * Binding while suspended only reconciles; it never attaches. The host exists
 * (the dock window is talking to it), so connecting here joins it rather than
 * starting one.
 */
export async function followDetachedTerminals(workspaceId: string): Promise<void> {
  if (!terminalHosts.suspended) {
    await terminalHosts.sync(workspaceId);
    return;
  }
  const target = hostTargetOfWorkspaceId(useApp.getState(), workspaceId);
  if (target === null) return;
  const client = workspaceHosts.clientFor(target);
  if (!client.isReady) await client.connect();
  await terminalHosts.open(target);
}

/** `runningTerminalCount` after a fresh look at the host when the terminals
 *  are owned elsewhere (the count is only as good as the last reconcile). */
export async function refreshedRunningTerminalCount(workspaceId: string): Promise<number> {
  if (terminalHosts.suspended) await terminalHosts.sync(workspaceId).catch(() => undefined);
  return runningTerminalCount(workspaceId);
}

/**
 * Let go of everything the Dock holds for a workspace, then end its host.
 *
 * The caller has already asked the person when `runningTerminalCount` is not
 * zero: the host's terminals die with it. Order matters: the manager is
 * released first so it does not see the host going away as a failure to report.
 */
export async function closeWorkspaceResources(workspaceId: string): Promise<void> {
  // The detached dock holds its own client and terminal views for this
  // workspace; it lets them go before the host ends (a no-op when docked).
  dockWindowOps().workspaceClosed(workspaceId);
  terminalHosts.disposeWorkspace(workspaceId);
  forgetWorkspaceData(workspaceId);
  useApp.getState().forgetWorkspaceUi(workspaceId);
  // A host that is already gone is the state we want; nothing to report.
  await workspaceHosts.close(workspaceId).catch(() => undefined);
}
