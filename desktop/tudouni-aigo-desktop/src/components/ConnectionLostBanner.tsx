import { useState } from 'react';
import { RefreshCw, TriangleAlert } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { activeRuntime, remoteConnectionOf, useApp } from '@/state/store';
import { lastStopReason } from '@/state/entries';
import { useT } from '@/i18n/useT';

/**
 * "The link to the remote host is gone", drawn over the conversation it broke.
 *
 * A dropped SSH session does not set `SessionRuntime.problem` (that field is for
 * a child that would not *start*, and it swaps the whole column for
 * `SessionProblem`). The transcript is still worth reading, so this is a strip
 * above it rather than a replacement, and it carries the one act that helps:
 * reconnect into the same conversation.
 *
 * The caller hides it while `SessionProblem` is the column's occupant, so a
 * session that both failed to start and has a failed connection phase does not
 * get two panels saying the same thing.
 */
export function ConnectionLostBanner() {
  const t = useT();
  const key = useApp((s) => s.activeKey);
  const remoteId = useApp((s) => activeRuntime(s)?.remoteWorkspaceId ?? null);
  const phase = useApp((s) => activeRuntime(s)?.connection.phase ?? null);
  const reason = useApp((s) => activeRuntime(s)?.connection.problem ?? null);
  // A turn that was running when the child went away is settled with
  // `runtime_exited`; that is the only honest signal that work was cut off.
  const cutOff = useApp((s) => {
    const rt = activeRuntime(s);
    return rt !== null && lastStopReason(rt.entries) === 'runtime_exited';
  });
  const label = useApp((s) => s.remoteWorkspaces.find((entry) => entry.id === remoteId)?.label ?? null);
  const remote = useApp(useShallow((s) => remoteConnectionOf(s, s.activeKey)));
  const reconnectRemoteSession = useApp((s) => s.reconnectRemoteSession);
  // Which key a reconnect was started for, rather than a bare flag: the banner
  // outlives a switch to another session, and a flag would leave its button
  // disabled there.
  const [busyKey, setBusyKey] = useState<string | null>(null);

  if (key === null || remoteId === null) return null;
  if (phase !== 'interrupted' && phase !== 'failed') return null;

  const where = (label !== null && label.trim() !== '' ? label : null) ?? (remote !== null ? `${remote.user}@${remote.host}` : remoteId);
  const busy = busyKey === key;

  return (
    <div className="conn-lost" role="alert">
      <div className="conn-lost-head">
        <TriangleAlert size={14} />
        <span className="conn-lost-title">{t('conn.lost.title', { where })}</span>
        <button
          type="button"
          className="btn btn-secondary btn-compact conn-lost-action"
          disabled={busy}
          onClick={() => {
            setBusyKey(key);
            void reconnectRemoteSession(key).finally(() => setBusyKey((cur) => (cur === key ? null : cur)));
          }}
        >
          <RefreshCw size={11} />
          <span>{t('conn.lost.reconnect')}</span>
        </button>
      </div>
      {reason !== null && reason !== '' ? <div className="conn-lost-reason mono">{reason}</div> : null}
      {cutOff ? <div className="conn-lost-note">{t('conn.lost.turnInterrupted')}</div> : null}
    </div>
  );
}
