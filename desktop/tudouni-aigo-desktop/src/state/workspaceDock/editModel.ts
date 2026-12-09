/**
 * The Explorer's editing rules: which files may be edited here, what a name
 * typed into the tree may be, and how paths move when something is renamed or
 * deleted. Pure, so each rule can be asserted rather than clicked through.
 *
 * The writes themselves are the host's (`fs_write` / `fs_create` / `fs_rename`
 * / `fs_delete`, docs/spec/workspace-host-protocol.md). They are the person's
 * own actions and are not routed through the agent's approval policy.
 */
import type { PreviewState } from './previewModel';

/** The largest file the editor opens: one `fs_read` range (the host's cap),
 *  so the whole file is in hand before a single byte of it can be written. */
export const EDIT_MAX_BYTES = 1_048_576;

export type Eol = '\n' | '\r\n' | '\r';

/**
 * The line ending a file uses, judged by its first line break. The editor
 * works in `\n` and joins with this on save, so a CRLF file stays CRLF. A file
 * that mixes endings is saved with the first one it uses.
 */
export function detectEol(text: string): Eol {
  const i = text.search(/\r\n|\r|\n/);
  if (i < 0) return '\n';
  if (text[i] === '\n') return '\n';
  return text[i + 1] === '\n' ? '\r\n' : '\r';
}

export type Editability = 'ok' | 'no-capability' | 'not-text' | 'too-large';

/**
 * Whether the preview on screen may be switched to the editor. A preview that
 * only holds the first range of a file is fine as long as the whole file fits
 * in one read: the viewer re-reads it whole before editing.
 */
export function editability(preview: PreviewState | null, canWrite: boolean): Editability {
  if (!canWrite) return 'no-capability';
  if (preview === null || preview.status !== 'ok') return 'not-text';
  if (preview.size > EDIT_MAX_BYTES) return 'too-large';
  return 'ok';
}

/* ---------------- names typed into the tree ---------------- */

export type NameProblem = 'empty' | 'invalid' | 'dots';

/** Characters Windows refuses in a name, plus `\` (a separator there) and NUL.
 *  Refused everywhere: a workspace may be opened from either kind of machine. */
const INVALID_CHARS = /[\\<>:"|?*\u0000]/;

/**
 * What is wrong with a name for a new or renamed entry, or `null`. `/` is
 * allowed and means "inside these folders" (they are created as needed), so
 * every part between slashes is checked on its own.
 */
export function validateEntryName(name: string): NameProblem | null {
  const trimmed = name.trim();
  if (trimmed === '') return 'empty';
  if (INVALID_CHARS.test(trimmed)) return 'invalid';
  const parts = trimmed.split('/');
  if (parts.some((p) => p.trim() === '' || p === '.' || p === '..')) return 'dots';
  return null;
}

/** `dir` + typed `name` as a workspace path. `dir` `''` is the root. */
export function childPath(dir: string, name: string): string {
  const clean = name
    .trim()
    .split('/')
    .map((p) => p.trim())
    .join('/');
  return dir === '' ? clean : `${dir}/${clean}`;
}

/** The directory an entry is in; `''` for the root's children. */
export function parentOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** `path` is `root` itself or something inside it. */
export function isSameOrUnder(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`);
}

/** Where `path` is after `from` moved to `to`, or `null` if it did not move. */
export function remapPath(path: string, from: string, to: string): string | null {
  if (path === from) return to;
  if (path.startsWith(`${from}/`)) return to + path.slice(from.length);
  return null;
}

/** The directory a "new file" from a row's menu goes into: the row itself for
 *  a folder, the folder it is in for a file. */
export function createDirFor(path: string, kind: string): string {
  return kind === 'dir' ? path : parentOf(path);
}
