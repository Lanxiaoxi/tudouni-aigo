/**
 * Ghost-text inline completion: renders the untyped portion of a prompt
 * suggestion as a grey widget decoration right after the caret.
 *
 * The composer already computes a {@link Suggestion} from the workspace's prompt
 * history; this extension is only its visual half. The suggestion's `text`
 * starts with what the person typed, so the ghost is `text.slice(draft.length)`
 * — the remainder. Tab still accepts one clause (the toolbar and `accept()`
 * are unchanged); the ghost just shows where the sentence is going.
 *
 * **Why a widget decoration, not a document node.** A decoration is a
 * view-only DOM insertion: it never enters the ProseMirror document, so
 * `docToDraft` is blind to it and the store's draft string is untouched. The
 * widget is `aria-hidden` and `pointer-events: none` — it is scenery, not
 * content. This is the thing the old `<textarea>` could never do: paint styled
 * text at the caret without a fragile external mirror.
 *
 * **Lifecycle.** The plugin state is the ghost payload or `null`. Any doc or
 * selection change clears it (the layout effect recomputes and re-sets it
 * after the React commit), so a stale ghost never survives a keystroke. The
 * effect dispatches a metadata-only transaction — no doc change, no React
 * re-render, just a decoration update.
 */
import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

interface GhostPayload {
  text: string;
  pos: number;
}

const ghostKey = new PluginKey<GhostPayload | null>('ghostSuggest');

export const GhostSuggest = Extension.create({
  name: 'ghostSuggest',

  addProseMirrorPlugins() {
    return [
      new Plugin<GhostPayload | null>({
        key: ghostKey,
        state: {
          init: () => null,
          apply(tr, old) {
            const meta = tr.getMeta(ghostKey);
            if (meta !== undefined) return meta as GhostPayload | null;
            // Clear on any doc or selection change; the layout effect re-sets.
            if (tr.docChanged || tr.selectionSet) return null;
            return old;
          },
        },
        props: {
          decorations(state) {
            const ghost = ghostKey.getState(state);
            if (ghost === null || ghost === undefined || ghost.text === '') return DecorationSet.empty;
            const text = ghost.text;
            const widget = Decoration.widget(
              ghost.pos,
              () => {
                const span = document.createElement('span');
                span.className = 'cp-ghost';
                span.textContent = text;
                span.setAttribute('aria-hidden', 'true');
                return span;
              },
              { side: 1 },
            );
            return DecorationSet.create(state.doc, [widget]);
          },
        },
      }),
    ];
  },
});

/**
 * Set or clear the ghost text. Call from a layout effect so the decoration
 * lands before the browser paints, avoiding a flash of empty space.
 *
 * `text` is the **remainder** (what the person has not typed); `pos` is the
 * ProseMirror position it should appear at — the caret, which is at the
 * document end when a suggestion is offered.
 */
export function setGhostText(editor: Editor | null, text: string | null, pos: number): void {
  if (editor === null) return;
  const payload = text === null || text === '' ? null : { text, pos };
  editor.view.dispatch(editor.state.tr.setMeta(ghostKey, payload));
}
