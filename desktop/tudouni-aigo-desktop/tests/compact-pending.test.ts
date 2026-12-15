/**
 * The waiting row `/compact` draws. Compaction is a model round trip, so the
 * click used to show nothing for many seconds. The placeholder is a `compact`
 * block: the reply must replace it, and a refusal must remove it — a row that
 * survived either would spin for ever.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { COMPACT_PENDING, dropCompactPending, isCompactPending, pushBlock, type Entry } from '@/state/entries';

const note: Entry = { kind: 'note', id: 'n1', tone: 'info', code: 'x', text: 'hi' };

test('the reply replaces the waiting row in place of a second block', () => {
  const waiting = pushBlock([note], 'compact', COMPACT_PENDING);
  assert.equal(waiting.filter(isCompactPending).length, 1);
  const answered = pushBlock(waiting, 'compact', { compaction: { status: 'ok' } });
  assert.equal(answered.filter(isCompactPending).length, 0);
  assert.equal(answered.filter((e) => e.kind === 'block').length, 1);
});

test('a refusal drops the waiting row and keeps everything else', () => {
  const waiting = pushBlock([note], 'compact', COMPACT_PENDING);
  assert.deepEqual(dropCompactPending(waiting), [note]);
});

test('a real result is never mistaken for the placeholder', () => {
  const done = pushBlock([], 'compact', { pending: true });
  assert.equal(done.some(isCompactPending), false);
  assert.equal(dropCompactPending(done), done);
});
