package protocol

import (
	"time"

	"github.com/Lanxiaoxi/tudouni-aigo/internal/i18n"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/state"
)

// Session management: which session is mounted, and the list / archive operations
// on the others.
//
// Every command here is **not** a turn command, and that difference decides how it
// waits. Switching and deleting rebuild or remove the runtime itself, so they join
// the running turn first — interrupting one would leave an assistant message with
// `tool_calls` and no results, which makes the session permanently unsendable.
// Listing and archiving do not touch the runtime, so archiving waits only for the
// file's writer to be quiet.
//
// The filter (`active` / `all`) is a **view**, not an argument: the list is re-sent
// for reasons the front end did not ask about, and every one of those answers has
// to carry the same filter.
//
// The value is validated rather than trusted: an unknown filter keeps whatever was
// in effect instead of flipping the view, because silently hiding sessions on a
// typo is the failure that cannot be recovered from the wire.
func (s *Server) sessionList(message map[string]any) {
	filter, _ := String(message, "filter")
	switch filter {
	case "active":
		s.sessionIncludeArchived = false
	case "all", "":
		s.sessionIncludeArchived = true
	default:
		// Unknown value: keep whatever was in effect rather than changing the view
		// on a string nobody recognises.
	}
	s.sendSessions()
}

func (s *Server) sendSessions() {
	items := s.bootstrap.SessionSummaries
	var list []map[string]any
	if items != nil {
		list = items(s.sessionIncludeArchived)
	}
	if list == nil {
		list = []map[string]any{}
	}
	s.Send(map[string]any{"v": VERSION, "t": OutSessions, "items": list})
}

// archiveSession sets or clears one session's archived flag.
//
// It is deliberately **not** gated on the session being unmounted the way
// `deleteSession` is. Deleting the mounted session has to rebuild the runtime
// because the file it is running against is gone; archiving leaves the file
// exactly where it was, so the session in progress is unaffected. The real gate —
// "do not archive a session some running child is writing" — lives in the front
// end, which is the only side that can see the other connections; the runtime
// cannot know about them and must not pretend to.
//
// **The mounted session is edited through its runtime, not through its file.** It
// keeps its metadata in memory, and an archive written to the file alone is
// overwritten by that copy at the next checkpoint — the session would come back
// un-archived after its next turn. So the flag is set on the live copy and one
// `meta` record is appended at once (`SessionMetaEditor`), which also means there is
// nothing to race and no turn to wait for. A runtime that cannot do that (a stub, an
// older build) keeps the old route: join the turn, then edit the file.
func (s *Server) archiveSession(message map[string]any) {
	raw, present := message["session_id"]
	sessionID := ""
	if present && raw != nil {
		text, ok := raw.(string)
		if !ok {
			s.notice("warn", "session", i18n.T("channels.session.needs_string"))
			return
		}
		sessionID = text
	}
	if sessionID == "" {
		s.notice("warn", "session", i18n.T("channels.session.archive_failed",
			"name", sessionID, "problem", "no session id was given"))
		return
	}
	archived, ok := Bool(message, "archived")
	if !ok {
		s.notice("warn", "session", i18n.T("channels.session.archive_failed",
			"name", sessionID, "problem", "archived must be a boolean"))
		return
	}

	var err error
	if current := s.current(); current != nil && current.SessionID() == sessionID {
		if editor, ok := current.(SessionMetaEditor); ok {
			now := float64(time.Now().Unix())
			err = editor.EditSessionMeta(func(metadata map[string]any) {
				state.SetArchived(metadata, archived, now)
			})
			s.finishArchive(sessionID, archived, err)
			return
		}
	}

	if s.bootstrap.ArchiveSession == nil {
		// Fail-closed, like a nil Factory or a nil deleter: a runtime wired without
		// an archiver refuses rather than guessing at one.
		s.notice("warn", "session", i18n.T("channels.session.archive_failed",
			"name", sessionID, "problem", "this runtime cannot archive sessions"))
		return
	}

	// Wait the turn out before touching the file, the way `deleteSession` waits.
	// This is the route for a session that is not mounted here, or for a runtime
	// with no editor: the agent may be appending to this same file between steps,
	// so a mid-turn rewrite would race the writer. With no turn running this is a
	// no-op: `turnDone` is already closed.
	s.joinTurn()

	s.finishArchive(sessionID, archived, s.bootstrap.ArchiveSession(sessionID, archived))
}

// finishArchive answers an archive: a refusal with the reason, or the refreshed list
// and a notice saying which way it went. Both routes end here so the front end sees
// one answer whichever way the flag was written.
func (s *Server) finishArchive(sessionID string, archived bool, err error) {
	if err != nil {
		s.notice("warn", "session", i18n.T("channels.session.archive_failed",
			"name", sessionID, "problem", err.Error()))
		return
	}

	s.sendSessions()
	if archived {
		s.notice("info", "session", i18n.T("channels.session.archived", "name", sessionID))
	} else {
		s.notice("info", "session", i18n.T("channels.session.unarchived", "name", sessionID))
	}
}

// SessionMetaEditor is the mounted runtime's own way to edit its session's
// metadata. It is an optional interface, asserted inline, because only a runtime
// that holds a live session can answer it; a stub without one falls back to the
// stored-file hook.
//
// It exists because the two obvious routes are both wrong for the mounted session.
// Editing the file (`Bootstrap.EditSession`) loses to the runtime's in-memory copy at
// its next checkpoint. Joining the turn first, the way `archiveSession` does, would
// make "star the conversation I am working in" wait for the turn to end — which is
// the one moment a person wants the star, and a long turn is minutes.
type SessionMetaEditor interface {
	EditSessionMeta(edit func(metadata map[string]any)) error
}

// sessionIDArg reads `session_id` the way every session command does: absent or
// empty is refused with a reason, a non-string is refused too, and nothing is
// guessed. failKey is the i18n key of the command's own failure notice.
func (s *Server) sessionIDArg(message map[string]any, failKey string) (string, bool) {
	sessionID := ""
	if raw, present := message["session_id"]; present && raw != nil {
		text, ok := raw.(string)
		if !ok {
			s.notice("warn", "session", i18n.T("channels.session.needs_string"))
			return "", false
		}
		sessionID = text
	}
	if sessionID == "" {
		s.notice("warn", "session", i18n.T(failKey, "name", sessionID, "problem", "no session id was given"))
		return "", false
	}
	return sessionID, true
}

// editSessionMetadata applies one metadata edit to the named session and re-sends
// the list.
//
// **Mounted or not decides the route, not the caller.** The mounted session is
// edited through the runtime (memory first, then one `meta` record appended
// immediately, with no turn join); any other id is edited on its file. The two
// cannot be confused because a session is mounted by exactly one runtime in this
// process, and a session mounted by *another* process is the front end's to route
// (the desktop sends the message down that process's own connection).
//
// There is no success notice. A star appears on the row and a new title replaces the
// old one in place; a sentence under that would say what the screen already shows.
// A failure always says so, and changes nothing.
func (s *Server) editSessionMetadata(sessionID, failKey string, edit func(metadata map[string]any)) {
	var err error
	current := s.current()
	if editor, ok := current.(SessionMetaEditor); ok && current.SessionID() == sessionID {
		err = editor.EditSessionMeta(edit)
	} else if s.bootstrap.EditSession == nil {
		// Fail-closed, like a nil archiver: refuse rather than guess at one.
		err = errNoSessionEditor
	} else {
		err = s.bootstrap.EditSession(sessionID, edit)
	}
	if err != nil {
		s.notice("warn", "session", i18n.T(failKey, "name", sessionID, "problem", err.Error()))
		return
	}
	s.sendSessions()
}

var errNoSessionEditor = errorString("this runtime cannot edit sessions")

// errorString is a constant-able error: the message is the whole identity.
type errorString string

func (e errorString) Error() string { return string(e) }

// starSession sets or clears one session's star. `starred` is an absolute state,
// like `archived`: a resend is idempotent, and a missing or non-boolean value is
// refused rather than read as either direction.
func (s *Server) starSession(message map[string]any) {
	sessionID, ok := s.sessionIDArg(message, "channels.session.star_failed")
	if !ok {
		return
	}
	starred, ok := Bool(message, "starred")
	if !ok {
		s.notice("warn", "session", i18n.T("channels.session.star_failed",
			"name", sessionID, "problem", "starred must be a boolean"))
		return
	}
	now := float64(time.Now().Unix())
	s.editSessionMetadata(sessionID, "channels.session.star_failed", func(metadata map[string]any) {
		state.SetStarred(metadata, starred, now)
	})
}

// renameSession sets or clears one session's title. An empty `title` clears it,
// which is the way back to the generated preview; the text is normalised by the
// state package (folded whitespace, capped), so every front end gets the same
// stored value whatever it sent. A missing or non-string `title` is refused: "no
// title key" must not be read as "clear it".
func (s *Server) renameSession(message map[string]any) {
	sessionID, ok := s.sessionIDArg(message, "channels.session.rename_failed")
	if !ok {
		return
	}
	title, ok := String(message, "title")
	if !ok {
		s.notice("warn", "session", i18n.T("channels.session.rename_failed",
			"name", sessionID, "problem", "title must be a string"))
		return
	}
	s.editSessionMetadata(sessionID, "channels.session.rename_failed", func(metadata map[string]any) {
		state.SetTitle(metadata, title)
	})
}
