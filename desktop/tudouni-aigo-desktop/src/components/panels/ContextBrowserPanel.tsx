import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Pin, RefreshCw } from 'lucide-react';
import { useApp, useSessionField } from '@/state/store';
import { useT } from '@/i18n/useT';
import type { TKey, Translate } from '@/i18n';
import { EmptyState } from '@/components/ui/kit';
import { ContextBlock, partLabel, partTone } from '@/components/stream/InBlock';
import { formatPercent, formatTokens } from '@/utils/format';
import type { ContextRowWire, UiContextItemMsg, UiContextItemsMsg } from '@/protocol/types';
import {
  CONTEXT_BROWSER_MIN_PROTOCOL,
  diffChanged,
  lineDiff,
  partTotals,
  viewRows,
  type RowOrder,
} from '@/state/contextBrowser';
import { PanelBody, PanelShell } from './PanelShell';

/**
 * The context panel, expanded.
 *
 * Three sections on one page. **Overview** is the same block the small panel
 * draws (breakdown, timeline, estimator error), at full width. **Request** is
 * the request row by row (`context_inspect`), in payload order or largest
 * first, narrowed by part, with each row's body fetched when it is opened —
 * the body as the request sends it, at its current level. **Note** is the
 * trailing note's last change as a line diff: the part of the request that
 * moves every round (skills, tasks, goal, jobs).
 *
 * Read-only on purpose: nothing here pins, evicts or degrades. Those change
 * the next request and the prompt cache, and they are a later decision.
 */
export function ContextBrowserPanel() {
  const t = useT();
  const protocol = useSessionField((rt) => rt.session?.protocol ?? 0, 0);
  const contextMsg = useSessionField((rt) => rt.contextMsg, null);
  const listing = useSessionField((rt) => rt.contextItems, null);
  const bodies = useSessionField((rt) => rt.contextItemBodies, NO_BODIES);
  const refreshContext = useApp((s) => s.refreshContext);
  const requestContextItems = useApp((s) => s.requestContextItems);
  const readContextItem = useApp((s) => s.readContextItem);
  const enterContextView = useApp((s) => s.enterContextView);
  const leaveContextView = useApp((s) => s.leaveContextView);
  const supported = protocol >= CONTEXT_BROWSER_MIN_PROTOCOL;
  const [tab, setTab] = useState<CtxbTab>('overview');

  // Same rule as the small panel: while this is on screen a `ui(context)`
  // reply refreshes it instead of dropping a block into the transcript.
  useEffect(() => {
    enterContextView();
    return leaveContextView;
  }, [enterContextView, leaveContextView]);

  const refresh = () => {
    refreshContext();
    if (supported) requestContextItems();
  };
  useEffect(refresh, [supported]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <PanelShell
      title={t('panel.ctxb.title')}
      note={t('panel.ctxb.note')}
      actions={
        <button type="button" className="btn btn-ghost btn-compact" onClick={refresh}>
          <RefreshCw size={13} />
          <span>{t('panel.ctxb.refresh')}</span>
        </button>
      }
    >
      <PanelBody>
        {/* One section at a time: the request listing alone can run to hundreds
            of rows, and stacking all three meant scrolling past it to reach the
            note. Inactive sections stay mounted (hidden) so the request's
            filter, order and open rows survive a tab switch. */}
        <div className="ctxb-nav tk-chips" role="tablist" aria-label={t('panel.ctxb.sections')}>
          {CTXB_TABS.map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              id={`ctxb-tab-${key}`}
              aria-controls={`ctxb-pane-${key}`}
              aria-selected={tab === key}
              className={`tk-chip${tab === key ? ' is-on' : ''}`}
              onClick={() => setTab(key)}
            >
              {t(TAB_LABEL[key])}
              {key === 'request' && listing !== null && !listing.problem ? (
                <span className="tk-chip-count">{listing.rows?.length ?? 0}</span>
              ) : null}
            </button>
          ))}
        </div>

        <div role="tabpanel" id="ctxb-pane-overview" aria-labelledby="ctxb-tab-overview" hidden={tab !== 'overview'}>
          <section className="ctxb-section">
            <h3 className="ctxb-h">{t('panel.ctxb.overview')}</h3>
            {contextMsg === null ? <EmptyState compact title={t('common.loading')} /> : <ContextBlock p={contextMsg} />}
          </section>
        </div>

        {supported ? (
          <>
            <div role="tabpanel" id="ctxb-pane-request" aria-labelledby="ctxb-tab-request" hidden={tab !== 'request'}>
              <RequestSection listing={listing} bodies={bodies} onOpen={readContextItem} />
            </div>
            <div role="tabpanel" id="ctxb-pane-note" aria-labelledby="ctxb-tab-note" hidden={tab !== 'note'}>
              <NoteSection listing={listing} />
            </div>
          </>
        ) : tab !== 'overview' ? (
          <EmptyState compact title={t('panel.ctxb.oldRuntime', { n: CONTEXT_BROWSER_MIN_PROTOCOL })} />
        ) : null}
      </PanelBody>
    </PanelShell>
  );
}

const NO_BODIES: Record<string, UiContextItemMsg> = {};

type CtxbTab = 'overview' | 'request' | 'note';
const CTXB_TABS: readonly CtxbTab[] = ['overview', 'request', 'note'];
const TAB_LABEL: Record<CtxbTab, TKey> = {
  overview: 'panel.ctxb.overview',
  request: 'panel.ctxb.tabRequest',
  note: 'panel.ctxb.tabNote',
};

function RequestSection({
  listing,
  bodies,
  onOpen,
}: {
  listing: UiContextItemsMsg | null;
  bodies: Record<string, UiContextItemMsg>;
  onOpen: (rowId: string) => void;
}) {
  const t = useT();
  const [order, setOrder] = useState<RowOrder>('payload');
  const [part, setPart] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const rows = listing?.rows ?? NO_ROWS;
  const totals = useMemo(() => partTotals(rows), [rows]);
  const shown = useMemo(() => viewRows(rows, order, part), [rows, order, part]);
  const total = listing?.estimated_tokens ?? null;
  const window = listing?.window ?? null;

  // A new listing invalidates the open set (row ids are positions).
  useEffect(() => setOpen({}), [listing]);

  return (
    <section className="ctxb-section">
      <div className="ctxb-section-head">
        <h3 className="ctxb-h">{t('panel.ctxb.request', { n: rows.length })}</h3>
        {total !== null ? (
          <span className="caption muted mono">
            {formatTokens(total)}
            {window !== null && window > 0 ? ` · ${formatPercent(total / window)}` : ''}
          </span>
        ) : null}
      </div>

      {listing === null ? (
        <EmptyState compact title={t('common.loading')} />
      ) : listing.problem ? (
        <EmptyState compact title={listing.problem} />
      ) : (
        <>
          <div className="ctxb-toolbar">
            <div className="tk-chips" role="tablist" aria-label={t('panel.ctxb.filter')}>
              <button
                type="button"
                role="tab"
                aria-selected={part === null}
                className={`tk-chip${part === null ? ' is-on' : ''}`}
                onClick={() => setPart(null)}
              >
                {t('panel.ctxb.all')}
                <span className="tk-chip-count">{rows.length}</span>
              </button>
              {totals.map((entry) => (
                <button
                  key={entry.key}
                  type="button"
                  role="tab"
                  aria-selected={part === entry.key}
                  className={`tk-chip${part === entry.key ? ' is-on' : ''}`}
                  onClick={() => setPart(entry.key)}
                >
                  <i className="ctx-dot" style={{ background: partTone(entry.key) }} aria-hidden />
                  {partLabel(entry.key, t)}
                  <span className="tk-chip-count">{entry.count}</span>
                </button>
              ))}
            </div>
            <span className="grow" />
            <div className="tk-chips" role="tablist" aria-label={t('panel.ctxb.order')}>
              {(['payload', 'size'] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={order === key}
                  className={`tk-chip${order === key ? ' is-on' : ''}`}
                  onClick={() => setOrder(key)}
                >
                  {t(key === 'payload' ? 'panel.ctxb.orderPayload' : 'panel.ctxb.orderSize')}
                </button>
              ))}
            </div>
          </div>

          <ul className="ctxb-rows">
            {shown.map((row) => {
              const isOpen = open[row.row_id] === true;
              return (
                <li key={row.row_id} className={`ctxb-row${isOpen ? ' is-open' : ''}`}>
                  <button
                    type="button"
                    className="ctxb-row-head"
                    aria-expanded={isOpen}
                    onClick={() => {
                      setOpen((current) => ({ ...current, [row.row_id]: !isOpen }));
                      if (!isOpen) onOpen(row.row_id);
                    }}
                  >
                    <ChevronRight size={12} className="ctxb-chev" aria-hidden />
                    <i className="ctx-dot" style={{ background: partTone(row.part) }} aria-hidden />
                    <span className="ctxb-role mono">{roleLabel(row, t)}</span>
                    <span className="ctxb-preview">{row.preview || '—'}</span>
                    {row.pinned ? <Pin size={11} className="muted" aria-label={t('panel.ctxb.pinned')} /> : null}
                    {row.level ? <span className="ctxb-level mono">{row.level}</span> : null}
                    <span className="ctxb-tok mono">{formatTokens(row.tokens)}</span>
                    <span className="ctxb-pct mono">
                      {total !== null && total > 0 ? formatPercent(row.tokens / total, 1) : ''}
                    </span>
                  </button>
                  {isOpen ? <RowBody row={row} body={bodies[row.row_id]} /> : null}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

const NO_ROWS: ContextRowWire[] = [];

const ROLE_LABEL: Record<string, TKey> = {
  system: 'panel.ctxb.role.system',
  user: 'panel.ctxb.role.user',
  assistant: 'panel.ctxb.role.assistant',
  tool: 'panel.ctxb.role.tool',
  artifact: 'panel.ctxb.role.artifact',
  tools: 'panel.ctxb.role.tools',
};

/** A tool row is named by the tool that produced it; an unknown role is drawn
 *  as itself rather than hidden. */
function roleLabel(row: ContextRowWire, t: Translate): string {
  if (row.role === 'tool' && row.source) return row.source.split(' ')[0];
  const label = ROLE_LABEL[row.role];
  return label === undefined ? row.role : t(label);
}

function RowBody({ row, body }: { row: ContextRowWire; body: UiContextItemMsg | undefined }) {
  const t = useT();
  return (
    <div className="ctxb-body">
      {row.artifact_id ? (
        <div className="caption muted mono ctxb-facts">
          {[row.artifact_id, row.artifact_type, row.source, row.level, row.chars !== undefined ? `${row.chars} chars` : '']
            .filter((part) => part)
            .join(' · ')}
        </div>
      ) : null}
      {body === undefined ? (
        <div className="caption muted">{t('common.loading')}</div>
      ) : body.problem ? (
        <div className="caption" style={{ color: 'var(--warning-text)' }}>{body.problem}</div>
      ) : (
        <>
          {body.truncated ? (
            <div className="caption" style={{ color: 'var(--warning-text)' }}>
              {t('panel.ctxb.truncated', { chars: body.chars ?? 0 })}
            </div>
          ) : null}
          <pre className="file-view mono ctxb-pre">{body.body ?? ''}</pre>
        </>
      )}
    </div>
  );
}

function NoteSection({ listing }: { listing: UiContextItemsMsg | null }) {
  const t = useT();
  const before = listing?.note_before ?? '';
  const after = listing?.note_after ?? '';
  const lines = useMemo(() => lineDiff(before, after), [before, after]);
  if (listing === null || listing.problem) return null;

  return (
    <section className="ctxb-section">
      <h3 className="ctxb-h">{t('panel.ctxb.noteDiff')}</h3>
      {after === '' && before === '' ? (
        <EmptyState compact title={t('panel.ctxb.noNote')} />
      ) : !diffChanged(lines) ? (
        <EmptyState compact title={t('panel.ctxb.noteUnchanged')} />
      ) : (
        <pre className="file-view mono ctxb-diff">
          {lines.map((line, index) => (
            <span key={index} className={`ctxb-diff-line is-${line.op}`}>
              {line.op === 'add' ? '+ ' : line.op === 'del' ? '− ' : '  '}
              {line.text}
              {'\n'}
            </span>
          ))}
        </pre>
      )}
    </section>
  );
}
