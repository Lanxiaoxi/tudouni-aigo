/**
 * Generates the Explorer's file/folder icon set from `material-icon-theme`.
 *
 *   npm run icons:files
 *
 * Why a generator and not a runtime import: the theme ships ~1260 SVGs (~1 MB)
 * and a ~450 KB manifest, most of which no workspace will ever show. We keep a
 * curated subset of icons (`KEEP` below), filter the theme's own name/extension
 * tables down to entries that point at those icons, and commit the result. The
 * mapping rules therefore stay the theme's (what VS Code users expect), while
 * the bundle only carries what we chose to ship.
 *
 * Outputs (both committed; the package itself is only a devDependency):
 *   src/assets/file-icons/*.svg                         the kept icons
 *   src/assets/file-icons/LICENSE                       MIT notice of the theme
 *   src/components/dock/explorer/fileIcons.generated.json  the filtered tables
 *
 * To support another icon: add its id to KEEP and re-run. Unknown ids fail the
 * run, so a typo cannot silently drop an icon.
 */

import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkgDir = resolve(root, 'node_modules/material-icon-theme');
const manifestPath = resolve(pkgDir, 'dist/material-icons.json');
const outIcons = resolve(root, 'src/assets/file-icons');
const outMap = resolve(root, 'src/components/dock/explorer/fileIcons.generated.json');

// Icon ids (keys of the theme's `iconDefinitions`). Folder ids get their
// `-open` twin automatically; `_light` twins are picked up when they exist.
const KEEP_FILES = [
  'file', 'go', 'go-mod', 'typescript', 'typescript-def', 'react_ts', 'react', 'javascript',
  'json', 'json_schema', 'markdown', 'readme', 'yaml', 'toml', 'xml', 'html', 'css', 'sass', 'less',
  'python', 'rust', 'c', 'cpp', 'h', 'hpp', 'java', 'kotlin', 'csharp', 'swift', 'php', 'ruby', 'lua',
  'console', 'powershell', 'docker', 'makefile', 'git', 'nodejs', 'npm', 'pnpm', 'yarn', 'tsconfig',
  'vite', 'license', 'lock', 'image', 'svg', 'video', 'audio', 'pdf', 'zip', 'database', 'table',
  'document', 'log', 'settings', 'editorconfig', 'prettier', 'eslint', 'test-ts', 'test-js',
  'test-jsx', 'tauri', 'proto', 'vue', 'svelte', 'graphql', 'key', 'certificate', 'tune',
  'changelog', 'contributing', 'word', 'powerpoint', 'exe', 'font', 'diff', 'todo',
  'go_gopher', 'github-actions-workflow', 'command', 'gitlab', 'vscode', 'http',
];

const KEEP_FOLDERS = [
  'folder', 'folder-src', 'folder-command', 'folder-docs', 'folder-test', 'folder-scripts',
  'folder-tools', 'folder-prompts', 'folder-git', 'folder-github', 'folder-node', 'folder-dist',
  'folder-desktop', 'folder-config', 'folder-i18n', 'folder-components', 'folder-css',
  'folder-client', 'folder-lib', 'folder-secure', 'folder-resource', 'folder-images',
  'folder-public', 'folder-utils', 'folder-api', 'folder-hook', 'folder-vscode', 'folder-packages',
  'folder-include', 'folder-temp', 'folder-target', 'folder-server', 'folder-database',
  'folder-docker', 'folder-ci', 'folder-routes', 'folder-views', 'folder-layout', 'folder-interface',
  'folder-mock', 'folder-log', 'folder-font', 'folder-core', 'folder-shared', 'folder-app',
  'folder-helper', 'folder-src-tauri', 'folder-rust', 'folder-go', 'folder-python',
  'folder-javascript', 'folder-typescript', 'folder-tasks', 'folder-content', 'folder-review',
  'folder-intellij', 'folder-other', 'folder-plugin', 'folder-update', 'folder-archive',
];

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const defs = manifest.iconDefinitions;

const missing = [];
const keep = new Set();
const want = (id) => {
  if (defs[id]) keep.add(id);
  else missing.push(id);
};
for (const id of KEEP_FILES) want(id);
for (const id of KEEP_FOLDERS) {
  want(id);
  want(`${id}-open`);
}
if (missing.length > 0) {
  console.error(`unknown icon ids: ${missing.join(', ')}`);
  process.exit(1);
}
// Light-theme twins of kept icons ride along when the theme defines them.
for (const id of [...keep]) if (defs[`${id}_light`]) keep.add(`${id}_light`);

/**
 * Lower-cased keys (the tree matches case-insensitively, as VS Code does on
 * Windows), only entries whose target we ship, and no path-shaped keys
 * (`.config/x`): those need a path matcher the tree does not have.
 */
function filter(table) {
  const out = {};
  for (const [key, id] of Object.entries(table ?? {})) {
    if (key.includes('/') || !keep.has(id)) continue;
    out[key.toLowerCase()] = id;
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}

const map = {
  file: manifest.file,
  folder: manifest.folder,
  folderExpanded: manifest.folderExpanded,
  fileNames: filter(manifest.fileNames),
  fileExtensions: filter(manifest.fileExtensions),
  folderNames: filter(manifest.folderNames),
  folderNamesExpanded: filter(manifest.folderNamesExpanded),
  light: {
    fileNames: filter(manifest.light?.fileNames),
    fileExtensions: filter(manifest.light?.fileExtensions),
    folderNames: filter(manifest.light?.folderNames),
    folderNamesExpanded: filter(manifest.light?.folderNamesExpanded),
  },
};

rmSync(outIcons, { recursive: true, force: true });
mkdirSync(outIcons, { recursive: true });
let bytes = 0;
for (const id of [...keep].sort()) {
  // iconPath is relative to dist/ (`./../icons/x.svg`); some ids are clones
  // whose file name differs from the id, so the file is named by id.
  const src = resolve(pkgDir, 'dist', defs[id].iconPath);
  copyFileSync(src, resolve(outIcons, `${id}.svg`));
  bytes += statSync(src).size;
}
copyFileSync(resolve(pkgDir, 'LICENSE'), resolve(outIcons, 'LICENSE'));
writeFileSync(outMap, `${JSON.stringify(map, null, 2)}\n`);

const version = JSON.parse(readFileSync(resolve(pkgDir, 'package.json'), 'utf8')).version;
const count = readdirSync(outIcons).filter((f) => f.endsWith('.svg')).length;
console.log(
  `material-icon-theme ${version}: ${count} icons (${(bytes / 1024).toFixed(1)} KB), ` +
    `map ${(statSync(outMap).size / 1024).toFixed(1)} KB`,
);
