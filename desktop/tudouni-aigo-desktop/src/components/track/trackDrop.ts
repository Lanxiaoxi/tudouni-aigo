/**
 * OS files dropped onto a Track's file trees ("Context files" / "Reference files").
 *
 * Same shape as `explorerDrop.ts`: the OS drop arrives once for the whole window
 * (`hooks/useFileDrop.ts`) with a position and no element, so this module turns
 * the position into "which folder of which tree" and hands the drop to the
 * mounted Track view. Module-level because the handler is a callback owned by a
 * mounted component, not something anybody draws.
 */
import { parentOf } from '@/state/workspaceDock/dataCache';

/** Where a drop on a Track tree lands: a Track-relative folder (`context`, `files/data`). */
export interface TrackDropTarget {
  dir: string;
}

export interface TrackDropHandler {
  hover(target: TrackDropTarget | null): void;
  drop(target: TrackDropTarget, paths: string[]): void;
}

// Only one Track view is on screen at a time; the last to mount wins.
let handler: TrackDropHandler | null = null;

export function registerTrackDrop(next: TrackDropHandler): () => void {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}

/** The drop target under an element, or `null` when it is not inside a writable Track tree. */
export function trackTargetOf(el: Element | null): TrackDropTarget | null {
  const tree = el?.closest<HTMLElement>('[data-track-drop]') ?? null;
  if (tree === null) return null;
  const section = tree.dataset.trackDrop ?? '';
  if (section === '') return null;
  const row = el?.closest<HTMLElement>('[data-track-path]') ?? null;
  if (row === null || !tree.contains(row)) return { dir: section };
  const path = row.dataset.trackPath ?? '';
  const dir = row.dataset.trackKind === 'dir' ? path : parentOf(path);
  // A file at the section's top level has the section itself as its parent.
  return { dir: dir === '' ? section : dir };
}

/** The target at a Tauri drag position (physical pixels) and its handler. */
export function trackDropAt(
  position: { x: number; y: number } | undefined,
): { target: TrackDropTarget; handler: TrackDropHandler } | null {
  if (position === undefined || handler === null || typeof document === 'undefined') return null;
  const scale = window.devicePixelRatio || 1;
  const target = trackTargetOf(document.elementFromPoint(position.x / scale, position.y / scale));
  return target === null ? null : { target, handler };
}

export function clearTrackHover(): void {
  handler?.hover(null);
}
