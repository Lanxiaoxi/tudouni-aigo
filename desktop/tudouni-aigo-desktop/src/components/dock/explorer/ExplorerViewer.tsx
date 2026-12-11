import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { FileQuestion, FileText, Pencil, RefreshCw, Save, X } from 'lucide-react';
import { useApp } from '@/state/store';
import { useT } from '@/i18n/useT';
import { EmptyState, Tip } from '@/components/ui/kit';
import { Markdown } from '@/components/ui/Markdown';
import { formatBytes } from '@/utils/format';
import { useWorkspaceUi } from '@/state/workspaceDock/selectors';
import { shouldReloadPreview } from '@/state/workspaceDock/dataCache';
import {
  IMAGE_MAX_BYTES,
  PREVIEW_CHUNK,
  appendRead,
  countShownLines,
  isTruncated,
  languageOfPath,
  lineSummary,
  nextLimit,
  previewFromRead,
  previewKindOf,
  type PreviewState,
} from '@/state/workspaceDock/previewModel';
import type { HostEntry } from '@/workspaceHost';
import { EDIT_MAX_BYTES, detectEol, editability, isSameOrUnder, remapPath, type Eol } from '@/state/workspaceDock/editModel';
import {
  dropDraft,
  getDraft,
  onDraftPathsChanged,
  onDraftsChanged,
  setDraft,
  takeEditRequest,
} from '@/state/workspaceDock/editDrafts';
import type { DockModuleProps } from '../modules';
import { useHostClient, useWorkspaceCache } from '../data';
import { isBool, usePersistedPref } from '../dockPrefs';
import { HIGHLIGHT_MAX_CHARS, highlightToReact } from './highlight';
import { ExplorerEditor, type EditorHandle } from './ExplorerEditor';

/** The most a reload re-reads: the spec's per-call ceiling. */
const RELOAD_MAX = 1_048_576;

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function codeOf(err: unknown): string | null {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : null;
}

const EOL_LABEL: Record<Eol, string> = { '\n': 'LF', '\r\n': 'CRLF', '\r': 'CR' };

/** One trip into the editor. `nonce` remounts the editor for a new trip. */
interface EditSession {
  path: string;
  initial: string;
  baseline: string;
  nonce: number;
  /** The version on disk the next save is based on. Mutable and shared by
   *  every copy of the session (a rename copies it with a new path). */
  base: {
    mtimeMs: number | undefined;
    size: number;
    eol: Eol;
    /** The file was deleted from the tree: drop the text, keep no draft. */
    discard: boolean;
  };
}

/** Why the editor shows a banner about the file on disk. */
type DiskNotice = null | 'changed' | 'conflict' | 'deleted';

interface ImageView {
  url: string;
  size: number;
  mime: string;
}

/**
 * The Explorer's right half: a read-only preview of the selected file
 * (docs/design/workspace-dock.md 5.3).
 *
 * Text is read in ranges (`fs_read`, first 256KB, "load more" continues at
 * `next_offset`), never whole; a picture comes through `fs_read_bytes` and a blob
 * URL, so it works for a remote workspace, which has no local path to point an
 * `<img>` at. When the file changes on disk the content is replaced **in place**
 * (the old text stays up until the new arrives), which is what keeps the scroll
 * position.
 */
export function ExplorerViewer(props: DockModuleProps) {
  const ui = useWorkspaceUi(props.workspace.workspaceId);
  if (ui.openFiles.length === 0) return <FileView {...props} />;
  return (
    <div className="dock-view">
      <ExplorerTabs workspaceId={props.workspace.workspaceId} columns={props.columns} />
      <div className="dock-view-tabbed">
        <FileView {...props} />
      </div>
    </div>
  );
}

/**
 * The strip of open files above the viewer. One of them may be the transient
 * preview tab (italic): a single click in the tree replaces it, a double click
 * on it — or starting to edit it — keeps it.
 */
function ExplorerTabs({ workspaceId: id, columns }: { workspaceId: string; columns: DockModuleProps['columns'] }) {
  const t = useT();
  const ui = useWorkspaceUi(id);
  const openFile = useApp((s) => s.openWorkspaceFile);
  const pinFile = useApp((s) => s.pinWorkspaceFile);
  const closeFiles = useApp((s) => s.closeWorkspaceFiles);
  const setDockPane = useApp((s) => s.setDockPane);
  const stripRef = useRef<HTMLDivElement>(null);
  // Drafts live outside the store; re-render when one is filed or dropped.
  const [, setTick] = useState(0);
  useEffect(() => onDraftsChanged(() => setTick((x) => x + 1)), []);

  const close = (path: string) => {
    // Closing a tab does not lose typed text: the editor files it as a draft
    // as it unmounts, and the tab reopens into it.
    if (ui.openFiles.length === 1 && columns === 'single') setDockPane('navigator');
    closeFiles(id, [path]);
  };

  // Keep the active tab in view after it changes (a tree click, a close).
  useEffect(() => {
    const strip = stripRef.current;
    if (strip === null || ui.selectedFile === null) return;
    for (const el of strip.querySelectorAll<HTMLElement>('[data-tab-path]')) {
      if (el.dataset.tabPath === ui.selectedFile) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [ui.selectedFile]);

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const n = ui.openFiles.length;
    let to: number | null = null;
    if (e.key === 'ArrowRight') to = (index + 1) % n;
    else if (e.key === 'ArrowLeft') to = (index - 1 + n) % n;
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = n - 1;
    else if (e.key === 'Delete') {
      e.preventDefault();
      close(ui.openFiles[index]!);
      return;
    }
    if (to === null) return;
    e.preventDefault();
    const target = ui.openFiles[to]!;
    openFile(id, target, false);
    stripRef.current?.querySelector<HTMLElement>(`[data-tab-index="${to}"]`)?.focus();
  };

  return (
    <div className="dock-tabs" role="tablist" aria-label={t('dock.explorer.tabs.label')} ref={stripRef}>
      {ui.openFiles.map((path, index) => {
        const active = path === ui.selectedFile;
        const isPreview = path === ui.previewFile;
        const name = path.slice(path.lastIndexOf('/') + 1);
        const unsaved = getDraft(id, path) !== null;
        return (
          <div
            key={path}
            data-tab-path={path}
            className={`dock-tab${active ? ' is-active' : ''}${isPreview ? ' is-preview' : ''}`}
            onAuxClick={(e) => {
              // Middle click closes, as in every editor with tabs.
              if (e.button === 1) {
                e.preventDefault();
                close(path);
              }
            }}
          >
            <button
              type="button"
              role="tab"
              className="dock-tab-main"
              data-tab-index={index}
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              title={isPreview ? `${path} · ${t('dock.explorer.tabs.preview')}` : path}
              onClick={() => {
                openFile(id, path, false);
                if (columns === 'single') setDockPane('viewer');
              }}
              onDoubleClick={() => pinFile(id, path)}
              onKeyDown={(e) => onKey(e, index)}
            >
              <span className="dock-tab-name">{name}</span>
              {unsaved ? (
                <span className="dock-dirty" aria-label={t('dock.explorer.edit.unsaved')}>
                  ●
                </span>
              ) : null}
            </button>
            <button
              type="button"
              className="dock-tab-close"
              tabIndex={-1}
              aria-label={t('dock.explorer.tabs.close', { name })}
              title={t('dock.explorer.tabs.close', { name })}
              onClick={() => close(path)}
            >
              <X size={11} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

function FileView({ workspace, capabilities, columns }: DockModuleProps) {
  const t = useT();
  const id = workspace.workspaceId;
  const ui = useWorkspaceUi(id);
  const path = ui.selectedFile;
  const tabCount = ui.openFiles.length;
  const client = useHostClient(id);
  const cache = useWorkspaceCache(id);
  const setSelectedFile = useApp((s) => s.setWorkspaceSelectedFile);
  const pinFile = useApp((s) => s.pinWorkspaceFile);
  const setDockPane = useApp((s) => s.setDockPane);

  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [image, setImage] = useState<ImageView | null>(null);
  const [info, setInfo] = useState<HostEntry | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [more, setMore] = useState(false);
  const [rendered, setRendered] = usePersistedPref('explorer.mdRendered', true, isBool);
  const [highlighted, setHighlighted] = useState<{ key: string; nodes: ReactNode[] } | null>(null);

  const token = useRef(0);
  const imageUrl = useRef<string | null>(null);
  const pathRef = useRef<string | null>(path);
  const readRef = useRef(0);
  pathRef.current = path;
  readRef.current = preview?.bytesRead ?? 0;

  /* ---------------- editing state ---------------- */
  const canWrite = capabilities.fileWrite === true;
  const [session, setSession] = useState<EditSession | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [opening, setOpening] = useState(false);
  const [diskNotice, setDiskNotice] = useState<DiskNotice>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [, setDraftTick] = useState(0);
  const editor = useRef<EditorHandle>(null);
  const sessionRef = useRef<EditSession | null>(session);
  const savingRef = useRef(false);
  const nonce = useRef(0);
  sessionRef.current = session;

  const swapImage = useCallback((next: ImageView | null) => {
    if (imageUrl.current !== null) URL.revokeObjectURL(imageUrl.current);
    imageUrl.current = next?.url ?? null;
    setImage(next);
  }, []);

  useEffect(
    () => () => {
      if (imageUrl.current !== null) URL.revokeObjectURL(imageUrl.current);
      imageUrl.current = null;
    },
    [],
  );

  const loadImage = useCallback(
    async (file: string, my: number) => {
      if (!client) return;
      const r = await client.fsReadBytes(file, { max: IMAGE_MAX_BYTES });
      if (my !== token.current) return;
      const url = URL.createObjectURL(new Blob([r.data as BlobPart], { type: r.mime || 'image/png' }));
      swapImage({ url, size: r.size, mime: r.mime });
      setPreview(null);
      setInfo(null);
      setError(null);
    },
    [client, swapImage],
  );

  const load = useCallback(
    async (file: string, limit: number = PREVIEW_CHUNK) => {
      if (!client) return;
      const my = ++token.current;
      setLoading(true);
      try {
        if (previewKindOf(file, '') === 'image') {
          await loadImage(file, my);
          return;
        }
        const data = await client.fsRead(file, { offset: 0, limit });
        if (my !== token.current) return;
        if (data.status === 'ok') {
          setPreview(previewFromRead(data));
          swapImage(null);
          setInfo(null);
          setError(null);
          return;
        }
        // A picture the name did not give away.
        if (data.mime.startsWith('image/') && data.mime !== 'image/svg+xml') {
          await loadImage(file, my);
          return;
        }
        // Binary / not UTF-8 is a state, not an error: say what the file is.
        let entry: HostEntry | null = null;
        try {
          entry = await client.fsStat(file);
        } catch {
          entry = null;
        }
        if (my !== token.current) return;
        setPreview(previewFromRead(data));
        swapImage(null);
        setInfo(entry);
        setError(null);
      } catch (err) {
        if (my !== token.current) return;
        setPreview(null);
        swapImage(null);
        setInfo(null);
        setError(messageOf(err));
      } finally {
        if (my === token.current) setLoading(false);
      }
    },
    [client, loadImage, swapImage],
  );

  // A different file starts from nothing; the same file is only reloaded.
  useEffect(() => {
    token.current += 1;
    setPreview(null);
    swapImage(null);
    setInfo(null);
    setError(null);
    setHighlighted(null);
    setMore(false);
    // Another file: the editor goes (its unmount files any unsaved text as a
    // draft). The same file under a new name (a rename) keeps it.
    if (sessionRef.current !== null && sessionRef.current.path !== path) {
      sessionRef.current = null;
      setSession(null);
      setDirty(false);
      setDiskNotice(null);
      setArmDiscard(false);
    }
    setEditError(null);
    autoFor.current = null;
    if (path === null) {
      setLoading(false);
      return;
    }
    void load(path);
  }, [path, load, swapImage]);

  // The file changed on disk: re-read what was showing, in place.
  useEffect(() => {
    if (cache === null) return;
    return cache.onInvalidate((notice) => {
      const current = pathRef.current;
      if (current === null || !shouldReloadPreview(notice, current)) return;
      void load(current, Math.min(RELOAD_MAX, Math.max(PREVIEW_CHUNK, readRef.current)));
    });
  }, [cache, load]);

  const loadMore = useCallback(async () => {
    if (!client || path === null || preview === null || preview.nextOffset === null) return;
    const my = ++token.current;
    setMore(true);
    try {
      const data = await client.fsRead(path, { offset: preview.nextOffset, limit: nextLimit(preview) });
      if (my !== token.current) return;
      const merged = appendRead(preview, data);
      if (merged === null) {
        // The file changed between the two reads: gluing them would show a
        // text that never existed, so start over.
        void load(path);
        return;
      }
      setPreview(merged);
    } catch (err) {
      if (my === token.current) setError(messageOf(err));
    } finally {
      if (my === token.current) setMore(false);
    }
  }, [client, path, preview, load]);

  /* ---------------- editing ---------------- */
  const [armDiscard, setArmDiscard] = useState(false);
  const autoFor = useRef<string | null>(null);

  /** Read the whole file and open it in the editor (with a kept draft, if
   *  there is one). The whole file, not the preview's first range: a save
   *  writes the entire file, so editing a part of it would truncate it. */
  const startEdit = useCallback(
    async (file: string) => {
      if (!client || sessionRef.current !== null) return;
      // Editing a file keeps its tab: the next tree click must not replace it.
      pinFile(id, file);
      setOpening(true);
      setEditError(null);
      try {
        const data = await client.fsRead(file, { offset: 0, limit: EDIT_MAX_BYTES });
        if (pathRef.current !== file || sessionRef.current !== null) return;
        if (data.status !== 'ok') {
          setEditError(t('dock.explorer.edit.notText'));
          return;
        }
        if (data.next_offset !== null || data.size > EDIT_MAX_BYTES) {
          setEditError(t('dock.explorer.edit.tooLarge', { max: formatBytes(EDIT_MAX_BYTES) }));
          return;
        }
        const draft = getDraft(id, file);
        nonce.current += 1;
        const next: EditSession = {
          path: file,
          initial: draft?.text ?? data.content,
          baseline: data.content,
          nonce: nonce.current,
          base:
            draft !== null
              ? { mtimeMs: draft.baseMtimeMs, size: draft.baseSize, eol: draft.eol, discard: false }
              : { mtimeMs: data.mtime_ms, size: data.size, eol: detectEol(data.content), discard: false },
        };
        sessionRef.current = next;
        setSession(next);
        setArmDiscard(false);
        // A kept draft that was based on an older version of the file: the
        // save will be refused as a conflict, so say it now.
        setDiskNotice(
          draft !== null && (draft.baseMtimeMs !== data.mtime_ms || draft.baseSize !== data.size) ? 'changed' : null,
        );
      } catch (err) {
        setEditError(t('dock.explorer.edit.openFailed', { reason: messageOf(err) }));
      } finally {
        setOpening(false);
      }
    },
    [client, id, t, pinFile],
  );

  /** What the editor leaves behind as it unmounts: a draft when it was dirty. */
  const keepDraft = useCallback(
    (s: EditSession, text: string, wasDirty: boolean) => {
      if (s.base.discard || !wasDirty) {
        dropDraft(id, s.path);
        return;
      }
      setDraft(id, s.path, { text, baseMtimeMs: s.base.mtimeMs, baseSize: s.base.size, eol: s.base.eol });
    },
    [id],
  );

  const save = useCallback(
    async (force = false) => {
      const s = sessionRef.current;
      const ed = editor.current;
      if (!client || s === null || ed === null || savingRef.current) return;
      if (!force && !ed.isDirty()) return;
      savingRef.current = true;
      setSaving(true);
      setEditError(null);
      const snap = ed.snapshot();
      const text = snap.sliceString(0, snap.length, s.base.eol);
      try {
        const entry = await client.fsWrite(
          s.path,
          text,
          force ? {} : { mtimeMs: s.base.mtimeMs, size: s.base.size },
        );
        s.base.mtimeMs = entry.mtime_ms;
        s.base.size = entry.size;
        dropDraft(id, s.path);
        if (sessionRef.current?.base === s.base) {
          editor.current?.markSaved(snap);
          setDiskNotice(null);
        }
      } catch (err) {
        const code = codeOf(err);
        if (code === 'conflict') setDiskNotice('conflict');
        else if (code === 'not_found') setDiskNotice('deleted');
        else setEditError(t('dock.explorer.edit.saveFailed', { reason: messageOf(err) }));
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    [client, id, t],
  );

  /** Replace the editor's text with what is on disk now. */
  const reloadFromDisk = useCallback(
    async (s: EditSession) => {
      if (!client) return;
      try {
        const data = await client.fsRead(s.path, { offset: 0, limit: EDIT_MAX_BYTES });
        if (sessionRef.current?.base !== s.base) return;
        if (data.status !== 'ok' || data.next_offset !== null) {
          setEditError(t('dock.explorer.edit.notText'));
          return;
        }
        s.base.mtimeMs = data.mtime_ms;
        s.base.size = data.size;
        s.base.eol = detectEol(data.content);
        editor.current?.replace(data.content);
        dropDraft(id, s.path);
        setDiskNotice(null);
      } catch (err) {
        if (codeOf(err) === 'not_found') setDiskNotice('deleted');
        else setEditError(t('dock.explorer.edit.openFailed', { reason: messageOf(err) }));
      }
    },
    [client, id, t],
  );

  /** Somebody else may have changed the file: an unedited buffer follows the
   *  disk quietly, an edited one is never touched — the person decides. */
  const checkDisk = useCallback(
    async (s: EditSession) => {
      if (!client) return;
      try {
        const now = await client.fsStat(s.path);
        if (sessionRef.current?.base !== s.base || savingRef.current) return;
        // Our own save, echoed back by the watcher.
        if (now.mtime_ms === s.base.mtimeMs && now.size === s.base.size) return;
        if (editor.current?.isDirty() === true) setDiskNotice('changed');
        else void reloadFromDisk(s);
      } catch (err) {
        if (sessionRef.current?.base === s.base && codeOf(err) === 'not_found') setDiskNotice('deleted');
      }
    },
    [client, reloadFromDisk],
  );

  useEffect(() => {
    if (cache === null) return;
    return cache.onInvalidate((notice) => {
      const s = sessionRef.current;
      if (s === null || savingRef.current || !shouldReloadPreview(notice, s.path)) return;
      void checkDisk(s);
    });
  }, [cache, checkDisk]);

  // A rename in the tree carries the open editor along; a delete means its
  // text has nowhere to go.
  useEffect(
    () =>
      onDraftPathsChanged((change) => {
        if (change.workspaceId !== id) return;
        const s = sessionRef.current;
        if (s === null) return;
        if (change.type === 'moved') {
          const next = remapPath(s.path, change.from, change.to);
          if (next === null) return;
          const moved = { ...s, path: next };
          sessionRef.current = moved;
          setSession(moved);
        } else if (isSameOrUnder(s.path, change.path)) {
          s.base.discard = true;
        }
      }),
    [id],
  );

  // Reopening a file with a kept draft, or one just created from the tree,
  // goes straight into the editor.
  useEffect(() => {
    if (path === null || preview === null || preview.path !== path || session !== null || !canWrite) return;
    if (autoFor.current === path) return;
    autoFor.current = path;
    if (getDraft(id, path) !== null || takeEditRequest(id, path)) void startEdit(path);
  }, [path, preview, session, canWrite, id, startEdit]);

  const exitEdit = useCallback(() => {
    const s = sessionRef.current;
    if (s === null) return;
    if (editor.current?.isDirty() === true && !armDiscard) {
      setArmDiscard(true);
      return;
    }
    s.base.discard = true;
    sessionRef.current = null;
    setSession(null);
    setDirty(false);
    setDiskNotice(null);
    setEditError(null);
    setArmDiscard(false);
    void load(s.path, RELOAD_MAX);
  }, [armDiscard, load]);

  const overwrite = useCallback(async () => {
    const s = sessionRef.current;
    if (!client || s === null) return;
    if (diskNotice === 'deleted') {
      try {
        await client.fsCreate(s.path, 'file');
      } catch (err) {
        if (codeOf(err) !== 'exists') {
          setEditError(t('dock.explorer.edit.saveFailed', { reason: messageOf(err) }));
          return;
        }
      }
    }
    await save(true);
  }, [client, diskNotice, save, t]);

  /* ---------------- highlighting ---------------- */
  const kind = path === null ? 'text' : previewKindOf(path, preview?.mime ?? '');
  const language = path === null ? null : (kind === 'markdown' ? 'markdown' : languageOfPath(path));
  const content = preview?.status === 'ok' ? preview.content : '';
  const showRendered = kind === 'markdown' && rendered;
  const highlightKey = `${language ?? ''}\0${content.length}\0${content.slice(-64)}`;

  useEffect(() => {
    if (language === null || showRendered || content === '' || content.length > HIGHLIGHT_MAX_CHARS) {
      setHighlighted(null);
      return;
    }
    let live = true;
    void highlightToReact(content, language).then((nodes) => {
      if (live && nodes !== null) setHighlighted({ key: highlightKey, nodes });
    });
    return () => {
      live = false;
    };
  }, [content, language, showRendered, highlightKey]);

  const lineNumbers = useMemo(() => {
    const n = countShownLines(content);
    let out = '1';
    for (let i = 2; i <= n; i += 1) out += `\n${i}`;
    return out;
  }, [content]);

  /* ---------------- drawing ---------------- */
  if (path === null) {
    return (
      <div className="dock-placeholder">
        <EmptyState icon={<FileText size={18} />} title={t('dock.placeholder.viewer.explorer')} />
      </div>
    );
  }

  const name = path.slice(path.lastIndexOf('/') + 1);
  // The way back from a preview to the placeholder: the file preview, like the
  // diff, had no other way to clear its selection, so a person who opened one
  // file was stuck on it (the single-column "Back" only returns to the list).
  const closePreview = () => {
    // Closes the active tab; the next one takes its place.
    setSelectedFile(id, null);
    if (columns === 'single' && tabCount <= 1) setDockPane('navigator');
  };
  const header = (extra?: ReactNode, meta?: ReactNode) => (
    <div className="dock-view-head">
      <span className="dock-view-title" title={path}>
        {name}
        <span className="dock-view-path">{path}</span>
      </span>
      {meta !== undefined && meta !== null ? <span className="dock-view-head-meta">{meta}</span> : null}
      <span className="dock-view-actions">
        {extra}
        <Tip label={t('dock.explorer.view.reload')}>
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-compact"
            aria-label={t('dock.explorer.view.reload')}
            onClick={() => void load(path, Math.min(RELOAD_MAX, Math.max(PREVIEW_CHUNK, readRef.current)))}
          >
            <RefreshCw size={13} />
          </button>
        </Tip>
        <Tip label={t('dock.explorer.view.close')}>
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-compact"
            aria-label={t('dock.explorer.view.close')}
            onClick={closePreview}
          >
            <X size={13} />
          </button>
        </Tip>
      </span>
    </div>
  );

  /* ---------------- the editor ---------------- */
  if (session !== null && session.path === path) {
    const s = session;
    const editHead = (
      <div className="dock-view-head">
        <span className="dock-view-title" title={path}>
          {dirty ? (
            <span className="dock-dirty" aria-label={t('dock.explorer.edit.unsaved')} title={t('dock.explorer.edit.unsaved')}>
              ●
            </span>
          ) : null}
          {name}
          <span className="dock-view-path">{path}</span>
        </span>
        <span className="dock-view-actions">
          <Tip label={t('dock.explorer.edit.saveHint')}>
            <button
              type="button"
              className="btn btn-primary btn-compact"
              disabled={!dirty || saving}
              onClick={() => void save()}
            >
              <Save size={13} />
              <span>{saving ? t('dock.explorer.edit.saving') : t('dock.explorer.edit.save')}</span>
            </button>
          </Tip>
          <button
            type="button"
            className={armDiscard ? 'btn btn-destructive btn-compact' : 'btn btn-ghost btn-compact'}
            disabled={saving}
            onClick={exitEdit}
            onBlur={() => setArmDiscard(false)}
          >
            {armDiscard ? t('dock.explorer.edit.discardConfirm') : t('dock.explorer.edit.done')}
          </button>
        </span>
      </div>
    );
    return (
      <div className="dock-view">
        {editHead}
        <div className="dock-view-meta">
          {t('dock.explorer.edit.mode')} · {EOL_LABEL[s.base.eol]} · utf-8
        </div>
        {diskNotice !== null ? (
          <div className="dock-view-banner" role="alert">
            <span>
              {diskNotice === 'deleted'
                ? t('dock.explorer.edit.deleted')
                : diskNotice === 'conflict'
                  ? t('dock.explorer.edit.conflict')
                  : t('dock.explorer.edit.changed')}
            </span>
            <span className="dock-view-actions">
              {diskNotice !== 'deleted' ? (
                <button type="button" className="btn btn-compact" onClick={() => void reloadFromDisk(s)}>
                  {t('dock.explorer.edit.reloadDisk')}
                </button>
              ) : null}
              <button type="button" className="btn btn-compact" disabled={saving} onClick={() => void overwrite()}>
                {diskNotice === 'deleted' ? t('dock.explorer.edit.recreate') : t('dock.explorer.edit.overwrite')}
              </button>
            </span>
          </div>
        ) : null}
        {editError !== null ? (
          <div className="dock-view-banner is-error" role="alert">
            {editError}
          </div>
        ) : null}
        <div className="dock-view-body dock-editor-wrap">
          <ExplorerEditor
            key={s.nonce}
            ref={editor}
            path={s.path}
            initial={s.initial}
            baseline={s.baseline}
            ariaLabel={t('dock.explorer.edit.label', { name })}
            onDirtyChange={setDirty}
            onSave={() => void save()}
            onDispose={(text, wasDirty) => {
              // The session as it is now (a rename may have moved it).
              keepDraft(sessionRef.current?.base === s.base ? sessionRef.current : s, text, wasDirty);
              setDraftTick((x) => x + 1);
            }}
          />
        </div>
      </div>
    );
  }

  if (error !== null && preview === null && image === null) {
    return (
      <div className="dock-view">
        {header()}
        <div className="dock-view-body">
          <EmptyState
            icon={<FileQuestion size={18} />}
            title={t('dock.explorer.view.failed')}
            hint={error}
          />
        </div>
      </div>
    );
  }

  if (image !== null) {
    return (
      <div className="dock-view">
        {header()}
        <div className="dock-view-meta">
          {image.mime} · {formatBytes(image.size)}
        </div>
        <div className="dock-view-body dock-image">
          <img src={image.url} alt={t('dock.explorer.view.imageAlt', { name })} decoding="async" />
        </div>
      </div>
    );
  }

  if (preview === null) {
    return (
      <div className="dock-view">
        {header()}
        <div className="dock-view-body">
          <div className="dock-view-note" aria-live="polite">
            {loading ? t('dock.explorer.view.loading') : null}
          </div>
        </div>
      </div>
    );
  }

  if (preview.status !== 'ok') {
    const rows: Array<[string, string]> = [
      [t('dock.explorer.view.size'), formatBytes(info?.size ?? preview.size)],
      [t('dock.explorer.view.type'), preview.mime || '—'],
    ];
    if (info !== null && info.mtime_ms > 0) {
      rows.push([t('dock.explorer.view.modified'), new Date(info.mtime_ms).toLocaleString()]);
    }
    return (
      <div className="dock-view">
        {header()}
        <div className="dock-view-body">
          <EmptyState
            icon={<FileQuestion size={18} />}
            title={t('dock.explorer.view.noText')}
            hint={preview.status === 'binary' ? t('dock.explorer.view.binary') : t('dock.explorer.view.nonUtf8')}
          />
          <dl className="dock-fileinfo">
            {rows.map(([k, v]) => (
              <div key={k} className="dock-fileinfo-row">
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    );
  }

  const lines = lineSummary(preview);
  const truncated = isTruncated(preview);
  const toggle =
    kind === 'markdown' ? (
      <span className="dock-seg" role="group" aria-label={t('dock.explorer.view.mdMode')}>
        <button
          type="button"
          className={`dock-seg-btn${rendered ? ' is-active' : ''}`}
          aria-pressed={rendered}
          onClick={() => setRendered(true)}
        >
          {t('dock.explorer.view.rendered')}
        </button>
        <button
          type="button"
          className={`dock-seg-btn${rendered ? '' : ' is-active'}`}
          aria-pressed={!rendered}
          onClick={() => setRendered(false)}
        >
          {t('dock.explorer.view.source')}
        </button>
      </span>
    ) : null;

  const editable = editability(preview, canWrite);
  const editButton =
    editable === 'no-capability' ? null : (
      <Tip
        label={
          editable === 'too-large'
            ? t('dock.explorer.edit.tooLarge', { max: formatBytes(EDIT_MAX_BYTES) })
            : getDraft(id, path) !== null
              ? t('dock.explorer.edit.resume')
              : t('dock.explorer.edit.start')
        }
      >
        <button
          type="button"
          className="btn btn-ghost btn-icon btn-compact"
          aria-label={t('dock.explorer.edit.start')}
          disabled={editable !== 'ok' || opening}
          onClick={() => void startEdit(path)}
        >
          <Pencil size={13} />
        </button>
      </Tip>
    );

  // The size / lines / encoding summary lives in the title row, in the blank
  // space after the file name, instead of costing a row of its own.
  const metaText = [
    formatBytes(preview.size),
    content === ''
      ? t('dock.explorer.view.empty')
      : lines.total !== null
        ? t('dock.explorer.view.lines', { n: lines.total })
        : lines.atLeast
          ? t('dock.explorer.view.linesFirst', { n: lines.shown })
          : t('dock.explorer.view.lines', { n: lines.shown }),
    ...(preview.encoding !== '' ? [preview.encoding] : []),
  ].join(' · ');

  return (
    <div className="dock-view">
      {header(
        <>
          {toggle}
          {editButton}
        </>,
        metaText,
      )}
      {editError !== null ? (
        <div className="dock-view-banner is-error" role="alert">
          {editError}
        </div>
      ) : null}
      {error !== null ? (
        <div className="dock-view-banner is-error" role="alert">
          {t('dock.explorer.view.failed')}: {error}
        </div>
      ) : null}
      <div className="dock-view-body" data-scroll-keep="">
        {content === '' ? (
          <div className="dock-view-note">{t('dock.explorer.view.empty')}</div>
        ) : showRendered ? (
          <div className="dock-markdown">
            <Markdown text={content} />
          </div>
        ) : (
          <div className="dock-code">
            <pre className="dock-code-gutter" aria-hidden="true">
              {lineNumbers}
            </pre>
            <pre className="dock-code-body" tabIndex={0} aria-label={t('dock.explorer.view.codeLabel', { name })}>
              <code className="hljs">
                {highlighted !== null && highlighted.key === highlightKey ? highlighted.nodes : content}
              </code>
            </pre>
          </div>
        )}
        {truncated ? (
          <div className="dock-view-banner" role="status">
            <span>
              {t('dock.explorer.view.truncated', {
                read: formatBytes(preview.bytesRead),
                size: formatBytes(preview.size),
              })}
            </span>
            <button type="button" className="btn btn-compact" disabled={more} onClick={() => void loadMore()}>
              {more ? t('dock.explorer.view.loading') : t('dock.explorer.view.more')}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
