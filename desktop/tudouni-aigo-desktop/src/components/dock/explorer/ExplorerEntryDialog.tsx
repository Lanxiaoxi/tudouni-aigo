import { useState, type FormEvent } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useT } from '@/i18n/useT';
import type { HostEntryKind } from '@/workspaceHost';
import { baseName, validateEntryName } from '@/state/workspaceDock/editModel';

/** What the tree asked to do. Create/rename take a name; delete only asks. */
export type EntryAction =
  | { type: 'create'; kind: 'file' | 'dir'; dir: string }
  | { type: 'rename'; path: string; kind: HostEntryKind }
  | { type: 'delete'; path: string; kind: HostEntryKind };

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function codeOf(err: unknown): string | null {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : null;
}

/**
 * The one dialog behind the tree's New file / New folder / Rename / Delete.
 *
 * It stays open until the host has answered, so a refusal (the name is taken,
 * the path escapes) is shown next to the field that caused it instead of in a
 * toast after the dialog is gone. The owner mounts it with a `key` per action,
 * so every opening starts from a clean field.
 */
export function ExplorerEntryDialog({
  action,
  onCancel,
  onSubmit,
}: {
  action: EntryAction | null;
  onCancel: () => void;
  /** Resolves once done (the owner then closes the dialog); rejects with the
   *  host's error, which is shown here. */
  onSubmit: (action: EntryAction, name: string) => Promise<void>;
}) {
  const t = useT();
  const [name, setName] = useState(action?.type === 'rename' ? baseName(action.path) : '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (action === null) return null;
  const isDelete = action.type === 'delete';

  const title =
    action.type === 'create'
      ? action.kind === 'dir'
        ? t('dock.explorer.entry.createDirTitle')
        : t('dock.explorer.entry.createFileTitle')
      : action.type === 'rename'
        ? t('dock.explorer.entry.renameTitle')
        : t('dock.explorer.entry.deleteTitle');
  const description =
    action.type === 'create'
      ? t('dock.explorer.entry.inDir', { dir: action.dir === '' ? t('dock.explorer.transfer.root') : action.dir })
      : action.type === 'rename'
        ? action.path
        : action.kind === 'dir'
          ? t('dock.explorer.entry.deleteDir', { name: action.path })
          : t('dock.explorer.entry.deleteFile', { name: action.path });
  const submitLabel =
    action.type === 'create'
      ? t('dock.explorer.entry.create')
      : action.type === 'rename'
        ? t('dock.explorer.entry.rename')
        : t('dock.explorer.entry.delete');

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (busy || action === null) return;
    if (!isDelete) {
      const problem = validateEntryName(name);
      if (problem !== null) {
        setError(
          problem === 'empty'
            ? t('dock.explorer.entry.empty')
            : problem === 'invalid'
              ? t('dock.explorer.entry.invalid')
              : t('dock.explorer.entry.dots'),
        );
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit(action, name);
    } catch (err) {
      setError(
        codeOf(err) === 'exists'
          ? t('dock.explorer.entry.exists', { name: name.trim() })
          : t('dock.explorer.entry.failed', { reason: messageOf(err) }),
      );
    } finally {
      setBusy(false);
    }
  }

  const errorId = 'dock-entry-error';
  return (
    <DialogPrimitive.Root
      open
      onOpenChange={(next) => {
        if (!next && !busy) onCancel();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="overlay-mask" />
        <DialogPrimitive.Content className="dialog">
          <form onSubmit={(e) => void submit(e)}>
            <div className="dialog-head">
              <div className="grow">
                <DialogPrimitive.Title className="dialog-title">{title}</DialogPrimitive.Title>
                <DialogPrimitive.Description className="dialog-desc">{description}</DialogPrimitive.Description>
              </div>
            </div>
            {!isDelete ? (
              <div className="dialog-body dock-entry-body">
                <label className="dock-entry-label" htmlFor="dock-entry-name">
                  {t('dock.explorer.entry.nameLabel')}
                </label>
                <input
                  id="dock-entry-name"
                  className="input"
                  value={name}
                  autoFocus
                  spellCheck={false}
                  autoComplete="off"
                  aria-invalid={error !== null}
                  aria-describedby={error !== null ? errorId : undefined}
                  onChange={(e) => {
                    setName(e.target.value);
                    setError(null);
                  }}
                  onFocus={(e) => {
                    // Rename selects the stem, so typing replaces the name and
                    // keeps the extension (what every file manager does).
                    if (action.type !== 'rename') return;
                    const dot = e.target.value.lastIndexOf('.');
                    e.target.setSelectionRange(0, dot > 0 ? dot : e.target.value.length);
                  }}
                />
                <div className="dock-entry-hint">{t('dock.explorer.entry.nameHint')}</div>
              </div>
            ) : null}
            {error !== null ? (
              <div id={errorId} className="dock-entry-error" role="alert">
                {error}
              </div>
            ) : null}
            <div className="dialog-foot">
              <span className="grow" />
              <button type="button" className="btn btn-outline" onClick={onCancel} disabled={busy}>
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                className={isDelete ? 'btn btn-destructive' : 'btn btn-primary'}
                disabled={busy}
                autoFocus={isDelete}
              >
                {submitLabel}
              </button>
            </div>
          </form>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
