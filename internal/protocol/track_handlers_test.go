package protocol

import (
	"strings"
	"testing"
)

// trackStub is a runtime with the Track capability.
type trackStub struct {
	stubRuntime

	lists   []string
	actions [][3]string
	binds   []string
	unbinds int
}

func (s *trackStub) TrackList(id string) map[string]any {
	s.lists = append(s.lists, id)
	return map[string]any{"tracks": []any{}, "detail": nil, "changed": nil, "error": nil}
}

func (s *trackStub) TrackAction(action, id, title string) map[string]any {
	s.actions = append(s.actions, [3]string{action, id, title})
	return map[string]any{"tracks": []any{}, "detail": nil,
		"changed": map[string]any{"track_id": id, "action": action}, "error": nil}
}

func (s *trackStub) TrackBind(id string, unbind bool) map[string]any {
	if unbind {
		s.unbinds++
		return map[string]any{"tracks": []any{}, "detail": nil, "changed": nil, "error": nil, "bound": nil}
	}
	s.binds = append(s.binds, id)
	return map[string]any{"tracks": []any{}, "detail": nil, "changed": nil, "error": nil,
		"bound": map[string]any{"id": id, "title": "t", "status": "active"}}
}

// summarizerStub adds the asynchronous verb (protocol 27).
type summarizerStub struct {
	trackStub
	calls    [][3]any
	refuse   bool
	answered chan struct{}
}

func (s *summarizerStub) SummarizeSession(trackID, sessionID string, force bool, answer func(map[string]any)) map[string]any {
	s.calls = append(s.calls, [3]any{trackID, sessionID, force})
	if s.refuse {
		return map[string]any{"tracks": []any{}, "detail": nil, "changed": nil,
			"error": map[string]any{"code": "busy", "message": "x"}}
	}
	go func() {
		answer(map[string]any{"tracks": []any{}, "detail": nil, "error": nil,
			"changed": map[string]any{"track_id": trackID, "action": "summarize_session", "session_id": sessionID}})
		close(s.answered)
	}()
	return nil
}

func TestSummarizeSessionAnswersLaterWithTheRequestID(t *testing.T) {
	runtime := &summarizerStub{answered: make(chan struct{})}
	output := &safeBuffer{}
	server := NewServer(OpenStreams(strings.NewReader(""), output), Bootstrap{})
	server.Attach(runtime)
	server.Dispatch(map[string]any{"v": VERSION, "t": InTrackAction, "action": "summarize_session",
		"track_id": "tr-aaaa-bbbbbb", "session_id": "s1", "force": true, "request_id": "r-9"})
	<-runtime.answered
	message := onlyMessage(t, output.String())
	if kind, _ := String(message, "kind"); kind != UITrack || message["request_id"] != "r-9" {
		t.Fatalf("got %v", message)
	}
	if len(runtime.calls) != 1 || runtime.calls[0] != [3]any{"tr-aaaa-bbbbbb", "s1", true} {
		t.Errorf("calls = %v", runtime.calls)
	}
	if len(runtime.actions) != 0 {
		t.Errorf("summarize went through TrackAction: %v", runtime.actions)
	}
}

func TestSummarizeSessionRefusalIsImmediateAndForceMustBeABool(t *testing.T) {
	runtime := &summarizerStub{refuse: true}
	message := onlyMessage(t, driveServer(t, runtime, map[string]any{"v": VERSION, "t": InTrackAction,
		"action": "summarize_session", "track_id": "tr-aaaa-bbbbbb", "session_id": "s1", "request_id": "r-1"}))
	if errorWire, _ := message["error"].(map[string]any); errorWire["code"] != "busy" || message["request_id"] != "r-1" {
		t.Fatalf("got %v", message)
	}
	bad := onlyMessage(t, driveServer(t, &summarizerStub{}, map[string]any{"v": VERSION, "t": InTrackAction,
		"action": "summarize_session", "track_id": "tr-aaaa-bbbbbb", "session_id": "s1", "force": "yes"}))
	assertNotice(t, bad, "track")
}

// A runtime without the capability answers through TrackAction, which says
// unknown_action: what a runtime below 27 says.
func TestSummarizeSessionWithoutTheCapabilityFallsThrough(t *testing.T) {
	runtime := &trackStub{}
	onlyMessage(t, driveServer(t, runtime, map[string]any{"v": VERSION, "t": InTrackAction,
		"action": "summarize_session", "track_id": "tr-aaaa-bbbbbb", "session_id": "s1"}))
	if len(runtime.actions) != 1 || runtime.actions[0][0] != "summarize_session" {
		t.Fatalf("actions = %v", runtime.actions)
	}
}

// refStub adds the reference verbs (protocol 28).
type refStub struct {
	trackStub
	refs [][3]string
}

func (s *refStub) TrackRef(action, id, path string) map[string]any {
	s.refs = append(s.refs, [3]string{action, id, path})
	return map[string]any{"tracks": []any{}, "detail": nil, "error": nil,
		"changed": map[string]any{"track_id": id, "action": action, "path": path}}
}

func TestRefActionsCarryThePathAndFallThroughWithoutTheCapability(t *testing.T) {
	runtime := &refStub{}
	message := onlyMessage(t, driveServer(t, runtime, map[string]any{"v": VERSION, "t": InTrackAction,
		"action": "add_ref", "track_id": "tr-aaaa-bbbbbb", "path": "docs/a.md", "request_id": "r-2"}))
	if message["request_id"] != "r-2" || len(runtime.refs) != 1 || runtime.refs[0] != [3]string{"add_ref", "tr-aaaa-bbbbbb", "docs/a.md"} {
		t.Fatalf("refs = %v, message = %v", runtime.refs, message)
	}
	if len(runtime.actions) != 0 {
		t.Errorf("add_ref went through TrackAction: %v", runtime.actions)
	}
	bad := onlyMessage(t, driveServer(t, &refStub{}, map[string]any{"v": VERSION, "t": InTrackAction,
		"action": "remove_ref", "track_id": "tr-aaaa-bbbbbb", "path": 7}))
	assertNotice(t, bad, "track")

	old := &trackStub{}
	onlyMessage(t, driveServer(t, old, map[string]any{"v": VERSION, "t": InTrackAction,
		"action": "add_ref", "track_id": "tr-aaaa-bbbbbb", "path": "docs/a.md"}))
	if len(old.actions) != 1 || old.actions[0][0] != "add_ref" {
		t.Fatalf("actions = %v", old.actions)
	}
}

func assertNotice(t *testing.T, message map[string]any, code string) {
	t.Helper()
	if TypeOf(message) != OutNotice {
		t.Fatalf("got %v, want a notice", message)
	}
	if level, _ := String(message, "level"); level != "warn" {
		t.Errorf("level = %q", level)
	}
	if got, _ := String(message, "code"); got != code {
		t.Errorf("code = %q, want %q", got, code)
	}
}

// An absent key is not an unbind: guessing that would silently strip a session of
// its topic context.
func TestTrackBindWithoutTheKeyIsRefused(t *testing.T) {
	runtime := &trackStub{}
	message := onlyMessage(t, driveServer(t, runtime, map[string]any{"v": VERSION, "t": InTrackBind}))
	assertNotice(t, message, "track")
	if len(runtime.binds) != 0 || runtime.unbinds != 0 {
		t.Errorf("the runtime was called for a malformed bind: %v / %d", runtime.binds, runtime.unbinds)
	}
}

func TestTrackBindRefusesNonStringAndEmptyIDs(t *testing.T) {
	for name, value := range map[string]any{"number": 7, "object": map[string]any{}, "empty": ""} {
		runtime := &trackStub{}
		message := onlyMessage(t, driveServer(t, runtime, map[string]any{"v": VERSION, "t": InTrackBind, "track": value}))
		assertNotice(t, message, "track")
		if len(runtime.binds) != 0 || runtime.unbinds != 0 {
			t.Errorf("%s: the runtime was called", name)
		}
	}
}

func TestTrackBindAnswersWithUITrackAndBound(t *testing.T) {
	runtime := &trackStub{}
	message := onlyMessage(t, driveServer(t, runtime, map[string]any{"v": VERSION, "t": InTrackBind, "track": "tr-aaaa-bbbbbb"}))
	if TypeOf(message) != OutUI {
		t.Fatalf("got %v", message)
	}
	if kind, _ := String(message, "kind"); kind != UITrack {
		t.Errorf("kind = %q", kind)
	}
	if bound, _ := message["bound"].(map[string]any); bound["id"] != "tr-aaaa-bbbbbb" {
		t.Errorf("bound = %v", message["bound"])
	}
	if len(runtime.binds) != 1 {
		t.Errorf("binds = %v", runtime.binds)
	}
}

func TestTrackBindNullUnbindsAndTheBoundKeyIsPresent(t *testing.T) {
	runtime := &trackStub{}
	message := onlyMessage(t, driveServer(t, runtime, map[string]any{"v": VERSION, "t": InTrackBind, "track": nil}))
	if runtime.unbinds != 1 {
		t.Fatalf("unbinds = %d", runtime.unbinds)
	}
	if value, present := message["bound"]; !present || value != nil {
		t.Errorf("bound = %v (present %v); an unbind answers with an explicit null", value, present)
	}
}

func TestTrackActionPassesItsArgumentsAndNeedsAnAction(t *testing.T) {
	runtime := &trackStub{}
	message := onlyMessage(t, driveServer(t, runtime, map[string]any{
		"v": VERSION, "t": InTrackAction, "action": "rename", "track_id": "tr-aaaa-bbbbbb", "title": "新名字",
	}))
	if kind, _ := String(message, "kind"); kind != UITrack {
		t.Fatalf("got %v", message)
	}
	if len(runtime.actions) != 1 || runtime.actions[0] != [3]string{"rename", "tr-aaaa-bbbbbb", "新名字"} {
		t.Errorf("actions = %v", runtime.actions)
	}

	runtime = &trackStub{}
	assertNotice(t, onlyMessage(t, driveServer(t, runtime, map[string]any{"v": VERSION, "t": InTrackAction})), "track")
	assertNotice(t, onlyMessage(t, driveServer(t, runtime, map[string]any{
		"v": VERSION, "t": InTrackAction, "action": "create", "title": 5,
	})), "track")
	if len(runtime.actions) != 0 {
		t.Errorf("the runtime was called for a malformed action: %v", runtime.actions)
	}
}

func TestTrackListPassesAnOptionalID(t *testing.T) {
	runtime := &trackStub{}
	driveServer(t, runtime, map[string]any{"v": VERSION, "t": InTrackList})
	driveServer(t, runtime, map[string]any{"v": VERSION, "t": InTrackList, "track_id": "tr-aaaa-bbbbbb"})
	driveServer(t, runtime, map[string]any{"v": VERSION, "t": InTrackList, "track_id": nil})
	if len(runtime.lists) != 3 || runtime.lists[0] != "" || runtime.lists[1] != "tr-aaaa-bbbbbb" || runtime.lists[2] != "" {
		t.Errorf("lists = %q", runtime.lists)
	}
}

func TestTrackMessagesToARuntimeWithoutTracksAreAnswered(t *testing.T) {
	for _, kind := range []string{InTrackList, InTrackAction, InTrackBind} {
		message := onlyMessage(t, driveServer(t, &stubRuntime{}, map[string]any{
			"v": VERSION, "t": kind, "action": "create", "track": nil,
		}))
		assertNotice(t, message, "track")
	}
}

func TestTrackMessagesNeedASession(t *testing.T) {
	output := &safeBuffer{}
	server := NewServer(OpenStreams(strings.NewReader(""), output), Bootstrap{})
	server.Dispatch(map[string]any{"v": VERSION, "t": InTrackList})
	assertNotice(t, onlyMessage(t, output.String()), "track")
}

func TestRequiredKeysForTheTrackMessages(t *testing.T) {
	if keys := RequiredKeys[InTrackBind]; len(keys) != 3 || keys[2] != "track" {
		t.Errorf("track_bind requires %v", keys)
	}
	if PROTOCOL < 25 {
		t.Errorf("PROTOCOL = %d; Track request ids arrived in 25", PROTOCOL)
	}
}

// Every answer to a Track request echoes its request_id, the refusals sent as
// notices included; a request without one gets answers without one.
func TestTrackAnswersEchoTheRequestID(t *testing.T) {
	for name, message := range map[string]map[string]any{
		"list":           {"v": VERSION, "t": InTrackList, "request_id": "r1"},
		"action":         {"v": VERSION, "t": InTrackAction, "action": "create", "title": "t", "request_id": "r1"},
		"bind":           {"v": VERSION, "t": InTrackBind, "track": "tr-aaaa-bbbbbb", "request_id": "r1"},
		"bind no key":    {"v": VERSION, "t": InTrackBind, "request_id": "r1"},
		"action no verb": {"v": VERSION, "t": InTrackAction, "request_id": "r1"},
	} {
		answer := onlyMessage(t, driveServer(t, &trackStub{}, message))
		if got, _ := String(answer, "request_id"); got != "r1" {
			t.Errorf("%s: request_id = %q in %v", name, got, answer)
		}
	}
	answer := onlyMessage(t, driveServer(t, &stubRuntime{}, map[string]any{"v": VERSION, "t": InTrackList, "request_id": "r2"}))
	if got, _ := String(answer, "request_id"); got != "r2" {
		t.Errorf("unsupported runtime: request_id = %q", got)
	}
	answer = onlyMessage(t, driveServer(t, &trackStub{}, map[string]any{"v": VERSION, "t": InTrackList}))
	if _, present := answer["request_id"]; present {
		t.Errorf("an answer to a request without an id carries one: %v", answer)
	}
}

// The schema is the authority on the wire shape: what this layer and the runtime
// emit for Tracks has to satisfy it, and so do the inbound messages.
func TestTheTrackMessagesSatisfyTheirSchemas(t *testing.T) {
	inbound := loadSchema(t, "inbound.schema.json")
	for _, message := range []map[string]any{
		{"v": VERSION, "t": InTrackList},
		{"v": VERSION, "t": InTrackList, "track_id": "tr-aaaa-bbbbbb"},
		{"v": VERSION, "t": InTrackAction, "action": "create", "title": "t"},
		{"v": VERSION, "t": InTrackAction, "action": "archive", "track_id": "tr-aaaa-bbbbbb"},
		{"v": VERSION, "t": InTrackBind, "track": "tr-aaaa-bbbbbb"},
		{"v": VERSION, "t": InTrackBind, "track": nil},
		{"v": VERSION, "t": InTrackBind, "track": nil, "request_id": "r1"},
		{"v": VERSION, "t": InTrackList, "request_id": "r1"},
	} {
		kind, _ := String(message, "t")
		spec, ok := inbound[kind]
		if !ok {
			t.Fatalf("the inbound schema does not declare %s", kind)
		}
		checkMessage(t, spec, message)
	}
	for _, kind := range []string{InTrackList, InTrackAction, InTrackBind} {
		for _, key := range RequiredKeys[kind] {
			found := false
			for _, declared := range inbound[kind].Required {
				found = found || declared == key
			}
			if !found {
				t.Errorf("RequiredKeys[%s] names %q but the schema does not require it", kind, key)
			}
		}
	}

	outbound := loadSchema(t, "outbound.schema.json")
	summary := map[string]any{
		"id": "tr-aaaa-bbbbbb", "title": "t", "status": "active",
		"created_at_ms": int64(1), "updated_at_ms": int64(2), "archived_at_ms": int64(0),
		"context_file_count": 1, "context_bytes": int64(5), "resource_file_count": 0, "resource_bytes": int64(0),
		"broken": "", "history_injection": true, "session_file_count": 1, "session_bytes": int64(9),
	}
	live := map[string]any{
		"v": VERSION, "t": OutUI, "kind": UITrack,
		"tracks": []any{summary}, "detail": nil, "changed": map[string]any{"track_id": "tr-aaaa-bbbbbb", "action": "create"},
		"bound": nil, "error": nil,
	}
	checkMessage(t, outbound["ui"], live)
	live["error"] = map[string]any{"code": "bad_state", "message": "x"}
	live["detail"] = map[string]any{"id": "tr-aaaa-bbbbbb", "root": ".tudouni/tracks/tr-aaaa-bbbbbb"}
	checkMessage(t, outbound["ui"], live)
	live["error"] = nil
	live["changed"] = map[string]any{"track_id": "tr-aaaa-bbbbbb", "action": "summarize_session", "session_id": "s"}
	live["detail"] = map[string]any{"id": "tr-aaaa-bbbbbb",
		"session_files": []any{map[string]any{"path": "sessions/s.md", "session_id": "s", "messages": -1, "problem": ""}},
		"history_budget": map[string]any{"used": 0, "limit": 8000, "estimated": true, "over": false}}
	checkMessage(t, outbound["ui"], live)
	summarizeIn := map[string]any{"v": VERSION, "t": InTrackAction, "action": "summarize_session",
		"track_id": "tr-aaaa-bbbbbb", "session_id": "s", "force": false, "request_id": "r"}
	checkMessage(t, inbound[InTrackAction], summarizeIn)

	init := map[string]any{"v": VERSION, "t": OutInit, "protocol": PROTOCOL}
	for key, value := range sampleInitFields() {
		init[key] = value
	}
	checkMessage(t, outbound["init"], init)
	init["track"] = map[string]any{"id": "tr-aaaa-bbbbbb", "title": "t", "status": "missing"}
	checkMessage(t, outbound["init"], init)
	if _, ok := outbound["init"].Fields["track"]; !ok {
		t.Error("the schema does not declare init.track")
	}

	sessions := map[string]any{"v": VERSION, "t": OutSessions, "items": []any{
		map[string]any{"session_id": "s", "track_id": "tr-aaaa-bbbbbb"},
		map[string]any{"session_id": "s2", "track_id": nil},
	}}
	checkMessage(t, outbound["sessions"], sessions)
}
