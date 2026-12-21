package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/Lanxiaoxi/tudouni-aigo/internal/audit"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/content"
	ctxwin "github.com/Lanxiaoxi/tudouni-aigo/internal/context"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/hooks"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/model"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/security"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/state"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/tools"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/version"
)

// Constants governing one turn.
const (
	// DefaultMaxSteps is how many model round trips one turn may take.
	DefaultMaxSteps = 120
	// MaxParallel bounds a concurrent batch.
	MaxParallel = 8
	// AuditPreviewLimit truncates argument previews recorded in the audit. The
	// full text goes to the approval prompt, which is the thing a person needs to
	// decide; the audit only needs to say roughly what happened, and write_file
	// arguments can be megabytes.
	AuditPreviewLimit = 200
	// DebugPreviewLimit truncates the `--debug` previews on stderr. It is longer
	// than the audit's because it is read by a person watching a session rather
	// than skimmed later, and still bounded because a tool result can be megabytes.
	DebugPreviewLimit = 400
)

// presenceText renders "is there content" for the debug lines.
func presenceText(present bool) string {
	if present {
		return "有"
	}
	return "无"
}

// RunCancelled means the user asked to stop this turn.
//
// It is a distinct type rather than a plain error so the session switch and the
// shutdown path can tell "the user interrupted" apart from "something broke" —
// they end the turn the same way but are reported differently.
type RunCancelled struct{}

func (RunCancelled) Error() string { return "this turn was interrupted" }

// StepLimitExceeded means the turn used up its budget.
//
// It is deliberately not a model error: the session is intact and the work can be
// continued, which is not true of a failed model call. It carries which tools the
// turn kept landing on, because that is the only clue about how to continue more
// cheaply.
type StepLimitExceeded struct {
	Step  int
	Tools []string
}

func (e *StepLimitExceeded) Error() string {
	return fmt.Sprintf("步数用尽（%d 步）。这一轮没有收尾，但会话是完整的 —— 接着跑就行。撞在：%s",
		e.Step, strings.Join(e.Tools, ", "))
}

// EmptyResponse means the model answered with nothing: no text and no tool call,
// only thinking, twice in a row. It is a distinct type rather than a model error
// because the session is intact and the model did not fail — it just did not
// speak, which is a different thing to tell a person.
type EmptyResponse struct {
	Step int
}

func (e *EmptyResponse) Error() string {
	return fmt.Sprintf("模型没有给出正文（%d 步，只有思考过程，也没有调用工具）。会话是完整的，可以换个说法再问一次。", e.Step+1)
}

// StopReason values, used in the run_finished event.
const (
	StopAnswered   = "answered"
	StopMaxSteps   = "max_steps"
	StopCancelled  = "cancelled"
	StopModelError = "model_error"
	StopModelFatal = "model_fatal"
	// StopEmptyResponse is a step that came back with nothing in it: no text and
	// no tool call, only thinking. It is **not** StopAnswered, and the difference
	// is the difference between "here is the answer" and "there is no answer" —
	// a header reading "Answered" above an empty turn is the one outcome a reader
	// cannot tell apart from a rendering bug, which is why it gets its own word.
	StopEmptyResponse = "empty_response"
)

// emptyNudge is what is added to the payload when a step came back empty.
//
// It is deliberately about the **interface**, not about the task: the model that
// produced this failure was mid-thought, not out of things to say, and a reminder
// about the work would only invite it to think again. What it cannot know from
// inside the reasoning channel is that the person sees none of it — that is the
// whole content of this message.
const emptyNudge = "上一轮你只产出了思考过程，没有给出正文，也没有调用任何工具 —— 用户看不到思考过程，" +
	"屏幕上什么都没有。请直接给出你要说的正文：需要继续做事就调用工具，否则把结论写出来。"

// emptyResponseRetries is how many times one turn may be nudged back to life.
//
// One, and the number is a policy rather than a tuning knob: the first retry
// converts "the gateway dropped the answer" (the common case) into a normal turn,
// while a second empty reply in a row means the endpoint is not going to answer
// this request at all. Retrying forever would turn a broken route into a session
// that burns steps and money producing nothing.
const emptyResponseRetries = 1

// Config wires one Agent to everything outside it.
type Config struct {
	Chat  model.ChatModel
	Tools *tools.Registry
	// Policy is the coarse layer; Ask is how a human is reached. Ask may be nil,
	// which the gate turns into a refusal rather than a release.
	Policy security.Policy
	Ask    security.AskFunc
	Memory *security.Memory

	Session *state.Session
	// Model is the session-level choice; it supplies the change notice and the
	// thinking settings reported in the audit.
	Model *state.SessionModel
	// EffortLevels is the list the session's current model accepts. The audit
	// records it beside the level that was chosen, so a run can be read back as
	// "chose high out of these five" rather than only "chose high". It is passed
	// in because resolving it means reading the catalogue, which is assembly's
	// business; an empty list falls back to the broad vocabulary.
	EffortLevels []string

	MaxSteps  int
	Autopilot bool
	Debug     bool
	// Frontend names the interface that started this session ("cli", "tui",
	// "stdio", or what the parent declared). It is recorded on run_started only;
	// empty leaves the field out.
	Frontend string

	// OnCheckpoint persists the session. It is called only between whole steps.
	OnCheckpoint func()
	// OnEvent receives one audit record. It must never fail the turn; the two
	// callers (the JSONL sink and the protocol server) both swallow their own
	// errors, because observation must not be able to affect what is observed.
	OnEvent func(map[string]any)
	// OnToolResult receives one finished tool call's **full** result text, together
	// with its status and name.
	//
	// It exists because the audit record for the same call carries only a two-hundred
	// character preview: enough to skim a log, not enough to recognise an error whose
	// distinctive half is at the end of it. The workspace-memory recall is the one
	// consumer that has to read the whole thing.
	//
	// Like OnEvent, it is observation and may never fail the turn: it is called after
	// the result is settled, from whichever goroutine ran the call, and a panic in it
	// is swallowed.
	OnToolResult func(name, status, result string, semanticFailure bool)
	// OnDelta reports a stream increment. reset=true means "throw away what you
	// have drawn for this step".
	//
	// The step is the **user-facing step number** (1-based), and it is passed
	// rather than inferred because this is the only end that knows it. A front end
	// uses it to tell one streaming block from the next: chunks of one step and of
	// the next travel the same channel with no other field to separate them, and a
	// block that cannot be told apart stops being updated. Deriving it from the
	// last recorded event instead is off by one exactly when the first step ends:
	// a step's `model_call` record is written **after** that step's chunks, and it
	// carries the loop's 0-based counter, so the second step's chunks come out with
	// the same number the first step's did.
	OnDelta func(step int, text, reasoning string, reset bool)
	// Notes returns text to append to the request payload only. It never enters
	// the session's message list: the task list and the background-job warning
	// belong to this run's working memory, not to the conversation.
	Notes func() string

	// BeforeEach runs before every model attempt, including the first, and it is
	// the hook for work that has to happen **at the moment of the request** rather
	// than when the turn began.
	//
	// The credential is the reason it exists: a token that expires mid-session is
	// still expired at the moment the request goes out, so knowing about it "when
	// the session started" is not enough. It is called in addition to the agent's
	// own stream reset, never instead of it.
	BeforeEach func()
	// OnFatal is offered a fatal error before it ends the call, and a true answer
	// means "the reason for it has been dealt with — send the request again".
	//
	// It exists for exactly one class of failure, and the narrowness is the point: a
	// fatal error is *final* by design, because repeating a bad request three times
	// only delays the report. A credential refusal is the exception, because the
	// thing that was wrong is not the request — it is what authenticated it, which
	// the caller may be able to replace. Supplying this hook is how a caller says it
	// has that ability; a nil hook means every fatal error is reported as before.
	//
	// It is consulted **once per call** by the agent that installs it, so a refusal
	// that survives the retry is reported rather than retried forever.
	OnFatal func(err error) bool

	ShouldStop func() bool
	Clock      func() float64

	// Context is the artifact store, budget and ledger for this session. It is
	// optional, and "no context" is a real state (tests, one-shot use): without
	// it, tool results stay inline in history and no artifact is written — the
	// behaviour from before the layer existed.
	//
	// It is injected rather than built here because the agent does not know where
	// the workspace is or what the session id is.
	Context *ctxwin.Manager
	// Processor turns one tool execution into artifacts. It travels with Context:
	// without a store to collect into, it has nowhere to put anything.
	Processor *ctxwin.ToolResultProcessor
	// Vision reports whether the model in use can be sent pictures.
	//
	// It is a function rather than a bool because the answer changes with the
	// session's model, and the agent outlives a model switch. Nil means "nobody
	// declared", which is read as **false**: the safe direction is to refuse a
	// picture rather than to send one to a model that silently ignores it, because
	// the second outcome is an answer about a picture nobody looked at.
	//
	// It is an injected predicate rather than the catalogue entry itself so this
	// package does not have to know what a catalogue is — the same reason Context
	// and Ask are injected.
	Vision func() bool

	// Hooks is the user's configured extension points. Nil is the ordinary state of
	// a machine with no `hooks.json`, and every call site treats it as "nobody is
	// listening".
	//
	// It is an interface here for the same reason `Ask` is a function: this package
	// must not know how a hook is executed, only that one may answer. See
	// `internal/hooks`.
	Hooks hooks.Runner
	// HookBase is the envelope every hook fired by this agent is stamped from: the
	// session id, the workspace, and — for a delegated child — the scope that tells
	// the hook it is inside one.
	HookBase hooks.Base
	// HookContext is where a hook's `additional_context` is collected for the
	// request tail. It is deliberately **not** a way to write to the session: a
	// hook describes this request, not anything either party said, and a method
	// here that could append a message would make that rule unenforceable.
	HookContext *hooks.Context
	// HookStop is fired when a turn ends normally and may ask for one more round.
	//
	// It is a function rather than an inline call because the decision belongs to
	// the runtime and not to this loop: the runtime owns the turn count, the front
	// end's visible answer, and the autonomous-round reservation — and `block`
	// must not be able to compete with any of them. What the agent does is hand the
	// facts over and obey the answer, up to a bound it also owns, because "a hook
	// may not keep a turn alive forever" is a property of the loop.
	HookStop func(stop StopNotice) bool
	// HookPreCompact returns extra text for the summarising model's prompt.
	//
	// It is consulted **before** the summary is generated and its answer is
	// appended to the digest prompt — never to the request tail, and never to the
	// fold boundary. A hook that says "keep the decision about the database" is
	// telling the compactor what not to lose; moving the boundary would make the
	// summary and the boundary describe different stretches of history, which is the
	// one failure this subsystem spends its comments preventing.
	HookPreCompact func(foldPoint, messages, before int) string

	// GuardrailPaths are the files the model may not write: the hooks file and the
	// scripts it names. Empty means "there is nothing to guard", which is the state
	// of a machine with no hooks configured.
	//
	// It is a plain list rather than an interface because the answer is data — the
	// runtime collects it from the loaded configuration, and all this package has to
	// do is compare paths. See `guardrailRefusal` for what the rule deliberately does
	// not cover.
	GuardrailPaths []string
	// GuardrailRoot is what a relative path in a tool argument resolves against.
	// Empty means the process's working directory, which is the workspace in every
	// path that matters but the tests.
	GuardrailRoot string
}

// resolvePath turns a tool argument into an absolute, symlink-resolved path.
//
// `EvalSymlinks` is the load-bearing half: a rule written against a string is
// otherwise bypassed by a symlink or a `..` segment, and the bypass is one character.
// A path that does not exist yet (a `write_file` creating a file) is resolved through
// its directory, which is the closest thing to an answer available before the write.
func (a *Agent) resolvePath(raw string) (string, error) {
	path := raw
	if !filepath.IsAbs(path) {
		root := a.GuardrailRoot
		if root == "" {
			dir, err := os.Getwd()
			if err != nil {
				return "", err
			}
			root = dir
		}
		path = filepath.Join(root, path)
	}
	if resolved, err := filepath.EvalSymlinks(path); err == nil {
		return filepath.Clean(resolved), nil
	}
	absolute, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	if dir, err := filepath.EvalSymlinks(filepath.Dir(absolute)); err == nil {
		return filepath.Join(dir, filepath.Base(absolute)), nil
	}
	return filepath.Clean(absolute), nil
}

// sameFile compares two absolute paths the way the platform does.
//
// Case-insensitive on Windows only, for the reason `paths.UnsafeWorkspace` folds
// there and nowhere else: `C:\x` and `c:\x` are one file on one platform and two on
// the other, and a guard that folded everywhere would protect a path nobody named.
func sameFile(a, b string) bool {
	if platformFoldCase {
		return strings.EqualFold(filepath.Clean(a), filepath.Clean(b))
	}
	return filepath.Clean(a) == filepath.Clean(b)
}

// StopNotice is what a `stop` hook is told, and what the runtime needs to decide.
type StopNotice struct {
	StopReason string
	// LastAssistantMessage is the answer this turn produced.
	LastAssistantMessage string
	// Autonomous says the turn was an automatic goal round rather than a person's
	// question, which is what makes a `block` meaningless: the right to continue a
	// goal belongs to the driver, and two sources of "continue" would disagree.
	Autonomous bool
}

// maxStopBlocks bounds how many times a `stop` hook may continue one turn.
//
// Three, and the number is a policy: a verify-then-fix hook needs two rounds at
// most (run the check, fix what it said), and a hook that would still be asking on
// the fourth is a loop. Ten is the hard ceiling the configuration note allows, so
// the constant is written once here rather than threaded through.
const maxStopBlocks = 3

// Agent runs one session's turns.
type Agent struct {
	Config

	// Autopilot is mutable: the running switch changes it for this session only,
	// while Config.Autopilot records what the process started with.
	autopilot bool

	runID     string
	step      int
	startedAt time.Time
	toolsUsed []string

	// emptyNudged latches "this turn has already been told once that nothing was
	// visible". It is per turn (cleared when a turn starts) rather than per step,
	// because the thing being bounded is the turn's patience with a route that
	// returns nothing — see emptyResponseRetries.
	emptyNudged bool

	// compacting is the re-entrancy guard. The interface can ask for a manual
	// compaction from another goroutine while a turn is running, and two
	// summaries generated against two different boundaries would leave the
	// summary and the boundary disagreeing — the model would read a summary of a
	// stretch that is not the stretch it replaces.
	//
	// It is "try and skip" rather than a lock: compacting is not urgent, and
	// making the interface wait would freeze it.
	compacting bool

	// compactSkipped is the boundary the automatic path last declined to fold
	// for low yield. See compact: the verdict holds until the boundary moves.
	compactSkipped compactSkipKey

	// recoveredFatal is this turn's latch on OnFatal. It is what keeps "a credential
	// can be replaced" from turning into "a broken route is retried forever".
	recoveredFatal bool

	// stopBlocks counts how many times a `stop` hook has continued this turn. It is
	// per turn, reset where the other per-turn latches are: the budget belongs to
	// the turn it is bounding, and a session-wide count would make a hook work once
	// and then silently stop.
	stopBlocks int
	// continueNote is the tail line that tells the model a `stop` hook asked for
	// another round. Per request, like the empty-response nudge and for the same
	// reason: it describes what is happening now, and a copy of it in the history
	// would be read later as something a person said.
	continueNote string

	// cache is this turn's rendered history and the per-message costs the budget is
	// computed from. It is rebuilt when the ledger moves and extended when messages
	// are appended; see cache.go for what a key miss would cost.
	cache payloadCache

	// The trailing note as the last two distinct requests carried it, for the
	// context browser's diff (see NoteChange). Guarded because the browser reads
	// it from the protocol goroutine while a turn writes it.
	noteMu       sync.Mutex
	sentNote     string
	previousNote string
}

// recoverFromFatal offers a fatal error to the configured hook, once per turn.
//
// **Once, and that is the whole design.** The hook exists because a credential
// refusal is the one fatal failure whose cause this program can remove without
// touching the request. It does not exist to make fatal errors retryable: a route
// that is wrong in any other way fails the same way every time, and a loop around
// it would produce three identical failures where one clear report belongs.
func (a *Agent) recoverFromFatal(err error) bool {
	if a.OnFatal == nil || a.recoveredFatal {
		return false
	}
	recovered := a.OnFatal(err)
	if recovered {
		a.recoveredFatal = true
	}
	return recovered
}

// New builds an agent.
func New(config Config) *Agent {
	if config.MaxSteps == 0 {
		config.MaxSteps = DefaultMaxSteps
	}
	if config.Clock == nil {
		config.Clock = security.PerfClock
	}
	return &Agent{Config: config, autopilot: config.Autopilot}
}

// SetAutopilot turns the "do not ask" switch on or off for this session.
//
// It is the running switch, which is a different thing from the process-level
// flag: the audit still tells the two apart, because the gate records
// `outcome=autopilot` either way and "was anybody watching" stays answerable.
func (a *Agent) SetAutopilot(on bool) { a.autopilot = on }

// Autopilot reports the running switch.
func (a *Agent) Autopilot() bool { return a.autopilot }

// OfferedEffortLevels is the list the audit records beside the chosen level.
//
// It reports the resolved list when assembly provided one, and the broad
// vocabulary otherwise. An empty list would read back as "this model takes no
// level", which is a claim nobody made.
func (a *Agent) OfferedEffortLevels() []string {
	if len(a.EffortLevels) == 0 {
		return state.BroadEffortLevels
	}
	return a.EffortLevels
}

// RunID is the identifier of the current turn.
//
// It is exported because a tool has to be able to tell one turn from another,
// and the picture counter is the case in point: it counts its calls per turn by
// **comparing** this value rather than by being reset, so that no turn can end
// without the counter noticing. See `builtin.NewGenerateImage`.
//
// It is empty before the first turn runs, which is the honest answer: there is
// no turn yet.
func (a *Agent) RunID() string { return a.runID }

// Run executes one turn and returns the answer.
func (a *Agent) Run(ctx context.Context, userInput string) (string, error) {
	return a.RunMessages(ctx, []map[string]any{{"role": "user", "content": userInput}})
}

// RunMessages executes one turn whose opening messages the runtime composed.
//
// It exists for the automatic goal round, whose opening message is not something a
// person typed: it is the runtime's own `<goal_round>` block, marked so nothing
// downstream reads it as user input. Everything else about the turn is identical to
// `Run` — and it has to be, which is why the two share this function instead of one
// calling the other with a synthesized string. A round that took a different path
// through the loop would be a second kind of turn, and the second kind is where the
// invariants get forgotten: paired tool calls, a checkpoint between whole steps, and
// compaction only at the top of the loop with the message list consistent.
//
// An empty list is refused rather than tolerated. A turn with no opening message
// asks the model to continue a conversation nobody started, and the answer would be
// indistinguishable from a real one.
// `ctx` is the turn's cancellation. It is a parameter rather than a field on the
// Agent because a turn is a value here and the Agent is not: the same Agent runs
// every turn of a session, and a cancellation left on it would outlive the turn it
// belonged to — a cancelled context kept on it would stop the next turn at its
// first safe point, with nothing on the wire to say why.
func (a *Agent) RunMessages(ctx context.Context, messages []map[string]any) (string, error) {
	if len(messages) == 0 {
		return "", RunCancelled{}
	}

	a.runID = fmt.Sprintf("run-%d", time.Now().UnixNano())
	a.step = 0
	a.toolsUsed = a.toolsUsed[:0]
	a.startedAt = time.Now()
	// Per turn, not per session: the patience the empty guard spends is the turn's
	// own, so the next thing the user asks gets the nudge afresh. A session-wide
	// latch would make the second empty answer of a session — in a later turn,
	// after the route recovered — end the turn silently again.
	a.emptyNudged = false
	// Likewise per turn. "The credential was refreshed and the request sent again"
	// is a fact about one call, and a latch that survived the turn would silently
	// refuse to recover the next time the token really did expire.
	a.recoveredFatal = false
	// And per turn: a `stop` hook may continue a turn, but only this turn, and only
	// as many times as maxStopBlocks allows. A latch that outlived the turn would
	// make the hook work once per session and then quietly stop.
	a.stopBlocks = 0
	a.continueNote = ""
	// The render cache is per turn too. It is keyed on the history length, so a
	// stale one from the previous turn would be extended rather than rebuilt, and
	// the two turns' histories are not one list: this one starts with whatever was
	// appended since.
	a.dropCache()

	// The note goes in before the user's message. It says "the earlier turns were
	// generated by X, from here on it is Y" — and it has to be in the history,
	// because after a change the model reads the earlier turns as its own and
	// continues in that style and at that quality.
	if a.Model != nil && a.Model.NoticeNeeded() {
		a.Session.Append(a.Model.Notice(""))
	}
	for _, message := range messages {
		a.Session.Append(message)
	}

	// The context is aligned with history before anything is written down, and
	// the order of these two steps matters:
	//
	//  1. MarkContextMessages gives the system prompt and the **first** user
	//     message their band and pinned flag — judged by position, which can only
	//     be computed with the whole history in hand;
	//  2. Session.Context points at the manager's state, because the write path
	//     reads the Session and must not know that a manager exists.
	//
	// Aligning before the checkpoint means the first write already carries the
	// full context state, so being killed mid-turn still restores to "what really
	// happened".
	if a.Context != nil {
		a.MarkContextMessages()
		a.Session.SetContext(a.Context.State)
	}

	if a.OnCheckpoint != nil {
		a.OnCheckpoint()
	}

	if a.Model != nil {
		// Recorded before the request goes out, not after the answer arrives: the
		// sentence in the history stays true even when the model fails, and
		// recording it later would repeat the sentence on the next turn after a
		// failed one.
		a.Model.RecordUse()
	}

	a.emit(audit.Event(audit.KindRunStarted, a.Session.SessionID, a.runID, 0, a.runStartedData()))

	return a.loop(ctx)
}

func (a *Agent) runStartedData() map[string]any {
	data := map[string]any{
		"model":    a.Chat.ModelName(),
		"provider": a.Chat.ProviderName(),
		// The build that ran this turn. Analysing the logs by commit date mixed
		// old and new behaviour: a desktop or remote workspace can keep running
		// an older runtime long after a fix lands, so "before/after the fix" has
		// to be read off the record, not off the calendar.
		"runtime_version": version.Current(),
	}
	// What the model could call this turn. Without it "a tool was never used"
	// and "a tool was not registered here" (a switched-off code index, a missing
	// search key, an MCP server that did not connect) read the same in the log.
	if a.Tools != nil {
		data["tools"] = a.Tools.Names()
	}
	if a.Frontend != "" {
		data["frontend"] = a.Frontend
	}
	if a.Model != nil {
		data["thinking"] = a.Model.Thinking()
		data["effort"] = a.Model.Effort()
		// Which levels were on offer for this turn's model, so the audit says what
		// the level was chosen *from* rather than only what was chosen.
		data["effort_levels"] = a.OfferedEffortLevels()
	}
	return data
}

// continueTurn asks the `stop` hook whether this turn should get one more round.
//
// The mechanics matter more than they look:
//
//   - The answer that just arrived is already in history, so nothing is retracted.
//     What the next round produces is a second assistant message after a note that
//     says a hook asked for it — a reader of the transcript sees "answered, then
//     asked to keep going", which is what happened.
//   - The loop's own counter is left to the `for` statement, so a continuation
//     **spends a step**. That is the point of borrowing this loop rather than
//     calling the model directly: the step budget stays the turn's, and a hook that
//     asked for another round has to share the same budget as the work it is
//     asking about.
//   - The per-turn latches are left alone: this is still the same turn. In
//     particular `emptyNudged` staying set is what stops a continuation into an
//     empty response from re-arming the nudge that already fired.
//
// `autonomous` is read from the history rather than passed in, and that is the
// honest source: whether this turn was an automatic goal round is a fact the
// session recorded when the turn's opening message was appended, and a field on
// the agent would be a second copy of it. A `block` on an automatic round is
// recorded and then ignored — continuing a goal is the driver's decision, and two
// sources of "continue" would disagree about the round budget.
func (a *Agent) continueTurn(answer string) bool {
	if a.HookStop == nil {
		return false
	}
	// The budget is checked before the hook is fired, not after: a hook that has
	// already been told "yes" three times should not be asked a fourth time only to
	// be overruled, because its side effects would have happened.
	if a.stopBlocks >= maxStopBlocks {
		return false
	}
	notice := StopNotice{
		StopReason:           StopAnswered,
		LastAssistantMessage: answer,
		Autonomous:           a.Session.TurnOrigin() == state.TurnOriginAutomatic,
	}
	if !a.HookStop(notice) {
		return false
	}
	a.stopBlocks++
	// The note is set here rather than by the caller because it is the loop's own
	// fact: the model is being asked to continue, and it has to be told why. It
	// rides the payload tail (see noteText) rather than entering history, for the
	// same reason every other note does — it describes this request, and a copy of
	// it in the session file would be read later as something a person said.
	a.continueNote = stopContinueNote
	return true
}

// stopContinueNote is what the model is told when a `stop` hook asked for another
// round.
//
// It names the hook as the authority, and it says what to do rather than what
// happened, because the model can act on the first and not on the second. It
// deliberately does not repeat the hook's own reason in full: the reason is already
// in the previous answer's turn and in the audit, and pasting it here would put the
// hook's words in the runtime's mouth as if they were an instruction from the
// person.
const stopContinueNote = "（本轮末尾的 stop hook 要求继续：它还没有接受这次答复。" +
	"请按它的要求继续处理，不要把同一件事重做一遍；做完了就直接给出结论。）"

func (a *Agent) loop(ctx context.Context) (string, error) {
	for a.step = 0; a.step < a.MaxSteps; a.step++ {
		// The cancellation point sits between steps, which is the only place the
		// message list is consistent. Stopping anywhere else would leave an
		// assistant message with tool_calls and no results.
		if a.stopped(ctx) {
			a.finish(StopCancelled)
			if a.OnCheckpoint != nil {
				a.OnCheckpoint()
			}
			return "", RunCancelled{}
		}

		// History compaction: the last resort before degradation.
		//
		// The position is the one place it cannot move from — the top of the
		// loop, after the previous step's tool results are all appended and the
		// checkpoint is written, so the message list is consistent. The summary
		// has to read exactly that, and the fold boundary has to cut on a whole
		// turn boundary.
		//
		// The test answers "is it time to consider it"; whether it can actually
		// be done is up to FoldPoint inside, which returns honestly when the
		// history is too short or folding would gain nothing.
		//
		// **The first step has to measure fresh.** LastEstimate was computed on
		// the previous step, and on this turn's first step it is still whatever
		// the previous Run left — which for a restored long session is zero, or a
		// number from before the last tool ran. So "over the line" could never be
		// true on the first step of a turn. The cost is one extra scan of the
		// history; what it buys is compacting immediately after reattaching to a
		// long session.
		//
		// A failed compaction never affects the turn: degradation still covers it.
		if a.Context != nil {
			over := a.Context.ShouldCompact()
			if !over && a.step == 0 {
				over = a.RefreshEstimate() && a.Context.ShouldCompact()
			}
			if over {
				a.compact(a.step+1, true, true)
			}
		}

		response, err := a.completeWithRetry(ctx)
		if err != nil {
			if isCancelled(err) {
				a.finish(StopCancelled)
				if a.OnCheckpoint != nil {
					a.OnCheckpoint()
				}
				return "", RunCancelled{}
			}
			reason := StopModelError
			if model.IsFatal(err) {
				reason = StopModelFatal
			}
			a.finish(reason)
			return "", err
		}

		// Calibrate the budget against the provider's measured input tokens.
		//
		// Here rather than at the end of the turn: response.Usage is the only
		// measurement available, and "should the next step degrade" depends on it.
		// Without it the estimator can only guess — and the direction of the
		// error decides the consequence: too high degrades for nothing, too low
		// fails the request.
		a.calibrate(response.Usage)

		a.debug(fmt.Sprintf("   ← 模型返回  content=%s  tool_calls=%d",
			presenceText(response.Content != nil && *response.Content != ""), len(response.ToolCalls)))
		if response.Content != nil && *response.Content != "" {
			a.debugLazy(func() string { return "      content: " + preview(*response.Content, DebugPreviewLimit) })
		}

		// The turn is over when there is no tool call — but "no tool call" is not
		// the same fact as "an answer". A thinking model can spend a whole step on
		// reasoning and return `content: null` with an empty tool list, and the
		// loop used to read that as StopAnswered with an empty answer: the header
		// said "Answered" over a blank turn, the session gained an assistant
		// message that said nothing, and the person was left with a question the
		// screen said had been answered.
		//
		// The message is **not** appended in that case, and that is the part worth
		// stating: the payload of the retry is then byte-identical to the payload
		// that failed (plus the nudge), so the prefix cache survives and the
		// session file does not gain a turn that never happened. An assistant
		// message with `content: null` and no calls is noise the next request has
		// to carry forever.
		if len(response.ToolCalls) == 0 {
			answer := ""
			if response.Content != nil {
				answer = *response.Content
			}
			if strings.TrimSpace(answer) == "" {
				if !a.emptyNudged {
					a.emptyNudged = true
					a.debug("   ⚠ 本轮没有正文，只有思考过程：已提示模型重新作答一次")
					continue
				}
				a.finish(StopEmptyResponse)
				return "", &EmptyResponse{Step: a.step}
			}
			a.Session.Append(assistantMessage(response))
			// A `stop` hook gets one look at the finished turn before it is
			// reported, and "block" is how it asks for one more round.
			//
			// The answer is already in history and the person will see it (the front
			// end draws the answer when the turn ends, and the turn has not ended).
			// What the continuation adds is another assistant message after a note
			// saying why — so nothing is retracted, and the history still reads as
			// what happened.
			if a.continueTurn(answer) {
				continue
			}
			a.finish(StopAnswered)
			if a.OnCheckpoint != nil {
				a.OnCheckpoint()
			}
			return answer, nil
		}

		a.Session.Append(assistantMessage(response))

		// The tools of **this step**, not of the whole turn. The list is cleared at
		// the top of every step because it ends up in StepLimitExceeded, and that
		// message has one job: to say which tools the turn was stuck on. Accumulated
		// over 120 steps it is a hundred names and no clue.
		a.toolsUsed = a.toolsUsed[:0]
		if err := a.runBatch(ctx, response.ToolCalls); err != nil {
			if isCancelled(err) {
				a.finish(StopCancelled)
				if a.OnCheckpoint != nil {
					a.OnCheckpoint()
				}
				return "", RunCancelled{}
			}
			return "", err
		}
		if a.OnCheckpoint != nil {
			a.OnCheckpoint()
		}
	}

	a.finish(StopMaxSteps)
	if a.OnCheckpoint != nil {
		a.OnCheckpoint()
	}
	return "", &StepLimitExceeded{Step: a.step, Tools: a.toolsUsed}
}

func (a *Agent) completeWithRetry(ctx context.Context) (model.ModelResponse, error) {
	payload := a.Payload()
	// The request's composition, taken at the instant the payload was built so
	// the parts describe exactly what this call sent. It rides on the call's
	// audit record (see reportAttempt), which is what lets a timeline set each
	// request's estimated shares beside the provider's measured prompt_tokens.
	composition := a.requestComposition()

	options := model.CompleteOptions{}
	// Handed to the adapter as well: a stream in flight has to be dropped at the
	// next chunk, not at the next step boundary. See CompleteOptions.
	//
	// The context goes in beside it, and it is the half that reaches a request which
	// has not answered yet — a stop during "the model is thinking" used to wait for
	// the first byte, which is the one moment a person is most likely to give up.
	options.Ctx = ctx
	if a.ShouldStop != nil {
		options.ShouldStop = a.ShouldStop
	}

	// The relay sends increments only when somebody is listening. A stream nobody
	// reads costs the same and delivers less, and whether `stream` appears in the
	// request body is itself observable in the audit.
	//
	// `a.step+1` is captured per call rather than read inside the closure: the
	// chunks of this call all belong to the step the loop is on **now**, and the
	// loop's counter moves on as soon as the step ends.
	step := a.step + 1
	if a.OnDelta != nil {
		options.OnDelta = func(text, reasoning string) { a.OnDelta(step, text, reasoning, false) }
		// Each attempt may restate the whole answer, so the copy already on the
		// screen is thrown away first. This is the interface half of delta_reset;
		// the audit half is emitted only when text actually went out.
		options.OnAttemptStarted = func() {}
	}

	var streamed bool
	// The two things that have to happen before an attempt, in one closure.
	//
	// They used to be one assignment each, and the second silently replaced the
	// first the moment a config hook existed — a `BeforeEach` that overwrites
	// another is how "the credential is refreshed" and "the half-written answer is
	// dropped" become alternatives, and the symptom would be a duplicate answer
	// after a retry, or a request sent with a key that is already dead.
	beforeAttempt := func() {
		if a.BeforeEach != nil {
			a.BeforeEach()
		}
		if streamed {
			if a.OnDelta != nil {
				a.OnDelta(step, "", "", true)
			}
			a.emit(audit.Event(audit.KindDeltaReset, a.Session.SessionID, a.runID, a.step, nil))
			streamed = false
		}
	}
	hooks := RetryHooks{
		ShouldStop: a.ShouldStop,
		Ctx:        ctx,
		BeforeEach: beforeAttempt,
		OnAttempt: func(attempt Attempt) {
			a.reportAttempt(attempt, composition)
			if attempt.Status == "ok" && attempt.Response != nil && attempt.Response.StreamChunks > 0 {
				streamed = true
			}
		},
		OnFatal: a.recoverFromFatal,
	}

	relay := options.OnDelta
	if relay != nil {
		// Track that something was drawn, so a retry after a partial stream
		// announces the reset. A retry that streamed nothing leaves no reset in the
		// audit: recording one would claim the screen changed when it did not.
		options.OnDelta = func(text, reasoning string) {
			if text != "" || reasoning != "" {
				streamed = true
			}
			relay(text, reasoning)
		}
	}

	return CallWithRetry(a.Chat, payload, a.toolSchemas(), options, hooks)
}

func (a *Agent) toolSchemas() []map[string]any {
	return a.Tools.Schemas()
}

// assistantMessage renders the model's turn into the history.
//
// The thinking goes in with it when the gateway reported any, and that is worth
// stating because this field is the one thing above the wire that is *not* for the
// reader: a thinking endpoint requires the assistant turn it produced to come back
// with its `reasoning_content`, and answers 400 — fatally, and for every later turn
// of the session, since the message is in the session file — when it does not.
// Measured on opencode-go / deepseek-v4.1-flash:
//
//	The `reasoning_content` in the thinking mode must be passed back to the API.
//
// It is recorded here rather than looked up at send time for the same reason as
// everything else in this message: the turn happened once, and the payload of the
// next request is a rendering of what happened. Whether a given endpoint is sent
// the field is the dialect's business — see ReasoningKnobs.ReplayReasoning, which
// keeps an endpoint that has never heard of it from being sent an unknown field.
func assistantMessage(response model.ModelResponse) map[string]any {
	message := map[string]any{"role": "assistant"}
	if response.Content != nil {
		message["content"] = *response.Content
	} else {
		message["content"] = nil
	}
	if response.Reasoning != nil && *response.Reasoning != "" {
		message["reasoning_content"] = *response.Reasoning
	}
	if len(response.ToolCalls) > 0 {
		calls := make([]any, 0, len(response.ToolCalls))
		for _, call := range response.ToolCalls {
			calls = append(calls, map[string]any{
				"id":   call.ID,
				"type": "function",
				"function": map[string]any{
					"name":      call.Name,
					"arguments": call.Arguments,
				},
			})
		}
		message["tool_calls"] = calls
	}
	return message
}

// requestComposition is the estimate and its named parts for the payload just
// built, or nil without a context layer.
//
// `estimated_tokens` is the budget's own LastEstimate — the number Calibrate
// divides the measurement by — so a reader comparing it with prompt_tokens sees
// the same pair the calibration saw.
func (a *Agent) requestComposition() map[string]any {
	if a.Context == nil {
		return nil
	}
	parts := a.ContextParts()
	rows := make([]any, 0, len(parts))
	for _, part := range parts {
		rows = append(rows, map[string]any{"key": part.Key, "tokens": part.Tokens})
	}
	return map[string]any{
		"estimated_tokens": a.Context.LastEstimate,
		"parts":            rows,
	}
}

func (a *Agent) reportAttempt(attempt Attempt, composition map[string]any) {
	data := map[string]any{
		"attempt":     attempt.Number,
		"status":      attempt.Status,
		"duration_ms": attempt.DurationMs,
		"model":       a.Chat.ModelName(),
	}
	// Only the attempt that got through carries the composition: a retry resends
	// the same payload, and stamping every failed attempt would draw one request
	// as several bars on a timeline.
	if attempt.Status == "ok" && composition != nil {
		data["context"] = composition
	}
	if attempt.Error != "" {
		data["error"] = firstN(attempt.Error, AuditPreviewLimit)
	}
	if attempt.BackoffMs != nil {
		data["backoff_ms"] = *attempt.BackoffMs
	}
	if attempt.Status != "ok" {
		a.debug(fmt.Sprintf("   ↻ 模型调用失败（第 %d 次），准备重试", attempt.Number))
	}
	if response := attempt.Response; response != nil {
		data["tool_calls"] = len(response.ToolCalls)
		if response.Usage != nil {
			data["prompt_tokens"] = response.Usage.PromptTokens
			// Absent rather than 0 when the endpoint said nothing about its
			// cache: "no hits" and "not reported" are different findings.
			if response.Usage.CacheReported || response.Usage.CachedTokens > 0 {
				data["cached_tokens"] = response.Usage.CachedTokens
			}
			data["miss_tokens"] = response.Usage.MissTokens()
			data["completion_tokens"] = response.Usage.CompletionTokens
		}
		// The stream summary, never the stream. Copying every chunk in would turn
		// the audit log into a second copy of the conversation and dilute "you can
		// replay this afterwards" into nothing.
		//
		// A turn that streamed no text carries no streamed key at all: reporting
		// `streamed: false` would suggest a stream was attempted.
		if response.StreamChunks > 0 {
			data["streamed"] = response.Streamed
			data["stream_chunks"] = response.StreamChunks
			data["streamed_chars"] = response.StreamedChars()
		}
		// The thinking text goes in whole and untruncated. It is the only
		// content-shaped field in the audit, and the interface folds it by default
		// — which is only possible if it is there in full.
		if response.Reasoning != nil && *response.Reasoning != "" {
			data["reasoning"] = *response.Reasoning
		}
		// Why the endpoint stopped, in its own words. It is recorded **only when
		// the endpoint actually said**, so its absence is a finding rather than a
		// default: a step that came back with no text, no tool call, no usage and
		// no marker ended without the endpoint ever announcing an end — which is
		// the difference between "the model chose to stop" and "the gateway cut
		// the answer off", and it cannot be recovered after the fact.
		if response.FinishReason != "" {
			data["finish_reason"] = response.FinishReason
		}
	}
	a.emit(audit.Event(audit.KindModelCall, a.Session.SessionID, a.runID, a.step, data))
}

func (a *Agent) finish(reason string) {
	data := map[string]any{
		"stop_reason": reason,
		"duration_ms": int(time.Since(a.startedAt).Milliseconds()),
	}
	a.emit(audit.Event(audit.KindRunFinished, a.Session.SessionID, a.runID, a.step, data))
}

func (a *Agent) emit(record map[string]any) {
	if a.OnEvent == nil {
		return
	}
	// Swallowed on purpose. The caller of this function is sometimes holding a
	// half-written message list — an audit write that fails there must not turn
	// into a broken session, and observation must never be able to damage what it
	// observes.
	defer func() { _ = recover() }()
	a.OnEvent(record)
}

// prepared is one tool call after parsing, lookup, permission and validation.
type prepared struct {
	index     int
	call      model.ToolCall
	tool      tools.Tool
	arguments map[string]any
	// parallel says this call ran overlapped with the calls next to it. It is
	// recorded on the result, because which calls form a parallel segment is only
	// known once every call in the batch has been inspected — a neighbour that is
	// not parallel-safe splits the run — and the call event is written before that.
	parallel bool
	// failure is set when the call cannot run; the text is what the model sees.
	failure     string
	failureKind string // "invalid_args" | "denied" | "interrupted"
	status      string
	result      string
	// semanticFailure is the tools.Result.SemanticFailure the handler set: the
	// tool ran without error, but the outcome is one the model must react to.
	// It is carried here so the observer hook (workspace-memory recall) can see
	// it without having to re-parse the result text.
	semanticFailure bool
	// ran records that the handler was entered. It is what tells the settlement
	// pass apart from the two other ways a call leaves without a result: a refusal
	// (failure is set before anything runs) and a stop (nothing was ever started).
	// Without it, "the handler produced an empty string" and "the handler was never
	// called" would be the same observation, and one of them owes a result message.
	ran bool
	// duration is how long the handler ran, for the `post_tool_use` hook's
	// `duration_ms`. The audit record computes the same number from the same
	// measurement; it is kept here because the hook fires after the record has been
	// written and a hook that has to parse an audit line to learn this is a hook
	// reading the wrong source.
	duration time.Duration
	audit map[string]any
	// images are the pictures this call produced, carried as bytes until
	// `toolMessage` turns them into artifacts.
	//
	// They are held here rather than stored inside the handler because a tool may
	// not touch the artifact store: the processor is the only writer, so a tool that
	// minted ids would be a second one, and "which artifact is this picture" would
	// stop having a single answer.
	images []tools.ImageContent
}

// segment is a run of consecutive calls in a batch that are scheduled together.
// [start, end) indexes the batch. A parallel segment always holds two or more
// calls; a serial one holds exactly one.
type segment struct {
	start, end int
	parallel   bool
}

// runsInParallel says whether a call may overlap with its neighbours. An unknown
// tool has no declaration to trust, so it never does.
func runsInParallel(item prepared) bool {
	return item.tool.Name != "" && item.tool.ParallelSafe && !item.tool.Interactive
}

// planSegments cuts a batch into segments **without reordering anything**.
//
// Consecutive parallel-safe calls form one parallel segment; every other call is a
// segment of its own. Order is the cut line, not tool identity: a `shell` that comes
// before a `read_file` may well have written the file the read is about, so the two
// can never be swapped or overlapped, whereas two reads next to each other have
// nothing to say to one another. Grouping all the safe calls together regardless of
// position would be faster and would quietly break exactly that dependency.
//
// A lone parallel-safe call between two serial ones has nothing to overlap with and
// is scheduled as a serial segment, so it is not marked parallel either.
func planSegments(batch []prepared) []segment {
	var plan []segment
	for i := 0; i < len(batch); {
		if !runsInParallel(batch[i]) {
			plan = append(plan, segment{start: i, end: i + 1})
			i++
			continue
		}
		j := i + 1
		for j < len(batch) && runsInParallel(batch[j]) {
			j++
		}
		plan = append(plan, segment{start: i, end: j, parallel: j-i > 1})
		i = j
	}
	return plan
}

// runBatch executes every call the model asked for in one turn.
//
// The batch is cut into segments (see planSegments) and the segments run **in the
// model's order**, one after the other. What differs is how a segment treats its own
// calls, and the two shapes are deliberately opposite:
//
// A parallel segment prepares **all of its calls first** — looked up, approved — and
// only then executes. That order is what a concurrent group needs: nothing in it may
// start before its last question has been answered, because a person's yes to the
// third call must not be given while the first two are already writing files.
//
// A serial segment is **report → decide → run → report, one call at a time**. A
// person asked about a call has to be able to see the result of the call before it
// first — that result is part of what they are judging with, and the previous
// generation states it as a rule. It also keeps the audit interleaved the way a
// reader expects: call, permission, result, call, permission, result.
//
// Because segments follow one another, the same holds across the boundary: a call
// in a later segment is asked about only after every result of the earlier ones.
func (a *Agent) runBatch(ctx context.Context, calls []model.ToolCall) error {
	batch := make([]prepared, 0, len(calls))
	for index, call := range calls {
		item := a.inspect(index, call)
		if item.tool.Name != "" {
			a.toolsUsed = append(a.toolsUsed, item.tool.Name)
		}
		batch = append(batch, item)
	}

	// Which calls run together is a property of the whole plan, so it is written
	// down only now that nothing can change it. The audit's timing reads it from
	// the results: a parallel segment's per-call durations overlap, and a summary
	// that took them for serial work counted the segment twice.
	plan := planSegments(batch)
	for _, group := range plan {
		if !group.parallel {
			continue
		}
		for i := group.start; i < group.end; i++ {
			batch[i].parallel = true
		}
	}

	for _, group := range plan {
		// A stop during the previous segment ends the batch here. The calls that
		// were never reached are settled below rather than skipped: see the
		// settlement pass, which is the invariant rather than tidiness.
		if a.stopped(ctx) {
			break
		}
		// A sub-slice, not a copy: the pointers below must reach the batch itself,
		// because `approve` and `runOne` rewrite the item in place.
		members := batch[group.start:group.end]
		if group.parallel {
			for i := range members {
				a.approve(&members[i])
			}
			a.runParallel(ctx, members)
		} else {
			// Adjacent, always: the question about this call comes after the
			// previous call's result has been shown.
			a.approve(&members[0])
			a.runOne(ctx, &members[0])
		}
		// A call that never ran still produced a result as far as the audit is
		// concerned: the model asked for it, and "it was refused" or "its arguments
		// were invalid" is the outcome. Recording only the executions would leave
		// the log showing a tool_call with nothing after it, which reads like a
		// crash.
		for i := range members {
			if members[i].failure != "" {
				a.reportToolResult(&members[i], 0, false)
			}
		}
	}

	// **Settlement: every call the model asked for leaves with a result.**
	//
	// This is the reason a stop cannot simply return early. An assistant message
	// that carries `tool_calls` must be followed by a tool result for every one of
	// those ids; a missing one is a 400 from the provider that reads like "the
	// context is too long", and it is permanent, because the message is already in
	// the session file. So a call that never ran — because the turn was stopped
	// while an earlier call was in flight — is not skipped, it is **answered** with
	// the one true thing there is to say about it.
	//
	// It is a separate pass rather than a branch inside the loop above because the
	// parallel path can also leave calls unanswered, and because doing it here keeps
	// the serial path's interleaving intact: the audit still reads call, permission,
	// result, one call at a time.
	for i := range batch {
		if batch[i].ran || batch[i].failure != "" {
			continue
		}
		batch[i] = failPrepared(batch[i], statusInterrupted, interruptedCallText(batch[i].call.Name))
		a.reportToolResult(&batch[i], 0, false)
	}

	// **Hook context for the previous batch is finished with.** It described those
	// calls, and the payload about to be built is about these ones. Clearing here
	// rather than after the append below is what keeps the two lifetimes honest:
	// `Turn` notes are the turn's, `Batch` notes are the last batch's, and a note
	// that outlived its batch would be re-injected into every later request of the
	// same turn.
	a.HookContext.ClearBatch()

	// Results are appended in the model's order regardless of the order they
	// finished in. The session must be reproducible: the same conversation run
	// twice has to produce byte-identical history, or the audit cannot be trusted.
	for i := range batch {
		a.Session.Append(a.toolMessage(&batch[i]))
	}

	// `post_tool_use` runs **here**, after every result has settled and before the
	// next request is built, and it runs serially in the model's order.
	//
	// Not inside `runOne`, where it would be closer to hand, and the reason is
	// reproducibility rather than performance: a parallel batch finishes in an
	// order the scheduler decides, so hooks fired from those goroutines would
	// produce context in whatever order the goroutines happened to finish — the
	// same session replayed twice would send two different payloads. The batch's
	// order is the model's order, and it is the only one that is the same twice.
	//
	// It is after the append rather than before because the hook is an observer of
	// what happened: it sees the settled status and the final text, and nothing it
	// does can change either. A history that has not been written yet is not a
	// thing to hand to somebody who is allowed to look at it.
	a.runPostHooks(batch)

	// The pictures this batch read come **after every result**, in one message. See
	// imageMessage for why that position rather than inside the tool result, and
	// why after all of them rather than between two.
	if message := a.imageMessage(batch); message != nil {
		a.Session.Append(message)
	}

	// The stop is reported only now, after the history is consistent. Returning it
	// from inside the loop above would have left the batch half-settled, and the
	// caller treats this error as "the turn ended" — it checkpoints the session and
	// returns.
	if a.stopped(ctx) {
		return RunCancelled{}
	}
	return nil
}

// interruptedCallText is what the model is told about a call that was never run
// because the turn was stopped first.
//
// It names the tool, because the model is reading a list of results and "this one
// did not run" without saying which one is a puzzle; and it says the call may be
// repeated, because unlike a refusal there is no policy decision behind it — the
// person stopped the turn, and the next turn is free to do the same thing.
func interruptedCallText(tool string) string {
	if tool == "" {
		return "这次调用没有执行：这一轮在此之前就被停止了。它没有产生任何结果。"
	}
	return "这次调用（" + tool + "）没有执行：这一轮在它开始之前就被停止了。" +
		"它没有产生任何结果，也没有发生任何副作用 —— 需要的话可以在下一轮重新调用。"
}

// imageMessage carries the pictures one batch of tool calls produced.
//
// ## Why they travel as a user message rather than inside the tool result
//
// Because one of the three protocols forbids the obvious place. A `role: "tool"`
// message in the chat completions shape takes text only, and an image there is
// refused with
//
//	Image URLs are only allowed for messages with role 'user'
//
// — which is the shape this program talks to most, including the route its own
// author runs on. The other two *would* take a picture inside the result
// (`tool_result` and `function_call_output` both have a block form for it), and
// using that where it works would be two paths for one thing; the second path is
// where the levels, the budget and the encoding drift apart.
//
// A user message is a position all three accept, and it is **the same position a
// picture the user names in their own message ends up in** — which is the design
// rather than a coincidence:
//
//	user names a path ──┐
//	                    ├→ ImageArtifact → ImagePart → Context → LLM
//	read_image(path) ───┘
//
// So everything downstream already works: the budget prices the picture by area,
// the ladder shrinks it to a thumbnail before dropping it, the renderer re-points
// it at whatever level the ledger decides, and the three dialects encode it as the
// user-turn part they each already know how to build.
//
// ## Why after all the results, not between two of them
//
// The chat completions shape requires every `tool_calls` entry to be answered
// before the conversation moves on, so a user message wedged between two tool
// results makes the request invalid — on the endpoint this program talks to most.
// All the results first, then the pictures they produced.
//
// ## Why it is marked as a runtime note
//
// `RuntimeNoteKey` is what `IsHumanTurn` reads, and the scan stops at the first
// message that is neither `tool` nor `assistant`. An unmarked image message would
// therefore become the evidence that "a person asked for this" — and in an
// autonomous goal round that is exactly the authorization the marker exists to
// withhold: a round could then start, redefine or resume a goal on its own
// authority, because it had read a picture.
func (a *Agent) imageMessage(batch []prepared) map[string]any {
	type sourced struct {
		picture tools.ImageContent
		// source is the tool that produced this picture. It is the **call's**
		// name rather than a fixed one, because there is more than one tool
		// that can produce a picture now: `read_image` reads one and
		// `generate_image` draws one. Hard-coding the reader's name made the
		// audit say a generated picture had been "read", which is a lie in the
		// one place somebody would go looking for it.
		source string
	}
	var pictures []sourced
	for index := range batch {
		for _, picture := range batch[index].images {
			pictures = append(pictures, sourced{picture: picture, source: batch[index].call.Name})
		}
	}
	if len(pictures) == 0 {
		return nil
	}

	if a.Context == nil || a.Context.Store == nil {
		// No artifact store, so a picture cannot travel: the only way left would be
		// base64 inside the text, which is the shape this whole feature exists to
		// avoid. Say so rather than letting the tool's own sentence ("已读取图片 …")
		// read as though the model had seen it.
		return map[string]any{
			"role":               "user",
			"content":            "（上面那个工具读到了图片，但本会话没有 context 层，图片无法进入上下文。）",
			state.RuntimeNoteKey: true,
		}
	}

	body := content.Content{}
	seen := map[string]bool{}
	for _, item := range pictures {
		picture := item.picture
		source := item.source
		if source == "" {
			source = "read_image"
		}
		artifact, err := ctxwin.AttachImage(a.Context.Store, picture.Body, ctxwin.ArtifactSource{
			Tool: source,
			Path: picture.Path,
		})
		if err != nil {
			// One picture that cannot be stored must not lose the others, and the
			// model is told **which** one: a bare "it failed" sends it looking for a
			// problem it cannot see.
			a.reportToStderr(fmt.Sprintf("%s could not store %s: %v", source, picture.Path, err))
			body = body.WithText(fmt.Sprintf("（%s 读到了，但没能存进上下文：%v）", picture.Name, err))
			continue
		}
		// One file read twice is one artifact — the store is content-addressed — so
		// appending both would put two identical picture blocks in the request while
		// the ledger holds a single item. The model would pay twice for one picture
		// and the budget would count it once, and **under-counting is the dangerous
		// direction**: the request goes out over the window and the 400 that follows
		// reads like "context too long" with nothing visibly over.
		//
		// `runtime.attachPictures` drops a second naming of one artifact for the same
		// reason, so the two paths agree — a picture is the same picture however it
		// arrived.
		if seen[artifact.ID] {
			continue
		}
		seen[artifact.ID] = true
		// The same ledger entry a user's own attachment gets — dynamic and
		// unpinned, because that is what every other tool result is, and the ladder
		// has a thumbnail to offer before it drops a picture.
		a.Context.Add(artifact.ID, ctxwin.AddOptions{Quiet: true})
		body = body.WithImage(ctxwin.ImageRefFor(artifact, content.VariantOriginal))
	}
	if body.IsEmpty() {
		return nil
	}
	// No text part when every picture arrived: the renderer puts `[Image: name
	// 1280×720]` in front of each one, which is what tells the model *which*
	// picture it is looking at.
	return map[string]any{
		"role":               "user",
		"content":            body.ToParts(),
		state.RuntimeNoteKey: true,
	}
}

// inspect resolves one call: which tool, which arguments, and whether they are even
// well formed. It reports the call so the log has the request even when nothing runs.
func (a *Agent) inspect(index int, call model.ToolCall) prepared {
	item := prepared{index: index, call: call, audit: map[string]any{}, status: statusOK}

	tool, known := a.Tools.Get(call.Name)
	if !known {
		a.reportToolCall(item)
		return failPrepared(item, statusInvalidArgs, "没有这个工具："+call.Name+"。请改用已注册的工具。")
	}
	item.tool = tool

	arguments := map[string]any{}
	if strings.TrimSpace(call.Arguments) != "" {
		if err := json.Unmarshal([]byte(call.Arguments), &arguments); err != nil {
			a.reportToolCall(item)
			return failPrepared(item, statusInvalidArgs, "参数不是合法 JSON："+err.Error())
		}
	}
	item.arguments = arguments
	a.reportToolCall(item)
	return item
}

// approve asks the hooks and the permission gate, validates the arguments, and
// leaves a call either runnable or refused.
//
// The order is the one table in the design, and every step exists because the
// alternative is a different answer to "may this run":
//
//  1. **pre_tool_use**, before the gate. A hook's `deny` beats autopilot — automatic
//     mode removes the question, never the guardrail. Its `ask` forces the question
//     even where the policy would have released the call.
//  2. **updated_input**, merged and then re-validated. A rewrite that produces
//     arguments the tool cannot accept is reported as `invalid_args` and **does not
//     fall back to the model's original**: a fallback would run something the model
//     did not ask for while the model believed its own edit had been applied.
//  3. **security.Check**, with the hook's verdict as one more input. The rewritten
//     arguments go through the same workspace boundary and the same policy — a
//     parameter is not exempt because a hook wrote it.
//  4. **validation**, so a schema rejection is reported as invalid arguments rather
//     than as the tool failing to run.
func (a *Agent) approve(item *prepared) {
	if item.failure != "" {
		return
	}

	// Step 1 and 2: the user's guardrail, and the one event that may rewrite.
	verdict, rewritten := a.firePreToolUse(item)
	if rewritten {
		original := item.arguments
		merged := hooks.MergeArguments(original, verdict.Updated)
		normalised, err := tools.Validate(item.tool.Parameters(), merged)
		if err != nil {
			a.reportHookRewrite(item, original, merged)
			*item = failPrepared(*item, statusInvalidArgs,
				"hook 改写后的参数不合法："+err.Error()+"（原参数没有回退，因为改写被视为已经生效）")
			return
		}
		item.arguments = normalised
		a.reportHookRewrite(item, original, normalised)
	}

	// Step 1b: the guardrail guard. A model that could edit the hooks file could
	// remove the check it is passing through, so a write aimed at one of those files
	// is refused here rather than left to the honour system.
	//
	// It is **not** a security boundary and the sentence says so: `shell` can still
	// write any of these, because a shell is the authority the user granted. What this
	// buys is a trace and a raised bar, which is all that can honestly be claimed —
	// see `BuiltinWriteGuard` and §7.3 of the design.
	if refusal := a.guardrailRefusal(item); refusal != "" {
		*item = failPrepared(*item, "denied", refusal)
		return
	}

	// Step 3: the gate. The verdict is recorded whether or not anybody was asked,
	// because "why did this not ask" is a question the log has to answer.
	gateVerdict := security.Verdict{
		Decision: security.Decision(verdict.Decision),
		Reason:   verdict.Reason,
		Hook:     verdict.DeniedBy,
	}
	permission := security.Check(item.tool.Name, item.tool.Risk, item.arguments,
		a.Policy, a.Ask, a.Memory, a.Clock, a.autopilot, gateVerdict, a.askAdvisor(item))
	a.reportPermission(item.tool, item.arguments, permission)

	if permission.Denial != "" {
		*item = failPrepared(*item, "denied", permission.Denial)
		return
	}

	// Step 4. It runs before execution so a schema rejection is reported as
	// invalid arguments rather than as the tool failing to run — the model can fix
	// the first and cannot fix the second.
	if _, err := tools.Validate(item.tool.Parameters(), item.arguments); err != nil {
		text := "参数不合法：" + err.Error()
		if hint := item.tool.ArgumentHint(err); hint != "" {
			text += "\n" + hint
		}
		*item = failPrepared(*item, statusInvalidArgs, text)
	}
}

// hookBase is the envelope template for this agent, with the mode read **now**.
//
// It is a method rather than the `HookBase` field alone because the mode is not
// fixed for the life of the session: `SetAutopilot` flips it from the interface, and
// a hook deciding whether "ask a human" is even possible has to see the mode of the
// call in front of it, not the one the process started with.
func (a *Agent) hookBase() hooks.Base {
	base := a.HookBase
	base.Mode = hooks.ModeFor(a.autopilot)
	return base
}

// firesHooks asks whether anybody is listening to this event.
//
// It is an **optional** interface rather than a method on `hooks.Runner`, and the
// difference matters to a test double: a runner written for a test answers every
// event, while the loaded set knows which events it has. Asking through a type
// assertion keeps the interface at one method — the thing every caller needs — and
// still lets the executor answer the question where it can.
//
// A runner that cannot answer is assumed to be listening, which is the safe
// direction: an extra consultation is one process the user configured, while a
// wrongly skipped one is a guardrail that silently does nothing.
func (a *Agent) firesHooks(event hooks.Event) bool {
	if a.Hooks == nil {
		return false
	}
	if filter, ok := a.Hooks.(interface{ Has(hooks.Event) bool }); ok {
		return filter.Has(event)
	}
	return true
}

// firePreToolUse runs the `pre_tool_use` chain for one call.
//
// It reports the aggregated verdict and whether any hook rewrote the arguments.
// A nil `Hooks` (no configuration) answers `hooks.Result{}` and costs one branch,
// which is the whole reason the feature does not need a flag threaded through the
// loop.
func (a *Agent) firePreToolUse(item *prepared) (hooks.Result, bool) {
	if !a.firesHooks(hooks.EventPreToolUse) {
		return hooks.Result{}, false
	}
	envelope := a.hookBase().Envelope(hooks.EventPreToolUse)
	envelope.RunID = a.runID
	envelope.Step = a.step + 1
	envelope.Tool = &hooks.ToolPayload{
		Name:   item.call.Name,
		Input:  item.arguments,
		Risk:   string(item.tool.Risk),
		CallID: item.call.ID,
	}
	result := a.Hooks.Fire(context.Background(), envelope)
	return result, result.Rewritten
}

// askAdvisor builds the `permission_request` advisor for one call, or nil when no
// hook listens to it.
//
// Nil rather than a closure that answers "ask": the gate asks the advisor only on
// the path that would have asked a person anyway, and a closure that always
// answers nothing is one more branch in the hot path for no benefit.
func (a *Agent) askAdvisor(item *prepared) security.Advisor {
	if !a.firesHooks(hooks.EventPermissionRequest) {
		return nil
	}
	return func(question security.Question) security.Advice {
		envelope := a.hookBase().Envelope(hooks.EventPermissionRequest)
		envelope.RunID = a.runID
		envelope.Step = a.step + 1
		envelope.Tool = &hooks.ToolPayload{
			Name:   question.ToolName,
			Input:  question.Arguments,
			Risk:   string(question.Risk),
			CallID: item.call.ID,
		}
		envelope.PolicyDecision = string(question.Decision)
		result := a.Hooks.Fire(context.Background(), envelope)
		switch result.Decision {
		case hooks.DecisionAllow:
			return security.Advice{Kind: string(security.DecisionAllow), Reason: result.Reason, Hook: result.DeniedBy}
		case hooks.DecisionDeny:
			return security.Advice{Kind: string(security.DecisionDeny), Reason: result.Reason, Hook: result.DeniedBy}
		}
		// `ask` here means "let the person decide after all", which is the state
		// the gate is already in — so no advice is the honest answer and the
		// question proceeds.
		return security.Advice{}
	}
}

// guardrailRefusal reports why this call must not run because it would write a file
// the hook configuration depends on, or "" when it may.
//
// The check is deliberately narrow: **file tools only**, by name, and only for
// `write_file` / `edit_file` / `list_files`'s siblings that can write. A `shell`
// command that happens to mention the path is not refused here, because deciding
// whether a shell command writes a file means parsing a shell, and a parser that
// gets it wrong would refuse ordinary work while leaving the real hole open.
//
// Two paths match: the hooks file itself, and every script the configuration names.
// Both are compared after `EvalSymlinks`, because a symlink or a `..` segment is
// otherwise a one-character way around a rule written against a string.
func (a *Agent) guardrailRefusal(item *prepared) string {
	if len(a.GuardrailPaths) == 0 {
		return ""
	}
	switch item.tool.Name {
	case "write_file", "edit_file", "prune_files", "git_restore", "git_snapshot":
	default:
		return ""
	}
	raw, _ := item.arguments["path"].(string)
	if strings.TrimSpace(raw) == "" {
		return ""
	}
	target, err := a.resolvePath(raw)
	if err != nil {
		// An unresolvable path is not this check's business: the tool itself will
		// report it, and a guard that refuses on "could not resolve" would make every
		// unusual-but-legal path a refusal here.
		return ""
	}
	for _, guarded := range a.GuardrailPaths {
		if sameFile(target, guarded) {
			return "拒绝：" + raw + " 是 hook 的 guardrail 文件（" +
				"它决定了每次工具调用要过哪些检查），模型不能改写自己的 guardrail。" +
				"如果确实要改，请让用户自己改 " + guarded + "。不要重试；" +
				"注意 shell 仍然可以写它 —— 这条只是提高门槛并留下记录，不是边界。"
		}
	}
	return ""
}
//
// Two previews and a length, never the arguments themselves: a `write_file`
// argument carries a whole file, and an audit log that copies them is a log nobody
// can hand to anybody. The `permission` record already carries the arguments that
// actually ran, so nothing is lost.
func (a *Agent) reportHookRewrite(item *prepared, args map[string]any, merged map[string]any) {
	if a.Hooks == nil {
		return
	}
	a.emit(audit.Event(audit.KindHookResult, a.Session.SessionID, a.runID, a.step, map[string]any{
		"event":         string(hooks.EventPreToolUse),
		"hook":          "rewrite",
		"status":        "ok",
		"decision":      "allow",
		"updated_input": true,
		"tool":          item.call.Name,
		"call_id":       item.call.ID,
		"before":        previewArguments(mustJSON(args)),
		"after":         previewArguments(mustJSON(merged)),
		"args_chars":    len([]rune(mustJSON(merged))),
	}))
}

// runPostHooks walks one settled batch and hands each call to `post_tool_use`.
//
// **One process per matching call, in the batch's order, serially.** The
// alternative — a hook per batch, or hooks run inside the goroutines that executed
// the calls — is how `additional_context` ends up in an order the scheduler chose.
//
// A failure here never fails the batch: the results are written, the turn can go
// on, and the only trace is the audit row. That asymmetry (gate events fail
// closed, observers fail open) is the whole reason the event carries an opinion at
// all: a formatter that is broken must not be able to stop a conversation.
func (a *Agent) runPostHooks(batch []prepared) {
	if !a.firesHooks(hooks.EventPostToolUse) {
		return
	}
	for index := range batch {
		item := &batch[index]
		envelope := a.hookBase().Envelope(hooks.EventPostToolUse)
		envelope.RunID = a.runID
		envelope.Step = a.step + 1
		envelope.Tool = &hooks.ToolPayload{
			Name:       item.call.Name,
			Input:      item.arguments,
			Risk:       string(item.tool.Risk),
			CallID:     item.call.ID,
			Status:     item.status,
			Result:     item.result,
			DurationMs: int(item.duration),
		}
		result := a.Hooks.Fire(context.Background(), envelope)
		if len(result.Parts) > 0 {
			a.HookContext.AddBatchParts(result.Parts)
		}
	}
}

// failPrepared marks a call that will not run, with the text the model gets back.
func failPrepared(item prepared, kind, text string) prepared {
	item.failureKind = kind
	item.failure = text
	item.result = text
	item.status = kind
	return item
}

// runOne executes one prepared call.
func (a *Agent) runOne(ctx context.Context, item *prepared) {
	if item.failure != "" {
		return
	}
	item.ran = true
	started := time.Now()
	result, err := item.tool.Execute(ctx, item.arguments)
	item.duration = time.Since(started)
	durationMs := int(item.duration.Milliseconds())

	text := result.Text
	status := statusOK
	if err != nil {
		// A tool that fails unexpectedly reports a simplified sentence to the
		// model — a stack trace in the context helps nobody — while the trace
		// itself goes to stderr where the person running it can see it.
		status = statusError
		text = fmt.Sprintf("the tool failed: %T: %v", err, err)
		a.reportToStderr(fmt.Sprintf("tool %s failed: %v", item.call.Name, err))
		// Unless the turn was stopped, in which case "the tool failed" is the wrong
		// story: whatever the transport reported on its way out, the cause is that
		// somebody asked for this to stop. A handler that returns an error rather
		// than an interrupted result lands here.
		if ctx.Err() != nil {
			status = statusInterrupted
			// A different sentence from the settlement pass's, and the difference is
			// the fact the model needs: this call **did** start, so it may have had
			// side effects before it was cut off. "It never ran, repeat it freely" is
			// the wrong thing to say about a handler that was halfway through.
			text = "这次调用（" + item.call.Name + "）被中断了：这一轮在执行途中被停止，" +
				"所以它没有跑完、没有结果。它可能已经做了一部分 —— " +
				"重复之前先确认它到底做到哪了。"
		}
	}

	item.status = status
	item.semanticFailure = result.SemanticFailure
	if result.Audit != nil {
		for key, value := range result.Audit {
			if key == tools.InterruptedAuditKey {
				continue
			}
			item.audit[key] = value
		}
		// A handler that says it was interrupted decides the **text** — it is the one
		// that knows what it was doing — while the status is decided here, because the
		// vocabulary belongs to the loop that writes the history and the audit.
		if interrupted, _ := result.Audit[tools.InterruptedAuditKey].(bool); interrupted {
			item.status = statusInterrupted
			item.audit[tools.InterruptedAuditKey] = true
		}
	}
	item.audit["chars"] = len([]rune(text))
	item.result = text
	// The pictures this call produced, kept as bytes until `toolMessage` can turn
	// them into artifacts. A failed call keeps none: the handler may have filled
	// them in before failing, and half a result is worse than none.
	if item.status == statusOK {
		item.images = result.Images
	}

	a.reportToolResult(item, durationMs, item.status == statusOK)
}

// reservedEnvelopeKeys are the fields audit.Event writes itself; a tool's audit
// map must not override them.
var reservedEnvelopeKeys = map[string]bool{
	"ts": true, "kind": true, "session_id": true, "run_id": true, "step": true,
}

func (a *Agent) reportToolResult(item *prepared, durationMs int, ok bool) {
	data := map[string]any{
		"tool":        item.call.Name,
		"call_id":     item.call.ID,
		"tool_index":  item.index,
		"status":      item.status,
		"chars":       len([]rune(item.result)),
		"duration_ms": durationMs,
		// Same as on tool_call: which model this result is going back to.
		"model": a.Chat.ModelName(),
		// A one-line preview of the result. A front end shows a count and a
		// duration, and neither answers "what did it actually do"; the audit
		// line has carried this shape for debug output all along. Same limit,
		// same flattening, and the body still never travels in the event.
		"preview": preview(item.result, AuditPreviewLimit),
	}
	if item.parallel {
		// The audit's timing has to tell a batch's overlapping durations from a
		// serial call's, or it adds them up and reports a turn that took longer
		// than it did. This is the only field it reads to do that, and until it
		// was written the whole "how much did running together save" figure was
		// dead: no result was ever marked, so every batch was measured as serial.
		data["parallel"] = true
	}
	// The tool's own audit fields are passed through: it knows things the agent
	// cannot derive (an exit code, how a question was answered, which skill action
	// happened), and they are what makes the log worth reading.
	for key, value := range item.audit {
		if _, taken := data[key]; taken {
			continue
		}
		// The envelope's own keys are not the tool's to set. audit.Event copies
		// data over the envelope, and the ssh tools once put their SSH session id
		// under "session_id": the result was then attributed to "ssh-01" and
		// written to ssh-01.jsonl, away from its tool_call.
		if reservedEnvelopeKeys[key] {
			continue
		}
		data[key] = value
	}
	// Lazy, and this line is where the saving is largest: a tool result is routinely
	// hundreds of thousands of characters (read_file does not paginate), and
	// preview() scans the whole thing.
	a.debugLazy(func() string {
		return fmt.Sprintf("   ← 工具结果 (%d 字符): %s",
			len([]rune(item.result)), preview(item.result, DebugPreviewLimit))
	})
	a.emit(audit.Event(audit.KindToolResult, a.Session.SessionID, a.runID, a.step, data))
	a.reportToObserver(item)
}

// reportToObserver hands the full result to the configured hook.
//
// Separate from `reportToolResult` because the two have different contracts: the audit
// record is a bounded summary written by the agent, while this is the raw text handed
// to somebody else. Swallowing a panic here is deliberate — a broken observer must not
// settle a tool call as failed, which is what an escaping panic would do.
func (a *Agent) reportToObserver(item *prepared) {
	if a.OnToolResult == nil {
		return
	}
	defer func() { _ = recover() }()
	a.OnToolResult(item.call.Name, item.status, item.result, item.semanticFailure)
}

func (a *Agent) runParallel(ctx context.Context, batch []prepared) {
	started := time.Now()
	semaphore := make(chan struct{}, MaxParallel)
	var wait sync.WaitGroup

	for i := range batch {
		if batch[i].failure != "" {
			continue
		}
		wait.Add(1)
		semaphore <- struct{}{}
		go func(item *prepared) {
			defer wait.Done()
			defer func() { <-semaphore }()
			a.runOne(ctx, item)
		}(&batch[i])
	}
	wait.Wait()

	names := make([]string, 0, len(batch))
	for _, item := range batch {
		names = append(names, item.call.Name)
	}
	// One event for the batch, recording the wall time rather than the sum of the
	// parts: adding the parts of a parallel batch would claim the turn took longer
	// than it did, and every later summary would inherit that.
	a.emit(audit.Event(audit.KindToolBatch, a.Session.SessionID, a.runID, a.step, map[string]any{
		"calls":   len(batch),
		"wall_ms": int(time.Since(started).Milliseconds()),
		"tools":   strings.Join(names, ","),
	}))
}

// reportToolCall records the request itself, before anything is known about
// whether it will run, or alongside what.
//
// It carries no `parallel` field on purpose. Whether a batch runs together is
// decided by the last call inspected — one tool that is not parallel-safe demotes
// the whole batch — and this event is written during inspection, while that
// answer is still moving. The result event carries it instead; see
// reportToolResult.
func (a *Agent) reportToolCall(item prepared) {
	data := map[string]any{
		"tool":       item.call.Name,
		"call_id":    item.call.ID,
		"tool_index": item.index,
		"arguments":  previewArguments(item.call.Arguments),
		// The model that asked for this call. It used to be recoverable only by
		// joining on (session, run, step) against model_call, which a reader of
		// one event — or of a log with a missing model_call — could not do.
		"model": a.Chat.ModelName(),
	}
	// Lazy: a `write_file` argument carries the whole file, and preview() walks it.
	a.debugLazy(func() string {
		return fmt.Sprintf("   → 工具调用 %s(%s)", item.call.Name,
			preview(item.call.Arguments, 120))
	})
	a.emit(audit.Event(audit.KindToolCall, a.Session.SessionID, a.runID, a.step, data))
}

func (a *Agent) reportPermission(tool tools.Tool, arguments map[string]any, result security.Result) {
	data := map[string]any{
		"tool":      tool.Name,
		"risk":      string(tool.Risk),
		"decision":  string(result.Decision),
		"outcome":   result.Outcome,
		"arguments": previewArguments(mustJSON(arguments)),
		"parallel":  nil,
	}
	delete(data, "parallel")
	if result.WaitedMs != nil {
		data["waited_ms"] = *result.WaitedMs
	}
	if len(result.Remembered) > 0 {
		sort.Strings(result.Remembered)
		data["remembered"] = result.Remembered
	}
	if len(result.Rule) > 0 {
		formatted, err := security.FormatRule(result.Rule)
		if err == nil {
			data["rule"] = formatted
		}
	}
	if prefix, ok := debugOutcomePrefix[result.Outcome]; ok {
		a.debug(prefix + " " + tool.Name)
	}
	a.emit(audit.Event(audit.KindPermission, a.Session.SessionID, a.runID, a.step, data))
}

func previewArguments(raw string) string {
	return firstN(raw, AuditPreviewLimit)
}

// clipRunes cuts `text` to `limit` runes without building a rune slice.
//
// `total` is only meaningful when `truncated` is true; nothing else needs to
// count a string it is not cutting. The point of the helper is the allocation:
// `[]rune(text)` materialises the whole string — a 1MB tool output became a
// million-entry slice, four megabytes, so that eighty of it could go in an audit
// field — and that was paid on every tool result.
//
// **ASCII takes a byte path.** Most tool output, most file paths and every JSON
// argument of a shell command are ASCII, and for those "rune" and "byte" are the
// same number — so the cut is a slice with no walk at all. The walk only runs
// when a byte above 0x7F is present before the limit, where the two counts can
// actually diverge.
func clipRunes(text string, limit int) (string, int, bool) {
	if limit <= 0 || len(text) <= limit {
		// Byte length is an upper bound on the rune count, so a string that is
		// short by bytes is short by runes and needs no walk at all.
		return text, 0, false
	}
	if asciiPrefix(text, limit) {
		// The first `limit` bytes are ASCII, so they are `limit` runes, and the
		// string is longer than that in bytes — hence longer in runes too. The
		// total still has to be counted, because the caller reports it.
		return text[:limit], utf8.RuneCountInString(text), true
	}
	count, cut := 0, len(text)
	for index := range text {
		if count == limit {
			cut = index
		}
		count++
	}
	if count <= limit {
		return text, 0, false
	}
	return text[:cut], count, true
}

// asciiPrefix reports whether the first `n` bytes of `text` are all ASCII.
//
// It is a scan of at most `n` bytes — the same bytes the rune walk would have
// touched — so this is not extra work on the non-ASCII path; it is the test that
// decides whether the rune walk is needed at all.
func asciiPrefix(text string, n int) bool {
	if n > len(text) {
		n = len(text)
	}
	for index := 0; index < n; index++ {
		if text[index] >= 0x80 {
			return false
		}
	}
	return true
}

// firstN truncates to `limit` runes and says so.
//
// The marker is **English** on purpose. This string is not only an audit field: a
// front end draws a tool call's arguments straight from it (the desktop client
// shows `arguments` under its PARAMS label), so a Chinese marker here is Chinese
// text in an English interface. `internal/prompts` is the one place that is
// deliberately Chinese, and it is not this one.
func firstN(text string, limit int) string {
	prefix, total, truncated := clipRunes(text, limit)
	if !truncated {
		return prefix
	}
	return prefix + fmt.Sprintf("…(%d chars total)", total)
}

func mustJSON(value any) string {
	raw, err := json.Marshal(value)
	if err != nil {
		return ""
	}
	return string(raw)
}

func isCancelled(err error) bool {
	_, ok := err.(RunCancelled)
	return ok
}

// stopped reports whether this turn has been asked to stop, and it is the single
// place that question is answered inside the loop.
//
// Two signals feed it and they are not redundant. The context is what **delivers**
// the stop into blocking work — a request waiting for its first byte, a shell
// command, a handler sleeping on a job — and it is the only one of the two that
// can reach those places. The flag is the same fact as a value, and it is what the
// goal driver reads after the turn is over to decide whether the goal may continue:
// by then the context has been cancelled and released, and "was this turn
// interrupted" would otherwise have no answer.
//
// They are set together by the one caller that stops anything
// (`protocol.Server.requestStop`), so consulting either is consulting both; asking
// both here means a future caller that sets only one still stops the turn.
func (a *Agent) stopped(ctx context.Context) bool {
	if ctx != nil && ctx.Err() != nil {
		return true
	}
	return a.ShouldStop != nil && a.ShouldStop()
}

const (
	statusOK          = "ok"
	statusInvalidArgs = "invalid_args"
	statusError       = "error"
	statusDenied      = "denied"
	// statusInterrupted is a call that did not produce a verdict because the turn
	// was stopped: either it was running when the stop arrived, or it never started.
	//
	// It is its own value rather than an `error` because the two are read
	// differently by everybody downstream — the model must not treat it as a tool
	// that broke, the front ends draw it with its own mark, and the audit's
	// success rate would be wrong if a person pressing stop counted as a failure.
	statusInterrupted = "interrupted"
)

// toolMessage builds the message fed back to the model for one call.
//
// It is a method rather than a free function because the status and the text are
// two halves of the same fact, and letting a caller pass one without the other is
// how a denied call ends up looking like a successful one in the history.
//
// With a context, the body goes into the artifact store and the message carries
// only a reference; without one, the body stays inline, which is the behaviour
// from before the layer existed.
//
// **Not one tool_call_id may go missing.** The provider requires a result for
// every tool_calls entry, and a missing one is a 400 that reads like "context too
// long". So every path through here returns a complete tool message, including
// the one where storing the artifact failed.
func (a *Agent) toolMessage(item *prepared) map[string]any {
	inline := map[string]any{
		"role":         "tool",
		"tool_call_id": item.call.ID,
		"content":      item.result,
	}

	if a.Context == nil {
		return inline
	}

	processor := a.Processor
	if processor == nil {
		processor = ctxwin.DefaultProcessor()
	}

	execution := ctxwin.ToolExecution{
		Tool:      item.call.Name,
		Arguments: item.arguments,
		Text:      item.result,
		Audit:     item.audit,
		Status:    item.status,
	}
	artifacts, err := processor.Process(a.Context.Store, execution)
	if err != nil || len(artifacts) == 0 {
		// Falling back to inline text rather than to a reference: an artifact
		// that failed to store would leave history pointing at nothing, and the
		// model would never see this result again. Sending the body inline is
		// what happens without a context at all, so it is a known-good shape.
		if err != nil {
			a.reportToStderr(fmt.Sprintf("artifact store failed for %s: %v", item.call.Name, err))
		}
		return inline
	}

	artifact := artifacts[0]
	a.Context.Add(artifact.ID, ctxwin.AddOptions{Quiet: true})
	return map[string]any{
		"role":         "tool",
		"tool_call_id": item.call.ID,
		"content":      ctxwin.BuildReference(artifact.ID, artifact.Chars, item.call.Name),
		// The explicit id field: a program should not be finding an artifact by
		// parsing a sentence meant for a person.
		"artifact_id": artifact.ID,
	}
}

// reportToStderr prints a diagnostic a person needs but the model does not. It is
// injected so this package stays free of a direct dependency on stderr.
var reportToStderrHook = func(string) {}

// SetStderrSink points the diagnostic sink somewhere visible.
func SetStderrSink(sink func(string)) {
	if sink != nil {
		reportToStderrHook = sink
	}
}

func (a *Agent) reportToStderr(text string) { reportToStderrHook("[warn] " + text) }

// debug prints one line of the intermediate process to stderr.
//
// stderr and not stdout: the turn's answer is this program's output and can be
// piped somewhere, while what happened on the way is diagnostics. It is off unless
// `--debug` asked for it.
func (a *Agent) debug(text string) {
	if !a.Debug {
		return
	}
	reportToStderrHook("[debug] " + text)
}

// debugLazy is debug for a message that costs something to build.
//
// The cost is the reason it takes a function instead of a string, and the cost is
// real rather than theoretical: preview() walks the whole text to flatten newlines
// before truncating it, so a single 8 MB `read_file` result costs about 10ms of
// scanning — on every tool call, in every session, whether or not debug is on. With
// a closure, that scan only happens when somebody is going to read the line.
func (a *Agent) debugLazy(build func() string) {
	if !a.Debug {
		return
	}
	reportToStderrHook("[debug] " + build())
}

// preview flattens multi-line text into one line and marks the real length when it
// truncates. Flattening is lossless — a newline becomes a literal `\n` — so nothing
// can be hidden by it.
//
// English marker for the same reason `firstN`'s is: a front end renders this
// preview (`ui` tool results carry it, and the desktop client draws it under its
// OUTPUT label), so it is interface text and not model content.
func preview(text string, limit int) string {
	flat := strings.ReplaceAll(text, "\n", "\\n")
	prefix, total, truncated := clipRunes(flat, limit)
	if !truncated {
		return prefix
	}
	return prefix + fmt.Sprintf("…(%d chars total)", total)
}

// debugOutcomePrefix names each permission outcome for the debug line.
//
// Every route in and out is spelled out, because "why was this not asked about" is
// the question the line exists to answer and the outcome vocabulary is the answer.
var debugOutcomePrefix = map[string]string{
	security.OutcomeAutoAllowed:    "   ✓ 自动放行（等级在名单里）",
	security.OutcomeAutopilot:      "   ✓ 自动放行（autopilot）",
	security.OutcomeRuleAllowed:    "   ✓ 自动放行（按过 t）",
	security.OutcomeCommandAllowed: "   ✓ 自动放行（命中命令规则）",
	security.OutcomeApproved:       "   ✓ 用户批准",
	security.OutcomeUserDenied:     "   ✗ 用户拒绝",
	security.OutcomePolicyDenied:   "   ✗ 权限拒绝（策略禁止）",
	security.OutcomeNoAsker:        "   ✗ 需要审批但未配置 asker，按拒绝处理",
}
