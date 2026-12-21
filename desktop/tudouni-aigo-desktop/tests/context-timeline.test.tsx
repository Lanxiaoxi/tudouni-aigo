/**
 * The context timeline: one point per successful `model_call`, flags for what
 * happened before a request, and the delta against the previous request.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server.browser';

import { ContextTimelineView } from '@/components/stream/InBlock';
import {
  EMPTY_TIMELINE,
  TIMELINE_LIMIT,
  lastDelta,
  reduceTimeline,
  type ContextTimeline,
} from '@/state/contextTimeline';
import type { LooseEvent } from '@/state/entries';

function call(step: number, estimated: number, parts: Array<[string, number]>, extra: Record<string, unknown> = {}): LooseEvent {
  return {
    kind: 'model_call',
    run_id: 'r1',
    step,
    status: 'ok',
    model: 'm1',
    prompt_tokens: estimated + 10,
    context: { estimated_tokens: estimated, parts: parts.map(([key, tokens]) => ({ key, tokens })) },
    ...extra,
  };
}

function fold(events: LooseEvent[]): ContextTimeline {
  return events.reduce(reduceTimeline, EMPTY_TIMELINE);
}

test('a successful call with a composition becomes a point', () => {
  const tl = fold([call(1, 1000, [['messages', 600], ['system', 400]])]);
  assert.equal(tl.points.length, 1);
  assert.equal(tl.points[0].estimated, 1000);
  assert.equal(tl.points[0].measured, 1010);
  assert.deepEqual(tl.points[0].flags, []);
});

test('failed attempts, child records and calls without a composition are ignored', () => {
  const before = fold([call(1, 1000, [['messages', 1000]])]);
  for (const ev of [
    call(2, 2000, [['messages', 2000]], { status: 'error' }),
    call(2, 2000, [['messages', 2000]], { child: true }),
    { kind: 'model_call', run_id: 'r1', step: 2, status: 'ok', prompt_tokens: 5 } as LooseEvent,
  ]) {
    assert.equal(reduceTimeline(before, ev), before);
  }
});

test('a compaction is flagged on the next request, once', () => {
  const tl = fold([
    call(1, 5000, [['messages', 5000]]),
    { kind: 'context_compacted', run_id: '', step: 1 },
    { kind: 'context_compacted', run_id: '', step: 1 },
    call(2, 2000, [['summary', 500], ['messages', 1500]]),
    call(3, 2100, [['summary', 500], ['messages', 1600]]),
  ]);
  assert.deepEqual(tl.points[1].flags, ['compacted']);
  assert.deepEqual(tl.points[2].flags, []);
});

test('a skill load or unload is flagged on the next request; no-op actions are not', () => {
  const skill = (action: string, status = 'ok'): LooseEvent => ({
    kind: 'tool_result',
    run_id: 'r1',
    step: 1,
    tool: 'load_skill',
    status,
    skill_action: action,
  });
  const tl = fold([
    call(1, 1000, [['messages', 1000]]),
    skill('load'),
    call(2, 1500, [['messages', 1000], ['note', 500]]),
    skill('already'),
    skill('full'),
    skill('unknown'),
    skill('catalog'),
    skill('load', 'error'),
    call(3, 1500, [['messages', 1000], ['note', 500]]),
    skill('unload'),
    call(4, 1000, [['messages', 1000]]),
  ]);
  assert.deepEqual(tl.points[1].flags, ['skill']);
  assert.deepEqual(tl.points[2].flags, []);
  assert.deepEqual(tl.points[3].flags, ['skill']);
  // An ordinary tool result leaves the timeline untouched, by identity.
  const ordinary: LooseEvent = { kind: 'tool_result', run_id: 'r1', step: 1, tool: 'read_file', status: 'ok' };
  assert.equal(reduceTimeline(tl, ordinary), tl);
});

test('a model switch is read off the records', () => {
  const tl = fold([call(1, 1000, [['messages', 1000]]), call(2, 1100, [['messages', 1100]], { model: 'm2' })]);
  assert.deepEqual(tl.points[1].flags, ['model']);
});

test('the timeline keeps only the newest points', () => {
  const events = Array.from({ length: TIMELINE_LIMIT + 5 }, (_, i) => call(i + 1, 1000 + i, [['messages', 1000 + i]]));
  const tl = fold(events);
  assert.equal(tl.points.length, TIMELINE_LIMIT);
  assert.equal(tl.points[0].step, 6);
});

test('the delta compares the last two requests part by part', () => {
  const tl = fold([
    call(1, 1000, [['messages', 600], ['system', 400]]),
    call(2, 1500, [['messages', 700], ['system', 400], ['files', 400]]),
  ]);
  const delta = lastDelta(tl);
  assert.ok(delta);
  assert.equal(delta.total, 500);
  assert.deepEqual(delta.added, ['files']);
  assert.deepEqual(delta.removed, []);
  assert.deepEqual(delta.parts, [
    { key: 'files', delta: 400 },
    { key: 'messages', delta: 100 },
  ]);
  assert.equal(lastDelta(fold([call(1, 1000, [['messages', 1000]])])), null);
});

test('the view draws one column per point and a tick for the measurement', () => {
  const tl = fold([
    call(1, 1000, [['messages', 1000]]),
    { kind: 'context_degraded', run_id: 'r1', step: 1 },
    call(2, 1500, [['messages', 1100], ['files', 400]]),
  ]);
  const html = renderToStaticMarkup(createElement(ContextTimelineView, { timeline: tl }));
  assert.equal((html.match(/class="ctx-tl-col"/g) ?? []).length, 2);
  assert.equal((html.match(/class="ctx-tl-measured"/g) ?? []).length, 2);
  assert.match(html, /ctx-tl-flag is-degraded/);
  assert.match(html, /\+500/);
});

test('an empty timeline draws nothing', () => {
  const html = renderToStaticMarkup(createElement(ContextTimelineView, { timeline: EMPTY_TIMELINE }));
  assert.equal(html, '');
});
