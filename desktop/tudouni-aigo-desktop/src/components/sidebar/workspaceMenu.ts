/**
 * What a workspace row's context menu offers, decided apart from the markup.
 *
 * The rail row is a large component with a lot of store reads; the rules for
 * "which items exist, which are greyed out, and why" are the part that is easy
 * to get subtly wrong (a "Remove" on the row that is on screen, a "Disconnect"
 * under a running turn), so they live here as plain functions a test can drive.
 * The component only maps an entry to a label and an icon.
 *
 * Also here: the per-remote-workspace session facts the rail needs (which
 * session is lost, which is live and whether it is mid-turn). They are read
 * through a compact string, like the rail's other selectors, because a selector
 * that returns a fresh object re-renders forever under zustand's identity check.
 */
import { hasRunningTurn } from '@/state/entries';
import type { AppStore } from '@/state/store';
import type { ConnectionPhase, ConnectionState } from '@/state/types';

/* ============================================================
   Menu entries
   ============================================================ */

export type WorkspaceMenuId =
  | 'reconnect'
  | 'disconnect'
  | 'open'
  | 'newSession'
  | 'install'
  | 'manageHosts'
  | 'copySsh'
  | 'copyRemotePath'
  | 'reveal'
  | 'copyPath'
  | 'addToList'
  | 'remove';

/** Why an item is disabled, as a closed set so the component can map each to a
 *  translated sentence (a tooltip is the only place the reason is said). */
export type WorkspaceMenuWhy = 'turnRunning' | 'boardOrDialog' | 'installUnavailable';

export interface WorkspaceMenuEntry {
  id: WorkspaceMenuId;
  disabled: boolean;
  why: WorkspaceMenuWhy | null;
  separatorBefore: boolean;
}

function entry(
  id: WorkspaceMenuId,
  disabled = false,
  why: WorkspaceMenuWhy | null = null,
  separatorBefore = false,
): WorkspaceMenuEntry {
  return { id, disabled, why: disabled ? why : null, separatorBefore };
}

export interface RemoteMenuInput {
  /** The row is the workspace on screen. */
  isCurrent: boolean;
  /** A blocking modal or panel is up (`railBlocked`). */
  blocked: boolean;
  /** `blocked`, or the session board is up: the two acts that change which
   *  sessions exist are forbidden there. */
  blockedByBoard: boolean;
  /** Some session of this workspace is `interrupted` or `failed`. */
  hasLost: boolean;
  /** Some session of this workspace is connected. */
  hasReady: boolean;
  /** That connected session is in the middle of a turn. */
  readyBusy: boolean;
  /** An install for this entry is in flight. */
  installing: boolean;
  /** The entry's SSH host record still exists (the address can be named). */
  hasHost: boolean;
}

export function remoteMenuEntries(input: RemoteMenuInput): WorkspaceMenuEntry[] {
  const out: WorkspaceMenuEntry[] = [];
  if (input.hasLost) out.push(entry('reconnect', input.blocked));
  // Ending a link under a running turn would abandon it with no way back, so it
  // is refused with a reason rather than hidden.
  if (input.hasReady) out.push(entry('disconnect', input.blocked || input.readyBusy, 'turnRunning'));
  if (!input.isCurrent) out.push(entry('open', input.blocked));
  out.push(entry('newSession', input.blockedByBoard, 'boardOrDialog'));
  // The same rule as the row's own download button.
  out.push(entry('install', input.blocked || input.isCurrent || input.installing, 'installUnavailable'));
  out.push(entry('manageHosts', input.blocked));
  if (input.hasHost) out.push(entry('copySsh'));
  out.push(entry('copyRemotePath'));
  // The row on screen cannot be removed: its session would be left standing on
  // a workspace that no longer exists in the list.
  if (!input.isCurrent) out.push(entry('remove', input.blocked, null, true));
  return out;
}

export interface LocalMenuInput {
  isCurrent: boolean;
  blocked: boolean;
  blockedByBoard: boolean;
  /** The path is a row the person saved (as opposed to the directory the app
   *  merely started in). */
  bookmarked: boolean;
  /** The shell can show a file in the OS file manager (the desktop host). */
  canReveal: boolean;
}

export function localMenuEntries(input: LocalMenuInput): WorkspaceMenuEntry[] {
  const out: WorkspaceMenuEntry[] = [];
  if (!input.isCurrent) out.push(entry('open', input.blocked));
  out.push(entry('newSession', input.blockedByBoard, 'boardOrDialog'));
  if (input.canReveal) out.push(entry('reveal'));
  out.push(entry('copyPath'));
  if (!input.bookmarked) out.push(entry('addToList', input.blocked, null, true));
  else if (!input.isCurrent) out.push(entry('remove', input.blocked, null, true));
  return out;
}

/* ============================================================
   Per-remote-workspace session facts
   ============================================================ */

export function isLostPhase(phase: ConnectionPhase): boolean {
  return phase === 'interrupted' || phase === 'failed';
}

export interface RemoteRowFacts {
  /** A session of this workspace whose link is gone; the one on screen first. */
  lostKey: string | null;
  lost: ConnectionState | null;
  /** A connected session of this workspace, and whether it is mid-turn. */
  readyKey: string | null;
  readyBusy: boolean;
}

const FIELD = '\u0000';
const RECORD = '\u0001';

/** Encodes the facts of every remote workspace that has a session, as one
 *  string, so it can be a zustand selector result. See `parseRemoteRowFacts`. */
export function remoteRowFactsKey(s: Pick<AppStore, 'sessions' | 'order' | 'activeKey'>): string {
  const keys =
    s.activeKey !== null && s.order.includes(s.activeKey)
      ? [s.activeKey, ...s.order.filter((key) => key !== s.activeKey)]
      : s.order;
  const byId = new Map<string, { lostKey: string; phase: string; problem: string; readyKey: string; busy: string }>();
  for (const key of keys) {
    const bucket = s.sessions[key];
    if (!bucket || bucket.remoteWorkspaceId === null) continue;
    const id = bucket.remoteWorkspaceId;
    const facts = byId.get(id) ?? { lostKey: '', phase: '', problem: '', readyKey: '', busy: '0' };
    const { phase, problem } = bucket.connection;
    if (facts.lostKey === '' && isLostPhase(phase)) {
      facts.lostKey = key;
      facts.phase = phase;
      facts.problem = problem ?? '';
    }
    if (facts.readyKey === '' && phase === 'ready') {
      facts.readyKey = key;
      facts.busy = hasRunningTurn(bucket.entries) ? '1' : '0';
    }
    byId.set(id, facts);
  }
  return [...byId.entries()]
    .map(([id, f]) => [id, f.lostKey, f.phase, f.problem, f.readyKey, f.busy].join(FIELD))
    .join(RECORD);
}

export function parseRemoteRowFacts(encoded: string): Map<string, RemoteRowFacts> {
  const out = new Map<string, RemoteRowFacts>();
  if (encoded === '') return out;
  for (const record of encoded.split(RECORD)) {
    const [id = '', lostKey = '', phase = '', problem = '', readyKey = '', busy = '0'] = record.split(FIELD);
    if (id === '') continue;
    out.set(id, {
      lostKey: lostKey === '' ? null : lostKey,
      lost:
        lostKey === ''
          ? null
          : { phase: phase as ConnectionPhase, problem: problem === '' ? null : problem },
      readyKey: readyKey === '' ? null : readyKey,
      readyBusy: busy === '1',
    });
  }
  return out;
}
