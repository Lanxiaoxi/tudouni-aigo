import { useMemo, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Eye, LoaderCircle, Pencil, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { useApp } from '@/state/store';
import { useT } from '@/i18n/useT';
import type { TKey } from '@/i18n';
import { SwitchRow } from '@/components/ui/SwitchRow';
import { Tip } from '@/components/ui/kit';
import { formatBytes, formatRelative, formatTokensCompact, sessionDisplayName } from '@/utils/format';
import type { VmSessionListItem } from '@/runtime/adapt';
import type { TrackDetail, TrackSessionFile, TrackSummary } from '@/protocol/types';
import { buildHistoryRows, type HistoryRow } from '@/track/model';
import { deleteTrackFile, type TrackFileClient } from '@/track/files';
import { planBatch, summarizeBatch, summarizeSession } from '@/track/summarize';
import { describeTrackFailure } from './useTracks';

/** The status cell's words. Literal keys, so a rename is a type error here. */
const STATE_KEY: Record<HistoryRow['shown'], TKey> = {
  none: 'track.history.state.none',
  fresh: 'track.history.state.fresh',
  stale: 'track.history.state.stale',
  edited: 'track.history.state.edited',
  not_injected: 'track.history.state.not_injected',
  off: 'track.history.state.off',
};

/** A `problem` code from the runtime to its sentence; an unknown code (a newer
 *  runtime) is shown as it came. */
const PROBLEM_KEY: Record<string, TKey> = {
  bad_name: 'track.history.problem.bad_name',
  too_large: 'track.history.problem.too_large',
  orphan: 'track.history.problem.orphan',
  unreadable: 'track.history.problem.unreadable',
  too_many: 'track.history.problem.too_many',
};

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * The Track view's third column: **session history** (protocol 27,
 * docs/design/track-contract-3.md section 7).
 *
 * One row per member session with the state of its handoff summary, and the
 * summaries whose session has left the Track listed apart (view and delete only:
 * the runtime never injects them). Nothing here is optimistic. The switch and the
 * generate button send `track_action` and the row redraws from the detail the
 * answer carries; viewing, editing and deleting are ordinary `fs_*` file acts on
 * `sessions/<id>.md`, which is why an edit simply turns the row into "edited"
 * the next time the detail is read.
 */
export function TrackHistory({
  summary,
  detail,
  members,
  histAvail,
  canFiles,
  client,
  selected,
  onView,
  onEdit,
  onWritten,
  onDeleted,
}: {
  summary: TrackSummary;
  detail: TrackDetail | undefined;
  members: readonly VmSessionListItem[];
  /** `ok` when a live protocol-27 runtime can carry the verbs. */
  histAvail: 'ok' | 'old' | 'offline';
  /** Whether the workspace host can write files (delete). */
  canFiles: boolean;
  client: TrackFileClient | undefined;
  selected: string | null;
  /** Open a summary read-only. */
  onView: (rel: string) => void;
  /** Open a summary in the editor. */
  onEdit: (rel: string) => void;
  /** A summary was (re)written: the open pane must reload. */
  onWritten: (rel: string) => void;
  /** A summary file is gone. */
  onDeleted: (rel: string) => void;
}) {
  const t = useT();
  const [busySwitch, setBusySwitch] = useState(false);
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const [note, setNote] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [confirmFor, setConfirmFor] = useState<string | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const [batching, setBatching] = useState(false);

  const trackId = summary.id;
  const archived = summary.status === 'archived';
  const canAct = histAvail === 'ok' && !archived;
  const injecting = summary.history_injection;

  const { rows, orphans } = useMemo(
    () =>
      buildHistoryRows(
        members.map((row) => ({
          id: row.id,
          title: sessionDisplayName(row, ''),
          modifiedAt: row.modifiedAt,
        })),
        detail?.session_files ?? [],
        injecting,
      ),
    [members, detail, injecting],
  );

  function markPending(sessionId: string, on: boolean) {
    setPending((current) => {
      const next = new Set(current);
      if (on) next.add(sessionId);
      else next.delete(sessionId);
      return next;
    });
  }

  async function toggle(next: boolean) {
    if (busySwitch || !canAct) return;
    setBusySwitch(true);
    setNote(null);
    const result = await useApp
      .getState()
      .trackAction(next ? 'enable_history' : 'disable_history', { trackId });
    setBusySwitch(false);
    if (!result.ok) setNote({ tone: 'error', text: describeTrackFailure(t, result) });
  }

  async function generate(sessionId: string, force: boolean) {
    if (pending.has(sessionId)) return;
    markPending(sessionId, true);
    setNote(null);
    const outcome = await summarizeSession(
      (action, args) => useApp.getState().trackAction(action, args),
      trackId,
      sessionId,
      force,
    );
    markPending(sessionId, false);
    switch (outcome.kind) {
      case 'ok': {
        setNote({ tone: 'info', text: t('track.history.saved') });
        onWritten(`sessions/${sessionId}.md`);
        break;
      }
      case 'edited':
        // Ask; only a yes comes back here with `force`.
        setConfirmFor(sessionId);
        break;
      case 'busy':
        // Said once and not retried: the runtime refused on purpose.
        setNote({ tone: 'error', text: t('track.history.busy') });
        break;
      default:
        setNote({ tone: 'error', text: describeTrackFailure(t, outcome.result) });
    }
  }

  const plan = useMemo(() => planBatch(rows), [rows]);

  async function generateAll() {
    if (batching || !canAct || plan.due.length === 0) return;
    setBatching(true);
    setNote(null);
    const report = await summarizeBatch(
      (action, args) => useApp.getState().trackAction(action, args),
      trackId,
      plan.due,
      {
        onStart: (sessionId) => markPending(sessionId, true),
        onDone: (sessionId, outcome) => {
          markPending(sessionId, false);
          if (outcome.kind === 'ok') onWritten(`sessions/${sessionId}.md`);
        },
      },
    );
    setBatching(false);
    const skippedEdited = plan.skipped.filter((s) => s.why === 'edited').length + report.edited.length;
    const failed = report.failed.length;
    setNote({
      tone: failed > 0 || report.busy.length > 0 ? 'error' : 'info',
      text: t('track.history.batchDone', {
        written: report.written.length,
        fresh: plan.skipped.filter((s) => s.why === 'fresh').length,
        edited: skippedEdited,
        busy: report.busy.length,
        failed,
      }),
    });
  }

  async function remove(file: TrackSessionFile) {
    if (client === undefined || detail === undefined) return;
    setArmed(null);
    setNote(null);
    try {
      await deleteTrackFile(client, detail.root, file.path);
      onDeleted(file.path);
    } catch (err) {
      setNote({ tone: 'error', text: t('track.file.failed', { reason: messageOf(err) }) });
    }
  }

  const budget = detail?.history_budget;
  const pct = budget !== undefined && budget.limit > 0 ? Math.min(100, Math.round((budget.used / budget.limit) * 100)) : 0;

  const deleteButton = (file: TrackSessionFile) => (
    <Tip label={armed === file.path ? t('track.history.deleteConfirm') : t('track.history.delete')}>
      <button
        type="button"
        className={`lb-icon${armed === file.path ? ' is-armed' : ''}`}
        aria-label={armed === file.path ? t('track.history.deleteConfirm') : t('track.history.delete')}
        disabled={!canFiles || client === undefined}
        onMouseLeave={() => setArmed((a) => (a === file.path ? null : a))}
        onClick={() => {
          if (armed === file.path) void remove(file);
          else setArmed(file.path);
        }}
      >
        <Trash2 size={12} />
      </button>
    </Tip>
  );

  return (
    <div className="trk-tree trk-hist">
      <div className="trk-tree-head">
        <div>
          <span className="trk-card-title">{t('track.history.title')}</span>
          <span className="trk-faint"> · {t('track.history.hint')}</span>
        </div>
        {histAvail === 'ok' && rows.length > 0 ? (
          <Tip label={t('track.history.generateAllHint', { due: plan.due.length })}>
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              disabled={!canAct || batching || pending.size > 0 || plan.due.length === 0}
              onClick={() => void generateAll()}
            >
              {batching ? (
                <LoaderCircle size={12} className="sb-spinner" aria-hidden />
              ) : (
                <Sparkles size={12} aria-hidden />
              )}
              {batching ? t('track.history.generating') : t('track.history.generateAll', { due: plan.due.length })}
            </button>
          </Tip>
        ) : null}
      </div>

      {/* The switch is drawn only where the runtime has it (protocol 27+): below
          that the verbs do not exist and a dead control would be worse than none. */}
      {histAvail === 'ok' ? (
        <div className="trk-hist-switch">
          <SwitchRow
            label={t('track.history.inject')}
            hint={t('track.history.injectHint')}
            checked={injecting}
            disabled={!canAct || busySwitch}
            onChange={(next) => void toggle(next)}
          />
        </div>
      ) : null}

      {budget !== undefined && budget.limit > 0 ? (
        <div className={`trk-hist-budget${injecting ? '' : ' is-off'}`}>
          <div
            className={`trk-hist-bar${budget.over && injecting ? ' is-over' : ''}`}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={budget.limit}
            aria-valuenow={Math.min(budget.used, budget.limit)}
            aria-disabled={!injecting}
          >
            <span style={{ width: `${pct}%` }} />
          </div>
          <span className="trk-faint">
            {injecting
              ? t('track.history.budget', {
                  used: formatTokensCompact(budget.used),
                  limit: formatTokensCompact(budget.limit),
                })
              : t('track.history.budgetOff')}
          </span>
        </div>
      ) : null}

      {note !== null ? (
        <div
          className={`trk-banner${note.tone === 'error' ? ' is-warn' : ''}`}
          role={note.tone === 'error' ? 'alert' : 'status'}
        >
          {note.text}
        </div>
      ) : null}

      {rows.length === 0 ? (
        <div className="trk-faint trk-pad">{t('track.history.empty')}</div>
      ) : (
        <ul className="trk-hist-list">
          {rows.map((row) => {
            const running = pending.has(row.sessionId);
            const file = row.file;
            const rel = file?.path ?? '';
            const problem = file !== null && file.problem !== '' ? file.problem : '';
            const stateHint =
              problem !== ''
                ? t(PROBLEM_KEY[problem] ?? 'track.history.state.not_injected')
                : row.shown === 'off' && row.state !== 'none'
                  ? t(STATE_KEY[row.state])
                  : undefined;
            return (
              <li key={row.sessionId} className={`trk-hist-row${selected === rel && rel !== '' ? ' is-selected' : ''}`}>
                <span className="trk-hist-main">
                  <span className="trk-hist-title" title={row.sessionId}>
                    {row.title !== '' ? row.title : row.sessionId}
                  </span>
                  {row.activeAtMs > 0 ? (
                    <span className="trk-faint">{t('track.history.active', { when: formatRelative(row.activeAtMs) })}</span>
                  ) : null}
                </span>
                <span className={`trk-hist-state is-${row.shown}`} title={stateHint}>
                  {t(STATE_KEY[row.shown])}
                </span>
                <span className="trk-hist-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-compact"
                    disabled={!canAct || running}
                    onClick={() => void generate(row.sessionId, false)}
                  >
                    {running ? (
                      <LoaderCircle size={12} className="sb-spinner" aria-hidden />
                    ) : file !== null ? (
                      <RefreshCw size={12} aria-hidden />
                    ) : (
                      <Sparkles size={12} aria-hidden />
                    )}
                    {running
                      ? t('track.history.generating')
                      : file !== null
                        ? t('track.history.regenerate')
                        : t('track.history.generate')}
                  </button>
                  {file !== null ? (
                    <>
                      <Tip label={t('track.history.open')}>
                        <button
                          type="button"
                          className="lb-icon"
                          aria-label={t('track.history.open')}
                          disabled={client === undefined}
                          onClick={() => onEdit(rel)}
                        >
                          <Pencil size={12} />
                        </button>
                      </Tip>
                      {deleteButton(file)}
                    </>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {orphans.length > 0 ? (
        <div className="trk-hist-orphans">
          <div className="trk-hist-sub">
            {t('track.history.orphans')}
            <span className="trk-count">{orphans.length}</span>
          </div>
          <div className="trk-faint trk-hist-subhint">{t('track.history.orphansHint')}</div>
          <ul className="trk-hist-list">
            {orphans.map((file) => (
              <li key={file.path} className={`trk-hist-row${selected === file.path ? ' is-selected' : ''}`}>
                <span className="trk-hist-main">
                  <span className="trk-hist-title trk-mono" title={file.path}>
                    {file.path.replace(/^sessions\//, '')}
                  </span>
                  <span className="trk-faint">{formatBytes(file.size)}</span>
                </span>
                <span className="trk-hist-actions">
                  <Tip label={t('track.history.view')}>
                    <button
                      type="button"
                      className="lb-icon"
                      aria-label={t('track.history.view')}
                      disabled={client === undefined}
                      onClick={() => onView(file.path)}
                    >
                      <Eye size={12} />
                    </button>
                  </Tip>
                  {deleteButton(file)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {confirmFor !== null ? (
        <OverwriteDialog
          onCancel={() => setConfirmFor(null)}
          onConfirm={() => {
            const sessionId = confirmFor;
            setConfirmFor(null);
            void generate(sessionId, true);
          }}
        />
      ) : null}
    </div>
  );
}

/** "This summary was edited by hand": the question behind the runtime's `edited`.
 *  Yes sends the request again with `force: true`; anything else sends nothing. */
function OverwriteDialog({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  const t = useT();
  return (
    <DialogPrimitive.Root
      open
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="overlay-mask" />
        <DialogPrimitive.Content className="dialog">
          <div className="dialog-head">
            <div className="grow">
              <DialogPrimitive.Title className="dialog-title">{t('track.history.editedTitle')}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="dialog-desc">
                {t('track.history.editedBody')}
              </DialogPrimitive.Description>
            </div>
          </div>
          <div className="dialog-foot">
            <span className="grow" />
            <button type="button" className="btn btn-outline" onClick={onCancel}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn btn-destructive" onClick={onConfirm}>
              {t('track.history.editedConfirm')}
            </button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
