/**
 * Which workspace the window is looking at, as a host target.
 *
 * The answers come from the existing store, unchanged:
 *   - active session bucket   → `activeRuntime(s)` (`state/appView.ts`)
 *   - remote or local         → `bucket.remoteWorkspaceId` (`null` = local)
 *   - root                    → local: `activeWorkspaceOf(s)` (`init.workspace`,
 *                               else the path the bridge started the child in);
 *                               remote: the saved entry's `remotePath`
 *   - how to reach the host   → `s.remoteWorkspaces` entry + `s.sshHosts` host
 *
 * Pure functions over `AppStore`, so they work in a selector and in a test. A
 * selector that returns a *new object* each call re-renders forever under
 * zustand's identity check: use `useApp(activeWorkspaceIdOf)` (a string) in
 * components and call `hostTargetOf(useApp.getState())` when connecting.
 */
import { activeRuntime, activeWorkspaceOf, runtimeOf } from '@/state/appView';
import type { AppStore } from '@/state/store';
import type { WorkspaceTarget } from './connection';
import { workspaceIdOf } from './workspaceId';

/** The host target of one session's workspace, or `null` when it cannot be
 *  named (no session, no workspace yet, or a remote entry/host that has been
 *  deleted since the session started). */
export function hostTargetOfSession(s: AppStore, key: string | null): WorkspaceTarget | null {
  const bucket = runtimeOf(s, key);
  if (bucket === null) return null;
  const remoteId = bucket.remoteWorkspaceId;
  if (remoteId === null) return localHostTarget(bucket.session?.workspace ?? bucket.workspace);
  return remoteHostTarget(s, remoteId);
}

/** The host target of a local directory, or `null` for an empty path. */
export function localHostTarget(path: string): WorkspaceTarget | null {
  const root = path.trim();
  if (root === '') return null;
  return { workspaceId: workspaceIdOf(root, null), root, remoteWorkspaceId: null, connection: null };
}

/** The host target of a saved remote workspace, or `null` when the entry or
 *  its host no longer exists. */
export function remoteHostTarget(s: AppStore, remoteId: string): WorkspaceTarget | null {
  const entry = s.remoteWorkspaces.find((item) => item.id === remoteId);
  if (!entry) return null;
  const host = s.sshHosts.find((item) => item.id === entry.hostId);
  if (!host) return null;
  return {
    workspaceId: workspaceIdOf(entry.remotePath, remoteId),
    root: entry.remotePath,
    remoteWorkspaceId: remoteId,
    connection: {
      host: host.host,
      port: host.port,
      user: host.user,
      identityFiles: host.identityFiles,
      password: host.password ?? null,
      remoteBinary: entry.remoteBinary,
    },
  };
}

/**
 * The host target of a workspace known only by its id (a message from the
 * detached dock window names one). Remote ids are the saved entry's id; a
 * local id is derived from a path, so it is looked up among the saved
 * workspaces and the open sessions' directories. `null` when no such
 * workspace is known in this window.
 */
export function hostTargetOfWorkspaceId(s: AppStore, workspaceId: string): WorkspaceTarget | null {
  if (s.remoteWorkspaces.some((item) => item.id === workspaceId)) return remoteHostTarget(s, workspaceId);
  const paths = [...s.workspaces];
  for (const bucket of Object.values(s.sessions)) {
    if (bucket.remoteWorkspaceId !== null) continue;
    if (bucket.session?.workspace) paths.push(bucket.session.workspace);
    paths.push(bucket.workspace);
  }
  for (const path of paths) {
    const target = localHostTarget(path);
    if (target !== null && target.workspaceId === workspaceId) return target;
  }
  return null;
}

/** The host target of the workspace on screen. */
export function activeHostTarget(s: AppStore): WorkspaceTarget | null {
  // The detached dock window: the main window's workspace, as handed over.
  if (s.dockContext) return s.dockContext.target;
  return hostTargetOfSession(s, s.activeKey);
}

/** The workspace id of the screen — a string, so it is a safe selector. `null`
 *  when nothing is open. Does not require the remote entry to still exist. */
export function activeWorkspaceIdOf(s: AppStore): string | null {
  if (s.dockContext) return s.dockContext.key.workspaceId;
  const bucket = activeRuntime(s);
  if (bucket === null) return null;
  if (bucket.remoteWorkspaceId !== null) return bucket.remoteWorkspaceId;
  const root = activeWorkspaceOf(s).trim();
  return root === '' ? null : workspaceIdOf(root, null);
}
