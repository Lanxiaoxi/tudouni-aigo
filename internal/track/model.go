// Package track is the topic-level context layer between a workspace and its
// sessions (docs/design/track.md, docs/design/track-contract.md).
//
// A Track is a directory under `<workspace>/.tudouni/tracks/<id>/`: a small
// `track.json` the runtime owns, a `context/` folder whose text files are
// injected into every request of every member session, and a `files/` folder
// that is only listed. Membership lives in session metadata, never here, so the
// two cannot disagree.
//
// Two rules shape the whole package:
//
//  1. **Nothing is guessed.** A `track.json` that does not parse, does not
//     validate or does not match its directory name makes the Track *broken*:
//     it is listed with the reason and never injected. Repairing it silently
//     would hide the damage and could quietly widen what the model is told.
//  2. **Nothing is cut.** A Track over any ceiling in limits.go gets no body in
//     the request at all, only one line saying so. A truncated context looks
//     exactly like a whole one to the model.
package track

import (
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Status is a Track's lifecycle state, as stored in track.json.
type Status string

const (
	StatusActive   Status = "active"
	StatusPaused   Status = "paused"
	StatusArchived Status = "archived"
)

// Valid reports whether the status is one of the three stored values.
func (s Status) Valid() bool {
	return s == StatusActive || s == StatusPaused || s == StatusArchived
}

// Statuses a session's binding can resolve to that are **not** stored values:
// they describe what is on disk right now, and appear in `init.track` and
// `bound`.
const (
	// StateMissing: the bound Track's directory is gone.
	StateMissing = "missing"
	// StateBroken: the directory is there but track.json is unusable. Distinct
	// from missing on purpose: a missing Track clears the binding, and a file
	// that is merely corrupt right now must not cost a session its membership.
	StateBroken = "broken"
)

// Layout names. The desktop writes into these paths through the workspace file
// capability, so they are part of the contract.
const (
	// DirName is the folder under `.tudouni/` that holds every Track.
	DirName = "tracks"
	// MetaFile is the lifecycle record.
	MetaFile = "track.json"
	// ContextDir holds the files injected into every request.
	ContextDir = "context"
	// DefaultContextFile is the empty file Create puts in ContextDir: the place
	// for the Track's background, the facts every session under it starts from.
	DefaultContextFile = "background.md"
	// FilesDir holds the files that are only listed.
	FilesDir = "files"
	// SessionsDir holds one handoff summary per member session
	// (`<session-id>.md`). It is created by the first summary, not by Create.
	SessionsDir = "sessions"
	// RefsFile lists workspace files the Track references rather than copies
	// (protocol 28). A file of its own, not a field of track.json: an older
	// runtime rewriting track.json would drop an unknown field, and with it
	// every reference.
	RefsFile = "refs.json"
	// SchemaVersion is what track.json's `schema` must say.
	SchemaVersion = 1
)

// Track is the content of track.json.
type Track struct {
	Schema       int    `json:"schema"`
	ID           string `json:"id"`
	Title        string `json:"title"`
	Status       Status `json:"status"`
	CreatedAtMs  int64  `json:"created_at_ms"`
	UpdatedAtMs  int64  `json:"updated_at_ms"`
	ArchivedAtMs int64  `json:"archived_at_ms,omitempty"`
	// HistoryInjection switches the session-history section on for member
	// sessions. A missing field reads as false on purpose: an older runtime that
	// does not know the field drops it when it rewrites the record, and dropping
	// it must turn the injection off, never on (track-contract-3 section 1.1).
	HistoryInjection bool `json:"history_injection"`
}

// Action is a lifecycle verb.
type Action string

const (
	ActionCreate  Action = "create"
	ActionRename  Action = "rename"
	ActionPause   Action = "pause"
	ActionResume  Action = "resume"
	ActionArchive Action = "archive"
	ActionReopen  Action = "reopen"
	ActionDelete  Action = "delete"
	// ActionEnableHistory and ActionDisableHistory flip HistoryInjection.
	ActionEnableHistory  Action = "enable_history"
	ActionDisableHistory Action = "disable_history"
	// ActionSummarizeSession writes a member session's handoff summary.
	ActionSummarizeSession Action = "summarize_session"
	// ActionAddRef and ActionRemoveRef edit refs.json (protocol 28): workspace
	// files the Track points at instead of holding a copy.
	ActionAddRef    Action = "add_ref"
	ActionRemoveRef Action = "remove_ref"
)

// Actions is the wire's vocabulary, for the error that names it.
var Actions = []string{
	string(ActionCreate), string(ActionRename), string(ActionPause), string(ActionResume),
	string(ActionArchive), string(ActionReopen), string(ActionDelete),
	string(ActionEnableHistory), string(ActionDisableHistory), string(ActionSummarizeSession),
	string(ActionAddRef), string(ActionRemoveRef),
}

// next is the state machine of the status verbs. `delete` and `rename` are not
// transitions: delete needs `archived` and removes the record, rename keeps the
// status.
//
//	pause   active          -> paused
//	resume  paused          -> active
//	archive active | paused -> archived
//	reopen  archived        -> active
func next(from Status, action Action) (Status, bool) {
	switch action {
	case ActionPause:
		if from == StatusActive {
			return StatusPaused, true
		}
	case ActionResume:
		if from == StatusPaused {
			return StatusActive, true
		}
	case ActionArchive:
		if from == StatusActive || from == StatusPaused {
			return StatusArchived, true
		}
	case ActionReopen:
		if from == StatusArchived {
			return StatusActive, true
		}
	}
	return "", false
}

// Error codes. The wire carries them as `error.code`.
const (
	CodeBadRequest    = "bad_request"
	CodeBadID         = "bad_id"
	CodeBadTitle      = "bad_title"
	CodeNotFound      = "not_found"
	CodeBadState      = "bad_state"
	CodeBroken        = "broken"
	CodeUnknownAction = "unknown_action"
	CodeLocked        = "locked"
	CodeIO            = "io"

	// Codes of summarize_session (protocol 27).
	CodeBusy      = "busy"
	CodeEdited    = "edited"
	CodeNotMember = "not_member"
	CodeEmpty     = "empty"
	CodeNoModel   = "no_model"
	CodeModel     = "model"

	// Codes of add_ref / remove_ref (protocol 28).
	CodeBadPath = "bad_path"
	CodeTooMany = "too_many"
)

// Error is a refusal with a machine-readable code and an English sentence.
type Error struct {
	Code    string
	Message string
}

func (e *Error) Error() string { return e.Message }

func newError(code, format string, args ...any) *Error {
	return &Error{Code: code, Message: fmt.Sprintf(format, args...)}
}

// ErrorOf returns the *Error inside err, wrapping anything else as an I/O
// failure so a caller always has a code to put on the wire.
func ErrorOf(err error) *Error {
	if err == nil {
		return nil
	}
	if typed, ok := err.(*Error); ok {
		return typed
	}
	return &Error{Code: CodeIO, Message: err.Error()}
}

// Wire is the error in the shape `ui(track).error` carries.
func (e *Error) Wire() map[string]any {
	return map[string]any{"code": e.Code, "message": e.Message}
}

// NormalizeTitle trims a title and checks it: 1..MaxTitleRunes characters, no
// control characters.
//
// Control characters are refused rather than only newlines because the title is
// quoted in the payload tail of every request: a tab or an escape sequence has
// no business there, and a newline would let a title forge extra lines.
func NormalizeTitle(raw string) (string, error) {
	title := strings.TrimSpace(raw)
	if title == "" {
		return "", newError(CodeBadTitle, "a Track needs a title")
	}
	if !utf8.ValidString(title) {
		return "", newError(CodeBadTitle, "the title is not valid UTF-8")
	}
	if utf8.RuneCountInString(title) > MaxTitleRunes {
		return "", newError(CodeBadTitle, "the title is longer than %d characters", MaxTitleRunes)
	}
	for _, r := range title {
		if unicode.IsControl(r) {
			return "", newError(CodeBadTitle, "the title must not contain line breaks or other control characters")
		}
	}
	return title, nil
}
