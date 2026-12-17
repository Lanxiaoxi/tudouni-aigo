import { useEffect } from 'react';
import { activeRuntime, useApp } from '@/state/store';
import { partitionDrop } from '@/runtime/dragdrop';
import { isHosted } from '@/runtime/tauri';
import { clearExplorerHover, explorerDropAt } from '@/components/dock/explorer/explorerDrop';
import { clearTrackHover, trackDropAt } from '@/components/track/trackDrop';

/**
 * OS drag-and-drop, wired to the draft.
 *
 * This only works because `dragDropEnabled` is **true** in `tauri.conf.json`.
 * The option's name is misleading: `true` (the default) is what makes Tauri take
 * over the OS drop — the WebView then does not navigate to the file, and
 * `onDragDropEvent` hands over real absolute paths. Setting it to `false`
 * switches to HTML5 drag-and-drop events, which on Windows deliberately withhold
 * the path (`DataTransfer.files` gives a `File` object with a name but no
 * location). So `false` made the whole feature impossible, and the config and the
 * missing code were each other's excuse.
 *
 * A drop has exactly one effect: the path goes into the sentence. That is the
 * runtime's only image channel (`internal/runtime/images.go` scans the text for
 * path-shaped words) — there is no upload command and no markup to use instead.
 *
 * **Every path is inserted, inside or outside the workspace.** The file tools
 * refuse an outside path at `SafePath`, but that is the model's problem, not the
 * composer's: the model can still reach the file through `shell`, which is the
 * channel that carries the approval gate. The outside paths only earn a notice —
 * a heads-up that the direct read will not work, not a refusal of the path itself.
 */
/**
 * A surface that takes the OS drop instead of the composer — today, the Ticket
 * dialog's attachment area. Module-level rather than a store field because the
 * handler is a callback owned by a mounted component, not state anybody draws.
 * Only one can be active; the last to register wins, and it must clear itself.
 */
export interface DropOverride {
  onDragging: (on: boolean) => void;
  onDrop: (paths: string[]) => void;
}
let dropOverride: DropOverride | null = null;

export function setDropOverride(next: DropOverride | null): void {
  dropOverride = next;
}

export function useFileDrop(): void {
  useEffect(() => {
    if (!isHosted()) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;

    void (async () => {
      try {
        const mod = await import('@tauri-apps/api/webview');
        const off = await mod.getCurrentWebview().onDragDropEvent((event) => {
          const s = useApp.getState();
          const payload = event.payload;

          // A dialog that owns the drop (a Ticket's attachments) takes it whole:
          // the composer under a modal is not where the person is aiming.
          const owner = dropOverride;
          if (owner !== null) {
            if (payload.type === 'enter' || payload.type === 'over') owner.onDragging(true);
            else if (payload.type === 'leave') owner.onDragging(false);
            else {
              owner.onDragging(false);
              const dropped = payload.paths ?? [];
              if (dropped.length > 0) owner.onDrop(dropped);
            }
            return;
          }

          // **The Explorer's file tree takes a drop that lands on it**: the
          // files are copied into the folder under the pointer instead of
          // going into the sentence. Anywhere else, the composer as before.
          if (payload.type === 'leave') {
            clearExplorerHover();
            clearTrackHover();
            s.setDragging(false);
            return;
          }
          const onTree = explorerDropAt(payload.position);
          // A Track view's file trees take a drop the same way: copied into
          // the Track folder under the pointer.
          const onTrack = onTree === null ? trackDropAt(payload.position) : null;
          if (payload.type === 'enter' || payload.type === 'over') {
            if (onTree !== null) {
              clearTrackHover();
              onTree.handler.hover(onTree.target);
              s.setDragging(false);
            } else if (onTrack !== null) {
              clearExplorerHover();
              onTrack.handler.hover(onTrack.target);
              s.setDragging(false);
            } else {
              clearExplorerHover();
              clearTrackHover();
              s.setDragging(true);
            }
            return;
          }

          // `drop`
          clearExplorerHover();
          clearTrackHover();
          s.setDragging(false);
          const paths = payload.paths ?? [];
          if (paths.length === 0) return;
          if (onTree !== null) {
            onTree.handler.drop(onTree.target, paths);
            return;
          }
          if (onTrack !== null) {
            onTrack.handler.drop(onTrack.target, paths);
            return;
          }

          // The workspace and the draft both belong to the session on screen:
          // the path is inserted into *that* conversation's sentence, and
          // whether it is inside the workspace is a question only that session's
          // child can answer.
          //
          // **A remote screen is not that question at all, and this is where the
          // old code went wrong.** `partitionDrop` compares two paths as
          // strings, and on a remote screen the workspace is a path on the far
          // host while `paths` are this machine's — so every path read as
          // "outside", and the notice explained that the model would "go through
          // shell". That sentence is false there: the far shell cannot see
          // `C:\Users\me\report.pdf` either, so the file would simply be
          // unreachable. The answer is not a better notice; it is to put the
          // bytes where the runtime is, which `attachFiles` does.
          const rt = activeRuntime(s);
          if ((rt?.remoteWorkspaceId ?? null) !== null) {
            // Insertion *and* upload are one act here, so the drop's notice is
            // the store's to write (it is the layer that knows the bridge's own
            // refusal sentence). The drop only hands over the paths, all of
            // them in one call: the chips are drawn at once and the host is
            // dialled once for the whole drop.
            void s.attachFiles(paths);
            return;
          }

          const workspace = rt?.session?.workspace ?? rt?.workspace ?? '';
          const { inserted, outside, unknownWorkspace } = partitionDrop(paths, workspace);

          if (inserted.length > 0) {
            // Through `attachFiles`, the same act the plus menu's "choose a
            // file" performs: each path becomes a token in the draft and a chip
            // in the input, restored to the path only when the sentence is
            // sent. Writing the raw path into the draft (the old `appendPaths`)
            // left a bare string where every other attachment is a chip. The
            // local branch is synchronous, so the notice below lands after it.
            // No caret: the drop event has no access to it, so the paths append.
            void s.attachFiles(inserted);
          }
          if (outside.length > 0) {
            // A heads-up, not a refusal: the path is in the sentence, but the
            // file tools will not read it — the model would have to go through
            // shell (which asks), and a picture channel would swallow it
            // silently. The reader deserves the line.
            s.setComposerNotice(
              unknownWorkspace
                ? { code: 'drop-no-workspace', names: outside, tone: 'warn' }
                : { code: 'drop-outside', names: outside, tone: 'warn' },
            );
          } else if (inserted.length > 0) {
            s.setComposerNotice(null);
          }
        });
        // The effect may have been torn down while the import was in flight.
        if (disposed) off();
        else unlisten = off;
      } catch {
        // Not hosted, or the host refused the listener: dropping does nothing
        // rather than navigating away, because `dragDropEnabled: true` keeps the
        // WebView out of it either way.
      }
    })();

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
}
