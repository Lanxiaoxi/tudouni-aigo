import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { BookOpen, CircleAlert, Folder, FolderOpen, Minus, Plus, RotateCw, ShieldQuestion, Trash2, X } from 'lucide-react';
import type { TKey } from '@/i18n';
import { useT } from '@/i18n/useT';
import type {
  MemoryCandidateRow,
  MemoryConfig,
  MemoryConfidence,
  MemoryEntryRow,
  MemoryIndexStatus,
} from '@/protocol/types';
import { useApp, useSessionField } from '@/state/store';
import { EmptyState, PanelInfo } from '@/components/ui/kit';
import { formatRelative } from '@/utils/format';
import { PanelBody, PanelShell } from './PanelShell';

/**
 * Workspace memory: how this workspace's recall behaves, and what it knows.
 *
 * **Two columns, because they are two halves of one subject.** The left column is
 * the behaviour — four switches and five numbers — and the right column is the
 * corpus: the proposals waiting for a decision and the memories on record. They
 * belong on one surface and not in two panels, which is where they used to be:
 * read together, the right column is the *effect* of the left one, and a person
 * changing "relevance floor" while the review queue is nowhere in sight has to
 * remember what they are tuning.
 *
 * **Two different kinds of row, and the difference is still the whole design.** A
 * *candidate* is a proposal — inert, unsearchable, worth nothing until somebody
 * approves it. An *entry* is a memory: it is in the index, it can be injected into
 * a request, and retiring it changes what future sessions believe. They are drawn
 * as two lists with two vocabularies for exactly that reason; this panel used to
 * say so in a paragraph of prose, and now says it structurally — the queue sits
 * above the record in its own card, and its rows carry the two decisions, while a
 * record row carries none.
 *
 * **The rail's labels sit outside its cards.** The sheet draws `WAITING FOR
 * REVIEW` and `ON RECORD` as two labels over two bordered cards, not as headings
 * inside one tinted column: the count belongs to the label, the card is the list
 * the label names, and the corpus gets the height left under the queue so the
 * index line can sit at the rail's foot.
 *
 * **A candidate's body is one press away, not always on screen.** The queue is
 * scanned by title — that is what a title is for — and a card that printed every
 * full body would push the second proposal off the surface, which is the failure
 * the old stacked cards had. But approving *is* the act that makes the body a
 * memory, so it cannot be unreachable: `Read` expands it in place, and the
 * confidence and trigger words come with it, because they are the reason to
 * believe or distrust that body.
 *
 * **The settings are here rather than in the config editor.**
 * `~/.tudouni/config.json` is about the person (keys, routes); this file is
 * `.tudouni/memory/config.json`, it is about one workspace, and it is read by the
 * memory subsystem alone. Putting it two panels away from the corpus it governs
 * would mean changing a setting, closing a dialog, and re-opening another to see
 * whether it did what it said.
 *
 * **Nothing is patched here.** Every action answers with a fresh snapshot, and this
 * component redraws from it. A front end that removed a published row itself would
 * be guessing at what publishing does — which is how a deprecation ends up drawn as
 * a deletion. The draft is the one exception, and it is not state: it is unsaved
 * typing, seeded from the snapshot and thrown away when the snapshot changes.
 */
export function MemoryPanel() {
  const t = useT();
  const snapshot = useSessionField((rt) => rt.memory, null);
  const problem = useSessionField((rt) => rt.memoryProblem, null);
  const memoryAction = useApp((s) => s.memoryAction);
  const hasSession = useApp((s) => s.activeKey !== null);

  // The draft is a copy of the runtime's config, seeded once per snapshot. It is
  // local state rather than a store field because it is unsaved typing: it must not
  // survive closing the panel, and it must not be readable as "the settings".
  const [draft, setDraft] = useState<MemoryConfig | null>(null);
  useEffect(() => {
    setDraft(snapshot?.config ?? null);
  }, [snapshot?.config]);

  // The entry whose deprecation is armed, plus the reason typed so far. Retiring a
  // memory is not undoable from this screen — it moves to `archive/` — so it takes a
  // second press, the same rule session deletion and terminal kill follow.
  const [armed, setArmed] = useState<{ id: string; reason: string } | null>(null);

  // The id (candidate or entry) whose body is open in the reader window. The body
  // used to unfold inside the rail, which is 232–340px wide: a long memory was a
  // 220px scroll box in a column, and reading it meant losing the queue around it.
  const [reading, setReading] = useState<string | null>(null);

  // Which half of the rail is showing. `null` means "nobody chose yet": the queue
  // opens first when something is waiting (that is the part that needs a
  // decision) and the record otherwise. Once a person picks a tab it sticks, so
  // approving the last proposal does not yank the view out from under them.
  const [railTab, setRailTab] = useState<'review' | 'record' | null>(null);

  const entries = snapshot?.entries ?? [];
  const candidates = snapshot?.candidates ?? [];
  const activeTab = railTab ?? (candidates.length > 0 ? 'review' : 'record');
  // Resolved from the snapshot on every render rather than stored as a copy: a
  // publish or a rebuild answers with a fresh snapshot, and if the row is gone the
  // window closes with it instead of showing a body that is no longer on record.
  const readerTarget: ReaderTarget | null =
    reading === null
      ? null
      : (() => {
          const candidate = candidates.find((c) => c.id === reading);
          if (candidate !== undefined) return { kind: 'candidate' as const, candidate };
          const entry = entries.find((e) => e.id === reading);
          return entry !== undefined && entry.body ? { kind: 'entry' as const, entry } : null;
        })();
  const dirty = useMemo(() => draft !== null && snapshot !== null && !sameConfig(draft, snapshot.config), [draft, snapshot]);

  function patchDraft(patch: Partial<MemoryConfig>) {
    setDraft((current) => (current === null ? current : { ...current, ...patch }));
  }

  if (!hasSession) {
    return (
      // The same head as the loaded panel: the definition lives behind the `?`
      // here too, so the two states do not change shape when a session opens.
      <PanelShell
        title={t('panel.memory.title')}
        info={<PanelInfo label={t('panel.memory.note')} />}
      >
        <PanelBody>
          <EmptyState title={t('panel.memory.noSession')} />
        </PanelBody>
      </PanelShell>
    );
  }

  const settings = draft ?? snapshot?.config ?? null;

  return (
    <PanelShell
      title={t('panel.memory.title')}
      // The sheet keeps the title's line free for the one action and puts the
      // definition behind the `?`; the workspace's path gets its own bar in the
      // body instead of being the description, where a long path had to be read
      // as prose.
      info={<PanelInfo label={t('panel.memory.note')} />}
      actions={
        // One button, and it is the repair. It used to be two — "reload from disk"
        // and "rebuild index" — but rebuilding re-reads the Markdown as well, so the
        // cheaper verb only ever redrew the same rows; the design keeps the one that
        // can fix something.
        <button
          type="button"
          className="btn btn-outline"
          disabled={snapshot === null}
          onClick={() => memoryAction('rebuild')}
        >
          <RotateCw size={13} />
          {t('panel.memory.rebuild')}
        </button>
      }
      // The foot is the shell's: one sentence at the leading edge and the two
      // actions at the trailing one. A disabled Save with no explanation reads as
      // a broken button; the sentence is the difference between "saved" and
      // "nothing to save", and the design's caption says what a change will do
      // when there is nothing pending.
      footHint={
        <span className={dirty ? 'wm-foot-note is-dirty' : undefined}>
          {dirty ? t('panel.memory.dirty') : t('panel.memory.saveNote')}
        </span>
      }
      footer={
        <>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={settings === null || sameConfig(settings, DEFAULTS)}
            onClick={() => setDraft({ ...DEFAULTS })}
          >
            {t('panel.memory.reset')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!dirty}
            onClick={() => {
              // The whole known set travels, as a patch: the runtime keeps
              // anything it knows that this build does not send, and clamps what
              // is out of range. The clamps come back in the next snapshot, which
              // is why the draft re-seeds from it rather than from what was typed.
              if (settings !== null) memoryAction('config', { config: settings });
            }}
          >
            {t('panel.memory.save')}
          </button>
        </>
      }
    >
      <PanelBody>
        <MemoryReader target={readerTarget} onClose={() => setReading(null)} />
        <div className="wm-page">
          {/* **The refusal banner.** It is drawn from `memoryProblem`, not from a
            * notice, because the panel is a modal layer: a notice explaining a failed
            * publish is printed behind this dialog. The runtime's own sentence is shown
            * unaltered — it is the authority on why. */}
          {problem !== null ? (
            <div className="wb-alert is-error wm-alert" role="alert">
              <CircleAlert className="wb-alert-icon" size={14} aria-hidden />
              <span>
                {t('panel.memory.problem')}: {problem}
              </span>
            </div>
          ) : null}

          {snapshot === null || settings === null ? (
            <EmptyState title={t('panel.memory.loading')} />
          ) : (
            <>
              {/* **The path spans both columns.** It belongs to the workspace, not
                * to the settings column, so it is a line above the split rather than
                * the head's description. The glyph is the sheet's marker for a path;
                * it is not a control, because this panel has no verb that acts on the
                * directory. */}
              <div className="wb-path wm-pathbar">
                <span className="wb-path-text" title={snapshot.root}>
                  {snapshot.root}
                </span>
                <Folder size={13} className="wm-path-icon" aria-hidden />
              </div>

              <div className="wm-layout">
                <div className="wm-col scroll-fade">
                  <section className="wb-section">
                    <div className="wb-label-row">
                      <span className="wb-label">{t('panel.memory.behavior')}</span>
                    </div>
                    <div className="wb-card wb-card-flush">
                      <SwitchSetting
                        label={t('panel.memory.enabled')}
                        hint={t('panel.memory.enabledHint')}
                        checked={settings.enabled}
                        onChange={(enabled) => patchDraft({ enabled })}
                      />
                      <SwitchSetting
                        label={t('panel.memory.autoInject')}
                        hint={t('panel.memory.autoInjectHint')}
                        checked={settings.auto_inject}
                        onChange={(auto_inject) => patchDraft({ auto_inject })}
                      />
                      <SwitchSetting
                        label={t('panel.memory.turnStart')}
                        hint={t('panel.memory.turnStartHint')}
                        checked={settings.recall_on_turn_start}
                        onChange={(recall_on_turn_start) => patchDraft({ recall_on_turn_start })}
                      />
                      <SwitchSetting
                        label={t('panel.memory.toolFailure')}
                        hint={t('panel.memory.toolFailureHint')}
                        checked={settings.recall_on_tool_failure}
                        onChange={(recall_on_tool_failure) =>
                          patchDraft({ recall_on_tool_failure })
                        }
                      />
                    </div>
                  </section>

                  <section className="wb-section">
                    <div className="wb-label-row">
                      <span className="wb-label">{t('panel.memory.tuning')}</span>
                    </div>
                    <div className="wb-card wb-card-flush">
                      <NumberRow
                        label={t('panel.memory.maxRecall')}
                        limit={LIMITS.max_recall}
                        value={settings.max_recall}
                        onChange={(max_recall) => patchDraft({ max_recall })}
                      />
                      <NumberRow
                        label={t('panel.memory.maxResults')}
                        limit={LIMITS.max_results}
                        value={settings.max_results}
                        onChange={(max_results) => patchDraft({ max_results })}
                      />
                      <SliderRow
                        label={t('panel.memory.minScore')}
                        limit={LIMITS.min_score}
                        value={settings.min_score}
                        onChange={(min_score) => patchDraft({ min_score })}
                      />
                      <NumberRow
                        label={t('panel.memory.entryChars')}
                        limit={LIMITS.entry_chars}
                        value={settings.entry_chars}
                        onChange={(entry_chars) => patchDraft({ entry_chars })}
                      />
                      <NumberRow
                        label={t('panel.memory.noteChars')}
                        limit={LIMITS.note_chars}
                        value={settings.note_chars}
                        onChange={(note_chars) => patchDraft({ note_chars })}
                      />
                    </div>
                  </section>

                  {snapshot.unreadable.length > 0 ? (
                    <section className="wb-section">
                      <div className="wb-label-row">
                        <span className="wb-label">{t('panel.memory.unreadable')}</span>
                      </div>
                      <div className="wm-unreadable">
                        {snapshot.unreadable.map((line, index) => (
                          <div key={`u-${index}`} className="wm-unreadable-line">
                            {line}
                          </div>
                        ))}
                      </div>
                    </section>
                  ) : null}
                </div>

                <aside className="wm-rail">
                  {/* **One list at a time.** The queue and the record used to be two
                    * stacked cards, and in a narrow rail the queue's cap squeezed
                    * the record to a sliver. A segmented strip (the same `.tk-chips`
                    * the task shelf uses) puts the two labels and their counts on
                    * one line and hands the whole height to whichever list is open.
                    * They stay two lists with two vocabularies — only one of them
                    * is on screen at a time. */}
                  <div
                    className="tk-chips wm-tabs"
                    role="tablist"
                    aria-label={t('panel.memory.title')}
                  >
                    {(
                      [
                        { key: 'review', label: t('panel.memory.review'), count: candidates.length },
                        { key: 'record', label: t('panel.memory.recorded'), count: entries.length },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.key}
                        type="button"
                        role="tab"
                        aria-selected={activeTab === tab.key}
                        className={`tk-chip wm-tab${activeTab === tab.key ? ' is-on' : ''}`}
                        onClick={() => setRailTab(tab.key)}
                      >
                        <span className="wm-tab-label">{tab.label}</span>
                        <span className="tk-chip-count">{tab.count}</span>
                      </button>
                    ))}
                  </div>

                  {activeTab === 'review' ? (
                  <div className="wm-rail-block wm-rail-record" role="tabpanel">
                    <div className="wb-card wm-wait-card">
                      {candidates.length === 0 ? (
                        <div className="wm-wait-empty">{t('panel.memory.reviewEmpty')}</div>
                      ) : (
                        candidates.map((candidate) => (
                          <CandidateItem
                            key={candidate.id}
                            candidate={candidate}
                            onRead={() => setReading(candidate.id)}
                            onApprove={() =>
                              memoryAction('publish', { proposal_id: candidate.id })
                            }
                            onDiscard={() =>
                              memoryAction('reject', { proposal_id: candidate.id })
                            }
                          />
                        ))
                      )}
                    </div>
                  </div>
                  ) : null}

                  {/* **The lists scroll; the card does not.** The panel is a
                    * definite height (`.dialog-split`), so when the corpus is longer
                    * than the space something has to give — and it must not be the
                    * index line, which is a fact about the whole corpus and reads as
                    * the card's footer. Hence the body wrapper: it is the scroller,
                    * and the index line sits outside the card, under it, always in
                    * view. Putting `scroll` on the card itself (or on the panel's
                    * body, as before) gave one scrollbar for the whole surface and
                    * scrolled that fact away with the rows it was describing. */}
                  {activeTab === 'record' ? (
                  <div className="wm-rail-block wm-rail-record" role="tabpanel">
                    <div className="wb-card wm-record-card">
                      {entries.length === 0 ? (
                        <div className="wm-record-empty">
                          <EmptyState
                            icon={<FolderOpen aria-hidden />}
                            title={t('panel.memory.empty')}
                            hint={t('panel.memory.emptyHint')}
                          />
                        </div>
                      ) : (
                        <div className="wm-record-body scroll-fade">
                          {entries.map((entry) => (
                            <EntryItem
                              key={entry.id}
                              entry={entry}
                              usageSince={snapshot?.usage_since ?? ''}
                              onRead={() => setReading(entry.id)}
                              armed={armed?.id === entry.id ? armed : null}
                              onArm={() => setArmed({ id: entry.id, reason: '' })}
                              onConfirm={(reason) => {
                                memoryAction('deprecate', { entry_id: entry.id, reason });
                                setArmed(null);
                              }}
                              onCancel={() => setArmed(null)}
                              onReason={(reason) => setArmed({ id: entry.id, reason })}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                  ) : null}

                  <IndexLine index={snapshot.index} />
                </aside>
              </div>
            </>
          )}
        </div>
      </PanelBody>
    </PanelShell>
  );
}

/* ============================================================
   The knobs, and the numbers they are allowed to take.
   ============================================================ */

/** A numeric knob's range, and how far one press moves it.
 *
 *  **These mirror `internal/memory/config.go`** — `Normalise`'s ceilings and the
 *  defaults below are a copy of `DefaultConfig`. The duplication is deliberate and
 *  it is the same one the panel has always had: the runtime reports the *current*
 *  config, never the defaults, so "Reset to defaults" has no other source. The
 *  runtime normalises everything it is sent, so a copy that drifts is a wrong
 *  suggestion rather than a config it refuses — but it is still a copy to keep in
 *  step, and the Go constants are the ones named here. */
const LIMITS = {
  max_recall: { min: 1, max: 10, step: 1 },
  max_results: { min: 1, max: 20, step: 1 },
  min_score: { min: 0.5, max: 20, step: 0.5 },
  entry_chars: { min: 120, max: 4000, step: 40 },
  note_chars: { min: 200, max: 12000, step: 100 },
} as const;

type Limit = { readonly min: number; readonly max: number; readonly step: number };

/** `memory.DefaultConfig()`, for the reset button. See `LIMITS` for why it is here. */
const DEFAULTS: MemoryConfig = {
  version: 1,
  enabled: true,
  auto_inject: true,
  recall_on_turn_start: true,
  recall_on_tool_failure: true,
  max_recall: 3,
  max_results: 5,
  min_score: 2,
  entry_chars: 600,
  note_chars: 2400,
};

/** One switch row, in the sheet's row shape: title + hint at the leading edge,
 *  the toggle at the trailing one.
 *
 *  `SwitchRow` was extracted from this panel and still draws the older shape —
 *  toggle first, text beside it — which is what the code-intelligence rail wears.
 *  This panel's rows are `.wb-row`s inside one `.wb-card` now, so the row is
 *  assembled here from the shared classes and the shared `.tk-switch`; the
 *  control is the same switch, not a second implementation of it. */
function SwitchSetting({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="wb-row">
      <div className="wb-row-main">
        <span className="wb-row-title">{label}</span>
        <span className="wb-row-hint">{hint}</span>
      </div>
      <div className="wb-row-control">
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-label={label}
          className={`tk-switch${checked ? ' is-on' : ''}`}
          onClick={() => onChange(!checked)}
        >
          <span className="tk-switch-knob" />
        </button>
      </div>
    </div>
  );
}

function NumberRow({
  label,
  limit,
  value,
  onChange,
}: {
  label: string;
  limit: Limit;
  value: number;
  onChange: (value: number) => void;
}) {
  const t = useT();
  return (
    <div className="wb-row">
      <div className="wb-row-main">
        <span className="wb-row-title">{label}</span>
      </div>
      <div className="wb-row-control">
        <span className="wm-stepper">
          <button
            type="button"
            className="wm-step"
            aria-label={t('panel.memory.decrease', { label })}
            disabled={value <= limit.min}
            onClick={() => onChange(stepBy(value, -limit.step, limit))}
          >
            <Minus size={13} />
          </button>
          {/* **Editable, in a box that reads as a stepper.** The buttons are the
              * ordinary way to change a number here, but `note_chars` spans 200–12000 in
              * steps of 100: reaching 3000 by pressing "+" is 28 presses for a value
              * somebody already knows. So the value is a field with the spinners
              * removed — it looks like the design's number and types like a field. */}
          <input
            className="wm-step-value"
            type="number"
            inputMode="numeric"
            aria-label={label}
            value={value}
            min={limit.min}
            max={limit.max}
            step={limit.step}
            onChange={(e) => {
              // A cleared box reads as 0, and 0 is below every floor here; sending it
              // would be clamped and then re-seeded, which looks like the field
              // rejecting what was typed. An empty box therefore keeps the old number.
              if (e.target.value === '') return;
              const next = Number(e.target.value);
              if (Number.isFinite(next)) onChange(next);
            }}
            onBlur={() => {
              // Left out of range, the number is pulled to the bound: the stepper's own
              // disabled states are built from the same bounds, and a field reading 500
              // next to a "+" that does nothing is two answers to one question. The
              // runtime clamps as well, and its note is the authority on what was saved.
              const next = Math.min(limit.max, Math.max(limit.min, value));
              if (next !== value) onChange(next);
            }}
          />
          <button
            type="button"
            className="wm-step"
            aria-label={t('panel.memory.increase', { label })}
            disabled={value >= limit.max}
            onClick={() => onChange(stepBy(value, limit.step, limit))}
          >
            <Plus size={13} />
          </button>
        </span>
      </div>
    </div>
  );
}

function SliderRow({
  label,
  limit,
  value,
  onChange,
}: {
  label: string;
  limit: Limit;
  value: number;
  onChange: (value: number) => void;
}) {
  // The filled half of the track is a gradient stop computed here rather than a
  // second element: a range input's track is a pseudo-element, and there is nothing
  // to nest a fill inside it. It is one custom property, and the track reads it.
  const fill = limit.max === limit.min ? 0 : ((value - limit.min) / (limit.max - limit.min)) * 100;
  return (
    <div className="wb-row">
      <div className="wb-row-main">
        <span className="wb-row-title">{label}</span>
      </div>
      <div className="wb-row-control wm-slider-control">
        <input
          className="wm-slider"
          type="range"
          aria-label={label}
          min={limit.min}
          max={limit.max}
          step={limit.step}
          value={value}
          style={{ '--wm-fill': `${fill}%` } as CSSProperties}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <span className="wm-slider-value" aria-hidden>
          {numberText(value)}
        </span>
      </div>
    </div>
  );
}

/* ============================================================
   One proposal.
   ============================================================ */
function candidateOpLabel(
  candidate: MemoryCandidateRow,
  t: ReturnType<typeof useT>,
): string {
  return candidate.op === 'update'
    ? t('panel.memory.op.update', { id: candidate.target_id })
    : candidate.op === 'deprecate'
      ? t('panel.memory.op.deprecate', { id: candidate.target_id })
      : t('panel.memory.op.create');
}

/** The button that opens the reader window. One shape for both lists, so a
 *  proposal and a record say "read" the same way. */
function ReadButton({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      className="btn btn-outline btn-compact wm-read"
      aria-haspopup="dialog"
      onClick={onClick}
    >
      <BookOpen size={12} aria-hidden />
      {t('panel.memory.read')}
    </button>
  );
}

function CandidateItem({
  candidate,
  onRead,
  onApprove,
  onDiscard,
}: {
  candidate: MemoryCandidateRow;
  onRead: () => void;
  onApprove: () => void;
  onDiscard: () => void;
}) {
  const t = useT();
  // The op is in the queue at all, because it is the difference between adding a
  // memory, rewriting one, and retiring one — and approving is one click away from
  // all three. It rides the meta line rather than a badge: this row has two
  // decisions in it already, and a third chip would out-shout them.
  const opLabel = candidateOpLabel(candidate, t);

  return (
    <div className="wm-cand">
      <div className="wm-cand-title">{candidate.title}</div>
      <div className="wm-cand-meta">
        <span className="wm-cand-time">{t('panel.memory.proposed', { when: relativeStamp(candidate.created_at) })}</span>
        <span className="wm-cand-op">{opLabel}</span>
        <ReadButton onClick={onRead} />
      </div>

      <div className="wm-cand-actions">
        <button type="button" className="btn btn-primary" onClick={onApprove}>
          {t('panel.memory.approve')}
        </button>
        <button type="button" className="btn wm-btn-soft" onClick={onDiscard}>
          {t('panel.memory.discard')}
        </button>
      </div>
    </div>
  );
}

/* ============================================================
   The reader window.
   ============================================================ */
type ReaderTarget =
  | { kind: 'candidate'; candidate: MemoryCandidateRow }
  | { kind: 'entry'; entry: MemoryEntryRow };

/**
 * A memory's full body in its own window, over the panel.
 *
 * It is a nested Radix dialog, so Esc and the mask close *this* window and leave
 * the panel under it alone (the dismissable-layer stack sends both to the top
 * layer only). It is read-only on purpose: the decision buttons stay on the row,
 * where the queue is, and closing the window returns to exactly that row.
 */
function MemoryReader({
  target,
  onClose,
}: {
  target: ReaderTarget | null;
  onClose: () => void;
}) {
  const t = useT();
  const row = target === null ? null : target.kind === 'candidate' ? target.candidate : target.entry;
  const body =
    target === null ? '' : target.kind === 'candidate' ? target.candidate.body : (target.entry.body ?? '');
  const meta: string[] = [];
  if (target?.kind === 'candidate') {
    meta.push(t('panel.memory.proposed', { when: relativeStamp(target.candidate.created_at) }));
    meta.push(candidateOpLabel(target.candidate, t));
    meta.push(t('panel.memory.chars', { n: target.candidate.chars.toLocaleString('en-US') }));
  } else if (target?.kind === 'entry') {
    meta.push(`${target.entry.id} r${target.entry.revision}`);
    meta.push(t('panel.memory.updated', { when: relativeStamp(target.entry.updated_at) }));
    meta.push(t('panel.memory.chars', { n: target.entry.chars.toLocaleString('en-US') }));
  }
  const triggers = row?.triggers ?? [];
  const tags = row?.tags ?? [];
  const scopes = target?.kind === 'entry' ? target.entry.scope_paths : [];
  const reason = target?.kind === 'candidate' ? target.candidate.reason : '';

  return (
    <DialogPrimitive.Root
      open={target !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="overlay-mask" />
        <DialogPrimitive.Content className="dialog wm-reader">
          <div className="dialog-head">
            <div className="grow">
              <DialogPrimitive.Title className="dialog-title">{row?.title ?? ''}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="dialog-desc wm-reader-meta">
                {meta.join(' · ')}
              </DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close asChild>
              <button type="button" className="btn btn-ghost btn-icon" aria-label={t('panel.close')}>
                <X size={14} />
              </button>
            </DialogPrimitive.Close>
          </div>
          <div className="dialog-body scroll-fade wm-reader-body">
            <pre className="wm-body wm-body-full">{body}</pre>
            {row !== null ? (
              <div className="wm-cand-detail">
                <span
                  className={`wm-conf wm-conf-${row.confidence}`}
                  title={t('panel.memory.confidenceHint')}
                >
                  {t(confidenceKey(row.confidence))}
                </span>
                {triggers.length === 0 ? (
                  <span className="wm-trigger">{t('panel.memory.noTriggers')}</span>
                ) : (
                  triggers.map((trigger) => (
                    <span key={trigger} className="wm-trigger">
                      {trigger}
                    </span>
                  ))
                )}
              </div>
            ) : null}
            {scopes.length > 0 || tags.length > 0 ? (
              <div className="wm-entry-facts">
                {scopes.map((path) => (
                  <span key={path} className="mono">
                    {path}
                  </span>
                ))}
                {tags.map((tag) => (
                  <span key={tag} className="wm-tag">
                    {tag}
                  </span>
                ))}
              </div>
            ) : null}
            {reason ? <div className="wm-cand-detail">{reason}</div> : null}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/* ============================================================
   One memory on record.
   ============================================================ */
function EntryItem({
  entry,
  usageSince,
  onRead,
  armed,
  onArm,
  onCancel,
  onConfirm,
  onReason,
}: {
  entry: MemoryEntryRow;
  usageSince: string;
  onRead: () => void;
  armed: { id: string; reason: string } | null;
  onArm: () => void;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
  onReason: (reason: string) => void;
}) {
  const t = useT();
  return (
    <div className="wm-entry">
      <div className="wm-entry-head">
        <span className="wm-entry-title">{entry.title}</span>
        {/* The evidence state, in the corner and in a colour, because it is the one
          * thing that changes how much a reader should trust the row. The sentence
          * explaining the three words is on hover — the queue is not the place for a
          * paragraph about epistemics. */}
        <span
          className={`wm-conf wm-conf-${entry.confidence}`}
          title={t('panel.memory.confidenceHint')}
        >
          {t(confidenceKey(entry.confidence))}
        </span>
      </div>
      <div className="wm-entry-meta">
        <span className="mono">
          {entry.id} r{entry.revision}
        </span>
        <span>{t('panel.memory.updated', { when: relativeStamp(entry.updated_at) })}</span>
        <span>{t('panel.memory.chars', { n: entry.chars.toLocaleString('en-US') })}</span>
        <RecallFact entry={entry} usageSince={usageSince} />
      </div>
      {entry.scope_paths.length > 0 || entry.tags.length > 0 ? (
        <div className="wm-entry-facts">
          {entry.scope_paths.map((path) => (
            <span key={path} className="mono">
              {path}
            </span>
          ))}
          {entry.tags.map((tag) => (
            <span key={tag} className="wm-tag">
              {tag}
            </span>
          ))}
        </div>
      ) : null}
      {entry.triggers.length === 0 ? (
        <div className="wm-entry-triggers">{t('panel.memory.noTriggers')}</div>
      ) : (
        <div className="wm-entry-triggers">{entry.triggers.join(' · ')}</div>
      )}

      {armed === null ? (
        <div className="wm-entry-actions">
          <button type="button" className="wm-action" onClick={onArm}>
            <Trash2 size={11} />
            {t('panel.memory.deprecate')}
          </button>
          {/* A record's body used to be unreachable from here: the row said how
            * long it was and offered no way to read it, so a person was asked to
            * retire a memory they could not look at. Hidden, not disabled, when
            * there is nothing to show (an older runtime, or an unreadable file). */}
          {entry.body ? <ReadButton onClick={onRead} /> : null}
        </div>
      ) : (
        <div className="wm-arm">
          {/* Retiring is a proposal, not a deletion: the note moves to `archive/`
            * once it is published, and it can be read there afterwards. The button
            * says "Deprecate" because that is what it does. */}
          <input
            className="cfg-input wm-arm-reason"
            placeholder={t('panel.memory.deprecateReason')}
            value={armed.reason}
            onChange={(e) => onReason(e.target.value)}
            spellCheck={false}
          />
          <div className="wm-arm-actions">
            <button type="button" className="btn btn-outline btn-compact" onClick={() => onConfirm(armed.reason)}>
              <ShieldQuestion size={11} />
              {t('panel.memory.deprecateConfirm')}
            </button>
            <button type="button" className="btn btn-ghost btn-compact" onClick={onCancel}>
              {t('panel.memory.deprecateCancel')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================
   The index line: one sentence about the derived data.
   ============================================================ */
function IndexLine({ index }: { index: MemoryIndexStatus }) {
  const t = useT();
  return (
    <div className="wm-index">
      {t('panel.memory.indexLine', {
        n: index.entries,
        when: shortStamp(index.built_at),
      })}
      {index.rebuilt ? ` · ${t('panel.memory.rebuilt')}` : ''}
      {index.problem ? ` · ${index.problem}` : ''}
    </div>
  );
}

/**
 * The word for an evidence state.
 *
 * A switch rather than a template literal, because the key has to be one of
 * `TKey`: a builder that returns `${prefix}${confidence}` type-checks as `string`,
 * and a renamed key would then be a runtime lookup miss instead of a compile error.
 */
function confidenceKey(confidence: MemoryConfidence): TKey {
  switch (confidence) {
    case 'verified':
      return 'panel.memory.confidence.verified';
    case 'inferred':
      return 'panel.memory.confidence.inferred';
    default:
      return 'panel.memory.confidence.observed';
  }
}

/** One press of a stepper, bounded and rounded.
 *
 *  Rounded because `min_score` moves in halves: `2.3 + 0.5` is
 *  `2.8000000000000003` in binary floating point, and a number field showing that
 *  is a number field nobody believes. */
function stepBy(value: number, delta: number, limit: Limit): number {
  const next = Math.min(limit.max, Math.max(limit.min, value + delta));
  return Math.round(next * 100) / 100;
}

/** Days without a recall after which a record row is flagged as idle. */
const IDLE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The row's recall statistic, and the idle flag that is the reason it exists.
 *
 * The clock for "idle" starts at the latest of: the last recall, the memory's own
 * `updated_at`, and when counting began. Without the last two, every memory written
 * before this build — or published yesterday — would be flagged on day one for a
 * silence that says nothing about its triggers.
 */
function RecallFact({ entry, usageSince }: { entry: MemoryEntryRow; usageSince: string }) {
  const t = useT();
  // An older runtime sends no statistics; absent is not "never recalled".
  if (entry.recall_count === undefined) return null;

  const count = entry.recall_count;
  const last = entry.last_recalled_at ?? '';
  const stamps = [last, entry.updated_at, usageSince]
    .map((value) => Date.parse(value))
    .filter((value) => !Number.isNaN(value));
  const quietSince = stamps.length > 0 ? Math.max(...stamps) : NaN;
  const idleDays = Number.isNaN(quietSince) ? 0 : Math.floor((Date.now() - quietSince) / DAY_MS);
  // Before counting has begun at all (`usage_since` empty) nothing can be idle.
  const idle = usageSince !== '' && idleDays >= IDLE_DAYS;

  const text =
    count > 0
      ? t('panel.memory.recalled', { n: String(count), when: relativeStamp(last) })
      : t('panel.memory.neverRecalled');
  return (
    <span
      className={idle ? 'wm-recall-idle' : undefined}
      title={usageSince ? t('panel.memory.idleHint', { since: shortStamp(usageSince) }) : undefined}
    >
      {text}
      {idle ? ` · ${t('panel.memory.idle', { days: String(idleDays) })}` : null}
    </span>
  );
}

/** `2` → `2`, `0.5` → `0.5`. The config's own granularity is a tenth. */
function numberText(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 10) / 10);
}

/**
 * A timestamp as "how long ago", for the queue's own clock.
 *
 * A candidate's age is the fact that decides whether it is still worth reviewing,
 * and an absolute stamp would make the reader do the subtraction. Anything that
 * does not parse falls back to the short form rather than to "NaN ago": a proposal
 * whose file was hand-edited must still render.
 */
function relativeStamp(value: string): string {
  const at = Date.parse(value);
  return Number.isNaN(at) ? shortStamp(value) : formatRelative(at);
}

/**
 * `2026-10-17T23:37:44.34+08:00` → `2026-10-17 23:37`.
 *
 * The runtime writes a full RFC3339 timestamp with nanoseconds, which is right for a
 * file and unreadable in a caption: the seconds fraction and the offset are never what
 * a person is asking about. Anything that does not look like that shape is shown as it
 * came — guessing at a format is how a timestamp turns into "Invalid Date".
 */
function shortStamp(value: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(value);
  return match === null ? value || '—' : `${match[1]} ${match[2]}`;
}

/** Whether two configs say the same thing.
 *  Structurally, one field at a time, rather than `JSON.stringify`: the panel only
 *  ever builds configs from the runtime's own object, so the field order is stable
 *  today — but a comparison whose correctness depends on key order is a comparison
 *  that breaks the first time one is rebuilt in another order. */
function sameConfig(a: MemoryConfig, b: MemoryConfig): boolean {
  return (
    a.enabled === b.enabled &&
    a.auto_inject === b.auto_inject &&
    a.recall_on_turn_start === b.recall_on_turn_start &&
    a.recall_on_tool_failure === b.recall_on_tool_failure &&
    a.max_recall === b.max_recall &&
    a.max_results === b.max_results &&
    a.min_score === b.min_score &&
    a.entry_chars === b.entry_chars &&
    a.note_chars === b.note_chars
  );
}
