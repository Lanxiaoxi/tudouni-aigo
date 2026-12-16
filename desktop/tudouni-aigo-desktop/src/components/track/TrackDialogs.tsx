import { useEffect, useState, type FormEvent } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useApp } from '@/state/store';
import { useT } from '@/i18n/useT';
import { validateTrackTitle } from '@/track/model';
import { describeTrackFailure, useWorkspaceTracks } from './useTracks';

/**
 * The four Track dialogs, mounted once for the window. `trackDialog` in the
 * store says which one is up; each stays open until the runtime has answered, so
 * a refusal is shown beside the field that caused it and not after the dialog is
 * gone (the Explorer's entry dialog works the same way).
 */
export function TrackDialogs() {
  const dialog = useApp((s) => s.trackDialog);
  const close = () => useApp.getState().setTrackDialog(null);
  if (dialog === null) return null;
  if (dialog.kind === 'create' || dialog.kind === 'rename') {
    return <NameDialog key={dialog.kind + (dialog.kind === 'rename' ? dialog.trackId : '')} dialog={dialog} onClose={close} />;
  }
  return <ConfirmDialog key={dialog.kind + dialog.trackId} dialog={dialog} onClose={close} />;
}

function NameDialog({
  dialog,
  onClose,
}: {
  dialog: { kind: 'create'; moveSessionId?: string; startSession?: boolean } | { kind: 'rename'; trackId: string };
  onClose: () => void;
}) {
  const t = useT();
  const tracks = useWorkspaceTracks();
  const renaming = dialog.kind === 'rename' ? tracks.list.find((item) => item.id === dialog.trackId) : undefined;
  const [name, setName] = useState(renaming?.title ?? '');
  const [start, setStart] = useState(dialog.kind === 'create' && dialog.startSession === true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isCreate = dialog.kind === 'create';
  // A Track that disappears under a rename leaves nothing to rename.
  useEffect(() => {
    if (dialog.kind === 'rename' && tracks.loaded && renaming === undefined) onClose();
  }, [dialog.kind, tracks.loaded, renaming, onClose]);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (busy) return;
    const problem = validateTrackTitle(name);
    if (problem !== null) {
      setError(t(`track.dlg.title.${problem === 'empty' ? 'empty' : problem === 'long' ? 'long' : 'multiline'}`));
      return;
    }
    setBusy(true);
    setError(null);
    const s = useApp.getState();
    const result =
      dialog.kind === 'create'
        ? await s.trackAction('create', { title: name.trim() })
        : await s.trackAction('rename', { trackId: dialog.trackId, title: name.trim() });
    setBusy(false);
    if (!result.ok) {
      setError(describeTrackFailure(t, result));
      return;
    }
    onClose();
    if (dialog.kind === 'create' && result.trackId !== null) {
      // Moving a session in and starting a new one are two different asks of the
      // same dialog; the first is the session menu's "new Track…", the second is
      // the checkbox.
      if (dialog.moveSessionId !== undefined) {
        await useApp.getState().moveSessionToTrack(dialog.moveSessionId, result.trackId);
      } else if (start) {
        await useApp.getState().newSession(result.trackId);
      }
    }
  }

  return (
    <DialogPrimitive.Root
      open
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="overlay-mask" />
        <DialogPrimitive.Content className="dialog">
          <form onSubmit={(e) => void submit(e)}>
            <div className="dialog-head">
              <div className="grow">
                <DialogPrimitive.Title className="dialog-title">
                  {isCreate ? t('track.dlg.createTitle') : t('track.dlg.renameTitle')}
                </DialogPrimitive.Title>
                <DialogPrimitive.Description className="dialog-desc">
                  {isCreate ? t('track.dlg.createHint') : (renaming?.title ?? '')}
                </DialogPrimitive.Description>
              </div>
            </div>
            <div className="dialog-body trk-dlg-body">
              <label className="trk-dlg-label" htmlFor="trk-dlg-name">
                {t('track.dlg.name')}
              </label>
              <input
                id="trk-dlg-name"
                className="input"
                value={name}
                autoFocus
                spellCheck={false}
                autoComplete="off"
                placeholder={t('track.dlg.namePlaceholder')}
                aria-invalid={error !== null}
                aria-describedby={error !== null ? 'trk-dlg-error' : undefined}
                onChange={(e) => {
                  setName(e.target.value);
                  setError(null);
                }}
              />
              {isCreate && dialog.moveSessionId === undefined ? (
                <label className="cfg-check trk-dlg-check">
                  <input type="checkbox" checked={start} onChange={(e) => setStart(e.target.checked)} />
                  <span>{t('track.dlg.startSession')}</span>
                </label>
              ) : null}
              {error !== null ? (
                <div id="trk-dlg-error" className="trk-dlg-error" role="alert">
                  {error}
                </div>
              ) : null}
            </div>
            <div className="dialog-foot">
              <span className="grow" />
              <button type="button" className="btn btn-outline" disabled={busy} onClick={onClose}>
                {t('common.cancel')}
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? t('track.dlg.working') : isCreate ? t('track.dlg.create') : t('track.dlg.rename')}
              </button>
            </div>
          </form>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function ConfirmDialog({
  dialog,
  onClose,
}: {
  dialog: { kind: 'archive' | 'delete'; trackId: string };
  onClose: () => void;
}) {
  const t = useT();
  const tracks = useWorkspaceTracks();
  const track = tracks.list.find((item) => item.id === dialog.trackId);
  const [armed, setArmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isDelete = dialog.kind === 'delete';
  const name = track?.title ?? '';

  useEffect(() => {
    if (tracks.loaded && track === undefined) onClose();
  }, [tracks.loaded, track, onClose]);

  async function confirm() {
    // Delete is irreversible, so it takes two presses; archive is reversible and
    // takes one.
    if (isDelete && !armed) {
      setArmed(true);
      return;
    }
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await useApp.getState().trackAction(dialog.kind, { trackId: dialog.trackId });
    setBusy(false);
    if (!result.ok) {
      setError(describeTrackFailure(t, result));
      return;
    }
    // A deleted Track has no view left to be in.
    const s = useApp.getState();
    if (isDelete && s.trackOpen?.id === dialog.trackId) {
      useApp.setState({ trackOpen: null });
      if (s.board === 'track') s.setBoard('tracks');
    }
    onClose();
  }

  return (
    <DialogPrimitive.Root
      open
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="overlay-mask" />
        <DialogPrimitive.Content className="dialog">
          <div className="dialog-head">
            <div className="grow">
              <DialogPrimitive.Title className="dialog-title">
                {isDelete ? t('track.dlg.deleteTitle', { name }) : t('track.dlg.archiveTitle', { name })}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="dialog-desc">
                {isDelete ? t('track.dlg.deleteBody') : t('track.dlg.archiveBody')}
              </DialogPrimitive.Description>
            </div>
          </div>
          {error !== null ? (
            <div className="dialog-body">
              <div className="trk-dlg-error" role="alert">
                {error}
              </div>
            </div>
          ) : null}
          <div className="dialog-foot">
            <span className="grow" />
            <button type="button" className="btn btn-outline" disabled={busy} onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className={isDelete ? 'btn btn-destructive' : 'btn btn-primary'}
              disabled={busy}
              onClick={() => void confirm()}
            >
              {busy
                ? t('track.dlg.working')
                : isDelete
                  ? armed
                    ? t('track.dlg.deleteConfirm')
                    : t('track.dlg.delete')
                  : t('track.dlg.archive')}
            </button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
