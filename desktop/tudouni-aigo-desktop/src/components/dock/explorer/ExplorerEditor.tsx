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
} from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { editorLoaderFor } from './editorLanguages';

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
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--border-subtle)' },

  /* ---- search panel (Ctrl+F) ----
   * CodeMirror's base theme draws the panel with a grey gradient button and the
   * WebView's own checkbox, which is the one surface in the window still wearing
   * browser chrome. These say it again in the app's tokens: the field is the
   * transcript find box (`.find-input`), the buttons are `.btn-outline` at the
   * compact height, the ticks are `check.css`'s box. The base theme's rules are
   * the same specificity and mounted earlier, so every property it sets
   * (notably `backgroundImage`) has to be named here to be replaced. */
  '.cm-panel.cm-search': {
    padding: '6px 36px 6px 10px',
    fontFamily: 'var(--font-sans)',
    fontSize: 'var(--text-caption)',
    lineHeight: '1',
  },
  // The two rows (find / replace) are split by a `<br>`, which takes no box
  // styles; the vertical margins on the controls are what space the rows.
  '.cm-panel.cm-search > *': { verticalAlign: 'middle' },
  '.cm-textfield': {
    height: 'var(--control-h-compact)',
    boxSizing: 'border-box',
    width: '220px',
    margin: '3px 6px 3px 0',
    padding: '0 8px',
    font: 'inherit',
    fontSize: 'var(--text-caption)',
    color: 'var(--fg)',
    backgroundColor: 'var(--bg-card)',
    border: '1px solid var(--border-strong)',
    borderRadius: 'var(--radius-sm)',
    outline: 'none',
    transition: 'border-color var(--motion-fast) var(--ease-out)',
  },
  '.cm-textfield::placeholder': { color: 'var(--fg-faint)' },
  '.cm-textfield:focus': { borderColor: 'var(--accent-border)' },
  '.cm-button, .cm-button:active': {
    height: 'var(--control-h-compact)',
    boxSizing: 'border-box',
    margin: '3px 4px 3px 0',
    padding: '0 10px',
    font: 'inherit',
    fontSize: 'var(--text-caption)',
    fontWeight: '500',
    color: 'var(--fg-secondary)',
    backgroundColor: 'transparent',
    backgroundImage: 'none',
    border: '1px solid var(--border-strong)',
    borderRadius: 'var(--radius-sm)',
    cursor: 'pointer',
    transition:
      'background-color var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out), color var(--motion-fast) var(--ease-out)',
  },
  '.cm-button:hover': {
    color: 'var(--fg)',
    backgroundColor: 'var(--bg-muted)',
    borderColor: 'var(--fg-faint)',
  },
  '.cm-button:active': { filter: 'brightness(0.92)' },
  '.cm-panel.cm-search label': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    margin: '0 10px 0 4px',
    fontSize: 'var(--text-caption)',
    color: 'var(--fg-secondary)',
    cursor: 'pointer',
    userSelect: 'none',
  },
  '.cm-panel.cm-search label:hover': { color: 'var(--fg)' },
  '.cm-panel.cm-search input[type=checkbox]': {
    appearance: 'none',
    WebkitAppearance: 'none',
    display: 'inline-grid',
    placeContent: 'center',
    flex: 'none',
    width: '14px',
    height: '14px',
    margin: '0',
    border: '1px solid var(--border-strong)',
    borderRadius: 'var(--radius-xs)',
    backgroundColor: 'var(--bg-card)',
    cursor: 'pointer',
    transition:
      'background-color var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out)',
  },
  '.cm-panel.cm-search label:hover input[type=checkbox]:not(:checked)': {
    borderColor: 'var(--accent-border-strong)',
  },
  '.cm-panel.cm-search input[type=checkbox]::after': {
    content: '""',
    width: '3px',
    height: '7px',
    border: 'solid var(--fg-on-accent)',
    borderWidth: '0 2px 2px 0',
    rotate: '45deg',
    translate: '0 -1px',
    scale: '0',
    transition: 'scale var(--motion-fast) var(--ease-out)',
  },
  '.cm-panel.cm-search input[type=checkbox]:checked': {
    borderColor: 'var(--accent)',
    backgroundColor: 'var(--accent)',
  },
  '.cm-panel.cm-search input[type=checkbox]:checked::after': { scale: '1' },
  '.cm-panel.cm-search [name=close]': {
    top: '6px',
    right: '8px',
    width: '22px',
    height: '22px',
    lineHeight: '20px',
    fontSize: '16px',
    color: 'var(--fg-muted)',
    backgroundColor: 'transparent',
    borderRadius: 'var(--radius-sm)',
    cursor: 'pointer',
  },
  '.cm-panel.cm-search [name=close]:hover': {
    color: 'var(--fg)',
    backgroundColor: 'var(--bg-muted)',
  },
  // Matches in the document: the same pair the transcript find paints.
  '.cm-searchMatch': {
    backgroundColor: 'var(--code-match)',
    outline: 'none',
  },
  '.cm-searchMatch.cm-searchMatch-selected': {
    backgroundColor: 'var(--accent-subtle)',
    outline: '1px solid var(--accent-border)',
  },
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
    const load = editorLoaderFor(live.current.path);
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
