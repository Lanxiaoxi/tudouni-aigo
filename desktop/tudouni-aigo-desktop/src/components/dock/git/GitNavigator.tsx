import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowRight, GitBranch, Minus, Plus, RefreshCw } from 'lucide-react';
import { useApp } from '@/state/store';
import { useT } from '@/i18n/useT';
import { Badge, EmptyState, Tip } from '@/components/ui/kit';
import { useWorkspaceUi } from '@/state/workspaceDock/selectors';
import {
  GIT_GROUP_ORDER,
  applyGitFilter,
  flattenGroups,
  gitSections,
  isGitFilter,
  letterTone,
  type GitFilter,
  type GitGroupName,
  type GitGroups,
  type GitRowItem,
} from '@/state/workspaceDock/gitModel';
import type { GitRepoState } from '@/workspaceHost/protocol';
import type { DockModuleProps } from '../modules';
import { useDataState, useGitCalibration, useGitWhenStale, useHostClient, useWorkspaceCache } from '../data';
import { usePersistedPref } from '../dockPrefs';
import { gitLetterLabel } from './letters';

const GROUP_LABEL = {
  staged: 'dock.git.group.staged',
  unstaged: 'dock.git.group.unstaged',
  conflicts: 'dock.git.group.conflicts',
} as const satisfies Record<GitGroupName, string>;

/** The filter's three stops, in the order the segmented control draws them. */
const FILTERS: readonly GitFilter[] = ['all', 'tracked', 'untracked'];

const GROUP_FILTER_LABEL = {
  all: 'dock.git.filter.all',
  tracked: 'dock.git.filter.tracked',
  untracked: 'dock.git.filter.untracked',
} as const satisfies Record<GitFilter, string>;

/** Which index action a row (or a group header) offers: staged rows unstage,
 *  unstaged rows stage. Conflicts offer neither: `git add` on a conflict marks
 *  it resolved, which is a decision this button should not make by accident. */
function actionOf(group: GitGroupName): 'stage' | 'unstage' | null {
  return group === 'staged' ? 'unstage' : group === 'unstaged' ? 'stage' : null;
}

/** The paths an index action on these rows must name. A staged rename is two
 *  paths in the index, so unstaging it takes the old name along; an old name
 *  outside the workspace (`../x`) cannot be named and is left to git. */
function indexPaths(rows: readonly GitRowItem[], action: 'stage' | 'unstage'): string[] {
  const out = new Set<string>();
  for (const r of rows) {
    out.add(r.path);
    if (action === 'unstage' && r.origPath !== '' && !r.origPath.startsWith('../')) out.add(r.origPath);
  }
  return [...out];
}

/**
 * The Git page's left half: the header and the grouped change list
 * (docs/design/workspace-dock.md 6.2). A row selects the diff to show; its
 * +/− button (or `S` on the focused row) stages or unstages it, and each group
 * header can do the same for the whole group. Index only, never the work tree.
 */
export function GitNav({ workspace, columns }: DockModuleProps) {
  const t = useT();
  const id = workspace.workspaceId;
  const cache = useWorkspaceCache(id);
  const data = useDataState(cache);
  const selection = useWorkspaceUi(id).gitSelection;
  const setGitSelection = useApp((s) => s.setWorkspaceGitSelection);
  const setDockPane = useApp((s) => s.setDockPane);
  const [focused, setFocused] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const client = useHostClient(id);
  // One index write at a time: two in flight would race for index.lock on the
  // host's side anyway, and a second click is almost always a double click.
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  // A host from before `git_stage` answers `unsupported`, which lands in the
  // error banner; no capability flag gates this because the host protocol
  // number did not change for an added request.
  const canWrite = client !== undefined;
  // Tracked / untracked filter on the change list. Persisted like the diff
  // layout: it is how this person likes to read, not where they were. Only the
  // unstaged group mixes the two kinds, so `applyGitFilter` leaves staged and
  // conflicts untouched.
  const [filter, setFilter] = usePersistedPref<GitFilter>('git.listFilter', 'all', isGitFilter);

  // This component is only mounted while the Git page is up, so being mounted
  // is "the page is visible": poll, and re-ask on focus.
  useGitCalibration(cache, true);
  useGitWhenStale(cache, true, data);

  const { status, loading, error, errorCode } = data.git;
  // One section per repository: the workspace's own, or each one found below a
  // workspace that is not a repository itself. Entry paths are workspace-relative
  // in both shapes, so row keys and the selection stay unique across sections.
  const sections = useMemo(() => gitSections(status), [status]);
  const visible = useMemo(
    () => sections.map((s) => ({ ...s, groups: applyGitFilter(s.groups, filter) })),
    [sections, filter],
  );
  const flat = useMemo(() => visible.flatMap((s) => flattenGroups(s.groups)), [visible]);
  // The unfiltered list, behind the "clean" empty state: a repo with changes
  // that the filter happens to hide must say "none match" rather than the
  // outright lie "no changes".
  const flatAll = useMemo(() => sections.flatMap((s) => flattenGroups(s.groups)), [sections]);

  const selectedKey =
    selection === null
      ? null
      : (flat.find((r) => r.path === selection.path && r.source === selection.source)?.key ?? null);
  const focusKey =
    (focused !== null && flat.some((r) => r.key === focused) ? focused : null) ?? selectedKey ?? flat[0]?.key ?? null;

  function select(row: GitRowItem) {
    setFocused(row.key);
    setGitSelection(id, { path: row.path, source: row.source });
    if (columns === 'single') setDockPane('viewer');
  }

  async function runIndex(action: 'stage' | 'unstage', paths: string[]) {
    if (!client || busy || paths.length === 0) return;
    setBusy(true);
    setActionError(null);
    try {
      if (action === 'stage') await client.gitStage(paths);
      else await client.gitUnstage(paths);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      // The watcher reports the index change too; asking now keeps the row from
      // sitting in the old group until that event lands.
      void cache?.ensureGit(true);
    }
  }

  function toggleRow(row: GitRowItem) {
    const action = actionOf(row.group);
    if (action !== null) void runIndex(action, indexPaths([row], action));
  }

  function focusRow(key: string) {
    setFocused(key);
    for (const el of listRef.current?.querySelectorAll<HTMLElement>('[data-git-key]') ?? []) {
      if (el.dataset.gitKey === key) {
        el.focus();
        break;
      }
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.altKey || e.ctrlKey || e.metaKey || flat.length === 0) return;
    const at = flat.findIndex((r) => r.key === focusKey);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      focusRow(flat[Math.min(flat.length - 1, at + 1)]!.key);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      focusRow(flat[Math.max(0, at - 1)]!.key);
    } else if (e.key === 'Home') {
      e.preventDefault();
      focusRow(flat[0]!.key);
    } else if (e.key === 'End') {
      e.preventDefault();
      focusRow(flat[flat.length - 1]!.key);
    } else if ((e.key === 'Enter' || e.key === ' ') && at >= 0) {
      e.preventDefault();
      select(flat[at]!);
    } else if ((e.key === 's' || e.key === 'S') && !e.shiftKey && at >= 0 && canWrite) {
      e.preventDefault();
      toggleRow(flat[at]!);
    }
  }

  const refresh = (
    <Tip label={t('dock.git.refresh')}>
      <button
        type="button"
        className="btn btn-ghost btn-icon btn-compact"
        aria-label={t('dock.git.refresh')}
        disabled={loading}
        onClick={() => void cache?.ensureGit(true)}
      >
        <RefreshCw size={13} />
      </button>
    </Tip>
  );

  if (status === null) {
    return (
      <div className="dock-git">
        <div className="dock-git-head">
          <span className="dock-git-branch">
            <GitBranch size={13} aria-hidden="true" />
          </span>
          {refresh}
        </div>
        {error !== null ? (
          <EmptyState
            title={errorCode === 'not_git' ? t('dock.git.noGit.title') : t('dock.git.error.title')}
            hint={errorCode === 'not_git' ? t('dock.git.noGit.hint') : error}
          />
        ) : (
          <div className="dock-tree-status" aria-live="polite">
            {t('dock.git.loading')}
          </div>
        )}
      </div>
    );
  }

  if (sections.length === 0) {
    return (
      <div className="dock-git">
        <div className="dock-git-head">
          <span className="dock-git-branch">
            <GitBranch size={13} aria-hidden="true" />
          </span>
          {refresh}
        </div>
        <EmptyState title={t('dock.git.notRepo.title')} hint={t('dock.git.notRepo.hint')} />
      </div>
    );
  }

  // The workspace is the repository: its branch is the page's header, as before.
  // Otherwise the header names how many repositories there are, and each one
  // gets its own header inside the list.
  const single = sections.length === 1 && sections[0]!.path === '' ? sections[0]! : null;
  const truncated = sections.some((s) => s.state.truncated);

  const renderRows = (groups: GitGroups) =>
    GIT_GROUP_ORDER.map((group) => {
      const rows = groups[group];
      if (rows.length === 0) return null;
      const action = canWrite ? actionOf(group) : null;
      const groupLabel = action === 'stage' ? t('dock.git.stageAll') : t('dock.git.unstageAll');
      return (
        <div key={group} role="group" aria-label={t(GROUP_LABEL[group])} className="dock-git-group">
          <div className="dock-git-group-title">
            <span aria-hidden="true">{t(GROUP_LABEL[group])}</span>
            <span className="dock-git-count" aria-hidden="true">
              {rows.length}
            </span>
            {action !== null ? (
              <Tip label={groupLabel}>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon btn-compact dock-git-group-action"
                  aria-label={groupLabel}
                  disabled={busy}
                  onClick={() => void runIndex(action, indexPaths(rows, action))}
                >
                  {action === 'stage' ? <Plus size={13} /> : <Minus size={13} />}
                </button>
              </Tip>
            ) : null}
          </div>
          {rows.map((row) => {
            const slash = row.path.lastIndexOf('/');
            const dir = slash < 0 ? '' : row.path.slice(0, slash);
            const base = row.path.slice(slash + 1);
            const rowAction = canWrite ? actionOf(row.group) : null;
            const rowLabel =
              rowAction === 'stage' ? t('dock.git.stage', { name: base }) : t('dock.git.unstage', { name: base });
            return (
              <div
                key={row.key}
                role="option"
                aria-selected={selectedKey === row.key}
                tabIndex={focusKey === row.key ? 0 : -1}
                data-git-key={row.key}
                className={`dock-tree-row dock-git-row${selectedKey === row.key ? ' is-selected' : ''}`}
                title={row.origPath !== '' ? `${row.origPath} → ${row.path}` : row.path}
                onClick={() => select(row)}
                onFocus={() => setFocused(row.key)}
              >
                <span
                  className={`dock-letter is-${letterTone(row.letter)}`}
                  title={gitLetterLabel(t, row.letter)}
                  aria-label={gitLetterLabel(t, row.letter)}
                >
                  {row.letter}
                </span>
                {row.origPath !== '' ? (
                  <span className="dock-tree-name dock-git-rename">
                    <span className="dock-git-old">{row.origPath}</span>
                    <ArrowRight size={11} aria-hidden="true" />
                    <span>{row.path}</span>
                  </span>
                ) : (
                  <>
                    <span className="dock-tree-name">{base}</span>
                    {dir !== '' ? <span className="dock-tree-parent">{dir}</span> : null}
                  </>
                )}
                {rowAction !== null ? (
                  <button
                    type="button"
                    // Out of the tab order: the listbox owns focus, and `S` on
                    // the focused row is the keyboard path to the same action.
                    tabIndex={-1}
                    className="btn btn-ghost btn-icon btn-compact dock-git-row-action"
                    title={rowLabel}
                    aria-label={rowLabel}
                    disabled={busy}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleRow(row);
                    }}
                  >
                    {rowAction === 'stage' ? <Plus size={13} /> : <Minus size={13} />}
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      );
    });

  return (
    <div className="dock-git">
      {single !== null ? (
        <>
          <div className="dock-git-head">
            <RepoIdentity state={single.state} />
            {refresh}
          </div>
          <RepoMeta state={single.state} />
        </>
      ) : (
        <div className="dock-git-head is-multi">
          <span className="dock-git-branch">
            <GitBranch size={13} aria-hidden="true" />
            <span className="dock-git-branch-name">{t('dock.git.repos.title', { n: sections.length })}</span>
          </span>
          {refresh}
        </div>
      )}
      {error !== null ? (
        <div className="dock-view-banner is-error" role="alert">
          {t('dock.git.error.stale', { message: error })}
        </div>
      ) : null}
      {actionError !== null ? (
        <div className="dock-view-banner is-error" role="alert">
          {t('dock.git.indexFailed', { message: actionError })}
        </div>
      ) : null}
      {truncated ? (
        <div className="dock-view-banner" role="status">
          {t('dock.git.truncated')}
        </div>
      ) : null}

      {/* Tracked / untracked filter. It only ever narrows the unstaged group,
          so it is drawn whenever there are changes, and hidden for a clean
          repo (nothing to filter) and while loading. */}
      {flatAll.length > 0 ? (
        <div className="dock-git-filter" role="group" aria-label={t('dock.git.filter.label')}>
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              className={`dock-seg-btn${filter === f ? ' is-active' : ''}`}
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
            >
              {t(GROUP_FILTER_LABEL[f])}
            </button>
          ))}
        </div>
      ) : null}

      <div ref={listRef} className="dock-git-list" role="listbox" aria-label={t('dock.git.list')} onKeyDown={onKeyDown}>
        {flat.length === 0 ? (
          <EmptyState compact title={flatAll.length === 0 ? t('dock.git.clean') : t('dock.git.filter.empty')} />
        ) : single !== null ? (
          renderRows(visible[0]!.groups)
        ) : (
          visible.map((section) => {
            const count = flattenGroups(section.groups).length;
            return (
              <div key={section.path} role="group" aria-label={section.path} className="dock-git-repo">
                <div className="dock-git-repo-head">
                  <span className="dock-git-repo-name" title={section.path}>
                    {section.path}
                  </span>
                  <RepoIdentity state={section.state} compact />
                </div>
                <RepoMeta state={section.state} compact />
                {section.error !== '' ? (
                  <div className="dock-view-banner is-error" role="alert">
                    {t('dock.git.repos.error', { message: section.error })}
                  </div>
                ) : count === 0 ? (
                  <div className="dock-git-repo-clean">{t('dock.git.clean')}</div>
                ) : (
                  renderRows(section.groups)
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

/** Branch name and short HEAD of one repository. */
function RepoIdentity({ state, compact = false }: { state: GitRepoState; compact?: boolean }) {
  const t = useT();
  const branchLabel = state.detached
    ? t('dock.git.detached')
    : state.branch !== ''
      ? state.branch
      : t('dock.git.noBranch');
  return (
    <div className={`dock-git-id${compact ? ' is-compact' : ''}`}>
      <span className="dock-git-branch" title={branchLabel}>
        <GitBranch size={compact ? 11 : 13} aria-hidden="true" />
        <span className="dock-git-branch-name">{branchLabel}</span>
      </span>
      {state.head !== '' ? <code className="dock-git-head-hash">{state.head}</code> : null}
    </div>
  );
}

/** Upstream, ahead/behind and the state badges of one repository. */
function RepoMeta({ state, compact = false }: { state: GitRepoState; compact?: boolean }) {
  const t = useT();
  return (
    <div className={`dock-git-meta${compact ? ' is-compact' : ''}`}>
      {state.upstream !== '' ? (
        <span className="dock-git-upstream" title={t('dock.git.upstream', { name: state.upstream })}>
          {state.upstream}
        </span>
      ) : null}
      {state.ahead > 0 ? (
        <span className="dock-git-sync" title={t('dock.git.ahead', { n: state.ahead })}>
          ↑{state.ahead}
        </span>
      ) : null}
      {state.behind > 0 ? (
        <span className="dock-git-sync" title={t('dock.git.behind', { n: state.behind })}>
          ↓{state.behind}
        </span>
      ) : null}
      {state.unborn ? <Badge tone="info" dot={false}>{t('dock.git.unborn')}</Badge> : null}
      {state.detached ? <Badge tone="warning" dot={false}>{t('dock.git.detachedBadge')}</Badge> : null}
      {state.operation !== '' ? (
        <Badge tone="warning" dot={false}>
          {t('dock.git.operation', { name: state.operation })}
        </Badge>
      ) : null}
    </div>
  );
}
