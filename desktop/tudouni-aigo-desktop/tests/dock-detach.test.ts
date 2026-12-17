/**
 * The detached Workspace Dock (dock-detached-window.md): which window writes
 * storage, how the slice routes in each window, how the context travels, and
 * how the three ways the dock window can end leave the preferences (D9).
 *
 * All of it is invisible when wrong: two windows both writing `aigo.prefs`
 * undo each other silently, and a context snapshot that rolls back the dock
 * window's own edit looks like a splitter that jumps back.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { createAppStore, createSessionBucket } from '@/state/store';
import { loadPrefs, sanitizeDockWindowRect } from '@/state/prefs';
import { selectActiveWorkspaceKey } from '@/state/workspaceDock/selectors';
import { activeHostTarget, activeWorkspaceIdOf } from '@/workspaceHost/target';
import {
  markDockWindow,
  setDockToMainSender,
  setDockWindowOps,
  type DockContext,
  type DockToMain,
} from '@/state/workspaceDock/windowRole';
import { ContextTracker, applyContext, dockOutcome, freshApplied } from '@/dock/context';
import { selectTrackAvail, selectWorkspaceTracks } from '@/state/selectors/tracks';
import { trackWsOfBucket } from '@/state/trackLanding';
import type { TrackDetail, TrackSummary } from '@/protocol/types';

/* ---------------- a fake localStorage ---------------- */

const writes: string[] = [];
const storage = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => {
    writes.push(k);
    storage.set(k, v);
  },
  removeItem: (k: string) => void storage.delete(k),
};

afterEach(() => {
  markDockWindow(false);
  setDockToMainSender(null);
  setDockWindowOps(null);
  writes.length = 0;
});

function capture() {
  const sent: DockToMain[] = [];
  setDockToMainSender((m) => sent.push(m));
  return sent;
}

function ops() {
  const calls: string[] = [];
  setDockWindowOps({
    close: () => calls.push('close'),
    focus: () => calls.push('focus'),
    dockIn: () => calls.push('dockIn'),
    reveal: (p) => calls.push(`reveal:${p}`),
    workspaceClosed: (id) => calls.push(`closed:${id}`),
  });
  return calls;
}

const CONTEXT: DockContext = {
  key: { workspaceId: 'rw-1', root: '/srv/app', remoteWorkspaceId: 'rw-1' },
  target: {
    workspaceId: 'rw-1',
    root: '/srv/app',
    remoteWorkspaceId: 'rw-1',
    connection: null,
  },
};

/* ---------------- prefs ---------------- */

test('prefs: dockDetached and dockWindowRect read back, and bad values fall back', () => {
  const good = loadPrefs(JSON.stringify({ dockDetached: true, dockWindowRect: { x: -10, y: 20, width: 500, height: 700 } }));
  assert.equal(good.dockDetached, true);
  assert.deepEqual(good.dockWindowRect, { x: -10, y: 20, width: 500, height: 700 });

  const bad = loadPrefs(JSON.stringify({ dockDetached: 'yes', dockWindowRect: { x: 1, y: 2, width: 0, height: 9 } }));
  assert.equal(bad.dockDetached, false);
  assert.equal(bad.dockWindowRect, null);

  const none = loadPrefs(null);
  assert.equal(none.dockDetached, false);
  assert.equal(none.dockWindowRect, null);

  assert.equal(sanitizeDockWindowRect({ x: 1, y: 2, width: 3 }), null);
  assert.equal(sanitizeDockWindowRect({ x: NaN, y: 2, width: 3, height: 4 }), null);
  assert.equal(sanitizeDockWindowRect('nope'), null);
});

/* ---------------- one writer ---------------- */

test('main window: dock edits persist to localStorage as before', () => {
  const store = createAppStore();
  store.getState().setDockTermVisible(!store.getState().dockTermVisible);
  store.getState().toggleWorkspaceDir('ws', 'src', true);
  assert.ok(writes.includes('aigo.prefs'));
  assert.ok(writes.includes('aigo.workspaceDock.ui'));
});

test('dock window: edits write nothing and become patches for the main window', () => {
  markDockWindow();
  const sent = capture();
  const store = createAppStore();
  store.setState({ dockTermVisible: true, dockMode: 'explorer' });
  store.getState().setDockTermVisible(false);
  store.getState().setDockMode('git');
  store.getState().setDockNavWidth(300);
  // Its own id: the main-window test above stored `ws/src` already.
  store.getState().toggleWorkspaceDir('ws-dock', 'src', true);
  store.getState().setWorkspaceSelectedFile('ws-dock', 'src/a.ts');
  assert.deepEqual(writes, [], 'localStorage has one writer: the main window');
  assert.equal(store.getState().dockTermVisible, false, 'applied locally too');
  const prefs = sent.filter((m) => m.t === 'prefs').map((m) => (m as { patch: unknown }).patch);
  assert.deepEqual(prefs, [{ dockTermVisible: false }, { dockMode: 'git' }, { dockNavWidth: 300 }]);
  const ui = sent.filter((m) => m.t === 'workspace_ui');
  assert.equal(ui.length, 2);
  assert.deepEqual((ui[1] as { ui: { selectedFile: string } }).ui.selectedFile, 'src/a.ts');
});

test('dock window: closing the dock runs the X flow instead of flipping a flag', () => {
  markDockWindow();
  capture();
  const calls = ops();
  const store = createAppStore();
  store.setState({ dockOpen: true });
  store.getState().setDockOpen(false);
  assert.equal(store.getState().dockOpen, true, 'the window is still up until the flow finishes');
  assert.deepEqual(calls, ['close']);
  store.getState().runDockShortcut('dock');
  assert.deepEqual(calls, ['close', 'close']);
});

test('dock window: a pick finished or abandoned there is reported to the main window', () => {
  markDockWindow();
  const sent = capture();
  const store = createAppStore();
  store.setState({ dockPick: 'attach' });
  assert.equal(store.getState().finishDockPick(), 'attach');
  store.setState({ dockPick: 'attach' });
  store.getState().cancelDockPick();
  assert.deepEqual(
    sent.filter((m) => m.t === 'pick_end'),
    [
      { t: 'pick_end', done: true },
      { t: 'pick_end', done: false },
    ],
  );
});

test('dock window: the mode preference and the rect are not its to change', () => {
  markDockWindow();
  capture();
  const store = createAppStore();
  store.setState({ dockDetached: true });
  store.getState().setDockDetached(false);
  store.getState().setDockWindowRect({ x: 1, y: 2, width: 3, height: 4 });
  assert.equal(store.getState().dockDetached, true);
  assert.equal(store.getState().dockWindowRect, null);
});

/* ---------------- main window routing while detached ---------------- */

test('main window, detached: reaching for the dock brings its window to the front', () => {
  const calls = ops();
  const store = createAppStore();
  store.setState({ dockDetached: true, dockOpen: true });
  store.getState().setDockMode('git');
  store.getState().startDockPick('attach');
  store.getState().runDockShortcut('terminal');
  assert.equal(calls.filter((c) => c === 'focus').length, 3);
  assert.equal(store.getState().dockPick, 'attach', 'the pick is set where the context is built');
});

test('main window, docked: nothing reaches for another window', () => {
  const calls = ops();
  const store = createAppStore();
  store.setState({ dockDetached: false, dockOpen: true });
  store.getState().setDockMode('git');
  store.getState().startDockPick('attach');
  assert.deepEqual(calls, []);
});

/* ---------------- selectors ---------------- */

test('selectors: a dock context wins over the sessions', () => {
  const store = createAppStore();
  const bucket = createSessionBucket('k1', 'C:/local/app', { ericai: false, maxSteps: null });
  store.setState({ sessions: { k1: bucket }, order: ['k1'], activeKey: 'k1' });
  const local = selectActiveWorkspaceKey(store.getState());
  assert.ok(local !== null && local.remoteWorkspaceId === null);

  store.setState({ dockContext: CONTEXT });
  assert.deepEqual(selectActiveWorkspaceKey(store.getState()), CONTEXT.key);
  assert.equal(activeHostTarget(store.getState()), CONTEXT.target);
  assert.equal(activeWorkspaceIdOf(store.getState()), 'rw-1');
});

/* ---------------- the context ---------------- */

test('context: the first read applies everything and acts on no stale command', () => {
  const main = createAppStore();
  main.setState({ dockMode: 'git', dockPick: null });
  const tracker = new ContextTracker();
  tracker.update(main.getState());
  tracker.command({ kind: 'close' });
  tracker.markOpened();
  const dock = createAppStore();
  const { applied, commands } = applyContext(dock, tracker.payload(main.getState()), freshApplied());
  assert.equal(dock.getState().dockMode, 'git');
  assert.deepEqual(commands, [], 'a close from before this window was opened is not for it');
  assert.ok(applied.rev !== null);
});

test('context: a command issued while the window was starting is delivered on the first read', () => {
  const main = createAppStore();
  const tracker = new ContextTracker();
  tracker.update(main.getState());
  tracker.markOpened();
  tracker.command({ kind: 'reveal', path: 'src/a.ts' });
  const dock = createAppStore();
  const { commands } = applyContext(dock, tracker.payload(main.getState()), freshApplied());
  assert.deepEqual(commands.map((c) => c.kind), ['reveal']);
});

test('context: the dock window\'s own edits are not rolled back by a crossing snapshot', () => {
  const main = createAppStore();
  main.setState({ dockTermVisible: true, uiLang: 'en' });
  const tracker = new ContextTracker();
  tracker.update(main.getState());
  const dock = createAppStore();
  let { applied } = applyContext(dock, tracker.payload(main.getState()), freshApplied());

  // The dock window folds the terminal; the patch is still in flight when the
  // main window changes the language and pushes.
  dock.setState({ dockTermVisible: false });
  main.setState({ uiLang: 'zh' });
  assert.equal(tracker.update(main.getState()), true);
  ({ applied } = applyContext(dock, tracker.payload(main.getState()), applied));
  assert.equal(dock.getState().uiLang, 'zh');
  assert.equal(dock.getState().dockTermVisible, false, 'the dock section did not move, so it is not applied');

  // The patch lands in the main window: the baseline moves, nothing is pushed.
  main.setState({ dockTermVisible: false });
  assert.equal(tracker.update(main.getState(), { fromDock: true }), false);

  // The main window toggles the terminal itself (status bar): that is applied.
  main.setState({ dockTermVisible: true });
  assert.equal(tracker.update(main.getState()), true);
  ({ applied } = applyContext(dock, tracker.payload(main.getState()), applied));
  assert.equal(dock.getState().dockTermVisible, true);
});

test('context: an older epoch is ignored, and commands are delivered once', () => {
  const main = createAppStore();
  const tracker = new ContextTracker();
  tracker.update(main.getState());
  const dock = createAppStore();
  const early = tracker.payload(main.getState());
  let { applied } = applyContext(dock, tracker.payload(main.getState()), freshApplied());
  assert.deepEqual(applyContext(dock, early, applied).applied, applied);

  tracker.command({ kind: 'workspace_closed', workspaceId: 'ws' });
  const p = tracker.payload(main.getState());
  const once = applyContext(dock, p, applied);
  assert.equal(once.commands.length, 1);
  applied = once.applied;
  assert.equal(applyContext(dock, { ...p, epoch: p.epoch + 1 }, applied).commands.length, 0);
});

test('context: a pick from the main window opens the Explorer navigator in the dock window', () => {
  const main = createAppStore();
  const tracker = new ContextTracker();
  tracker.update(main.getState());
  const dock = createAppStore();
  let { applied } = applyContext(dock, tracker.payload(main.getState()), freshApplied());
  dock.setState({ dockMode: 'git', dockPane: 'viewer' });
  main.setState({ dockPick: 'attach' });
  tracker.update(main.getState());
  ({ applied } = applyContext(dock, tracker.payload(main.getState()), applied));
  assert.equal(dock.getState().dockPick, 'attach');
  assert.equal(dock.getState().dockMode, 'explorer');
  assert.equal(dock.getState().dockPane, 'navigator');
});

test('context: the dock window borrows the main window\'s Track list and availability', () => {
  const main = createAppStore();
  const tracker = new ContextTracker();
  tracker.update(main.getState());
  const dock = createAppStore();
  let { applied } = applyContext(dock, tracker.payload(main.getState()), freshApplied());
  assert.equal(selectTrackAvail(dock.getState()), 'offline');

  // The main window has a live Track-speaking session and a list for its workspace.
  const bucket = createSessionBucket('k1', 'C:/local/app', { ericai: false, maxSteps: null });
  bucket.ready = true;
  bucket.session = { ...(bucket.session ?? {}), workspace: 'C:/local/app', protocol: 25 } as typeof bucket.session;
  const ws = trackWsOfBucket(bucket) as string;
  const track = { id: 'tr-1', title: 'test', status: 'active', broken: '' } as TrackSummary;
  main.setState({
    sessions: { k1: bucket },
    order: ['k1'],
    activeKey: 'k1',
    tracks: { [ws]: { list: [track], loaded: true, details: { 'tr-1': {} as TrackDetail }, error: null, at: 1 } },
  });
  assert.equal(tracker.update(main.getState()), true);
  ({ applied } = applyContext(dock, tracker.payload(main.getState()), applied));
  assert.equal(selectTrackAvail(dock.getState()), 'ok');
  assert.deepEqual(selectWorkspaceTracks(dock.getState()).list.map((t) => t.id), ['tr-1']);
  assert.deepEqual(selectWorkspaceTracks(dock.getState()).details, {}, 'details do not ride the context');
  assert.ok(applied.rev !== null);
});

test('dock window: asking for the Track list goes to the main window', () => {
  markDockWindow();
  const sent = capture();
  const store = createAppStore();
  store.getState().requestTracks();
  store.getState().requestTracks('tr-1');
  assert.deepEqual(sent, [{ t: 'request_tracks' }, { t: 'request_tracks', trackId: 'tr-1' }]);
});

/* ---------------- how the window ends (D9) ---------------- */

test('outcomes: dock back in shows it docked; X and a vanished window hide it and keep the mode', () => {
  assert.deepEqual(dockOutcome('returning'), { dockOpen: true, dockDetached: false });
  assert.deepEqual(dockOutcome('closed'), { dockOpen: false });
  assert.deepEqual(dockOutcome('gone'), { dockOpen: false });
});
