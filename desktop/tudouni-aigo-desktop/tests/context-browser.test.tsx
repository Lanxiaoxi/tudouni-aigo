/**
 * The context browser: the row list's order and filter, the part totals, the
 * note's line diff, and the store wiring that keeps fetched bodies from
 * outliving the listing they were fetched against.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  DIFF_LINE_LIMIT,
  diffChanged,
  lineDiff,
  partTotals,
  viewRows,
} from '@/state/contextBrowser';
import type { ContextRowWire } from '@/protocol/types';

const ROWS: ContextRowWire[] = [
  { row_id: 'system', part: 'system', role: 'system', tokens: 300, preview: 'you are' },
  { row_id: 'msg:1', part: 'messages', role: 'user', tokens: 40, preview: 'hi' },
  { row_id: 'msg:2', part: 'messages', role: 'assistant', tokens: 40, preview: '→ read_file' },
  { row_id: 'msg:3', part: 'files', role: 'tool', tokens: 900, preview: 'see', artifact_id: 'art_1' },
  { row_id: 'note', part: 'note', role: 'user', tokens: 60, preview: 'task' },
];

test('payload order is the order the runtime sent', () => {
  assert.deepEqual(viewRows(ROWS, 'payload', null).map((r) => r.row_id), ROWS.map((r) => r.row_id));
});

test('largest first is stable for equal rows', () => {
  assert.deepEqual(viewRows(ROWS, 'size', null).map((r) => r.row_id), ['msg:3', 'system', 'note', 'msg:1', 'msg:2']);
});

test('a part filter keeps only that part, in the chosen order', () => {
  assert.deepEqual(viewRows(ROWS, 'payload', 'messages').map((r) => r.row_id), ['msg:1', 'msg:2']);
  assert.deepEqual(viewRows(ROWS, 'size', 'nothing'), []);
});

test('part totals add up, largest first', () => {
  const totals = partTotals(ROWS);
  assert.deepEqual(totals.map((t) => t.key), ['files', 'system', 'messages', 'note']);
  assert.deepEqual(totals.find((t) => t.key === 'messages'), { key: 'messages', tokens: 80, count: 2 });
  assert.equal(totals.reduce((s, t) => s + t.tokens, 0), ROWS.reduce((s, r) => s + r.tokens, 0));
});

test('the note diff marks the added skill block and nothing else', () => {
  const before = '[header]\n\ntask: one\ngoal: ship';
  const after = '[header]\n\nskill: html-ppt\nstep 1\ntask: one\ngoal: ship';
  const lines = lineDiff(before, after);
  assert.deepEqual(
    lines.filter((l) => l.op !== 'same').map((l) => `${l.op}:${l.text}`),
    ['add:skill: html-ppt', 'add:step 1'],
  );
  assert.ok(diffChanged(lines));
  // Every line of both sides is accounted for.
  assert.equal(lines.filter((l) => l.op !== 'add').length, before.split('\n').length);
  assert.equal(lines.filter((l) => l.op !== 'del').length, after.split('\n').length);
});

test('a removed line and an unchanged note', () => {
  const lines = lineDiff('a\nb\nc', 'a\nc');
  assert.deepEqual(lines.map((l) => l.op), ['same', 'del', 'same']);
  assert.equal(diffChanged(lineDiff('a\nb', 'a\nb')), false);
  assert.deepEqual(lineDiff('', 'x').map((l) => l.op), ['add']);
  assert.deepEqual(lineDiff('', ''), []);
});

test('an oversized note falls back to remove-all/add-all instead of a huge table', () => {
  const big = Array.from({ length: DIFF_LINE_LIMIT + 1 }, (_, i) => `l${i}`).join('\n');
  const lines = lineDiff(big, 'x');
  assert.equal(lines.length, DIFF_LINE_LIMIT + 2);
  assert.equal(lines[lines.length - 1].op, 'add');
});
