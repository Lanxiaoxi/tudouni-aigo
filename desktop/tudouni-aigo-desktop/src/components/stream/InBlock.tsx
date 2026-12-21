import { LoaderCircle, X } from 'lucide-react';
import { COMPACT_PENDING } from '@/state/entries';
import { useApp, useSessionField } from '@/state/store';
import {
  EMPTY_TIMELINE,
  lastDelta,
  type ContextTimeline,
  type TimelineFlag,
} from '@/state/contextTimeline';
import { useT } from '@/i18n/useT';
import type { TKey, Translate } from '@/i18n';
import { Badge, RiskTag } from '@/components/ui/kit';
import { formatDuration, formatPercent, formatTokens } from '@/utils/format';
import type { Entry } from '@/state/entries';
import type {
  ContextLedger,
  ContextPart,
  StatusGroup,
  ToolRow,
  UiCompactedMsg,
  UiContextMsg,
  UiFileReadMsg,
  UiStatusMsg,
  UiToolsMsg,
} from '@/protocol/types';
import { projectCompaction, projectTools } from '@/runtime/adapt';

/**
 * §5 large-text output: /status /tools /context /compact.
 *
 * The point is that these appear **as an in-stream block**, not as a modal or an
 * overlay: the conversation stays visible behind them. Closing one removes that
 * row from the stream and touches nothing else.
 *
 * Every value here is read straight off the message. Where a number is absent,
 * the row says "unknown" — it does not compute a substitute.
 */
export function InBlock({ entry }: { entry: Extract<Entry, { kind: 'block' }> }) {
  const t = useT();
  const removeBlock = useApp((s) => s.removeBlock);

  const title =
    entry.block === 'status'
      ? t('inblock.status.title')
      : entry.block === 'tools'
        ? t('inblock.tools.title')
        : entry.block === 'context'
          ? t('inblock.context.title')
          : entry.block === 'file'
            ? t('panel.files.title')
            : t('inblock.compact.title');

  return (
    <section className="inblock">
      <header className="inblock-head">
        <span className="ibh-title">{title}</span>
        <span className="mono muted">/{entry.block}</span>
        <button
          type="button"
          className="btn btn-ghost btn-icon btn-compact ibh-close"
          onClick={() => removeBlock(entry.id)}
          aria-label={t('panel.close')}
        >
          <X size={13} />
        </button>
      </header>

      <div className="inblock-body scroll-fade">
        {entry.block === 'status' ? <StatusBlock p={entry.payload as UiStatusMsg} /> : null}
        {entry.block === 'tools' ? <ToolsBlock p={entry.payload as UiToolsMsg} /> : null}
        {entry.block === 'context' ? <ContextBlock p={entry.payload as UiContextMsg} /> : null}
        {entry.block === 'compact' ? <CompactBlock p={entry.payload as UiCompactedMsg} /> : null}
        {entry.block === 'file' ? <FileBlock p={entry.payload as UiFileReadMsg} /> : null}
      </div>
    </section>
  );
}

/**
 * One file opened from the workspace browser.
 *
 * Two facts are stated rather than implied, and both are the difference between
 * a viewer and a liar:
 *
 *   - **the head is not the whole file.** `content` is the runtime's preview
 *     (`runtime.FileReadPreviewChars`); when `truncated` is set, the row says so
 *     *and* names the artifact holding the rest. Presenting 200 KB of a 2 MB file
 *     as the file is the one silent failure this layer can produce.
 *   - **the line count is the file's, not the preview's.** `total_lines` counts
 *     the whole body, so it stays useful even when the text below is cut.
 *
 * The text is drawn as plain monospace, not through the markdown renderer: this
 * is a file, and reformatting a `.go` file through the answer pipeline would
 * reflow code somebody is trying to read.
 */
function FileBlock({ p }: { p: UiFileReadMsg }) {
  const t = useT();
  const content = typeof p.content === 'string' ? p.content : '';
  const path = typeof p.path === 'string' ? p.path : '';

  return (
    <>
      <div className="row" style={{ gap: 'var(--space-2)', alignItems: 'baseline' }}>
        <span className="mono strong">{path === '' ? t('panel.files.root') : path}</span>
        <span className="caption muted">
          {t('panel.files.lines', { n: p.total_lines ?? 0 })}
        </span>
        {/* Bytes and characters are two numbers on purpose: a UTF-8 file of CJK
            text is three times the bytes of its characters, and "how long is
            this" asks the first while "how big is this" asks the second. */}
        <span className="caption muted mono">{p.bytes ?? 0} B</span>
      </div>

      {p.truncated ? (
        <div className="caption" style={{ color: 'var(--warning-text)' }}>
          {t('panel.files.truncated', { chars: p.chars ?? 0, id: p.artifact_id ?? '' })}
        </div>
      ) : null}

      <pre className="file-view mono scroll-fade">{content}</pre>
    </>
  );
}

/** `/status` is grouped — the screen spans four layers, and flattening it would
 *  eventually collide field names. Each group is rendered as its own table. */
function StatusBlock({ p }: { p: UiStatusMsg }) {
  const t = useT();
  const groups = p.status as StatusGroup | undefined;

  if (!groups) {
    return <div className="caption muted">{t('common.unknown')}</div>;
  }

  return (
    <>
      <GroupTable title="session" rows={flatten(groups.session)} />
      <GroupTable title="model" rows={flatten(groups.model)} />
      <GroupTable title="counters" rows={flatten(groups.counters)} />
      <GroupTable title="usage" rows={flatten(groups.usage)} />
      <GroupTable title="meta" rows={flatten(groups.meta)} />

      <dl className="kv">
        <dt>{t('inblock.tokens')}</dt>
        <dd className="mono">
          {p.last_prompt_tokens === null ? t('common.unknown') : formatTokens(p.last_prompt_tokens)}
        </dd>
        <dt>{t('inblock.window')}</dt>
        {/* Null means the catalogue does not name a window: report the amount,
            never a percentage. */}
        <dd className="mono">
          {p.context_tokens === null ? t('common.unknown') : formatTokens(p.context_tokens)}
        </dd>
      </dl>

      {groups.context === null ? (
        <div className="caption muted">{t('inblock.noContextLayer')}</div>
      ) : (
        <GroupTable title="context" rows={flatten(groups.context)} />
      )}
    </>
  );
}

function flatten(value: unknown, prefix = ''): Array<[string, string]> {
  if (value === null || value === undefined) return [[prefix || '—', '—']];
  if (typeof value !== 'object') return [[prefix || '—', String(value)]];
  const out: Array<[string, string]> = [];
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    const name = prefix === '' ? key : `${prefix}.${key}`;
    if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
      out.push(...flatten(item, name));
      continue;
    }
    if (Array.isArray(item)) {
      out.push([name, item.length === 0 ? '[]' : item.map((x) => String(x)).join(', ')]);
      continue;
    }
    out.push([name, item === null || item === undefined ? '—' : String(item)]);
  }
  return out;
}

function GroupTable({ title, rows }: { title: string; rows: Array<[string, string]> }) {
  if (rows.length === 0) return null;
  return (
    <>
      <div className="etb-label">{title}</div>
      <table className="table">
        <tbody>
          {rows.map(([key, value]) => (
            <tr key={key}>
              <td className="mono muted" style={{ width: 220 }}>
                {key}
              </td>
              <td className="mono">{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/** `/tools`: the runtime decides each row's `disposition`; this view does not
 *  know that "low is auto" by default. */
function ToolsBlock({ p }: { p: UiToolsMsg }) {
  const t = useT();
  const rows: ToolRow[] = p.tools ?? [];

  if (rows.length === 0) {
    return <div className="caption muted">{t('common.none')}</div>;
  }

  return (
    <>
      <table className="table">
        <thead>
          <tr>
            <th>{t('perm.tool')}</th>
            <th>{t('perm.origin')}</th>
            <th>{t('perm.risk')}</th>
            <th>{t('inblock.status')}</th>
            <th>{t('inblock.note')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.name}>
              <td className="mono">{row.name}</td>
              <td>
                <Badge tone="neutral" dot={false}>
                  {row.external ? t('entry.external') : t('entry.builtin')}
                </Badge>
              </td>
              <td>
                <RiskTag level={row.risk} />
              </td>
              <td>
                <Badge tone={row.disposition === 'auto' ? 'success' : row.disposition === 'deny' ? 'destructive' : 'warning'} dot={false}>
                  {row.disposition === 'auto'
                    ? t('inblock.auto')
                    : row.disposition === 'deny'
                      ? t('inblock.denied')
                      : t('inblock.ask')}
                </Badge>
              </td>
              <td className="caption muted">
                {row.granted ? t('inblock.remembered') : t('inblock.notRemembered')}
                {row.command ? <span className="mono"> · {row.command}</span> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {p.granted_prefixes?.length > 0 ? (
        <>
          <div className="etb-label">{t('inblock.remembered')}</div>
          <div className="terminal mono">{p.granted_prefixes.join('\n')}</div>
        </>
      ) : null}
    </>
  );
}

/** `/context`: three numbers travel together — used, limit, and the compaction
 *  line. Reported alone, a token count is neither big nor small. Exported for
 *  the context panel, which renders the same payload in a dialog. */
export function ContextBlock({ p }: { p: UiContextMsg }) {
  const t = useT();
  // Everything the message carries is inside the "context feature" container:
  // the ledger is `context.context`, and `window` / `messages` / `folded` sit
  // beside it on the same container. Verified against real runtime bytes — see
  // `tests/fixtures/opening.jsonl`.
  //
  // An absent inner object says "there is no context management here", which is
  // a different and true statement from a row of zeroes.
  const feature = p.context;
  const ledger: ContextLedger | undefined = feature?.context;

  if (!ledger) {
    return <div className="caption muted">{t('inblock.noContext')}</div>;
  }

  const used = ledger.estimated_tokens ?? null;
  const window = feature?.window ?? null;
  // Zero rows are dropped, not drawn: "0 tok" is a claim about nothing, and the
  // usual session has no images and no compaction at all.
  const parts = (feature?.parts ?? []).filter((part) => part.tokens > 0);
  const total = parts.reduce((sum, part) => sum + part.tokens, 0);
  // The estimator's error, from one request's own pair (`Budget.Sample`).
  const sampleEstimated = typeof ledger.sample_estimated === 'number' ? ledger.sample_estimated : null;
  const sampleMeasured = typeof ledger.sample_measured === 'number' ? ledger.sample_measured : null;

  return (
    <>
      {parts.length > 0 ? (
        <ContextShares parts={parts} used={used} window={window} total={total} />
      ) : null}

      <ContextTimelineView />

      {sampleEstimated !== null && sampleMeasured !== null && sampleEstimated > 0 ? (
        <div className="caption muted mono ctx-calibration">
          {t('inblock.context.calibration', {
            estimated: formatTokens(sampleEstimated),
            measured: formatTokens(sampleMeasured),
            error: formatSigned((sampleMeasured / sampleEstimated - 1) * 100, 1) + '%',
          })}
        </div>
      ) : null}

      <GroupTable title="ledger" rows={flatten(ledger)} />

      <dl className="kv">
        <dt>{t('inblock.used')}</dt>
        <dd className="mono">{used === null ? t('common.unknown') : formatTokens(used)}</dd>
        <dt>{t('inblock.window')}</dt>
        <dd className="mono">
          {window === null ? t('common.unknown') : formatTokens(window)}
          {window === null || used === null ? '' : ` · ${formatPercent(used / window)}`}
        </dd>
        {feature?.messages !== undefined ? (
          <>
            <dt>messages</dt>
            <dd className="mono">{feature.messages}</dd>
          </>
        ) : null}
        {feature?.folded !== undefined ? (
          <>
            <dt>{t('inblock.folded')}</dt>
            <dd className="mono">{feature.folded}</dd>
          </>
        ) : null}
      </dl>
    </>
  );
}

/**
 * What the request is made of: one headline, one stacked bar, one row per part.
 *
 * **The bar's track is the window, not the used total.** A bar filled edge to
 * edge says "this is all of it", and "how much of the window is left" is the
 * question the panel is opened to answer. With no known window the track falls
 * back to the used total — a full bar then, but an honest one: it is a share of
 * what was sent, and the percentages in the columns are omitted rather than
 * divided by a number nobody has.
 *
 * Each row's percentage is **of the window**, the same denominator as the
 * headline, so a row and the headline can be compared directly (187.2k of 1M is
 * 18.7%, and the rows add up to the 28% above them).
 */
function ContextShares({
  parts,
  used,
  window,
  total,
}: {
  parts: ContextPart[];
  used: number | null;
  window: number | null;
  total: number;
}) {
  const t = useT();
  const known = window !== null && window > 0;
  // The headline is the runtime's own `estimated_tokens`; the segments sum to
  // the same walk. `rest` is measured from the headline rather than from the
  // segments: the two are equal by construction (`ContextParts` is `Measure`
  // decomposed), and if a future runtime ever broke that, the remainder should
  // follow the number the person reads at the top rather than quietly absorb the
  // difference into an unlabelled gap.
  const filled = used ?? total;
  const track = known ? window : Math.max(total, 1);
  const rest = Math.max(track - filled, 0);
  const headline = known ? t('inblock.context.usedPct', { percent: formatPercent(filled / window) }) : formatTokens(filled);

  return (
    <div className="ctx-shares">
      <div className="ctx-head">
        <span className="ctx-headline">{headline}</span>
        <span className="ctx-window mono">
          {formatTokens(filled)}
          {known ? ` / ${formatTokens(window)}` : ''}
        </span>
      </div>

      <div
        className="ctx-bar"
        role="img"
        aria-label={t('inblock.context.breakdown', { n: parts.length })}
      >
        {parts.map((part) => {
          const tone = PART_TONE[part.key] ?? 'var(--fg-faint)';
          return (
            <span
              key={part.key}
              className="ctx-seg"
              // `flexGrow` in tokens rather than a computed percentage: the
              // browser does the division once, and no segment is rounded to a
              // width that disagrees with the number printed beside it.
              style={{ flexGrow: part.tokens, background: tone }}
              title={`${partLabel(part.key, t)} · ${formatTokens(part.tokens)}`}
            />
          );
        })}
        {rest > 0 ? <span className="ctx-seg is-rest" style={{ flexGrow: rest }} /> : null}
      </div>

      <ul className="ctx-rows">
        {parts.map((part) => (
          <li className="ctx-row" key={part.key}>
            <i
              className="ctx-dot"
              style={{ background: PART_TONE[part.key] ?? 'var(--fg-faint)' }}
              aria-hidden
            />
            <span className="ctx-name">{partLabel(part.key, t)}</span>
            <span className="ctx-tok mono">{formatTokens(part.tokens)}</span>
            <span className="ctx-pct mono">
              {known ? formatPercent(part.tokens / window, 1) : ''}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * One colour per part, keyed by the runtime's own name and **not by position**.
 *
 * Position would be simpler, but the runtime sorts the rows largest first: a
 * session that suddenly reads files would repaint Messages orange and every
 * reader's memory of "blue is messages" would be wrong. An unknown key falls
 * back to the faint tone and its raw name — the runtime can grow a part before
 * this file knows about it, and hiding it would make the rows stop adding up.
 */
const PART_TONE: Record<string, string> = {
  system: 'var(--ctx-system)',
  messages: 'var(--ctx-messages)',
  toolResults: 'var(--ctx-tools)',
  summary: 'var(--ctx-summary)',
  note: 'var(--ctx-note)',
  files: 'var(--ctx-files)',
  commands: 'var(--ctx-commands)',
  search: 'var(--ctx-search)',
  images: 'var(--ctx-images)',
  tools: 'var(--ctx-defs)',
};

/** The part labels. A key that is not in here is drawn as the key itself. */
const PART_LABEL: Record<string, TKey> = {
  system: 'inblock.part.system',
  messages: 'inblock.part.messages',
  toolResults: 'inblock.part.toolResults',
  summary: 'inblock.part.summary',
  note: 'inblock.part.note',
  files: 'inblock.part.files',
  commands: 'inblock.part.commands',
  search: 'inblock.part.search',
  images: 'inblock.part.images',
  tools: 'inblock.part.tools',
};

export function partLabel(key: string, t: Translate): string {
  const label = PART_LABEL[key];
  return label === undefined ? key : t(label);
}

/** A part's swatch colour; an unknown key gets the faint tone. */
export function partTone(key: string): string {
  return PART_TONE[key] ?? 'var(--fg-faint)';
}

function formatSigned(value: number, digits = 0): string {
  const text = Math.abs(value).toFixed(digits);
  return value > 0 ? `+${text}` : value < 0 ? `−${text}` : text;
}

function signedTokens(value: number): string {
  return value > 0 ? `+${formatTokens(value)}` : value < 0 ? `−${formatTokens(-value)}` : '±0';
}

const FLAG_LABEL: Record<TimelineFlag, TKey> = {
  compacted: 'inblock.timeline.flag.compacted',
  degraded: 'inblock.timeline.flag.degraded',
  model: 'inblock.timeline.flag.model',
  skill: 'inblock.timeline.flag.skill',
};

/**
 * One column per successful model call in this window: the stacked estimated
 * parts, and a tick at the provider's measured prompt tokens. Every column
 * shares one scale (the tallest of estimate and measurement), so heights can
 * be compared across requests. Above it, the last request against the one
 * before it.
 *
 * Reads the store rather than the message: the points come from `model_call`
 * events, which `ui(context)` does not carry.
 */
export function ContextTimelineView({ timeline: given }: { timeline?: ContextTimeline } = {}) {
  const t = useT();
  const stored = useSessionField((rt) => rt.contextTimeline, EMPTY_TIMELINE);
  const timeline = given ?? stored;
  const points = timeline.points;
  if (points.length === 0) return null;

  const scale = Math.max(1, ...points.map((p) => Math.max(p.estimated, p.measured ?? 0)));
  const delta = lastDelta(timeline);

  return (
    <div className="ctx-timeline">
      <div className="ctx-head">
        <span className="caption strong">{t('inblock.timeline.title', { n: points.length })}</span>
        {delta !== null ? (
          <span className="ctx-delta mono" title={t('inblock.timeline.deltaHint')}>
            {signedTokens(delta.total)}
            {delta.added.length > 0
              ? ` · ${t('inblock.timeline.added', { n: delta.added.length })}`
              : ''}
          </span>
        ) : null}
      </div>

      <div className="ctx-tl-bars" role="img" aria-label={t('inblock.timeline.title', { n: points.length })}>
        {points.map((point, index) => {
          const title = [
            `#${index + 1} · ${t('inblock.timeline.estimated')} ${formatTokens(point.estimated)}`,
            point.measured === null ? '' : `${t('inblock.timeline.measured')} ${formatTokens(point.measured)}`,
            point.model ?? '',
            ...point.flags.map((flag) => t(FLAG_LABEL[flag])),
          ]
            .filter((line) => line !== '')
            .join('\n');
          return (
            <div className="ctx-tl-col" key={`${point.runId}:${point.step}:${index}`} title={title}>
              {point.flags.length > 0 ? (
                <i className={`ctx-tl-flag is-${point.flags[0]}`} aria-hidden />
              ) : null}
              <div
                className="ctx-tl-stack"
                style={{ height: `${(point.estimated / scale) * 100}%` }}
              >
                {point.parts.map((part) => (
                  <span
                    key={part.key}
                    style={{ flexGrow: part.tokens, background: PART_TONE[part.key] ?? 'var(--fg-faint)' }}
                  />
                ))}
              </div>
              {point.measured !== null ? (
                <i className="ctx-tl-measured" style={{ bottom: `${(point.measured / scale) * 100}%` }} aria-hidden />
              ) : null}
            </div>
          );
        })}
      </div>

      {delta !== null && delta.parts.length > 0 ? (
        <ul className="ctx-delta-rows">
          {delta.parts.slice(0, 4).map((part) => (
            <li key={part.key} className="caption mono">
              <i className="ctx-dot" style={{ background: PART_TONE[part.key] ?? 'var(--fg-faint)' }} aria-hidden />
              {partLabel(part.key, t)} {signedTokens(part.delta)}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}


/** `/compact`. There is no `saved` field — subtracting one here would be
 *  deriving a number the runtime did not send, so before/after are shown. */
function CompactBlock({ p }: { p: UiCompactedMsg }) {
  const t = useT();
  // Drawn the moment `/compact` is sent, so the request is visible while the
  // summary is being written; the reply replaces this row in place.
  if ((p as unknown) === COMPACT_PENDING) {
    return (
      <div className="row caption muted" style={{ gap: 'var(--space-2)', alignItems: 'center' }} role="status">
        <LoaderCircle size={13} className="sb-spinner" aria-hidden="true" />
        <span>{t('inblock.compact.pending')}</span>
      </div>
    );
  }
  const c = projectCompaction(p.compaction);

  if (!c) {
    return <div className="caption muted">{t('common.unknown')}</div>;
  }

  return (
    <>
      <dl className="kv">
        <dt>{t('inblock.status')}</dt>
        <dd className="mono">{c.status}</dd>
        <dt>{t('inblock.before')}</dt>
        <dd className="mono">{c.before === null ? '—' : formatTokens(c.before)}</dd>
        <dt>{t('inblock.after')}</dt>
        <dd className="mono">{c.after === null ? '—' : formatTokens(c.after)}</dd>
        <dt>{t('inblock.folded')}</dt>
        <dd className="mono">{c.folded}</dd>
        <dt>{t('inblock.totalFolded')}</dt>
        <dd className="mono">{c.totalFolded}</dd>
        <dt>{t('inblock.summaryChars')}</dt>
        <dd className="mono">{formatTokens(c.summaryChars)}</dd>
        <dt>{t('inblock.duration')}</dt>
        <dd className="mono">{formatDuration(c.durationMs)}</dd>
      </dl>

      {p.context?.context ? (
        <ContextBlock p={{ ...p.context, v: p.v, t: 'ui', kind: 'context' } as UiContextMsg} />
      ) : null}
    </>
  );
}

/** Kept for the tools projection's own test surface. */
export const projectToolsForBlock = projectTools;
