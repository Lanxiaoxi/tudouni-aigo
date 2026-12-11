/**
 * The editor's CodeMirror stream modes, one loader per `EditorMode` in
 * `@/utils/languages` — which file gets which mode is decided there, not here.
 *
 * Legacy (stream) modes: small, one file each, loaded only for the file open.
 * `Record<EditorMode, …>` makes a mode named in the table but missing here a
 * type error rather than a file that silently opens plain.
 */
import type { StreamParser } from '@codemirror/language';
import { editorModeOf, type EditorMode } from '@/utils/languages';

export type Parser = StreamParser<unknown>;
const p = (load: Promise<unknown>) => load as Promise<Parser>;

export const EDITOR_MODES: Record<EditorMode, () => Promise<Parser>> = {
  go: () => p(import('@codemirror/legacy-modes/mode/go').then((m) => m.go)),
  js: () => p(import('@codemirror/legacy-modes/mode/javascript').then((m) => m.javascript)),
  ts: () => p(import('@codemirror/legacy-modes/mode/javascript').then((m) => m.typescript)),
  json: () => p(import('@codemirror/legacy-modes/mode/javascript').then((m) => m.json)),
  py: () => p(import('@codemirror/legacy-modes/mode/python').then((m) => m.python)),
  rs: () => p(import('@codemirror/legacy-modes/mode/rust').then((m) => m.rust)),
  sh: () => p(import('@codemirror/legacy-modes/mode/shell').then((m) => m.shell)),
  ps1: () => p(import('@codemirror/legacy-modes/mode/powershell').then((m) => m.powerShell)),
  yaml: () => p(import('@codemirror/legacy-modes/mode/yaml').then((m) => m.yaml)),
  toml: () => p(import('@codemirror/legacy-modes/mode/toml').then((m) => m.toml)),
  ini: () => p(import('@codemirror/legacy-modes/mode/properties').then((m) => m.properties)),
  css: () => p(import('@codemirror/legacy-modes/mode/css').then((m) => m.css)),
  scss: () => p(import('@codemirror/legacy-modes/mode/css').then((m) => m.sCSS)),
  less: () => p(import('@codemirror/legacy-modes/mode/css').then((m) => m.less)),
  xml: () => p(import('@codemirror/legacy-modes/mode/xml').then((m) => m.xml)),
  html: () => p(import('@codemirror/legacy-modes/mode/xml').then((m) => m.html)),
  c: () => p(import('@codemirror/legacy-modes/mode/clike').then((m) => m.c)),
  cpp: () => p(import('@codemirror/legacy-modes/mode/clike').then((m) => m.cpp)),
  java: () => p(import('@codemirror/legacy-modes/mode/clike').then((m) => m.java)),
  kt: () => p(import('@codemirror/legacy-modes/mode/clike').then((m) => m.kotlin)),
  cs: () => p(import('@codemirror/legacy-modes/mode/clike').then((m) => m.csharp)),
  swift: () => p(import('@codemirror/legacy-modes/mode/swift').then((m) => m.swift)),
  sql: () => p(import('@codemirror/legacy-modes/mode/sql').then((m) => m.standardSQL)),
  lua: () => p(import('@codemirror/legacy-modes/mode/lua').then((m) => m.lua)),
  rb: () => p(import('@codemirror/legacy-modes/mode/ruby').then((m) => m.ruby)),
  diff: () => p(import('@codemirror/legacy-modes/mode/diff').then((m) => m.diff)),
  dockerfile: () => p(import('@codemirror/legacy-modes/mode/dockerfile').then((m) => m.dockerFile)),
  protobuf: () => p(import('@codemirror/legacy-modes/mode/protobuf').then((m) => m.protobuf)),
  groovy: () => p(import('@codemirror/legacy-modes/mode/groovy').then((m) => m.groovy)),
  nginx: () => p(import('@codemirror/legacy-modes/mode/nginx').then((m) => m.nginx)),
};

/** The loader for a path's mode, or `null` when the editor shows it plain. */
export function editorLoaderFor(path: string): (() => Promise<Parser>) | null {
  const mode = editorModeOf(path);
  return mode === null ? null : EDITOR_MODES[mode];
}
