/**
 * The context timeline: one point per successful model call, built from the
 * `model_call` audit records as they arrive.
 *
 * Each record carries `context` — the request's estimated parts and the
 * budget's own estimate, taken when the payload was built (`internal/agent`
 * `requestComposition`) — beside the provider's measured `prompt_tokens`. So a
 * point is "what we thought we sent" next to "what the provider counted", for
 * the same request.
 *
 * Flags mark what happened **before** a request: a compaction or a degradation
 * lands as its own event between two calls, and is attached to the next point,
 * because that is the bar it changed. A model switch is read off the records
 * themselves (the model differs from the previous point's).
 *
 * Pure on purpose: the store only holds the result, and every rule here is
 * invisible in a window when wrong.
 */
import type { ContextPart } from '@/protocol/types';
import type { LooseEvent } from '@/state/entries';

export type TimelineFlag = 'compacted' | 'degraded' | 'model' | 'skill';

/**
 * The `skill_action` values that change what the next request carries. The
 * load_skill tool passes them through on its `tool_result` record
 * (`internal/tools/builtin/skills.go`); `already`, `full`, `unknown` and
 * `catalog` change nothing and are not flags.
 */
const SKILL_CHANGES: ReadonlySet<string> = new Set(['load', 'unload']);

function addPending(timeline: ContextTimeline, flag: TimelineFlag): ContextTimeline {
  if (timeline.pending.includes(flag)) return timeline;
  return { ...timeline, pending: [...timeline.pending, flag] };
}

export interface TimelinePoint {
  runId: string;
  step: number;
  model: string | null;
  /** The budget's estimate for this request. */
  estimated: number;
  /** The provider's count. `null` when the call reported no usage. */
  measured: number | null;
  /** Largest first, as the runtime sent them. */
  parts: ContextPart[];
  flags: TimelineFlag[];
}

export interface ContextTimeline {
  points: TimelinePoint[];
  /** Flags seen since the last point, waiting for the next one. */
  pending: TimelineFlag[];
}

/** Enough for a long session; older points fall off the front. */
export const TIMELINE_LIMIT = 200;

export const EMPTY_TIMELINE: ContextTimeline = { points: [], pending: [] };

function partsOf(value: unknown): ContextPart[] | null {
  if (!Array.isArray(value)) return null;
  const parts: ContextPart[] = [];
  for (const row of value) {
    if (row === null || typeof row !== 'object') continue;
    const { key, tokens } = row as { key?: unknown; tokens?: unknown };
    if (typeof key === 'string' && typeof tokens === 'number' && tokens > 0) {
      parts.push({ key, tokens });
    }
  }
  return parts;
}

/**
 * Folds one event into the timeline. Returns the same object when the event
 * says nothing about it, so a store patch can be skipped by identity.
 */
export function reduceTimeline(timeline: ContextTimeline, ev: LooseEvent): ContextTimeline {
  if (ev.child === true) return timeline;

  if (ev.kind === 'context_compacted' || ev.kind === 'context_degraded') {
    return addPending(timeline, ev.kind === 'context_compacted' ? 'compacted' : 'degraded');
  }

  // A skill loaded or unloaded: its body enters (or leaves) the trailing note
  // from the next request on, so the flag goes on that request's column.
  if (ev.kind === 'tool_result') {
    const action = ev.skill_action;
    if (ev.status === 'ok' && typeof action === 'string' && SKILL_CHANGES.has(action)) {
      return addPending(timeline, 'skill');
    }
    return timeline;
  }

  if (ev.kind !== 'model_call' || ev.status !== 'ok') return timeline;
  const composition = ev.context;
  if (composition === null || typeof composition !== 'object') return timeline;
  const { estimated_tokens: estimated, parts: rawParts } = composition as {
    estimated_tokens?: unknown;
    parts?: unknown;
  };
  const parts = partsOf(rawParts);
  if (typeof estimated !== 'number' || parts === null) return timeline;

  const model = typeof ev.model === 'string' && ev.model !== '' ? ev.model : null;
  const previous = timeline.points[timeline.points.length - 1];
  const flags = [...timeline.pending];
  if (previous !== undefined && model !== null && previous.model !== null && previous.model !== model) {
    flags.push('model');
  }

  const point: TimelinePoint = {
    runId: ev.run_id,
    step: ev.step,
    model,
    estimated,
    measured: typeof ev.prompt_tokens === 'number' ? ev.prompt_tokens : null,
    parts,
    flags,
  };
  const points = [...timeline.points, point];
  return {
    points: points.length > TIMELINE_LIMIT ? points.slice(points.length - TIMELINE_LIMIT) : points,
    pending: [],
  };
}

export interface PartDelta {
  key: string;
  /** Tokens now minus tokens in the previous request; parts absent on one side count as 0. */
  delta: number;
}

export interface TimelineDelta {
  total: number;
  /** Parts that appeared in this request and not in the previous one. */
  added: string[];
  /** Parts present in the previous request and gone in this one. */
  removed: string[];
  parts: PartDelta[];
}

/**
 * The last request against the one before it, or `null` with fewer than two
 * points. Sorted by the size of the change, largest first, zero changes dropped.
 */
export function lastDelta(timeline: ContextTimeline): TimelineDelta | null {
  const n = timeline.points.length;
  if (n < 2) return null;
  const now = timeline.points[n - 1];
  const before = timeline.points[n - 2];
  const a = new Map(before.parts.map((part) => [part.key, part.tokens]));
  const b = new Map(now.parts.map((part) => [part.key, part.tokens]));
  const keys = new Set([...a.keys(), ...b.keys()]);
  const parts: PartDelta[] = [];
  const added: string[] = [];
  const removed: string[] = [];
  for (const key of keys) {
    const delta = (b.get(key) ?? 0) - (a.get(key) ?? 0);
    if (!a.has(key)) added.push(key);
    if (!b.has(key)) removed.push(key);
    if (delta !== 0) parts.push({ key, delta });
  }
  parts.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
  return { total: now.estimated - before.estimated, added, removed, parts };
}
