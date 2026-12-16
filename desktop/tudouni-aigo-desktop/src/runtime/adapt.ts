/**
 * The projection layer: real protocol -> the shapes the interface draws.
 *
 * It is a set of **pure functions**, and that is the whole point: every number
 * on screen stays traceable to a protocol message, and the interface's entry
 * points do not move when the wire does.
 *
 * Two rules, both from §5.4 of the design:
 *   - **No default fallbacks.** If a fact is not in the protocol, the view model
 *     says "unknown" (null) rather than inventing a number. A plausible wrong
 *     value is worse than a visible gap.
 *   - **No derivation of runtime facts.** Job states, dispositions, session
 *     progress and previews are computed by the runtime. This file maps, it does
 *     not decide.
 */

import type {
  AgentsMdRow,
  CompactionResult,
  ContextLedger,
  GoalSnapshot,
  InitMsg,
  JobRow,
  McpRow,
  ModelAlias,
  ModelCatalogRow,
  PermissionScope,
  RiskLevel,
  RiskScopeRow,
  SessionListItem,
  SessionMessage,
  SshRow,
  SkillCatalogRow,
  SkillPointer,
  StatusGroup,
  SubagentDoneRow,
  SubagentRow,
  TerminalRow,
  TodoRow,
  TodoStatus,
  ToolRow,
  UiCompactedMsg,
  UiContextMsg,
  UiMcpMsg,
  UiSkillsMsg,
  UiStateMsg,
  UiStatusMsg,
  UiTicketReportMsg,
  TicketBindAttachment,
  UiTicketNoteMsg,
  UiTicketTurnEndMsg,
  UiToolsMsg,
} from '@/protocol/types';
import type { NoteOpFact, Report, TurnEnd } from '@/ticket/model';

/* ============================================================
   The status bar's coarse phase
   ============================================================ */

/** Mirrors the TUI's vocabulary so both front ends read the same way. */
export type Phase =
  | 'booting'
  | 'idle'
  | 'running'
  | 'done'
  | 'step_limit'
  | 'failed'
  | 'interrupted'
  /** The turn finished with no text at all. Not a failure, and not "done"
   *  either: "Done" over a blank body reads as "your answer was lost". */
  | 'empty'
  /** The turn was cut off because the runtime process went away. Its own word:
   *  "Done" would claim the answer finished, and "Failed" would blame the
   *  model. */
  | 'runtime_gone';

/**
 * Map a `run_finished.stop_reason` onto the phase.
 *
 * The distinctions are the ones a reader acts on: "finished", "hit the step
 * limit", "you stopped it" and "the model failed" must not share a word.
 *
 * `empty_response` gets its own phase. It is not a failure — nothing errored —
 * but "Done" over a blank turn is a lie the reference front end explicitly
 * refuses to tell (`internal/frontends/tui/model.go:956`: "the only thing that
 * makes the fixed wording readable is a line saying that the blank space is the
 * whole story"). Reading "Done" over an empty body, a person concludes their
 * answer was lost.
 */
export function phaseFromStopReason(reason: string): Phase {
  switch (reason) {
    case 'max_steps':
      return 'step_limit';
    case 'cancelled':
      return 'interrupted';
    case 'model_error':
    case 'model_fatal':
      return 'failed';
    case 'empty_response':
      return 'empty';
    // Synthesized by `settleAbandonedTurn`, not by the runtime: it is what the
    // turn head is closed with when the child disappears mid-turn.
    case 'runtime_exited':
      return 'runtime_gone';
    default:
      return 'done';
  }
}

/* ============================================================
   View-model shapes
   ============================================================ */

export interface VmGoal {
  /** False when the runtime sent the empty shape. The key is always present. */
  present: boolean;
  id: string;
  objective: string;
  phase: string;
  roundsText: string;
  armed: boolean;
  limitReached: boolean;
  blockedCode: string;
  blockedMessage: string;
}

export interface VmTask {
  content: string;
  status: TodoStatus;
}

export interface VmSkill {
  name: string;
  digest: string;
  /** From the first snapshot's catalog, which is the only place it lives. */
  description: string | null;
}

export interface VmJob {
  id: string;
  command: string;
  state: JobRow['state'];
  seconds: number;
  exitCode: number | null;
  /** `running` or `uncollected` — the two states that mean "somebody still has
   *  to look at this". Computed by the runtime, carried through unchanged. */
  outstanding: boolean;
  /** The one that fails silently: the command finished and nobody read it. */
  uncollected: boolean;
}

export interface VmSubagent {
  id: string;
  label: string;
  model: string;
  provider: string;
  depth: number;
  seconds: number;
  steps: number;
  toolCalls: number;
  activity: string;
  /** True when the delegation outlives the turn that started it. */
  background: boolean;
}

export interface VmSubagentDone {
  id: string;
  label: string;
  model: string;
  provider: string;
  depth: number;
  seconds: number;
  steps: number;
  toolCalls: number;
  activity: string;
  /**
   * `uncollected` = the answer is waiting for the parent's collect tool;
   * `collected` = it was read, and the row stays as history like a done job.
   */
  state: 'running' | 'uncollected' | 'collected';
  /** How the child ended; empty while still running. */
  stopReason: string;
}

export interface VmMcp {
  name: string;
  state: McpRow['state'];
  tools: number;
  where: string;
  /** Only present on a `failed` row. */
  error: string | null;
}

export interface VmRiskScope {
  risk: RiskScopeRow['risk'];
  disposition: RiskScopeRow['disposition'];
}

export interface VmAgentsMd {
  path: string;
  lines: number;
  status: string;
  problem: string | null;
}

export interface VmTool {
  name: string;
  risk: ToolRow['risk'];
  disposition: ToolRow['disposition'];
  parallelSafe: boolean;
  interactive: boolean;
  external: boolean;
  granted: boolean;
  command: string | null;
}

/**
 * A registry row as the handshake carries it.
 *
 * It is narrower than a `ui(tools)` row on purpose: `init` says what the tool
 * *is* (risk, whether it holds the input, whether it leaves the machine), while
 * `ui(tools)` adds what the runtime has since *decided* about it
 * (`disposition`, `granted`, `command`). The missing ones stay null until
 * `ui(tools)` answers — never guessed.
 */
export interface VmInitTool {
  name: string;
  risk: RiskLevel | null;
  parallelSafe: boolean;
  interactive: boolean;
}

export interface VmModel {
  provider: string;
  id: string;
  label: string;
  /** Null when the catalogue does not name a window. Never guessed. */
  window: number | null;
  summary: string;
  note: string;
  vision: boolean;
  current: boolean;
  effort: string;
  effortLevels: string[];
}

export interface VmSessionListItem {
  id: string;
  messages: number;
  steps: number;
  /** Ready-made progress text; empty means no tasks. */
  todos: string;
  /** Empty means the session never spoke. */
  preview: string;
  /** Epoch **seconds**, or null when unreadable. */
  modifiedAt: number | null;
  /**
   * Whether this session is archived.
   *
   * Always present, never optional — the library's archive filter needs the fact
   * on every row. Whether archived rows are in the list at all is the request's
   * `filter`; the rail hides them by this flag regardless, so the list is drawn
   * the same way no matter which filter the last request used.
   */
  archived: boolean;
  /**
   * Whether this session is starred (protocol 23). Read leniently: a runtime
   * below 23 sends no such key, and that is "not starred", not a fault.
   */
  starred: boolean;
  /** The user's own name for the session; empty when there is none (protocol 23). */
  title: string;
  /** The Track the session belongs to (protocol 24); `null` when it has none or
   *  the runtime predates Track. */
  trackId: string | null;
}

export interface VmCompaction {
  status: string;
  folded: number;
  totalFolded: number;
  summaryId: string;
  summaryChars: number;
  generation: number;
  before: number | null;
  after: number | null;
  durationMs: number | null;
}

/** The context ledger, with "unknown" kept distinct from zero. */
export interface VmContext {
  present: boolean;
  used: number | null;
  window: number | null;
  percent: number | null;
  estimatedTokens: number | null;
  limitTokens: number | null;
  compactThreshold: number | null;
  artifacts: number | null;
  items: number | null;
  open: number | null;
  removed: number | null;
  pinned: number | null;
  /** A **count** of degraded items (`len(LastDegraded)`), or null when the
   *  ledger did not say. Zero and "unknown" are different statements. */
  degraded: number | null;
  messages: number | null;
  active: boolean | null;
  folded: number | null;
  summaryChars: number | null;
}

/** The permission facts, all of them runtime-computed. */
export interface VmPermissionScope {
  autopilot: boolean;
  /** Only non-default entries; an ordinary run sends none of them. */
  autoApprove: string[];
  autoApproveTools: string[];
  denyTools: string[];
  shellAllow: string[];
  grantedTools: string[];
  grantedPrefixes: string[];
  deniedTools: string[];
  riskScope: VmRiskScope[];
}

/**
 * The last turn's wall-time breakdown, projected from `ui(status).status.timing`.
 *
 * Per turn, not cumulative: the panel that reads it is opened from the status
 * bar's turn chip, and its total (`runMs`) is that chip's own number. All
 * fields are milliseconds; `unattributed` is what nothing measured of the
 * turn. Null when the runtime sent `null` — no turn has run yet — which the
 * panel renders as an empty state, never as a row of zeroes.
 */
export interface VmTiming {
  runMs: number;
  modelMs: number;
  toolMs: number;
  waitedMs: number;
  humanMs: number;
  backoffMs: number;
  savedMs: number;
  unattributed: number;
}

export interface VmStatus {
  counters: Record<string, number>;
  usage: Record<string, number>;
  meta: StatusGroup['meta'] | null;
  lastPromptTokens: number | null;
  /** The window `status` reports. It travels with the usage numbers. */
  window: number | null;
  /** Protocol 5. Null before a turn has run. */
  timing: VmTiming | null;
}

/** One `ui(state)` snapshot, projected. */
export interface VmState {
  todos: VmTask[];
  skills: VmSkill[];
  /** First snapshot only; the later ones omit it on purpose. */
  skillCatalog: SkillCatalogRow[];
  jobs: VmJob[];
  subagents: VmSubagent[];
  subagentsDone: VmSubagentDone[];
  mcp: VmMcp[];
  goal: VmGoal;
  riskScope: VmRiskScope[];
  agentsMd: VmAgentsMd[];
  messages: number;
  steps: number;
  model: string;
  modelProvider: string;
  modelWindow: number | null;
  thinking: boolean;
  effort: string;
  effortLevels: string[];
  autopilot: boolean;
  permission: VmPermissionScope;
  /**
   * The workspace's terminals, carried on every snapshot.
   *
   * Read here rather than ignored, and that is the whole point of the field: the
   * runtime sends the **full list** on every `ui(state)` so that a front end
   * which started after a shell was created — or which simply lost a message —
   * learns about it from the next snapshot instead of never. Declaring it on the
   * wire type and projecting it nowhere left that promise empty: the bucket's
   * list only ever changed when somebody happened to open the panel.
   */
  terminals: TerminalRow[];
  /**
   * The workspace's SSH remote sessions, carried on every snapshot — the same
   * snapshot-restated list `terminals` is, from `internal/runtime/ssh.go`.
   * Passed through, not reshaped: a row is the runtime's, and a copy built
   * field by field here would be a second description of it that drifts the
   * first time the runtime adds one.
   */
  ssh: SshRow[];
  /**
   * The count of memory proposals waiting for review, carried on every snapshot
   * (protocol 8, from `internal/runtime/memory.go` `memoryPending`).
   *
   * `null` rather than `0` when the key is absent: a runtime below 8 never
   * sends it, and "the runtime did not say" is not the same statement as
   * "the queue is empty" — the latter would hide a queue the runtime is
   * holding. The badge falls back to the panel snapshot in that case.
   */
  memoryPending: number | null;
}

/* ============================================================
   Projections
   ============================================================ */

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function bool(value: unknown): boolean {
  return value === true;
}

/** Narrow a wire string to a risk level. Anything else is unknown, not "low". */
export function riskLevel(value: unknown): RiskLevel | null {
  return value === 'low' || value === 'medium' || value === 'high' ? value : null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : [];
}

export function projectGoal(raw: GoalSnapshot | undefined): VmGoal {
  if (!raw) {
    return {
      present: false,
      id: '',
      objective: '',
      phase: '',
      roundsText: '',
      armed: false,
      limitReached: false,
      blockedCode: '',
      blockedMessage: '',
    };
  }
  const objective = str(raw.objective);
  return {
    // The runtime always sends the key; the empty shape is how it says "none".
    present: objective !== '' || str(raw.id) !== '',
    id: str(raw.id),
    objective,
    phase: str(raw.phase),
    roundsText: str(raw.rounds_text),
    armed: bool(raw.armed),
    limitReached: bool(raw.limit_reached),
    blockedCode: str(raw.blocked_code),
    blockedMessage: str(raw.blocked_message),
  };
}

export function projectTodos(rows: TodoRow[] | undefined): VmTask[] {
  return (rows ?? []).map((row) => ({
    content: str(row.content),
    status: row.status,
  }));
}

/**
 * Merge the two skill sources.
 *
 * `ui(state).skills` is pointers only (`name` + `digest`) — the body is L2 and
 * needs a tool call. The description lives in the first snapshot's
 * `skill_catalog`. Neither list alone answers "which skills are loaded, and what
 * are they", so the panel reads both.
 */
export function projectSkills(
  pointers: SkillPointer[] | undefined,
  catalog: SkillCatalogRow[] | undefined,
): VmSkill[] {
  const described = new Map<string, string>();
  for (const row of catalog ?? []) described.set(str(row.name), str(row.description));
  return (pointers ?? []).map((row) => ({
    name: str(row.name),
    digest: str(row.digest),
    description: described.get(str(row.name)) ?? null,
  }));
}

export function projectJobs(rows: JobRow[] | undefined): VmJob[] {
  return (rows ?? []).map((row) => {
    const state = row.state;
    return {
      id: str(row.id),
      command: str(row.command),
      state,
      seconds: num(row.seconds) ?? 0,
      exitCode: num(row.exit_code),
      outstanding: state === 'running' || state === 'uncollected',
      uncollected: state === 'uncollected',
    };
  });
}

export function projectSubagents(rows: SubagentRow[] | undefined): VmSubagent[] {
  return (rows ?? []).map((row) => ({
    id: str(row.id),
    label: str(row.label),
    model: str(row.model),
    provider: str(row.provider),
    depth: num(row.depth) ?? 0,
    seconds: num(row.seconds) ?? 0,
    steps: num(row.steps) ?? 0,
    toolCalls: num(row.tool_calls) ?? 0,
    activity: str(row.activity),
    background: bool(row.background),
  }));
}

/**
 * Background delegations, newest first. The `running` half of this list is the
 * same rows the running panel already shows (one delegation, one place); the
 * `uncollected` half is the new fact — a finished child whose answer the
 * parent has not read yet.
 */
export function projectSubagentsDone(rows: SubagentDoneRow[] | undefined): VmSubagentDone[] {
  return (rows ?? []).map((row) => ({
    id: str(row.id),
    label: str(row.label),
    model: str(row.model),
    provider: str(row.provider),
    depth: num(row.depth) ?? 0,
    seconds: num(row.seconds) ?? 0,
    steps: num(row.steps) ?? 0,
    toolCalls: num(row.tool_calls) ?? 0,
    activity: str(row.activity),
    // An unknown state reads as `running`: an older runtime only ever sent the
    // two, and a row that claims "still going" is the safe misreading.
    state: row.state === 'uncollected' || row.state === 'collected' ? row.state : 'running',
    stopReason: str(row.stop_reason),
  }));
}

export function projectMcp(rows: McpRow[] | undefined): VmMcp[] {
  return (rows ?? []).map((row) => ({
    name: str(row.name),
    state: row.state,
    tools: num(row.tools) ?? 0,
    where: str(row.where),
    error: typeof row.error === 'string' && row.error !== '' ? row.error : null,
  }));
}

export function projectRiskScope(rows: RiskScopeRow[] | undefined): VmRiskScope[] {
  return (rows ?? []).map((row) => ({ risk: row.risk, disposition: row.disposition }));
}

export function projectAgentsMd(rows: AgentsMdRow[] | undefined): VmAgentsMd[] {
  return (rows ?? []).map((row) => ({
    path: str(row.path),
    lines: num(row.lines) ?? 0,
    status: str(row.status),
    problem: typeof row.problem === 'string' && row.problem !== '' ? row.problem : null,
  }));
}

export function projectTools(rows: ToolRow[] | undefined): VmTool[] {
  return (rows ?? []).map((row) => ({
    name: str(row.name),
    risk: row.risk,
    disposition: row.disposition,
    parallelSafe: bool(row.parallel_safe),
    interactive: bool(row.interactive),
    external: bool(row.external),
    granted: bool(row.granted),
    command: typeof row.command === 'string' ? row.command : null,
  }));
}

export function projectModels(catalog: { models?: ModelCatalogRow[] } | undefined): VmModel[] {
  return (catalog?.models ?? []).map((row) => ({
    provider: str(row.provider),
    id: str(row.id),
    label: str(row.label),
    window: num(row.window),
    summary: str(row.summary),
    note: str(row.note),
    vision: bool(row.vision),
    current: bool(row.current),
    effort: str(row.effort),
    effortLevels: strings(row.effort_levels),
  }));
}

/**
 * Session list rows.
 *
 * The sort key is creation time and it is not in the payload, so the order the
 * runtime sent is preserved; `modifiedAt` is what gets *shown* ("last talked
 * to"), and it is a different fact from the order.
 */
export function projectSessionList(items: SessionListItem[] | undefined): VmSessionListItem[] {
  return (items ?? []).map((row) => ({
    id: str(row.session_id),
    messages: num(row.messages) ?? 0,
    steps: num(row.steps) ?? 0,
    todos: str(row.todos),
    preview: str(row.preview),
    modifiedAt: num(row.modified_at),
    // `bool` rather than a truthiness test: the runtime always sends it, and a
    // missing key would otherwise read as false — which would silently hide an
    // archived session from the library's Archived tab.
    archived: bool(row.archived),
    // Lenient on purpose: a remote workspace may run a runtime from before
    // protocol 23, whose rows carry neither key.
    starred: bool(row.starred),
    title: str(row.title),
    // Lenient for the same reason: a runtime below protocol 24 sends no key.
    trackId: typeof row.track_id === 'string' && row.track_id !== '' ? row.track_id : null,
  }));
}

export function projectCompaction(raw: CompactionResult | undefined): VmCompaction | null {
  if (!raw) return null;
  return {
    status: str(raw.status),
    folded: num(raw.folded) ?? 0,
    totalFolded: num(raw.total_folded) ?? 0,
    summaryId: str(raw.summary_id),
    summaryChars: num(raw.summary_chars) ?? 0,
    generation: num(raw.generation) ?? 0,
    before: num(raw.before),
    after: num(raw.after),
    durationMs: num(raw.duration_ms),
  };
}

function projectLedger(ledger: ContextLedger | undefined): Partial<VmContext> {
  if (!ledger) return {};
  return {
    estimatedTokens: num(ledger.estimated_tokens),
    limitTokens: num(ledger.limit_tokens),
    compactThreshold: num(ledger.compact_threshold),
    artifacts: num(ledger.artifacts),
    items: num(ledger.items),
    open: num(ledger.open),
    removed: num(ledger.removed),
    pinned: num(ledger.pinned),
    // A count on the wire (`len(LastDegraded)`), so null means "unknown" and 0
    // means "none degraded" — two different statements.
    degraded: num(ledger.degraded),
  };
}

const EMPTY_CONTEXT: VmContext = {
  present: false,
  used: null,
  window: null,
  percent: null,
  estimatedTokens: null,
  limitTokens: null,
  compactThreshold: null,
  artifacts: null,
  items: null,
  open: null,
  removed: null,
  pinned: null,
  degraded: null,
  messages: null,
  active: null,
  folded: null,
  summaryChars: null,
};

/** The percentage is only computed when the window is known. */
function usagePercent(used: number | null, window: number | null): number | null {
  if (used === null || window === null || window <= 0) return null;
  return used / window;
}

export function projectContext(msg: UiContextMsg): VmContext {
  // Everything lives inside the "context feature" container: the ledger is
  // `msg.context.context`, and `window` / `messages` / `active` / `folded` sit
  // beside it on that same container.
  //
  // This shape is not inferred — it is what the runtime sends, frozen in
  // `tests/fixtures/opening.jsonl`:
  //
  //   {"v":1,"t":"ui","kind":"context","context":{
  //      "context":{"estimated_tokens":3791,…},"window":1000000,"messages":1}}
  //
  // Reading the ledger off `msg.context` (one level too high) is what made every
  // number in the panel `unknown`.
  const feature = msg.context;
  const ledger = projectLedger(feature?.context);
  const window = num(feature?.window);
  const used = ledger.estimatedTokens ?? null;
  return {
    ...EMPTY_CONTEXT,
    ...ledger,
    // Absent inner object = no context management here, which is not the same
    // as a ledger full of zeroes.
    present: feature?.context !== undefined,
    used,
    window,
    percent: usagePercent(used, window),
    messages: num(feature?.messages),
    active: typeof feature?.active === 'boolean' ? feature.active : null,
    folded: num(feature?.folded),
    summaryChars: num(feature?.summary_chars),
  };
}

/**
 * The live permission facts.
 *
 * What is *not* here matters: the config-level scope (`auto_approve`,
 * `auto_approve_tools`, `shell_allow`) travels on `init` and `ui(status).meta`
 * only, because those are the messages that carry the configuration. A snapshot
 * has the runtime's live answers instead — the granted lists and the risk scope
 * — and those are the ones that change while a session runs.
 */
export function projectState(msg: UiStateMsg): VmState {
  const permission: VmPermissionScope = {
    autopilot: bool(msg.autopilot),
    autoApprove: [],
    autoApproveTools: [],
    denyTools: strings(msg.denied_tools),
    shellAllow: [],
    grantedTools: strings(msg.granted_tools),
    grantedPrefixes: strings(msg.granted_prefixes),
    deniedTools: strings(msg.denied_tools),
    riskScope: projectRiskScope(msg.risk_scope),
  };
  return {
    todos: projectTodos(msg.todos),
    skills: projectSkills(msg.skills, msg.skill_catalog),
    skillCatalog: msg.skill_catalog ?? [],
    jobs: projectJobs(msg.jobs),
    subagents: projectSubagents(msg.subagents),
    subagentsDone: projectSubagentsDone(msg.subagents_done),
    mcp: projectMcp(msg.mcp),
    goal: projectGoal(msg.goal),
    riskScope: projectRiskScope(msg.risk_scope),
    agentsMd: projectAgentsMd(msg.agents_md),
    messages: num(msg.messages) ?? 0,
    steps: num(msg.steps) ?? 0,
    model: str(msg.model),
    modelProvider: str(msg.model_provider),
    modelWindow: num(msg.model_window),
    thinking: bool(msg.thinking),
    effort: str(msg.effort),
    effortLevels: strings(msg.effort_levels),
    autopilot: bool(msg.autopilot),
    permission,
    // Passed through, not reshaped: a row is the runtime's, and building a copy
    // field by field here would be a second description of it that drifts the
    // first time the runtime adds one.
    terminals: Array.isArray(msg.terminals) ? msg.terminals : [],
    // Same passthrough as `terminals`, same reasoning: the full list rides on
    // every snapshot, so a front end that started after a connection was opened
    // learns about it from the next one instead of never.
    ssh: Array.isArray(msg.ssh) ? msg.ssh : [],
    // `num` gives `null` for an absent key, which is the honest answer for a
    // runtime below 8: it does not count the queue, so neither may the badge.
    memoryPending: num(msg.memory_pending),
  };
}

/**
 * The `init` handshake, projected.
 *
 * Note what is *not* here: a product version, a locale, a user name, a theme
 * list. The protocol carries none of them (§5.3). The desktop's own version is
 * its own business; the runtime's version comes from `--version`; the greeting's
 * user name comes from the OS; and there is exactly one theme, the system's.
 */
export interface VmInit {
  sessionId: string;
  resumed: boolean;
  workspace: string;
  model: string;
  provider: string;
  thinking: boolean;
  effort: string;
  effortLevels: string[];
  models: VmModel[];
  /** Names the runtime accepts that are not in the list. They are still
   *  callable, and the panel shows them labelled rather than hiding them. */
  modelAliases: ModelAlias[];
  maxSteps: number;
  stream: boolean;
  contextTokens: number | null;
  auditPath: string;
  permissions: PermissionScope;
  /**
   * `init.tools[]` — name, risk, parallel_safe, interactive.
   *
   * The handshake's registry is the **only** place these facts exist until
   * `ui(tools)` is asked for. `tool_call` events carry no risk of their own, so
   * without this the risk badge is permanently unknown on every tool row.
   */
  tools: VmInitTool[];
  notices: Array<{ level: 'info' | 'warn'; code: string; text: string }>;
  protocol: number;
  /** The Ticket the session is bound to, or `null`. A runtime that predates
   *  protocol 18 sends no key at all, which is the same statement. */
  ticket: VmInitTicket | null;
  /** The Track the session belongs to (protocol 24), or `null`. */
  track: SessionTrack | null;
}

/** What a session knows about its own Track: `init.track` and the answer to
 *  `track_bind`. `status` is `missing` when the Track directory is gone. */
export interface SessionTrack {
  id: string;
  title: string;
  /** `broken`: the directory is there but `track.json` is unreadable. Unlike
   *  `missing`, the runtime keeps the binding so a repaired Track comes back. */
  status: 'active' | 'paused' | 'archived' | 'missing' | 'broken';
}

/** `init.track` / `ui(track).bound`, projected. `null` for anything that is not
 *  a well-formed binding — a malformed one is "not in a Track", never a guess. */
export function projectSessionTrack(raw: unknown): SessionTrack | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id);
  if (id === '') return null;
  const status =
    r.status === 'active' || r.status === 'paused' || r.status === 'archived' || r.status === 'broken'
      ? r.status
      : 'missing';
  return { id, title: str(r.title), status };
}

/** `init.ticket`, projected: the binding and every report the session made. */
export interface VmInitTicket {
  id: string;
  title: string;
  brief: string;
  reports: Report[];
  /** Always an array; `[]` from a runtime that predates protocol 21. */
  turnEnds: TurnEnd[];
  /** Always an array; `[]` from a runtime that predates protocol 22. */
  noteOps: NoteOpFact[];
  /** The attachments the runtime holds for the binding (protocol 19); `[]`
   *  before that. A re-bind replays them (`ticketBind.ts`). */
  attachments: TicketBindAttachment[];
}

/** One report from `init.ticket.reports`, or `null` when it is malformed.
 *  The record has no session id (it is the session's own), so the handshake's
 *  fills it in: a report must say who made it for the machine to judge it. */
function projectReport(raw: unknown, sessionId: string): Report | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const reportId = str(r.report_id);
  if (reportId === '') return null;
  if (r.status !== 'done' && r.status !== 'blocked') return null;
  const atMs = num(r.at_ms);
  if (atMs === null) return null;
  return {
    reportId,
    sessionId,
    status: r.status,
    summary: str(r.summary),
    question: typeof r.question === 'string' ? r.question : null,
    evidence: strings(r.evidence),
    atMs,
  };
}

/**
 * `ui(ticket_report)`, projected. `null` when it cannot name a Ticket and a
 * report - a half-formed message is dropped rather than guessed at, because
 * the machine would otherwise record a fact nobody made.
 */
export function projectTicketReport(
  msg: UiTicketReportMsg,
): { ticketId: string; report: Report } | null {
  const ticketId = str(msg.ticket_id);
  if (ticketId === '') return null;
  const report = projectReport(msg, str(msg.session_id));
  return report === null ? null : { ticketId, report };
}

/** One entry of `init.ticket.turn_ends`, or `null` when malformed. Like a
 *  report it carries no session id (it is the session's own record). */
function projectTurnEnd(raw: unknown, sessionId: string): TurnEnd | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const turnId = str(r.turn_id);
  if (turnId === '') return null;
  const atMs = num(r.at_ms);
  if (atMs === null) return null;
  return { turnId, sessionId, atMs };
}

/**
 * `ui(ticket_turn_end)`, projected. `null` when it cannot name a Ticket and a
 * turn: a half-formed message is dropped rather than guessed at.
 */
export function projectTicketTurnEnd(
  msg: UiTicketTurnEndMsg,
): { ticketId: string; turnEnd: TurnEnd } | null {
  const ticketId = str(msg.ticket_id);
  if (ticketId === '') return null;
  const turnEnd = projectTurnEnd(msg, str(msg.session_id));
  return turnEnd === null ? null : { ticketId, turnEnd };
}

/** One note write, from `ui(ticket_note)` or `init.ticket.note_ops` (which
 *  carries no session id: it is the session's own record), or `null` when
 *  malformed. A half-formed one is dropped rather than guessed at. */
function projectNoteOp(raw: unknown, sessionId: string): NoteOpFact | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const opId = str(r.op_id);
  const noteId = str(r.note_id);
  if (opId === '' || noteId === '') return null;
  if (r.op !== 'add' && r.op !== 'update' && r.op !== 'remove') return null;
  const atMs = num(r.at_ms);
  if (atMs === null) return null;
  return {
    opId,
    op: r.op,
    noteId,
    text: typeof r.text === 'string' ? r.text : null,
    sessionId,
    atMs,
  };
}

/** `ui(ticket_note)`, projected. `null` when it cannot name a Ticket and an op. */
export function projectTicketNote(msg: UiTicketNoteMsg): { ticketId: string; op: NoteOpFact } | null {
  const ticketId = str(msg.ticket_id);
  if (ticketId === '') return null;
  const op = projectNoteOp(msg, str(msg.session_id));
  return op === null ? null : { ticketId, op };
}

function projectInitTicket(raw: InitMsg['ticket'], sessionId: string): VmInitTicket | null {
  if (raw === null || raw === undefined || typeof raw !== 'object') return null;
  const id = str(raw.id);
  if (id === '') return null;
  const reports: Report[] = [];
  for (const item of Array.isArray(raw.reports) ? raw.reports : []) {
    const report = projectReport(item, sessionId);
    if (report !== null) reports.push(report);
  }
  // A runtime below protocol 21 has no key; that reads as no turn ends.
  const turnEnds: TurnEnd[] = [];
  for (const item of Array.isArray(raw.turn_ends) ? raw.turn_ends : []) {
    const turnEnd = projectTurnEnd(item, sessionId);
    if (turnEnd !== null) turnEnds.push(turnEnd);
  }
  // Likewise below protocol 22: no key reads as no note writes.
  const noteOps: NoteOpFact[] = [];
  for (const item of Array.isArray(raw.note_ops) ? raw.note_ops : []) {
    const op = projectNoteOp(item, sessionId);
    if (op !== null) noteOps.push(op);
  }
  const attachments: TicketBindAttachment[] = [];
  for (const item of Array.isArray(raw.attachments) ? raw.attachments : []) {
    const name = str(item?.name);
    const path = str(item?.path);
    const bytes = num(item?.bytes);
    if (name !== '' && path !== '' && bytes !== null) attachments.push({ name, path, bytes });
  }
  return { id, title: str(raw.title), brief: str(raw.brief), reports, turnEnds, noteOps, attachments };
}

export function projectInit(msg: InitMsg): VmInit {
  return {
    sessionId: str(msg.session_id),
    resumed: bool(msg.resumed),
    workspace: str(msg.workspace),
    model: str(msg.model),
    provider: str(msg.provider),
    thinking: bool(msg.thinking),
    effort: str(msg.effort),
    effortLevels: strings(msg.effort_levels),
    models: projectModels(msg.model_catalog),
    modelAliases: (msg.model_catalog?.aliases ?? []).map((alias) => ({
      id: str(alias.id),
      of: str(alias.of),
    })),
    maxSteps: num(msg.max_steps) ?? 0,
    stream: bool(msg.stream),
    contextTokens: num(msg.context_tokens),
    auditPath: str(msg.audit_path),
    permissions: msg.permissions ?? {},
    tools: (msg.tools ?? []).map((tool) => ({
      name: str(tool.name),
      risk: riskLevel(tool.risk),
      parallelSafe: bool(tool.parallel_safe),
      interactive: bool(tool.interactive),
    })),
    notices: (msg.notices ?? []).map((item) => ({
      level: item.level,
      code: str(item.code),
      text: str(item.text),
    })),
    protocol: num(msg.protocol) ?? 0,
    ticket: projectInitTicket(msg.ticket, str(msg.session_id)),
    track: projectSessionTrack(msg.track),
  };
}

export function projectTiming(raw: StatusGroup['timing'] | undefined | null): VmTiming | null {
  // The runtime sends `null` before a turn has run, and an old runtime sends
  // nothing at all — both read the same way here: no breakdown to draw.
  if (raw === null || raw === undefined) return null;
  return {
    runMs: num(raw.run_ms) ?? 0,
    modelMs: num(raw.model_ms) ?? 0,
    toolMs: num(raw.tool_ms) ?? 0,
    waitedMs: num(raw.waited_ms) ?? 0,
    humanMs: num(raw.human_ms) ?? 0,
    backoffMs: num(raw.backoff_ms) ?? 0,
    savedMs: num(raw.saved_ms) ?? 0,
    unattributed: num(raw.unattributed) ?? 0,
  };
}

export function projectStatus(msg: UiStatusMsg): VmStatus {
  return {
    counters: (msg.status?.counters ?? {}) as Record<string, number>,
    usage: (msg.status?.usage ?? {}) as Record<string, number>,
    meta: msg.status?.meta ?? null,
    lastPromptTokens: num(msg.last_prompt_tokens),
    window: num(msg.context_tokens),
    timing: projectTiming(msg.status?.timing),
  };
}

export function projectToolsMsg(msg: UiToolsMsg): { tools: VmTool[]; grantedPrefixes: string[] } {
  return {
    tools: projectTools(msg.tools),
    grantedPrefixes: strings(msg.granted_prefixes),
  };
}

export function projectMcpMsg(msg: UiMcpMsg): { servers: VmMcp[]; notes: string[] } {
  return {
    servers: projectMcp(msg.mcp_servers),
    notes: strings(msg.mcp_notes),
  };
}

/**
 * Attach each note to the server it names.
 *
 * The runtime has no `failed` state on the wire: `mcpInventory` only ever writes
 * `loaded` or `unload`, and a server that would not connect is reported as a
 * **sentence** — `mcp.host.load_failed`, "server \`name\` did not connect
 * (problem); press again to retry". So on the row itself, "configured and never
 * loaded" and "we tried and it failed" look identical, and the only place the
 * difference appeared was a note group at the bottom of the panel.
 *
 * This is attribution, not inference: the note is the runtime's own sentence and
 * it names its server in backticks, which is the format `internal/i18n/en.go`
 * writes. Nothing is decided about the server's state here — the sentence is
 * simply shown next to the row it is about, where a reader looking at that
 * server will see it.
 */
export function notesByServer(servers: VmMcp[], notes: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const note of notes) {
    // A name is matched only inside backticks, and only against a server that
    // exists: a note mentioning a file path or an unconfigured name then simply
    // stays in the general list rather than being attached to the wrong row.
    for (const server of servers) {
      if (server.name === '') continue;
      if (!note.includes(`\`${server.name}\``)) continue;
      const bucket = out.get(server.name) ?? [];
      bucket.push(note);
      out.set(server.name, bucket);
    }
  }
  return out;
}

export function projectSkillsMsg(msg: UiSkillsMsg): {
  /** The whole set this session **can load** — not the loaded ones. */
  available: VmSkill[];
  /** The names actually loaded, in load order (`skills.ActiveNames`). */
  active: string[];
  problems: string[];
  shadowed: string[];
} {
  return {
    available: (msg.skills ?? []).map((row) => ({
      name: str(row.name),
      // `ui(skills)` rows carry no digest: this is the catalogue, not the
      // pointers. The digest is a fact about the *loaded* entry and travels on
      // `ui(state).skills` — so it is left empty here and merged in from there,
      // rather than being invented.
      digest: '',
      description: str(row.description) === '' ? null : str(row.description),
    })),
    // The one field that answers "what is loaded". Declared in the type since
    // the beginning and never read, which is how the whole catalogue came to be
    // shown under the "loaded" badge.
    active: strings(msg.active),
    problems: strings(msg.problems),
    shadowed: strings(msg.shadowed),
  };
}

/**
 * Merge the four skill facts the runtime sends into the two lists the interface
 * draws.
 *
 * They are genuinely different facts and the wire keeps them apart:
 *   - `ui(skills).skills`  — everything this session *can* load (the catalogue)
 *   - `ui(skills).active`  — the names *actually loaded*, in load order
 *   - `ui(state).skills`   — pointers for the loaded ones (`name` + `digest`)
 *   - `ui(state).skill_catalog` — one-line descriptions (first snapshot only)
 *
 * "Loaded" is therefore `active`, and the catalogue's interesting part is the
 * **difference** — what a person could still load. Deriving "loaded" from the
 * catalogue instead made the difference always empty.
 */
export function mergeSkills(
  pointers: VmSkill[],
  catalog: SkillCatalogRow[],
  available: VmSkill[],
  active: string[],
): { loaded: VmSkill[]; available: VmSkill[] } {
  const descriptionOf = new Map<string, string>();
  for (const row of catalog) {
    if (str(row.description) !== '') descriptionOf.set(str(row.name), str(row.description));
  }
  for (const row of available) {
    if (row.description !== null && !descriptionOf.has(row.name)) {
      descriptionOf.set(row.name, row.description);
    }
  }
  const digestOf = new Map<string, string>();
  for (const row of pointers) {
    if (row.digest !== '') digestOf.set(row.name, row.digest);
  }

  // `active` is authoritative when it was sent. With nothing loaded it is an
  // empty list, and then the pointers are still a real (if redundant) source —
  // a runtime that reports pointers but not names is one this build tolerates.
  const names = active.length > 0 ? active : pointers.map((row) => row.name);

  const loaded: VmSkill[] = names.map((name) => ({
    name,
    digest: digestOf.get(name) ?? '',
    description: descriptionOf.get(name) ?? null,
  }));
  const loadedNames = new Set(names);
  const rest = available.filter((row) => !loadedNames.has(row.name));

  return { loaded, available: rest };
}

export function projectCompacted(msg: UiCompactedMsg): {
  compaction: VmCompaction | null;
  context: VmContext | null;
} {
  return {
    compaction: projectCompaction(msg.compaction),
    // `context` here is the same container `ui(context)` carries, so it is
    // projected through the same function rather than reshaped by hand.
    context: msg.context
      ? projectContext({ v: msg.v, t: 'ui', kind: 'context', context: msg.context })
      : null,
  };
}

/* ============================================================
   Session history
   ============================================================ */

export interface VmHistoryEntry {
  role: 'user' | 'assistant';
  text: string;
}

/**
 * Read `role` and `content` out of a stored session message.
 *
 * The content is deliberately loose: it is the runtime's storage format, not a
 * protocol shape, and it may be a string or a list of parts. Only text parts are
 * rendered — a picture's bytes are not something a transcript row can show, and
 * inventing a placeholder for one would be a second fact.
 */
export function projectHistory(messages: SessionMessage[] | undefined): VmHistoryEntry[] {
  const out: VmHistoryEntry[] = [];
  for (const message of messages ?? []) {
    const role = str(message.role);
    if (role !== 'user' && role !== 'assistant') continue;
    const text = textOf(message.content);
    if (text === '') continue;
    out.push({ role, text });
  }
  return out;
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const part of content) {
    if (typeof part === 'string') {
      parts.push(part);
      continue;
    }
    if (typeof part === 'object' && part !== null) {
      const record = part as Record<string, unknown>;
      if (typeof record['text'] === 'string') parts.push(record['text']);
    }
  }
  return parts.join('\n');
}

/* ============================================================
   Display helpers that need a protocol fact
   ============================================================ */

/** `internal/state/status.go:124` (`HitRate`) — with no input tokens it is an em
 *  dash, not 0%: "no lookup has happened yet" and "the cache is broken" are
 *  different statements.
 *
 *  The two fields are the ledger's **totals**: `prompt` is every input token and
 *  `cached` is the subset a cache served, a nesting the Go normalisers establish
 *  for all three dialects (`internal/model/anthropic.go` is the one that has to
 *  add, because the Messages protocol reports the cache read beside the uncached
 *  remainder rather than inside it). Dividing them without that nesting is what
 *  once put 3426% on the status bar. */
export function cacheHitRate(usage: Record<string, number>): number | null {
  const prompt = usage['prompt'] ?? 0;
  const cached = usage['cached'] ?? 0;
  if (prompt === 0) return null;
  return cached / prompt;
}

/** The tool-call count of a `tool_result` row, read from the audit's own
 *  counters rather than recounted here. */
export function counter(status: VmStatus, key: string): number | null {
  const value = status.counters[key];
  return typeof value === 'number' ? value : null;
}
