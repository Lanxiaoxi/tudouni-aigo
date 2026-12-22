package protocol

import (
	"github.com/Lanxiaoxi/tudouni-aigo/internal/i18n"
)

// Tracks, as this layer sees them (protocol 24).
//
// The shape is the memory and code-index handlers': an absent session and an
// unsupported runtime are two different sentences, and the answer to every verb is
// one `ui(track)` carrying the whole list, so the front end redraws from one
// message instead of patching its own copy. The difference is where a refusal
// goes: **inside** the body as `error`, because a Track verb that fails (a bad
// transition, a locked directory) is an ordinary answer that comes with the list
// it was judged against.
//
// The one exception is a message that is malformed before the runtime can be asked
// anything (a `track_bind` with no `track` key): that is a notice, like
// `ticket_bind`, because there is no list to attach it to and no verb to blame.

// handleTrack answers `track_list`, `track_action` and `track_bind`.
//
// None of them waits for a running turn. The Track directory is read fresh on
// every request and the session's own reference is written under the metadata
// lock, so the worst a mid-turn bind does is take effect from the next request.
//
// Every answer, the notices included, echoes the request's `request_id` when it
// carried one. The answers share one kind and arrive on a connection that may have
// several Track requests in flight (a create, a focus refresh, a bind), and without
// the echo a front end can only guess which request a refusal is about.
func (s *Server) handleTrack(message map[string]any) {
	requestID, _ := message["request_id"].(string)
	notice := func(text string) {
		payload := map[string]any{"v": VERSION, "t": OutNotice, "level": "warn", "code": "track", "text": text}
		if requestID != "" {
			payload["request_id"] = requestID
		}
		s.Send(payload)
	}
	runtime := s.current()
	if runtime == nil {
		notice(i18n.T("channels.track.no_session"))
		return
	}
	service, ok := runtime.(TrackService)
	if !ok {
		notice(i18n.T("channels.track.unsupported"))
		return
	}
	kind, _ := String(message, "t")
	var body map[string]any

	switch kind {
	case InTrackList:
		id, problem := optionalString(message, "track_id")
		if problem != "" {
			notice(i18n.T("channels.track.needs_string", "field", problem))
			return
		}
		body = service.TrackList(id)

	case InTrackAction:
		action, present := String(message, "action")
		if !present || action == "" {
			notice(i18n.T("channels.track.needs_action"))
			return
		}
		id, problem := optionalString(message, "track_id")
		if problem == "" && action == actionSummarizeSession {
			var sessionID string
			if sessionID, problem = optionalString(message, "session_id"); problem == "" {
				force, isBool := message["force"].(bool)
				if raw, present := message["force"]; present && raw != nil && !isBool {
					problem = "force"
				} else {
					summarizer, supported := runtime.(TrackSummarizer)
					if !supported {
						body = service.TrackAction(action, id, "")
						break
					}
					send := func(answer map[string]any) { s.sendTrack(answer, requestID) }
					if immediate := summarizer.SummarizeSession(id, sessionID, force, send); immediate != nil {
						body = immediate
						break
					}
					// The answer arrives later, through `send`.
					return
				}
			}
		} else if problem == "" && (action == actionAddRef || action == actionRemoveRef) {
			var path string
			if path, problem = optionalString(message, "path"); problem == "" {
				refs, supported := runtime.(TrackRefService)
				if !supported {
					// What a runtime below 28 says: unknown_action.
					body = service.TrackAction(action, id, "")
				} else {
					body = refs.TrackRef(action, id, path)
				}
			}
		} else if problem == "" {
			var title string
			if title, problem = optionalString(message, "title"); problem == "" {
				body = service.TrackAction(action, id, title)
			}
		}
		if problem != "" {
			notice(i18n.T("channels.track.needs_string", "field", problem))
			return
		}

	case InTrackBind:
		raw, present := message["track"]
		if !present {
			notice(i18n.T("channels.track.bind_missing"))
			return
		}
		if raw == nil {
			body = service.TrackBind("", true)
			break
		}
		id, isString := raw.(string)
		if !isString || id == "" {
			notice(i18n.T("channels.track.bind_needs_id"))
			return
		}
		body = service.TrackBind(id, false)

	default:
		return
	}

	s.sendTrack(body, requestID)
}

// actionSummarizeSession is the one asynchronous Track verb (protocol 27).
const actionSummarizeSession = "summarize_session"

// The reference verbs (protocol 28) carry a workspace-relative `path`.
const (
	actionAddRef    = "add_ref"
	actionRemoveRef = "remove_ref"
)

// sendTrack wraps a Track body in its `ui(track)` envelope, echoing request_id.
func (s *Server) sendTrack(body map[string]any, requestID string) {
	envelope := map[string]any{"v": VERSION, "t": OutUI, "kind": UITrack}
	for key, value := range body {
		envelope[key] = value
	}
	if requestID != "" {
		envelope["request_id"] = requestID
	}
	s.Send(envelope)
}

// optionalString reads a string field that may be absent or null (both read as "").
// The second return is the field's name when it is present and not a string.
func optionalString(message map[string]any, key string) (string, string) {
	raw, present := message[key]
	if !present || raw == nil {
		return "", ""
	}
	text, ok := raw.(string)
	if !ok {
		return "", key
	}
	return text, ""
}
