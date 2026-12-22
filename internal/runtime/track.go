package runtime

import (
	"sync"
	"time"

	"github.com/Lanxiaoxi/tudouni-aigo/internal/i18n"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/paths"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/state"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/track"
)

// The Track binding, runtime side (protocol 24; docs/design/track-contract.md).
//
// The runtime remembers one fact per session, "I belong to Track X" (session
// metadata, beside the goal and the ticket), and on every request reads that
// Track's directory and renders it into the payload tail. It never caches the
// Track's content as session state: the directory is the source of truth and
// another session, the desktop or a person with an editor may have changed it
// since the last request.

// trackRef reads the session's reference under the metadata lock.
func (r *Runtime) trackRef() (state.TrackRef, bool) {
	var ref state.TrackRef
	var ok bool
	if r.SessionValue == nil {
		return ref, false
	}
	r.meta().Read(func(metadata map[string]any) { ref, ok = state.LoadTrackRef(metadata) })
	return ref, ok
}

// trackNote is the Track section of the payload tail, or "".
//
// It runs on every model step, so its three side effects are all idempotent: a
// notice is sent once per cause (see noteTrackProblem), and a stale reference is
// cleared once because clearing it is what makes the next call return "".
func (r *Runtime) trackNote() string {
	if r.Tracks == nil {
		return ""
	}
	ref, ok := r.trackRef()
	if !ok {
		return ""
	}
	rendered := r.Tracks.RenderFor(ref.ID, r.SessionIDValue)
	switch rendered.State {
	case track.RenderMissing:
		r.dropMissingTrack(ref.ID)
	case track.RenderBroken:
		// The reference is **kept**: a record that is corrupt right now may be
		// fixed by the person in a minute, and clearing the binding would cost
		// every member session its membership for a typo.
		r.noteTrackProblem("broken:"+rendered.Problem,
			i18n.T("notice.track.broken", "id", ref.ID, "problem", rendered.Problem))
	case track.RenderArchived:
		r.resetTrackProblem()
	default:
		if rendered.Over {
			r.noteTrackProblem("over:"+rendered.OverKey,
				i18n.T("notice.track.over", "title", rendered.Track.Title, "reason", rendered.OverNotice))
		} else {
			r.resetTrackProblem()
		}
	}
	return rendered.Text
}

// dropMissingTrack clears a reference whose Track directory is gone (deleted by
// this or another process) and says so once.
//
// The comparison happens under the metadata lock: a bind that arrived between the
// render and this write must not be undone.
func (r *Runtime) dropMissingTrack(id string) {
	cleared := false
	r.meta().Write(func(metadata map[string]any) {
		if current, ok := state.LoadTrackRef(metadata); ok && current.ID == id {
			cleared = state.ClearTrackRef(metadata)
		}
	})
	if !cleared {
		return
	}
	r.resetTrackProblem()
	// Metadata only, never the messages: this runs while a request is being
	// built, and `Save` is for the agent's own step boundary (see
	// EditSessionMeta).
	if r.Store != nil {
		if err := r.Store.SaveMetadata(r.SessionValue); err != nil {
			warn("%s", i18n.T("save.failed", "what", "saving the session", "problem", err.Error()))
		}
	}
	r.sendTrackNotice(i18n.T("notice.track.missing", "id", id))
}

// noteTrackProblem sends a notice unless it repeats the previous one.
//
// The tail is rebuilt on every model step, so without this a Track that stays
// over its limit would announce itself on every step of every turn. The cause is
// the key: a different limit tripping, or a different file, says something new.
func (r *Runtime) noteTrackProblem(key, text string) {
	r.trackMu.Lock()
	same := r.trackNoticeKey == key
	r.trackNoticeKey = key
	r.trackMu.Unlock()
	if !same {
		r.sendTrackNotice(text)
	}
}

// resetTrackProblem forgets the last cause, so the same cause returning after the
// Track was healthy in between is announced again: it is new information.
func (r *Runtime) resetTrackProblem() {
	r.trackMu.Lock()
	r.trackNoticeKey = ""
	r.trackMu.Unlock()
}

// sendTrackNotice delivers `notice(level=warn, code=track)`.
//
// It is queued and drained when the turn ends, the route the hook layer's lines
// take (protocol.Server.finishTurn): the tail is built in the middle of a request,
// where nothing may write to the front end, and a line about a turn reads best
// after the answer it is about.
func (r *Runtime) sendTrackNotice(text string) {
	r.queueHookNotice(notice("warn", "track", text))
}

// trackBrief is `{id, title, status}` read from the disk right now.
//
// `missing` is the contract's word for a Track whose directory is gone. A record
// that exists but cannot be read is `broken`: a distinct word, because the front
// end must not offer to drop a binding that is only waiting for a repair.
func (r *Runtime) trackBrief(id string) map[string]any {
	if r.Tracks == nil {
		return track.Brief(id, "", track.StateMissing)
	}
	record, err := r.Tracks.Store().Load(id)
	if err == nil {
		return track.Brief(id, record.Title, string(record.Status))
	}
	if track.ErrorOf(err).Code == track.CodeBroken {
		return track.Brief(id, "", track.StateBroken)
	}
	return track.Brief(id, "", track.StateMissing)
}

// trackInit is `init.track`: the reference with its current status, or nil. The
// key is always present so a front end has one case to read.
func (r *Runtime) trackInit() any {
	ref, ok := r.trackRef()
	if !ok {
		return nil
	}
	return r.trackBrief(ref.ID)
}

// --- protocol.TrackService ---------------------------------------------------

// trackBody is the part of every `ui(track)` that does not depend on the verb:
// the list, and the three slots the verb fills in.
func (r *Runtime) trackBody() map[string]any {
	body := map[string]any{"tracks": []any{}, "detail": nil, "changed": nil, "error": nil}
	if r.Tracks == nil {
		body["error"] = (&track.Error{Code: track.CodeIO, Message: "Tracks are not available in this session"}).Wire()
		return body
	}
	rows, err := r.Tracks.Store().Summaries()
	if err != nil {
		body["error"] = track.ErrorOf(err).Wire()
		return body
	}
	list := make([]any, 0, len(rows))
	for _, row := range rows {
		list = append(list, row.Wire())
	}
	body["tracks"] = list
	return body
}

// trackDetail is TrackDetail for one id.
//
// A broken record answers with the summary row and its reason rather than an
// error: it is the detail view's job to say what is wrong.
func (r *Runtime) trackDetail(id string) (map[string]any, error) {
	inspection, err := r.Tracks.Inspect(id)
	if err != nil {
		if typed := track.ErrorOf(err); typed.Code == track.CodeBroken {
			return track.BrokenWire(id, typed.Message), nil
		}
		return nil, err
	}
	// The detail is drawn as this session sees it: its own summary row is a
	// member's, and `injection_text` is what its own requests carry.
	return r.Tracks.DetailWire(inspection, r.SessionIDValue), nil
}

// TrackList implements protocol.TrackService.
func (r *Runtime) TrackList(trackID string) map[string]any {
	body := r.trackBody()
	if trackID == "" || body["error"] != nil {
		return body
	}
	detail, err := r.trackDetail(trackID)
	if err != nil {
		body["error"] = track.ErrorOf(err).Wire()
		return body
	}
	body["detail"] = detail
	return body
}

// TrackAction implements protocol.TrackService.
//
// The list in the answer is read **after** the verb, so the front end redraws from
// one message that already reflects the change.
func (r *Runtime) TrackAction(action, trackID, title string) map[string]any {
	changedID, err := r.runTrackAction(track.Action(action), trackID, title)
	body := r.trackBody()
	if err != nil {
		body["error"] = track.ErrorOf(err).Wire()
		return body
	}
	body["changed"] = map[string]any{"track_id": changedID, "action": action}
	if track.Action(action) != track.ActionDelete {
		// The verb has already happened. A detail that cannot be read afterwards
		// (the directory moved, a file is locked) is left null rather than
		// reported as `error`: a front end reads `error` as "it did not happen",
		// and a person told that retries a create and gets two Tracks.
		if detail, detailErr := r.trackDetail(changedID); detailErr == nil {
			body["detail"] = detail
		}
	}
	return body
}

// TrackRef implements protocol.TrackRefService (protocol 28): add or drop one
// workspace file the Track lists by path. The answer has TrackAction's shape,
// with the path in `changed` so the front end knows which row it was about.
func (r *Runtime) TrackRef(action, trackID, path string) map[string]any {
	err := r.runTrackRef(track.Action(action), trackID, path)
	body := r.trackBody()
	if err != nil {
		body["error"] = track.ErrorOf(err).Wire()
		return body
	}
	body["changed"] = map[string]any{"track_id": trackID, "action": action, "path": path}
	if detail, detailErr := r.trackDetail(trackID); detailErr == nil {
		body["detail"] = detail
	}
	return body
}

func (r *Runtime) runTrackRef(action track.Action, id, path string) error {
	if r.Tracks == nil {
		return &track.Error{Code: track.CodeIO, Message: "Tracks are not available in this session"}
	}
	if id == "" {
		return &track.Error{Code: track.CodeBadRequest, Message: string(action) + " needs a track_id"}
	}
	store := r.Tracks.Store()
	switch action {
	case track.ActionAddRef:
		return store.AddRef(id, path, time.Now())
	case track.ActionRemoveRef:
		return store.RemoveRef(id, path)
	default:
		return &track.Error{Code: track.CodeUnknownAction, Message: "not a reference action"}
	}
}

func (r *Runtime) runTrackAction(action track.Action, id, title string) (string, error) {
	if r.Tracks == nil {
		return "", &track.Error{Code: track.CodeIO, Message: "Tracks are not available in this session"}
	}
	store := r.Tracks.Store()
	now := time.Now()
	needID := func() error {
		if id == "" {
			return &track.Error{Code: track.CodeBadRequest, Message: string(action) + " needs a track_id"}
		}
		return nil
	}
	switch action {
	case track.ActionCreate:
		created, err := store.Create(title, now)
		if err != nil {
			return "", err
		}
		return created.ID, nil
	case track.ActionRename:
		if err := needID(); err != nil {
			return "", err
		}
		if _, err := store.Rename(id, title, now); err != nil {
			return "", err
		}
		return id, nil
	case track.ActionPause, track.ActionResume, track.ActionArchive, track.ActionReopen:
		if err := needID(); err != nil {
			return "", err
		}
		if _, err := store.Apply(id, action, now); err != nil {
			return "", err
		}
		return id, nil
	case track.ActionDelete:
		if err := needID(); err != nil {
			return "", err
		}
		if err := store.Delete(id, now); err != nil {
			return "", err
		}
		return id, nil
	case track.ActionEnableHistory, track.ActionDisableHistory:
		if err := needID(); err != nil {
			return "", err
		}
		if _, err := store.SetHistory(id, action == track.ActionEnableHistory, now); err != nil {
			return "", err
		}
		return id, nil
	case track.ActionSummarizeSession:
		// Asynchronous, so it never reaches this synchronous path: the protocol
		// layer routes it to SummarizeSession.
		return "", &track.Error{Code: track.CodeBadRequest, Message: "summarize_session is answered asynchronously"}
	default:
		return "", &track.Error{Code: track.CodeUnknownAction,
			Message: "unknown Track action; expected one of the documented verbs"}
	}
}

// TrackBind implements protocol.TrackService. `unbind` moves the session out of
// its Track; otherwise it joins `trackID`.
//
// Joining is refused for a Track that does not exist, is broken or is archived: a
// session bound to one of those would be told "no context" every request. Paused
// is allowed, by design (a paused Track only changes the *default* for new
// sessions).
//
// The answer always carries the `bound` key, failures included (null beside
// `error`): the key is what tells a front end this message answers a bind, so a
// refusal without it would read as an unrelated list.
//
// The edit is saved with SaveMetadata, never a checkpoint: a bind may arrive in
// the middle of a turn, and a checkpoint would also write the messages, among them
// an assistant `tool_calls` whose results are not in yet (see EditSessionMeta).
func (r *Runtime) TrackBind(trackID string, unbind bool) map[string]any {
	body := r.trackBody()
	body["bound"] = nil
	if r.SessionValue == nil {
		body["error"] = (&track.Error{Code: track.CodeBadRequest, Message: "no session is mounted"}).Wire()
		return body
	}
	if unbind {
		changed := false
		r.meta().Write(func(metadata map[string]any) { changed = state.ClearTrackRef(metadata) })
		if changed {
			r.resetTrackProblem()
			r.saveTrackRef()
		}
		return body
	}
	if r.Tracks == nil {
		body["error"] = (&track.Error{Code: track.CodeIO, Message: "Tracks are not available in this session"}).Wire()
		return body
	}
	record, err := r.Tracks.Store().Load(trackID)
	if err != nil {
		body["error"] = track.ErrorOf(err).Wire()
		return body
	}
	if record.Status == track.StatusArchived {
		body["error"] = (&track.Error{Code: track.CodeBadState,
			Message: "an archived Track cannot take new sessions; reopen it first"}).Wire()
		return body
	}
	changed := false
	r.meta().Write(func(metadata map[string]any) {
		changed = state.SetTrackRef(metadata, trackID, time.Now().UnixMilli())
	})
	if changed {
		r.resetTrackProblem()
		r.saveTrackRef()
	}
	body["bound"] = track.Brief(record.ID, record.Title, string(record.Status))
	return body
}

// saveTrackRef writes the metadata record and nothing else. A session with no file
// yet keeps the edit in memory until its first save, which is SaveMetadata's rule.
func (r *Runtime) saveTrackRef() {
	if r.Store == nil {
		return
	}
	if err := r.Store.SaveMetadata(r.SessionValue); err != nil {
		warn("%s", i18n.T("save.failed", "what", "saving the session", "problem", err.Error()))
	}
}

// --- --track at start-up -----------------------------------------------------

// TrackLaunch is `--track`, carried from the command line to the first runtime
// this process opens.
//
// It is one-shot because "only a new session" is a property of the launch, not of
// the process: a later `session_switch` to another new session must not inherit
// the flag, or the same command line would put every new session of a long-running
// window into one Track.
type TrackLaunch struct {
	mu      sync.Mutex
	id      string
	session string
	taken   bool
}

// NewTrackLaunch records the flags. `sessionFlag` is `--session`, which makes the
// launch a resume-or-name rather than a new session.
func NewTrackLaunch(id, sessionFlag string) *TrackLaunch {
	return &TrackLaunch{id: id, session: sessionFlag}
}

// Take hands the launch out once. The second and later calls answer ok=false.
func (l *TrackLaunch) Take() (id, sessionFlag string, ok bool) {
	if l == nil {
		return "", "", false
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.taken || l.id == "" {
		return "", "", false
	}
	l.taken = true
	return l.id, l.session, true
}

// ApplyTrackLaunch joins a **new** session to `id` before its first request and
// returns the notices for whatever was not honoured.
//
// The session is bound while it is still in memory, so the first request already
// carries the Track; it reaches disk with the session's first save.
func ApplyTrackLaunch(session *state.Session, resumed bool, id, sessionFlag string) []map[string]any {
	if id == "" || session == nil {
		return nil
	}
	refuse := func(text string) []map[string]any {
		return []map[string]any{notice("warn", "track", text)}
	}
	if sessionFlag != "" {
		return refuse(i18n.T("notice.track.launch_with_session"))
	}
	if resumed {
		return refuse(i18n.T("notice.track.launch_resumed"))
	}
	record, err := track.NewStore(paths.WorkspaceDir()).Load(id)
	if err != nil {
		return refuse(i18n.T("notice.track.launch_refused", "id", id, "problem", track.ErrorOf(err).Message))
	}
	if record.Status == track.StatusArchived {
		return refuse(i18n.T("notice.track.launch_refused", "id", id,
			"problem", "the Track is archived; reopen it first"))
	}
	session.Meta().Write(func(metadata map[string]any) {
		state.SetTrackRef(metadata, record.ID, time.Now().UnixMilli())
	})
	return nil
}

// DrainOpeningNotices implements protocol.OpeningNoticer: the sentences about how
// this session was started, handed over once, right after `init`.
func (r *Runtime) DrainOpeningNotices() []map[string]any {
	r.openingMu.Lock()
	defer r.openingMu.Unlock()
	pending := r.openingNotices
	r.openingNotices = nil
	return pending
}
