/**
 * The Explorer's editing rules (docs/spec/workspace-host-protocol.md, the
 * mutating `fs_*`): which previews may be edited, line endings kept on save,
 * names typed into the tree, and how unsaved drafts follow a rename or a
 * delete. Each is wrong silently — a CRLF file rewritten as LF, a draft left
 * under a name that no longer exists.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  EDIT_MAX_BYTES,
  childPath,
  createDirFor,
  detectEol,
  editability,
  isSameOrUnder,
  parentOf,
  remapPath,
  validateEntryName,
} from '@/state/workspaceDock/editModel';
import {
  dropDraftsUnder,
  getDraft,
  moveDrafts,
  onDraftPathsChanged,
  requestEdit,
  resetDraftsForTests,
  setDraft,
  takeEditRequest,
  type DraftPathChange,
} from '@/state/workspaceDock/editDrafts';
import type { PreviewState } from '@/state/workspaceDock/previewModel';

function preview(over: Partial<PreviewState> = {}): PreviewState {
  return {
    path: 'a.go',
    size: 10,
    mime: 'text/x-go',
    status: 'ok',
    content: 'package a\n',
    bytesRead: 10,
    nextOffset: null,
    totalLines: 1,
    encoding: 'utf-8',
    mtimeMs: 1,
    ...over,
  };
}

test('line endings are judged by the first break, and LF is the default', () => {
  assert.equal(detectEol(''), '\n');
  assert.equal(detectEol('one line'), '\n');
  assert.equal(detectEol('a\nb\r\n'), '\n');
  assert.equal(detectEol('a\r\nb\n'), '\r\n');
  assert.equal(detectEol('a\rb'), '\r');
});

test('only text within one read, from a host that can write, is editable', () => {
  assert.equal(editability(preview(), true), 'ok');
  assert.equal(editability(preview(), false), 'no-capability');
  assert.equal(editability(null, true), 'not-text');
  assert.equal(editability(preview({ status: 'binary' }), true), 'not-text');
  assert.equal(editability(preview({ status: 'non_utf8' }), true), 'not-text');
  // A preview showing only the first range is fine while the file fits.
  assert.equal(editability(preview({ size: EDIT_MAX_BYTES, nextOffset: 262144 }), true), 'ok');
  assert.equal(editability(preview({ size: EDIT_MAX_BYTES + 1 }), true), 'too-large');
});

test('names: slashes make folders, separators and dot segments are refused', () => {
  assert.equal(validateEntryName('main.go'), null);
  assert.equal(validateEntryName('src/util/new.go'), null);
  assert.equal(validateEntryName('.env.example'), null);
  assert.equal(validateEntryName('   '), 'empty');
  assert.equal(validateEntryName('a\\b'), 'invalid');
  assert.equal(validateEntryName('what?.txt'), 'invalid');
  assert.equal(validateEntryName('a:b'), 'invalid');
  assert.equal(validateEntryName('../x'), 'dots');
  assert.equal(validateEntryName('a//b'), 'dots');
  assert.equal(validateEntryName('a/./b'), 'dots');
  assert.equal(validateEntryName('/abs'), 'dots');
});

test('paths: child, parent, where a new entry goes', () => {
  assert.equal(childPath('', ' new.go '), 'new.go');
  assert.equal(childPath('src', 'util / x.go'), 'src/util/x.go');
  assert.equal(parentOf('a.txt'), '');
  assert.equal(parentOf('src/a/b.go'), 'src/a');
  assert.equal(createDirFor('src', 'dir'), 'src');
  assert.equal(createDirFor('src/a.go', 'file'), 'src');
  assert.equal(createDirFor('a.go', 'file'), '');
});

test('a rename moves the path and everything under it, and nothing beside it', () => {
  assert.equal(remapPath('pkg', 'pkg', 'lib'), 'lib');
  assert.equal(remapPath('pkg/a/b.go', 'pkg', 'lib'), 'lib/a/b.go');
  assert.equal(remapPath('pkg2/a.go', 'pkg', 'lib'), null);
  assert.equal(isSameOrUnder('pkg/a', 'pkg'), true);
  assert.equal(isSameOrUnder('pkg', 'pkg'), true);
  assert.equal(isSameOrUnder('pkgx', 'pkg'), false);
});

test('drafts follow a rename, are dropped by a delete, and stay per workspace', () => {
  resetDraftsForTests();
  const draft = { text: 'x', baseMtimeMs: 1, baseSize: 1, eol: '\n' as const };
  setDraft('ws1', 'pkg/a.go', draft);
  setDraft('ws1', 'pkg2/b.go', draft);
  setDraft('ws2', 'pkg/a.go', draft);
  const heard: DraftPathChange[] = [];
  const off = onDraftPathsChanged((c) => heard.push(c));

  moveDrafts('ws1', 'pkg', 'lib');
  assert.equal(getDraft('ws1', 'pkg/a.go'), null);
  assert.deepEqual(getDraft('ws1', 'lib/a.go'), draft);
  assert.deepEqual(getDraft('ws1', 'pkg2/b.go'), draft, 'a sibling with a common prefix does not move');
  assert.deepEqual(getDraft('ws2', 'pkg/a.go'), draft, 'another workspace is untouched');

  requestEdit('ws1', 'lib/new.go');
  dropDraftsUnder('ws1', 'lib');
  assert.equal(getDraft('ws1', 'lib/a.go'), null);
  assert.equal(takeEditRequest('ws1', 'lib/new.go'), false, 'a pending edit under a deleted folder is gone');
  assert.deepEqual(getDraft('ws1', 'pkg2/b.go'), draft);

  assert.deepEqual(heard, [
    { type: 'moved', workspaceId: 'ws1', from: 'pkg', to: 'lib' },
    { type: 'deleted', workspaceId: 'ws1', path: 'lib' },
  ]);
  off();
  resetDraftsForTests();
});

test('an edit request is taken once', () => {
  resetDraftsForTests();
  requestEdit('ws', 'a.txt');
  assert.equal(takeEditRequest('ws', 'a.txt'), true);
  assert.equal(takeEditRequest('ws', 'a.txt'), false);
});
