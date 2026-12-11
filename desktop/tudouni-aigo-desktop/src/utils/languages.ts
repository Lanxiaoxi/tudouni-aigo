/**
 * The one table of languages the app colours, and the only place a file name
 * or extension is mapped to one.
 *
 * Two engines read it, and that split is deliberate: the read-only views (the
 * Explorer's preview, the Git diff, the transcript's code blocks) use
 * highlight.js, which colours a whole text at once; the Explorer's editor uses
 * CodeMirror's stream modes, which re-colour incrementally as one types and are
 * the only kind it can drive. What must not be split is the *list*: two tables
 * maintained apart drifted (a `.ps1` coloured in the editor but plain in the
 * preview, a `.xaml` the other way round). So each language is written once
 * here, with its name in each engine, or `null` where an engine has none.
 *
 * `null` in `editor` is a decision, not a gap to fill: the editor is for light
 * edits, and PHP / Markdown would need new CodeMirror packages while Makefile
 * has no mode at all. Those stay plain in the editor and coloured elsewhere.
 *
 * Pure data, no engine imported: the tests check each name against the engine
 * that has to know it (`highlighter.ts`, `editorLanguages.ts`).
 */

/** The editor's stream modes (`editorLanguages.ts` has one loader per key). */
export type EditorMode =
  | 'c'
  | 'cpp'
  | 'cs'
  | 'css'
  | 'diff'
  | 'dockerfile'
  | 'go'
  | 'groovy'
  | 'html'
  | 'ini'
  | 'java'
  | 'js'
  | 'json'
  | 'kt'
  | 'less'
  | 'lua'
  | 'nginx'
  | 'protobuf'
  | 'ps1'
  | 'py'
  | 'rb'
  | 'rs'
  | 'scss'
  | 'sh'
  | 'sql'
  | 'swift'
  | 'toml'
  | 'ts'
  | 'xml'
  | 'yaml';

export interface LanguageSpec {
  /** Lower-case extensions, without the dot. */
  exts: readonly string[];
  /** Whole lower-case file names that name the language without an extension. */
  names?: readonly string[];
  /** The highlight.js language, or `null` when the read-only views show it plain. */
  hljs: string | null;
  /** The editor's mode, or `null` when the editor shows it plain. */
  editor: EditorMode | null;
}

export const LANGUAGES: readonly LanguageSpec[] = [
  { exts: ['ts', 'tsx', 'mts', 'cts'], hljs: 'typescript', editor: 'ts' },
  { exts: ['js', 'jsx', 'mjs', 'cjs'], hljs: 'javascript', editor: 'js' },
  { exts: ['json', 'jsonc', 'jsonl', 'ndjson'], hljs: 'json', editor: 'json' },
  { exts: ['py'], hljs: 'python', editor: 'py' },
  { exts: ['rs'], hljs: 'rust', editor: 'rs' },
  { exts: ['go'], hljs: 'go', editor: 'go' },
  { exts: ['rb'], hljs: 'ruby', editor: 'rb' },
  { exts: ['sh', 'bash', 'zsh'], hljs: 'bash', editor: 'sh' },
  { exts: ['ps1', 'psm1'], hljs: 'powershell', editor: 'ps1' },
  { exts: ['yml', 'yaml'], hljs: 'yaml', editor: 'yaml' },
  // highlight.js has no TOML of its own; its `ini` grammar is the one it uses for it.
  { exts: ['toml'], hljs: 'ini', editor: 'toml' },
  { exts: ['ini', 'cfg', 'properties'], hljs: 'ini', editor: 'ini' },
  { exts: ['md', 'markdown', 'mdx'], hljs: 'markdown', editor: null },
  { exts: ['html', 'htm'], hljs: 'xml', editor: 'html' },
  { exts: ['xml', 'svg', 'xaml', 'csproj'], hljs: 'xml', editor: 'xml' },
  { exts: ['css'], hljs: 'css', editor: 'css' },
  { exts: ['scss'], hljs: 'scss', editor: 'scss' },
  { exts: ['less'], hljs: 'less', editor: 'less' },
  { exts: ['java'], hljs: 'java', editor: 'java' },
  { exts: ['kt'], hljs: 'kotlin', editor: 'kt' },
  { exts: ['cs'], hljs: 'csharp', editor: 'cs' },
  { exts: ['swift'], hljs: 'swift', editor: 'swift' },
  { exts: ['c', 'h'], hljs: 'c', editor: 'c' },
  { exts: ['cc', 'cpp', 'cxx', 'hpp'], hljs: 'cpp', editor: 'cpp' },
  { exts: ['php'], hljs: 'php', editor: null },
  { exts: ['sql'], hljs: 'sql', editor: 'sql' },
  { exts: ['lua'], hljs: 'lua', editor: 'lua' },
  { exts: ['diff', 'patch'], hljs: 'diff', editor: 'diff' },
  { exts: ['mk'], names: ['makefile'], hljs: 'makefile', editor: null },
  { exts: ['dockerfile'], names: ['dockerfile'], hljs: 'dockerfile', editor: 'dockerfile' },
  { exts: ['proto'], hljs: 'protobuf', editor: 'protobuf' },
  { exts: ['groovy', 'gradle'], hljs: 'groovy', editor: 'groovy' },
  { exts: [], names: ['nginx.conf'], hljs: 'nginx', editor: 'nginx' },
];

const BY_NAME = new Map<string, LanguageSpec>();
const BY_EXT = new Map<string, LanguageSpec>();
for (const spec of LANGUAGES) {
  for (const name of spec.names ?? []) BY_NAME.set(name, spec);
  for (const ext of spec.exts) BY_EXT.set(ext, spec);
}

/** The language of a workspace path (`/`-separated), or `null` for plain text.
 *  A whole-name match (`Makefile`) wins over the extension. */
export function languageSpecOf(path: string): LanguageSpec | null {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  const byName = BY_NAME.get(name);
  if (byName !== undefined) return byName;
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return null;
  return BY_EXT.get(name.slice(dot + 1)) ?? null;
}

/** The highlight.js language for a path, or `null`. */
export function hljsLanguageOf(path: string): string | null {
  return languageSpecOf(path)?.hljs ?? null;
}

/** The editor's mode for a path, or `null`. */
export function editorModeOf(path: string): EditorMode | null {
  return languageSpecOf(path)?.editor ?? null;
}

/**
 * Extensions as highlight.js aliases, so a fenced block tagged the way a file
 * is named (```jsonl, ```ps1, ```gradle) is coloured like the file would be.
 * An extension that is already the language's own name is left out.
 */
export function hljsAliases(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const spec of LANGUAGES) {
    if (spec.hljs === null) continue;
    const extra = spec.exts.filter((ext) => ext !== spec.hljs);
    if (extra.length > 0) out[spec.hljs] = [...(out[spec.hljs] ?? []), ...extra];
  }
  return out;
}
