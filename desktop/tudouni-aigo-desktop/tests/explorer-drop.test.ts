/**
 * Which folder an OS drop on the Explorer's tree lands in. Invisible when
 * wrong: a file row that resolved to itself would ask the host to copy into a
 * file, and the root would never be reachable by a drop on blank space.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dropDirOf, registerExplorerDrop, explorerDropAt } from '@/components/dock/explorer/explorerDrop';

test('a folder row is its own target', () => {
  assert.equal(dropDirOf('src/lib', 'dir'), 'src/lib');
});

test('a file row targets the folder that holds it', () => {
  assert.equal(dropDirOf('src/lib/a.ts', 'file'), 'src/lib');
});

test('a file at the root targets the root', () => {
  assert.equal(dropDirOf('README.md', 'file'), '');
});

test('no position means no tree target, so the composer keeps the drop', () => {
  const off = registerExplorerDrop('local:x', { hover() {}, drop() {} });
  assert.equal(explorerDropAt(undefined), null);
  off();
});
