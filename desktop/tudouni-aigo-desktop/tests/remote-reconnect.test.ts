/**
 * Reconnecting a remote session whose connection dropped.
 *
 * The reported gap: an SSH session that ended unexpectedly was left as an
 * `interrupted` row with no way back — the current row's button is inert and
 * `retrySession` (the only dial available) opens a *new* conversation. The
 * assertions here are about routing and identity: the same SSH row is dialed
 * with the old session id so the transcript on the host is resumed, the dead
 * bucket is retired, and a local session is never touched.
 *
 * Driven against the same kind of fake Tauri host as `remote-new-session`.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createSessionBucket, useApp } from '@/state/store';
import {
  localMenuEntries,
  parseRemoteRowFacts,
  remoteMenuEntries,
  remoteRowFactsKey,
} from '@/components/sidebar/workspaceMenu';

let localCalls: Record<string, unknown>[] = [];
let remoteCalls: Record<string, unknown>[] = [];
let nextKey = 100;

(globalThis as { window?: unknown }).window = {
  __TAURI_INTERNALS__: {
    invoke(cmd: string, args: Record<string, unknown>) {
      if (cmd === 'runtime_attach') {
        localCalls.push((args.options ?? {}) as Record<string, unknown>);
        return Promise.resolve(nextKey++);
      }
      if (cmd === 'runtime_attach_remote') {
        remoteCalls.push((args.options ?? {}) as Record<string, unknown>);
        return Promise.resolve(nextKey++);
      }
      if (cmd === 'runtime_stderr') return Promise.resolve([]);
      return Promise.resolve(null);
    },
  },
};

const HOST = { id: 'ssh-1', label: 'rvv', host: '10.2.0.4', port: 22, user: 'tudouni', identityFiles: [] };
const ENTRY = {
  id: 'rw-1',
  hostId: HOST.id,
  remotePath: '/repo/rvv-project',
  remoteBinary: '/home/tudouni/.tudouni/runtime/current/tudouni-aigo',
  label: 'rvv:rvv-project',
};
const LAUNCH = { ericai: false, maxSteps: null };

function interrupted(key: string, sessionId: string | null) {
  return {
    ...createSessionBucket(key, ENTRY.remotePath, LAUNCH, ENTRY.id),
    sessionId,
    connection: {
      phase: 'interrupted' as const,
      problem: 'the connection ended unexpectedly (exit code 255)',
    },
  };
}

function screen(sessions: Record<string, ReturnType<typeof createSessionBucket>>, activeKey: string): void {
  useApp.setState({
    sessions,
    order: Object.keys(sessions),
    activeKey,
    modal: null,
    pendingModals: [],
    panel: null,
    startupProblem: null,
    startupNotice: null,
    sshHosts: [HOST],
    remoteWorkspaces: [ENTRY],
    openingRemote: null,
  });
  localCalls = [];
  remoteCalls = [];
}

test('reconnecting an interrupted remote session resumes the same session id', async () => {
  screen({ 'k-dead': interrupted('k-dead', '20261015-082946') as never }, 'k-dead');

  await useApp.getState().reconnectRemoteSession('k-dead');

  assert.equal(localCalls.length, 0, 'a remote path must never reach the local spawn');
  assert.equal(remoteCalls.length, 1);
  assert.equal(remoteCalls[0].remoteWorkspace, ENTRY.remotePath);
  assert.equal(remoteCalls[0].sessionId, '20261015-082946', 'the old conversation is resumed, not replaced');

  const s = useApp.getState();
  assert.ok(!('k-dead' in s.sessions), 'the dead row was retired');
  assert.equal(s.order.length, 1);
  assert.equal(s.sessions[s.activeKey ?? '']?.remoteWorkspaceId, ENTRY.id);
});

test('a local session is left alone', async () => {
  const local = createSessionBucket('k-local', 'C:/work', LAUNCH);
  screen({ 'k-local': local }, 'k-local');

  await useApp.getState().reconnectRemoteSession('k-local');

  assert.equal(localCalls.length, 0);
  assert.equal(remoteCalls.length, 0);
  assert.ok('k-local' in useApp.getState().sessions, 'nothing was detached');
});

test('an unknown key does nothing', async () => {
  screen({}, 'k-none');
  await useApp.getState().reconnectRemoteSession('k-none');
  assert.equal(remoteCalls.length, 0);
});

test('without a session id it still dials the host, as a new conversation', async () => {
  screen({ 'k-dead': interrupted('k-dead', null) as never }, 'k-dead');

  await useApp.getState().reconnectRemoteSession('k-dead');

  assert.equal(remoteCalls.length, 1);
  // The wire carries an absent id as `null` (`options.sessionId ?? null`).
  assert.equal(remoteCalls[0].sessionId ?? null, null, 'no id to resume, so none is sent');
  assert.ok(!('k-dead' in useApp.getState().sessions));
});

test('a second call while one is in flight is ignored', async () => {
  screen({ 'k-dead': interrupted('k-dead', 's-1') as never }, 'k-dead');

  const first = useApp.getState().reconnectRemoteSession('k-dead');
  const second = useApp.getState().reconnectRemoteSession('k-dead');
  await Promise.all([first, second]);

  assert.equal(remoteCalls.length, 1, 'one dial, not two');
});

/* ============================================================
   The workspace row's menu rules
   ============================================================ */

const REMOTE_BASE = {
  isCurrent: false,
  blocked: false,
  blockedByBoard: false,
  hasLost: false,
  hasReady: false,
  readyBusy: false,
  installing: false,
  hasHost: true,
};

const ids = (list: { id: string }[]) => list.map((item) => item.id);

test('menu: a lost session puts reconnect first', () => {
  const list = remoteMenuEntries({ ...REMOTE_BASE, hasLost: true });
  assert.equal(list[0].id, 'reconnect');
  assert.ok(!ids(list).includes('disconnect'));
});

test('menu: no reconnect while everything is fine', () => {
  assert.ok(!ids(remoteMenuEntries(REMOTE_BASE)).includes('reconnect'));
});

test('menu: the row on screen has no open and no remove', () => {
  const list = ids(remoteMenuEntries({ ...REMOTE_BASE, isCurrent: true, hasReady: true }));
  assert.ok(!list.includes('open'));
  assert.ok(!list.includes('remove'));
  assert.ok(list.includes('disconnect'));
});

test('menu: disconnect is refused under a running turn, with a reason', () => {
  const item = remoteMenuEntries({ ...REMOTE_BASE, hasReady: true, readyBusy: true }).find((e) => e.id === 'disconnect');
  assert.equal(item?.disabled, true);
  assert.equal(item?.why, 'turnRunning');
});

test('menu: remove is the last item and sits behind a separator', () => {
  const list = remoteMenuEntries(REMOTE_BASE);
  const last = list[list.length - 1];
  assert.equal(last.id, 'remove');
  assert.equal(last.separatorBefore, true);
  assert.ok(list.slice(0, -1).every((e) => !e.separatorBefore));
});

test('menu: install follows the row button\'s rule', () => {
  const find = (over: Partial<typeof REMOTE_BASE>) =>
    remoteMenuEntries({ ...REMOTE_BASE, ...over }).find((e) => e.id === 'install');
  assert.equal(find({}).disabled, false);
  assert.equal(find({ isCurrent: true })?.disabled, true);
  assert.equal(find({ installing: true })?.disabled, true);
});

test('menu: a local row on screen cannot be opened or removed, and an unlisted one can be added', () => {
  const base = { isCurrent: true, blocked: false, blockedByBoard: false, bookmarked: true, canReveal: true };
  const current = ids(localMenuEntries(base));
  assert.ok(!current.includes('open'));
  assert.ok(!current.includes('remove'));
  assert.ok(current.includes('reveal'));

  const unlisted = localMenuEntries({ ...base, isCurrent: false, bookmarked: false, canReveal: false });
  assert.ok(ids(unlisted).includes('addToList'));
  assert.ok(!ids(unlisted).includes('reveal'));
});

test('row facts: the active lost session is preferred and busy ready sessions are flagged', () => {
  screen(
    {
      'k-a': interrupted('k-a', 's-a') as never,
      'k-b': { ...interrupted('k-b', 's-b'), connection: { phase: 'failed', problem: 'x' } } as never,
    },
    'k-b',
  );
  const s = useApp.getState();
  const facts = parseRemoteRowFacts(remoteRowFactsKey(s)).get(ENTRY.id);
  assert.equal(facts?.lostKey, 'k-b');
  assert.equal(facts?.lost?.phase, 'failed');
  assert.equal(facts?.readyKey, null);
});
