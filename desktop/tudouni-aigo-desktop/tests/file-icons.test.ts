/**
 * Explorer file icons: the lookup order (exact name, then the longest compound
 * extension, then the generic icon) and that every id the generated tables
 * point at actually ships as an SVG. The second one is invisible when wrong:
 * a missing asset renders as an empty slot, not an error.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { fileIconIds, folderIconIds } from '@/components/dock/explorer/fileIconLookup';

const root = process.cwd();
const iconsDir = resolve(root, 'src/assets/file-icons');

test('exact file names win over extensions', () => {
  assert.equal(fileIconIds('go.mod').dark, 'go-mod');
  assert.equal(fileIconIds('package.json').dark, 'nodejs');
  assert.equal(fileIconIds('README.md').dark, 'readme');
});

test('the longest compound extension wins', () => {
  assert.equal(fileIconIds('inbound.schema.json').dark, 'json_schema');
  assert.equal(fileIconIds('env.d.ts').dark, 'typescript-def');
  assert.equal(fileIconIds('a.test.ts').dark, 'test-ts');
  assert.equal(fileIconIds('compact.zh.md').dark, 'markdown');
});

test('plain extensions, case-insensitively', () => {
  assert.equal(fileIconIds('prompts.go').dark, 'go');
  assert.equal(fileIconIds('App.TSX').dark, 'react_ts');
  assert.equal(fileIconIds('install.ps1').dark, 'powershell');
});

test('unknown names fall back to the generic icons', () => {
  assert.equal(fileIconIds('VERSION_x_unknown').dark, 'file');
  assert.equal(fileIconIds('noext').dark, 'file');
  assert.equal(folderIconIds('definitely-not-a-known-folder', false).dark, 'folder');
  assert.equal(folderIconIds('definitely-not-a-known-folder', true).dark, 'folder-open');
});

test('folders use the open variant when expanded', () => {
  assert.equal(folderIconIds('src', false).dark, 'folder-src');
  assert.equal(folderIconIds('src', true).dark, 'folder-src-open');
  assert.equal(folderIconIds('.git', false).dark, 'folder-git');
});

test('every id the tables reference ships as an SVG', () => {
  const map = JSON.parse(
    readFileSync(resolve(root, 'src/components/dock/explorer/fileIcons.generated.json'), 'utf8'),
  );
  const ids = new Set<string>([map.file, map.folder, map.folderExpanded]);
  const tables = [
    map.fileNames, map.fileExtensions, map.folderNames, map.folderNamesExpanded,
    ...Object.values(map.light),
  ] as Record<string, string>[];
  for (const t of tables) for (const id of Object.values(t)) ids.add(id);
  const missing = [...ids].filter((id) => !existsSync(resolve(iconsDir, `${id}.svg`)));
  assert.deepEqual(missing, []);
});
