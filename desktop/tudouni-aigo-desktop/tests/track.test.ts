/**
 * Track, desktop side (docs/design/track.md, docs/design/track-contract.md).
 *
 * What is asserted is what is invisible when wrong: which group a session row
 * lands in, which Track a new session joins, whether an answer that arrives on
 * one session's connection reaches every session of that workspace, whether a
 * bind answer updates the bucket it belongs to, and when the controls hide.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { useApp, createSessionBucket } from '@/state/store';
import { PROTOCOL_VERSION, TRACK_MIN_PROTOCOL, type TrackSummary } from '@/protocol/types';
import { projectInit, projectSessionList, projectSessionTrack } from '@/runtime/adapt';
import { loadPrefs } from '@/state/prefs';
import { registerRuntime, unregisterRuntime } from '@/runtime/bus';
import { trackFlag } from '@/runtime/tauri';
import { NO_TRACKS } from '@/state/tracksState';
import { awaitTrackAnswer, resetTrackWaitersForTests, settleTrackRequest } from '@/state/trackLanding';
import { selectDefaultTrackId, selectTrackAvail } from '@/state/selectors/tracks';
import { zh, en } from '@/i18n';
import {
  buildTrackTree,
  defaultTrackFor,
  groupByTrack,
  memberCounts,
  trackAvailability,
  trackFilePath,
  trackDropFor,
  trackSupportOf,
  validateTrackTitle,
} from '@/track/model';
import { TRACK_LIMIT_MIRROR } from '@/track/limits';
import { listTrackDirs, readTrackFile, saveTrackFile, TrackPathError, type TrackFileClient } from '@/track/files';

const track = (id: string, status: TrackSummary['status'], extra: Partial<TrackSummary> = {}): TrackSummary => ({
  id,
  title: id,
  status,
  created_at_ms: 1000,
  updated_at_ms: 1000,
  archived_at_ms: 0,
  context_file_count: 0,
  context_bytes: 0,
  resource_file_count: 0,
  resource_bytes: 0,
  broken: '',
  ...extra,
});

const ID_A = 'tr-aaaa-aaaaaa';
const ID_B = 'tr-bbbb-bbbbbb';
const ID_C = 'tr-cccc-cccccc';
const ID_D = 'tr-dddd-dddddd';

/* ============================================================
   The wire
   ============================================================ */

test('the protocol number is 25 and the Track gate stays 24', () => {
  assert.equal(PROTOCOL_VERSION, 25);
  assert.equal(TRACK_MIN_PROTOCOL, 24);
});

test('a session row without track_id (a runtime below 24) is in no Track', () => {
  const rows = projectSessionList([
    { session_id: 's-1', messages: 0, steps: 0, todos: '', preview: '', modified_at: 1, archived: false },
    { session_id: 's-2', messages: 0, steps: 0, todos: '', preview: '', modified_at: 1, archived: false, track_id: ID_A },
    { session_id: 's-3', messages: 0, steps: 0, todos: '', preview: '', modified_at: 1, archived: false, track_id: null },
  ] as never);
  assert.deepEqual(rows.map((row) => row.trackId), [null, ID_A, null]);
});

test('init.track and ui(track).bound read as a binding, malformed ones as none', () => {
  assert.deepEqual(projectSessionTrack({ id: ID_A, title: 'A', status: 'paused' }), { id: ID_A, title: 'A', status: 'paused' });
  assert.equal(projectSessionTrack({ id: ID_A, title: '', status: 'missing' })?.status, 'missing');
  assert.equal(projectSessionTrack({ id: ID_A, title: 'A', status: 'weird' })?.status, 'missing', 'an unknown status is not guessed active');
  assert.equal(projectSessionTrack(null), null);
  assert.equal(projectSessionTrack({ title: 'no id' }), null);
  const init = projectInit({ v: 1, t: 'init', protocol: 24, session_id: 's', track: { id: ID_A, title: 'A', status: 'active' } } as never);
  assert.equal(init.track?.id, ID_A);
  assert.equal(projectInit({ v: 1, t: 'init', protocol: 23, session_id: 's' } as never).track, null);
});

test('--track rides only a new session', () => {
  assert.equal(trackFlag(undefined, ID_A), ID_A);
  assert.equal(trackFlag('', ID_A), ID_A);
  assert.equal(trackFlag('20260101-000000', ID_A), null, 'a resumed session keeps its own binding');
  assert.equal(trackFlag(undefined, '  '), null);
  assert.equal(trackFlag(undefined, undefined), null);
});

/* ============================================================
   Limits mirror
   ============================================================ */

test('the desktop mirror of the Track limits is the runtime\u2019s', () => {
  const file = resolve(process.cwd(), '..', '..', 'internal', 'track', 'limits.go');
  let source: string;
  try {
    source = readFileSync(file, 'utf8');
  } catch {
    assert.fail(
      `internal/track/limits.go does not exist yet (${file}). The desktop mirrors these ceilings ` +
        '(src/track/limits.ts); the runtime half has to declare them before this can be compared.',
    );
  }
  for (const [name, mirrored] of Object.entries(TRACK_LIMIT_MIRROR)) {
    // `Name = 64`, `Name int = 64` and `Name = 256 << 10` are all spellings Go allows.
    const match = source.match(new RegExp(`\\b${name}\\b[^=\\n]*=\\s*([0-9_]+)(?:\\s*<<\\s*([0-9]+))?`));
    assert.ok(match, `${name} is not declared in internal/track/limits.go`);
    const base = Number(match[1].replace(/_/g, ''));
    const value = match[2] === undefined ? base : base * 2 ** Number(match[2]);
    assert.equal(mirrored, value, `${name}: desktop ${mirrored}, runtime ${value}`);
  }
});

/* ============================================================
   Grouping
   ============================================================ */

test('the rail groups: active by recent activity, then paused, then none, then archived', () => {
  const tracks = [
    track(ID_A, 'active', { updated_at_ms: 5_000 }),
    track(ID_B, 'active', { updated_at_ms: 1_000 }),
    track(ID_C, 'paused', { updated_at_ms: 9_000 }),
    track(ID_D, 'archived', { updated_at_ms: 100, archived_at_ms: 100 }),
  ];
  // B's newest session is more recent than A's own last write, so B outranks A.
  const rows = [
    { id: 's1', modifiedAt: 20, trackId: ID_B },
    { id: 's2', modifiedAt: 3, trackId: ID_A },
    { id: 's3', modifiedAt: 1, trackId: null },
    { id: 's4', modifiedAt: 1, trackId: ID_D },
    { id: 's5', modifiedAt: 1, trackId: 'tr-gone-gone00' },
  ];
  const sections = groupByTrack(rows, tracks, true);
  assert.deepEqual(sections.active.map((b) => b.track.id), [ID_B, ID_A]);
  assert.deepEqual(sections.paused.map((b) => b.track.id), [ID_C]);
  assert.equal(sections.paused[0].rows.length, 0, 'a Track with no sessions is still a group');
  assert.deepEqual(sections.none.map((r) => r.id), ['s3', 's5'], 'a Track nobody lists is no Track');
  assert.deepEqual(sections.archived.map((b) => b.track.id), [ID_D]);
  assert.deepEqual(sections.archived[0].rows.map((r) => r.id), ['s4']);
});

test('before the Track list arrives nothing is grouped, and a broken Track draws no group', () => {
  const rows = [{ id: 's1', modifiedAt: 1, trackId: ID_A }];
  assert.equal(groupByTrack(rows, [track(ID_A, 'active')], false).none.length, 1);
  const broken = groupByTrack(rows, [track(ID_A, 'active', { broken: 'bad json' })], true);
  assert.equal(broken.active.length, 0);
  assert.equal(broken.none.length, 1);
});

test('member counts come from the session lists, a live bucket winning for the same id', () => {
  const counts = memberCounts(
    [
      { id: 's1', modifiedAt: 1, trackId: ID_A },
      { id: 's2', modifiedAt: 1, trackId: ID_A },
      { id: 's3', modifiedAt: 1, trackId: null },
    ],
    [{ sessionId: 's2', trackId: ID_B }, { sessionId: 's3', trackId: ID_A }],
  );
  assert.equal(counts.get(ID_A), 2);
  assert.equal(counts.get(ID_B), 1);
});

/* ============================================================
   The default Track (track.md 6.3)
   ============================================================ */

test('default Track: an active focused Track is inherited', () => {
  const list = [track(ID_A, 'active'), track(ID_B, 'active')];
  assert.deepEqual(defaultTrackFor({ id: ID_A, status: 'active' }, list, ID_B), { id: ID_A, why: 'focused' });
});

test('default Track: a paused focused Track is NOT inherited, and the last choice does not replace it', () => {
  const list = [track(ID_A, 'paused'), track(ID_B, 'active')];
  assert.deepEqual(defaultTrackFor({ id: ID_A, status: 'paused' }, list, ID_B), { id: null, why: 'focused-inactive' });
});

test('default Track: no Track on the focus uses the last choice while it is still active', () => {
  assert.deepEqual(defaultTrackFor(null, [track(ID_B, 'active')], ID_B), { id: ID_B, why: 'last' });
  assert.equal(defaultTrackFor(null, [track(ID_B, 'paused')], ID_B).id, null, 'paused is never a default');
  assert.equal(defaultTrackFor(null, [track(ID_B, 'archived')], ID_B).id, null);
  assert.equal(defaultTrackFor(null, [], ID_B).id, null, 'a Track that no longer exists');
  assert.equal(defaultTrackFor(null, [track(ID_B, 'active', { broken: 'x' })], ID_B).id, null);
  assert.equal(defaultTrackFor(null, [track(ID_B, 'active')], null).id, null);
});

test('default Track: the list is fresher than the handshake', () => {
  // The session says active, the list says it was paused since.
  assert.equal(defaultTrackFor({ id: ID_A, status: 'active' }, [track(ID_A, 'paused')], null).id, null);
  // Archived or gone: also none.
  assert.equal(defaultTrackFor({ id: ID_A, status: 'archived' }, [track(ID_A, 'archived')], ID_B).id, null);
  assert.equal(defaultTrackFor({ id: ID_A, status: 'missing' }, [track(ID_B, 'active')], ID_B).id, null);
});

/* ============================================================
   Availability and the downgrade
   ============================================================ */

test('support is read off init.protocol; unknown is not old', () => {
  assert.equal(trackSupportOf(0), 'unknown');
  assert.equal(trackSupportOf(23), 'old');
  assert.equal(trackSupportOf(24), 'yes');
});

test('Track messages go through a live session of the workspace that speaks 24, the focused one first', () => {
  const facts = [
    { key: 'k1', wsKey: 'w1', ready: true, protocol: 24 },
    { key: 'k2', wsKey: 'w1', ready: true, protocol: 24 },
    { key: 'k3', wsKey: 'w2', ready: true, protocol: 24 },
    { key: 'k4', wsKey: 'w1', ready: false, protocol: 24 },
  ];
  assert.deepEqual(trackAvailability(facts, 'w1', 'k2'), { kind: 'ok', key: 'k2' });
  assert.deepEqual(trackAvailability(facts, 'w1', 'k3'), { kind: 'ok', key: 'k1' }, 'focus elsewhere: the first capable one');
  assert.deepEqual(trackAvailability(facts, 'w9', 'k1'), { kind: 'offline' });
  assert.deepEqual(trackAvailability(facts, null, 'k1'), { kind: 'offline' });
});

test('a workspace whose every runtime is below 24 is "old", not offline', () => {
  const facts = [{ key: 'k1', wsKey: 'w1', ready: true, protocol: 23 }];
  assert.deepEqual(trackAvailability(facts, 'w1', 'k1'), { kind: 'old' });
  // One capable session is enough to carry it.
  assert.deepEqual(
    trackAvailability([...facts, { key: 'k2', wsKey: 'w1', ready: true, protocol: 24 }], 'w1', 'k1'),
    { kind: 'ok', key: 'k2' },
  );
});

/* ============================================================
   The store: ui(track), bound, and the senders
   ============================================================ */

const WS = 'C:/work';
const OTHER_WS = 'C:/other';
const KEYS = ['k1', 'k2', 'k3'];

function fakeRuntime(key: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  registerRuntime({
    key,
    send: (m) => out.push(m as unknown as Record<string, unknown>),
    subscribe: () => () => undefined,
    dispose: () => undefined,
  });
  return out;
}

function reset(protocols: Record<string, number> = { k1: 24, k2: 24, k3: 24 }): Record<string, Record<string, unknown>[]> {
  resetTrackWaitersForTests();
  for (const key of KEYS) unregisterRuntime(key);
  const sent: Record<string, Record<string, unknown>[]> = {};
  const sessions: Record<string, ReturnType<typeof createSessionBucket>> = {};
  for (const key of KEYS) {
    const bucket = createSessionBucket(key, key === 'k3' ? OTHER_WS : WS, { ericai: false, maxSteps: null }, null);
    sessions[key] = {
      ...bucket,
      ready: true,
      sessionId: `S-${key}`,
      session: { ...({} as never), protocol: protocols[key] ?? 24, workspace: key === 'k3' ? OTHER_WS : WS, id: `S-${key}` } as never,
    };
    sent[key] = fakeRuntime(key);
  }
  useApp.setState({
    sessions,
    order: [...KEYS],
    activeKey: 'k1',
    modal: null,
    pendingModals: [],
    panel: null,
    board: null,
    savedSessions: {},
    tracks: {},
    trackOpen: null,
    trackDialog: null,
    trackLast: {},
    trackFolds: {},
  });
  return sent;
}

const deliver = (key: string, msg: Record<string, unknown>): void =>
  useApp.getState().applyRuntimeMessage(key, { v: 1, t: 'ui', kind: 'track', ...msg } as never);

const wsKeyOf = (path: string): string => path.replace(/\\/g, '/').toLowerCase();
function tracksOf(path: string) {
  const state = useApp.getState();
  return state.tracks[wsKeyOf(path)] ?? NO_TRACKS;
}

test('a ui(track) that arrives on one session reaches every session of the same workspace, and no other', () => {
  reset();
  deliver('k2', { tracks: [track(ID_A, 'active')] });
  // Filed by workspace: k1 (same workspace) reads it though it never asked.
  assert.deepEqual(tracksOf(WS).list.map((item) => item.id), [ID_A]);
  assert.equal(tracksOf(WS).loaded, true);
  assert.equal(useApp.getState().activeKey, 'k1');
  assert.equal(selectTrackAvail(useApp.getState()), 'ok');
  // Another workspace heard nothing.
  assert.equal(tracksOf(OTHER_WS).loaded, false);
  assert.deepEqual(tracksOf(OTHER_WS).list, []);
});

test('a list replaces, a detail upserts, a delete removes, and a clean answer clears the error', () => {
  reset();
  deliver('k1', { tracks: [track(ID_A, 'active'), track(ID_B, 'paused')] });
  deliver('k1', {
    tracks: [track(ID_A, 'active'), track(ID_B, 'paused')],
    detail: { ...track(ID_A, 'active', { title: 'Renamed' }), root: `.tudouni/tracks/${ID_A}`, context_files: [], resource_files: [], budget: { used: 10, limit: 16000, estimated: true, over: false }, problems: [], injection_text: 'x' },
  });
  assert.equal(tracksOf(WS).details[ID_A].injection_text, 'x');
  deliver('k1', { detail: { ...track(ID_A, 'archived', { title: 'Renamed' }), root: `.tudouni/tracks/${ID_A}`, context_files: [], resource_files: [], budget: { used: 0, limit: 16000, estimated: true, over: false }, problems: [], injection_text: '' } });
  assert.equal(tracksOf(WS).list.find((item) => item.id === ID_A)?.status, 'archived', 'a detail alone keeps the list row fresh');
  deliver('k1', { error: { code: 'bad_state', message: 'nope' } });
  assert.equal(tracksOf(WS).error?.code, 'bad_state');
  deliver('k1', { tracks: [track(ID_B, 'paused')], changed: { track_id: ID_A, action: 'delete' } });
  assert.deepEqual(tracksOf(WS).list.map((item) => item.id), [ID_B]);
  assert.equal(tracksOf(WS).details[ID_A], undefined, 'a Track that left the list leaves no stale detail');
  assert.equal(tracksOf(WS).error, null);
});

test('bound updates the bucket it answered on, and `bound: null` is a move out', () => {
  reset();
  deliver('k2', { tracks: [track(ID_A, 'active')] });
  deliver('k2', { bound: { id: ID_A, title: 'A', status: 'active' } });
  assert.deepEqual(useApp.getState().sessions.k2.track, { id: ID_A, title: 'A', status: 'active' });
  assert.equal(useApp.getState().sessions.k1.track, null, 'a bind is one session\u2019s fact');
  deliver('k2', { bound: null });
  assert.equal(useApp.getState().sessions.k2.track, null);
  // A message with no `bound` key is an answer about something else.
  deliver('k2', { bound: { id: ID_A, title: 'A', status: 'active' } });
  deliver('k2', { tracks: [track(ID_A, 'active')] });
  assert.equal(useApp.getState().sessions.k2.track?.id, ID_A);
});

test('a bind rewrites the saved row of that session, so the rail regroups at once', () => {
  reset();
  useApp.setState({
    savedSessions: {
      [wsKeyOf(WS)]: {
        workspace: WS,
        remoteWorkspaceId: null,
        items: [{ id: 'S-k2', messages: 1, steps: 0, todos: '', preview: 'p', modifiedAt: 1, archived: false, starred: false, title: '', trackId: null }],
        active: [{ id: 'S-k2', messages: 1, steps: 0, todos: '', preview: 'p', modifiedAt: 1, archived: false, starred: false, title: '', trackId: null }],
        listed: true,
      },
    },
  });
  deliver('k2', { bound: { id: ID_A, title: 'A', status: 'active' } });
  assert.equal(useApp.getState().savedSessions[wsKeyOf(WS)].active[0].trackId, ID_A);
});

test('init.track fills the bucket', () => {
  reset();
  useApp.getState().applyRuntimeMessage('k1', {
    v: 1, t: 'init', protocol: 24, session_id: 'S-k1', resumed: false, model: 'm', provider: 'p', thinking: false, effort: '',
    effort_levels: [], model_catalog: { models: [], aliases: [] }, workspace: WS, max_steps: 1, stream: false, context_tokens: null,
    tools: [], permissions: {}, audit_path: '', notices: [], track: { id: ID_A, title: 'A', status: 'paused' },
  } as never);
  assert.deepEqual(useApp.getState().sessions.k1.track, { id: ID_A, title: 'A', status: 'paused' });
});

test('track_action goes through the focused capable session and resolves with the runtime\u2019s answer', async () => {
  const sent = reset();
  const pending = useApp.getState().trackAction('create', { title: 'T' });
  assert.deepEqual(sent.k1.at(-1), { v: 1, t: 'track_action', action: 'create', title: 'T' });
  deliver('k1', { tracks: [track(ID_A, 'active')], changed: { track_id: ID_A, action: 'create' } });
  assert.deepEqual(await pending, { ok: true, trackId: ID_A });
  // The list is asked for again after a successful act.
  assert.ok(sent.k1.some((m) => m.t === 'track_list'));
});

test('a refusal resolves the waiting action with the runtime\u2019s reason', async () => {
  reset();
  const pending = useApp.getState().trackAction('delete', { trackId: ID_A });
  deliver('k1', { error: { code: 'bad_state', message: 'only archived Tracks can be deleted' } });
  const result = await pending;
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.reason, 'refused');
    assert.equal(result.code, 'bad_state');
  }
});

test('an action that happened is a success even when an error rides beside `changed`', async () => {
  reset();
  const pending = useApp.getState().trackAction('create', { title: 'T' });
  deliver('k1', {
    tracks: [track(ID_A, 'active')],
    changed: { track_id: ID_A, action: 'create' },
    error: { code: 'io', message: 'detail unreadable' },
  });
  assert.deepEqual(await pending, { ok: true, trackId: ID_A });
});

const P25 = { k1: 25, k2: 25, k3: 25 };

test('protocol 25: requests carry a request_id and only the answer naming it settles them', async () => {
  const sent = reset(P25);
  const action = useApp.getState().trackAction('create', { title: 'T' });
  const bind = useApp.getState().bindSessionTrack('k1', ID_B);
  const actionId = sent.k1.find((m) => m.t === 'track_action')?.request_id as string;
  const bindId = sent.k1.find((m) => m.t === 'track_bind')?.request_id as string;
  assert.ok(typeof actionId === 'string' && typeof bindId === 'string' && actionId !== bindId);

  // A focus refresh's error (no request_id) settles nothing.
  deliver('k1', { tracks: [], error: { code: 'not_found', message: 'gone' } });
  // The bind is refused; it must not be taken for the create.
  deliver('k1', { tracks: [], bound: null, error: { code: 'bad_state', message: 'archived' }, request_id: bindId });
  const bindResult = await bind;
  assert.equal(bindResult.ok, false);
  if (!bindResult.ok) assert.equal(bindResult.code, 'bad_state');

  deliver('k1', { tracks: [track(ID_A, 'active')], changed: { track_id: ID_A, action: 'create' }, request_id: actionId });
  assert.deepEqual(await action, { ok: true, trackId: ID_A });
});

test('protocol 25: a refused bind leaves the session where it was', () => {
  reset(P25);
  deliver('k1', { bound: { id: ID_A, title: 'A', status: 'active' } });
  deliver('k1', { bound: null, error: { code: 'not_found', message: 'gone' }, request_id: 'x' });
  assert.equal(useApp.getState().sessions.k1.track?.id, ID_A, 'a refusal is not a move out');
});

test('protocol 25: a track notice settles only the request it names', async () => {
  const sent = reset(P25);
  const bind = useApp.getState().bindSessionTrack('k1', ID_A);
  const bindId = sent.k1.at(-1)?.request_id as string;
  // An id-less notice is about the Track itself (missing, over its limit).
  useApp.getState().applyRuntimeMessage('k1', { v: 1, t: 'notice', level: 'warn', code: 'track', text: 'over limit' } as never);
  useApp.getState().applyRuntimeMessage('k1', { v: 1, t: 'notice', level: 'warn', code: 'track', text: 'malformed', request_id: bindId } as never);
  const result = await bind;
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.message, 'malformed');
});

test('an answer that arrives after its request timed out settles nothing newer', async () => {
  reset(P25);
  const first = awaitTrackAnswer('action', 'w', 'r-old', 5);
  assert.deepEqual(await first, { ok: false, reason: 'timeout' });
  const second = awaitTrackAnswer('action', 'w', 'r-new', 1000);
  assert.equal(settleTrackRequest('r-old', { ok: true, trackId: ID_A }), false, 'the late answer found no waiter');
  assert.equal(settleTrackRequest('r-new', { ok: true, trackId: ID_B }), true);
  assert.deepEqual(await second, { ok: true, trackId: ID_B });
});

test('track_bind always carries the `track` key, null included', async () => {
  const sent = reset();
  const pending = useApp.getState().bindSessionTrack('k2', null);
  const message = sent.k2.at(-1) as Record<string, unknown>;
  assert.equal(message.t, 'track_bind');
  assert.ok('track' in message, 'a missing key would be refused, not read as "move out"');
  assert.equal(message.track, null);
  deliver('k2', { bound: null });
  assert.deepEqual(await pending, { ok: true, trackId: null });
});

test('an old runtime sends nothing and says so', async () => {
  const sent = reset({ k1: 23, k2: 23, k3: 23 });
  assert.equal(selectTrackAvail(useApp.getState()), 'old');
  const result = await useApp.getState().trackAction('create', { title: 'T' });
  assert.deepEqual(result, { ok: false, reason: 'old' });
  assert.equal((await useApp.getState().bindSessionTrack('k1', ID_A)).ok, false);
  useApp.getState().requestTracks();
  assert.equal(sent.k1.length, 0, 'nothing a runtime below 24 would silently drop');
});

test('no live session in the workspace is offline and sends nothing', async () => {
  const sent = reset();
  useApp.setState({ sessions: {}, order: [], activeKey: null });
  assert.equal(selectTrackAvail(useApp.getState()), 'offline');
  assert.deepEqual(await useApp.getState().trackAction('create', { title: 'T' }), { ok: false, reason: 'offline' });
  assert.equal(sent.k1.length, 0);
});

test('the store applies the default rule: focused active Track, paused Track, last choice', () => {
  reset();
  deliver('k1', { tracks: [track(ID_A, 'active'), track(ID_B, 'paused'), track(ID_C, 'active')] });
  useApp.setState({ trackLast: { [wsKeyOf(WS)]: ID_C } });
  assert.equal(selectDefaultTrackId(useApp.getState()), ID_C, 'no Track on the focus: the last choice');
  deliver('k1', { bound: { id: ID_A, title: 'A', status: 'active' } });
  assert.equal(selectDefaultTrackId(useApp.getState()), ID_A, 'the focused active Track');
  deliver('k1', { bound: { id: ID_B, title: 'B', status: 'paused' } });
  assert.equal(selectDefaultTrackId(useApp.getState()), '', 'a paused Track is not inherited');
  deliver('k1', { tracks: [track(ID_A, 'paused'), track(ID_B, 'paused'), track(ID_C, 'active')], bound: { id: ID_A, title: 'A', status: 'active' } });
  assert.equal(selectDefaultTrackId(useApp.getState()), '', 'the list says paused: the list wins over the handshake');
});

/* ============================================================
   Files: the Track's own boundary
   ============================================================ */

test('Track file paths stay under context/ and files/', () => {
  const root = `.tudouni/tracks/${ID_A}`;
  assert.equal(trackFilePath(root, 'context/a.md'), `${root}/context/a.md`);
  assert.equal(trackFilePath(root, 'files/sub/x.docx'), `${root}/files/sub/x.docx`);
  for (const bad of ['track.json', 'context', '../x', 'context/../../x', 'context//a', '/context/a', 'context\\a', 'other/a.md', '']) {
    assert.equal(trackFilePath(root, bad), null, `${bad} must be refused`);
  }
  assert.equal(trackFilePath('.tudouni/tracks/../..', 'context/a.md'), null, 'a root that is not a Track root');
  assert.equal(trackFilePath('src', 'context/a.md'), null);
});

test('the file helpers refuse a path outside the Track before the host hears of it', async () => {
  const calls: string[] = [];
  const client: TrackFileClient = {
    fsRead: async (path) => (calls.push(path), { content: 'hi', size: 2, status: 'ok', truncated: false, mtime_ms: 7, mime: 'text/plain' }),
    fsWrite: async (path) => (calls.push(path), { mtime_ms: 8, size: 3 }),
    fsCreate: async (path) => void calls.push(path),
    fsRename: async (from, to) => void calls.push(`${from}>${to}`),
    fsDelete: async (path) => void calls.push(path),
  };
  const root = `.tudouni/tracks/${ID_A}`;
  await assert.rejects(() => readTrackFile(client, root, '../../etc/passwd'), TrackPathError);
  await assert.rejects(() => saveTrackFile(client, root, 'track.json', '{}', { mtimeMs: 1, size: 1 }), TrackPathError);
  assert.deepEqual(calls, []);
  const read = await readTrackFile(client, root, 'context/a.md');
  assert.equal(read.kind, 'text');
  const saved = await saveTrackFile(client, root, 'context/a.md', 'abc', { mtimeMs: 7, size: 2 });
  assert.deepEqual(saved, { mtimeMs: 8, size: 3 });
});

test('the flat file list folds into a tree, folders first', () => {
  const tree = buildTrackTree(
    [
      { path: 'context/b.md', size: 1, mtime_ms: 5, injected: true, problem: '' },
      { path: 'context/arch/a.md', size: 1, mtime_ms: 9, injected: true, problem: '' },
      { path: 'context/a.md', size: 1, mtime_ms: 1, injected: true, problem: '' },
    ],
    'context',
  );
  assert.deepEqual(tree.map((n) => [n.name, n.kind]), [['arch', 'dir'], ['a.md', 'file'], ['b.md', 'file']]);
  assert.equal(tree[0].children[0].path, 'context/arch/a.md');
  assert.equal(tree[0].mtimeMs, 9);
});

test('an empty folder the host reports is drawn, and only in its own section', () => {
  const tree = buildTrackTree(
    [{ path: 'context/arch/a.md', size: 1, mtime_ms: 9, injected: true, problem: '' }],
    'context',
    ['context/arch', 'context/empty', 'context/empty/deeper', 'files/other'],
  );
  assert.deepEqual(tree.map((n) => [n.name, n.kind]), [['arch', 'dir'], ['empty', 'dir']]);
  assert.equal(tree[0].children.length, 1, 'a folder named by both lists is drawn once');
  assert.equal(tree[1].children[0].path, 'context/empty/deeper');
});

test('listTrackDirs walks folders under context/ and files/ and skips a missing section', async () => {
  const root = `.tudouni/tracks/${ID_A}`;
  const listing: Record<string, { path: string; kind: string }[]> = {
    [`${root}/context`]: [
      { path: `${root}/context/notes`, kind: 'dir' },
      { path: `${root}/context/a.md`, kind: 'file' },
    ],
    [`${root}/context/notes`]: [{ path: `${root}/context/notes/sub`, kind: 'dir' }],
    [`${root}/context/notes/sub`]: [],
  };
  const dirs = await listTrackDirs(
    {
      fsList: async (path) => {
        const entries = listing[path];
        if (entries === undefined) throw new Error('not_found');
        return { entries };
      },
    },
    root,
  );
  assert.deepEqual(dirs, ['context/notes', 'context/notes/sub']);
});

test('a Track title is one trimmed line of at most 80 characters', () => {
  assert.equal(validateTrackTitle('  '), 'empty');
  assert.equal(validateTrackTitle('a\nb'), 'multiline');
  assert.equal(validateTrackTitle('x'.repeat(81)), 'long');
  assert.equal(validateTrackTitle('x'.repeat(80)), null);
  assert.equal(validateTrackTitle('鉴权重构'), null);
});

/* ============================================================
   Prefs and copy
   ============================================================ */

test('the rail\u2019s Track preferences read back, and a corrupted record falls back', () => {
  const ok = loadPrefs(JSON.stringify({ trackGroup: 'flat', trackFolds: { [ID_A]: true, none: false, bad: 'x' }, trackLast: { w: ID_A, bad: 3 } }));
  assert.equal(ok.trackGroup, 'flat');
  assert.deepEqual(ok.trackFolds, { [ID_A]: true, none: false });
  assert.deepEqual(ok.trackLast, { w: ID_A });
  const bad = loadPrefs(JSON.stringify({ trackGroup: 'weird', trackFolds: [1], trackLast: 'x' }));
  assert.equal(bad.trackGroup, 'track');
  assert.deepEqual(bad.trackFolds, {});
  assert.deepEqual(bad.trackLast, {});
  assert.equal(loadPrefs(null).trackGroup, 'track');
});

test('dropping a Track card on a lane maps to the runtime lifecycle verbs', () => {
  assert.equal(trackDropFor('active', 'active'), null);
  assert.deepEqual(trackDropFor('active', 'paused'), { kind: 'actions', actions: ['pause'], verb: 'pause' });
  assert.deepEqual(trackDropFor('paused', 'active'), { kind: 'actions', actions: ['resume'], verb: 'resume' });
  assert.deepEqual(trackDropFor('archived', 'active'), { kind: 'actions', actions: ['reopen'], verb: 'reopen' });
  // No single edge: archived -> paused is a reopen followed by a pause.
  assert.deepEqual(trackDropFor('archived', 'paused'), {
    kind: 'actions',
    actions: ['reopen', 'pause'],
    verb: 'reopenPause',
  });
  // Archiving asks first, from either live status.
  assert.deepEqual(trackDropFor('active', 'archived'), { kind: 'archive', verb: 'archive' });
  assert.deepEqual(trackDropFor('paused', 'archived'), { kind: 'archive', verb: 'archive' });
});

test('every Track key has both languages', () => {
  const enKeys = Object.keys(en).filter((key) => /^(track\.|lb\.track\.|sb\.track\.|block\.track|lb\.tracks)/.test(key));
  assert.ok(enKeys.length > 60);
  for (const key of enKeys) assert.ok((zh as Record<string, string>)[key] !== undefined, `${key} has no Chinese`);
});
