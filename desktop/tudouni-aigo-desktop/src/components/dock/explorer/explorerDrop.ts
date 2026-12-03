/**
 * OS files dropped onto the Explorer's file tree.
 *
 * The OS drop arrives once for the whole window (`hooks/useFileDrop.ts`, through
 * Tauri's `onDragDropEvent`, which carries a position but no target element).
 * This module turns the position into "which folder of which workspace's tree"
 * and hands the drop to the mounted Explorer that owns it. A drop anywhere else
 * keeps going to the composer, as before.
 *
 * Module-level rather than store state for the reason `setDropOverride` is: the
 * handler is a callback owned by a mounted component, not something anybody draws.
 */
import { parentOf } from '@/state/workspaceDock/dataCache';

/** Where a drop on the tree lands: a workspace and a folder in it (`''` = root). */
export interface ExplorerDropTarget {
  workspaceId: string;
  dir: string;
  /** The row under the pointer (a folder, or the file whose folder is the target), or `null` for blank space. */
  rowPath: string | null;
}

/** What a mounted Explorer does with a drag over it and a drop on it. */
export interface ExplorerDropHandler {
  hover(target: ExplorerDropTarget | null): void;
  drop(target: ExplorerDropTarget, paths: string[]): void;
}

const handlers = new Map<string, ExplorerDropHandler>();

/** Register the Explorer of `workspaceId`; returns the unregister. */
export function registerExplorerDrop(workspaceId: string, handler: ExplorerDropHandler): () => void {
  handlers.set(workspaceId, handler);
  return () => {
    if (handlers.get(workspaceId) === handler) handlers.delete(workspaceId);
  };
}

/**
 * The folder a tree row stands for: a folder is itself, a file is its parent.
 * Pure, so the rule is testable without a DOM.
 */
export function dropDirOf(rowPath: string, kind: string): string {
  return kind === 'dir' ? rowPath : parentOf(rowPath);
}

/** The drop target under an element, or `null` when it is not inside an Explorer. */
export function explorerTargetOf(el: Element | null): ExplorerDropTarget | null {
  const explorer = el?.closest<HTMLElement>('[data-explorer-workspace]') ?? null;
  if (explorer === null) return null;
  const workspaceId = explorer.dataset.explorerWorkspace ?? '';
  if (workspaceId === '') return null;
  const row = el?.closest<HTMLElement>('[data-tree-path]') ?? null;
  if (row === null || !explorer.contains(row)) return { workspaceId, dir: '', rowPath: null };
  const path = row.dataset.treePath ?? '';
  return { workspaceId, dir: dropDirOf(path, row.dataset.treeKind ?? 'file'), rowPath: path };
}

/**
 * The target at a drag position as Tauri reports it — **physical** pixels from
 * the webview's top-left — and the handler that owns it. `null` when the
 * position is not over a mounted Explorer.
 */
export function explorerDropAt(
  position: { x: number; y: number } | undefined,
): { target: ExplorerDropTarget; handler: ExplorerDropHandler } | null {
  if (position === undefined || typeof document === 'undefined') return null;
  const scale = window.devicePixelRatio || 1;
  const target = explorerTargetOf(document.elementFromPoint(position.x / scale, position.y / scale));
  if (target === null) return null;
  const handler = handlers.get(target.workspaceId);
  return handler ? { target, handler } : null;
}

/** Tell every Explorer the drag is no longer over it. */
export function clearExplorerHover(): void {
  for (const handler of handlers.values()) handler.hover(null);
}
