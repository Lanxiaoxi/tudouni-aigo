// Package protocol is the contract between a front end and the runtime.
//
// The runtime is a child process whose stdin/stdout carry JSONL: one JSON
// object per line, UTF-8, newline terminated, flushed every line. The front end
// draws the interface and answers the two questions the runtime cannot answer
// on its own (approval, and asking the user something). Everything else is the
// runtime's job.
//
// Two numbers travel in an envelope, and they are not the same thing:
//
//   - VERSION (`v`) is the shape of the envelope. Not agreeing on it is a hard
//     failure — a line we cannot parse is worse than no line.
//   - PROTOCOL (`init.protocol`) is the semantic version of the conversation.
//     Not agreeing on it is survivable: a front end that does not know `delta`
//     simply ignores it, which is why the full answer still arrives in
//     `ui(run_finished).answer`.
//
// Messages are maps rather than structs on purpose. Both sides upgrade
// independently, and the rule that makes that safe is "ignore what you do not
// recognise, keep going". A struct with strict unmarshalling breaks that rule by
// design.
package protocol

// VERSION is the envelope version. This is the one hard failure point.
const VERSION = 1

// PROTOCOL is the semantic version of the conversation.
//
// 2 added `delta` and `delta_reset`. An older front end needs no change: it
// ignores the two unknown message kinds, and the complete answer still arrives
// in `ui(run_finished).answer`.
//
// 3 corrects the `step` a `delta` carries. It used to be inferred here as "the
// last record's step plus one", which gave a turn's **first two** steps the same
// number — so a front end that groups a streaming block by that number never
// learned that the second step had begun. The field keeps its name, type and
// meaning; only its value is now right, which is why a front end written against
// 2 still parses every message it receives.
//
// 4 adds the workspace's two non-session capabilities: Files (`file_list`,
// `file_read`) and Terminal (`terminal_list`, `terminal_create`, `terminal_input`,
// `terminal_resize`, `terminal_kill`, plus the `terminal_*` kinds on the `ui`
// channel). Additive in the same way 2 was: a front end that knows neither simply
// never asks, and one that does not know `terminal_output` ignores a kind it cannot
// draw — which is why the state snapshot also carries the terminal list, and why a
// terminal's whole life is still observable from `ui(state)` alone.
//
// 5 adds the wall-time breakdown to `ui(status)`: a `timing` group beside
// `counters` and `usage`, summed by the runtime from the audit log the same way
// the two above are. It is the `--audit` report's own timing line as fields
// rather than prose, and it exists for the front ends: the TUI reads the audit
// file itself, and the desktop has no such file, so the status screen is where
// its "where did the turn's seconds go" panel gets its numbers. Additive again —
// a front end that does not know the key simply never reads it.
//
// 6 adds workspace memory: `memory_list` / `memory_action` inbound, and one more
// `ui` kind (`memory`) carrying the panel's snapshot. Additive in the same way 4 was:
// a front end that knows neither simply never asks, and one that does not know the
// `memory` kind ignores it — nothing about a session's behaviour depends on the panel
// being drawn.
//
// 7 adds `session_fork` inbound: copy a saved session up to a chosen reply,
// under a fresh id, and open the copy. An older front end simply never sends
// the message, and nothing about a session's behaviour depends on it. A front
// end that draws a fork control gates it on this number: a runtime below 7
// would silently ignore the message, and a button that answers with nothing is
// a promise the runtime behind it cannot keep.
//
// 8 adds `memory_pending` to the `ui(state)` snapshot: the count of memory
// proposals waiting for review. Additive, like the terminal list in 4: a front
// end that does not know the key simply never reads it, and without it the
// workbench badge stayed empty after a `memory_propose` because the full
// snapshot only travels on `ui(memory)`, which a front end only asks for when
// the panel is open. A front end that draws the badge gates it on this number:
// a runtime below 8 never sends the key, and a badge that read "absent" as
// zero would hide a queue the runtime is holding.
//
// 9 adds the workspace's code index: `codeintel_action` inbound, a `codeintel`
// kind on the `ui` channel carrying the workbench panel's whole snapshot, and a
// `codeintel` group on `ui(state)` saying only whether the capability is enabled,
// whether an index exists and whether a build is running.
//
// Like 6, this is purely additive and a front end that knows none of it simply
// never asks. Two shapes are worth noting because they are this number's own
// design rather than a repetition of the memory one:
//
//   - **A build answers immediately.** `init` and `sync` start a background pass
//     and reply `started`; progress arrives as `ui(codeintel)` messages carrying a
//     `progress` object. A protocol whose reply waited for a multi-minute build
//     would block every other message on the connection, including the ones
//     drawing the progress it was waiting for.
//   - **`enabled` and "an index exists" are separate facts.** They travel as two
//     keys on both the panel snapshot and `ui(state)` because a person reaches
//     both mismatched states — built-but-turned-off, and turned-on-but-never-built
//     — and a single boolean could not express either.
//
// 10 batched `ask_user`'s questions into one panel.
//
// 11 adds `usage_stats` inbound and a `usage` kind on the `ui` channel: the
// cross-workspace usage ledger folded into the numbers the desktop's usage
// panel draws. One inbound message with no arguments, one outbound snapshot
// with `problem` beside it on refusal — the memory/codeintel shape. Additive
// in the same way 6 was: a front end that does not know the kind ignores it,
// and nothing about a session's behaviour depends on the panel being drawn.
//
// 12 splits the usage snapshot's `by_day` by model: a day whose rows record
// models may carry a `models` map of `{model: tokens}`. Additive in the same
// way 8 was — a runtime below 12 sends days without the key, and a front end
// that does not know it reads the day totals exactly as before. The absence
// rule runs the other way too: a day with no modeled rows omits the key, so
// a front end that draws per-model charts hides them rather than inventing a
// split the ledger never recorded.
//
// 13 adds `probe_effort` inbound and a `probe_effort` kind on the `ui`
// channel: one ask to the endpoint per offered reasoning level, and the
// answer beside it. A front end that does not know the kind ignores it, and
// one that draws a probe control gates it on this number — a runtime below
// 13 would silently drop the message, and a button that answers with nothing
// is a promise the runtime cannot keep.
//
// 14 gives the code index a repository selection. `config` may now also carry
// `repos` (workspace-relative paths, "" the whole workspace): the first write
// is the person confirming which repositories the index covers, and it is
// **locked** from then on — the only door back is the new `clear` action,
// which deletes the index and resets the selection. The `ui(codeintel)`
// snapshot gains `repos` (the saved selection, absent until one is made),
// `candidates` (what `DiscoverRepos` found, so the first-run checklist can be
// drawn) and `new_repos` (repositories discovered since the selection was
// made, reported so a newly cloned repo is never silently unindexed). A
// front end that knows none of it keeps working: `config` without `repos`
// only writes the switch, and a runtime below 14 simply never sends the keys.
//
// 15 tells a front end that a probe's rows are **one answer asked repeatedly**.
// `ui(probe_effort).probe` may now carry `levels_are_one_answer`, present only
// when true: the Messages wire has no field for a level — this program
// translates one into `thinking.budget_tokens`, and a probe uses the protocol
// floor — so the endpoint never sees the level. The runtime then asks **once**
// and copies that reading onto every level, rather than spending five more real
// requests to learn nothing. The absence rule keeps the old reading (no key
// means the rows are per level), which is what a runtime below 15 means by
// sending rows at all. Purely additive for the same reason 13 was.
//
// 16 adds the hooks panel: `hooks_list` / `hooks_action` inbound and a `hooks` kind on the
// `ui` channel carrying the panel's whole snapshot (the user's hooks file as editable
// rows, the state of each hook against the running session, how each script's latest run
// ended, and the workspace's own file read-only). Additive in the same way 6 was: a front
// end that knows neither never asks, and nothing about a session's behaviour depends on
// the panel being drawn. A front end that draws the panel gates it on this number — a
// runtime below 16 would answer with nothing, and a button that answers with nothing is a
// promise the runtime cannot keep.
//
// 17 adds suggested replies: a `suggestions` kind on the `ui` channel carrying
// `run_id` and `replies` (0 to 3 strings the person is likely to send next), and
// `set_suggestions` inbound with `on`. The kind arrives **after** that turn's
// `ui(run_finished)`, from a side request that is not part of the conversation, and
// only when no automatic round follows; a front end that does not know it ignores
// it, and one that draws the buttons treats a click as the person sending the text.
// Additive in the same way 13 was.
//
// 18 adds the ticket reporting channel: `ticket_bind` inbound (bind this session
// to a ticket, or `null` to unbind), a `ticket_report` kind on the `ui` channel
// (the agent's `ticket_report` tool call, forwarded verbatim), and an `init.ticket`
// field carrying the binding and every report made under it. The runtime does not
// know where tickets are stored or what their state machine is; it only remembers
// the binding in session metadata, offers the reporting tool while bound, and
// writes each report down **before** announcing it so `init.ticket.reports` can
// always reconcile a message the front end missed. Additive in the same way 13
// was: a front end that knows none of it never sends the bind, and a runtime
// below 18 silently ignores it — which is why a front end that draws a reporting
// state gates the bind on this number instead of assuming the channel exists.
//
// 19 adds ticket attachments: `ticket_bind.ticket.attachments` (optional; absent
// or null means none; at most 50 `{name, path, bytes}` objects) and the same list on
// `init.ticket.attachments` (always an array). The front end copies each file into
// the session's workspace **before** binding and sends only where it put them; the
// runtime stores the list in the session metadata, names the files in the payload
// tail every round so the agent can read them, and refuses the whole bind (a `ticket`
// warn notice) if any entry is malformed or escapes the workspace. Additive in the
// same way 18 was: a runtime below 19 ignores the unknown key and the agent simply is
// not told about the files, which is why a front end that stages attachments gates it
// on this number.
//
// 20 adds `file_search` inbound (`query`, required) and a `file_search` kind on
// the `ui` channel: entries anywhere in the workspace whose **name** contains the
// query, case-insensitively, as `file_list` rows plus `query` (echoed, so a front
// end that typed ahead can drop a stale answer) and `truncated`. The walk skips
// dependency/build/VCS trees and is capped (see `files.SearchMaxResults`). A front
// end that draws a workspace search gates it on this number: a runtime below 20
// silently ignores the message, and a search box that never answers is a promise
// the runtime behind it cannot keep.
//
// 21 adds the unreported-turn fact for tickets: a `ticket_turn_end` kind on the
// `ui` channel (`ticket_id`, `turn_id`, `session_id`, `at_ms`) and
// `init.ticket.turn_ends` (always an array of `{turn_id, at_ms}`, newest 20). It is
// sent when a bound session's turn **answered**, made no `ticket_report`, and no
// automatic round follows; recorded before it is announced, like a report. It
// never claims the work is done — the front end's state machine decides what a
// stopped-without-saying turn means. Additive: a runtime below 21 never sends it,
// and a front end that does not know it ignores it.
//
// 22 adds ticket notes: `ticket_bind.ticket.notes` (optional; absent or null means
// none; at most 100 `{id, text, author, updated_at_ms}` rows, `author` being
// "person" or "agent", one note at most 4000 characters, 12000 in total) which
// **replaces** the runtime's copy wholesale and refuses the whole bind if any row
// is bad; a `ticket_note` tool (registered with `ticket_report`, never given to
// sub-agents, the agent may only edit notes it wrote) whose writes are forwarded
// as a `ticket_note` kind on the `ui` channel (`ticket_id`, `op_id`, `session_id`,
// `op`, `note_id`, `text`, `at_ms`) after they are in the session file; and
// `init.ticket.notes` / `init.ticket.note_ops` (always arrays, the latter the
// newest 50 writes) for reconciliation. Additive: a runtime below 22 ignores the
// `notes` key and has no tool, so a front end gates sending notes on this number.
//
// 23 adds session stars and titles: `session_star` (`session_id`, `starred`) and
// `session_rename` (`session_id`, `title`) inbound, and `starred` / `title` on every
// `sessions` row (always present: `false` / `""`). Both are metadata edits and both
// are allowed on the mounted session, mid-turn. A starred session is kept in the
// list even past the list's cap. Additive: a runtime below 23 silently ignores the
// two messages and sends rows without the fields, so a front end gates the two
// controls on this number and reads a missing field as `false` / `""`.
//
// 24 adds Tracks, the topic-level context shared by several sessions
// (docs/design/track.md, docs/design/track-contract.md): `track_list`,
// `track_action` (`create` / `rename` / `pause` / `resume` / `archive` / `reopen` /
// `delete`) and `track_bind` (`track`: an id, or `null` to leave) inbound, a `track`
// kind on the `ui` channel answering all three, `init.track` (always present:
// `null` or `{id, title, status}`), and `track_id` on every `sessions` row. The
// runtime reads the Track's directory on every request and renders it into the
// payload tail; the session holds only a reference, in metadata. `--track <id>`
// joins a **new** session at start-up. Additive: a runtime below 24 ignores the
// three messages and sends neither field, so a front end gates the feature on this
// number and reads a missing `track_id` as null.
//
// 25 makes Track answers addressable and honest. `track_list` / `track_action` /
// `track_bind` take an optional `request_id`, echoed on the `ui(track)` or
// `notice(code=track)` that answers it, so a front end with several Track requests
// in flight on one connection matches answers by id instead of by guess. A refused
// `track_bind` now carries `bound: null` like a successful one. A `track_action`
// whose verb happened but whose detail could not be read afterwards answers with
// `changed` and a null `detail`, never `error`. Additive: a runtime below 25 sends
// no `request_id`, and a front end falls back to its old matching for it.
//
// 26 adds the context browser: `context_inspect` answers with `ui(context_items)`
// (the request row by row, in payload order, rows adding up to
// `estimated_tokens`, plus the trailing note's last change as `note_before` /
// `note_after`), and `context_item_read` answers with `ui(context_item)` (one
// row's body as the request sends it, capped). Additive: a front end hides the
// browser below 26.
//
// 27 adds a Track's session history (docs/design/track-contract-3.md):
// `track_action` gains `enable_history` / `disable_history` and the asynchronous
// `summarize_session` (with `session_id` and `force`; answered once, later, by a
// `ui(track)` echoing `request_id`), the error codes `busy` / `edited` /
// `not_member` / `empty` / `no_model` / `model`, `history_injection` /
// `session_file_count` / `session_bytes` on TrackSummary, and `session_files` /
// `history_budget` on TrackDetail. Additive: a runtime below 27 answers
// `unknown_action` and sends none of the fields.
//
// 28 adds Track references (docs/design/track-contract-4.md): `track_action`
// gains `add_ref` / `remove_ref` with a workspace-relative `path`, the error
// codes `bad_path` / `too_many`, the problem code `missing`, and `ref_files:
// [{path, size, mtime_ms, missing}]` on TrackDetail. Additive: a runtime below 28
// answers `unknown_action` and sends no `ref_files`.
const PROTOCOL = 28

// Message keys used by every envelope.
const (
	KeyVersion = "v"
	KeyType    = "t"
	KeyKind    = "kind"
)

// Message kinds travelling front end -> runtime.
const (
	InUserMessage        = "user_message"
	InPermissionResponse = "permission_response"
	InQuestionResponse   = "question_response"
	InSessionSwitch      = "session_switch"
	InSessionList        = "session_list"
	InSessionDelete      = "session_delete"
	InSessionArchive     = "session_archive"
	// InSessionStar sets or clears a session's star (`starred`, absolute state) and
	// InSessionRename sets or clears its title (`title`, "" clears). Both edit the
	// session's metadata, and both are allowed on the mounted session — see
	// `Server.editSession` for how that is made safe mid-turn.
	InSessionStar   = "session_star"
	InSessionRename = "session_rename"
	// InSessionFork copies the mounted session up to a chosen reply, under a
	// fresh id, and opens the copy. The front end names the reply by its text
	// and by the number of user rows it drew above it (see the store's `Fork`
	// for why the two facts are needed at once).
	InSessionFork  = "session_fork"
	InInterrupt    = "interrupt"
	InSetAutopilot = "set_autopilot"
	InSetModel     = "set_model"
	InSetThinking  = "set_thinking"
	InSetEffort    = "set_effort"
	// InSetSuggestions turns suggested replies on or off (`on`). Absolute state,
	// like set_autopilot.
	InSetSuggestions = "set_suggestions"
	InStatus       = "status"
	InTools        = "tools"
	InMCP          = "mcp"
	InCompact      = "compact"
	InContext      = "context"
	// InContextInspect asks for the request row by row (the context browser);
	// InContextItemRead asks for one row's body by `row_id`. Protocol 26.
	InContextInspect  = "context_inspect"
	InContextItemRead = "context_item_read"
	InSkills       = "skills"
	InGoal         = "goal"
	InRefreshState = "refresh_state"
	InShutdown     = "shutdown"

	// Files. Workspace-scoped and read-only in this phase; `file_write` and the
	// rest are deliberately absent rather than declared and unimplemented.
	InFileList   = "file_list"
	InFileRead   = "file_read"
	InFileSearch = "file_search"

	// Terminal. Six verbs, and the split is the runtime's own model of a shell
	// rather than a convenience: a terminal is created once, written to many times,
	// resized when somebody's window changes, killed once, and — separately —
	// forgotten once it has ended. `terminal_close` is not a synonym for
	// `terminal_kill`: one ends a process, the other deletes a record, and the
	// runtime refuses to do the second to a terminal that still needs the first.
	InTerminalList   = "terminal_list"
	InTerminalCreate = "terminal_create"
	InTerminalInput  = "terminal_input"
	InTerminalResize = "terminal_resize"
	InTerminalKill   = "terminal_kill"
	InTerminalClose  = "terminal_close"

	// Subagent. One verb, and it stops one background delegation: a foreground
	// delegation ends with the turn (the interrupt message already reaches it
	// through the parent's turn cancellation), and everything else about a
	// delegation is a tool the model calls, not a message the person sends.
	// The id is the child's session id, the same string every panel row and
	// audit record carries.
	InSubagentStop = "subagent_stop"

	// Workspace memory. Two verbs, and they are not symmetric: `memory_list` reads
	// everything the panel draws, `memory_action` carries one decision.
	//
	// The decisions are the person's, not the model's. `memory_propose` (the model's
	// write path) is a tool and lands in the candidate queue; publishing, rejecting and
	// deprecating are only reachable from here, which is only reachable from a front end
	// somebody is looking at. That split is the design's review rule expressed as two
	// vocabularies.
	InMemoryList   = "memory_list"
	InMemoryAction = "memory_action"

	// The user's hooks file. Two verbs shaped like memory's, for the same reasons:
	// `hooks_list` reads everything the panel draws, `hooks_action` carries one change.
	//
	// The change is a person's, not the model's. A hook is a command this machine runs on
	// every tool call, so editing the list is editing what runs with the person's authority;
	// the model has no tool that reaches it, and its own file tools refuse the path.
	InHooksList   = "hooks_list"
	InHooksAction = "hooks_action"

	// The workspace's code index. **One verb**, unlike memory's two: `status` is one of
	// this message's actions rather than its own kind, because the panel asks for the
	// snapshot on open and after every action anyway — two inbound messages that always
	// produce the same outbound one would be one message with two spellings.
	//
	// `init` and `sync` are here and not tools because building an index is a decision
	// about the person's machine (time, disk, CPU), which is the same rule as the memory
	// verbs: the model cannot spend somebody else's afternoon.
	InCodeIntel = "codeintel_action"

	// The cross-workspace usage ledger. One verb, and no arguments: the panel
	// asks for the whole snapshot on open, and there is nothing on it a person
	// can act on — the one panel whose message carries no action field.
	InUsageStats = "usage_stats"

	// Ask the endpoint which of the current model's reasoning levels it takes.
	// One inbound message, no arguments — the levels are the model's own list
	// and only the runtime knows it — and one outbound `ui` kind with the
	// answer per level. The asks cost real tokens, so the **front end**
	// confirms with the person first; the runtime simply does what it is
	// asked.
	InProbeEffort = "probe_effort"

	// Bind this session to a ticket (`ticket: {id, title, brief}`) or unbind it
	// (`ticket: null`). The key must be present: an absent `ticket` is refused
	// rather than read as an unbind, because guessing "unbind" would silently drop
	// the reporting tool from a session that is still working for a ticket.
	InTicketBind = "ticket_bind"

	// Tracks (protocol 24). `track_list` reads, `track_action` carries one lifecycle
	// verb, `track_bind` moves **this session** in or out of a Track. The key of
	// `track_bind` must be present for the reason `ticket_bind`'s is: an absent key
	// read as "leave" would silently strip a session of its context.
	InTrackList   = "track_list"
	InTrackAction = "track_action"
	InTrackBind   = "track_bind"
)

// Message kinds travelling runtime -> front end.
const (
	OutInit              = "init"
	OutSessionLoad       = "session_load"
	OutEvent             = "event"
	OutUI                = "ui"
	OutNotice            = "notice"
	OutSessions          = "sessions"
	OutPermissionRequest = "permission_request"
	OutQuestionRequest   = "question_request"
	OutDelta             = "delta"
	OutDeltaReset        = "delta_reset"
	// OutRuntimeExited is the client's own message, not the runtime's: it is what a
	// front end is told when the process behind the protocol has ended without being
	// asked to. It carries the exit code, and it exists because the runtime's stderr
	// no longer reaches the terminal (see Client.Start) — so the one failure that
	// used to be visible as a stray line has to be said out loud instead.
	OutRuntimeExited = "runtime_exited"
)

// Channels a delta can arrive on. They must be routed by this field: both
// channels carry strings, and guessing wrong puts a stretch of the model
// thinking out loud into the answer.
const (
	DeltaText      = "text"
	DeltaReasoning = "reasoning"
)

// Kinds of the `ui` message. None of them enter the audit log.
const (
	UIState       = "state"
	UIStatus      = "status"
	UITools       = "tools"
	UIMCP         = "mcp"
	UIContext     = "context"
	// UIContextItems answers `context_inspect`, UIContextItem answers
	// `context_item_read`. A refusal of either carries `problem` beside the
	// envelope rather than arriving as a notice: the browser is a panel over the
	// transcript, and a notice would be printed behind it.
	UIContextItems = "context_items"
	UIContextItem  = "context_item"
	UISkills      = "skills"
	UICompacted   = "compacted"
	UIRunFinished = "run_finished"
	// UISuggestions carries the quick replies for one finished turn. See
	// server_suggest.go for when it is (and is not) sent.
	UISuggestions = "suggestions"

	// Files. The answer to `file_list`; `file_read` reuses the artifact
	// machinery and answers with its own kind.
	UIFiles      = "files"
	UIFileRead   = "file_read"
	UIFileSearch = "file_search"
	UITerminals  = "terminals"

	// Terminal. `terminal_created` is the answer to `terminal_create` (the new
	// terminal's own row); `terminal_output` is the asynchronous stream and is the
	// **only** kind that is high-frequency; `terminal_exit` carries the one status
	// transition a terminal actually has.
	//
	// **There is deliberately no `terminal_state`.** The design listed one, and it
	// was cut for the reason `mcp_servers`' `failed` state was cut before it: a
	// kind nothing can ever emit is a promise to every front end writing an
	// adapter, and it is one nobody has tested. The two transitions such a message
	// would carry are both already covered — creation answers with
	// `terminal_created`, and the only later transition is the exit, which has its
	// own kind because it carries the exit code and the reason.
	UITerminalCreated = "terminal_created"
	UITerminalOutput  = "terminal_output"
	UITerminalExit    = "terminal_exit"

	// Workspace memory. One kind for both verbs: `memory_list`'s whole snapshot, and
	// the answer to a `memory_action` — which is the same snapshot taken again after
	// the change, for the reason the terminal list is re-sent after a create: the panel
	// draws one consistent view rather than patching its own.
	//
	// A refusal arrives as this kind carrying `problem` and no `memory`, never as a
	// notice alone. The panel is a modal layer over the transcript, so a notice lands
	// behind the thing that is covering it — the trap the files panel hit first.
	UIMemory = "memory"

	// The hooks panel: the answer to `hooks_list`, and to every `hooks_action` — the same
	// snapshot taken again after the change, so the panel redraws from one message rather
	// than patching its own copy. A refusal carries `problem` beside the snapshot, for the
	// reason memory's does: the panel is a layer over the transcript, so a notice would be
	// printed behind the thing that is asking.
	UIHooks = "hooks"

	// The workspace's code index: the panel's whole snapshot, and the progress of a
	// build in flight.
	//
	// One kind for both, with `progress` present only while a build runs, because the
	// alternative — a second kind for progress — would make a front end handle two
	// shapes of one panel and keep them in step. A refusal carries `problem` beside the
	// snapshot, for the reason the memory panel carries it: the transcript is behind the
	// panel that is asking.
	UICodeIntel = "codeintel"

	// The cross-workspace usage ledger, folded into the usage panel's numbers.
	// A refusal carries `problem` and no `usage`, for the same reason memory and
	// codeintel do: the transcript is behind the panel that is asking, so the
	// refusal must arrive as the panel's own message rather than as a notice
	// nobody can see.
	UIUsage = "usage"

	// The answer to `probe_effort`: the (model, provider) the probes were about
	// and one row per level — `result` ("ok" / "rejected" / "uncertain") and,
	// when uncertain, the endpoint's own sentence in `note`. A runtime that
	// cannot probe answers this kind with `problem` and no `probe`, for the
	// reason the memory and codeintel panels carry theirs.
	UIProbeEffort = "probe_effort"

	// One report the agent made through `ticket_report`, forwarded as it was
	// recorded. It is sent only after the report is in the session file, so
	// "announced" always implies "recoverable from init.ticket.reports".
	UITicketReport = "ticket_report"

	// A bound turn that answered without a report, with nothing queued after it
	// (protocol 21). Like a report it is in the session file before it is sent,
	// so it can be recovered from init.ticket.turn_ends.
	UITicketTurnEnd = "ticket_turn_end"

	// One write the agent made through `ticket_note` (protocol 22), forwarded
	// after it is in the session file, so "announced" implies "recoverable from
	// init.ticket.note_ops".
	UITicketNote = "ticket_note"

	// The answer to `track_list`, `track_action` and `track_bind` (protocol 24):
	// always the whole Track list, plus the slots the verb fills. A refusal arrives
	// as this kind with `error`, never as a notice alone: the Track view is a layer
	// over the transcript, so a notice would be drawn behind the thing asking.
	UITrack = "track"
)

// Terminal statuses. The runtime is the only source of truth for these; a front
// end displays what it is told and never derives a status of its own.
//
// **`starting` and `failed` are deliberately absent**, although the design lists
// both. Neither can appear on the wire: `Create` is synchronous, so by the time any
// answer travels the shell is either running or the attempt failed — and a failure
// produces no terminal at all, which means an error rather than a row to mark.
// Declaring them would put two values in every front end's switch that no message
// can ever carry.
const (
	TerminalRunning = "running"
	TerminalExited  = "exited"
	TerminalKilled  = "killed"
)

// Reasons a terminal can end, as `ui(terminal_exit).reason` carries them.
//
// They are spelled separately from the statuses above even though the two strings
// coincide today, because they answer different questions and a front end reads
// them from different fields: `status` is "what is this terminal now" and `reason`
// is "why did it end". Folding them into one constant would make a change to
// either vocabulary silently change both.
//
// **The distinction is not cosmetic.** A shell where somebody typed `exit` and one
// that this program killed want different things on screen, and both can report
// exit code 0 — so the reason is the only thing that tells them apart.
const (
	TerminalExitReasonExited = "exited"
	TerminalExitReasonKilled = "killed"
)

// Types a `file_list` row can carry.
const (
	FileTypeFile      = "file"
	FileTypeDirectory = "directory"
)

// Decisions a front end may return for a permission request.
//
// `always_group` means "I agree to release this group"; which tools that covers
// is looked up by the runtime from the snapshot it holds under the request id.
// Letting the client name the tools would let the client rewrite the policy.
var Decisions = []string{"allow", "deny", "always", "always_group"}

// Actions the `mcp` message accepts.
var MCPActions = []string{"list", "load", "unload"}

// GoalActions are the commands a person may give about the session's goal.
//
// They are the human half of the goal tools, and the reason they exist as commands
// at all: a goal the model created for itself has to be visible and stoppable
// without the person having to ask a model to stop it. `clear` in particular is
// only ever a command — the tools cannot delete another person's goal.
//
// The spellings live here rather than being re-exported from the state package: the
// wire vocabulary is this package's business, and a protocol constant that aliased
// a storage one would move the day somebody renamed a field.
const (
	GoalPause  = "pause"
	GoalResume = "resume"
	GoalClear  = "clear"
)

// GoalActions is the wire's own list, for the error message that names them.
var GoalActions = []string{GoalPause, GoalResume, GoalClear}

// Actions a `memory_action` message accepts.
//
// The vocabulary lives here rather than being re-exported from `internal/memory`,
// for the same reason the goal verbs do: the wire's spelling is this package's
// business, and a protocol constant that aliased a storage one would move the day
// somebody renamed a field. `publish`, `reject` and `deprecate` are review decisions;
// `rebuild` repairs the derived index; `config` writes the workspace's settings.
const (
	MemoryPublish   = "publish"
	MemoryReject    = "reject"
	MemoryDeprecate = "deprecate"
	MemoryRebuild   = "rebuild"
	MemoryConfig    = "config"
)

// MemoryActions is the accepted list, for the error message that names them.
var MemoryActions = []string{MemoryPublish, MemoryReject, MemoryDeprecate, MemoryRebuild, MemoryConfig}

// Actions a `hooks_action` message accepts. One: the panel edits a form and writes the
// whole document, because a per-field verb would let two edits interleave into a file
// neither of them described.
const (
	HooksSave = "save"
)

// HooksActions is the accepted list, for the error message that names them.
var HooksActions = []string{HooksSave}

// Actions a `codeintel_action` message accepts.
//
// The spellings live here for the same reason the memory ones do: the wire's vocabulary
// is this package's business, and a constant that aliased a storage package's string
// would move the day somebody renamed a field.
const (
	// CodeIntelStatus reads the panel's snapshot. It changes nothing.
	CodeIntelStatus = "status"
	// CodeIntelConfig writes the enable switch and, when the workspace has
	// several repositories, the repo selection the index covers.
	CodeIntelConfig = "config"
	// CodeIntelInit builds the index from scratch.
	CodeIntelInit = "init"
	// CodeIntelSync brings an existing index up to date.
	CodeIntelSync = "sync"
	// CodeIntelClear deletes the index and resets the repo selection: the
	// selection is locked once made, and this is the only door back to the
	// checklist. The rebuild after it is a plain `init`.
	CodeIntelClear = "clear"
)

// CodeIntelActions is the accepted list, for the error message that names them.
var CodeIntelActions = []string{CodeIntelStatus, CodeIntelConfig, CodeIntelInit, CodeIntelSync, CodeIntelClear}

// Answers a front end may return for a question. The third value the runtime
// can produce — `unavailable`, nobody to ask — is never sent by a front end.
const (
	QuestionAnswered    = "answered"
	QuestionSkipped     = "skipped"
	QuestionUnavailable = "unavailable"
)

// TrustLevels are the levels that may be auto-approved from a config file.
// `high` is deliberately absent: risk levels are declared per tool, so
// "auto-approve everything high" would silently widen as tools are added.
var TrustLevels = []string{"low", "medium"}

// RequiredKeys lists the keys a message of the given kind must carry. It is
// used by tests and by the debug dump; the runtime itself tolerates missing
// optional keys rather than crashing on them.
var RequiredKeys = map[string][]string{
	InUserMessage:        {"v", "t", "text"},
	InPermissionResponse: {"v", "t", "id", "decision"},
	InQuestionResponse:   {"v", "t", "id", "status"},
	InSessionSwitch:      {"v", "t"},
	InSessionList:        {"v", "t"},
	InSessionFork:        {"v", "t", "session_id", "reply"},
	InSessionStar:        {"v", "t", "session_id", "starred"},
	InSessionRename:      {"v", "t", "session_id", "title"},
	InInterrupt:          {"v", "t"},
	InSetAutopilot:       {"v", "t", "on"},
	InSetModel:           {"v", "t", "model"},
	InSetThinking:        {"v", "t", "on"},
	InSetEffort:          {"v", "t", "effort"},
	InSetSuggestions:     {"v", "t", "on"},
	InStatus:             {"v", "t"},
	InTools:              {"v", "t"},
	InMCP:                {"v", "t", "action"},
	InCompact:            {"v", "t"},
	InContext:            {"v", "t"},
	InContextInspect:     {"v", "t"},
	// The row id is required: there is no sensible default for "read which row".
	InContextItemRead: {"v", "t", "row_id"},
	InGoal:               {"v", "t", "action"},
	InRefreshState:       {"v", "t"},
	InShutdown:           {"v", "t"},

	// `path` is deliberately absent from both Files entries: an empty or missing
	// path means the workspace root, and a schema that listed it as required would
	// make "list the root" a message no front end could legally send.
	InFileList: {"v", "t"},
	InFileRead: {"v", "t", "path"},
	// The query is required: there is no sensible default for "search for what".
	InFileSearch: {"v", "t", "query"},

	InTerminalList: {"v", "t"},
	// Nothing is required beyond the envelope: the cwd is optional (the workspace
	// root is the default) and the shell is the runtime's choice, not the client's.
	InTerminalCreate: {"v", "t"},
	// `data` may legitimately be the empty string, so the key has to be present
	// rather than non-empty — the same rule `text` follows on `user_message`.
	InTerminalInput:  {"v", "t", "terminal_id", "data"},
	InTerminalResize: {"v", "t", "terminal_id", "cols", "rows"},
	InTerminalKill:   {"v", "t", "terminal_id"},
	InTerminalClose:  {"v", "t", "terminal_id"},

	InSubagentStop: {"v", "t", "subagent_id"},

	InMemoryList: {"v", "t"},
	// `action` is the verb; the rest of the message is that verb's arguments and is
	// validated by the runtime, which is the side that knows what publishing needs.
	InMemoryAction: {"v", "t", "action"},

	// Same split as memory: the verb is required, its arguments are the runtime's to judge.
	InHooksList:   {"v", "t"},
	InHooksAction: {"v", "t", "action"},

	// `action` is the verb and the arguments are that verb's. `status` takes none, and
	// `config` carries `enabled` — validated by the runtime for the same reason the
	// memory verbs are: it is the side that knows what a switch needs.
	InCodeIntel: {"v", "t", "action"},

	// No arguments at all: the snapshot is the whole answer.
	InUsageStats: {"v", "t"},

	// No arguments: the levels come from the catalogue, not the front end.
	InProbeEffort: {"v", "t"},

	// `ticket` is required to be present but may be null (unbind).
	InTicketBind: {"v", "t", "ticket"},

	// `track` is required to be present but may be null (leave the Track).
	InTrackBind: {"v", "t", "track"},
	// `action` is the verb; `track_id` and `title` are that verb's arguments and are
	// validated by the runtime, which is the side that knows what each verb needs.
	InTrackAction: {"v", "t", "action"},
	InTrackList:   {"v", "t"},
}

// TerminalDefaults are the size a terminal is created with when the client does
// not say. 80x24 is the conventional terminal, and it is what a program reading
// the size before the first `terminal_resize` will believe — so it should be the
// least surprising number rather than an arbitrary one.
const (
	TerminalDefaultCols = 80
	TerminalDefaultRows = 24
)
