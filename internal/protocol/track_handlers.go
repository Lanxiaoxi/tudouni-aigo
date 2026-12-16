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
func (s *Server) handleTrack(message map[string]any) {
	runtime := s.current()
	if runtime == nil {
		s.notice("warn", "track", i18n.T("channels.track.no_session"))
		return
	}
	service, ok := runtime.(TrackService)
	if !ok {
		s.notice("warn", "track", i18n.T("channels.track.unsupported"))
		return
	}
	kind, _ := String(message, "t")
	var body map[string]any

	switch kind {
	case InTrackList:
		id, problem := optionalString(message, "track_id")
		if problem != "" {
			s.notice("warn", "track", i18n.T("channels.track.needs_string", "field", problem))
			return
		}
		body = service.TrackList(id)

	case InTrackAction:
		action, present := String(message, "action")
		if !present || action == "" {
			s.notice("warn", "track", i18n.T("channels.track.needs_action"))
			return
		}
		id, problem := optionalString(message, "track_id")
		if problem == "" {
			var title string
			if title, problem = optionalString(message, "title"); problem == "" {
				body = service.TrackAction(action, id, title)
			}
		}
		if problem != "" {
			s.notice("warn", "track", i18n.T("channels.track.needs_string", "field", problem))
			return
		}

	case InTrackBind:
		raw, present := message["track"]
		if !present {
			s.notice("warn", "track", i18n.T("channels.track.bind_missing"))
			return
		}
		if raw == nil {
			body = service.TrackBind("", true)
			break
		}
		id, isString := raw.(string)
		if !isString || id == "" {
			s.notice("warn", "track", i18n.T("channels.track.bind_needs_id"))
			return
		}
		body = service.TrackBind(id, false)

	default:
		return
	}

	envelope := map[string]any{"v": VERSION, "t": OutUI, "kind": UITrack}
	for key, value := range body {
		envelope[key] = value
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
