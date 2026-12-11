/**
 * The Explorer's text editor: CodeMirror 6, mounted once per edit session.
 *
 * It is uncontrolled on purpose. A file of up to 1MB is not something to round
 * trip through React state on every keystroke, so the viewer talks to it
 * through a handle (`EditorHandle`) and hears only two things: whether the text
 * differs from what is on disk, and that somebody pressed Ctrl+S.
 *
 * The document is kept in `\n` lines (CodeMirror splits on `\r\n`, `\r` and
 * `\n`), and `text(eol)` joins them with the file's own line ending, which is
 * what keeps a CRLF file CRLF. A BOM is an ordinary character of the document
 * and is written back as it was read.
 */
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { Compartment, EditorState, Prec, Text, type Extension } from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import {
  HighlightStyle,
  StreamLanguage,
  bracketMatching,
  indentOnInput,
  syntaxHighlighting,
  type StreamParser,
} from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { extOf } from '@/state/workspaceDock/previewModel';

export interface EditorHandle {
  /** The document joined with `eol`. */
  text(eol: string): string;
  /** The document as it is now, to hand back to `markSaved` once a save that
   *  started from it has landed (typing during the save stays dirty). */
  snapshot(): Text;
  markSaved(doc?: Text): void;
  /** Replace the whole document with what is on disk now; it becomes clean. */
  replace(text: string): void;
  isDirty(): boolean;
  focus(): void;
}

export interface ExplorerEditorProps {
  path: string;
  /** What the editor starts with (the file, or a kept draft). */
  initial: string;
  /** What is on disk, which "dirty" is measured against. */
  baseline: string;
  ariaLabel: string;
  onDirtyChange: (dirty: boolean) => void;
  onSave: () => void;
  /** Called as the editor goes away, with its last text, so unsaved work can
   *  be kept somewhere. */
  onDispose: (text: string, dirty: boolean) => void;
}

/* ---------------- languages ---------------- */

type Parser = StreamParser<unknown>;
const p = (load: Promise<unknown>) => load as Promise<Parser>;

// Legacy (stream) modes: small, one file each, loaded only for the file open.
const LANGUAGES: Record<string, () => Promise<Parser>> = {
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
};

const ALIASES: Record<string, string> = {
  mjs: 'js', cjs: 'js', jsx: 'js', tsx: 'ts', mts: 'ts', cts: 'ts', jsonc: 'json', jsonl: 'json', ndjson: 'json',
  bash: 'sh', zsh: 'sh', psm1: 'ps1', yml: 'yaml', properties: 'ini', cfg: 'ini',
  htm: 'html', svg: 'xml', xaml: 'xml', csproj: 'xml', h: 'c', cc: 'cpp', hpp: 'cpp',
  cxx: 'cpp', patch: 'diff',
};

function loaderFor(path: string): (() => Promise<Parser>) | null {
  const ext = extOf(path);
  return LANGUAGES[ALIASES[ext] ?? ext] ?? null;
}

/* ---------------- look ---------------- */

// The same palette the read-only preview and the transcript's code blocks use
// (markdown.css's `.hljs-*`), so switching to edit does not recolour the file.
const highlight = HighlightStyle.define([
  { tag: [tags.comment, tags.quote], color: 'var(--code-comment)', fontStyle: 'italic' },
  { tag: [tags.keyword, tags.modifier, tags.controlKeyword, tags.operatorKeyword], color: 'var(--code-keyword)' },
  { tag: [tags.atom, tags.bool, tags.null, tags.typeName, tags.tagName, tags.meta, tags.deleted], color: 'var(--code-literal)' },
  { tag: [tags.attributeName, tags.className, tags.heading, tags.standard(tags.variableName), tags.propertyName], color: 'var(--code-attr)' },
  { tag: [tags.string, tags.regexp, tags.special(tags.string), tags.inserted], color: 'var(--code-string)' },
  { tag: [tags.number, tags.variableName], color: 'var(--code-number)' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--code-function)' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: '600' },
]);

// Every colour is a `--code-*` token, so the editor follows the theme with the
// preview. Only CodeMirror's own `dark` flag (which picks its base styles for
// search panels, tooltips and the like) has to be told: see `isDarkTheme`.
const themeSpec = {
  '&': {
    height: '100%',
    backgroundColor: 'var(--code-bg)',
    color: 'var(--code-fg)',
    fontSize: 'var(--text-code)',
  },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.55' },
  '.cm-content': { caretColor: 'var(--code-fg)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--code-fg)' },
  '.cm-gutters': { backgroundColor: 'var(--code-bg)', color: 'var(--code-comment)', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'var(--code-active-line)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--code-active-gutter)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'var(--code-selection)',
  },
  '.cm-selectionMatch': { backgroundColor: 'var(--code-match)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-panels': { backgroundColor: 'var(--bg-secondary)', color: 'var(--fg)' },
};
const darkTheme = EditorView.theme(themeSpec, { dark: true });
const lightTheme = EditorView.theme(themeSpec, { dark: false });

/** `theme.ts` keeps `data-theme` on the root in step with the system. */
function isDarkTheme(): boolean {
  return document.documentElement.dataset.theme !== 'light';
}

function toDoc(text: string): Text {
  return Text.of(text.split(/\r\n|\r|\n/));
}

export const ExplorerEditor = forwardRef<EditorHandle, ExplorerEditorProps>(function ExplorerEditor(props, ref) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const saved = useRef<Text>(toDoc(props.baseline));
  const dirty = useRef(false);
  // The latest callbacks: the view is built once, these change every render.
  const live = useRef(props);
  live.current = props;

  useImperativeHandle(
    ref,
    () => ({
      text: (eol) => {
        const doc = view.current?.state.doc;
        return doc === undefined ? '' : doc.sliceString(0, doc.length, eol);
      },
      snapshot: () => view.current?.state.doc ?? saved.current,
      markSaved: (doc) => {
        const v = view.current;
        if (v === null) return;
        saved.current = doc ?? v.state.doc;
        report(v.state.doc);
      },
      replace: (text) => {
        const v = view.current;
        if (v === null) return;
        const next = toDoc(text);
        saved.current = next;
        v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: next } });
        report(v.state.doc);
      },
      isDirty: () => dirty.current,
      focus: () => view.current?.focus(),
    }),
    [],
  );

  function report(doc: Text) {
    const now = !doc.eq(saved.current);
    if (now === dirty.current) return;
    dirty.current = now;
    live.current.onDirtyChange(now);
  }

  useEffect(() => {
    if (host.current === null) return;
    const language = new Compartment();
    const look = new Compartment();
    const extensions: Extension[] = [
      Prec.highest(
        keymap.of([
          {
            key: 'Mod-s',
            preventDefault: true,
            run: () => {
              live.current.onSave();
              return true;
            },
          },
        ]),
      ),
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      drawSelection(),
      indentOnInput(),
      bracketMatching(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      syntaxHighlighting(highlight),
      language.of([]),
      // Tab indents. Esc then Tab still moves focus out (CodeMirror's own
      // escape hatch), so the editor is not a keyboard trap.
      keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
      EditorView.contentAttributes.of({ 'aria-label': live.current.ariaLabel }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) report(update.state.doc);
      }),
      look.of(isDarkTheme() ? darkTheme : lightTheme),
    ];
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({ doc: toDoc(live.current.initial), extensions }),
    });
    view.current = v;
    report(v.state.doc);
    v.focus();

    // The system theme can flip while a file is open.
    const themeWatch =
      typeof MutationObserver === 'undefined'
        ? null
        : new MutationObserver(() => {
            v.dispatch({ effects: look.reconfigure(isDarkTheme() ? darkTheme : lightTheme) });
          });
    themeWatch?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    let alive = true;
    const load = loaderFor(live.current.path);
    if (load !== null) {
      void load()
        .then((parser) => {
          if (alive) v.dispatch({ effects: language.reconfigure(StreamLanguage.define(parser)) });
        })
        .catch(() => undefined);
    }

    return () => {
      alive = false;
      themeWatch?.disconnect();
      live.current.onDispose(v.state.doc.toString(), !v.state.doc.eq(saved.current));
      v.destroy();
      view.current = null;
    };
    // Built once per mount; the viewer remounts it (by key) for a new session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div ref={host} className="dock-editor" />;
});
