/**
 * `ui(track)` payloads, read leniently.
 *
 * The runtime is the only author of these shapes, but the two ends upgrade on
 * their own schedule: a field this build does not know is ignored and a field it
 * expects but does not find reads as its empty value, never as a throw. A row
 * that cannot even name its Track (`id`) is dropped — there is nothing to draw it
 * under.
 */
import type {
  TrackBudget,
  TrackContextFile,
  TrackDetail,
  TrackProblem,
  TrackRefFile,
  TrackResourceFile,
  TrackSessionFile,
  TrackStatus,
  TrackSummary,
} from '@/protocol/types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

function statusOf(value: unknown): TrackStatus {
  return value === 'paused' || value === 'archived' ? value : 'active';
}

/** One `tracks[]` row. A broken Track arrives as `{id, broken}` with nothing else. */
export function projectTrackSummary(raw: unknown): TrackSummary | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id);
  if (id === '') return null;
  return {
    id,
    title: str(raw.title),
    status: statusOf(raw.status),
    created_at_ms: num(raw.created_at_ms),
    updated_at_ms: num(raw.updated_at_ms),
    archived_at_ms: num(raw.archived_at_ms),
    context_file_count: num(raw.context_file_count),
    context_bytes: num(raw.context_bytes),
    resource_file_count: num(raw.resource_file_count),
    resource_bytes: num(raw.resource_bytes),
    // Protocol 27. A runtime below it sends none of these: off, and nothing there.
    history_injection: raw.history_injection === true,
    session_file_count: num(raw.session_file_count),
    session_bytes: num(raw.session_bytes),
    broken: str(raw.broken),
  };
}

export function projectTrackList(raw: unknown): TrackSummary[] {
  if (!Array.isArray(raw)) return [];
  const out: TrackSummary[] = [];
  for (const row of raw) {
    const item = projectTrackSummary(row);
    if (item !== null) out.push(item);
  }
  return out;
}

function projectBudget(raw: unknown): TrackBudget {
  const r = isRecord(raw) ? raw : {};
  return { used: num(r.used), limit: num(r.limit), estimated: true, over: r.over === true };
}

/** `messages` is -1 when unknown, so a missing key must not read as 0 messages. */
const messagesOf = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : -1;

function projectSessionFiles(raw: unknown): TrackSessionFile[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).map((file) => ({
    path: str(file.path),
    session_id: str(file.session_id),
    size: num(file.size),
    mtime_ms: num(file.mtime_ms),
    generated_at_ms: num(file.generated_at_ms),
    messages: messagesOf(file.messages),
    edited: file.edited === true,
    stale: file.stale === true,
    member: file.member === true,
    injected: file.injected === true,
    problem: str(file.problem),
  }));
}

function projectProblems(raw: unknown): TrackProblem[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).map((row) => ({
    path: str(row.path),
    code: str(row.code),
    message: str(row.message),
  }));
}

/** The detail, or `null` when there is none (`detail: null` is a normal answer). */
export function projectTrackDetail(raw: unknown): TrackDetail | null {
  const summary = projectTrackSummary(raw);
  if (summary === null || !isRecord(raw)) return null;
  const context: TrackContextFile[] = Array.isArray(raw.context_files)
    ? raw.context_files.filter(isRecord).map((file) => ({
        path: str(file.path),
        size: num(file.size),
        mtime_ms: num(file.mtime_ms),
        injected: file.injected === true,
        problem: str(file.problem),
      }))
    : [];
  const resources: TrackResourceFile[] = Array.isArray(raw.resource_files)
    ? raw.resource_files.filter(isRecord).map((file) => ({
        path: str(file.path),
        size: num(file.size),
        mtime_ms: num(file.mtime_ms),
      }))
    : [];
  const refs: TrackRefFile[] = Array.isArray(raw.ref_files)
    ? raw.ref_files.filter(isRecord).map((file) => ({
        path: str(file.path),
        size: num(file.size),
        mtime_ms: num(file.mtime_ms),
        missing: file.missing === true,
      }))
    : [];
  return {
    ...summary,
    root: str(raw.root),
    context_files: context,
    resource_files: resources,
    ref_files: refs,
    session_files: projectSessionFiles(raw.session_files),
    budget: projectBudget(raw.budget),
    history_budget: projectBudget(raw.history_budget),
    problems: projectProblems(raw.problems),
    injection_text: str(raw.injection_text),
  };
}

/** The list row a detail stands for, so a detail alone can keep the list fresh. */
export function summaryOf(detail: TrackDetail): TrackSummary {
  return {
    id: detail.id,
    title: detail.title,
    status: detail.status,
    created_at_ms: detail.created_at_ms,
    updated_at_ms: detail.updated_at_ms,
    archived_at_ms: detail.archived_at_ms,
    context_file_count: detail.context_file_count,
    context_bytes: detail.context_bytes,
    resource_file_count: detail.resource_file_count,
    resource_bytes: detail.resource_bytes,
    history_injection: detail.history_injection,
    session_file_count: detail.session_file_count,
    session_bytes: detail.session_bytes,
    broken: detail.broken,
  };
}

/** `error` as the panel shows it. */
export function projectTrackError(raw: unknown): { code: string; message: string } | null {
  if (!isRecord(raw)) return null;
  const message = str(raw.message);
  const code = str(raw.code);
  if (message === '' && code === '') return null;
  return { code, message };
}
