/**
 * Syntax highlighting for the file preview, through the same `rehype-highlight`
 * (highlight.js) the transcript's code blocks use — no second highlighter.
 *
 * The plugin is a hast transformer, so a one-block tree is handed to it directly
 * and the highlighted `<code>` children are turned into React elements here.
 * That keeps the line-number gutter ours (a gutter inside the highlighted
 * output would have to split spans that cross lines) and avoids importing
 * packages this project does not declare (`lowlight`, `hast-util-*`).
 *
 * Loaded on first use, like `Markdown.tsx` does: it is the heaviest piece of
 * the stack and nothing needs it before a code file is opened.
 */
import { createElement, type ReactNode } from 'react';

type Plugin = typeof import('rehype-highlight').default;
type Tree = Parameters<ReturnType<Plugin>>[0];

/** Text longer than this is shown plain: highlighting is synchronous. */
export const HIGHLIGHT_MAX_CHARS = 400_000;

let pluginPromise: Promise<Plugin | null> | null = null;
function loadPlugin(): Promise<Plugin | null> {
  pluginPromise ??= import('rehype-highlight').then((m) => m.default).catch(() => null);
  return pluginPromise;
}

export interface LooseNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: { className?: unknown };
  children?: LooseNode[];
}

function toReact(node: LooseNode, key: number): ReactNode {
  if (node.type === 'text') return node.value ?? '';
  if (node.type !== 'element' || !node.tagName) return null;
  const className = Array.isArray(node.properties?.className)
    ? (node.properties.className as unknown[]).map(String).join(' ')
    : undefined;
  return createElement(
    node.tagName,
    { key, className },
    ...(node.children ?? []).map((child, i) => toReact(child, i)),
  );
}

/** The highlighted children of the code, or `null` when it could not be done
 *  (the caller keeps showing plain text). */
export async function highlightToReact(code: string, language: string): Promise<ReactNode[] | null> {
  const nodes = await highlightTree(code, language);
  return nodes === null ? null : nodes.map((child, i) => toReact(child, i));
}

/* ---------------- line by line (the diff) ---------------- */

/** A run of highlighted text, with the class names of every span around it,
 *  outermost first (`.hljs-meta .hljs-keyword` needs the nesting kept). */
export interface HlSegment {
  text: string;
  classes: readonly string[];
}

function classNameOf(node: LooseNode): string {
  return Array.isArray(node.properties?.className)
    ? (node.properties.className as unknown[]).map(String).join(' ')
    : '';
}

/**
 * Cut highlighted output into lines. A span may cross a line break (a block
 * comment, a template string); each line gets its own copy of the spans it is
 * inside, so a line can be drawn on its own row and still be coloured right.
 */
export function splitHighlightedLines(nodes: readonly LooseNode[]): HlSegment[][] {
  const lines: HlSegment[][] = [[]];
  const walk = (node: LooseNode, stack: readonly string[]) => {
    if (node.type === 'text') {
      const parts = (node.value ?? '').split('\n');
      parts.forEach((part, i) => {
        if (i > 0) lines.push([]);
        if (part !== '') lines[lines.length - 1]!.push({ text: part, classes: stack });
      });
      return;
    }
    if (node.type !== 'element') return;
    const cls = classNameOf(node);
    const next = cls === '' ? stack : [...stack, cls];
    for (const child of node.children ?? []) walk(child, next);
  };
  for (const node of nodes) walk(node, []);
  return lines;
}

/** One line's segments as React nodes. */
export function renderSegments(segments: readonly HlSegment[]): ReactNode[] {
  return segments.map((seg, i) =>
    seg.classes.reduceRight<ReactNode>(
      (inner, cls, depth) => createElement('span', depth === 0 ? { key: i, className: cls } : { className: cls }, inner),
      seg.classes.length === 0 ? createElement('span', { key: i }, seg.text) : seg.text,
    ),
  );
}

/** `lines` highlighted as one text, given back line by line; `null` when it
 *  could not be done. */
export async function highlightLines(lines: readonly string[], language: string): Promise<HlSegment[][] | null> {
  const nodes = await highlightTree(lines.join('\n'), language);
  if (nodes === null) return null;
  const out = splitHighlightedLines(nodes);
  // Anything but one row per input line means the cut went wrong: plain text
  // is better than colours shifted onto the wrong rows.
  return out.length === lines.length ? out : null;
}

/** The lines a diff side is made of. Duck-typed on purpose: this module stays
 *  free of the diff parser. */
interface SideLine {
  kind: 'context' | 'add' | 'del';
  text: string;
}

/**
 * Colour a diff. Each hunk is highlighted as its two versions — the old one
 * (context and removed lines) and the new one (context and added lines) —
 * because a line on its own loses what it is inside of: the second line of a
 * block comment would be coloured as code. A context line takes the new side's
 * colours. A hunk starts mid-file, so a construct opened above it is not seen.
 *
 * `null` when the diff is too large or highlighting is not available.
 */
export async function highlightDiff<L extends SideLine>(
  hunks: readonly { lines: readonly L[] }[],
  language: string,
): Promise<Map<L, HlSegment[]> | null> {
  let size = 0;
  for (const hunk of hunks) for (const line of hunk.lines) size += line.text.length + 1;
  if (size > HIGHLIGHT_MAX_CHARS) return null;
  const out = new Map<L, HlSegment[]>();
  for (const hunk of hunks) {
    const oldSide = hunk.lines.filter((l) => l.kind !== 'add');
    const newSide = hunk.lines.filter((l) => l.kind !== 'del');
    const [oldHl, newHl] = await Promise.all([
      highlightLines(oldSide.map((l) => l.text), language),
      highlightLines(newSide.map((l) => l.text), language),
    ]);
    if (oldHl === null || newHl === null) return null;
    oldSide.forEach((l, i) => {
      if (l.kind === 'del') out.set(l, oldHl[i]!);
    });
    newSide.forEach((l, i) => out.set(l, newHl[i]!));
  }
  return out;
}

async function highlightTree(code: string, language: string): Promise<LooseNode[] | null> {
  const plugin = await loadPlugin();
  if (plugin === null) return null;
  try {
    const codeEl: LooseNode = {
      type: 'element',
      tagName: 'code',
      properties: { className: [`language-${language}`] },
      children: [{ type: 'text', value: code }],
    };
    const tree = {
      type: 'root',
      children: [{ type: 'element', tagName: 'pre', properties: {}, children: [codeEl] }],
    } as unknown as Tree;
    const run = plugin() as unknown as (tree: Tree, file: { message: () => void }) => void;
    run(tree, { message: () => undefined });
    return codeEl.children ?? [];
  } catch {
    return null;
  }
}
