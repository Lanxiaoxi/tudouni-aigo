/**
 * The one highlight.js the app loads, shared by the transcript's code blocks
 * (`Markdown.tsx`) and the Explorer's preview and diff (`highlight.tsx`), so a
 * language coloured in one is coloured in the others.
 *
 * Fetched once per app run, on first use: it is the heaviest piece of the
 * markdown stack and nothing needs it before code is on screen. The loaded
 * value is also kept in a module-level slot, so a render after the load sees
 * it on its first pass (the synchronous Markdown tests rely on that).
 */
import type { Options } from 'rehype-highlight';

export interface Highlighter {
  plugin: typeof import('rehype-highlight').default;
  options: Options;
}

let loaded: Highlighter | null = null;
let pending: Promise<Highlighter | null> | null = null;

/** The highlighter if it has already loaded, else `null`. */
export function currentHighlighter(): Highlighter | null {
  return loaded;
}

/** Load it (once); `null` when it could not be loaded. */
export function loadHighlighter(): Promise<Highlighter | null> {
  pending ??= import('./highlightGrammars')
    .then((m) => {
      loaded = { plugin: m.rehypeHighlight, options: m.HIGHLIGHT_OPTIONS };
      return loaded;
    })
    .catch(() => null);
  return pending;
}
