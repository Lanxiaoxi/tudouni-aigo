/**
 * Track, as pure rules.
 *
 * Everything here is a decision the screens depend on and that is invisible
 * when wrong: which group a session row lands in, which Track a new session
 * joins by default, whether the runtime behind a workspace can be asked about
 * Tracks at all. They are functions of plain values so they can be asserted
 * without a window or a child process.
 *
 * Authority: docs/design/track.md (sections 6.3, 10) and
 * docs/design/track-contract.md.
 */
import {
  TRACK_MIN_PROTOCOL,
  type TrackActionKind,
  type TrackContextFile,
  type TrackResourceFile,
  type TrackStatus,
  type TrackSummary,
} from '@/protocol/types';

/* ============================================================
   Support: can this workspace be asked about Tracks?
   ============================================================ */

/** What a single `init.protocol` says about Track. `unknown` is "no handshake
 *  yet", which is not the same statement as "too old". */
export function trackSupportOf(protocol: number): 'yes' | 'old' | 'unknown' {
  if (!(protocol > 0)) return 'unknown';
  return protocol >= TRACK_MIN_PROTOCOL ? 'yes' : 'old';
}

/** One live session, reduced to what the availability rule reads. */
export interface TrackSessionFact {
  key: string;
  /** `trackWorkspaceKey` of the session's workspace. */
  wsKey: string;
  ready: boolean;
  protocol: number;
}

/**
 * Who can carry a Track message for one workspace.
 *
 *   - `ok`: a live session whose runtime speaks protocol 24; the focused one is
 *     preferred, because it is the one the person is looking at and the one
 *     whose answer they will see first.
 *   - `old`: there are live sessions here and every one of them runs a runtime
 *     below 24. The controls are hidden and the surface says the runtime is too
 *     old — a message sent anyway would be dropped silently.
 *   - `offline`: no live session in this workspace (or none has shaken hands).
 *     The Track surfaces are read-only and say why.
 */
export type TrackAvailability = { kind: 'ok'; key: string } | { kind: 'old' } | { kind: 'offline' };

export function trackAvailability(
  sessions: readonly TrackSessionFact[],
  wsKey: string | null,
  activeKey: string | null,
): TrackAvailability {
  if (wsKey === null) return { kind: 'offline' };
  const here = sessions.filter((item) => item.wsKey === wsKey && item.ready);
  const capable = here.filter((item) => trackSupportOf(item.protocol) === 'yes');
  if (capable.length > 0) {
    const focused = capable.find((item) => item.key === activeKey);
    return { kind: 'ok', key: (focused ?? capable[0]).key };
  }
  if (here.some((item) => trackSupportOf(item.protocol) === 'old')) return { kind: 'old' };
  return { kind: 'offline' };
}

/** The key the workspace's Track data is filed under: the same string the saved
 *  session list uses, so both are about the same place (machine included). */
export function trackWorkspaceKey(
  bucket: { workspace: string; session?: { workspace: string } | null; remoteWorkspaceId: string | null },
  keyOf: (workspace: string, remoteWorkspaceId: string | null) => string,
): string | null {
  const workspace = bucket.session?.workspace ?? bucket.workspace;
  if (workspace.trim() === '' && bucket.remoteWorkspaceId === null) return null;
  return keyOf(workspace, bucket.remoteWorkspaceId);
}

/* ============================================================
   Default Track for a new session (track.md 6.3)
   ============================================================ */

/** The Track a session says it belongs to. */
export interface TrackRef {
  id: string;
  status: TrackStatus | 'missing' | 'broken';
}

export type DefaultTrackWhy =
  /** The focused session is in an active Track. */
  | 'focused'
  /** The focused session is in a Track that does not take new sessions by default. */
  | 'focused-inactive'
  /** No Track on the focused session; the workspace's last explicit choice. */
  | 'last'
  | 'none';

/** A Track a new session may join by default. */
export function isJoinable(track: TrackSummary | undefined): track is TrackSummary {
  return track !== undefined && track.broken === '' && track.status === 'active';
}

/** What letting a card go over a board lane means. The names double as the
 *  catalogue's `track.drop.verb.*` keys. */
export type TrackDropVerb = 'pause' | 'resume' | 'archive' | 'reopen' | 'reopenPause';

export type TrackDrop =
  /** Lifecycle verbs run in order, stopping at the first refusal. */
  | { kind: 'actions'; actions: TrackActionKind[]; verb: Exclude<TrackDropVerb, 'archive'> }
  /** Archiving asks first (member sessions stop getting the Track's context),
   *  so the drop opens the same confirm the menu's Archive opens. */
  | { kind: 'archive'; verb: 'archive' };

/**
 * What dropping a Track of status `from` on the lane `to` does, or `null` when
 * nothing. The gesture adds no verb of its own: every plan is the runtime's
 * `pause`/`resume`/`archive`/`reopen` (internal/track `next`). The one lane the
 * state machine has no single edge for is archived -> paused, which is a reopen
 * followed by a pause.
 */
export function trackDropFor(from: TrackStatus, to: TrackStatus): TrackDrop | null {
  if (from === to) return null;
  if (to === 'archived') return { kind: 'archive', verb: 'archive' };
  if (from === 'active') return { kind: 'actions', actions: ['pause'], verb: 'pause' };
  if (from === 'paused') return { kind: 'actions', actions: ['resume'], verb: 'resume' };
  return to === 'active'
    ? { kind: 'actions', actions: ['reopen'], verb: 'reopen' }
    : { kind: 'actions', actions: ['reopen', 'pause'], verb: 'reopenPause' };
}

/**
 * Which Track the new-session button joins.
 *
 *   1. The focused session is in an active Track: that Track.
 *   2. The focused session is in a paused Track: **none**. A paused Track is
 *      "set aside"; inheriting it from whatever you happen to be looking at
 *      would quietly keep feeding a shelved topic. It stays reachable from the
 *      dropdown.
 *   3. The focused session is in no Track (or there is none): the workspace's
 *      last explicitly chosen Track, if it is still an active one.
 *   4. Otherwise none.
 *
 * A focused session in an archived or vanished Track is treated like rule 2: it
 * belongs to a Track, just not one that takes new work, so the last choice is
 * not substituted behind the person's back.
 *
 * `focused.status` is only the fallback for a Track list that has not arrived:
 * when the list knows the Track, the list's status wins (it is fresher than the
 * session's handshake).
 */
export function defaultTrackFor(
  focused: TrackRef | null,
  tracks: readonly TrackSummary[],
  last: string | null,
): { id: string | null; why: DefaultTrackWhy } {
  if (focused !== null) {
    const known = tracks.find((track) => track.id === focused.id);
    if (known !== undefined) {
      return isJoinable(known) ? { id: known.id, why: 'focused' } : { id: null, why: 'focused-inactive' };
    }
    // The list has no such Track. Trust the handshake only when it said active
    // and the list simply has not arrived; an empty-but-loaded list means gone,
    // which the caller expresses by `status: 'missing'`.
    return focused.status === 'active' && tracks.length === 0
      ? { id: focused.id, why: 'focused' }
      : { id: null, why: 'focused-inactive' };
  }
  if (last !== null && isJoinable(tracks.find((track) => track.id === last))) {
    return { id: last, why: 'last' };
  }
  return { id: null, why: 'none' };
}

/* ============================================================
   The left rail's grouping (track.md 10.1)
   ============================================================ */

/** What grouping reads off a saved-session row. */
export interface GroupRow {
  id: string;
  /** Epoch seconds, as the runtime reports it. */
  modifiedAt: number | null;
  trackId?: string | null;
}

export interface TrackBucket<T> {
  track: TrackSummary;
  rows: T[];
  /** Epoch ms of the newest thing that happened in the group. */
  activity: number;
}

export interface TrackSections<T> {
  active: TrackBucket<T>[];
  paused: TrackBucket<T>[];
  /** Sessions in no Track, or in one that cannot be drawn as a group. */
  none: T[];
  archived: TrackBucket<T>[];
}

/** The newest moment in a group: a member's last message or the Track's own
 *  last metadata write, whichever is later. */
export function activityOf<T extends GroupRow>(track: TrackSummary, rows: readonly T[]): number {
  let latest = track.updated_at_ms > 0 ? track.updated_at_ms : track.created_at_ms;
  for (const row of rows) {
    if (row.modifiedAt !== null && row.modifiedAt * 1000 > latest) latest = row.modifiedAt * 1000;
  }
  return latest;
}

/**
 * Split rows into the rail's four sections.
 *
 * Order: active Tracks by recent activity, then paused, then the sessions in no
 * Track, then (folded) the archived ones. A Track with no member session is
 * still a group — it is where "new session in this Track" lives.
 *
 * `loaded` false means the Track list has not arrived: nothing can be grouped
 * and every row is "in no Track", which beats drawing a row under a Track id
 * nobody can name yet. A row whose Track is broken, or is not in the list
 * (deleted), is also in no Track — the runtime clears such bindings lazily and
 * the rail must not wait for it.
 */
export function groupByTrack<T extends GroupRow>(
  rows: readonly T[],
  tracks: readonly TrackSummary[],
  loaded: boolean,
): TrackSections<T> {
  const usable = loaded ? tracks.filter((track) => track.broken === '') : [];
  const byId = new Map(usable.map((track) => [track.id, track]));
  const members = new Map<string, T[]>();
  const none: T[] = [];
  for (const row of rows) {
    const id = row.trackId ?? null;
    if (id !== null && byId.has(id)) {
      const list = members.get(id);
      if (list === undefined) members.set(id, [row]);
      else list.push(row);
    } else {
      none.push(row);
    }
  }
  const buckets = usable.map((track): TrackBucket<T> => {
    const list = members.get(track.id) ?? [];
    return { track, rows: list, activity: activityOf(track, list) };
  });
  const byRecent = (a: TrackBucket<T>, b: TrackBucket<T>) =>
    b.activity - a.activity || a.track.title.localeCompare(b.track.title);
  return {
    active: buckets.filter((item) => item.track.status === 'active').sort(byRecent),
    paused: buckets.filter((item) => item.track.status === 'paused').sort(byRecent),
    none,
    archived: buckets
      .filter((item) => item.track.status === 'archived')
      .sort((a, b) => b.track.archived_at_ms - a.track.archived_at_ms || byRecent(a, b)),
  };
}

/** Whether a rail group is folded. An unset group takes its default (the archived
 *  group starts folded); a stored value is always the person's own choice. */
export function isFolded(folds: Readonly<Record<string, boolean>>, key: string, defaultFolded = false): boolean {
  return folds[key] ?? defaultFolded;
}

/** A live session, reduced to what member counting reads. */
export interface LiveMember {
  sessionId: string | null;
  trackId: string | null;
}

/**
 * How many sessions each Track has. The runtime does not count (the membership
 * lives in each session's own metadata), so this is derived from the two things
 * this window knows: the saved list's rows and the live buckets. A live bucket
 * wins over the saved row for the same session id, because its `track` is the
 * runtime's latest answer (a bind that the file has not caught up with yet).
 */
export function memberCounts(
  rows: readonly GroupRow[],
  live: readonly LiveMember[],
): Map<string, number> {
  const trackOf = new Map<string, string | null>();
  for (const row of rows) trackOf.set(row.id, row.trackId ?? null);
  for (const item of live) {
    if (item.sessionId !== null && item.sessionId !== '') trackOf.set(item.sessionId, item.trackId);
  }
  const counts = new Map<string, number>();
  for (const id of trackOf.values()) {
    if (id !== null) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

/* ============================================================
   Files inside one Track
   ============================================================ */

export type TrackSection = 'context' | 'files';

export interface TrackTreeNode {
  /** The segment's own name. */
  name: string;
  /** Path relative to the Track root: `context/notes/a.md`. */
  path: string;
  kind: 'dir' | 'file';
  size: number;
  mtimeMs: number;
  children: TrackTreeNode[];
}

/** A file list in the runtime's flat form, folded into a tree. Directories first,
 *  then names; the runtime's own order (path, lexicographic) is what the flat
 *  lists keep. */
export function buildTrackTree(
  files: readonly (TrackContextFile | TrackResourceFile)[],
  section: TrackSection,
  /** Folders (Track-relative, `context/notes`) to draw even with no file in
   *  them. The runtime's lists name files only, so an empty folder a person
   *  just made would otherwise not exist on screen. */
  dirs: readonly string[] = [],
): TrackTreeNode[] {
  const root: TrackTreeNode = { name: '', path: section, kind: 'dir', size: 0, mtimeMs: 0, children: [] };
  const prefix = `${section}/`;
  for (const dir of dirs) {
    if (!dir.startsWith(prefix)) continue;
    const parts = dir.slice(prefix.length).split('/').filter((part) => part !== '');
    let node = root;
    parts.forEach((part, index) => {
      let next = node.children.find((child) => child.name === part && child.kind === 'dir');
      if (next === undefined) {
        next = {
          name: part,
          path: `${section}/${parts.slice(0, index + 1).join('/')}`,
          kind: 'dir',
          size: 0,
          mtimeMs: 0,
          children: [],
        };
        node.children.push(next);
      }
      node = next;
    });
  }
  for (const file of files) {
    if (!file.path.startsWith(prefix)) continue;
    const parts = file.path.slice(prefix.length).split('/').filter((part) => part !== '');
    if (parts.length === 0) continue;
    let node = root;
    parts.forEach((part, index) => {
      const path = `${section}/${parts.slice(0, index + 1).join('/')}`;
      const leaf = index === parts.length - 1;
      let next = node.children.find((child) => child.name === part && child.kind === (leaf ? 'file' : 'dir'));
      if (next === undefined) {
        next = {
          name: part,
          path,
          kind: leaf ? 'file' : 'dir',
          size: leaf ? file.size : 0,
          mtimeMs: leaf ? file.mtime_ms : 0,
          children: [],
        };
        node.children.push(next);
      }
      if (!leaf && file.mtime_ms > next.mtimeMs) next.mtimeMs = file.mtime_ms;
      node = next;
    });
  }
  const order = (nodes: TrackTreeNode[]): void => {
    nodes.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1));
    for (const node of nodes) order(node.children);
  };
  order(root.children);
  return root.children;
}

/** The files changed most recently, newest first. A convenience for the
 *  header's "recent" list — it is the files' own mtimes, not an audit log. */
export function recentFiles(
  context: readonly TrackContextFile[],
  resources: readonly TrackResourceFile[],
  limit: number,
): { path: string; mtimeMs: number }[] {
  return [...context, ...resources]
    .map((file) => ({ path: file.path, mtimeMs: file.mtime_ms }))
    .sort((a, b) => b.mtimeMs - a.mtimeMs || a.path.localeCompare(b.path))
    .slice(0, Math.max(0, limit));
}

/**
 * A path the Track view may touch, or null.
 *
 * Every file operation goes through the workspace host, which will happily act
 * on any path inside the workspace — so the **Track's own boundary** is this
 * function's job: relative, forward slashes, no `..`, no empty segment, and
 * under `context/` or `files/`. It is checked on the way in so that a stray
 * entry in a list can never become a write outside the Track.
 */
export function trackRelPath(rel: string): { section: TrackSection; rel: string } | null {
  if (rel === '' || rel.includes('\\') || rel.includes('\0') || rel.startsWith('/')) return null;
  const parts = rel.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return null;
  if (parts.length < 2) return null;
  const section = parts[0];
  if (section !== 'context' && section !== 'files') return null;
  return { section, rel };
}

/** `<root>/<rel>`, or null when `rel` is outside the Track or `root` is not a
 *  Track root (`.tudouni/tracks/<id>`). */
export function trackFilePath(root: string, rel: string): string | null {
  if (!/^\.tudouni\/tracks\/tr-[a-z0-9]{4,16}-[a-z0-9]{6}$/.test(root)) return null;
  return trackRelPath(rel) === null ? null : `${root}/${rel}`;
}

/** The directory (under `root`) a new file or an upload goes to. `dirRel` is
 *  `context`, `files` or a folder below one of them. */
export function trackDirPath(root: string, dirRel: string): string | null {
  return trackFilePath(root, `${dirRel}/x`) === null ? null : `${root}/${dirRel}`;
}

/** Whether an id is a Track id (`tr-<base36>-<6 chars>`). */
export function isTrackId(id: string): boolean {
  return /^tr-[a-z0-9]{4,16}-[a-z0-9]{6}$/.test(id);
}

/** Title as the runtime accepts it: trimmed, 1..80 characters, one line. */
export const TRACK_TITLE_MAX = 80;
export function validateTrackTitle(raw: string): 'empty' | 'long' | 'multiline' | null {
  const title = raw.trim();
  if (title === '') return 'empty';
  if (/[\r\n]/.test(title)) return 'multiline';
  if ([...title].length > TRACK_TITLE_MAX) return 'long';
  return null;
}
