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
import { projectTrackDetail, projectTrackSummary } from '@/track/project';
import {
  buildHistoryRows,
  classifySummarize,
  handoffGate,
  historyAvailability,
  historyStateOf,
  SUMMARIZE_WAIT_MS,
  trackHistoryVisible,
} from '@/track/model';
import { planBatch, summarizeBatch, summarizeSession } from '@/track/summarize';
import { isRefAction, splitForReference } from '@/track/model';
import type { TrackSessionFile } from '@/protocol/types';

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
  history_injection: false,
  session_file_count: 0,
  session_bytes: 0,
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
  assert.deepEqual(defaultTrackFor(null, [track(ID_B, 'active')], ''), { id: null, why: 'none' }, '"No Track" chosen last');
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

test('choosing "No Track" for a new session is remembered and beats an older Track choice', async () => {
  reset();
  deliver('k1', { tracks: [track(ID_C, 'active')] });
  // Opening a real session is not this test's concern; the stub is put back.
  const realOpen = useApp.getState().openSession;
  useApp.setState({ trackLast: { [wsKeyOf(WS)]: ID_C }, openSession: async () => {} } as never);
  try {
    assert.equal(selectDefaultTrackId(useApp.getState()), ID_C);
    await useApp.getState().newSession(null);
    assert.equal(useApp.getState().trackLast[wsKeyOf(WS)], '', 'the explicit "no Track" is stored');
    assert.equal(selectDefaultTrackId(useApp.getState()), '', 'the next default is no Track');
    await useApp.getState().newSession();
    assert.equal(useApp.getState().trackLast[wsKeyOf(WS)], '', 'a default-rule session changes nothing');
    await useApp.getState().newSession(ID_C);
    assert.equal(selectDefaultTrackId(useApp.getState()), ID_C, 'picking a Track again takes over');
  } finally {
    useApp.setState({ openSession: realOpen });
  }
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

/* ============================================================
   Session history (protocol 27, track-contract-3.md)
   ============================================================ */

const P27 = { k1: 27, k2: 27, k3: 27 };
const SID = '20260510-142000';
const sessionFile = (id: string, extra: Partial<TrackSessionFile> = {}): TrackSessionFile => ({
  path: `sessions/${id}.md`,
  session_id: id,
  size: 100,
  mtime_ms: 5_000,
  generated_at_ms: 4_000,
  messages: 10,
  edited: false,
  stale: false,
  member: true,
  injected: true,
  problem: '',
  ...extra,
});

test('the summary and detail read the history fields, and a runtime below 27 reads as off and empty', () => {
  const old = projectTrackSummary({ id: ID_A, title: 'A', status: 'active' });
  assert.equal(old?.history_injection, false, 'a missing key is "off", never "on"');
  assert.equal(old?.session_file_count, 0);
  assert.equal(old?.session_bytes, 0);
  const oldDetail = projectTrackDetail({ id: ID_A, title: 'A', status: 'active', root: `.tudouni/tracks/${ID_A}` });
  assert.deepEqual(oldDetail?.session_files, []);
  assert.deepEqual(oldDetail?.history_budget, { used: 0, limit: 0, estimated: true, over: false });

  const next = projectTrackDetail({
    id: ID_A,
    title: 'A',
    status: 'active',
    root: `.tudouni/tracks/${ID_A}`,
    history_injection: true,
    session_file_count: 2,
    session_bytes: 300,
    history_budget: { used: 120, limit: 8000, estimated: true, over: false },
    session_files: [
      { path: 'sessions/s1.md', session_id: 's1', size: 10, mtime_ms: 7, generated_at_ms: 0, messages: -1, edited: true, stale: false, member: true, injected: true, problem: '' },
      { path: 'sessions/s2.md', session_id: 's2', size: 10, mtime_ms: 8, member: false, problem: 'orphan' },
      'junk',
    ],
  });
  assert.equal(next?.history_injection, true);
  assert.equal(next?.session_files.length, 2, 'a row that is not an object is dropped');
  assert.equal(next?.session_files[0].messages, -1);
  assert.equal(next?.session_files[0].generated_at_ms, 0);
  assert.equal(next?.session_files[1].messages, -1, 'a missing count is unknown, not 0 messages');
  assert.equal(next?.session_files[1].member, false);
  assert.equal(next?.history_budget.limit, 8000);
});

test('the history limits are mirrored with the values the contract names', () => {
  assert.equal(TRACK_LIMIT_MIRROR.HistoryTokenBudget, 16000);
  assert.equal(TRACK_LIMIT_MIRROR.MaxListedSessions, 50);
  assert.equal(TRACK_LIMIT_MIRROR.MaxSessionSummaryBytes, 32768);
  assert.equal(TRACK_LIMIT_MIRROR.MaxSessionFiles, 200);
  assert.equal(TRACK_LIMIT_MIRROR.SummaryTargetRunes, 800);
});

test('sessions/ is inside the Track boundary, one flat level only', () => {
  const root = `.tudouni/tracks/${ID_A}`;
  assert.equal(trackFilePath(root, `sessions/${SID}.md`), `${root}/sessions/${SID}.md`);
  for (const bad of ['sessions', 'sessions/', 'sessions/a/b.md', 'sessions/../track.json', 'sessions//a.md', 'session/a.md', '/sessions/a.md']) {
    assert.equal(trackFilePath(root, bad), null, `${bad} must be refused`);
  }
  // The other two sections are as they were.
  assert.equal(trackFilePath(root, 'context/a/b.md'), `${root}/context/a/b.md`);
});

test('the file helpers read, save and delete a summary but never reach track.json', async () => {
  const calls: string[] = [];
  const client: TrackFileClient = {
    fsRead: async (path) => (calls.push(`read ${path}`), { content: 'x', size: 1, status: 'ok', truncated: false, mtime_ms: 1, mime: 'text/markdown' }),
    fsWrite: async (path) => (calls.push(`write ${path}`), { mtime_ms: 2, size: 2 }),
    fsCreate: async () => undefined,
    fsRename: async () => undefined,
    fsDelete: async (path) => void calls.push(`delete ${path}`),
  };
  const root = `.tudouni/tracks/${ID_A}`;
  const { deleteTrackFile } = await import('@/track/files');
  await readTrackFile(client, root, `sessions/${SID}.md`);
  await saveTrackFile(client, root, `sessions/${SID}.md`, 'y', { mtimeMs: 1, size: 1 });
  await deleteTrackFile(client, root, `sessions/${SID}.md`);
  assert.deepEqual(calls, [`read ${root}/sessions/${SID}.md`, `write ${root}/sessions/${SID}.md`, `delete ${root}/sessions/${SID}.md`]);
  await assert.rejects(() => deleteTrackFile(client, root, 'sessions/x/y.md'), TrackPathError);
  await assert.rejects(() => deleteTrackFile(client, root, 'track.json'), TrackPathError);
});

test('a summary\u2019s state: none, fresh, stale, edited, and a file with its own problem is not injected', () => {
  assert.equal(historyStateOf(null), 'none');
  assert.equal(historyStateOf(sessionFile('a')), 'fresh');
  assert.equal(historyStateOf(sessionFile('a', { stale: true })), 'stale');
  assert.equal(historyStateOf(sessionFile('a', { edited: true })), 'edited');
  assert.equal(historyStateOf(sessionFile('a', { edited: true, stale: true })), 'edited');
  assert.equal(historyStateOf(sessionFile('a', { injected: false, problem: 'too_large' })), 'not_injected');
  assert.equal(historyStateOf(sessionFile('a', { injected: false })), 'not_injected');
});

test('history rows: members newest first, orphans apart, and off says "off" for every row', () => {
  const members = [
    { id: 'old', title: 'Old', modifiedAt: 100 },
    { id: 'new', title: 'New', modifiedAt: 300 },
    { id: 'none', title: 'Plain', modifiedAt: 200 },
  ];
  const files = [
    sessionFile('old', { stale: true }),
    sessionFile('new'),
    sessionFile('gone', { member: false, injected: false, problem: 'orphan' }),
    sessionFile('moved', { member: false }),
  ];
  const on = buildHistoryRows(members, files, true);
  assert.deepEqual(on.rows.map((r) => r.sessionId), ['new', 'none', 'old']);
  assert.deepEqual(on.rows.map((r) => r.shown), ['fresh', 'none', 'stale']);
  assert.deepEqual(on.orphans.map((f) => f.session_id), ['gone', 'moved'], 'member:false is an orphan whatever its problem says');
  assert.equal(on.rows.every((r) => r.file === null || r.file.member), true, 'an orphan is never a member\u2019s summary');

  const off = buildHistoryRows(members, files, false);
  assert.deepEqual(off.rows.map((r) => r.shown), ['off', 'off', 'off']);
  assert.deepEqual(off.rows.map((r) => r.state), ['fresh', 'none', 'stale'], 'the real state is kept for the tooltip');
});

test('a member summary whose session is not in the saved list still gets a row', () => {
  const { rows } = buildHistoryRows([], [sessionFile('hidden', { mtime_ms: 9_000 })], true);
  assert.deepEqual(rows.map((r) => [r.sessionId, r.title, r.activeAtMs]), [['hidden', '', 9_000]]);
});

test('the column is hidden below 27, shown with a live 27 runtime, and read-only offline only when there is history', () => {
  const base = { history_injection: false, session_file_count: 0, session_bytes: 0 };
  assert.equal(trackHistoryVisible('ok', base), true);
  assert.equal(trackHistoryVisible('old', { ...base, history_injection: true, session_file_count: 3 }), false);
  assert.equal(trackHistoryVisible('offline', base), false);
  assert.equal(trackHistoryVisible('offline', { ...base, session_file_count: 1 }), true);
  assert.equal(trackHistoryVisible('offline', { ...base, history_injection: true }), true);
  assert.equal(trackHistoryVisible('ok', undefined), true);
  assert.equal(trackHistoryVisible('offline', undefined), false);
});

test('the history verbs are carried only by a runtime at 27', () => {
  const facts = [
    { key: 'a', wsKey: 'w', ready: true, protocol: 26 },
    { key: 'b', wsKey: 'w', ready: true, protocol: 27 },
  ];
  assert.deepEqual(historyAvailability(facts, 'w', 'a'), { kind: 'ok', key: 'b' }, 'the focused one is too old, so the capable one carries it');
  assert.deepEqual(historyAvailability(facts.slice(0, 1), 'w', 'a'), { kind: 'old' });
  assert.deepEqual(historyAvailability([], 'w', null), { kind: 'offline' });
  assert.deepEqual(historyAvailability([{ ...facts[1], ready: false }], 'w', 'b'), { kind: 'offline' });
});

test('the session\u2019s own handoff entry is greyed with a reason', () => {
  const ok = { trackId: ID_A, trackStatus: 'active' as const, sessionId: SID, ready: true, protocol: 27 };
  assert.deepEqual(handoffGate(ok), { ok: true });
  assert.deepEqual(handoffGate({ ...ok, trackStatus: 'paused' }), { ok: true });
  assert.deepEqual(handoffGate({ ...ok, trackId: null }), { ok: false, why: 'no_track' });
  for (const status of ['archived', 'missing', 'broken', null] as const) {
    assert.deepEqual(handoffGate({ ...ok, trackStatus: status }), { ok: false, why: 'track_state' });
  }
  assert.deepEqual(handoffGate({ ...ok, sessionId: null }), { ok: false, why: 'no_session' });
  assert.deepEqual(handoffGate({ ...ok, ready: false }), { ok: false, why: 'offline' });
  assert.deepEqual(handoffGate({ ...ok, protocol: 26 }), { ok: false, why: 'old' });
  assert.deepEqual(handoffGate({ ...ok, protocol: 0 }), { ok: false, why: 'offline' });
});

test('enable_history / disable_history send only the track id, and nothing goes to a runtime below 27', async () => {
  const sent = reset(P27);
  const on = useApp.getState().trackAction('enable_history', { trackId: ID_A });
  const msg = sent.k1.find((m) => m.t === 'track_action') as Record<string, unknown>;
  assert.equal(msg.action, 'enable_history');
  assert.equal(msg.track_id, ID_A);
  assert.ok(!('session_id' in msg) && !('force' in msg) && !('title' in msg));
  deliver('k1', { tracks: [track(ID_A, 'active', { history_injection: true })], changed: { track_id: ID_A, action: 'enable_history' }, request_id: msg.request_id });
  assert.deepEqual(await on, { ok: true, trackId: ID_A });

  const old = reset({ k1: 26, k2: 26, k3: 26 });
  assert.deepEqual(await useApp.getState().trackAction('disable_history', { trackId: ID_A }), { ok: false, reason: 'old' });
  assert.deepEqual(await useApp.getState().trackAction('summarize_session', { trackId: ID_A, sessionId: SID, force: false }), { ok: false, reason: 'old' });
  assert.equal(old.k1.length, 0, 'a message a 26 runtime would answer with unknown_action is never sent');
  // The lifecycle verbs still work there.
  const pause = useApp.getState().trackAction('pause', { trackId: ID_A });
  assert.equal(old.k1.at(-1)?.action, 'pause');
  // 26 echoes request_id (25+), so the answer must name the request.
  deliver('k1', { changed: { track_id: ID_A, action: 'pause' }, request_id: old.k1.at(-1)?.request_id });
  assert.equal((await pause).ok, true);
});

test('a history verb is carried by a 27 session even when the focused one is older', async () => {
  const sent = reset({ k1: 26, k2: 27, k3: 27 });
  const pending = useApp.getState().trackAction('enable_history', { trackId: ID_A });
  assert.equal(sent.k1.length, 0);
  assert.equal(sent.k2.at(-1)?.action, 'enable_history');
  deliver('k2', { changed: { track_id: ID_A, action: 'enable_history' }, request_id: sent.k2.at(-1)?.request_id });
  assert.equal((await pending).ok, true);
});

test('summarize_session carries track_id, session_id, force and a request_id, and settles on the answer naming it', async () => {
  const sent = reset(P27);
  const act = (action: never, args: never) => useApp.getState().trackAction(action, args);
  const pending = summarizeSession(act, ID_A, SID, false);
  const msg = sent.k1.find((m) => m.t === 'track_action') as Record<string, unknown>;
  assert.equal(msg.action, 'summarize_session');
  assert.equal(msg.track_id, ID_A);
  assert.equal(msg.session_id, SID);
  assert.equal(msg.force, false, 'force is always on the message, and false unless the person agreed');
  assert.equal(typeof msg.request_id, 'string');
  // A list refresh's answer (no request_id) must not settle it.
  deliver('k1', { tracks: [track(ID_A, 'active')] });
  deliver('k1', {
    tracks: [track(ID_A, 'active')],
    changed: { track_id: ID_A, action: 'summarize_session', session_id: SID },
    request_id: msg.request_id,
  });
  assert.deepEqual(await pending, { kind: 'ok' });
});

test('edited asks first; only a yes sends the request again with force: true', async () => {
  const sent = reset(P27);
  const act = (action: never, args: never) => useApp.getState().trackAction(action, args);
  const first = summarizeSession(act, ID_A, SID, false);
  const id1 = sent.k1.find((m) => m.t === 'track_action')?.request_id;
  deliver('k1', { error: { code: 'edited', message: 'edited by hand' }, request_id: id1 });
  assert.deepEqual(await first, { kind: 'edited' });
  assert.equal(sent.k1.filter((m) => m.t === 'track_action').length, 1, 'nothing is re-sent until the person confirms');

  const second = summarizeSession(act, ID_A, SID, true);
  const actions = sent.k1.filter((m) => m.t === 'track_action');
  assert.equal(actions.length, 2);
  assert.equal(actions[1].force, true);
  assert.notEqual(actions[1].request_id, id1);
  deliver('k1', { changed: { track_id: ID_A, action: 'summarize_session', session_id: SID }, request_id: actions[1].request_id });
  assert.deepEqual(await second, { kind: 'ok' });
});

test('a picked file inside the workspace is referenced, anything else is copied', () => {
  const { refs, copies } = splitForReference(
    [
      'C:\\Work\\Repo\\docs\\design\\a.md',
      'c:/work/repo/README.md',
      'C:\\Work\\Repo\\.tudouni\\tracks\\x\\files\\b.md',
      'D:\\elsewhere\\c.md',
      'C:\\Work\\RepoOther\\d.md',
    ],
    'C:\\Work\\Repo',
  );
  assert.deepEqual(refs, ['docs/design/a.md', 'README.md']);
  assert.equal(copies.length, 3);
  assert.deepEqual(splitForReference(['C:\\a.md'], '').refs, [], 'no workspace: copy everything');
  assert.ok(isRefAction('add_ref') && isRefAction('remove_ref') && !isRefAction('create'));
});

test('generate all plans missing and stale summaries, and never an edited one', () => {
  const plan = planBatch([
    { sessionId: 'none', file: null },
    { sessionId: 'stale', file: { edited: false, stale: true } },
    { sessionId: 'fresh', file: { edited: false, stale: false } },
    { sessionId: 'edited', file: { edited: true, stale: true } },
  ]);
  assert.deepEqual(plan.due, ['none', 'stale']);
  assert.deepEqual(plan.skipped, [
    { sessionId: 'fresh', why: 'fresh' },
    { sessionId: 'edited', why: 'edited' },
  ]);
});

test('generate all runs one at a time, never forces, and goes on past busy', async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const calls: Array<{ sessionId: string; force: boolean }> = [];
  const act = async (_action: unknown, args: { trackId: string; sessionId: string; force: boolean }) => {
    calls.push({ sessionId: args.sessionId, force: args.force });
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((done) => setTimeout(done, 5));
    inFlight--;
    if (args.sessionId === 'b') return { ok: false, reason: 'refused', code: 'busy', message: 'running' } as never;
    if (args.sessionId === 'c') return { ok: false, reason: 'refused', code: 'edited', message: 'edited' } as never;
    return { ok: true } as never;
  };
  const report = await summarizeBatch(act as never, ID_A, ['a', 'b', 'c', 'd']);
  assert.equal(maxInFlight, 1, 'serial');
  assert.ok(calls.every((c) => c.force === false));
  assert.deepEqual(report.written, ['a', 'd']);
  assert.deepEqual(report.busy, ['b']);
  assert.deepEqual(report.edited, ['c']);
  assert.equal(calls.length, 4, 'nothing retried');
});

test('busy is reported once and never retried', async () => {
  const sent = reset(P27);
  const act = (action: never, args: never) => useApp.getState().trackAction(action, args);
  const pending = summarizeSession(act, ID_A, SID, false);
  deliver('k1', { error: { code: 'busy', message: 'running' }, request_id: sent.k1.find((m) => m.t === 'track_action')?.request_id });
  const outcome = await pending;
  assert.equal(outcome.kind, 'busy');
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(sent.k1.filter((m) => m.t === 'track_action').length, 1);
});

test('the other new codes are failures with their own sentence', async () => {
  const sent = reset(P27);
  const act = (action: never, args: never) => useApp.getState().trackAction(action, args);
  const { describeTrackFailure } = await import('@/components/track/useTracks');
  const translate = ((key: string, params?: Record<string, string | number>) =>
    (en as Record<string, string>)[key].replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''))) as never;
  for (const code of ['not_member', 'empty', 'no_model', 'model']) {
    const pending = summarizeSession(act, ID_A, SID, false);
    const actions = sent.k1.filter((m) => m.t === 'track_action');
    deliver('k1', { error: { code, message: 'because' }, request_id: actions.at(-1)?.request_id });
    const outcome = await pending;
    assert.equal(outcome.kind, 'failed', code);
    if (outcome.kind === 'failed') {
      const text = describeTrackFailure(translate, outcome.result);
      assert.ok(!text.startsWith('The runtime refused'), `${code} has its own sentence`);
      if (code === 'model') assert.match(text, /because/);
    }
  }
});

test('an unanswered summary is a failure after 180 seconds, and a lifecycle verb keeps its 10', () => {
  assert.equal(SUMMARIZE_WAIT_MS, 180_000);
  assert.deepEqual(classifySummarize({ ok: false, reason: 'timeout' }), 'failed');
  assert.equal(classifySummarize({ ok: false, reason: 'refused', code: 'edited' }), 'edited');
  assert.equal(classifySummarize({ ok: false, reason: 'refused', code: 'busy' }), 'busy');
  assert.equal(classifySummarize({ ok: false, reason: 'refused', code: 'model' }), 'failed');
  assert.equal(classifySummarize({ ok: true }), 'ok');
});

test('every history key has both languages', () => {
  const enKeys = Object.keys(en).filter((key) => /^(track\.history\.|sb\.track\.handoff)/.test(key));
  assert.ok(enKeys.length > 30);
  for (const key of enKeys) assert.ok((zh as Record<string, string>)[key] !== undefined, `${key} has no Chinese`);
});