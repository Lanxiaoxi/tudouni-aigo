/**
 * The Track view's file operations, over the workspace host.
 *
 * A person's own edits to `context/` and `files/` are **not** Track protocol
 * messages: the runtime owns the lifecycle (`track_action`) and the injection, and
 * the files are ordinary workspace files, so they go through the same `fs_*`
 * requests the Explorer uses (docs/design/track.md, revision at the top). Agents
 * cannot write there (`.tudouni/` is control plane); a person at the keyboard can.
 *
 * Every path is built by `trackFilePath`, which keeps the operation inside
 * `.tudouni/tracks/<id>/context|files/` whatever a list entry or a typed name
 * says — the host only knows "inside the workspace".
 */
import { trackDirPath, trackFilePath } from './model';

/** The slice of `WorkspaceHostClient` these functions use; a test hands in a fake. */
export interface TrackFileClient {
  fsRead(
    path: string,
    range?: { offset?: number; limit?: number },
  ): Promise<{
    content: string;
    size: number;
    status: 'ok' | 'binary' | 'non_utf8';
    truncated: boolean;
    mtime_ms?: number;
    mime: string;
  }>;
  fsWrite(
    path: string,
    content: string,
    base?: { mtimeMs?: number; size?: number },
  ): Promise<{ mtime_ms: number; size: number }>;
  fsCreate(path: string, kind?: 'file' | 'dir'): Promise<unknown>;
  fsRename(from: string, to: string): Promise<unknown>;
  fsDelete(path: string): Promise<void>;
}

/** A refusal that is ours (a path outside the Track), as opposed to the host's. */
export class TrackPathError extends Error {
  readonly code = 'outside_track';
  constructor(path: string) {
    super(`${path} is outside the Track's context/ and files/ folders`);
    this.name = 'TrackPathError';
  }
}

function inside(root: string, rel: string): string {
  const path = trackFilePath(root, rel);
  if (path === null) throw new TrackPathError(rel);
  return path;
}

/** What the viewer needs to draw and later save one file. */
export type TrackFileText =
  | { kind: 'text'; text: string; size: number; mtimeMs: number | null; truncated: boolean }
  | { kind: 'binary'; size: number; mime: string }
  | { kind: 'non_utf8'; size: number };

/** Most of a file the editor will take (the same cap the Explorer's editor has). */
export const TRACK_EDIT_MAX_BYTES = 1_048_576;

export async function readTrackFile(
  client: TrackFileClient,
  root: string,
  rel: string,
): Promise<TrackFileText> {
  const data = await client.fsRead(inside(root, rel), { limit: TRACK_EDIT_MAX_BYTES });
  if (data.status === 'binary') return { kind: 'binary', size: data.size, mime: data.mime };
  if (data.status === 'non_utf8') return { kind: 'non_utf8', size: data.size };
  return {
    kind: 'text',
    text: data.content,
    size: data.size,
    mtimeMs: typeof data.mtime_ms === 'number' ? data.mtime_ms : null,
    truncated: data.truncated,
  };
}

/** Save with the conflict check: the base is what the editor last read, so a file
 *  somebody else changed since is refused by the host (`conflict`) and nothing is
 *  written. Returns the new mtime/size to use as the next base. */
export async function saveTrackFile(
  client: TrackFileClient,
  root: string,
  rel: string,
  text: string,
  base: { mtimeMs: number | null; size: number },
): Promise<{ mtimeMs: number; size: number }> {
  const written = await client.fsWrite(inside(root, rel), text, {
    ...(base.mtimeMs !== null ? { mtimeMs: base.mtimeMs } : {}),
    size: base.size,
  });
  return { mtimeMs: written.mtime_ms, size: written.size };
}

/** A new empty file or folder; a name with `/` creates the folders (the host does). */
export async function createTrackEntry(
  client: TrackFileClient,
  root: string,
  dirRel: string,
  name: string,
  kind: 'file' | 'dir' = 'file',
): Promise<string> {
  const dir = trackDirPath(root, dirRel);
  if (dir === null) throw new TrackPathError(dirRel);
  const rel = `${dirRel}/${name.trim()}`;
  await client.fsCreate(inside(root, rel), kind);
  return rel;
}

/** The slice of the host client `listTrackDirs` uses. */
export interface TrackDirClient {
  fsList(path: string): Promise<{ entries: { path: string; kind: string }[] }>;
}

/** Most folders `listTrackDirs` walks: a bound, not a feature. */
export const TRACK_DIRS_MAX = 200;

/**
 * Every folder under `context/` and `files/`, Track-relative. The runtime's
 * detail lists files only, so this is how an empty folder reaches the tree.
 * A section that does not exist yet (fresh Track) is simply empty.
 */
export async function listTrackDirs(client: TrackDirClient, root: string): Promise<string[]> {
  const found: string[] = [];
  const queue: string[] = ['context', 'files'];
  while (queue.length > 0 && found.length < TRACK_DIRS_MAX) {
    const rel = queue.shift() as string;
    const dir = trackDirPath(root, rel);
    if (dir === null) continue;
    let entries: { path: string; kind: string }[];
    try {
      entries = (await client.fsList(dir)).entries;
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.kind !== 'dir' || !entry.path.startsWith(`${root}/`)) continue;
      const child = entry.path.slice(root.length + 1);
      if (trackFilePath(root, child) === null) continue;
      found.push(child);
      queue.push(child);
    }
  }
  return found.slice(0, TRACK_DIRS_MAX);
}

export async function renameTrackFile(
  client: TrackFileClient,
  root: string,
  rel: string,
  nextName: string,
): Promise<string> {
  const slash = rel.lastIndexOf('/');
  const nextRel = `${rel.slice(0, slash)}/${nextName.trim()}`;
  await client.fsRename(inside(root, rel), inside(root, nextRel));
  return nextRel;
}

export async function deleteTrackFile(client: TrackFileClient, root: string, rel: string): Promise<void> {
  await client.fsDelete(inside(root, rel));
}
