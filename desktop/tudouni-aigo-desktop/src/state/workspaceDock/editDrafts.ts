/**
 * Unsaved edits, kept per workspace and path for the life of the window.
 *
 * Choosing another file in the tree, or closing the preview, must not throw
 * away what somebody typed; asking "discard?" on every click would be worse.
 * So an editor that goes away while dirty leaves its text here, with the
 * version of the file it was based on, and reopening the file picks it up.
 *
 * The tree's rename and delete move and drop drafts through this module, and
 * an editor that is still open hears about it (`onDraftPathsChanged`) so that
 * it files its text under the new name — or nowhere, once the file is gone.
 */
import type { Eol } from './editModel';
import { isSameOrUnder, remapPath } from './editModel';

export interface Draft {
  text: string;
  /** The file's version when the edit started; sent as the save's base. */
  baseMtimeMs: number | undefined;
  baseSize: number;
  eol: Eol;
}

export type DraftPathChange =
  | { type: 'moved'; workspaceId: string; from: string; to: string }
  | { type: 'deleted'; workspaceId: string; path: string };

const drafts = new Map<string, Draft>();
const listeners = new Set<(change: DraftPathChange) => void>();
const editRequests = new Set<string>();

function keyOf(workspaceId: string, path: string): string {
  return `${workspaceId}\u0000${path}`;
}

function split(key: string): [string, string] {
  const i = key.indexOf('\u0000');
  return [key.slice(0, i), key.slice(i + 1)];
}

export function getDraft(workspaceId: string, path: string): Draft | null {
  return drafts.get(keyOf(workspaceId, path)) ?? null;
}

export function setDraft(workspaceId: string, path: string, draft: Draft): void {
  drafts.set(keyOf(workspaceId, path), draft);
  notifyChanged();
}

export function dropDraft(workspaceId: string, path: string): void {
  if (drafts.delete(keyOf(workspaceId, path))) notifyChanged();
}

/* The tab strip marks tabs with a kept draft. Drafts live outside the store,
 * and are filed as an editor unmounts — after the strip has already rendered
 * for the tab switch that caused it — so the strip subscribes. Kept apart from
 * `onDraftPathsChanged`, whose listeners act on moves and deletes. */
const changeListeners = new Set<() => void>();

export function onDraftsChanged(cb: () => void): () => void {
  changeListeners.add(cb);
  return () => {
    changeListeners.delete(cb);
  };
}

function notifyChanged(): void {
  for (const cb of [...changeListeners]) cb();
}

/** `from` (a file or a folder) was renamed to `to`. */
export function moveDrafts(workspaceId: string, from: string, to: string): void {
  for (const [key, draft] of [...drafts]) {
    const [ws, path] = split(key);
    if (ws !== workspaceId) continue;
    const next = remapPath(path, from, to);
    if (next === null) continue;
    drafts.delete(key);
    drafts.set(keyOf(ws, next), draft);
  }
  emit({ type: 'moved', workspaceId, from, to });
  notifyChanged();
}

/** `path` (a file or a folder) was deleted. */
export function dropDraftsUnder(workspaceId: string, path: string): void {
  for (const key of [...drafts.keys()]) {
    const [ws, p] = split(key);
    if (ws === workspaceId && isSameOrUnder(p, path)) drafts.delete(key);
  }
  for (const key of [...editRequests]) {
    const [ws, p] = split(key);
    if (ws === workspaceId && isSameOrUnder(p, path)) editRequests.delete(key);
  }
  emit({ type: 'deleted', workspaceId, path });
  notifyChanged();
}

export function onDraftPathsChanged(cb: (change: DraftPathChange) => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function emit(change: DraftPathChange): void {
  for (const cb of [...listeners]) cb(change);
}

/** Ask the viewer to open `path` in the editor once it has loaded (a file
 *  just created from the tree). Taken once. */
export function requestEdit(workspaceId: string, path: string): void {
  editRequests.add(keyOf(workspaceId, path));
}

export function takeEditRequest(workspaceId: string, path: string): boolean {
  return editRequests.delete(keyOf(workspaceId, path));
}

/** Tests only. */
export function resetDraftsForTests(): void {
  drafts.clear();
  listeners.clear();
  changeListeners.clear();
  editRequests.clear();
}
