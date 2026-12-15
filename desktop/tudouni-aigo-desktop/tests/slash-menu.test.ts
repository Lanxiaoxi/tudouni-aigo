/**
 * The composer's slash completion. The runtime has no slash commands — a
 * `user_message` goes straight to the model — so a `/compact` the composer
 * failed to recognise is a question the model answers instead of a command that
 * runs. Both rules are pure, which is why the edges are asserted here.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { completionOf, slashCommandOf, slashMatches } from '@/components/chrome/slashMenu';

const names = (draft: string) => slashMatches(draft)?.map((c) => c.name) ?? null;

test('the menu is up for a lone slash word and filters by prefix', () => {
  assert.equal(names('/')?.length, 19);
  assert.deepEqual(names('/co'), ['/context', '/compact']);
  assert.deepEqual(names('/CO'), ['/context', '/compact']);
});

test('the menu is down for prose, arguments, chips and unknown words', () => {
  assert.equal(slashMatches(''), null);
  assert.equal(slashMatches('hello'), null);
  assert.equal(slashMatches('/model '), null);
  assert.equal(slashMatches('/co\nmore'), null);
  assert.equal(slashMatches('/co⟦pimg-0⟧'), null);
  assert.equal(slashMatches('/usr/bin'), null);
});

test('a sent draft is a command only when it names one exactly', () => {
  assert.equal(slashCommandOf('/compact')?.cmd.id, 'compact');
  assert.deepEqual(
    (({ cmd, arg }) => ({ id: cmd.id, arg }))(slashCommandOf('/model deepseek/chat')!),
    { id: 'model', arg: 'deepseek/chat' },
  );
  assert.equal(slashCommandOf('/comp'), null);
  assert.equal(slashCommandOf('/usr/bin/env is broken'), null);
  // A command that takes no argument followed by words is a sentence.
  assert.equal(slashCommandOf('/new idea for the parser'), null);
  assert.equal(slashCommandOf('/compact\nplease'), null);
});

test('Tab leaves room for an argument only where one is taken', () => {
  const find = (n: string) => slashMatches(n)![0];
  assert.equal(completionOf(find('/compact')), '/compact');
  assert.equal(completionOf(find('/model')), '/model ');
});
