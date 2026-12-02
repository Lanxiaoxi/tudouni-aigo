// Package tools is what the model can actually do.
//
// A tool is a name, a description, a JSON schema for its arguments and a handler.
// The description and the schema are what the model sees; the handler is what
// runs. Keeping them in one value means the schema cannot drift away from the code
// that reads the arguments.
//
// Two rules are enforced at registration time rather than left to discipline:
//
//   - risk must be declared. A tool that forgets would land on the safest-looking
//     value, which is the worst possible failure shape for a permission system;
//   - a tool that asks the user something may never be parallel-safe, because
//     several goroutines prompting at once would fight over the same stdin.
//
// Parallel-safety says nothing about risk. The agent loop approves a parallel
// batch as a whole **before** any of it runs — that order exists so a person's
// yes to the last call is given before the first one starts writing files — so a
// high risk tool may declare itself parallel-safe and every call of the batch
// still goes in front of the user. It was the other way round once, and a
// delegated subagent — high risk by construction — was the tool that could not
// be registered because of it.
package tools

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"

	"github.com/Lanxiaoxi/tudouni-aigo/internal/security"
)

// Result is what a handler returns.
type Result struct {
	// Text is what goes back to the model.
	Text string
	// Images are pictures this call produced, and they are **not** text: a tool
	// that read a screenshot returns the bytes here, not a base64 string.
	//
	// The distinction is the whole point of the field. Base64 in `Text` would be
	// counted by the estimator as characters (a megabyte of "text" that is not
	// text), would be stored in the session file and re-sent with it on every later
	// turn, and would arrive at the model as an undecodable wall of letters rather
	// than as a picture. What travels here is the file's own bytes; the encoding
	// happens once, in the provider adapter, for the one request that needs it.
	//
	// A tool does **not** decide that these become artifacts, and it does not name
	// them: turning bytes into an artifact is the context layer's single writer
	// (see `context.ToolResultProcessor` and `context.AttachImage`), and a second
	// place that mints ids is how "which artifact is this" stops having one answer.
	Images []ImageContent
	// Audit carries the facts only this tool knows — an exit code, how a question
	// was answered, which skill action happened. The agent cannot derive them, and
	// they are what makes the audit log worth reading.
	Audit map[string]any
	// SemanticFailure marks a result that completed normally as a tool — no
	// error, the handler ran and returned — but whose outcome is a failure the
	// model must react to: a shell command that exited non-zero, a build that
	// broke. It is the distinction between "the tool broke" (an `error` return,
	// which the agent labels `status="error"`) and "the tool worked and the news
	// is bad". The workspace-memory recall listens for this so a remembered fix
	// can surface at the moment it is worth most, without having to wait for the
	// model to call `memory_search` on its own initiative.
	SemanticFailure bool
}

// TextResult is the common case: a string and nothing extra.
func TextResult(text string) Result { return Result{Text: text} }

// InterruptedAuditKey marks a result that describes an interruption rather than an
// outcome: the turn was stopped while this call was running, so the text says what
// was observed before it stopped and the audit says plainly that there is no
// verdict.
//
// It is an audit field rather than a distinct error type because an interrupted
// call **did** produce a result the model must read — "the command was stopped
// part-way" is exactly the kind of ordinary, explainable outcome this package
// already returns for a non-zero exit code. What it is not is a success, and that
// is the one thing the caller has to be told, because a result that reads like a
// completed command is how the model concludes a half-finished build worked.
const InterruptedAuditKey = "interrupted"

// ImageContent is one picture a tool produced, before it is an artifact.
//
// It carries no media type and no dimensions on purpose. Both are facts about the
// bytes, and `context.AttachImage` derives both by looking at them — a tool that
// declared `image/png` for a JPEG would put a media type on the wire that the
// endpoint checks against the payload and refuses. One place that decides what a
// picture is beats two that can disagree.
type ImageContent struct {
	// Body is the file's own bytes.
	Body []byte
	// Name is what a person calls this picture (`architecture.png`). It becomes
	// the label the model reads, which is how it says *which* picture it means
	// when a message carries more than one.
	Name string
	// Path is where it came from, for the artifact's metadata — the field
	// somebody reads afterwards to answer "where did this come from".
	Path string
}

// Handler runs one call. The arguments have already been validated against the
// tool's schema, so the handler may read them without re-checking types.
//
// A handler returns an error only for conditions that are genuinely exceptional;
// ordinary failures (a missing file, a non-zero exit code, no matches) are results
// with text explaining them, because the model has to see them and try something
// else.
//
// The context is the **turn's** cancellation, and it is a parameter rather than
// something a handler reaches for because a handler that blocks on I/O has to be
// able to abandon it. Pressing stop used to be noticed only at the next step
// boundary, so a `shell` call with a 300-second timeout made the user wait out the
// command; nothing in this package could do better, because nothing here had a way
// to hear about the stop. A handler that ignores the context is still correct — it
// simply stays uncancellable, which is the right answer for a tool that returns
// immediately.
type Handler func(ctx context.Context, arguments map[string]any) (Result, error)

// Tool is one capability.
type Tool struct {
	Name        string
	Description string
	Risk        security.RiskLevel
	// Schema is a JSON Schema object describing the arguments.
	Schema  map[string]any
	Handler Handler
	// ParallelSafe marks a tool that may run alongside others in one batch.
	ParallelSafe bool
	// Interactive marks a tool whose handler blocks on a person answering.
	Interactive bool
	// External marks a tool that came from an MCP server.
	External bool
	// CommandParam names the argument holding a command line, when there is one.
	// Only prefix rules care about it.
	CommandParam string
	// OverMaximumHint is advice appended to the invalid-arguments refusal when
	// the named top-level integer argument is above its schema maximum.
	//
	// It exists for wait-style arguments (timeout_seconds): a model asking for
	// 600 seconds usually knows the command is slow, and the generic "must be
	// <= 300" only tells it to shrink the number — which for a really slow
	// command means waiting out the cap and failing anyway. The refusal itself
	// stays: clamping would silently run a different call than the one asked
	// for. It lives here rather than in the schema because the schema is sent
	// to providers verbatim, and an unknown keyword there is a 400 risk.
	OverMaximumHint map[string]string
}

// ArgumentHint returns the advice registered for err, or "".
func (t Tool) ArgumentHint(err error) string {
	var rangeErr *RangeError
	if len(t.OverMaximumHint) == 0 || !errors.As(err, &rangeErr) || !rangeErr.Above {
		return ""
	}
	return t.OverMaximumHint[rangeErr.Path]
}

// Parameters returns the schema, or an object schema with no properties.
func (t Tool) Parameters() map[string]any {
	if t.Schema != nil {
		return t.Schema
	}
	return EmptySchema()
}

// OpenAISchema renders the shape the model is given.
//
// Risk is deliberately absent: it is a statement about this tool for the
// permission layer, and the model has no business seeing — or being able to
// influence — how dangerous it is considered.
func (t Tool) OpenAISchema() map[string]any {
	return map[string]any{
		"type": "function",
		"function": map[string]any{
			"name":        t.Name,
			"description": t.Description,
			"parameters":  t.Parameters(),
		},
	}
}

// Execute validates the arguments and runs the handler.
//
// The context is the turn's. It is passed on rather than checked here: whether a
// call can be abandoned half-way is a property of what the handler does, and a
// handler that returns immediately has nothing to abandon.
func (t Tool) Execute(ctx context.Context, arguments map[string]any) (result Result, err error) {
	// A panic inside a handler is a bug, and it must not take the session with it.
	//
	// Go panics are not errors: without this, one bad regex or one out-of-range
	// index in one tool ends the whole conversation — the process exits, the
	// session is left mid-turn, and the person gets a stack trace instead of an
	// answer. Recovering here turns it into what every other tool failure is: a
	// sentence for the model, an audit record, and a turn that carries on with the
	// rest of the batch.
	defer func() {
		if recovered := recover(); recovered != nil {
			result = Result{}
			err = fmt.Errorf("tool %s panicked: %v", t.Name, recovered)
		}
	}()

	validated, err := Validate(t.Parameters(), arguments)
	if err != nil {
		return Result{}, &InvalidArgumentsError{Msg: err.Error()}
	}
	if t.Handler == nil {
		return Result{}, fmt.Errorf("tool %s has no handler", t.Name)
	}
	result, err = t.Handler(ctx, validated)
	if err != nil {
		return Result{}, err
	}
	if result.Audit == nil {
		result.Audit = map[string]any{}
	}
	return result, nil
}

// InvalidArgumentsError means the model passed something the schema rejects.
//
// It is separated from other errors because the handling differs: this one is the
// model's mistake and it is reported back as an invalid-arguments tool result,
// not as an execution failure.
type InvalidArgumentsError struct{ Msg string }

func (e *InvalidArgumentsError) Error() string { return e.Msg }

// Registry holds the tools available this run.
//
// The mutex is not optional. The set of tools is mutable at run time — an MCP
// mount adds and removes a whole server's worth, and the code-intelligence switch
// adds or removes one more — while the agent reads it from the goroutine that
// runs the turn. Go maps do not tolerate one goroutine writing while another
// reads, so without this a switch flipped during a turn is a process crash rather
// than a tool set that changes on the next request.
type Registry struct {
	mu    sync.RWMutex
	tools map[string]Tool
	order []string
}

// NewRegistry creates an empty registry.
func NewRegistry() *Registry {
	return &Registry{tools: map[string]Tool{}}
}

// Register adds a tool.
//
// The two invariants are checked here, at startup, so a broken declaration is a
// crash on the first run rather than a surprise during an approval.
func (r *Registry) Register(tool Tool) error {
	if tool.Name == "" {
		return fmt.Errorf("a tool must have a name")
	}
	if !tool.Risk.Valid() {
		return fmt.Errorf("tool %s must declare a risk level (low/medium/high); a missing one would silently land on low", tool.Name)
	}
	if tool.ParallelSafe && tool.Interactive {
		return fmt.Errorf("tool %s is declared both interactive and parallel_safe: a tool that asks the user can never run alongside others", tool.Name)
	}

	r.mu.Lock()
	defer r.mu.Unlock()
	if _, exists := r.tools[tool.Name]; exists {
		return fmt.Errorf("tool %s is already registered", tool.Name)
	}
	r.tools[tool.Name] = tool
	r.order = append(r.order, tool.Name)
	sort.Strings(r.order)
	if tool.CommandParam != "" {
		registerCommandParameter(tool.Name, tool.CommandParam)
	}
	return nil
}

// MustRegister panics on a registration error, for the assembly path where a bad
// declaration is a programming mistake.
func (r *Registry) MustRegister(tool Tool) {
	if err := r.Register(tool); err != nil {
		panic(err)
	}
}

// Get looks a tool up.
func (r *Registry) Get(name string) (Tool, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	tool, ok := r.tools[name]
	return tool, ok
}

// Clone copies the registry, optionally leaving some tools out.
//
// It exists for a second agent that must run the same tool set minus a few
// entries — a delegated subagent is the case: it gets the parent's tools except
// the one that would let it delegate again.
//
// A copy rather than a shared pointer with Unregister calls is the whole point.
// Unregister edits in place, so a subagent built on the parent's registry would
// take the delegating tool away from the parent the moment the child was
// assembled, and two children running at once would be editing one map. The
// handlers themselves are still shared values — a Tool is a name, a schema and a
// function, and nothing in it is per-agent.
func (r *Registry) Clone(exclude ...string) *Registry {
	skip := make(map[string]bool, len(exclude))
	for _, name := range exclude {
		skip[name] = true
	}
	clone := NewRegistry()
	r.mu.RLock()
	defer r.mu.RUnlock()
	for _, name := range r.order {
		if skip[name] {
			continue
		}
		clone.tools[name] = r.tools[name]
		clone.order = append(clone.order, name)
	}
	return clone
}

// Unregister removes one tool.
func (r *Registry) Unregister(name string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.tools[name]; !ok {
		return
	}
	delete(r.tools, name)
	r.reindex()
}

// UnregisterPrefix removes every tool whose name starts with prefix.
//
// It is how an MCP server's tools are removed together: they share the
// `mcp__<server>__` prefix, so one call takes exactly that server's tools and
// nothing else.
func (r *Registry) UnregisterPrefix(prefix string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	changed := false
	for name := range r.tools {
		if strings.HasPrefix(name, prefix) {
			delete(r.tools, name)
			changed = true
		}
	}
	if changed {
		r.reindex()
	}
}

// All returns the tools in name order.
func (r *Registry) All() []Tool {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]Tool, 0, len(r.order))
	for _, name := range r.order {
		out = append(out, r.tools[name])
	}
	return out
}

// Names returns the tool names in order.
func (r *Registry) Names() []string {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return append([]string(nil), r.order...)
}

// Schemas returns the schemas handed to the model.
func (r *Registry) Schemas() []map[string]any {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]map[string]any, 0, len(r.order))
	for _, name := range r.order {
		out = append(out, r.tools[name].OpenAISchema())
	}
	return out
}

// Len is how many tools are registered.
func (r *Registry) Len() int {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return len(r.tools)
}

func (r *Registry) reindex() {
	r.order = r.order[:0]
	for name := range r.tools {
		r.order = append(r.order, name)
	}
	sort.Strings(r.order)
}

// registerCommandParameter tells the permission layer that this tool carries a
// command line. The fact is declared where the tool is defined and consumed where
// prefix rules are matched, so the two cannot drift apart.
func registerCommandParameter(toolName, parameter string) {
	security.RegisterCommandParameter(toolName, parameter)
}

// MarshalSchema is a helper for tools whose schema comes from a map literal.
func MarshalSchema(schema map[string]any) string {
	raw, err := json.Marshal(schema)
	if err != nil {
		return "{}"
	}
	return string(raw)
}
