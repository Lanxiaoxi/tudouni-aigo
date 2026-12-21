package i18n

// catalog is the single source of user-facing text for this build.
//
// Everything here is English. Keys are grouped the way the previous generation
// grouped them, because those groupings answer a real question — "where does
// this line appear?" — and a flat list loses that.
//
// Chinese content (the system prompt, tool descriptions) is deliberately absent:
// it is not interface text and does not belong in a translation table.
var catalog = map[string]string{
	// --- the status bar activity line ------------------------------------
	"activity.preparing":                "Preparing",
	"activity.thinking":                 "Model is thinking",
	"activity.retrying":                 "Model call failed, retrying",
	"activity.tool_call":                "Calling {tool}{index}",
	"activity.tool_call_index":          " (call {n})",
	"activity.tool_result":              "{tool} {verb}",
	"activity.result.ok":                "returned",
	"activity.result.denied":            "was denied",
	"activity.result.invalid_args":      "had invalid arguments",
	"activity.result.error":             "failed",
	"activity.tool_batch":               "{n} read-only tools running in parallel",
	"activity.tool_batch.one":           "{n} read-only tool running in parallel",
	"activity.tool_batch.other":         "{n} read-only tools running in parallel",
	"activity.permission":               "{tool} {outcome}",
	"activity.permission.approved":      "approved",
	"activity.permission.user_denied":   "denied by you",
	"activity.permission.policy_denied": "blocked by policy",
	"activity.permission.no_asker":      "has no approval channel",
	"activity.some_tool":                "tool",

	// --- /theme -----------------------------------------------------------
	"theme.picker_title":  "Theme",
	"theme.unknown":       "No such theme: {name} (/theme)",
	"theme.switched":      "Theme set to ",
	"theme.only_this_run": " (this run only)",

	// --- command palette and /help ---------------------------------------
	"cmd.new.hint":        "Start a new session",
	"cmd.resume.hint":     "Switch session",
	"cmd.resume.detail":   "Without an argument it lists them; /resume <id> switches directly",
	"cmd.audit.hint":      "Where the audit log is",
	"cmd.exit.hint":       "Quit",
	"cmd.help.hint":       "Commands and keys",
	"cmd.theme.hint":      "Change the theme",
	"cmd.theme.detail":    "Without an argument it opens the picker; /theme <name|key|number> switches directly",
	"cmd.skills.hint":     "See all skills",
	"cmd.autopilot.hint":  "Auto-approve switch",
	"cmd.quiet.hint":      "Quiet mode switch",
	"cmd.quiet.detail":    "Without an argument it toggles; /quiet on or /quiet off sets it",
	"cmd.status.hint":     "See the current status",
	"cmd.tools.hint":      "Tools and permissions",
	"cmd.model.hint":      "Change the model",
	"cmd.model.detail":    "Without an argument it opens the picker; /model <name> switches directly (the name must be exact)",
	"cmd.thinking.hint":   "Thinking switch",
	"cmd.thinking.detail": "Without an argument it shows the setting; /thinking on or /thinking off changes it",
	"cmd.effort.hint":     "Thinking effort",
	"cmd.effort.detail":   "Without an argument it opens the picker; /effort <level> changes it directly",
	"cmd.mcp.hint":        "MCP server switch",
	"cmd.mcp.detail":      "Without an argument it opens the panel; /mcp load|unload <name> changes one directly",
	"cmd.files.hint":      "Browse the workspace's files",
	"cmd.files.detail":    "Without an argument it lists the workspace root; /files <path> lists a directory or shows a file",
	"cmd.terminal.hint":   "Terminals in this workspace",
	"cmd.terminal.detail": "Without an argument it opens the terminal list; /terminal <n> switches, /terminal new opens one, /terminal kill <n> ends one, /terminal close <n> takes an ended one off the list",
	"cmd.compact.hint":    "Compact the history (nothing deleted)",
	"cmd.context.hint":    "See the context and compaction ledger",
	"cmd.compact.waiting": "[compact] started (one model call writes the summary; the result arrives shortly)…",

	// --- the time column on the welcome screen ---------------------------
	"time.just_now":          "just now",
	"time.minutes_ago.one":   "{n} minute ago",
	"time.minutes_ago.other": "{n} minutes ago",
	"time.hours_ago.one":     "{n} hour ago",
	"time.hours_ago.other":   "{n} hours ago",
	"time.days_ago.one":      "{n} day ago",
	"time.days_ago.other":    "{n} days ago",

	// --- the motto on the welcome screen, rotating by date ---------------
	"motto.1":  "Decide what you want before you start.",
	"motto.2":  "If you can write the test, you understand it.",
	"motto.3":  "Change one thing, and only that thing.",
	"motto.4":  "Don't edit code you don't understand.",
	"motto.5":  "Small steps, look back often.",
	"motto.6":  "Write for the next person who reads it.",
	"motto.7":  "Failures should be loud, never swallowed.",
	"motto.8":  "Repeated a third time? Extract it.",
	"motto.9":  "Make it right first, then make it fast.",
	"motto.10": "A wrong name leads to wrong code.",
	"motto.11": "Comments explain why, not what.",
	"motto.12": "Nothing is done until it has run.",
	"motto.13": "Interfaces outlive implementations.",
	"motto.14": "Deleting a line is worth as much as writing one.",
	"motto.15": "Today's decision is tomorrow's default.",

	// --- enum -> wording -------------------------------------------------
	"outcome.approved":        "Approved",
	"outcome.autopilot":       "Auto-approved",
	"outcome.user_denied":     "Denied",
	"outcome.policy_denied":   "Blocked by policy",
	"outcome.no_asker":        "No approval channel",
	"outcome.rule_allowed":    "Allowed by rule",
	"outcome.command_allowed": "Allowed by command rule",
	"outcome.auto_allowed":    "Allowed by your earlier choice",
	"stop.answered":           "Answered",
	"stop.max_steps":          "Step limit reached",
	"stop.cancelled":          "Interrupted",
	"stop.model_error":        "Model failed",
	"stop.model_fatal":        "Model failed (fatal)",
	"stop.empty_response":     "No answer (thinking only)",

	// --- the permission line ---------------------------------------------
	"permission.line_prefix": "  · permission ",
	"permission.rule_hit":    "matched rule {rule}",
	"permission.remembered":  "remembered {remembered}",
	"permission.waited":      "you took {duration}",
	"permission.tail":        " ({extras})",

	// --- turn head --------------------------------------------------------
	"turn.head":              "Turn {index}",
	"turn.state.one":         "{n} step · {duration} · {outcome}",
	"turn.state.other":       "{n} steps · {duration} · {outcome}",
	"turn.max_steps_warning": "  ! Step limit reached — this turn did **not** wrap up; the session is fine, you can keep going.",
	"turn.cancelled_warning": "  ! Stopped at your request (it stopped between two steps; the session is intact).",
	"turn.empty_warning":     "  ! This turn produced no reply: the model spent both attempts thinking and never wrote an answer. **Nothing is missing from the session** — the request just got no text back (a gateway that drops a long answer after a long think looks exactly like this). Ask again, or rephrase; the turn itself is over.",

	// --- the runtime process ending ----------------------------------------
	//
	// These are drawn when the process behind this interface is gone. The exit code
	// is the only evidence the client can still produce, because the child's stderr
	// is drained rather than inherited: see `protocol.Client.Start`. "Ordered" and
	// "unexpected" are separate sentences because only one of them is a failure.
	"runtime.exited.ordered":    "  ! The runtime has ended. This transcript is saved; start a new session to keep going.",
	"runtime.exited.unexpected": " ! The runtime exited unexpectedly (code {code}); nothing else will answer in this session.",
	"runtime.exited.detail":     " The session and the audit log are on disk — `tudouni-aigo --audit <id>` reads what it managed to record before it went.",

	// --- the separator when joining a list --------------------------------
	"list.separator":           ", ",
	"list.separator_semicolon": "; ",
	"list.available":           "Available:",

	// --- status bar: left segment (what the agent is doing) ---------------
	// Pickers (v2.4): one panel, three commands.
	"model.pick.title":  "Change the model",
	"effort.pick.title": "Change the reasoning effort",
	"theme.pick.title":  "Change the theme",
	"picker.alias":      "(a retired name — it is recognised, not selectable)",

	// Command palette.
	"palette.no_match": "(no command matches)",

	// Welcome screen.
	"welcome.start.title": "Start",
	"welcome.start.body":  "Type below and press Enter. The directory you launched from is the workspace.",
	"welcome.start.hint":  "--autopilot skips approvals; /quiet folds every step into one line.",
	"welcome.recent.hint": "/resume opens the session picker.",
	"welcome.hint.line1":  "Enter send · Shift+Enter newline · Esc interrupt",
	"welcome.hint.line2":  "/ opens the command palette · Ctrl+B rail · Ctrl+T thinking",

	// Session picker.
	"resume.title": "Resume a session",
	"resume.none":  "(no saved sessions yet)",

	// MCP panel (v2.3).
	"mcp.panel.title":   "MCP servers",
	"mcp.panel.waiting": "waiting for the runtime to {action} {name}…",
	"mcp.panel.footer":  "↑↓ move · Enter mount/unmount · Esc close",
	"mcp.tools":         "{n} tools",

	"rail.mcp.tools": "{n} tools",

	"help.themes": "Themes: /theme without arguments opens the picker — deep clear (default), amber, pink violet.",

	// Time-ago stamps (the welcome screen's recent list).
	"ago.now":     "just now",
	"ago.minutes": "{n} min ago",
	"ago.hours":   "{n} h ago",
	"ago.days":    "{n} d ago",

	// The welcome screen's motto rotates by day.
	"welcome.motto.0": "Ask for the working slice, not the finished thing.",
	"welcome.motto.1": "A tool you can rerun is worth three you can inspect.",
	"welcome.motto.2": "Small sessions fold; long ones drift.",
	"welcome.motto.3": "The audit log is the conversation that does not lie.",
	"welcome.motto.4": "Approvals are cheap. Undoing is not.",
	"welcome.motto.5": "Read the file before you edit it. Every time.",
	"welcome.motto.6": "If the plan has one step, it does not need a list.",
	"welcome.motto.7": "Interrupt early. The model does not mind.",

	"status.settled.answered":  "Answered",
	"status.settled.limited":   "Step limit reached",
	"status.settled.failed":    "This turn failed",
	"status.settled.cancelled": "Interrupted",
	"status.idle":              "Idle",
	"status.idle.new":          "Idle · starts after your first message",
	"status.boot.starting":     "Starting the runtime…",
	"status.boot.slow":         "No response from the runtime yet (see terminal stderr)",
	"status.step":              "step {step} / {total}",
	"status.context.none":      "context  —",
	"status.context.plain":     "context {used} / {total}",
	"status.context.percent":   "context {used} / {total} ({percent}%)",
	"status.context.used":      "context {used}",
	"status.hit":               "cache hit {percent}%",
	"status.hit.none":          "cache hit  —",
	// The average output rate. "avg" is in the wording on purpose: the figure is
	// completion tokens over the whole call, prompt processing included, so it
	// sits below what the model actually decodes — a label promising the decode
	// rate would be the one number on this bar nobody could reproduce.
	//
	// There is no `status.rate.none`: when there is nothing to divide, the bar
	// leaves the whole segment out rather than drawing a dash in it, so no text
	// is needed for that case. See the status bar's own outputRateText.
	"status.rate":                   "avg {rate} tok/s",
	"status.turn":                   "this turn {duration}",
	"status.session.messages.one":   "{n} message",
	"status.session.messages.other": "{n} messages",
	"status.session.steps.one":      "{n} step",
	"status.session.steps.other":    "{n} steps",
	// The `/status` screen's Size row: the two counts above, joined. Without this
	// key the row rendered the missing-key marker (`⟪status.session.size⟫`) —
	// the one screen whose whole job is to state facts, printing its own bug.
	"status.session.size":            "{messages} · {steps}",
	"status.session.span":            "session {messages} · {steps}",
	"status.session.none":            "session  —",
	"status.audit":                   "audit {path}",
	"status.autopilot.on":            "auto-approve on",
	"status.autopilot.off":           "auto-approve off",
	"status.autopilot.on_short":      "auto on",
	"status.autopilot.off_short":     "auto off",
	"status.quiet":                   "quiet",
	"status.jobs.collected":          "background: {n} collected",
	"status.jobs.running.one":        "{n} background job",
	"status.jobs.running.other":      "{n} background jobs",
	"status.jobs.uncollected":        " · {n} to collect",
	"status.subagents.running.one":   "{n} subagent",
	"status.subagents.running.other": "{n} subagents",
	"status.subagents.doing":         " · {what}",

	// --- process lines: model call / thinking / tool call / tool result ---
	"event.model_retry":      "  · Model call failed (attempt {attempt}){tail}",
	"event.model_retry_wait": ", retrying in {backoff}ms",
	"event.denied":           "      (denied, not executed)",
	"event.tool_batch.one":   "{n} read-only tool finished in parallel",
	"event.tool_batch.other": "{n} read-only tools finished in parallel",
	"event.tool_batch_wall":  " ({wall}ms)",
	// The picture lines. They are drawn **inside the turn** rather than as startup
	// notices, because attaching happens when the user's message arrives — and the
	// refusal in particular has to be visible: the turn runs without the picture, so
	// nothing else on the screen would say the model never saw it.
	"event.image.attached":       "  · image attached: {name} ({width}×{height}, {size})",
	"event.image.attached_plain": "  · image attached: {name} ({size})",
	"event.image.skipped":        "  ⚠ image skipped: {path} — {reason}",
	"event.image.over_limit":     "  ⚠ only the first {limit} images were attached; {rest} left out: {paths}",
	"event.image.refused":        "  ⚠ {names} not attached: {model} cannot be sent images",
	"event.model_prefix":         "  · model ",
	"event.context_tokens":       "  context {tokens} tokens",
	"event.cache_hit":            " (cache hit {cached} · {percent}%)",
	"event.output_rate":          "  {rate} tok/s",
	"turn.running":               "running · step 1",
	"think.prefix_folded":        "  ▸ Thinking",
	"think.folded_tail.one":      " ({chars} char · Ctrl+T to expand)",
	"think.folded_tail.other":    " ({chars} chars · Ctrl+T to expand)",
	"think.prefix_expanded":      "  ▾ Thinking",
	"think.expanded_tail":        " (expanded · Ctrl+T to collapse)",
	"think.live_chars.one":       " {chars} char",
	"think.live_chars.other":     " {chars} chars",
	"risk.high":                  "   HIGH risk",
	"risk.medium":                "   MEDIUM risk",
	"tool.ok_tail.one":           "{chars} char   {span}",
	"tool.ok_tail.other":         "{chars} chars   {span}",
	"tool.result_chars.one":      "{chars} char",
	"tool.result_chars.other":    "{chars} chars",
	"tool.denied":                "denied, not executed",
	"tool.invalid_args":          "invalid arguments, not executed",
	"tool.interrupted":           "stopped, no result",
	"tool.error.one":             "failed ({chars} char)",
	"tool.error.other":           "failed ({chars} chars)",
	"brief.items.one":            "{n} item",
	"brief.items.other":          "{n} items",
	"brief.todo_items.one":       "{n} task",
	"brief.todo_items.other":     "{n} tasks",
	"brief.yes":                  "yes",
	"brief.no":                   "no",

	// --- the context rail -------------------------------------------------
	"rail.jobs":              "Background jobs",
	"rail.jobs.empty":        "No background jobs",
	"rail.jobs.empty_hint":   "started by shell_background",
	"rail.job.running":       "running {span}",
	"rail.job.uncollected":   "finished (exit {code}) · result not collected",
	"rail.job.killed":        "collected",
	"rail.job.done":          "finished (exit {code}) · collected",
	"rail.tasks":             "Tasks",
	"rail.tasks.empty":       "No tasks yet",
	"rail.tasks.empty_hint":  "what the agent plans to do",
	"rail.skills":            "Loaded skills",
	"rail.skills.empty":      "No skills loaded",
	"rail.skills.empty_hint": "what load_skill has read",
	// A row the block's own cap cut, or a task/job row the terminal had no height
	// left for. The count is what keeps the block from reading as complete.
	"rail.more.one":                     "  (+{n} more)",
	"rail.more.other":                   "  (+{n} more)",
	"rail.summary.expand":               "Ctrl+B to show the context rail",
	"rail.summary.jobs.one":             "{n} background job",
	"rail.summary.jobs.other":           "{n} background jobs",
	"rail.summary.jobs_collected.one":   "{n} background job (all collected)",
	"rail.summary.jobs_collected.other": "{n} background jobs (all collected)",
	"rail.summary.mcp.one":              "{n} MCP server",
	"rail.summary.mcp.other":            "{n} MCP servers",
	"rail.summary.tasks.one":            "{done}/{total} task",
	"rail.summary.tasks.other":          "{done}/{total} tasks",
	"rail.summary.skills.one":           "{n} skill",
	"rail.summary.skills.other":         "{n} skills",
	"rail.summary.asking":               "{risks} ask",
	"rail.summary.all_auto":             "all auto-approved",
	"rail.summary.autopilot":            "autopilot on",

	// --- the /status screen ----------------------------------------------
	"status.title":             "Status",
	"status.no_state":          "(no status yet: this session has not run a single step)",
	"status.kv.session":        "Session",
	"status.kv.workspace":      "Workspace",
	"status.kv.size":           "Size",
	"status.kv.model":          "Model",
	"status.kv.endpoint":       "Endpoint",
	"status.kv.thinking":       "Thinking",
	"status.kv.context":        "Context",
	"status.kv.input_total":    "Total input",
	"status.kv.output_total":   "Total output",
	"status.kv.usage_total":    "Total usage",
	"status.kv.turns":          "Turns",
	"status.kv.run":            "This run",
	"status.kv.tools":          "Tools",
	"status.kv.audit":          "Audit",
	"status.session_id":        "{name} ({started})",
	"status.started.resumed":   "started: resumed",
	"status.started.new":       "started: new",
	"status.model.pending":     "{current} (switching to {selected} on the next request)",
	"status.thinking.on":       "on · {effort}",
	"status.thinking.off":      "off (the effort is remembered; /thinking on brings it back)",
	"status.context.unknown":   "— (no successful model call yet)",
	"status.context.ratio":     "{used} / {window} ({percent}%)",
	"status.context.no_window": "{used} (this model's window is not in the catalog, so no percentage)",
	"status.kv.artifacts":      "Material",
	"status.artifacts.value":   "{total} artifacts · {open} entered context · {compact} sent now · {removed} evicted · {pinned} pinned",
	"status.kv.budget":         "Budget",
	"status.budget.ratio":      "est. {used} / {limit} ({percent}% of usable budget)",
	"status.budget.no_window":  "est. {used} (window unknown, no degradation)",
	"status.kv.calibration":    "Estimate",
	"status.calibration.value": "last request est. {estimated} · measured {measured} ({error}%)",
	"status.usage.input":       "{tokens} tokens (cache hit {cached}, rate {rate})",
	"status.usage.output":      "{tokens} tokens",
	// The output rate on the `/status` screen. It is stated beside the cumulative
	// output because that is the only number it is comparable to: it is the
	// whole session's completion tokens over the whole session's successful model
	// time, not any single call's speed.
	"status.usage.output.rate": "{tokens} tokens (avg {rate} tok/s over {calls} calls)",
	"status.usage.none":        "No successful model call yet",
	"status.turns.value":       "{runs} runs · {model_calls} model calls · {tool_calls} tool calls{tail}",
	"status.turns.waits":       " (of which {waits} approval waits",
	"status.turns.asks":        ", {asks} questions)",
	"status.turns.close":       ")",
	"status.run.max_steps":     "up to {n} steps",
	"status.run.stream":        "streaming",
	"status.run.no_stream":     "not streaming",
	"status.run.autopilot":     "auto-approve",
	"status.run.ask":           "ask each time",
	"status.tools.count":       "{n} tools (/tools for the list)",

	// --- the line the REPL prints after every turn -------------------------
	"stats.usage": "cumulative input {prompt} tokens (cached {cached}, hit rate {hit_rate})",
	// The output rate on the REPL's per-turn line. Same figure, same wording as
	// the status bar's, because it is the same ledger read twice.
	"stats.rate":              " · output {completion} tokens (avg {rate} tok/s)",
	"stats.turn":              "this turn {value}",
	"stats.context.ratio":     "context {used}/{window} ({percent}%)",
	"stats.context.used_only": "context {used}",
	"stats.line":              "\n(session {name}: {messages} messages, {steps} steps; {body}.)\n",
	"stats.todos":             "[tasks] {line}",
	"stats.jobs":              "[background] {line}",

	// --- the block that closes `--audit` -----------------------------------
	"audit.header":              "Audit trail of session {name}: {n} records",
	"audit.no_records":          "Session {name} has no audit records ({dir})",
	"audit.summary.model":       "Model calls {calls} ({ok} succeeded)  input {prompt} tokens (cached {cached} / miss {miss}, hit rate {hit_rate})  output {completion} tokens (avg {rate} tok/s)",
	"audit.summary.tools_none":  "Tool calls {calls}",
	"audit.summary.tools":       "Tool calls {calls}  {statuses}",
	"audit.summary.stops":       "Turn endings  {reasons}",
	"audit.summary.cost_tip":    "Note: uncached input is where the cost is (it is about 50x the price of a cache hit), so \"how big a file was read\" decides the bill more than \"how many turns were chatted\".",
	"audit.timing.line":         "Time  {parts}",
	"audit.timing.model":        "model {value}",
	"audit.timing.tool":         "tools {value}",
	"audit.timing.saved":        "(parallel saved {value})",
	"audit.timing.approval":     "waiting for approval {value}",
	"audit.timing.human":        "waiting for an answer {value}",
	"audit.timing.backoff":      "retry backoff {value}",
	"audit.timing.unattributed": "unattributed {value}",
	"audit.timing.run":          "turn total {value}",
	// --- MCP ---------------------------------------------------------------
	"rail.mcp":             "Background MCP",
	"rail.mcp.empty":       "No MCP server is mounted",
	"rail.mcp.empty_hint":  "/mcp mounts them",
	"rail.mcp.tools.one":   "  {n} tool",
	"rail.mcp.tools.other": "  {n} tools",
	"mcp.tools.one":        "{n} tool",
	"mcp.tools.other":      "{n} tools",
	"mcp.not_connected":    "not connected: {error}",
	"mcp.no_reason":        "(no reason given)",
	"mcp.not_loaded":       "not loaded",
	"mcp.summary":          "MCP: {running} running / {total} configured (/mcp opens the panel to toggle them)",

	// --- SSH ---------------------------------------------------------------
	// The rail's display-only SSH block. It shows what `ssh_sessions` reports —
	// id, destination, whether it is still running — and offers nothing: the
	// operations live in the tools the model drives, and a block that also
	// acted would be a second surface for the same controls.
	"rail.ssh":               "SSH sessions",
	"rail.ssh.empty":         "No SSH sessions",
	"rail.ssh.empty_hint":    "opened by ssh_connect",
	"rail.ssh.live":          "  live",
	"rail.ssh.ended":         "  ended ({why})",
	"rail.ssh.no_code":       "  ended, no exit code",
	"rail.summary.ssh.one":   "{n} SSH session",
	"rail.summary.ssh.other": "{n} SSH sessions",

	// --- one row of the session list ---------------------------------------
	"session.row":                "  {mark}{name} {messages} · {steps}   {preview}{todos}",
	"session.row.messages.one":   "{n:>4} message",
	"session.row.messages.other": "{n:>3} messages",
	"session.row.steps.one":      "{n:>4} step",
	"session.row.steps.other":    "{n:>3} steps",
	"session.row.untitled":       "(nothing said yet)",
	"session.row.todos":          "   [tasks {todos}]",

	// --- the waiting-for-approval line ------------------------------------
	"waiting.prompt":    "  · waiting for your approval",
	"waiting.allow":     "   [y] allow",
	"waiting.deny":      "   [n] deny",
	"waiting.always":    "   [t] always allow",
	"waiting.allow_all": "   [a] allow all",
	"waiting.escape":    "   [Esc] deny",

	// --- the /tools screen -------------------------------------------------
	"tools.none":             "No tool was registered this run (this happens when an engine or a key is missing; the startup lines say why)",
	"tools.header":           "Available tools",
	"tools.disposition.auto": "auto",
	"tools.disposition.ask":  "needs approval",
	"tools.disposition.deny": "denied",
	"tools.mark.granted":     "you pressed t",
	"tools.mark.external":    "external",
	"tools.mark.interactive": "asks you",
	"tools.mark.parallel":    "parallel-safe",
	"tools.prefixes":         "  command rules (allowed by prefix; only for tools that take a command line, like shell): {rules}",
	"tools.footer":           "  Change these in .tudouni/permissions.json; pressing t at an approval writes them",

	// --- /model ------------------------------------------------------------
	"model.window":      " · context {window}",
	"model.detail_tail": "   ({detail})",
	"model.no_catalog":  "(the runtime sent no model catalog: a child process started before this protocol version?)",
	"model.current":     "Current model: {name}",
	"model.aliases":     "  legacy names: {old} → {new}",
	"model.howto":       "Switch with /model <name> (the name must be exact; write provider/model when two routes share a name)",
	"model.unknown":     "(the catalog has no such name)",

	// --- /thinking and /effort --------------------------------------------
	"thinking.mode":            "Thinking: {state}",
	"thinking.on":              "on",
	"thinking.off":             "off",
	"thinking.effort":          "  effort: {effort}",
	"thinking.effort_off_note": " (unused while off, but remembered)",
	"thinking.howto":           "Change it: /thinking on   ·   /thinking off",
	"thinking.unknown":         "(unrecognized value: {rest})",
	"effort.current":           "Thinking effort: {effort}",
	"effort.off_note":          " (thinking is off; this applies once you turn it on)",
	"effort.no_catalog":        "(the runtime sent no effort levels: a child process started before this protocol version?)",
	"effort.howto":             "Change it: /effort {levels}",
	"effort.howto_for":         "Change it: /effort {levels}  (the levels {model} takes)",
	"effort.howto_bare":        "Change it: /effort <level>",
	"effort.unknown":           "(no such level: {rest})",

	// --- top bar and session head -----------------------------------------
	"top.command_palette":          "    Ctrl+K command palette",
	"session.bar.session":          "Session {name}",
	"session.bar.unnamed":          "(unnamed)",
	"session.bar.resumed":          " (resumed)",
	"session.bar.effort":           " ({effort})",
	"session.bar.max_steps":        "  ·  up to {n} steps",
	"session.bar.rail_hint":        "Ctrl+B context rail",
	"session.bar.rail_hint_indent": "    Ctrl+B context rail",
	"session.bar.no_permissions":   "permissions —",

	// --- key hints ---------------------------------------------------------
	"hint.enter":          "Send",
	"hint.slash":          "Command palette",
	"hint.thinking":       "Thinking",
	"hint.rail":           "Context rail",
	"hint.escape":         "Interrupt this turn",
	"hint.skills":         "All skills",
	"hint.palette":        "Command palette",
	"hint.enter_short":    "Send",
	"hint.slash_short":    "Commands",
	"hint.thinking_short": "Thinking",
	"hint.rail_short":     "Rail",
	"hint.escape_short":   "Stop",
	"hint.skills_short":   "Skills",
	"hint.palette_short":  "Palette",
	"hint.shift_enter":    "Newline in the input (Enter sends)",
	// The key that actually inserts a newline. Shift+Enter is what the original
	// used, but a terminal only distinguishes it when it speaks the kitty
	// keyboard protocol, which the terminal layer here does not request — so the
	// interface advertises the key it can actually receive.
	"hint.newline_key": "Newline in the input (Enter sends)",
	"hint.arrows":      "Pick a candidate in panels / move the cursor / scroll the log",

	// --- the welcome screen ------------------------------------------------
	"welcome.back":         "Welcome back, {name}",
	"welcome.palette_hint": "Command palette: /",
	"welcome.box.start":    "Start",
	"welcome.recent.title": "Recent activity",
	"welcome.recent.empty": "(no sessions yet)",
	"welcome.recent.motto": "Motto",
	"welcome.box.recent":   "Recent",
	"welcome.box.hint":     "Keys",

	// --- the command palette overlay ---------------------------------------
	"palette.title": "Command palette",
	"palette.hint":  "    Type to filter  ·  ↑↓ pick  ·  Enter run  ·  Esc close",

	// --- the approval dialog -----------------------------------------------
	"permission_dialog.head":          "⛨ Needs your approval",
	"permission_dialog.risk_badge":    "{risk} risk",
	"permission_dialog.kind_builtin":  "built-in tool",
	"permission_dialog.kind_external": "external tool (MCP)",
	"permission_dialog.title":         "   {kind}  ·  risk level {risk}",
	"permission_dialog.no_parallel":   "  ·  cannot run alongside other tools",
	"permission_dialog.interactive":   "  ·  will take over your input",
	"permission_dialog.no_args":       "(no arguments)",
	"permission_dialog.allow":         "Allow y",
	"permission_dialog.deny":          "Deny n",
	"permission_dialog.always":        "Always allow t",
	"permission_dialog.allow_all":     "Allow all a",
	"permission_dialog.footer":        "Esc = deny: fail-closed, the same direction as the unreadable-input path  ·  the verdict is written to the audit's permission event",

	// --- the question dialog ----------------------------------------------
	"question_dialog.head":       "▣ the agent needs your judgement",
	"question_dialog.no_options": "(this question came with no options; answer it in the input line)",
	"question_dialog.skip":       "Skip Esc",
	"question_dialog.footer1":    "Enter is the easiest key to press, so skipping has to be an explicit key",
	"question_dialog.footer2":    "What goes back is the option text, not its number — numbers are only how this panel shows them",

	// --- the skills panel --------------------------------------------------
	"skills.title":  "Skills",
	"skills.empty":  "No skills in this workspace (.tudouni/skills/<name>/SKILL.md)",
	"skills.footer": "✓ = loaded  ·  Esc to close  ·  full list: tudouni-aigo --skills",

	// --- the files panel ----------------------------------------------------
	// `{path}` is a workspace-relative path, and the empty string means the
	// workspace root itself — which is why the root case has its own key rather
	// than rendering an empty placeholder.
	"files.title":       "Files",
	"files.root":        "(workspace root)",
	"files.loading":     "Reading {path}…",
	"files.empty":       "This directory is empty.",
	"files.footer":      "↑↓ pick  ·  Enter open  ·  Backspace up  ·  Esc close",
	"files.dir_marker":  "/",
	"files.too_many":    "…and {n} more (the panel shows the first {shown})",
	"files.read_head":   "{path} · {lines} lines · {chars} chars",
	"files.read_cut":    "showing the first {chars} characters; the body is in the artifact store as {id}",
	"files.read_failed": "Could not read {path}: {problem}",

	// --- the terminal panel -------------------------------------------------
	"cmd.terminal.need_id": "`/terminal kill` needs a terminal id (the list is `/terminal`).",
	"cmd.terminal.unknown": "No such terminal: {rest} — `/terminal` lists them, `/terminal new` opens one.",

	// --- the terminal panel -------------------------------------------------
	"terminal.title":          "Terminal",
	"terminal.empty":          "No terminal is open in this workspace. `/terminal new` opens one.",
	"terminal.footer":         "↑↓ pick  ·  Enter attach  ·  k kill  ·  c close  ·  Esc close panel",
	"terminal.running":        "running",
	"terminal.exited":         "exited ({code})",
	"terminal.exited_unknown": "exited",
	"terminal.killed":         "killed",
	"terminal.attach_head":    "Terminal {id} · {shell} · {status}",
	"terminal.attach_hint":    "Typed keys go straight to the shell, byte for byte. Ctrl+\\ leaves the terminal (it is not closed).",
	"terminal.detached":       "Left terminal {id}; it is still running.",
	"terminal.killed_line":    "Ended terminal {id}.",
	"terminal.ended":          "Terminal {id} ended ({status}).",
	"terminal.output_dropped": "[terminal {id}] some output was dropped: the interface could not keep up.",
	"terminal.scrollback_cut": "[…earlier output scrolled out of this buffer…]",

	// --- pickers ------------------------------------------------------------
	"option.count.one":      "{n} item",
	"option.count.other":    "{n} items",
	"option.footer":         "↑↓ pick  ·  Enter confirm  ·  Esc cancel  ·  ● = current",
	"session_dialog.head":   "◱ Switch session",
	"session_dialog.empty":  "No session has been saved yet — the file appears after your first message.",
	"session_dialog.footer": "↑↓ pick  ·  Enter switch  ·  Esc cancel  ·  ● = current session",

	// --- the MCP panel ------------------------------------------------------
	"mcp_dialog.head":    "◱ MCP servers",
	"mcp_dialog.empty":   "No MCP server is configured. The list lives in ~/.tudouni/mcp.json (server URLs or the commands to start are written there).",
	"mcp_dialog.running": "{loaded} / {total} running",
	// The footer has to survive the panel's narrowest inner width (72 cells at
	// the frame's 76), because the one word that does not fit is the one that
	// lands alone on a second line — and at 107 cells this line did exactly that,
	// leaving "affects this run, mcp.json is not touched" as its own row.
	"mcp_dialog.footer":  "↑↓ pick  ·  Enter mount / unmount  ·  Esc close  ·  this run only",
	"mcp_dialog.pending": "Waiting for the runtime to handle `{name}`… (connecting can take a few seconds; if a turn is running it waits for that too)",

	// --- key explanations ---------------------------------------------------
	"bindings.deny":      "Deny",
	"bindings.allow":     "Allow",
	"bindings.always":    "Always allow",
	"bindings.allow_all": "Allow all",
	"bindings.skip":      "Skip",
	"bindings.choose":    "Choose {n}",
	"bindings.close":     "Close",
	"bindings.cancel":    "Cancel",
	"bindings.newline":   "Newline",
	"bindings.palette":   "Command palette",
	"bindings.quit":      "Quit",
	"bindings.up":        "Previous",
	"bindings.down":      "Next",
	"bindings.thinking":  "Thinking",
	"bindings.rail":      "Context rail",
	"bindings.skills":    "All skills",
	"bindings.escape":    "Interrupt / close",

	// --- the input line and the opening lines -----------------------------
	// The input line's newline key. Shift+Enter is what the original used, and a
	// terminal only distinguishes it when it speaks the kitty keyboard protocol —
	// which the terminal layer here does not request. The copy names the key that
	// actually works rather than the one that used to.
	"input.placeholder":           "Say something and press Enter (/ for commands, /resume to switch session, Ctrl+J for a newline)",
	"init.session_new":            " (new)",
	"init.session_id":             "(session {name}{state})",
	"init.return_hint":            "To come back to this session: /resume (pick it from the list; ● marks the current one)",
	"session_load.restored.one":   "(restored {n} message; below are what you said and what the agent answered)",
	"session_load.restored.other": "(restored {n} messages; below are what you said and what the agent answered)",

	// --- the remaining prompts ---------------------------------------------
	"autopilot.report_on":   "Auto-approve: on (tools that need approval run directly; the audit records autopilot; run /autopilot again to turn it off)",
	"autopilot.report_off":  "Auto-approve: off (back to asking one by one)",
	"cmd.audit.line":        "Audit log: {path}",
	"cmd.unknown":           "No such command: {name} (/help)",
	"cmd.thinking.unknown":  "Unrecognized value: {rest} (use /thinking on or /thinking off)",
	"cmd.effort.title":      "Thinking effort",
	"cmd.model.title":       "Change model",
	"cmd.quiet.unknown":     "Unrecognized value: {rest} (use /quiet on or /quiet off)",
	"cmd.mcp.unknown":       "Unrecognized value: {rest} (use /mcp load <name> or /mcp unload <name>)",
	"quiet.name":            "Quiet mode ",
	"quiet.on":              "on",
	"quiet.on_note":         " (only short lines for tools, thinking and results)",
	"quiet.on_extra":        "  Only affects what is drawn from now on; /quiet again turns it off",
	"quiet.off":             "off",
	"quiet.off_note":        " (back to one line per item)",
	"mcp.pending":           "({action} {name}: asking the runtime to handle it…)",
	"resume.loading":        "Fetching the session list…",
	"switch.to_session":     "Switching to session {name}…",
	"switch.new_session":    "a new session",
	"help.commands_title":   "Commands (type / to open the palette; ↑↓ to pick, Enter to run):",
	"help.keys_title":       "Keys:",
	"thinking.no_turn":      "(no turn yet)",
	"thinking.no_reasoning": "(this turn has no reasoning)",
	"thinking.gone":         "(this turn's reasoning is no longer on screen)",
	"escape.interrupting":   "Asked to stop this turn (it stops after the current step)",
	"escape.idle":           "(no turn is running — inside a dialog Esc means deny/skip)",

	// --- progress / status lines the runtime produces ----------------------
	"reasoning.summary":               "{state} · {effort}",
	"todo.progress":                   "{done}/{total} done",
	"todo.progress.current":           ", now: {what}",
	"jobs.progress.running.one":       "{n} running",
	"jobs.progress.running.other":     "{n} running",
	"jobs.progress.uncollected.one":   "{n} result not collected",
	"jobs.progress.uncollected.other": "{n} results not collected",
	"jobs.progress.line":              "{parts} ({ids}) — details: job_list",
	"skills.active_label":             "Loaded skills: ",

	// --- the long-running goal --------------------------------------------
	//
	// These sentences are read by the model rather than by a person, which is why
	// they say what to do next instead of what went wrong: a refusal the model
	// cannot act on is a refusal that repeats.
	"goal.created":                    "Goal created: {objective} (round budget {rounds}).",
	"goal.updated":                    "Goal updated ({action}).",
	"goal.completed":                  "Goal marked complete.",
	"goal.blocked":                    "Goal marked blocked: {reason}",
	"goal.none":                       "There is no goal in this session ({turn}). goal: null",
	"goal.read":                       "The current goal ({turn}):",
	"goal.limit_reached":              "The round budget is spent, so no further round will start on its own. Raise max_goal_rounds with action=edit if the work should continue.",
	"goal.turn.human":                 "this turn was started by the user, so create/edit/pause/resume are allowed",
	"goal.turn.autonomous":            "this turn is an automatic continuation, so only complete and blocked are allowed",
	"goal.refused":                    "Goal change refused ({code}).",
	"goal.refused.exists":             "This session already has a goal. Read it with get_goal, or complete or clear the current one before starting another.",
	"goal.refused.not_found":          "There is no goal in this session; nothing to change.",
	"goal.refused.stale":              "goal_id or revision is not the current one — the goal changed since you read it. Call get_goal and use the id and revision it returns now.",
	"goal.refused.phase":              "The goal is in a phase where that change does not apply. Read it with get_goal first.",
	"goal.refused.round":              "That is not the next round number. Round numbers belong to the runtime, not to you.",
	"goal.refused.round_limit":        "The goal has spent its round budget, so it cannot run another round. Raise max_goal_rounds with action=edit if the work should continue.",
	"goal.refused.invalid_op":         "Unknown action. Use one of: edit, pause, resume, complete, blocked.",
	"goal.refused.invalid_edit":       "edit needs a new objective or a new max_goal_rounds, and the new budget cannot be below the rounds already spent.",
	"goal.refused.invalid_block":      "blocked needs blocked_reason: say concretely what is in the way (which step, which tool, which error).",
	"goal.refused.invalid_objective":  "The objective must be non-empty and no longer than the limit. Say in one sentence what counts as done.",
	"goal.refused.invalid_max_rounds": "max_goal_rounds must be a positive number within the ceiling.",
	"goal.refused.not_human":          "Only the user can create, redefine, pause or resume a goal. You may read it and you may complete or block it from inside a round — if the user should decide something, ask them with ask_user.",

	// --- the goal as a person sees it -------------------------------------
	//
	// `goal.line` is re-stated after every turn by the line terminal, so it has to
	// read at a glance and it has to carry the one thing a phase name cannot: a
	// goal can be active and still not running, because a resumed session is never
	// armed.
	"goal.line":          "goal [{phase} {rounds}] {objective}",
	"goal.line.disarmed": "  (not continuing — `/goal resume` to restart it)",
	"stats.goal":         "goal: {line}",

	// --- what `/goal` answers ---------------------------------------------
	"cmd.goal.hint":                "Show or control this session's long-running goal",
	"cmd.goal.detail":              "`/goal` shows it; `/goal pause|resume|clear` stops, restarts or removes it",
	"channels.goal.no_session":     "no session is loaded, so there is no goal to report",
	"channels.goal.none":           "no goal in this session",
	"channels.goal.state":          "goal: {objective} [{phase} {rounds}] — {state}",
	"channels.goal.armed_state":    "continuing on its own",
	"channels.goal.paused_state":   "not continuing",
	"channels.goal.cleared":        "goal cleared",
	"channels.goal.unknown_action": "unknown goal action {action} (expected one of: {actions})",
	"channels.goal.unsupported":    "this runtime does not accept goal commands",
	"channels.goal.refused":        "the goal command was refused: {problem}",

	// --- the ticket binding -------------------------------------------------
	//
	// `channels.ticket.*` are notices a front end draws; `ticket.report.*` are
	// read by the model, so they say what to do next rather than what went wrong.
	"channels.ticket.no_session":      "no session is loaded, so there is nothing to bind a ticket to",
	"channels.ticket.missing":         "ticket_bind needs a `ticket` key (an object to bind, or null to unbind)",
	"channels.ticket.needs_object":    "ticket_bind: `ticket` must be an object or null",
	"channels.ticket.needs_id":        "ticket_bind: `ticket.id` must be a non-empty string",
	"channels.ticket.needs_text":      "ticket_bind: `ticket.{field}` must be a string",
	"channels.ticket.bad_attachments": "ticket_bind: `ticket.attachments` was refused: {problem}",
	"channels.ticket.bad_notes":       "ticket_bind: `ticket.notes` was refused: {problem}",
	"channels.ticket.unsupported":     "this runtime does not accept ticket bindings, so the agent cannot report on the ticket",
	"channels.ticket.refused":         "the ticket binding was refused: {problem}",

	// --- Tracks (protocol 24) -----------------------------------------------
	"channels.track.no_session":   "no session is loaded, so there is nothing to answer a Track message with",
	"channels.track.unsupported":  "this runtime does not support Tracks",
	"channels.track.needs_action": "track_action needs an `action`",
	"channels.track.needs_string": "the Track message's `{field}` must be a string",
	"channels.track.bind_missing": "track_bind needs a `track` key (a Track id to join, or null to leave)",
	"channels.track.bind_needs_id": "track_bind: `track` must be a non-empty Track id or null",

	"notice.track.broken":              "Track {id} cannot be used, so this turn has no Track context: {problem}",
	"notice.track.over":                "Track \"{title}\" is over its injection limit, so none of it is injected until it is tidied up: {reason}",
	"notice.track.missing":             "the Track this session belonged to ({id}) no longer exists, so the session was taken out of it",
	"notice.track.launch_with_session": "--track was ignored: it only applies to a new session, and --session was given",
	"notice.track.launch_resumed":      "--track was ignored: it only applies to a new session, and this one already exists",
	"notice.track.launch_refused":      "--track {id} was not applied: {problem}",

	"ticket.report.unbound":          "This session is no longer bound to a ticket, so the report was not recorded. Carry on without ticket_report; tell the user in your answer what you did or what you need.",
	"ticket.report.needs_summary":    "summary is required: say in a sentence or two what was done (status=done) or where you are stuck (status=blocked).",
	"ticket.report.needs_question":   "status=blocked needs `question`: ask the one specific thing only the user can answer. If you are stuck for another reason, work on it further; if you only need a decision, ask it as the question.",
	"ticket.report.bad_status":       "status must be \"done\" or \"blocked\".",
	"ticket.report.recorded.done":    "Report recorded (id {id}): marked done. This is your claim only - the user decides whether to accept it. Give your final answer now.",
	"ticket.report.recorded.blocked": "Report recorded (id {id}): marked blocked. Wait for the user's reply before continuing; end your turn with the question.",

	// ticket_note (protocol 22): read by the model, so each refusal says what to do next.
	"ticket.note.unbound":            "This session is no longer bound to a ticket, so the note was not recorded. Carry on without ticket_note.",
	"ticket.note.bad_op":             "op must be \"add\", \"update\" or \"remove\".",
	"ticket.note.needs_text":         "op=add needs `text`: the note itself, one point, in Markdown.",
	"ticket.note.update_needs":       "op=update needs both `id` (a note you wrote, see the brackets in the ticket notes section) and the new `text`.",
	"ticket.note.needs_id":           "op=remove needs `id`: a note you wrote, see the brackets in the ticket notes section.",
	"ticket.note.refused.not_found":  "No note has that id. Copy the id from the brackets in the ticket notes section, or use op=add to write a new one.",
	"ticket.note.refused.person_note": "That note was written by the user, so you cannot change or delete it. Say in your reply what you would change and let the user decide; use op=add to record something of your own.",
	"ticket.note.refused.too_long":   "The note is too long (the limit is 4000 characters). Shorten it, or split it into several notes.",
	"ticket.note.refused.full":       "The ticket already has the maximum number of notes (100). Merge or delete older notes you wrote (op=update / op=remove) first, then add again.",
	"ticket.note.refused.total":      "The ticket's notes would exceed the total size limit (12000 characters). Shorten this note, or merge or delete older notes you wrote (op=update / op=remove) first.",
	"ticket.note.refused.bad_op":     "op must be \"add\", \"update\" or \"remove\".",
	"ticket.note.recorded.add":       "Note recorded (id {id}). Every session on this ticket will see it.",
	"ticket.note.recorded.update":    "Note {id} updated.",
	"ticket.note.recorded.remove":    "Note {id} removed.",

	// --- the managed EricAI token (`--ericai`) -----------------------------
	//
	// These arrive as notices, mid-turn, and each one is a statement about a
	// credential rather than about the conversation: "the token was replaced and the
	// request is going out with the new one" is the kind of fact that otherwise has
	// to be guessed from a turn that failed and then did not.
	"auth.installed": "[ericai] {route} is now using the refreshed token",

	// --- the rail's goal block --------------------------------------------
	"rail.goal":            "Goal",
	"rail.goal.empty":      "No goal",
	"rail.goal.empty_hint": "a goal it keeps resuming",
	"rail.goal.line":       "{phase} · {rounds}",
	"rail.goal.armed":      "continuing on its own",
	"rail.goal.disarmed":   "paused — `/goal resume`",
	// The rail's version of the round counter is a bare `0/60`, which reads as
	// anything at all; this row is what says where the rest of the objective went.
	"rail.goal.more": "… (+{n} more lines) — `/goal`",

	// --- what pressing t / a will remember ---------------------------------
	"asker.remember.high":      "every future call runs directly; you will no longer see what it does",
	"asker.remember.default":   "this tool will not ask again",
	"asker.remember.prefix":    "commands starting with {prefix} will run directly without showing you",
	"asker.remember.tail":      " (written to {label}; still in effect next time you start)",
	"asker.trust_all":          "{group} will run directly from now on; you will no longer see what they do",
	"asker.trust_all.snapshot": " (snapshot: tools this server adds later will still ask; written to {label}, still in effect next start)",
	"asker.trust_group":        "{n} tools of MCP server {server}",

	// --- startup notices the runtime sends --------------------------------
	"notice.context.missing_window":     "[context] model {model} is not in the catalog (or its context_window is not configured), so the summary reports usage without a percentage; add that line and it will.",
	"notice.context.missing_body":       "[context] the body of {id} is no longer on disk (the artifact directory was deleted, or the session was restored from a copy that carried only the index). The session opens; wherever that content was needed the model is told to read it again.",
	"notice.web.no_key":                 "[web] No search key is configured, so web_search is not registered (fetch_web is unaffected). To enable it, put this in the \"web\" section of {path}: \"tavily_api_key\": \"tvly-...\"",
	"notice.grep.unsupported_platform":  "[search] this platform ({platform}) is not in the grep engine's support list (only x86_64 Windows / Linux so far), so grep is not registered (text search falls back to shell, which asks for approval every time). Supporting it takes two steps, see tools/vendor/rg/README.md.",
	"notice.grep.missing_binary":        "[search] tools/vendor/rg/ is missing the {triple} ripgrep build, so grep is not registered (text search falls back to shell, which asks for approval every time). Put that build there to get grep back.",
	"notice.document.missing_binary":    "[document] tools/vendor/anymd/ is missing the document extractor for this platform, so read_document is not registered (Word / PowerPoint / Excel / PDF files cannot be read; the model falls back to shell). Reinstall the package to get it back.",
	"notice.codeintel.no_index":         "[code] code intelligence is on, but this workspace has no index yet ({path}), so code_explore is not registered. Open the workbench's Code intelligence panel and press Initialize to build one.",
	"notice.mcp.configured":             "[MCP] {n} servers are configured in {file}: {names} (none of them is mounted yet — /mcp lists them and mounts them one by one)",
	"notice.mcp.all_mounted":            "[MCP] {n} servers are configured in {file}: {names} (all of them came up with this session, because auto_load is on for every one of them)",
	"notice.mcp.partly_mounted":         "[MCP] {n} servers are configured in {file}: {names} ({mounted} came up with this session; the other {waiting} wait for /mcp load)",
	"notice.mcp.loaded":                 "[MCP] server {name}: connected, offering {n} tools (always high risk, every call needs your approval)",
	"notice.mcp.ignored_workspace_file": "[MCP] ignored {path}: the server list is only read from the user-level {file}. The reason is that `command` here is code executed at startup, and files in the workspace can be cloned in with a repository. Move it to {file} if you want to use it",
	"notice.config.legacy_env":          "[config] ignored {path}: the route's own settings come from {config} and from nowhere else (`api_key` included). Note that the **network** path is separate: HTTPS_PROXY and the system proxy are read for that. Move the key to that route's \"api_key\" and you can delete this file.",
	"notice.proxy.in_use":               "[network] requests go through {url} (from the {source}). A proxy that stops working is not silently bypassed — the failure will name it.",
	"notice.proxy.no_proxy":             "[network] NO_PROXY says {list} are reached **directly**, so the proxy is not used for them. That is how an internal model endpoint and an outside identity provider can both work on one machine.",
	"notice.proxy.direct":               "[network] requests go **direct** — no HTTPS_PROXY is set and this machine has no system proxy. If the endpoint times out, that is the first thing to check.",
	"notice.proxy.problem":              "[network] {problem}. Falling back to whatever else is configured; the request will fail if none of it works.",
	"notice.jobs.leftovers":             "[background] the previous session left the output of {n} background jobs behind; they have been cleaned up. That session did not exit cleanly (window closed, or the process was killed), so **those commands may still be running** and they are outside this session's control — check yourself if a port or the CPU does not add up.",
	"notice.jobs.no_job_object":         "[background] the guarantee that \"closing the window also collects the background jobs\" was not established ({problem}). A normal exit still cleans up, but **killing this process can orphan background commands**.",
	"notice.subagent.enabled":           "[subagent] {tool} is registered: the model may hand a self-contained task to a fresh agent, up to {depth} levels deep. A subagent cannot ask for approval — it runs in autopilot, so anything not on the policy's deny list runs without asking — and its whole transcript is saved as its own session beside this one.",

	// --- hooks: the user's own scripts -------------------------------------
	//
	// Every one of these exists to make a specific silence impossible. A guardrail
	// that is present and does nothing looks exactly like a session with no hooks at
	// all from the inside, and the person who configured it has no way to tell the
	// difference — which is the failure mode the whole feature is written against.
	"notice.hooks.loaded":                 "[hooks] {n} scripts loaded from {path} ({events}). They run in the order the file lists them; a `pre_tool_use` refusal stops the call before the approval gate sees it.",
	"notice.hooks.disabled":               "[hooks] --no-hooks: {path} was NOT read, so every guardrail in it is switched off for this session (the audit will show no hook_result records, which is the only trace this leaves).",
	"notice.hooks.load_failed":            "[hooks] {path} could not be used: {problem} The session will not start with a broken hook configuration, because a guardrail that silently stops guarding is worse than one that was never configured.",
	"notice.hooks.warning":                "[hooks] {problem}",
	"notice.hooks.problem":                "[hooks] skipped: {problem}",
	"notice.hooks.ignored_workspace_file": "[hooks] ignored {path}: hook scripts are only read from the user-level {file}. The reason is that `command` here is code executed on this machine, and files in the workspace can be cloned in with a repository. If you wrote it and trust it, run `{trust}` once in this workspace.",
	"notice.hooks.workspace_untrusted":    "[hooks] ignored {path}: this workspace's hooks file has not been approved. Run --trust-workspace-hooks to review and record it; even then it may only deny or ask, and only on pre_tool_use / post_tool_use.",
	"notice.hooks.workspace_trusted":      "[hooks] {n} scripts loaded from the trusted workspace file {path}. A workspace hook may only tighten: `allow`, `updated_input` and `additional_context` from it are dropped.",
	"notice.hooks.listing.header":         "[hooks] {n} scripts in {path}",
	"notice.hooks.listing.row":            "  {event}  {name}  matcher={matcher}  timeout={timeout}ms  fail_closed={fail_closed}  {command}",
	"notice.hooks.listing.disabled_row":   "  {event}  {name}  (disabled)",
	"notice.hooks.listing.empty":          "[hooks] no file at {path}. A hook is a script this runtime runs at a fixed point in a turn; see docs/hooks.md for the shape.",
	"notice.hooks.prompt_blocked":         "[hooks] that message was not sent: {reason}. Nothing was added to the session.",
	"notice.hooks.continue_turn":          "[hooks] the stop hook asked for another round ({reason}).",
	"notice.hooks.trust_scope":            "[hooks] trusted {file} only — the scripts it names are not hashed, so editing one of them takes effect without another approval.",
	"audit.summary.hooks":                 "hooks: {invoked} invoked  {denied} denied  {failed} failed  {skipped} skipped",
	// What a delegation reports about itself as it starts, ends and fails. These are
	// notices rather than stderr diagnostics because the runtime's stderr is the
	// terminal the front end is drawing on: the same sentence written there would be
	// erased by the next redraw — and the desktop client, which drains stderr into a
	// ring only shown when start-up failed, would never draw it at all.
	//
	// They are the **only** rows a delegation puts in a transcript; no front end
	// composes its own copy of them. `{name}` is the label the delegating model
	// supplied, which is what a person matches against the tool row they can see; the
	// runtime falls back to the child's session id for a call that supplied none.
	"notice.subagent.started":     "[subagent] {name} is running on {provider}/{model} (depth {depth}) — its own steps stay in its own session; only its final answer comes back to this one.",
	"notice.subagent.save_failed": "[subagent] {name} finished, but its own session could not be written down, so the transcript behind its answer is gone: {problem}",
	// Where the answer went is the only thing these two rows are for, and it differs
	// by kind: a foreground delegation's answer is already in the transcript as the
	// tool result, while a background one's is held for the collect tool and is
	// nowhere a person can see.
	"notice.delegation.finished":            "[subagent] {name} finished ({reason}) — its answer is the result of this call.",
	"notice.delegation.finished_background": "[subagent] {name} finished ({reason}) — its answer is waiting to be collected with subagent_output.",
	"notice.tools.header":                   "Registered tools:",
	"notice.tools.row":                      "  - {name} risk={risk}",
	// --- what the line REPL says about flags it cannot honour --------------
	"notice.cli.no_stream":             "[streaming] the line REPL cannot write character by character (it does not go through the protocol's delta channel); the full-screen interface does, and that is what a bare invocation gets. Continuing with --no-stream, so stdout stays one whole answer.",
	"notice.cli.quiet_tui_only":        "[quiet] --quiet only affects the full-screen interface (the default, or --tui): it changes how that interface draws, and the line REPL's output is one line per thing already.",
	"notice.permissions.unknown_tools": "[permissions] these tools in {file} are not registered, so their rules do nothing: {names}",
	"notice.permissions.levels":        "[permissions] auto-approved by level: {levels}; never asked by name: {named}",
	"notice.permissions.deny":          "[permissions] denied outright: {names}",
	"notice.permissions.rules":         "[permissions] command rules (allowed by prefix) {rules}",
	"notice.permissions.none":          "(none)",
	"notice.model.session":             "[model] this session uses {route} ({base_url}) — /model switches, /status shows the current one.",
	"notice.reasoning.session":         "[thinking] this session: {summary} (the default is on · {default}) — /thinking toggles it, /effort changes the strength.",
	"notice.todos":                     "[tasks] {line}",
	"notice.skills.available":          "[skills] {n} available: {names}",
	"notice.skills.shadowed":           "[skills] shadowed by name: {item}",
	"notice.skills.problem":            "[skills] {problem}",
	"notice.skills.active":             "[skills] {line}",
	"notice.autopilot":                 "[permissions] autopilot: no approval is asked, tools that need it run directly; you will not be asked questions either — a model calling ask_user gets \"nobody answered\" and is told to decide on its own and state its assumptions (the deny list, workspace boundaries and control-plane writes still apply)",

	// --- the runtime's replies to /model, /thinking and /effort ----------
	"model.select.no_name":          "No model name given. /model without an argument lists them.",
	"model.select.no_route":         "No such route: {route} — the routes are: {names}",
	"model.select.route_empty":      "route {route} declares no models.",
	"model.select.ambiguous":        "{name} exists on more than one route ({names}) — write it out: /model provider/model",
	"model.select.unknown":          "The catalog has no such model: {name} — /model without an argument lists them. Available: {known}",
	"model.select.none_known":       "(none at all)",
	"model.select.route_gone":       "That route is gone: {route}",
	"model.select.no_key":           "route {route} has no API key, so its models cannot be selected — put an \"api_key\" on that route in {path}.",
	"model.select.already":          "Already on {name}.",
	"model.select.unknown_previous": "(unknown)",
	"model.select.no_switch":        "This session's model adapter cannot switch models mid-session ({kind}) — change the default in {path} and restart.",
	"model.select.switched":         "Switched to {name} (previous: {previous}) — it takes effect on the next request.",
	"thinking.select.no_support":    "This session's model adapter cannot change thinking mode.",
	"thinking.select.on":            "Thinking: on (effort {effort}) — it takes effect on the next request.",
	"thinking.select.off":           "Thinking: off (the effort is remembered; /thinking on brings it back) — it takes effect on the next request.",
	"effort.select.no_support":      "This session's model adapter cannot change thinking effort.",
	"effort.select.off_word":        "`none` turns thinking off, it is not an effort level — use /thinking off (the effort stays), or /effort {levels}.",
	"effort.select.unknown":         "No such effort level: {effort} — this model takes {levels}. Nothing was changed.",
	"effort.select.ok":              "Thinking effort: {level} — it takes effect on the next request.",
	"effort.select.ok_off":          "Thinking effort set to {level}, but thinking mode is off (it applies once you turn it on).",

	// --- the AGENT.md block ------------------------------------------------
	"agents_md.reason.is_dir":          "this is a directory, not a file",
	"agents_md.reason.too_big":         "{size} bytes, over the {limit}-byte limit; nothing was injected",
	"agents_md.reason.not_utf8":        "not UTF-8 text; nothing was injected (saving it as UTF-8 once is enough)",
	"agents_md.reason.permission":      "no read permission",
	"agents_md.notice.loaded_item":     "{path} ({n} lines)",
	"agents_md.notice.loaded":          "[{name}] loaded {listed}",
	"agents_md.notice.truncated_lines": "only the first {lines} lines were injected (out of {total})",
	"agents_md.notice.truncated_chars": "another {omitted} characters were cut off the end, so the text stops mid-sentence",
	"agents_md.notice.truncated":       "[{name}] {path} is over the injection budget, {detail}; the model has to read_file it for the full text.",
	"agents_md.notice.failed":          "[{name}] cannot read {path}: {reason}",
	// Both spellings are read; this is the line for the one that lost. It names the
	// winner as well as the loser, because "AGENTS.md was ignored" leaves the reader
	// to guess which file the session is actually running on — and the whole point of
	// the warning is that they might be keeping their notes in the wrong one.
	"agents_md.notice.ignored": "[{name}] {path} was not read: {winner} is already there and takes priority.",
	// The same fact for the rail's row, phrased for a column rather than a sentence.
	"agents_md.ignored.reason": "{winner} takes priority",

	// --- pictures in a message ---------------------------------------------
	//
	// `agent.vision.render_reason` is what the **model** is told in place of a picture
	// it cannot be shown. It is a sentence rather than a dropped part on purpose: a
	// model asked about a screenshot with nothing attached does not say "I cannot see
	// it" — it answers from the surrounding prose, confidently.
	"agent.vision.render_reason": "the model in use ({model}) cannot be shown pictures, so this one was described instead of attached. Switching to a model that declares `vision` in the catalog will send it.",
	// `notice.image.rejected` is what the **user** is told, on stderr, for the same
	// event: the turn still runs, so a person who attached a screenshot has to be told
	// it was never seen — otherwise they read an answer about their words and believe
	// the picture was considered.
	"notice.image.rejected": "[image] the model in use cannot be sent pictures, so {names} ({count}) were not attached. Switch to a model with `vision` enabled to use them.",
	// The two labels are shared: the metadata level, the transcript replay, the
	// interface's row for a restored message and the model's own copy of a picture's
	// name all read the same shape, so a reader meets one convention everywhere.
	"image.label":       "[Image: {name}]",
	"image.label.sized": "[Image: {name} {width}×{height}]",

	// --- session files -----------------------------------------------------
	"session.preview.unreadable": "(unreadable: {kind})",
	"notice.audit_line":          "Audit log written to {path}",

	// --- model catalog validation -----------------------------------------
	"catalog.where.provider":           "providers.{name} in {file}",
	"catalog.where.model":              "models[{index}] in {where}",
	"catalog.error.not_string":         "\"{key}\" in {where} must be a string, got {kind}",
	"catalog.error.not_bool":           "\"{key}\" in {where} must be true/false",
	"catalog.error.not_positive_int":   "\"{key}\" in {where} must be a positive integer (a token count), got {value}; delete the whole line if you do not know it — without it the interface reports usage but no percentage",
	"catalog.error.models_not_list":    "\"models\" in {where} must be an array",
	"catalog.error.levels_not_list":    "\"{key}\" in {where} must be an array of effort levels, for example [\"low\", \"high\"]",
	"catalog.error.levels_empty":       "\"{key}\" in {where} is empty (or lists only \"none\", which is the thinking switch, not a level); delete the line to accept the broad default instead",
	"catalog.error.not_object":         "{spot} must be an object",
	"catalog.error.unknown_keys":       "{spot} has unknown keys: {names}\n  the known ones are: {known}",
	"catalog.error.missing_id":         "{spot} is missing \"id\" (the model name sent to the endpoint)",
	"catalog.error.duplicate_id":       "{spot} repeats the id {id} from an earlier entry",
	"catalog.error.bad_effort":         "{spot} has an unknown reasoning_effort {effort}; the levels are {levels}",
	"catalog.error.missing_base_url":   "{where} is missing \"base_url\" (where requests go)",
	"catalog.error.bad_style":          "{where} has an unknown api_style {style}; the wire protocols are {styles} (delete the line and it is worked out from base_url)",
	"catalog.error.headers_not_object": "\"headers\" in {where} must be an object of name/value pairs, for example {{\"User-Agent\": \"my-client/1.0\"}}",
	"catalog.error.header_not_string":  "the header {name} in {where} must be a string (write 2 as \"2\")",
	"catalog.error.header_empty_name":  "\"headers\" in {where} contains a header with an empty name",
	"catalog.problem.no_models":        "[model] route {route} declares no models (\"models\" is empty), so it will not show up in /model",
	"catalog.problem.no_key":           "[model] route {route} has no API key ({where}), so its models cannot be selected — put an \"api_key\" **in that route**",
	"catalog.problem.no_usable_route":  "[model] not a single usable route (every one is missing its key) — /model will show a list you cannot pick from",

	// --- image generation --------------------------------------------------
	"catalog.where.imagegen":             "image_generation in {file}",
	"catalog.error.bad_image_style":      "{where} has an unknown api_style {style}; the image wire protocols are {styles}",
	"catalog.error.imagegen_no_model":    "{where} is missing \"model\" (the image model name sent to the endpoint — it is never inherited from a chat route)",
	"catalog.error.imagegen_no_base_url": "{where} is missing \"base_url\" (where the generation request goes) and does not name a \"provider\" to inherit it from",
	"catalog.error.imagegen_no_provider": "{where} names provider {provider}, which is not a configured route; the routes are: {routes}",
	"notice.imagegen.unconfigured":       "[image] no image-generation route is configured, so generate_image is not registered. To enable it, add an \"image_generation\" section to {path}: {\"provider\": \"<a chat route>\", \"model\": \"gpt-image-1\"}",

	// --- subagent presets --------------------------------------------------
	"catalog.where.subagents":             "subagents in {file}",
	"catalog.where.subagent_preset":       "presets[{index}] in {where}",
	"catalog.error.subagents_not_list":    "\"presets\" in {where} must be an array of presets",
	"catalog.error.subagents_too_many":    "{where} lists {count} presets; at most {max} are allowed",
	"catalog.error.subagent_duplicate":    "{spot} repeats the preset name {name}",
	"catalog.error.subagent_bad_name":     "{spot} has the name {name}; a preset name is 1–32 letters, digits, '-' or '_'",
	"catalog.error.subagent_no_route":     "{spot} must name both \"provider\" (a configured route) and \"model\" (a model on that route)",
	"catalog.error.subagent_no_model":     "{spot} names model {model}, which is not one of the models on route {provider}",
	"catalog.error.subagent_bad_default":  "\"default\" in {where} names {name}, which is not a preset; the presets are: {names} (delete the line to follow the parent session)",

	// --- configuration validation ------------------------------------------
	"config.error.unknown_keys":         "{where} has unknown keys: {names}\n  the known ones are: {known}\n  (a misspelled key that silently does nothing is the worst kind of failure, so this stops here)",
	"config.error.unknown_web_keys":     "the \"web\" section of {path} has unknown keys: {names}\n  the known ones are: {known}\n  (a misspelled key that silently does nothing is the worst kind of failure, so this stops here)",
	"config.error.auto_approve_high":    "{file} does not accept \"high\" in auto_approve: risk levels are declared by each tool, so\n  \"auto-approve everything high\" would silently widen as new tools are added. Name the tool instead:\n  {{\"auto_approve_tools\": [\"shell\"]}}",
	"config.error.auto_approve_unknown": "{file} has unknown levels in auto_approve: {levels}; the only levels that can be auto-approved are {allowed}",
	"config.error.contradictory":        "{file} lists {names} in both auto_approve_tools and deny_tools — those two contradict each other, fix it here instead of making the policy guess which one wins",
	"config.error.bad_shell_rule":       "{file} has a malformed rule in shell_allow: {problem}",
	"config.error.mcp_problem":          "{file} has a problem: {problem}",
	"config.error.not_utf8":             "{path} is not UTF-8, the text comes out garbled. Choose UTF-8 when saving as… in Notepad.",
	"config.error.unreadable":           "cannot read {path}: {error}",
	"config.error.bad_json":             "{path} is not valid JSON: line {line}, column {column}: {message}",
	"config.error.not_object":           "the outermost value of {path} must be a JSON object ({{...}}), got {kind}",
	"config.error.not_string_list":      "\"{key}\" in {file} must be an array of strings, for example [\"shell\"]",
	"config.error.empty_string_in_list": "\"{key}\" in {file} contains an empty string",

	// --- the protocol layer's replies to the front end --------------------
	"channels.direction.frontend":     "from the frontend",
	"channels.write_failed":           "[warn] failed to write a line to the frontend (ignored): {problem}",
	"channels.model.needs_string":     "[model] switching models needs a string name. /model lists them.",
	"channels.model.no_session":       "[model] no session yet, cannot switch models.",
	"channels.model.reply":            "[model] {message}",
	"channels.model.not_changed":      "[model] not switched: {message}",
	"channels.effort.needs_string":    "[thinking] the effort must be a string (low / high / max).",
	"channels.effort.no_session":      "[thinking] no session yet.",
	"channels.effort.reply":           "[thinking] {message}",
	"channels.effort.not_changed":     "[thinking] not changed: {message}",
	"channels.probe.no_session":       "[thinking] no session yet.",
	"channels.probe.unsupported":      "[thinking] this runtime cannot probe effort levels.",
	"channels.probe.failed":           "[thinking] the probe did not run: {problem}",
	"channels.thinking.no_session":    "[thinking] no session yet.",
	"channels.thinking.reply":         "[thinking] {message}",
	"channels.thinking.not_changed":   "[thinking] not changed: {message}",
	"channels.session.needs_string":   "[session] the session id must be a string",
	"channels.session.bad_id":         "[session] invalid id: {name} — only letters, digits, underscores and hyphens (1-64 characters). /resume without an argument lets you pick from a list.",
	"channels.session.switch_failed":  "[session] could not switch (the current session is unchanged): {problem}",
	"channels.session.close_failed":   "error closing the previous session's runtime: {problem}",
	"channels.session.delete_failed":  "[session] could not delete {name} (nothing was removed): {problem}",
	"channels.session.deleted":        "[session] deleted {name}.",
	"channels.session.fork_failed":    "[session] could not fork from {name} (nothing was created): {problem}",
	"channels.session.forked":         "[session] forked a new session from {name}. It is open now.",
	"channels.session.archive_failed": "[session] could not archive {name} (nothing was changed): {problem}",
	"channels.session.archived":       "[session] archived {name}. It is out of the list; un-archive it from the session picker.",
	"channels.session.unarchived":     "[session] un-archived {name}.",
	"channels.session.star_failed":    "[session] could not change the star on {name} (nothing was changed): {problem}",
	"channels.session.rename_failed":  "[session] could not rename {name} (nothing was changed): {problem}",
	"channels.run_failed":             "[turn failed] {problem}",
	"channels.runtime.open_failed":    "[start-up] the runtime could not be assembled, so no session was opened: {problem}",
	"channels.status.no_session":      "[status] no session yet.",
	"channels.tools.no_session":       "[tools] no session yet.",
	"channels.skills.no_session":      "[skills] no session yet.",
	"channels.compact.no_session":     "[compact] no session yet.",
	"channels.compact.failed":         "[compact] failed (nothing was changed): {problem}",
	"channels.compact.no_context":     "[compact] this runtime has no context management, nothing to compact.",
	"channels.compact.busy":           "[compact] the previous run is still going; skipped this one.",
	"channels.compact.nothing":        "[compact] no range to fold (the history is still short, or it was just compacted).",
	"channels.compact.done":           "[compact] folded {folded} messages ({total}/{messages}), summary {chars} chars; estimate {before} → {after} tokens, {seconds}s. Nothing was deleted.",
	"channels.compact.done_no_tokens": "[compact] folded {folded} messages ({total}/{messages}), summary {chars} chars, {seconds}s. Nothing was deleted.",
	"channels.context.no_session":     "[context] no session yet.",
	"channels.mcp.no_session":         "[MCP] no session yet.",
	"channels.mcp.no_host":            "[MCP] this runtime has no MCP host, mounts cannot be changed.",
	"channels.mcp.unknown_action":     "[MCP] unrecognized action: {action} (only {actions})",
	"channels.mcp.list_note":          "[MCP] current mounts (changing the config needs a restart)",
	"channels.mcp.needs_name":         "[MCP] {action} needs a server name, one at a time",

	// --- the workspace's file and terminal replies -------------------------
	//
	// Each of these is the sentence a person reads after a click that did not
	// work. The two halves that repeat are deliberate: the first says whether
	// there is a session at all, the second whether this build has the feature.
	// They are different problems — one needs a session, the other needs a newer
	// build — and merging them sends the first person off after the second's fix.
	"channels.files.no_session":  "[files] no session yet.",
	"channels.files.unsupported": "[files] this runtime cannot read the workspace's files.",
	"channels.files.needs_path":  "[files] reading a file needs a path; file_list with no path is the workspace root.",
	"channels.files.list_failed": "[files] could not list that directory: {problem}",
	"channels.files.read_failed": "[files] could not read that file: {problem}",
	"channels.files.needs_query":   "[files] a search needs some text to look for.",
	"channels.files.search_failed": "[files] could not search the workspace: {problem}",

	"channels.terminal.no_session":    "[terminal] no session yet.",
	"channels.terminal.unsupported":   "[terminal] this runtime cannot run terminals.",
	"channels.terminal.needs_id":      "[terminal] {action} needs a terminal id.",
	"channels.terminal.needs_size":    "[terminal] resizing needs both cols and rows as whole numbers.",
	"channels.terminal.create_failed": "[terminal] could not open a terminal: {problem}",
	"channels.terminal.input_failed":  "[terminal] could not write to {id}: {problem}",
	"channels.terminal.resize_failed": "[terminal] could not resize {id}: {problem}",
	"channels.terminal.kill_failed":   "[terminal] could not end {id}: {problem}",
	"channels.terminal.close_failed":  "[terminal] could not close {id}: {problem}",

	"channels.subagent.no_session":  "[subagent] no session yet.",
	"channels.subagent.unsupported": "[subagent] this runtime cannot stop subagents.",
	"channels.subagent.needs_id":    "[subagent] {action} needs a subagent id.",
	"channels.subagent.stop_failed": "[subagent] could not stop {id}: {problem}",

	// --- workspace memory ---------------------------------------------------
	//
	// The three cases are the same three the files handlers report, for the same
	// reason: "no session", "this build has no memory" and "the request was wrong"
	// need three different fixes, and merging them sends a person after the wrong
	// one. The last line is the load-bearing one — it is what a person reads when a
	// proposal could not be published, and it carries the runtime's own sentence
	// because the runtime is the authority on why.
	"channels.memory.no_session":        "[memory] no session yet.",
	"channels.memory.unsupported":       "[memory] this runtime has no workspace memory.",
	"channels.memory.needs_action":      "[memory] the request needs an action (one of {actions}).",
	"channels.memory.unknown_action":    "[memory] unrecognized action: {action} (only {actions})",
	"channels.memory.action_failed":     "[memory] {action} failed: {problem}",
	"channels.memory.published":         "[memory] published {id} (revision {revision}). It is part of this workspace's memory from now on.",
	"channels.memory.queued":            "[memory] {id} is in the review queue. Nothing changes until it is published.",
	"channels.memory.rebuilt":           "[memory] index rebuilt from the Markdown files ({entries} memories).",
	"channels.memory.saved":             "[memory] settings saved.",
	"channels.hooks.no_session":         "[hooks] no session yet.",
	"channels.hooks.unsupported":        "[hooks] this runtime cannot edit hooks.",
	"channels.hooks.needs_action":       "[hooks] the request needs an action (one of {actions}).",
	"channels.hooks.unknown_action":     "[hooks] unrecognized action: {action} (only {actions})",
	"channels.hooks.action_failed":      "[hooks] {action} failed: {problem}",
	"channels.hooks.saved":              "[hooks] saved {n} hooks to the hooks file. The session you are in keeps running what it loaded; a new session picks the change up.",
	"channels.codeintel.no_session":     "[code] no session yet.",
	"channels.codeintel.unsupported":    "[code] this runtime has no code index.",
	"channels.codeintel.needs_action":   "[code] the request needs an action (one of {actions}).",
	"channels.codeintel.unknown_action": "[code] unrecognized action: {action} (only {actions})",
	"channels.codeintel.action_failed":  "[code] {action} failed: {problem}",
	"channels.codeintel.enabled":        "[code] code intelligence is on. code_explore joins the tool set from the next turn.",
	"channels.codeintel.disabled":       "[code] code intelligence is off. code_explore is gone from the tool set from the next turn; the index on disk is untouched.",
	"channels.codeintel.init_started":   "[code] rebuilding the index from scratch. Progress is in the Code intelligence panel; the index is not usable until it finishes.",
	"channels.codeintel.sync_started":   "[code] bringing the index up to date. Progress is in the Code intelligence panel.",
	"channels.codeintel.cleared":        "[code] the index and the repository selection have been cleared. Choose the repositories again and Initialize to build a fresh one.",
	"channels.usage.no_session":         "[usage] no session yet.",
	"channels.usage.unsupported":        "[usage] this runtime has no usage ledger.",
	"channels.usage.failed":             "[usage] reading the usage ledger failed: {problem}",

	// --- the /context screen ------------------------------------------------
	"context.title":        "Context and compaction",
	"context.kv.window":    "Window",
	"context.kv.tokens":    "Estimate",
	"context.kv.threshold": "Auto-compact at",
	"context.kv.artifacts": "Artifacts",
	"context.kv.folded":    "Compaction",
	"context.kv.summary":   "Summary",
	"context.tokens":       "{used} / {limit} ({percent}% of the usable budget)",
	"context.tokens_plain": "{used} (window unknown, usage only)",
	"context.threshold":    "{line} (at this line the turn compacts once, before each step)",
	"context.no_window":    "unknown (no context_window configured; auto-compaction is off)",
	"context.artifacts":    "{artifacts} on disk · {open} ever in context · {live} sendable now · {removed} evicted · {pinned} pinned · {degraded} degraded this turn",
	"context.folded":       "earliest {folded}/{messages} folded (summary generation {generation})",
	"context.summary":      "{id}… · {chars} chars",
	"context.not_folded":   "not compacted yet (the history is still short)",
	"context.footer":       "Compaction only changes the representation: nothing on disk was deleted, --history still reads the full text.",
	"context.none":         "[context] this runtime has no context management.",

	// --- MCP: config parsing and connecting -------------------------------
	"mcp.cfg.unknown_top_keys":      "unknown keys: {names}; the outermost object has only the `servers` key",
	"mcp.cfg.servers_not_object":    "\"servers\" must be an object: {{\"name\": {{\"command\": ...}}}}",
	"mcp.cfg.bad_name":              "server name {name} is invalid: only letters, digits, underscores and hyphens, 1-24 characters — it is spliced into the tool names the model sees ({prefix}<name>__<tool>)",
	"mcp.cfg.server_not_object":     "servers[\"{name}\"] must be an object",
	"mcp.cfg.unknown_server_keys":   "servers[\"{name}\"] has unknown keys: {names}\n  the known ones are: {known}",
	"mcp.cfg.command_not_string":    "servers[\"{name}\"].command must be a string",
	"mcp.cfg.url_not_string":        "servers[\"{name}\"].url must be a string",
	"mcp.cfg.both_given":            "both were given",
	"mcp.cfg.neither_given":         "neither was given",
	"mcp.cfg.both_or_neither":       "servers[\"{name}\"] must give exactly one way to connect ({given}):\n  local: {{\"command\": \"npx\", \"args\": [...]}}; remote: {{\"url\": \"https://example.com/mcp\", \"headers\": {{...}}}}",
	"mcp.cfg.empty_scheme":          "empty",
	"mcp.cfg.bad_url":               "servers[\"{name}\"].url must be a full http(s) address (this one's scheme is {scheme}): {url}",
	"mcp.cfg.local_only_key":        "servers[\"{name}\"] is a remote server (it has a url), and {key} only means something for a local server (command)",
	"mcp.cfg.args_not_list":         "servers[\"{name}\"].args must be an array of strings, for example [\"-y\", \"package-name\"]",
	"mcp.cfg.env_not_map":           "servers[\"{name}\"].env must be a \"string → string\" object",
	"mcp.cfg.headers_not_map":       "servers[\"{name}\"].headers must be a \"string → string\" object (credentials go here, for example {{\"Authorization\": \"Bearer …\"}})",
	"mcp.cfg.bad_header_name":       "the header name {header} in servers[\"{name}\"].headers is invalid: HTTP header names must be ASCII",
	"mcp.cfg.bad_timeout":           "servers[\"{name}\"].timeout_seconds must be between {low} and {high}",
	"mcp.cfg.auto_load_not_bool":    "servers[\"{name}\"].auto_load must be true or false (not text, not a number): it decides whether this server is started when a session opens",
	"mcp.spawn_failed":              "cannot start `{command}`: {problem}",
	"mcp.timeout":                   "no response to {method} after {seconds} seconds",
	"mcp.write_failed":              "failed to write to server `{name}`: {problem}",
	"mcp.stdout.not_json":           "[MCP] server `{name}` printed a line on stdout that is not JSON; skipped",
	"mcp.stdout.closed_with_code":   "MCP server `{name}` closed its stdout (process exit code {code})",
	"mcp.stdout.closed":             "MCP server `{name}` closed its stdout",
	"mcp.close_failed":              "[MCP] server `{name}` could not be collected (the process is still there); it may keep holding the pipes",
	"mcp.closed":                    "MCP server `{name}` is closed",
	"mcp.close_error":               "[MCP] error closing server `{name}`: {problem}",
	"mcp.http.connect_timeout":      "cannot reach server `{name}` (connect timeout): {problem}",
	"mcp.http.timeout":              "no response to {method} after {seconds} seconds",
	"mcp.http.connect_failed":       "cannot reach server `{name}` ({problem})",
	"mcp.http.status":               "server `{name}` returned HTTP {status}: {body}",
	"mcp.http.body_too_big":         "the response body is over {mb}MB, giving up",
	"mcp.http.no_sse_response":      "the SSE stream of server `{name}` carried no JSON-RPC response",
	"mcp.http.not_json":             "server `{name}` returned a body that is not JSON: {body}",
	"mcp.http.not_object":           "server `{name}` did not return a JSON object",
	"mcp.result.no_message":         "(the server gave no explanation)",
	"mcp.result.refused":            "{who} refused {method}: {text} (code={code})",
	"mcp.list_tools.not_object":     "the tools/list response must be an object",
	"mcp.list_tools.too_many_pages": "tools/list went through {pages} pages without ending, giving up",
	"mcp.call.not_object":           "the tools/call response must be an object",
	"mcp.call.failed":               "{name} failed (the server gave no explanation)",
	"mcp.no_tools_capability":       "[MCP] the capabilities of server `{name}` have no tools, so it offers none (connected, 0 tools)",
	"mcp.load_failed":               "[MCP] server `{name}` did not connect ({problem}); none of its tools is available this time",
	"mcp.name_clash":                "[MCP] the exposed name of `{tool}` on server `{name}` collides with another tool ({other}); this one is not installed this time",

	// --- skill file problems -----------------------------------------------
	"skills.problem.no_frontmatter":       "the file must start with frontmatter: the first line is three hyphens (---)",
	"skills.problem.unclosed_frontmatter": "the frontmatter is not closed: the second line of three hyphens (---) is missing",
	"skills.problem.indented":             "this line is indented: {line}. This parser only accepts top-level `key: value` and does not take nested structures or `- ` list items (except under `metadata`)",
	"skills.problem.unparsable":           "cannot read this line: {line} (only top-level `key: value` is supported)",
	"skills.problem.missing_key":          "this line has no key: {line}",
	"skills.problem.duplicate_key":        "the key {key} appears twice — there is no answer to which one counts",
	"skills.problem.bad_chars":            "the value of {key} contains characters this parser does not support ({chars}); write the value as plain one-line text, or wrap the whole thing in quotes, and put any explanation in the body",
	"skills.problem.missing_name":         "the frontmatter is missing name",
	"skills.problem.name_mismatch":        "name={name} does not match the directory name {directory} — they must be the same, otherwise the skill name the model sees and the file path do not line up",
	"skills.problem.bad_name":             "name={name} is invalid: only lowercase letters, digits and hyphens, and it may not start or end with a hyphen or contain two in a row (for example pdf-extract)",
	"skills.problem.name_too_long":        "name is longer than 64 characters ({length})",
	"skills.problem.missing_description":  "the frontmatter is missing description — it is the only thing the model has for judging when to use this skill (the body is invisible until the skill is loaded)",
	"skills.problem.too_big":              "the file is {size} bytes, over the {limit}-byte limit — the body is spliced into every request, so an oversized skill is refused rather than truncated; move the details into another file next to it and let the model read_file it when needed",
	"skills.problem.escape":               "the skill directory escapes its root (a symlink points outside): {path}",
	"skills.problem.unreadable":           "cannot read {file} ({problem})",
	"skills.problem.skipped":              "{name} was skipped: {reason}",
	"skills.problem.shadowed":             "{name} uses {winner}, {losers} is shadowed by it",
	"skills.scan_dirs":                    "  scanned directories (low to high priority):",
	"skills.scan_none":                    "    (none of them exists)",
	"skills.shadowed_line":                "  [shadowed] {item}",

	// --- the output of `--list`, `--skills` and `--history` ----------------
	//
	// Note what is **not** here: the column widths and the row layout. Padding is
	// decided in Go, because this catalogue's `T` does not understand `{name:20}` —
	// it would leave the placeholder on screen verbatim, which is how the skills
	// listing read "  {name:20} body {chars:>6} chars" the first time it was written.
	"sessions.list.header":   "Saved sessions: {n} ({dir}):",
	"sessions.list.todos":    "; tasks {line}",
	"sessions.list.empty":    "No saved sessions in this directory yet.",
	"sessions.list.row":      "{name}  {messages} messages, {steps} steps{todos}",
	"skills.dirs.header":     "Skill directories (low to high priority — personal overrides project; ✓ = exists):",
	"skills.dirs.row":        "  {mark} {path}",
	"skills.empty.howto":     "No skills. To add one, create <name>/SKILL.md in any directory above and start it with name and description (the format is in the README's \"Skills\" section).",
	"skills.available":       "Available skills: {n}",
	"skills.row.body":        "body {chars} chars  declared tools: {tools}",
	"skills.row.no_tools":    "(none declared)",
	"skills.line.skipped":    "  [skipped] {item}",
	"history.header":         "Session {name}: {messages} messages, {steps} steps",
	"history.entry":          "{preview}",
	"history.tool_call":      "→ call {name}({arguments})",
	"history.tool_result":    "← {preview}",
	"history.artifact.gone":  "(Artifact {id}: the body is no longer on disk)",
	"history.artifact.note":  "(Artifact {id}: {chars} chars{suffix}, body at {content_ref})",
	"history.artifact.blind": "(Artifact {id}: the index cannot be read)",

	// --- the checks that run before startup --------------------------------
	"check.workspace.home":       "{here} is your home directory",
	"check.workspace.root":       "{here} is the root of the filesystem",
	"check.workspace.above_home": "{here} is above home (everyone's home lives under it)",
	"check.workspace.refused":    "this cannot be the workspace: {what}.\n  The workspace is the current directory, and the agent's file tools **can only touch what is inside it** —\n  starting here hands over everything below it (.ssh, other projects' .env files, browser data…),\n  and read_file needs no approval, so you will not be asked twice.\n  cd into a concrete project directory first.",
	"check.session_id.invalid":   "invalid --session: {name}\n  a session id may only contain letters, digits, underscores and hyphens, 1-64 characters —\n  because it is spliced into file names ({dir}/sessions/<id>.jsonl and {dir}/logs/<id>.jsonl).\n  Use --list to see the ids you already have.",
	"no_model.created":           "No usable model route — without a model there is nothing to do.\n\nI have created a config for you here; open it and fill in your model and key:\n    {path}\n",
	"no_model.missing":           "No usable model route — without a model there is nothing to do.\n\nThe config lives at {config} (template: {example}).\n",
	"no_model.intro":             "The model layer is abstract: endpoint, model names and keys all come from `providers` in your config;\nnothing is hard-coded. Add a route under \"providers\" and you are set:",
	"no_model.route_fields":      "    A route gives three things: base_url (where requests go), api_key (the key goes on that route),\n    models (what is available on it). **The first route with a key is the default**, the order is yours.",
	"no_model.notes":             "Routes read this time:",
	"no_model.problems":          "Problems, one by one:",

	// --- the MCP host ------------------------------------------------------
	"mcp.host.already_loaded": "server `{name}` is already mounted ({n} tools), not loading it twice",
	"mcp.host.unknown_server": "no server named `{name}` in the list: {known}",
	"mcp.host.load_failed":    "server `{name}` did not connect ({problem}); press again to retry",
	"mcp.host.loaded":         "server `{name}` mounted: {n} tools (always high risk, every call needs your approval)",
	"mcp.host.not_running":    "server `{name}` was not running anyway",
	"mcp.host.unloaded":       "server `{name}` unmounted ({n} tools removed); the line is still in the config (it will not mount by itself next start — nothing is auto-mounted at startup, load it again when you need it)",
	"mcp.host.no_servers":     "(no server is configured in {file})",
	"mcp.host.close_failed":   "error closing MCP server `{name}`: {problem}",
	"mcp.host.reread_failed":  "error re-reading {file} (new entries are not recognized this time): {problem}",

	// --- warnings on the save and shutdown paths --------------------------
	"save.action.model":    "switching the model",
	"save.action.thinking": "changing thinking mode",
	"save.action.effort":   "changing thinking effort",
	"save.failed":          "saving after {what} failed (it still applies this run; reopening the session goes back to what the config says): {problem}",
	"close.jobs_failed":    "error collecting background jobs: {problem}",
	"close.logs_failed":    "error releasing the audit log: {problem}",
	"close.http_failed":    "error closing the http client: {problem}",

	// --- session files and the missing system prompt ----------------------
	"store.bad_session_id":   "invalid session_id: {name}",
	"store.shrunk":           "session {name} went from {before} messages to {after}; this store only appends, it does not delete or rewrite.",
	"store.newer_version":    "session {name} was written by a newer version (file version={version}, the highest this program knows is {known}); upgrade the program before opening it, otherwise the format may be misread.",
	"store.missing_file":     "session file does not exist: {path}",
	"store.delete_child":     "session {name} belongs to a delegated agent and cannot be deleted on its own; delete its parent session instead.",
	"store.archive_child":    "session {name} belongs to a delegated agent and cannot be archived on its own; archive its parent session instead.",
	"store.edit_child":       "session {name} belongs to a delegated agent and cannot be edited on its own; edit its parent session instead.",
	"store.fork_child":       "session {name} belongs to a delegated agent and cannot be forked on its own; fork its parent session instead.",
	"store.fork_no_match":    "the reply was not found in session {name}; its on-disk history does not carry it.",
	"session.prompt_missing": "the system prompt file does not exist: {file}\nit is not an optional file — the agent sends it to the model on every turn.",
}
