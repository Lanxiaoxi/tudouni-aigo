import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSlidingHighlight } from '@/hooks/useSlidingHighlight';
import {
  closeWorkspaceResources,
  refreshedRunningTerminalCount,
  runningTerminalCount,
} from '@/components/dock/closeWorkspace';
import { CloseWorkspaceConfirm, type PendingWorkspaceClose } from '@/components/dock/CloseWorkspaceConfirm';
import { workspaceIdOf } from '@/workspaceHost';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Archive, ArchiveRestore, ChevronDown, ChevronRight, Copy, Layers, Download, FolderOpen, FolderPlus, Folder, MessageSquare, Network, Pencil, Plus, Search, Server, RefreshCw, Star, Trash2, Unplug, Wrench, X } from 'lucide-react';
import { ContextMenu, type MenuItem } from '@/components/dock/ContextMenu';
import { SESSION_META_MIN_PROTOCOL } from '@/protocol/types';
import { SESSION_TITLE_MAX } from '@/state/slices/modals';
import {
  activeRuntime,
  activeWorkspaceOf,
  railBlocked,
  screenIsRemote,
  selectLiveOnlyKey,
  selectLiveSessionIdsKey,
  selectRowStatusKey,
  selectSavedSessionsOf,
  selectWorkspaceAttentionKey,
  useApp,
  type ConnectionPhase,
  type InstallStatus,
  type RowStatus,
} from '@/state/store';
import { SessionDot } from '@/components/sidebar/SessionDot';
import { FixedGroupHead, NewSessionSplit, TrackGroupHead, TrackTag } from '@/components/track/RailTracks';
import { describeTrackFailure, useTrackedRows, useWorkspaceTracks } from '@/components/track/useTracks';
import { selectTrackAvail } from '@/state/selectors/tracks';
import { groupByTrack, isFolded, type TrackBucket } from '@/track/model';
import type { VmSessionListItem } from '@/runtime/adapt';
import { useT } from '@/i18n/useT';
import { checkWorkspace, chooseWorkspaceDirectory, isHosted, revealLocalFile, searchSessions, type SessionSearchHit } from '@/runtime/tauri';
import { copyText } from '@/utils/clipboard';
import {
  isLostPhase,
  localMenuEntries,
  parseRemoteRowFacts,
  remoteMenuEntries,
  remoteRowFactsKey,
  type WorkspaceMenuEntry,
  type WorkspaceMenuWhy,
} from '@/components/sidebar/workspaceMenu';
import { Count, EmptyState, Tip } from '@/components/ui/kit';
// The drawer's destinations and its body come from the shared source: the
// rail's foot and the floating dock (`WorkbenchDock`, drawn when the rail is
// folded away) read one list rather than two copies of it.
import { useWorkbenchNav, WorkbenchDrawerBody } from '@/components/sidebar/workbenchNav';
import { baseName, formatRelative, samePath, sessionDisplayName } from '@/utils/format';
import { AddRemoteWorkspaceModal } from '@/components/modals/AddRemoteWorkspaceModal';
import { ManageHostsModal } from '@/components/modals/ManageHostsModal';

/**
 * The left sidebar: **workspace management and session management**.
 *
 * Two sections, in that order, because that is the order of the decision: where
 * the runtime works, then which conversation inside it.
 *
 * Where each fact comes from matters here, and the two halves differ:
 *
 *   - **Workspaces.** The protocol has no workspace list, and it could not
 *     usefully carry one: a workspace *is* the child's working directory, so
 *     changing it is a different process, not a message (§3.2 of the design).
 *     So the list of places is a **front-end preference** (`store.workspaces`),
 *     while "where the runtime actually is" is a **runtime fact**
 *     (`session.workspace`, from `init`). A row is marked current by comparing
 *     the two; a bookmark the runtime is not in is simply not current.
 *   - **Sessions.** Entirely the runtime's: `sessions.items` answers
 *     `session_list`, and `session_load` is what replaces the transcript. This
 *     view never reads a session file and never counts anything itself —
 *     `messages`, `steps`, `todos` and `preview` are all computed by the runtime.
 *
 * What is deliberately **not** here: sign-in, and a plugin market. Neither
 * exists behind this window — there is no account to sign in to and the runtime
 * has no plugin registry; its extensibility is MCP servers and skills, both of
 * which are already the right sidebar's business. Drawing either one would be a
 * control for something that cannot happen.
 */
export function WorkspaceSidebar() {
  const t = useT();
  const workspaces = useApp((s) => s.workspaces);
  // "Where am I" is answered by the session on screen: with several open there
  // is no single workspace for the window, and this rail's first row names the
  // one the transcript below belongs to.
  const rt = useApp(activeRuntime);
  // The session list is the **workspace's**, so it is read from the store's
  // window-level record keyed by the workspace on screen — not from the focused
  // child's bucket. Reading it per child is what made the list appear to change
  // when the person clicked another row: `focusSession` sends nothing, so the
  // rail simply switched to another child's frozen copy of the same files.
  //
  // `selectSavedSessionsOf` rather than a bare path, because the workspace alone
  // does not name the place: two hosts can each have a `/srv/app`, and a remote
  // one collides with a local one of the same name. The id is taken off the
  // bucket on screen, which is the only thing that knows which machine this is.
  //
  // The selector returns either the stored entry or the shared empty constant,
  // so its identity only changes when the list actually does.
  const savedSessions = useApp((s) => selectSavedSessionsOf(s, s.activeKey));
  /**
   * The workspace the active session is actually in — but **only when it is a
   * local one**.
   *
   * A remote session's `init.workspace` is a path on the *remote* host
   * (`/home/tudouni/actions-runner`), and it is not a directory on this machine.
   * This value feeds the **local** workspace list below — the row that means
   * "open this directory on this computer" — so letting a remote path through
   * put a row in the local list that could only ever fail: pressing it called
   * `enterWorkspace('/home/tudouni/actions-runner')`, which asks the local
   * bridge for a directory that does not exist here. It also read as the current
   * workspace, so the rail showed the same place twice at once — once as a local
   * row marked current and once as the remote row it really was.
   *
   * The remote half of "where am I" is answered by `currentRemoteWorkspaceId`
   * below, which keys off the session's own entry rather than off a path — a
   * remote path is not unique across hosts.
   */
  const currentWorkspace =
    rt !== null && rt.remoteWorkspaceId !== null
      ? ''
      : rt?.session?.workspace ?? rt?.workspace ?? '';
  const currentSessionId = rt?.session?.id ?? null;
  const enterWorkspace = useApp((s) => s.enterWorkspace);
  const addWorkspace = useApp((s) => s.addWorkspace);
  const removeWorkspace = useApp((s) => s.removeWorkspace);
  const openSession = useApp((s) => s.openSession);
  // Focusing a session that is already open sends **nothing** — it only decides
  // which transcript is drawn. That is why a row in the "open now" group below is
  // a plain `focusSession` rather than an `openSession`: its child already exists.
  const focusSession = useApp((s) => s.focusSession);
  const activeKey = useApp((s) => s.activeKey);
  const requestSessionList = useApp((s) => s.requestSessionList);
  const deleteSession = useApp((s) => s.deleteSession);
  // The archive action, next to the rail row's delete. **The gate is the same
  // one the library's row disables by** — a session a live child of this end is
  // holding cannot be archived, because the runtime would rewrite its metadata
  // under that writer (`archiveSession` refuses it again as a backstop; the
  // button just makes the refusal visible with a tooltip instead of hidden).
  // Archive is one press against the delete's two, because it is reversible —
  // pressing it from the rail of a past workspace is the point of having it
  // there.
  //
  // The compact key, not a Set selector: `selectLiveSessionIds` builds a fresh
  // Set on every call, and that unstable snapshot is exactly what looped the
  // library into "Maximum update depth exceeded" (see its comment). The key is
  // a stable primitive; the Set is derived in `useMemo`.
  const archiveSession = useApp((s) => s.archiveSession);
  const starSession = useApp((s) => s.starSession);
  const renameSession = useApp((s) => s.renameSession);
  const liveIdsKey = useApp(selectLiveSessionIdsKey);
  const liveIds = useMemo(
    () => new Set(liveIdsKey === '' ? [] : liveIdsKey.split('\u0001')),
    [liveIdsKey],
  );
  // Each list folds on its own, the other never follows: "where am I" must
  // survive folding the conversation list, and the conversation list must
  // survive folding the place list.
  const sessionsCollapsed = useApp((s) => s.sessionsCollapsed);
  const toggleSessionsCollapsed = useApp((s) => s.toggleSessionsCollapsed);
  const workspacesCollapsed = useApp((s) => s.workspacesCollapsed);
  const toggleWorkspacesCollapsed = useApp((s) => s.toggleWorkspacesCollapsed);
  // The foot's own fold. The seven workbench buttons live in the fold and the
  // head below them is the toggle, so a folded foot is one icon row tall —
  // the same independent, persisted preference the two list sections keep.
  const footCollapsed = useApp((s) => s.footCollapsed);
  const toggleFootCollapsed = useApp((s) => s.toggleFootCollapsed);
  // The settings panel. It lives at the foot of this rail because what it holds
  // is the same kind of decision as the workspace above it — what the runtime
  // process *is* — rather than a per-turn control like the status bar's.

  /**
   * The status of every live session, keyed by the runtime's own session id.
   *
   * A `Map` built from a compact string, for the same reason the selector
   * returns a string: the saved list is keyed by id and the store is keyed by
   * child key, and rebuilding the map on every render of this rail is fine — the
   * *string* is what decides whether there is a render at all.
   */
  const statusKey = useApp(selectRowStatusKey);
  const statusBySessionId = useMemo(() => {
    const out = new Map<string, RowStatus>();
    for (const part of statusKey.split(',')) {
      if (part === '') continue;
      const at = part.lastIndexOf(':');
      out.set(part.slice(0, at), part.slice(at + 1) as RowStatus);
    }
    return out;
  }, [statusKey]);

  /**
   * How many sessions in each workspace want attention.
   *
   * This is the session dot's answer at a coarser grain, and it exists because
   * of what a dot cannot say: **a dot in a workspace you are not looking at.**
   * Somebody working in B has no way to notice that A finished something, or is
   * waiting on an approval — the session rows for A are not even on screen.
   */
  const attentionKey = useApp(selectWorkspaceAttentionKey);
  const attentionByWorkspace = useMemo(() => {
    const out = new Map<string, number>();
    if (attentionKey === '') return out;
    for (const part of attentionKey.split('\u0001')) {
      const at = part.lastIndexOf('\u0000');
      out.set(part.slice(0, at), Number(part.slice(at + 1)));
    }
    return out;
  }, [attentionKey]);

  /**
   * The sessions that are **open and not on disk yet**, in rail order.
   *
   * The rail's list comes from `sessions.items`, which the runtime builds by
   * reading session files — and a conversation that has not run a turn has no
   * file. So without this, a new session appears in **no list at all**: measured
   * on the release build, pressing "New session" from the first screen left the
   * transcript, the four recent-session slots and every rail row byte-identical,
   * with only the session bar's id moving. A press with no visible result gets
   * pressed again, which is how one workspace accumulated four children in
   * sixteen seconds.
   *
   * Drawn as its own group rather than merged into the saved list, because the
   * two are different facts: the runtime is the authority on what is *saved*,
   * and this end is the authority on what is *open*. A conversation in both is
   * drawn once, from the saved list, which carries its message count and preview.
   *
   * Scoped by the **session's own workspace**, not `currentWorkspace` above.
   * `currentWorkspace` is the local list's value: it blanks a remote path so a
   * directory on another host cannot enter the local workspace rows. The live
   * group has no such need — it only ever compares paths as strings (dedup
   * against the saved list, same-workspace filtering) — and under the blanked
   * value every guard in `selectLiveOnlyKey` switched off: the saved set read
   * back empty and the workspace filter never applied, so a remote workspace
   * drew every open conversation twice, once as "open now" and once with its
   * preview. A remote session is a member of its own (remote) workspace just as
   * a local one is of its.
   */
  const liveWorkspace = rt?.session?.workspace ?? rt?.workspace ?? '';
  // The machine travels with it: `selectLiveOnlyKey` refuses a bucket from
  // another host, and a path string cannot say which host it belongs to.
  const liveRemoteWorkspaceId = rt?.remoteWorkspaceId ?? null;
  const liveKey = useApp((s) => selectLiveOnlyKey(s, liveWorkspace, liveRemoteWorkspaceId));
  const liveOnly = useMemo(() => {
    const out: { key: string; id: string; status: RowStatus }[] = [];
    if (liveKey === '') return out;
    for (const part of liveKey.split('\u0001')) {
      const [key, id, status] = part.split('\u0000');
      if (!key) continue;
      out.push({ key, id, status: (status ?? 'idle') as RowStatus });
    }
    return out;
  }, [liveKey]);

  /** Why the last workspace that was offered could not be taken. Local: nothing
   *  about it reached the runtime, and it is a statement about this list. */
  const [refusal, setRefusal] = useState<string | null>(null);
  /** The session row whose delete button is armed. One press arms it, a second
   *  press within the row confirms; anything else disarms. Delete is
   *  irreversible, so a single misclick must not be enough. */
  const [armedDelete, setArmedDelete] = useState<string | null>(null);
  /** "Starred only" view of the saved list. Local on purpose: it is a way of
   *  looking at the list, not a fact about any session, so it is neither sent
   *  nor persisted. */
  const [starredOnly, setStarredOnly] = useState(false);
  /** The row whose context menu is open, and where. The row is looked up again
   *  by id at render time so the menu always describes the list as it is now. */
  const [sessionMenu, setSessionMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  /** The menu's delete item has been pressed once. Lives with the menu, so
   *  closing it by any route disarms it. */
  const [menuDeleteArmed, setMenuDeleteArmed] = useState(false);
  function closeSessionMenu() {
    setSessionMenu(null);
    setMenuDeleteArmed(false);
  }
  /** The one row being renamed in place, and its draft text. */
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  /** Set once an edit has been committed or cancelled, so the blur that follows
   *  Enter / Esc (or the input unmounting) cannot commit a second time. */
  const renameSettled = useRef(true);
  const renameInputRef = useRef<HTMLInputElement>(null);
  // Focus once the field exists. An effect rather than `autoFocus`: the context
  // menu hands focus back to its opener as it unmounts, and that cleanup runs
  // before this effect in the same commit, so the field gets the last word.
  useEffect(() => {
    if (renamingId === null) return;
    renameInputRef.current?.focus();
    renameInputRef.current?.select();
  }, [renamingId]);
  function startRename(row: { id: string; title: string }) {
    renameSettled.current = false;
    setRenameDraft(row.title);
    setRenamingId(row.id);
  }
  function finishRename(row: { id: string; title: string }, commit: boolean, value: string) {
    if (renameSettled.current) return;
    renameSettled.current = true;
    setRenamingId(null);
    // An unchanged name is not worth a write: the runtime would persist the
    // session file again for nothing.
    if (commit && value.trim() !== row.title.trim()) renameSession(row.id, value);
  }
  // Star and rename are protocol 23. An older runtime (a remote workspace may
  // run one) ignores both messages silently, so the items are disabled with a
  // reason instead of appearing to work. Unknown (0, before `init`) is allowed,
  // as the ticket controls do.
  const metaProtocol = rt?.session?.protocol ?? 0;
  const metaUnsupported = metaProtocol > 0 && metaProtocol < SESSION_META_MIN_PROTOCOL;
  /** The workspace row whose forget button is armed. Removal is reversible in
   *  principle (the directory is untouched), but a hover-only icon one press
   *  from the wrong row is easy to misclick, so it follows the session delete's
   *  two-press rule. The id is the path for a local row, `${id}` prefixed for
   *  a remote one, so the two kinds never arm each other. */
  const [armedForget, setArmedForget] = useState<string | null>(null);
  /**
   * Removing a workspace from the list also lets go of its Dock resources: the
   * terminal manager's views, the data cache, the remembered UI state and the
   * workspace host. A host's terminals die with it, so when any is still running
   * the person is asked first (design 9.4); otherwise it is silent.
   */
  const [pendingClose, setPendingClose] = useState<(PendingWorkspaceClose & { go: () => void }) | null>(null);
  function removeWithResources(name: string, workspaceId: string, remove: () => void) {
    const go = () => {
      remove();
      void closeWorkspaceResources(workspaceId);
    };
    // Fail closed: a count that could not be refreshed still asks if the last
    // known one was not zero.
    void refreshedRunningTerminalCount(workspaceId)
      .catch(() => runningTerminalCount(workspaceId))
      .then((running) => {
        if (running > 0) setPendingClose({ name, running, go });
        else go();
      });
  }

  // ---- remote workspaces (Workspace Manager, Phase 2) ----
  const remoteWorkspaces = useApp((s) => s.remoteWorkspaces);
  const sshHosts = useApp((s) => s.sshHosts);
  const enterRemoteWorkspace = useApp((s) => s.enterRemoteWorkspace);
  const removeRemoteWorkspace = useApp((s) => s.removeRemoteWorkspace);
  // ---- remote install (Phase 3) ----
  const installStatus = useApp((s) => s.installStatus);
  const installRemoteWorkspace = useApp((s) => s.installRemoteWorkspace);
  const [addRemoteOpen, setAddRemoteOpen] = useState(false);
  // The "add workspace" menu, the section head's Plus popover: local or
  // remote. One menu rather than two buttons, because the two are the same
  // decision ("where should the next workspace come from") — and because the
  // remote list no longer has its own section, so its add button would have
  // had to live somewhere a person would not look.
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  /** The saved-hosts dialog. Its own open flag rather than a panel: it is a
   *  modal about records that exist outside any session, and the wizard's own
   *  flag next to it would make two dialogs share one boolean. */
  const [hostsOpen, setHostsOpen] = useState(false);
  /**
   * The workbench's own filter. It is a **local** search, not the command
   * palette: it narrows the seven rows the drawer already holds, which is the
   * only thing a search field inside this drawer can honestly promise. The
   * palette's `Ctrl K` keeps its own job and its own hint elsewhere.
   */
  const [navQuery, setNavQuery] = useState('');
  /* ---- cross-session search (the button left of the refresh in the sessions
     head) ----
     The search is the host's, not a runtime child's: the saved list is the
     workspace's files and a child only answers for the workspace it runs in,
     so the button works in a workspace with nothing open. The results replace
     the saved list while a query is in — a search hit is a different row kind
     from a session row (it carries a snippet, not the runtime's preview), so
     the two are not merged. */
  const [sessionSearchOpen, setSessionSearchOpen] = useState(false);
  const [sessionQuery, setSessionQuery] = useState('');
  const [sessionSearchHits, setSessionSearchHits] = useState<SessionSearchHit[] | null>(null);
  const [sessionSearching, setSessionSearching] = useState(false);
  const [sessionSearchFailed, setSessionSearchFailed] = useState(false);
  /**
   * The screen's workspace is on **another machine**, so this end cannot search
   * it at all.
   *
   * A third state, deliberately not folded into `sessionSearchFailed`. That one
   * means "the files were there and could not be read" — a fault, drawn as one,
   * and retrying may fix it. This one is a **capability that does not exist
   * yet**: nothing is broken, nothing will change on a retry, and painting it
   * red would send somebody looking for a permissions problem on the wrong
   * machine. It is also not "no match": the word may well be in a session on the
   * server, and saying "No session matches / Try a shorter word" is a false
   * negative the person has no way to see through.
   */
  const [sessionSearchRemote, setSessionSearchRemote] = useState(false);
  const sessionSearchSeq = useRef(0);
  const sessionSearchTimer = useRef<number | null>(null);
  // The search row is opened by its button and stays open until closed —
  // clearing the word keeps the field up, because "no match yet" is the state
  // a person is typing their way out of. Opening it also opens the section,
  // since the row lives inside the fold and a folded region is `inert`: a
  // button that could not be seen or reached.
  function toggleSessionSearch() {
    if (blocked) return;
    if (sessionSearchOpen) {
      setSessionSearchOpen(false);
      setSessionQuery('');
      setSessionSearchHits(null);
      setSessionSearching(false);
      setSessionSearchFailed(false);
      setSessionSearchRemote(false);
      return;
    }
    if (sessionsCollapsed) toggleSessionsCollapsed();
    setSessionSearchOpen(true);
  }
  const sessionSearchWorkspace = useApp(activeWorkspaceOf);
  /**
   * Whether the screen is over a remote workspace.
   *
   * **This, not `sessionSearchWorkspace === ''`, is the guard the comment on the
   * search effect has always described.** `activeWorkspaceOf` answers with the
   * session's own `workspace`, and a remote session's is a perfectly ordinary
   * non-empty string — it is just a path on *another* host. Checking for the
   * empty string therefore never fired, so the search ran against this machine:
   * on Windows and macOS the remote path does not exist here and the answer was
   * an empty list drawn as "No session matches" (a false negative), and on a
   * Linux client — or wherever `/srv/app` happens to exist locally — it scanned
   * **this machine's** `.tudouni/sessions` and offered another project's
   * conversations as results for this workspace.
   *
   * `screenIsRemote` is the shared predicate rather than a second reading of
   * `remoteWorkspaceId` here: the top bar, the task panel and the file panel ask
   * the same question, and a path string can never answer it.
   */
  const sessionSearchIsRemote = useApp(screenIsRemote);
  // The search is a query, not a listing: it is debounced (250ms) because it
  // is sent per keystroke, and it is re-aimed at the workspace the saved list
  // itself is read from — `activeWorkspaceOf`, the same key the list is filed
  // under. A stale answer is dropped by sequence number: a scan of one file
  // can take a moment, and an answer that lands after the query it belonged to
  // was typed over would draw a list for a word nobody is looking for.
  useEffect(() => {
    if (!sessionSearchOpen) return;
    const query = sessionQuery.trim();
    if (query === '') {
      setSessionSearchHits(null);
      setSessionSearching(false);
      setSessionSearchFailed(false);
      setSessionSearchRemote(false);
      return;
    }
    if (sessionSearchIsRemote || sessionSearchWorkspace === '') {
      // Nothing to answer, and two different reasons to say so: a remote
      // workspace's session files are on the other host and this scan reads
      // **this** disk, while an empty workspace means there is no saved list at
      // all yet. Neither is "no match" and neither is a fault.
      setSessionSearchHits(null);
      setSessionSearching(false);
      setSessionSearchFailed(false);
      setSessionSearchRemote(sessionSearchIsRemote);
      return;
    }
    setSessionSearchRemote(false);
    setSessionSearching(true);
    setSessionSearchFailed(false);
    const seq = ++sessionSearchSeq.current;
    if (sessionSearchTimer.current !== null) window.clearTimeout(sessionSearchTimer.current);
    sessionSearchTimer.current = window.setTimeout(() => {
      void searchSessions(sessionSearchWorkspace, query).then((hits) => {
        if (seq !== sessionSearchSeq.current) return;
        setSessionSearching(false);
        if (hits === null) {
          // The host refused: the files could not be read at all. That is a
          // failure of the search, not an empty answer — drawing "no match"
          // would tell the person the word is absent when the truth is the
          // files were never looked at.
          setSessionSearchFailed(true);
          return;
        }
        setSessionSearchHits(hits);
      });
    }, 250);
    // `sessionSearchIsRemote` is a dependency for the same reason the workspace
    // is: switching from a remote session to a local one in the same directory
    // (or the reverse) changes which disk the answer is about, and a stale
    // answer from the other one must not survive the switch.
  }, [sessionQuery, sessionSearchOpen, sessionSearchWorkspace, sessionSearchIsRemote]);
  useEffect(() => {
    return () => {
      if (sessionSearchTimer.current !== null) window.clearTimeout(sessionSearchTimer.current);
    };
  }, []);
  const sessionSearchActive = sessionSearchOpen && sessionQuery.trim() !== '';
  // A search hit wins over the star filter: while a word is in, the hits are the
  // list and the saved rows are not drawn, so there is nothing to stack on.
  // The saved rows with each live session's Track overlaid (its binding is the
  // runtime's latest answer; the file may not have caught up with a bind yet).
  const trackedRows = useTrackedRows();
  const visibleSessions = useMemo(
    () => (starredOnly ? trackedRows.filter((row) => row.starred) : trackedRows),
    [starredOnly, trackedRows],
  );
  const menuRow = sessionMenu === null ? undefined : trackedRows.find((row) => row.id === sessionMenu.id);
  const tracks = useWorkspaceTracks();
  const trackAvail = useApp(selectTrackAvail);
  const trackGroupMode = useApp((s) => s.trackGroup);
  const trackFolds = useApp((s) => s.trackFolds);
  const setTrackGroup = useApp((s) => s.setTrackGroup);
  const toggleTrackFold = useApp((s) => s.toggleTrackFold);
  const moveSessionToTrack = useApp((s) => s.moveSessionToTrack);
  /** The sentence the last failed Track act in this rail ended with. */
  const [trackNote, setTrackNote] = useState<string | null>(null);
  // The row the menu was opened on can leave the list under it (deleted, or
  // archived from another window); a menu for a row that is gone would act on
  // nothing.
  useEffect(() => {
    if (sessionMenu !== null && menuRow === undefined) {
      setSessionMenu(null);
      setMenuDeleteArmed(false);
    }
  }, [sessionMenu, menuRow]);
  // Which saved remote workspace, if any, the active session belongs to —
  // the same "where am I" question `currentWorkspace` answers for the local
  // half, read from the session's own `remoteWorkspaceId` rather than
  // compared by path (a remote path is not unique across hosts).
  const currentRemoteWorkspaceId = rt?.remoteWorkspaceId ?? null;

  // The green "you are here" capsule is one element per list that slides to the
  // current row, not a background each row owns. The session list's scope is
  // the workspace it belongs to: a different workspace is a different set of
  // rows, and the capsule should snap there rather than slide across them.
  const workspaceSlide = useSlidingHighlight('workspaces');
  const sessionSlide = useSlidingHighlight(`${currentWorkspace}\u0000${currentRemoteWorkspaceId ?? ''}`);

  /**
   * The sessions that were started as workspace-learning or task-refine runs.
   *
   * **Two lookups, because the rail asks the question two ways.** A learning
   * run is keyed by the bridge's child key in the "open now" group and by the
   * runtime's session id in the saved list below it, and the two are not the
   * same string — the child key is a small integer (`1`, `2`, …) and the
   * session id is a `YYYYMMDD-HHMMSS` timestamp. A single map keyed by the
   * child key therefore answered the live rows and **never** the saved ones:
   * the badge existed in the markup, its rule existed in the stylesheet, and
   * it could not appear on the row a person actually looks at, because the
   * branch tested `sessionId` against a map whose keys are child keys.
   * `null` session ids are still excluded — a child that has not handshaked
   * has no saved row to mark yet.
   *
   * Kept as one compact subscription so the two sets are computed from a
   * single pass and cannot disagree about which sessions are learning runs.
   * Refine marks ride on the same pass (the `refineTaskId` flag), so the two
   * kinds of special run are read from the same facts.
   */
  const learningMarks = useApp((s) => {
    const keys: string[] = [];
    const ids: string[] = [];
    const refineKeys: string[] = [];
    const refineIds: string[] = [];
    for (const key of s.order) {
      const bucket = s.sessions[key];
      if ((bucket?.learning || bucket?.refineTaskId !== null) && bucket.sessionId !== null && bucket.sessionId !== '') {
        keys.push(key);
        ids.push(bucket.sessionId);
        if (bucket.refineTaskId !== null) {
          refineKeys.push(key);
          refineIds.push(bucket.sessionId);
        }
      }
    }
    return `${keys.join('\u0001')}\u0002${ids.join('\u0001')}\u0003${refineKeys.join('\u0001')}\u0004${refineIds.join('\u0001')}`;
  });
  const { keys: learningKeys, ids: learningIds, refineKeys, refineIds } = useMemo(() => {
    const [keyPart = '', rkPart = '', ridPart = ''] = learningMarks.split('\u0003');
    // `keyPart` is itself `keys \u0002 ids`: the first two halves, then the
    // two refine halves.
    const [k = '', i = ''] = keyPart.split('\u0002');
    return {
      keys: new Set(k === '' ? [] : k.split('\u0001')),
      ids: new Set(i === '' ? [] : i.split('\u0001')),
      refineKeys: new Set(rkPart === '' ? [] : rkPart.split('\u0001')),
      refineIds: new Set(ridPart === '' ? [] : ridPart.split('\u0001')),
    };
  }, [learningMarks]);

  // A blocking modal is blocking. Switching a session abandons every pending
  // request the runtime is holding (`server.go: switchSession` →
  // `pending.abandonAll()`), so an approval prompt that is on screen would be
  // lost — and the runtime waits on that id forever. The same goes for
  // restarting the child under a prompt. So every action here is inert while one
  // is up, exactly as the global keys are.
  //
  // **`railBlocked` rather than `modal !== null`, and that is a fix rather than a
  // tidy-up.** Every panel is a Radix dialog, and Radix puts
  // `pointer-events: none` on `body` while one is open — inherited, so the whole
  // rail inherits it and the browser stops delivering clicks to it. Testing
  // `modal` alone left every control here looking available and behaving dead
  // whenever a panel was up, which is one of the two ways "New session" was
  // reported as a button that does nothing. See `railBlocked`.
  const blocked = useApp(railBlocked);
  const board = useApp((s) => s.board);
  // Only the **session** board forbids creating and erasing sessions (below);
  // the ticket board exists to start sessions, so it must not.
  const boardOpen = board === 'sessions';
  /**
   * The two actions the session board forbids: **creating and destroying a
   * session.**
   *
   * The board is not a modal, so the rail stays usable while it is up — switching
   * workspace and switching session are allowed, because they send nothing and
   * disturb no pending request. What the board does forbid is the pair that
   * changes *which conversations exist*: starting one, or erasing one. The board
   * is a statement about the set of sessions, and a control that adds to or
   * subtracts from that set under it is the same shape of problem a blocking
   * modal has — the screen's subject is being edited out from under it.
   *
   * Read separately from `blocked` rather than folded into it, because folding
   * would also disable the row buttons, and those are exactly what §3.4 keeps
   * alive. A control that is enabled must be genuinely usable and one that is
   * disabled must say why; the two conditions are different questions.
   */
  const blockedByBoard = blocked || boardOpen;

  /* ---- Tracks in the rail ---- */
  /** Group only when there is something to group by: a workspace with no Track
   *  keeps the plain list it always had, so the feature costs nothing until used. */
  const grouped = trackGroupMode === 'track' && trackAvail !== 'old' && tracks.loaded && tracks.list.length > 0;
  const trackTitleOf = (id: string | null | undefined): string =>
    id === null || id === undefined ? '' : (tracks.list.find((item) => item.id === id)?.title ?? '');
  const savedTrackId = (sessionId: string): string | null =>
    trackedRows.find((row) => row.id === sessionId)?.trackId ?? null;

  /** The saved rows, in the rail's Track groups (or flat). `renderRow` draws one row. */
  function renderGrouped(renderRow: (item: VmSessionListItem) => ReactNode): ReactNode {
    if (!grouped) return visibleSessions.map(renderRow);
    const can = trackAvail === 'ok';
    const sections = groupByTrack(visibleSessions, tracks.list, true);
    const trackBlock = (bucket: TrackBucket<VmSessionListItem>, defaultFolded: boolean) => {
      const folded = isFolded(trackFolds, bucket.track.id, defaultFolded);
      return (
        <div key={bucket.track.id} className="lb-trk-group">
          <TrackGroupHead
            track={bucket.track}
            count={bucket.rows.length}
            folded={folded}
            onToggle={() => toggleTrackFold(bucket.track.id, defaultFolded)}
            disabled={blocked}
            can={can}
            onProblem={setTrackNote}
          />
          {folded ? null : <div className="lb-trk-rows">{bucket.rows.map(renderRow)}</div>}
        </div>
      );
    };
    const noneFolded = isFolded(trackFolds, 'none');
    const archivedFolded = isFolded(trackFolds, 'archived', true);
    return (
      <>
        {sections.active.map((bucket) => trackBlock(bucket, false))}
        {sections.paused.map((bucket) => trackBlock(bucket, false))}
        {sections.none.length > 0 ? (
          <div className="lb-trk-group">
            <FixedGroupHead
              label={t('track.unfiled')}
              count={sections.none.length}
              folded={noneFolded}
              onToggle={() => toggleTrackFold('none')}
            />
            {noneFolded ? null : <div className="lb-trk-rows">{sections.none.map(renderRow)}</div>}
          </div>
        ) : null}
        {sections.archived.length > 0 ? (
          <div className="lb-trk-group">
            <FixedGroupHead
              label={t('lb.track.archivedGroup', { n: sections.archived.length })}
              count={sections.archived.reduce((n, bucket) => n + bucket.rows.length, 0)}
              folded={archivedFolded}
              onToggle={() => toggleTrackFold('archived', true)}
            />
            {archivedFolded ? null : sections.archived.map((bucket) => trackBlock(bucket, true))}
          </div>
        ) : null}
      </>
    );
  }

  /** The session menu's Track entries. The menu has no submenus, so each Track is
   *  its own "Move to ..." item, set apart from the rest by a rule. */
  function trackMenuItems(row: VmSessionListItem): MenuItem[] {
    if (trackAvail === 'old') {
      return [
        {
          id: 'track-old',
          label: t('lb.track.oldHint'),
          icon: <Layers size={13} />,
          disabled: true,
          separatorBefore: true,
          onSelect: () => undefined,
        },
      ];
    }
    if (trackAvail !== 'ok') return [];
    const move = (id: string | null) => {
      setTrackNote(null);
      void moveSessionToTrack(row.id, id).then((result) => {
        if (!result.ok) setTrackNote(t('lb.track.moveFailed', { reason: describeTrackFailure(t, result) }));
      });
    };
    const movable = tracks.list.filter(
      (item) => item.broken === '' && item.status !== 'archived' && item.id !== row.trackId,
    );
    const items: MenuItem[] = movable.map((track, index) => ({
      id: `mv:${track.id}`,
      label: t('lb.track.moveTo', { name: track.title }),
      icon: <Layers size={13} />,
      title: t('lb.track.moveHint'),
      separatorBefore: index === 0,
      onSelect: () => move(track.id),
    }));
    items.push({
      id: 'mv-new',
      label: t('lb.track.newTrackMove'),
      icon: <Plus size={13} />,
      title: t('lb.track.moveHint'),
      separatorBefore: movable.length === 0,
      onSelect: () => useApp.getState().setTrackDialog({ kind: 'create', moveSessionId: row.id }),
    });
    if (row.trackId !== null && row.trackId !== undefined) {
      items.push({ id: 'mv-out', label: t('lb.track.moveOut'), onSelect: () => move(null) });
    }
    return items;
  }

  /* ---- the workspace row's context menu ----
     One state for both row kinds: only one menu is ever open, and a remote
     row is named by its entry id while a local one is named by its path. */
  const detachSession = useApp((s) => s.detachSession);
  const reconnectRemoteSession = useApp((s) => s.reconnectRemoteSession);
  const connectRemoteWorkspace = useApp((s) => s.connectRemoteWorkspace);
  const [workspaceMenu, setWorkspaceMenu] = useState<
    { kind: 'local'; path: string; x: number; y: number } | { kind: 'remote'; id: string; x: number; y: number } | null
  >(null);
  /** The menu's "remove" item has been pressed once. Lives with the menu, so
   *  closing it by any route disarms it (same rule as the session menu). */
  const [menuForgetArmed, setMenuForgetArmed] = useState(false);
  function closeWorkspaceMenu() {
    setWorkspaceMenu(null);
    setMenuForgetArmed(false);
  }
  // Which session of each remote workspace is lost / live, as a compact string
  // for the same identity reason as the rail's other selectors.
  const remoteFactsKey = useApp(remoteRowFactsKey);
  const remoteFacts = useMemo(() => parseRemoteRowFacts(remoteFactsKey), [remoteFactsKey]);
  // The row a menu was opened on can leave the list under it (removed from
  // another window); a menu for a row that is gone would act on nothing.
  const menuTargetGone =
    workspaceMenu !== null &&
    workspaceMenu.kind === 'remote' &&
    !remoteWorkspaces.some((entry) => entry.id === workspaceMenu.id);
  useEffect(() => {
    if (menuTargetGone) closeWorkspaceMenu();
  }, [menuTargetGone]);
  /** Opens the menu where the pointer is. `blocked` keeps it shut under a
   *  modal: every item would be inert anyway. */
  function openWorkspaceMenu(
    target: { kind: 'local'; path: string } | { kind: 'remote'; id: string },
    x: number,
    y: number,
  ) {
    if (blocked) return;
    setMenuForgetArmed(false);
    setWorkspaceMenu({ ...target, x, y });
  }
  /** Shift+F10 and the Menu key open it at the row, the way the Dock's rows do. */
  function onWorkspaceRowKeyDown(
    e: React.KeyboardEvent<HTMLDivElement>,
    target: { kind: 'local'; path: string } | { kind: 'remote'; id: string },
  ) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
    e.preventDefault();
    const box = e.currentTarget.getBoundingClientRect();
    openWorkspaceMenu(target, box.left + 24, box.bottom - 4);
  }
  const menuWhy = (why: WorkspaceMenuWhy | null): string | undefined => {
    if (why === 'turnRunning') return t('lb.menu.disconnectBusy');
    if (why === 'boardOrDialog') return t('lb.menu.newSessionWhy');
    if (why === 'installUnavailable') return t('lb.menu.installWhy');
    return undefined;
  };
  function toMenuItem(
    item: WorkspaceMenuEntry,
    spec: { label: string; icon: ReactNode; onSelect: () => void; danger?: boolean; keepOpen?: boolean },
  ): MenuItem {
    return {
      id: item.id,
      label: spec.label,
      icon: spec.icon,
      disabled: item.disabled,
      title: item.disabled ? menuWhy(item.why) : undefined,
      separatorBefore: item.separatorBefore,
      ...(spec.danger === true ? { danger: true } : {}),
      ...(spec.keepOpen === true ? { keepOpen: true } : {}),
      onSelect: spec.onSelect,
    };
  }

  async function onAddLocal() {
    if (blocked) return;
    const picked = await chooseWorkspaceDirectory();
    if (picked === null) return;
    // Checked before it becomes a row. The runtime refuses home, a volume root
    // and an ancestor of home, and it refuses by exiting with code 2 after
    // writing to a stderr nobody reads — so without this the row would look
    // perfectly usable and pressing it would replace the screen with a start-up
    // failure.
    const problem = await checkWorkspace(picked);
    if (problem !== null) {
      setRefusal(problem);
      return;
    }
    setRefusal(null);
    addWorkspace(picked);
  }

  // The current workspace is always a row, bookmarked or not: "where am I" is
  // the first question this sidebar answers, and a list of places that omits the
  // one place you are in is answering a different one.
  const rows = currentWorkspace !== '' && !workspaces.some((p) => samePath(p, currentWorkspace))
    ? [currentWorkspace, ...workspaces]
    : workspaces;

  // The destinations and the folded head's attention count, from the shared
  // source — see `workbenchNav` for why the two drawers read one list.
  const { items: navItems, attention: workbenchAttention } = useWorkbenchNav();

  return (
    <aside className="app-leftbar" aria-label={t('lb.workspaces')}>
      <div className="lb-new">
        <NewSessionSplit disabled={blockedByBoard} />
      </div>

      <div className="lb-scroll scroll-fade">
        {/* ---------------- workspaces ---------------- */}
        <section className="lb-section">
          {/* The session list's fold, applied to the workspace list: the head
              is the toggle, the add button stays in the head so it survives
              the fold — a folded list that loses its only way to grow is a
              dead end. */}
          <div className="lb-section-head">
            <button
              type="button"
              className="lb-section-toggle"
              aria-expanded={!workspacesCollapsed}
              onClick={toggleWorkspacesCollapsed}
            >
              <ChevronRight size={13} className={`caret${workspacesCollapsed ? '' : ' caret-open'}`} />
              <span className="lb-title">{t('lb.workspaces')}</span>
              <span className="sr-only">
                {workspacesCollapsed ? t('lb.unfoldWorkspaces') : t('lb.foldWorkspaces')}
              </span>
            </button>
            <AddWorkspaceMenu
              menuOpen={addMenuOpen}
              onMenuOpenChange={setAddMenuOpen}
              disabled={blocked}
              onLocal={() => void onAddLocal()}
              onRemote={() => setAddRemoteOpen(true)}
              onHosts={() => setHostsOpen(true)}
            />
          </div>

          {/* The fold. Its content is wrapped in one element (`.lb-fold-inner`)
              so the directional drift below can animate a single child — a
              grid cell animates as a whole, its direct children do not. */}
          <div
            className={`collapse${workspacesCollapsed ? ' is-collapsed' : ''}`}
            inert={workspacesCollapsed}
          >
          <div className="lb-fold-inner">
          {refusal !== null ? (
            <div className="lb-refusal" role="alert">
              <span className="lb-refusal-text">{refusal}</span>
              <button
                type="button"
                className="lb-icon"
                aria-label={t('common.close')}
                onClick={() => setRefusal(null)}
              >
                <X size={12} />
              </button>
            </div>
          ) : null}

          {rows.length === 0 && remoteWorkspaces.length === 0 ? (
            <>
              <EmptyState
                compact
                title={t('lb.emptyWorkspaces.title')}
                hint={t('lb.emptyWorkspaces.hint')}
              />
              {/* **A named button, not only the icon in the section head.**
                  With no workspace listed this rail has exactly one useful
                  control, and it used to be a bare `FolderPlus` glyph with no
                  label — while the first screen's notice said "choose one below,
                  or add a directory" over a list that was empty. That is a screen
                  whose only way forward is a small icon nobody was told to look
                  for. It opens the same local/remote menu as the head's Plus:
                  an empty list has no reason to presume a local directory. */}
              <button
                type="button"
                className="btn btn-outline btn-block lb-empty-add"
                disabled={blocked}
                onClick={() => setAddMenuOpen(true)}
              >
                <FolderPlus size={13} />
                {t('lb.addWorkspace')}
              </button>
            </>
          ) : (
            <div className="lb-rows lb-slide" ref={workspaceSlide.containerRef}>
              <div className="lb-slide-hl" ref={workspaceSlide.highlightRef} aria-hidden />
              {rows.map((path) => {
                const isCurrent = currentWorkspace !== '' && samePath(currentWorkspace, path);
                const bookmarked = workspaces.some((p) => samePath(p, path));
                const attention = attentionByWorkspace.get(path) ?? 0;
                const forgetArmed = armedForget === path;
                return (
                  <div
                    key={path}
                    className={`lb-row${isCurrent ? ' is-current' : ''}`}
                    title={path}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      openWorkspaceMenu({ kind: 'local', path }, e.clientX, e.clientY);
                    }}
                    onKeyDown={(e) => onWorkspaceRowKeyDown(e, { kind: 'local', path })}
                  >
                    <Folder size={13} className="lb-row-icon" />
                    {/* `aria-disabled` rather than `disabled`: Chromium does not
                        deliver mouse events from a disabled button to its
                        parent, so the current row (always inert) could never
                        be right-clicked for its menu. The guard in `onClick`
                        keeps it just as inert. */}
                    <button
                      type="button"
                      className="lb-row-main"
                      aria-disabled={blocked || isCurrent}
                      aria-current={isCurrent ? 'true' : undefined}
                      onClick={() => {
                        if (blocked || isCurrent) return;
                        void enterWorkspace(path);
                      }}
                    >
                      <span className="lb-row-name">{baseName(path)}</span>
                      {/* The count of sessions in this workspace that want a
                          person — asking, broken, or finished and unlooked-at.
                          It is the session dots' answer at a coarser grain, and
                          it exists for what a dot cannot do: a dot in a
                          workspace nobody is looking at is invisible, which is
                          exactly the case with two workspaces open. Running
                          sessions are deliberately excluded: they need nothing. */}
                      {attention > 0 ? (
                        <span
                          className="lb-attention"
                          role="img"
                          aria-label={t('lb.attention', { n: attention })}
                          title={t('lb.attention', { n: attention })}
                        >
                          {attention}
                        </span>
                      ) : null}
                      {isCurrent ? (
                        <span className="lb-current" title={t('lb.currentHint')}>
                          {t('lb.current')}
                        </span>
                      ) : null}
                    </button>
                    {bookmarked && !isCurrent ? (
                      // Two presses, like the session delete: the icon is hover-only,
                      // so a single click one row off is a plausible misclick.
                      <Tip label={forgetArmed ? t('lb.forgetConfirm') : t('lb.forgetHint')}>
                        <button
                          type="button"
                          className={`lb-icon lb-row-action${forgetArmed ? ' is-armed' : ''}`}
                          aria-label={forgetArmed ? t('lb.forgetConfirm') : t('lb.forget')}
                          disabled={blocked}
                          onClick={() => {
                            if (forgetArmed) {
                              setArmedForget(null);
                              removeWithResources(baseName(path), workspaceIdOf(path, null), () => removeWorkspace(path));
                            } else {
                              setArmedForget(path);
                            }
                          }}
                          onMouseLeave={() => {
                            if (armedForget === path) setArmedForget(null);
                          }}
                        >
                          <X size={12} />
                        </button>
                      </Tip>
                    ) : !bookmarked ? (
                      // The directory the app happened to start in is a real
                      // workspace but not yet a place in the list; one press
                      // makes it one.
                      <Tip label={t('lb.addWorkspace')}>
                        <button
                          type="button"
                          className="lb-icon lb-row-action"
                          aria-label={t('lb.addWorkspace')}
                          disabled={blocked}
                          onClick={() => addWorkspace(path)}
                        >
                          <Plus size={12} />
                        </button>
                      </Tip>
                    ) : null}
                  </div>
                );
              })}
              {/* Remote rows, merged into the same list: a remote workspace is
                  the same kind of "where to work" entry as a local one, so it
                  belongs here rather than in a separate section. The `Server`
                  icon and a "Remote" tag on the row are the only visual
                  differences. */}
              {remoteWorkspaces.map((entry) => {
                const host = sshHosts.find((h) => h.id === entry.hostId);
                const isCurrent = currentRemoteWorkspaceId === entry.id;
                // The live session's own connection state, when this is the row
                // on screen — §5.1 of the design: connection state belongs to
                // the session, not to the saved entry, so a *bookmark* that is
                // not currently open has no phase to show at all.
                // A session of this row that lost its link is shown on a row
                // that is *not* on screen too: the person is probably looking
                // at another workspace, and this is the only place that says
                // the other one went away.
                const facts = remoteFacts.get(entry.id) ?? null;
                const connection = isCurrent ? rt?.connection ?? null : facts?.lost ?? null;
                const lostKey = isCurrent
                  ? connection !== null && isLostPhase(connection.phase)
                    ? activeKey
                    : null
                  : facts?.lostKey ?? null;
                const install = installStatus[entry.id] ?? null;
                const installing = install !== null && install.stage !== 'done';
                const remoteForgetArmed = armedForget === `remote:${entry.id}`;
                return (
                  <div
                    key={entry.id}
                    className={`lb-row${isCurrent ? ' is-current' : ''}`}
                    title={host ? `${host.user}@${host.host}:${host.port} — ${entry.remotePath}` : entry.remotePath}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      openWorkspaceMenu({ kind: 'remote', id: entry.id }, e.clientX, e.clientY);
                    }}
                    onKeyDown={(e) => onWorkspaceRowKeyDown(e, { kind: 'remote', id: entry.id })}
                  >
                    <Server size={13} className="lb-row-icon" />
                    {/* `aria-disabled` for the same reason as the local row:
                        a disabled button swallows the right-click. */}
                    <button
                      type="button"
                      className="lb-row-main"
                      aria-disabled={blocked || isCurrent}
                      aria-current={isCurrent ? 'true' : undefined}
                      onClick={() => {
                        if (blocked || isCurrent) return;
                        void enterRemoteWorkspace(entry.id);
                      }}
                    >
                      {/* Name and "Remote" tag share a wrapping cell so the
                          tag is the first thing to go when the rail narrows:
                          it wraps onto a clipped second line instead of
                          squeezing the name. The name matters more; the
                          `Server` icon still says "remote" without the tag. */}
                      <span className="lb-row-title">
                        <span className="lb-row-name">{entry.label}</span>
                        {/* The "Remote" tag: the small, quiet marker that tells
                            a remote row apart from a local one without taking
                            the row off the card surface — the row already has a
                            `Server` icon for the same purpose, the tag is the
                            *readable* half of that signal. */}
                        <span className="lb-remote-tag">{t('lb.workspaceKind.remote')}</span>
                      </span>
                      {/* The readable half of "not installed yet", said where
                          the name is read — the always-visible install button
                          at the row's end is the action for it. Gone the
                          moment an install has succeeded and written the path
                          back to the entry. */}
                      {entry.remoteBinary.trim() === '' ? (
                        <span className="lb-not-installed-tag" title={t('lb.remote.notInstalledHint')}>
                          {t('lb.remote.notInstalled')}
                        </span>
                      ) : null}
                      {connection !== null && connection.phase !== 'local' ? (
                        <ConnectionBadge phase={connection.phase} problem={connection.problem} />
                      ) : install !== null ? (
                        <InstallBadge status={install} />
                      ) : null}
                      {isCurrent ? (
                        <span className="lb-current" title={t('lb.currentHint')}>
                          {t('lb.current')}
                        </span>
                      ) : null}
                    </button>
                    {/* Always visible while the row has no binary path: a
                        hover-only affordance is how the install feature got
                        lost — a merged list row that looks like every other
                        row does not advertise a hidden button. Once an install
                        has written a path back, it returns to the hover-only
                        rule the rest of the list uses. */}
                    {/* The way back after a dropped link. It cannot be inside the
                        main button (that already holds the badge, and a button
                        may not nest one), so it sits at the row's end, and it is
                        always visible: the state it answers is not one a person
                        should have to hover to discover. */}
                    {lostKey !== null ? (
                      <Tip label={t('lb.remote.reconnect')}>
                        <button
                          type="button"
                          className="lb-icon lb-row-action is-always-visible"
                          aria-label={t('lb.menu.reconnect')}
                          disabled={blocked}
                          onClick={() => void reconnectRemoteSession(lostKey)}
                        >
                          <RefreshCw size={12} />
                        </button>
                      </Tip>
                    ) : null}
                    <Tip label={t('lb.remote.install')}>
                      <button
                        type="button"
                        className={`lb-icon lb-row-action${entry.remoteBinary.trim() === '' ? ' is-always-visible' : ''}`}
                        aria-label={t('lb.remote.install')}
                        disabled={blocked || isCurrent || installing}
                        onClick={() => void installRemoteWorkspace(entry.id)}
                      >
                        <Download size={12} />
                      </button>
                    </Tip>
                    {!isCurrent ? (
                      // Two presses, same rule as the local row. The armed id is
                      // namespaced with `remote:` so a remote row can never arm
                      // a local row that happens to share its id with a path.
                      <Tip label={remoteForgetArmed ? t('lb.forgetConfirm') : t('lb.forgetHint')}>
                        <button
                          type="button"
                          className={`lb-icon lb-row-action${remoteForgetArmed ? ' is-armed' : ''}`}
                          aria-label={remoteForgetArmed ? t('lb.forgetConfirm') : t('lb.forget')}
                          disabled={blocked}
                          onClick={() => {
                            if (remoteForgetArmed) {
                              setArmedForget(null);
                              removeWithResources(entry.label, entry.id, () => removeRemoteWorkspace(entry.id));
                            } else {
                              setArmedForget(`remote:${entry.id}`);
                            }
                          }}
                          onMouseLeave={() => {
                            if (armedForget === `remote:${entry.id}`) setArmedForget(null);
                          }}
                        >
                          <X size={12} />
                        </button>
                      </Tip>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
          </div>
        </div>
        </section>

        {/* Outside the fold on purpose: a dialog mounted conditionally inside a
            folded region would be unmounted while it is open. */}
        {/* The session row's context menu: an increment over the row's own
            archive / delete buttons, which stay for discoverability. Star and
            rename are allowed on a live session (the runtime edits a mounted
            session's metadata itself); archive keeps the row button's rule. */}
        {sessionMenu !== null && menuRow !== undefined
          ? (() => {
              const row = menuRow;
              const metaOff = blocked || metaUnsupported;
              const metaTip = metaUnsupported ? t('lb.sessionMetaNeedsNewer') : undefined;
              const live = liveIds.has(row.id);
              const items: MenuItem[] = [
                {
                  id: 'star',
                  label: row.starred ? t('lb.unstar') : t('lb.star'),
                  icon: <Star size={13} fill={row.starred ? 'currentColor' : 'none'} />,
                  disabled: metaOff,
                  title: metaTip,
                  onSelect: () => starSession(row.id, !row.starred),
                },
                {
                  id: 'rename',
                  label: t('lb.rename'),
                  icon: <Pencil size={13} />,
                  disabled: metaOff,
                  title: metaTip,
                  onSelect: () => startRename(row),
                },
                ...trackMenuItems(row),
                {
                  id: 'archive',
                  label: live
                    ? t('panel.resume.archiveLive')
                    : row.archived
                      ? t('panel.resume.unarchive')
                      : t('panel.resume.archive'),
                  icon: row.archived ? <ArchiveRestore size={13} /> : <Archive size={13} />,
                  disabled: blockedByBoard || live,
                  onSelect: () => archiveSession(row.id, !row.archived),
                },
                {
                  // One id for both states, so the button (and its focus) is the
                  // same element when the label turns into the confirmation.
                  id: 'delete',
                  label: menuDeleteArmed ? t('lb.deleteConfirm') : t('lb.deleteSession'),
                  icon: menuDeleteArmed ? <X size={13} /> : <Trash2 size={13} />,
                  disabled: blockedByBoard,
                  danger: menuDeleteArmed,
                  keepOpen: !menuDeleteArmed,
                  onSelect: () => {
                    if (!menuDeleteArmed) setMenuDeleteArmed(true);
                    else deleteSession(row.id);
                  },
                },
              ];
              return (
                <ContextMenu
                  x={sessionMenu.x}
                  y={sessionMenu.y}
                  label={t('lb.sessionMenu')}
                  items={items}
                  onClose={closeSessionMenu}
                />
              );
            })()
          : null}
        {/* The workspace row's context menu: an increment over the row's own
            hover buttons, which stay. What it offers is decided in
            `workspaceMenu.ts`; this only gives each entry its words and act. */}
        {workspaceMenu !== null && workspaceMenu.kind === 'local'
          ? (() => {
              const path = workspaceMenu.path;
              const isCurrent = currentWorkspace !== '' && samePath(currentWorkspace, path);
              const bookmarked = workspaces.some((p) => samePath(p, path));
              const entries = localMenuEntries({
                isCurrent,
                blocked,
                blockedByBoard,
                bookmarked,
                canReveal: isHosted(),
              });
              const items = entries.map((item): MenuItem => {
                switch (item.id) {
                  case 'open':
                    return toMenuItem(item, {
                      label: t('lb.menu.open'),
                      icon: <Folder size={13} />,
                      onSelect: () => void enterWorkspace(path),
                    });
                  case 'newSession':
                    return toMenuItem(item, {
                      label: t('lb.menu.newSession'),
                      icon: <Plus size={13} />,
                      // The path is named explicitly: a bare `openSession(null)`
                      // means "here" and would open in the workspace on screen.
                      onSelect: () => void openSession(null, path),
                    });
                  case 'reveal':
                    return toMenuItem(item, {
                      label: t('lb.menu.reveal'),
                      icon: <FolderOpen size={13} />,
                      onSelect: () => void revealLocalFile(path),
                    });
                  case 'copyPath':
                    return toMenuItem(item, {
                      label: t('lb.menu.copyPath'),
                      icon: <Copy size={13} />,
                      onSelect: () => void copyText(path),
                    });
                  case 'addToList':
                    return toMenuItem(item, {
                      label: t('lb.menu.addToList'),
                      icon: <Plus size={13} />,
                      onSelect: () => addWorkspace(path),
                    });
                  default:
                    // 'remove': one id for both states, so the same button (and
                    // its focus) turns into the confirmation.
                    return toMenuItem(item, {
                      label: menuForgetArmed ? t('lb.menu.removeConfirm') : t('lb.menu.remove'),
                      icon: menuForgetArmed ? <X size={13} /> : <Trash2 size={13} />,
                      danger: menuForgetArmed,
                      keepOpen: !menuForgetArmed,
                      onSelect: () => {
                        if (!menuForgetArmed) setMenuForgetArmed(true);
                        else removeWithResources(baseName(path), workspaceIdOf(path, null), () => removeWorkspace(path));
                      },
                    });
                }
              });
              return (
                <ContextMenu
                  x={workspaceMenu.x}
                  y={workspaceMenu.y}
                  label={t('lb.workspaceMenu')}
                  items={items}
                  onClose={closeWorkspaceMenu}
                />
              );
            })()
          : null}
        {workspaceMenu !== null && workspaceMenu.kind === 'remote' && !menuTargetGone
          ? (() => {
              const entry = remoteWorkspaces.find((item) => item.id === workspaceMenu.id);
              if (entry === undefined) return null;
              const host = sshHosts.find((h) => h.id === entry.hostId);
              const isCurrent = currentRemoteWorkspaceId === entry.id;
              const facts = remoteFacts.get(entry.id) ?? null;
              const install = installStatus[entry.id] ?? null;
              const lostKey = isCurrent
                ? rt !== null && isLostPhase(rt.connection.phase)
                  ? activeKey
                  : null
                : facts?.lostKey ?? null;
              const entries = remoteMenuEntries({
                isCurrent,
                blocked,
                blockedByBoard,
                hasLost: lostKey !== null,
                hasReady: facts?.readyKey != null,
                readyBusy: facts?.readyBusy ?? false,
                installing: install !== null && install.stage !== 'done',
                hasHost: host !== undefined,
              });
              const items = entries.map((item): MenuItem => {
                switch (item.id) {
                  case 'reconnect':
                    return toMenuItem(item, {
                      label: t('lb.menu.reconnect'),
                      icon: <RefreshCw size={13} />,
                      onSelect: () => {
                        if (lostKey !== null) void reconnectRemoteSession(lostKey);
                      },
                    });
                  case 'disconnect':
                    return toMenuItem(item, {
                      label: t('lb.menu.disconnect'),
                      icon: <Unplug size={13} />,
                      onSelect: () => {
                        if (facts?.readyKey != null) void detachSession(facts.readyKey);
                      },
                    });
                  case 'open':
                    return toMenuItem(item, {
                      label: t('lb.menu.open'),
                      icon: <Server size={13} />,
                      onSelect: () => void enterRemoteWorkspace(entry.id),
                    });
                  case 'newSession':
                    return toMenuItem(item, {
                      label: t('lb.menu.newSession'),
                      icon: <Plus size={13} />,
                      onSelect: () => void connectRemoteWorkspace(entry.id, { forceNew: true }),
                    });
                  case 'install':
                    return toMenuItem(item, {
                      label: t('lb.menu.install'),
                      icon: <Download size={13} />,
                      onSelect: () => void installRemoteWorkspace(entry.id),
                    });
                  case 'manageHosts':
                    return toMenuItem(item, {
                      label: t('lb.menu.manageHosts'),
                      icon: <Network size={13} />,
                      // The dialog lists every host and cannot be aimed at one.
                      onSelect: () => setHostsOpen(true),
                    });
                  case 'copySsh':
                    return toMenuItem(item, {
                      label: t('lb.menu.copySsh'),
                      icon: <Copy size={13} />,
                      onSelect: () => {
                        if (host !== undefined) void copyText(`${host.user}@${host.host}:${host.port}`);
                      },
                    });
                  case 'copyRemotePath':
                    return toMenuItem(item, {
                      label: t('lb.menu.copyRemotePath'),
                      icon: <Copy size={13} />,
                      onSelect: () => void copyText(entry.remotePath),
                    });
                  default:
                    // 'remove', two presses like the row's own button.
                    return toMenuItem(item, {
                      label: menuForgetArmed ? t('lb.menu.removeConfirm') : t('lb.menu.remove'),
                      icon: menuForgetArmed ? <X size={13} /> : <Trash2 size={13} />,
                      danger: menuForgetArmed,
                      keepOpen: !menuForgetArmed,
                      onSelect: () => {
                        if (!menuForgetArmed) setMenuForgetArmed(true);
                        else removeWithResources(entry.label, entry.id, () => removeRemoteWorkspace(entry.id));
                      },
                    });
                }
              });
              return (
                <ContextMenu
                  x={workspaceMenu.x}
                  y={workspaceMenu.y}
                  label={t('lb.workspaceMenu')}
                  items={items}
                  onClose={closeWorkspaceMenu}
                />
              );
            })()
          : null}
        <AddRemoteWorkspaceModal open={addRemoteOpen} onOpenChange={setAddRemoteOpen} />
        <ManageHostsModal open={hostsOpen} onOpenChange={setHostsOpen} />
        <CloseWorkspaceConfirm
          pending={pendingClose}
          onCancel={() => setPendingClose(null)}
          onConfirm={() => {
            const p = pendingClose;
            setPendingClose(null);
            p?.go();
          }}
        />

        {/* ---------------- sessions ---------------- */}
        <section className="lb-section">
          <div className="lb-section-head">
            <button
              type="button"
              className="lb-section-toggle"
              aria-expanded={!sessionsCollapsed}
              onClick={toggleSessionsCollapsed}
            >
              <ChevronRight size={13} className={`caret${sessionsCollapsed ? '' : ' caret-open'}`} />
              <span className="lb-title">{t('lb.sessions')}</span>
              <span className="sr-only">
                {sessionsCollapsed ? t('lb.unfoldSessions') : t('lb.foldSessions')}
              </span>
            </button>
            {trackAvail === 'ok' || (trackAvail === 'offline' && tracks.list.length > 0) ? (
              <Tip label={trackGroupMode === 'track' ? t('lb.track.flat') : t('lb.track.groupBy')}>
                <button
                  type="button"
                  className={`lb-icon${trackGroupMode === 'track' ? ' is-active' : ''}`}
                  aria-label={trackGroupMode === 'track' ? t('lb.track.flat') : t('lb.track.groupBy')}
                  aria-pressed={trackGroupMode === 'track'}
                  disabled={blocked}
                  onClick={() => setTrackGroup(trackGroupMode === 'track' ? 'flat' : 'track')}
                >
                  <Layers size={13} />
                </button>
              </Tip>
            ) : null}
            <Tip label={t('lb.starredOnly')}>
              <button
                type="button"
                className={`lb-icon${starredOnly ? ' is-active' : ''}`}
                aria-label={t('lb.starredOnly')}
                aria-pressed={starredOnly}
                disabled={blocked}
                onClick={() => {
                  // Same reason as the search button: the list lives inside the
                  // fold, and a filter that cannot be seen is a dead control.
                  if (!starredOnly && sessionsCollapsed) toggleSessionsCollapsed();
                  setStarredOnly((on) => !on);
                }}
              >
                <Star size={13} />
              </button>
            </Tip>
            <Tip label={t('lb.searchSessions')}>
              <button
                type="button"
                className={`lb-icon${sessionSearchOpen ? ' is-active' : ''}`}
                aria-label={t('lb.searchSessions')}
                aria-pressed={sessionSearchOpen}
                disabled={blocked}
                onClick={toggleSessionSearch}
              >
                <Search size={13} />
              </button>
            </Tip>
            <Tip label={t('lb.refreshSessions')}>
              <button
                type="button"
                className="lb-icon"
                aria-label={t('lb.refreshSessions')}
                disabled={blocked}
                onClick={requestSessionList}
              >
                <RefreshCw size={13} />
              </button>
            </Tip>
          </div>

          {/* The cross-session search row. It is a query, not a listing: the
              host scans the workspace's session files and the hits replace
              the saved list while a word is in. The row itself is a
              **statement** — the saved list below is hidden while a query is
              in, not filtered, because a hit row and a session row are two
              different kinds of row (a snippet is not the runtime's preview)
              and drawing both would read as one list with two layouts. */}
          {sessionSearchOpen ? (
            <div className="lb-session-search">
              <Search size={13} className="lb-session-search-icon" aria-hidden />
              <input
                className="lb-session-search-input"
                value={sessionQuery}
                autoFocus
                onChange={(e) => setSessionQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') toggleSessionSearch();
                }}
                placeholder={t('lb.searchSessionsPlaceholder')}
                aria-label={t('lb.searchSessionsPlaceholder')}
                spellCheck={false}
              />
              {sessionQuery !== '' ? (
                <button
                  type="button"
                  className="lb-icon"
                  aria-label={t('lb.searchSessionsPlaceholder')}
                  onClick={() => setSessionQuery('')}
                >
                  <X size={12} />
                </button>
              ) : null}
            </div>
          ) : null}

          {trackNote !== null ? (
            <div className="lb-note" role="alert">
              {trackNote}
            </div>
          ) : null}

          {/* Folded like the right rail's blocks: kept mounted, only the height
              changes, and `inert` keeps Tab out of what nobody can see. The list
              is not dismounted on fold, so folding never re-reads anything. */}
          <div
            className={`collapse${sessionsCollapsed ? ' is-collapsed' : ''}`}
            inert={sessionsCollapsed}
          >
            <div className="lb-fold-inner lb-slide" ref={sessionSlide.containerRef}>
              {/* One capsule for the open group and the saved list together, so
                  switching between a live row and a saved one slides instead of
                  fading out in one list and in again in the other. */}
              <div className="lb-slide-hl" ref={sessionSlide.highlightRef} aria-hidden />
              {/* **The group that made "New session" look dead.**
                  A conversation that has been opened but has not run a turn has
                  no file on disk, and the runtime's `sessions.items` is built by
                  reading those files — so it used to appear in no list at all,
                  and pressing the button changed nothing a person could see. It
                  is drawn **above** the saved list because it is what is
                  happening now, and it is a separate group because "open" and
                  "saved" are two different facts: the runtime owns the second,
                  this end owns the first.

                  What is in here is therefore a conversation with something in
                  it and no file yet — a turn that has not been written down, a
                  draft, a shell. A session that never became one at all is
                  **closed** when the screen moves off it rather than listed
                  (`isUntouchedSession`), which is what keeps the session a launch
                  opens from sitting here for the life of the window.

                  No delete button: there is no file to delete, and closing a
                  conversation is `detachSession`, which is a different act from
                  erasing one. The row is still a way to switch to it, which is
                  what makes a second and third session reachable at all. */}
              {liveOnly.length > 0 && !sessionSearchActive ? (
                <div className="lb-rows lb-live-rows">
                  {liveOnly.map((row) => {
                    const isCurrent = row.key === activeKey;
                    return (
                      <div key={row.key} className="lb-session-wrap">
                        <button
                          type="button"
                          className={`lb-session${isCurrent ? ' is-current' : ''}`}
                          disabled={blocked || isCurrent}
                          aria-current={isCurrent ? 'true' : undefined}
                          onClick={() => focusSession(row.key)}
                        >
                          <span className="lb-session-top">
                            <SessionDot status={row.status} />
                            {/* The id is the runtime's own, so it is the same name
                                the row will carry once the session is saved. Until
                                `init` lands there is no id yet, and the honest
                                label for that moment is the runtime's, not an
                                invented one. */}
                            <span className="lb-session-preview">
                              {row.id !== '' ? row.id : t('lb.sessionPending')}
                            </span>
                            <span className="lb-session-time">{t('lb.unsaved')}</span>
                          </span>
                          <span className="lb-session-meta">
                            {t('lb.sessionOpen')}
                            {refineKeys.has(row.key) ? (
                              <span className="lb-session-learning lb-session-refine" title={t('lb.sessionRefineHint')}>
                                {t('lb.sessionRefine')}
                              </span>
                            ) : learningKeys.has(row.key) ? (
                              <span className="lb-session-learning" title={t('lb.sessionLearningHint')}>
                                {t('lb.sessionLearning')}
                              </span>
                            ) : null}
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {sessionSearchActive ? (
                /* The hits, or the state the answer is in. A hit row is the
                   session's own id plus the line of evidence — the snippet —
                   and nothing the runtime computed: `preview`, `messages` and
                   `steps` have one owner (the runtime), and a hit row that
                   re-cut them would disagree with the saved list about the
                   same session. Clicking a row closes the search and opens
                   the session through the ordinary door. */
                sessionSearching ? (
                  <div className="lb-note">{t('lb.searchSessionsLoading')}</div>
                ) : sessionSearchRemote ? (
                  /* A capability this end does not have, not a failure and not
                     an empty answer — see `sessionSearchRemote`. Said before
                     `sessionSearchFailed`: the two are exclusive today, but
                     "does not apply here" is the stronger fact. */
                  <div className="lb-note">
                    {t('lb.searchSessions.remote')}
                    <div className="lb-note-hint">{t('lb.searchSessions.remoteHint')}</div>
                  </div>
                ) : sessionSearchFailed ? (
                  <div className="lb-note">{t('lb.searchSessions.failed')}</div>
                ) : (sessionSearchHits ?? []).length === 0 ? (
                  <div className="lb-note">
                    {t('lb.searchSessions.noMatch')}
                    <div className="lb-note-hint">{t('lb.searchSessions.noMatchHint')}</div>
                  </div>
                ) : (
                  <div className="lb-rows">
                    {(sessionSearchHits ?? []).map((hit) => (
                      <div key={hit.sessionId} className="lb-session-wrap">
                        <button
                          type="button"
                          className="lb-session"
                          title={hit.sessionId}
                          aria-label={`${t('lb.searchSessions.open')}: ${hit.sessionId}`}
                          disabled={blockedByBoard}
                          onClick={() => {
                            setSessionSearchOpen(false);
                            setSessionQuery('');
                            setSessionSearchHits(null);
                            void openSession(hit.sessionId);
                          }}
                        >
                          <span className="lb-session-top">
                            <span className="lb-session-preview">{hit.sessionId}</span>
                            <span className="lb-session-time">
                              {hit.modifiedAt === null
                                ? t('common.unknown')
                                : formatRelative(hit.modifiedAt * 1000)}
                            </span>
                          </span>
                          <span className="lb-session-meta lb-session-snippet">
                            {hit.snippet}
                            <TrackTag title={trackTitleOf(savedTrackId(hit.sessionId))} />
                          </span>
                        </button>
                      </div>
                    ))}
                  </div>
                )
              ) : !savedSessions.listed ? (
                <div className="lb-note">{t('common.loading')}</div>
              ) : savedSessions.active.length === 0 ? (
                // Only when there is nothing open either: with a live row above,
                // "no past session" is a statement about files and the screen
                // already has a conversation on it.
                liveOnly.length > 0 ? null : (
                  /* The design's empty state: a quiet panel that says what is
                     missing and puts the way forward *inside* it. The old one
                     was two lines of text and left "New session" at the top of
                     the rail, away from the section it fills. */
                  <div className="lb-empty-sessions">
                    <MessageSquare size={18} className="lbes-icon" aria-hidden />
                    <div className="lbes-title">{t('lb.emptySessions.title')}</div>
                    <div className="lbes-hint">{t('lb.emptySessions.hint')}</div>
                    <button
                      type="button"
                      className="lbes-action"
                      disabled={blockedByBoard}
                      onClick={() => void useApp.getState().newSession()}
                    >
                      <Plus size={12} />
                      {t('lb.newSession')}
                    </button>
                  </div>
                )
              ) : visibleSessions.length === 0 ? (
                // Only reachable with the star filter on: the list itself is not
                // empty (the branch above), so this is a statement about the
                // filter, and it says how to get a row into it.
                <div className="lb-empty-sessions">
                  <Star size={18} className="lbes-icon" aria-hidden />
                  <div className="lbes-title">{t('lb.starredEmpty.title')}</div>
                  <div className="lbes-hint">{t('lb.starredEmpty.hint')}</div>
                </div>
              ) : (
                <div className="lb-rows">
                  {renderGrouped((item) => {
                    const isCurrent = item.id === currentSessionId;
                    const armed = armedDelete === item.id;
                    const editing = renamingId === item.id;
                    // While a row is being renamed its body is a `div`, not the
                    // `button`: a text field inside a button hands Space and
                    // Enter to the button, which would open the session instead
                    // of typing. Same box, same classes, so the row does not
                    // move. The cast only tells TypeScript which props to allow.
                    const RowTag = (editing ? 'div' : 'button') as 'button';
                    return (
                      <div
                        key={item.id}
                        className="lb-session-wrap"
                        onContextMenu={(e) => {
                          // The field keeps the platform's own menu (paste etc.).
                          if ((e.target as HTMLElement).tagName === 'INPUT') return;
                          e.preventDefault();
                          if (blocked) return;
                          setMenuDeleteArmed(false);
                          setSessionMenu({ id: item.id, x: e.clientX, y: e.clientY });
                        }}
                      >
                        <RowTag
                          type={editing ? undefined : 'button'}
                          className={`lb-session${isCurrent ? ' is-current' : ''}${editing ? ' is-editing' : ''}`}
                          disabled={editing ? undefined : blocked || isCurrent}
                          aria-current={isCurrent ? 'true' : undefined}
                          // The runtime's own name for the conversation is still
                          // here, on hover, because it is what a person types at
                          // `/resume`. It used to be a third visible line; the
                          // redesign spends that line on the reader instead, and
                          // the id is exactly the sort of fact that is needed
                          // once — when you go looking for it.
                          title={item.id}
                          onClick={editing ? undefined : () => void openSession(item.id)}
                        >
                          <span className="lb-session-top">
                            {/* The dot is **leftmost**, not on the right: the
                                right edge of this row holds the delete button,
                                and a status mark sharing a corner with a
                                destructive control is one misread away from
                                deleting a conversation. The left is free — a
                                session row carries no icon, unlike a workspace
                                row. */}
                            <SessionDot status={statusBySessionId.get(item.id) ?? 'idle'} />
                            {/* Two lines, not three. The first is the **topic** —
                                the runtime's preview of the first user message —
                                and the time rides its right edge, because the two
                                are the row's headline facts. A session that never
                                spoke has no topic; it gets the design's fallback
                                ("Untitled") rather than a blank first line. */}
                            {editing ? (
                              /* Enter and blur commit, Esc cancels; an empty
                                 value clears the custom name. Both keys are
                                 `preventDefault`ed because the window's own Esc
                                 handler (panel / board / interrupt) skips an
                                 event that someone closer already took. */
                              <input
                                ref={renameInputRef}
                                className="lb-session-rename-input"
                                value={renameDraft}
                                maxLength={SESSION_TITLE_MAX}
                                placeholder={item.preview.trim() !== '' ? item.preview : t('lb.untitled')}
                                aria-label={t('lb.renameLabel')}
                                spellCheck={false}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    finishRename(item, true, e.currentTarget.value);
                                  } else if (e.key === 'Escape') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    finishRename(item, false, '');
                                  }
                                }}
                                onBlur={(e) => finishRename(item, true, e.currentTarget.value)}
                              />
                            ) : (
                              <>
                                <span className="lb-session-preview">
                                  {sessionDisplayName(item, t('lb.untitled'))}
                                </span>
                                {item.starred ? (
                                  <>
                                    <Star
                                      size={11}
                                      fill="currentColor"
                                      className="lb-session-star"
                                      aria-hidden
                                    />
                                    <span className="sr-only">{t('lb.starredMark')}</span>
                                  </>
                                ) : null}
                                <span className="lb-session-time">
                                  {item.modifiedAt === null
                                    ? t('common.unknown')
                                    : formatRelative(item.modifiedAt * 1000)}
                                </span>
                              </>
                            )}
                          </span>
                          {/* Both computed by the runtime. `todos` is ready-made
                              progress text, and an empty string means there is no task
                              list — not zero of something. */}
                          <span className="lb-session-meta">
                            {t('panel.resume.messages', { n: item.messages })}
                            {' · '}
                            {t('panel.resume.steps', { n: item.steps })}
                            {item.todos ? ` · ${item.todos}` : ''}
                            {!grouped ? <TrackTag title={trackTitleOf(item.trackId)} /> : null}
                            {refineIds.has(item.id) ? (
                              <span className="lb-session-learning lb-session-refine" title={t('lb.sessionRefineHint')}>
                                {t('lb.sessionRefine')}
                              </span>
                            ) : learningIds.has(item.id) ? (
                              <span className="lb-session-learning" title={t('lb.sessionLearningHint')}>
                                {t('lb.sessionLearning')}
                              </span>
                            ) : null}
                          </span>
                          {/* Visible to a screen reader, invisible on screen: the
                              id is a footnote, not a title, but it is still the
                              conversation's name and the thing `/resume` takes. */}
                          <span className="lb-session-id sr-only">{item.id}</span>
                        </RowTag>
                        {/* The two per-row actions, **stacked** in a column at
                            the wrap's right edge: archive on top, delete under
                            it — the deliberate one above the irreversible one,
                            on both screens that offer the pair (this rail and
                            the board's menu). Both are `lb-row-action`s, so the
                            hover/focus reveal and the armed styling are the
                            wrap's existing rules applied twice, not a second
                            mechanism; the column only arranges them.
                            Archive is one press because it is reversible; the
                            label carries what the next press will do
                            ("Unarchive" on an archived row), which is also what
                            makes an archived row's button honest without an
                            armed state of its own. Disabled for a live child —
                            the same rule the library's rows disable by, shown
                            by the tooltip (`archiveLive`) rather than hidden. */}
                        <div className="lb-session-actions">
                          <Tip
                            label={
                              liveIds.has(item.id)
                                ? t('panel.resume.archiveLive')
                                : item.archived
                                  ? t('panel.resume.unarchive')
                                  : t('panel.resume.archive')
                            }
                          >
                            <button
                              type="button"
                              className="lb-icon lb-row-action"
                              aria-label={
                                item.archived
                                  ? t('panel.resume.unarchive')
                                  : t('panel.resume.archive')
                              }
                              disabled={blockedByBoard || liveIds.has(item.id)}
                              onClick={() => archiveSession(item.id, !item.archived)}
                            >
                              {item.archived ? (
                                <ArchiveRestore size={12} />
                              ) : (
                                <Archive size={12} />
                              )}
                            </button>
                          </Tip>
                          {/* Delete the file, not the row: the runtime waits
                              for the running turn, then re-sends the list. No
                              optimistic removal — the row goes when the runtime
                              says so. Two presses, because a delete cannot be
                              undone. */}
                          <Tip label={armed ? t('lb.deleteConfirm') : t('lb.deleteSession')}>
                            <button
                              type="button"
                              className={`lb-icon lb-row-action${armed ? ' is-armed' : ''}`}
                              aria-label={
                                armed ? t('lb.deleteConfirm') : t('lb.deleteSession')
                              }
                              disabled={blockedByBoard}
                              onClick={() => {
                                if (armed) {
                                  setArmedDelete(null);
                                  deleteSession(item.id);
                                } else {
                                  setArmedDelete(item.id);
                                }
                              }}
                              onMouseLeave={() => {
                                if (armedDelete === item.id) setArmedDelete(null);
                              }}
                            >
                              {armed ? <X size={12} /> : <Trash2 size={12} />}
                            </button>
                          </Tip>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* The workbench — the rail's drawer of destinations.
          It is one card with a head that is also its handle: folded, the card
          is the handle alone (mark, name, count, arrow); open, the body above
          the handle carries a filter and the seven destinations in two groups.
          The body is folded with `.collapse` rather than unmounted, because an
          element that is not there has no height to animate — and the rows keep
          their stagger, which is what makes opening read as a drawer coming up
          rather than a block appearing. Placement and animation live in
          stream.css (`.lb-workbench*`). */}
      <div className="lb-foot">
        <div className={`lb-workbench${footCollapsed ? ' is-collapsed' : ''}`}>
          <div
            className={`collapse${footCollapsed ? ' is-collapsed' : ''}`}
            inert={footCollapsed}
          >
            {/* A padding-free grid item, like the old foot's `.lb-foot-fold`:
                `.collapse > *` clips the content, but padding sits outside that
                clip, so a padded body would keep the folded card a few pixels
                taller than its own head. */}
            <div className="lb-workbench-fold">
              <div className="lb-workbench-body">
                <WorkbenchDrawerBody items={navItems} query={navQuery} onQuery={setNavQuery} />
              </div>
            </div>
          </div>

          {/* The handle. Folded it wears the dark identification tile; open it
              wears the pale green collapse square — the same two objects the
              design draws, and the reason the open state needs no second
              "close" control. The arrow rotates by class, not by swapping the
              glyph, so the two frames are one motion. */}
          <button
            type="button"
            className={`lb-workbench-head${footCollapsed ? ' is-collapsed' : ''}`}
            aria-expanded={!footCollapsed}
            onClick={() => {
              // Closing clears the filter, so reopening shows the drawer rather
              // than whatever was left typed in it.
              if (!footCollapsed) setNavQuery('');
              toggleFootCollapsed();
            }}
          >
            {footCollapsed ? (
              <span className="lb-workbench-mark" aria-hidden>
                <Wrench size={15} />
              </span>
            ) : (
              <span className="lb-workbench-collapse" aria-hidden>
                <ChevronDown size={14} />
              </span>
            )}
            <span className="lb-workbench-title">{t('lb.workbench')}</span>
            {workbenchAttention > 0 ? (
              <Count value={workbenchAttention} attention />
            ) : null}
            {footCollapsed ? (
              <span className="lb-workbench-caret" aria-hidden>
                <ChevronDown size={14} />
              </span>
            ) : null}
            <span className="sr-only">
              {footCollapsed ? t('lb.unfoldFoot') : t('lb.foldFoot')}
            </span>
          </button>
        </div>
      </div>
    </aside>
  );
}

/**
 * The workspace list's "add" button: a Plus that opens a small menu with the
 * two ways a workspace can be added — a local directory or a remote (SSH)
 * one. One entry point, two choices, mirroring the composer's plus menu: the
 * remote list used to have its own section and its own add button, which
 * read as two different features rather than two flavours of the same one.
 *
 * A Radix popover with the menu's existing `.plus-menu` / `.plus-item`
 * styles — the same surface as the composer's plus, so the two read as the
 * same kind of control. The popover is owned by the parent (`menuOpen` is
 * lifted out) so nothing here survives a section fold on its own; closing
 * is simply "stop being open" and the parent's state follows.
 */
function AddWorkspaceMenu({
  menuOpen,
  onMenuOpenChange,
  disabled,
  onLocal,
  onRemote,
  onHosts,
}: {
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  disabled: boolean;
  onLocal: () => void;
  onRemote: () => void;
  /** Open the saved-hosts dialog. A third item rather than a second menu: it is
   *  the same question ("which place should the next work happen in") one step
   *  back — the account those places sit on. */
  onHosts: () => void;
}) {
  const t = useT();
  return (
    <PopoverPrimitive.Root open={menuOpen} onOpenChange={onMenuOpenChange}>
      {/* No `Tip` here: the trigger is a Radix popover trigger (`asChild`
          composes onto the button), and wrapping it in a tooltip would put a
          second composed child in between. The `aria-label` is enough — the
          menu, once open, shows both choices with their names anyway. */}
      <PopoverPrimitive.Trigger asChild>
        <button
          type="button"
          className="lb-icon"
          aria-label={t('lb.addWorkspace')}
          aria-haspopup="menu"
          disabled={disabled}
        >
          <FolderPlus size={14} />
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          className="plus-menu lb-plus-menu"
          align="end"
          side="bottom"
          sideOffset={4}
          aria-label={t('lb.addWorkspace')}
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <div className="plus-menu-list scroll-fade">
            {/* **Each item closes the menu, and that is not cosmetic.** The
                composer's own plus menu does the same (see `PlusMenu`'s
                `close()`), for a reason that shows up here worse than there:
                choosing "Remote" opens a **dialog**, and a popover left mounted
                floats over the sidebar at `--z-dialog`-adjacent stacking —
                on screen it reads as the workspace list being covered by a menu
                that is still waiting for an answer it has already been given.
                Local already closed by accident of opening a native picker;
                relying on that difference would make the two items behave
                differently for no reason a person could see. */}
            <button
              type="button"
              className="plus-item"
              onClick={() => {
                onMenuOpenChange(false);
                onLocal();
              }}
            >
              <Folder size={15} />
              <span className="plus-item-label">{t('lb.workspaceKind.local')}</span>
            </button>
            <button
              type="button"
              className="plus-item"
              onClick={() => {
                onMenuOpenChange(false);
                onRemote();
              }}
            >
              <Server size={15} />
              <span className="plus-item-label">{t('lb.workspaceKind.remote')}</span>
            </button>
            {/* The accounts those places sit on. Drawn only when there is one:
                an empty host list has nothing to manage, and an item that opens
                an empty dialog teaches nothing. */}
            <button
              type="button"
              className="plus-item"
              onClick={() => {
                onMenuOpenChange(false);
                onHosts();
              }}
            >
              <Network size={15} />
              <span className="plus-item-label">{t('lb.manageHosts')}</span>
            </button>
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

/**
 * The connection state badge drawn next to a remote workspace row (§5.1 of
 * the design).
 *
 * A small, closed set of short words rather than a free-form status line,
 * because this sits inside a sidebar row that is already crowded with the
 * workspace name, the "current" tag and the attention count — there is room
 * for one word, not a sentence. The sentence, when `problem` carries one,
 * is the tooltip instead.
 *
 * `'local'` is excluded on purpose: this component is only ever reached for
 * a `remoteWorkspaces` row, which never has that phase (see
 * `createSessionBucket`), so there is one fewer case to render pointlessly.
 */
function ConnectionBadge({
  phase,
  problem,
}: {
  phase: Exclude<ConnectionPhase, 'local'>;
  problem: string | null;
}) {
  const t = useT();
  const tone: 'success' | 'warning' | 'destructive' | 'neutral' =
    phase === 'ready'
      ? 'success'
      : phase === 'failed' || phase === 'interrupted'
        ? 'destructive'
        : phase === 'disconnected' || phase === 'closed'
          ? 'neutral'
          : 'warning';
  // A lookup rather than a template literal for the class name — unlike the
  // i18n key below, a dynamically-built class name is exactly what the
  // project's own `class-audit.mjs` cannot verify against the stylesheet
  // (see its `DYNAMIC_PREFIX` allowlist, which `lb-connection-` is not in),
  // so this spells out all four so the audit can actually check them.
  const toneClass =
    tone === 'success'
      ? 'lb-connection-success'
      : tone === 'warning'
        ? 'lb-connection-warning'
        : tone === 'destructive'
          ? 'lb-connection-destructive'
          : 'lb-connection-neutral';
  const label = t(`conn.${phase}` as const);
  return (
    <span className={`lb-connection ${toneClass}`} role="status" title={problem ?? label}>
      {label}
    </span>
  );
}

/**
 * The install progress badge drawn next to a remote workspace row while
 * `installRemoteWorkspace` is running or has just settled (§8 of the
 * design — "install progress" is its own thing, separate from §5.1's
 * connection states, since an install can run before any connection
 * attempt exists at all).
 *
 * Shown only when there is no live connection badge for the row to draw
 * instead (see the call site): a workspace being both installed and
 * connected at once does not happen, since `enterRemoteWorkspace` is a
 * separate, later action from `installRemoteWorkspace`.
 */
function InstallBadge({ status }: { status: InstallStatus }) {
  const t = useT();
  if (status.error !== null) {
    return (
      <span className="lb-connection lb-connection-destructive" role="status" title={status.error}>
        {t('lb.remote.installFailed')}
      </span>
    );
  }
  if (status.stage === 'done') {
    return (
      <span className="lb-connection lb-connection-success" role="status">
        {t('lb.remote.installDone')}
      </span>
    );
  }
  const label =
    status.stage === 'uploading' && status.totalEntries > 0
      ? t('lb.remote.installUploading', { done: status.uploadedEntries, total: status.totalEntries })
      : t(`install.${status.stage}` as const);
  return (
    <span className="lb-connection lb-connection-warning" role="status">
      {label}
    </span>
  );
}
