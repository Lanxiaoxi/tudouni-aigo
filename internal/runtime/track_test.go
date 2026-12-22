package runtime

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Lanxiaoxi/tudouni-aigo/internal/state"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/tools"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/track"
)

// trackRuntime builds the smallest runtime that can be a Track member: a session, a
// real store (so a checkpoint really lands on disk) and an injector over a temp
// workspace.
func trackRuntime(t *testing.T) (*Runtime, *track.Store, *state.SessionStore) {
	t.Helper()
	workspace := t.TempDir()
	store, err := state.NewSessionStore(filepath.Join(t.TempDir(), "sessions"))
	if err != nil {
		t.Fatal(err)
	}
	tracks := track.NewStore(workspace)
	return &Runtime{
		SessionIDValue: "20260101-000000",
		SessionValue:   state.NewEmptySession("20260101-000000"),
		Store:          store,
		Tools:          tools.NewRegistry(),
		Tracks:         track.NewInjector(tracks),
	}, tracks, store
}

func newTrack(t *testing.T, store *track.Store, title string) track.Track {
	t.Helper()
	created, err := store.Create(title, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	dir, _ := store.Dir(created.ID)
	old := time.Now().Add(-time.Minute)
	_ = os.Chtimes(filepath.Join(dir, track.MetaFile), old, old)
	_ = os.Chtimes(filepath.Join(dir, track.ContextDir, track.DefaultContextFile), old, old)
	return created
}

func putContext(t *testing.T, store *track.Store, id, rel, body string) {
	t.Helper()
	dir, _ := store.Dir(id)
	path := filepath.Join(dir, filepath.FromSlash(rel))
	_ = os.MkdirAll(filepath.Dir(path), 0o755)
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-time.Minute)
	_ = os.Chtimes(path, old, old)
}

func bindTo(t *testing.T, r *Runtime, id string) {
	t.Helper()
	body := r.TrackBind(id, false)
	if body["error"] != nil {
		t.Fatalf("bind refused: %v", body["error"])
	}
}

func errorCode(body map[string]any) string {
	wire, _ := body["error"].(map[string]any)
	code, _ := wire["code"].(string)
	return code
}

func drainTrackNotices(r *Runtime) []string {
	var out []string
	for _, item := range r.DrainHookNotices() {
		if item["code"] == "track" {
			out = append(out, item["text"].(string))
		}
	}
	return out
}

func TestAMemberSessionsTailCarriesTheTrackAndANonMemberSNot(t *testing.T) {
	r, tracks, _ := trackRuntime(t)
	created := newTrack(t, tracks, "鉴权重构")
	putContext(t, tracks, created.ID, "context/overview.md", "OVERVIEW-BODY")

	if tail := r.notes(); strings.Contains(tail, "OVERVIEW-BODY") || strings.Contains(tail, "## Track") {
		t.Fatalf("a session outside any Track got a Track section:\n%s", tail)
	}
	bindTo(t, r, created.ID)
	tail := r.notes()
	for _, want := range []string{"## Track：鉴权重构", "OVERVIEW-BODY", "#### context/overview.md"} {
		if !strings.Contains(tail, want) {
			t.Errorf("the tail lacks %q:\n%s", want, tail)
		}
	}
}

// The Track section sits after the memory block and before the goal.
func TestTheTrackSectionIsAboveTheGoalAndTheTicket(t *testing.T) {
	r, tracks, _ := trackRuntime(t)
	r.Goal = nil
	created := newTrack(t, tracks, "T")
	bindTo(t, r, created.ID)
	if err := r.BindTicket(bindSpec("tk-1")); err != nil {
		t.Fatal(err)
	}
	tail := r.notes()
	trackAt, ticketAt := strings.Index(tail, "## Track："), strings.Index(tail, "当前工单")
	if trackAt < 0 || ticketAt < 0 || trackAt > ticketAt {
		t.Fatalf("order is wrong (track %d, ticket %d):\n%s", trackAt, ticketAt, tail)
	}
}

// Another writer's edit is visible in the very next tail.
func TestAFileChangedByAnotherWriterShowsInTheNextTail(t *testing.T) {
	r, tracks, _ := trackRuntime(t)
	created := newTrack(t, tracks, "T")
	putContext(t, tracks, created.ID, "context/a.md", "version one")
	bindTo(t, r, created.ID)
	if !strings.Contains(r.notes(), "version one") {
		t.Fatal("setup failed")
	}
	putContext(t, tracks, created.ID, "context/a.md", "version two, edited by a shell")
	tail := r.notes()
	if !strings.Contains(tail, "version two") || strings.Contains(tail, "version one") {
		t.Fatalf("the edit was not seen:\n%s", tail)
	}
}

func TestPausedKeepsInjectingAndArchivedIsOneLine(t *testing.T) {
	r, tracks, _ := trackRuntime(t)
	created := newTrack(t, tracks, "旧主题")
	putContext(t, tracks, created.ID, "context/a.md", "BODY")
	bindTo(t, r, created.ID)

	_, _ = tracks.Apply(created.ID, track.ActionPause, time.Now())
	if !strings.Contains(r.notes(), "BODY") {
		t.Error("a paused Track stopped injecting into its member")
	}
	_, _ = tracks.Apply(created.ID, track.ActionArchive, time.Now())
	tail := r.notes()
	if tail != "本会话所属的 Track「旧主题」已归档，不再提供它的上下文。" {
		t.Errorf("archived tail = %q", tail)
	}
	// The binding survives an archive so reopening restores it.
	if ref, ok := r.trackRef(); !ok || ref.ID != created.ID {
		t.Error("archiving cost the session its membership")
	}
	_, _ = tracks.Apply(created.ID, track.ActionReopen, time.Now())
	if !strings.Contains(r.notes(), "BODY") {
		t.Error("reopening did not restore injection")
	}
}

func TestAMissingTrackClearsTheBindingAndCheckpoints(t *testing.T) {
	r, tracks, store := trackRuntime(t)
	created := newTrack(t, tracks, "T")
	bindTo(t, r, created.ID)
	_, _ = tracks.Apply(created.ID, track.ActionArchive, time.Now())
	if err := tracks.Delete(created.ID, time.Now()); err != nil {
		t.Fatal(err)
	}

	tail := r.notes()
	if tail != "本会话所属的 Track 已不存在。" {
		t.Errorf("tail = %q", tail)
	}
	if _, ok := r.trackRef(); ok {
		t.Error("the stale binding was not cleared")
	}
	if again := r.notes(); again != "" {
		t.Errorf("the next tail still mentions the Track: %q", again)
	}
	if notices := drainTrackNotices(r); len(notices) != 1 || !strings.Contains(notices[0], created.ID) {
		t.Errorf("notices = %v", notices)
	}
	// It reached the session file, not just memory.
	r.SessionValue.Append(map[string]any{"role": "user", "content": "x"})
	r.Checkpoint()
	loaded, err := store.Load(r.SessionIDValue)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := state.LoadTrackRef(loaded.Metadata); ok {
		t.Error("the file still carries the stale binding")
	}
}

// A corrupt record is not a deleted Track: the membership must survive until a
// person has had the chance to repair it.
func TestABrokenTrackKeepsTheBindingAndSaysSo(t *testing.T) {
	r, tracks, _ := trackRuntime(t)
	created := newTrack(t, tracks, "T")
	bindTo(t, r, created.ID)
	dir, _ := tracks.Dir(created.ID)
	_ = os.WriteFile(filepath.Join(dir, track.MetaFile), []byte("{oops"), 0o644)

	if tail := r.notes(); !strings.Contains(tail, "无法使用") || strings.Contains(tail, "\n") {
		t.Errorf("tail = %q", tail)
	}
	if _, ok := r.trackRef(); !ok {
		t.Error("a broken record cost the session its membership")
	}
	if brief, _ := r.trackInit().(map[string]any); brief["status"] != track.StateBroken {
		t.Errorf("init.track = %v", r.trackInit())
	}
	// Said once, however many steps the turn takes.
	r.notes()
	r.notes()
	if notices := drainTrackNotices(r); len(notices) != 1 {
		t.Errorf("the same cause was announced %d times: %v", len(notices), notices)
	}
}

func TestAnOverLimitTrackWithholdsTheBodyAndAnnouncesEachCauseOnce(t *testing.T) {
	r, tracks, _ := trackRuntime(t)
	created := newTrack(t, tracks, "T")
	putContext(t, tracks, created.ID, "context/small.md", "SMALL-BODY")
	putContext(t, tracks, created.ID, "context/big.log", strings.Repeat("a", track.MaxContextFileBytes+1))
	bindTo(t, r, created.ID)

	for i := 0; i < 3; i++ {
		tail := r.notes()
		if strings.Contains(tail, "SMALL-BODY") || !strings.Contains(tail, "没有注入它的任何正文") {
			t.Fatalf("round %d: the body was injected or the line is missing:\n%s", i, tail)
		}
	}
	if notices := drainTrackNotices(r); len(notices) != 1 {
		t.Fatalf("one cause was announced %d times: %v", len(notices), notices)
	}

	// The cause changes: announced again.
	putContext(t, tracks, created.ID, "context/big.log", "fine now")
	for i := 0; i < MaxContextFilesForTest+1; i++ {
		putContext(t, tracks, created.ID, "context/n"+string(rune('a'+i%26))+string(rune('a'+i/26))+".md", "x")
	}
	r.notes()
	r.notes()
	if notices := drainTrackNotices(r); len(notices) != 1 {
		t.Fatalf("a new cause was announced %d times: %v", len(notices), notices)
	}

	// Tidied up: the body returns, and the same cause coming back later is news again.
	dir, _ := tracks.Dir(created.ID)
	_ = os.RemoveAll(filepath.Join(dir, "context"))
	putContext(t, tracks, created.ID, "context/small.md", "SMALL-BODY")
	if !strings.Contains(r.notes(), "SMALL-BODY") {
		t.Fatal("the Track did not recover")
	}
	putContext(t, tracks, created.ID, "context/big.log", strings.Repeat("a", track.MaxContextFileBytes+1))
	r.notes()
	if notices := drainTrackNotices(r); len(notices) != 1 {
		t.Errorf("a recurrence after recovery was announced %d times: %v", len(notices), notices)
	}
}

// MaxContextFilesForTest is track.MaxContextFiles, named here so the loop above
// reads as "one more than allowed".
const MaxContextFilesForTest = track.MaxContextFiles

func TestTrackBindRules(t *testing.T) {
	r, tracks, store := trackRuntime(t)
	// A bind writes only the metadata record, so the session needs a file to
	// append it to; a session with none keeps the bind in memory until its first
	// save (SaveMetadata's rule, and the same as --track).
	r.SessionValue.Append(map[string]any{"role": "user", "content": "hi"})
	r.Checkpoint()
	active := newTrack(t, tracks, "active")
	paused := newTrack(t, tracks, "paused")
	archived := newTrack(t, tracks, "archived")
	_, _ = tracks.Apply(paused.ID, track.ActionPause, time.Now())
	_, _ = tracks.Apply(archived.ID, track.ActionArchive, time.Now())

	if code := errorCode(r.TrackBind(archived.ID, false)); code != track.CodeBadState {
		t.Errorf("binding an archived Track: %q", code)
	}
	if code := errorCode(r.TrackBind("tr-gone-abcdef", false)); code != track.CodeNotFound {
		t.Errorf("binding a missing Track: %q", code)
	}
	if code := errorCode(r.TrackBind("../x", false)); code != track.CodeBadID {
		t.Errorf("binding a path-like id: %q", code)
	}
	if _, ok := r.trackRef(); ok {
		t.Fatal("a refused bind left a binding")
	}

	body := r.TrackBind(paused.ID, false)
	if body["error"] != nil {
		t.Fatalf("a paused Track must be joinable: %v", body["error"])
	}
	bound, _ := body["bound"].(map[string]any)
	if bound["id"] != paused.ID || bound["status"] != "paused" || bound["title"] != "paused" {
		t.Errorf("bound = %v", bound)
	}
	if list, _ := body["tracks"].([]any); len(list) != 3 {
		t.Errorf("the answer carries %d tracks, want 3", len(list))
	}

	// Switching, then re-binding the same one: the join time is kept and nothing is rewritten.
	bindTo(t, r, active.ID)
	first, _ := r.trackRef()
	time.Sleep(3 * time.Millisecond)
	bindTo(t, r, active.ID)
	if second, _ := r.trackRef(); second != first {
		t.Errorf("a repeated bind moved the record: %+v -> %+v", first, second)
	}

	// Persisted.
	loaded, err := store.Load(r.SessionIDValue)
	if err != nil {
		t.Fatal(err)
	}
	if ref, ok := state.LoadTrackRef(loaded.Metadata); !ok || ref.ID != active.ID {
		t.Errorf("the file holds %+v", ref)
	}

	// Unbind: `bound` is present and null.
	body = r.TrackBind("", true)
	if value, present := body["bound"]; !present || value != nil || body["error"] != nil {
		t.Errorf("unbind answer = %v", body)
	}
	if _, ok := r.trackRef(); ok {
		t.Error("unbind left the reference")
	}
	if r.trackInit() != nil {
		t.Errorf("init.track after unbind = %v", r.trackInit())
	}
}

// A refused bind still answers with the `bound` key (null beside `error`): the key
// is how a front end knows the message is the answer to its bind.
func TestARefusedBindCarriesTheBoundKey(t *testing.T) {
	r, tracks, _ := trackRuntime(t)
	archived := newTrack(t, tracks, "archived")
	_, _ = tracks.Apply(archived.ID, track.ActionArchive, time.Now())
	for name, body := range map[string]map[string]any{
		"archived":  r.TrackBind(archived.ID, false),
		"missing":   r.TrackBind("tr-gone-abcdef", false),
		"malformed": r.TrackBind("../x", false),
	} {
		if value, present := body["bound"]; !present || value != nil || body["error"] == nil {
			t.Errorf("%s: answer = %v", name, body)
		}
	}
	r.SessionValue = nil
	if body := r.TrackBind("tr-gone-abcdef", false); !hasNilBound(body) || body["error"] == nil {
		t.Errorf("no session: answer = %v", body)
	}
}

// A session with no file yet keeps the bind in memory, and its first save writes it.
func TestABindOnASessionWithNoFileLandsWithTheFirstSave(t *testing.T) {
	r, tracks, store := trackRuntime(t)
	created := newTrack(t, tracks, "T")
	bindTo(t, r, created.ID)
	if store.Exists(r.SessionIDValue) {
		t.Fatal("a bind created the session file on its own")
	}
	r.SessionValue.Append(map[string]any{"role": "user", "content": "hi"})
	r.Checkpoint()
	loaded, err := store.Load(r.SessionIDValue)
	if err != nil {
		t.Fatal(err)
	}
	if ref, ok := state.LoadTrackRef(loaded.Metadata); !ok || ref.ID != created.ID {
		t.Errorf("the first save lost the bind: %+v", ref)
	}
}

func hasNilBound(body map[string]any) bool {
	value, present := body["bound"]
	return present && value == nil
}

// A bind in the middle of a turn writes the metadata record and nothing else: the
// half step (an assistant tool_calls whose results are not in) must not reach the
// file ahead of the agent's own checkpoint.
func TestABindMidTurnDoesNotWriteTheHalfStep(t *testing.T) {
	r, tracks, store := trackRuntime(t)
	created := newTrack(t, tracks, "T")
	r.SessionValue.Append(map[string]any{"role": "user", "content": "hi"})
	r.Checkpoint()
	r.SessionValue.Append(map[string]any{"role": "assistant", "content": "",
		"tool_calls": []any{map[string]any{"id": "c1"}}})

	bindTo(t, r, created.ID)
	loaded, err := store.Load(r.SessionIDValue)
	if err != nil {
		t.Fatal(err)
	}
	if len(loaded.Messages) != 1 {
		t.Errorf("the file holds %d messages after a mid-turn bind, want 1", len(loaded.Messages))
	}
	if ref, ok := state.LoadTrackRef(loaded.Metadata); !ok || ref.ID != created.ID {
		t.Errorf("the binding is not on disk: %+v", ref)
	}

	if body := r.TrackBind("", true); body["error"] != nil {
		t.Fatalf("unbind: %v", body)
	}
	loaded, _ = store.Load(r.SessionIDValue)
	if len(loaded.Messages) != 1 {
		t.Errorf("the file holds %d messages after a mid-turn unbind, want 1", len(loaded.Messages))
	}
	if _, ok := state.LoadTrackRef(loaded.Metadata); ok {
		t.Error("the unbind is not on disk")
	}
}

func TestInitTrackStatesTheDiskStatus(t *testing.T) {
	r, tracks, _ := trackRuntime(t)
	if r.trackInit() != nil {
		t.Fatal("an unbound session must report null")
	}
	created := newTrack(t, tracks, "T")
	bindTo(t, r, created.ID)
	brief, _ := r.trackInit().(map[string]any)
	if brief["id"] != created.ID || brief["title"] != "T" || brief["status"] != "active" {
		t.Errorf("init.track = %v", brief)
	}
	_, _ = tracks.Apply(created.ID, track.ActionArchive, time.Now())
	if brief, _ = r.trackInit().(map[string]any); brief["status"] != "archived" {
		t.Errorf("after archive: %v", brief)
	}
	_ = tracks.Delete(created.ID, time.Now())
	brief, _ = r.trackInit().(map[string]any)
	if brief["status"] != "missing" || brief["title"] != "" || brief["id"] != created.ID {
		t.Errorf("after delete: %v", brief)
	}
}

func TestTrackActionsAnswerWithTheListAfterTheChange(t *testing.T) {
	r, tracks, _ := trackRuntime(t)

	body := r.TrackAction("create", "", " 新主题 ")
	changed, _ := body["changed"].(map[string]any)
	id, _ := changed["track_id"].(string)
	if body["error"] != nil || !track.ValidID(id) || changed["action"] != "create" {
		t.Fatalf("create = %v", body)
	}
	if detail, _ := body["detail"].(map[string]any); detail["title"] != "新主题" || detail["status"] != "active" {
		t.Errorf("detail = %v", body["detail"])
	}
	if list, _ := body["tracks"].([]any); len(list) != 1 {
		t.Errorf("tracks = %v", body["tracks"])
	}

	if code := errorCode(r.TrackAction("resume", id, "")); code != track.CodeBadState {
		t.Errorf("resume an active Track: %q", code)
	}
	if code := errorCode(r.TrackAction("pause", "", "")); code != track.CodeBadRequest {
		t.Errorf("pause without an id: %q", code)
	}
	if code := errorCode(r.TrackAction("explode", id, "")); code != track.CodeUnknownAction {
		t.Errorf("an unknown verb: %q", code)
	}
	if code := errorCode(r.TrackAction("create", "", "  ")); code != track.CodeBadTitle {
		t.Errorf("an empty title: %q", code)
	}
	if code := errorCode(r.TrackAction("delete", id, "")); code != track.CodeBadState {
		t.Errorf("delete an active Track: %q", code)
	}
	// Every refusal still carries the list it was judged against.
	refused := r.TrackAction("delete", id, "")
	if list, _ := refused["tracks"].([]any); len(list) != 1 || refused["changed"] != nil {
		t.Errorf("refusal body = %v", refused)
	}

	_ = r.TrackAction("archive", id, "")
	deleted := r.TrackAction("delete", id, "")
	if deleted["error"] != nil || deleted["detail"] != nil {
		t.Errorf("delete = %v", deleted)
	}
	if list, _ := deleted["tracks"].([]any); len(list) != 0 {
		t.Errorf("the deleted Track is still listed: %v", list)
	}
	if _, err := tracks.Load(id); err == nil {
		t.Error("the directory survived")
	}
}

func TestTrackListDetailAndBrokenRows(t *testing.T) {
	r, tracks, _ := trackRuntime(t)
	created := newTrack(t, tracks, "T")
	putContext(t, tracks, created.ID, "context/a.md", "x")
	brokenDir := filepath.Join(tracks.TracksDir(), "tr-brokn-abcdef")
	_ = os.MkdirAll(brokenDir, 0o755)
	_ = os.WriteFile(filepath.Join(brokenDir, track.MetaFile), []byte("nope"), 0o644)

	body := r.TrackList("")
	rows, _ := body["tracks"].([]any)
	if len(rows) != 2 || body["detail"] != nil {
		t.Fatalf("list = %v", body)
	}
	broken, _ := rows[1].(map[string]any)
	if broken["id"] != "tr-brokn-abcdef" || broken["broken"] == "" {
		t.Errorf("the broken row = %v", broken)
	}

	body = r.TrackList(created.ID)
	if detail, _ := body["detail"].(map[string]any); detail["injection_text"] == "" || detail["context_file_count"] != 2 { // a.md + the default background.md
		t.Errorf("detail = %v", body["detail"])
	}
	body = r.TrackList("tr-brokn-abcdef")
	if detail, _ := body["detail"].(map[string]any); body["error"] != nil || detail["broken"] == "" {
		t.Errorf("a broken Track's detail must say why, not fail: %v", body)
	}
	if code := errorCode(r.TrackList("tr-gone-abcdef")); code != track.CodeNotFound {
		t.Errorf("detail of a missing Track: %q", code)
	}
}

func TestTheSessionListStatesTrackID(t *testing.T) {
	r, tracks, store := trackRuntime(t)
	created := newTrack(t, tracks, "T")
	bindTo(t, r, created.ID)
	r.SessionValue.Append(map[string]any{"role": "user", "content": "hello"})
	r.Checkpoint()

	plain := state.NewEmptySession("20260101-000001")
	plain.Append(map[string]any{"role": "user", "content": "other"})
	if err := store.Save(plain); err != nil {
		t.Fatal(err)
	}

	rows := SessionSummaries(store, 10, true)
	got := map[string]any{}
	for _, row := range rows {
		value, present := row["track_id"]
		if !present {
			t.Fatalf("row %v has no track_id key", row["session_id"])
		}
		got[row["session_id"].(string)] = value
	}
	if got[r.SessionIDValue] != created.ID || got["20260101-000001"] != nil {
		t.Errorf("track_id by session = %v", got)
	}
}

func TestLaunchJoinsOnlyANewSessionWithoutASessionFlag(t *testing.T) {
	workspace := t.TempDir()
	t.Chdir(workspace)
	tracks := track.NewStore(workspace)
	active := newTrack(t, tracks, "active")
	archived := newTrack(t, tracks, "archived")
	_, _ = tracks.Apply(archived.ID, track.ActionArchive, time.Now())

	fresh := func() *state.Session { return state.NewEmptySession("20260101-000002") }
	joined := func(s *state.Session) string {
		ref, _ := state.LoadTrackRef(s.Metadata)
		return ref.ID
	}

	session := fresh()
	if notices := ApplyTrackLaunch(session, false, active.ID, ""); len(notices) != 0 || joined(session) != active.ID {
		t.Errorf("a new session did not join: notices=%v joined=%q", notices, joined(session))
	}

	for name, tc := range map[string]struct {
		resumed bool
		flag    string
		id      string
		want    string
	}{
		"--session given":      {false, "named", active.ID, "--session"},
		"resumed session":      {true, "", active.ID, "already exists"},
		"unknown id":           {false, "", "tr-gone-abcdef", "was not applied"},
		"malformed id":         {false, "", "../etc", "was not applied"},
		"archived Track":       {false, "", archived.ID, "archived"},
		"--session and bad id": {false, "named", "tr-gone-abcdef", "--session"},
	} {
		session := fresh()
		notices := ApplyTrackLaunch(session, tc.resumed, tc.id, tc.flag)
		if len(notices) != 1 || notices[0]["code"] != "track" || notices[0]["level"] != "warn" ||
			!strings.Contains(notices[0]["text"].(string), tc.want) {
			t.Errorf("%s: notices = %v", name, notices)
		}
		if joined(session) != "" {
			t.Errorf("%s: the session was bound anyway", name)
		}
	}

	if notices := ApplyTrackLaunch(fresh(), false, "", ""); notices != nil {
		t.Errorf("no flag, no notice: %v", notices)
	}
}

func TestTheLaunchIsHandedOutOnce(t *testing.T) {
	launch := NewTrackLaunch("tr-aaaa-bbbbbb", "")
	if id, _, ok := launch.Take(); !ok || id != "tr-aaaa-bbbbbb" {
		t.Fatalf("first Take = %q, %v", id, ok)
	}
	if _, _, ok := launch.Take(); ok {
		t.Error("a later session inherited --track")
	}
	if _, _, ok := NewTrackLaunch("", "").Take(); ok {
		t.Error("an empty flag produced a launch")
	}
	var nilLaunch *TrackLaunch
	if _, _, ok := nilLaunch.Take(); ok {
		t.Error("a nil launch produced a launch")
	}
}

func TestOpeningNoticesAreHandedOverOnce(t *testing.T) {
	r, _, _ := trackRuntime(t)
	r.openingNotices = []map[string]any{notice("warn", "track", "x")}
	if got := r.DrainOpeningNotices(); len(got) != 1 {
		t.Fatalf("first drain = %v", got)
	}
	if got := r.DrainOpeningNotices(); len(got) != 0 {
		t.Errorf("second drain = %v", got)
	}
}

func TestTrackRefAddsAndRemovesAWorkspaceReference(t *testing.T) {
	r, tracks, _ := trackRuntime(t)
	created := newTrack(t, tracks, "引用")
	path := filepath.Join(tracks.Root(), "docs", "a.md")
	_ = os.MkdirAll(filepath.Dir(path), 0o755)
	if err := os.WriteFile(path, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	body := r.TrackRef("add_ref", created.ID, "docs/a.md")
	if code := errorCode(body); code != "" {
		t.Fatalf("error = %v", body["error"])
	}
	changed := body["changed"].(map[string]any)
	if changed["path"] != "docs/a.md" || changed["action"] != "add_ref" {
		t.Errorf("changed = %v", changed)
	}
	refs := body["detail"].(map[string]any)["ref_files"].([]any)
	if len(refs) != 1 {
		t.Fatalf("ref_files = %v", refs)
	}
	if code := errorCode(r.TrackRef("add_ref", created.ID, "../out.md")); code != track.CodeBadPath {
		t.Errorf("an escaping path: %q", code)
	}
	if code := errorCode(r.TrackRef("add_ref", "", "docs/a.md")); code != track.CodeBadRequest {
		t.Errorf("no track id: %q", code)
	}
	body = r.TrackRef("remove_ref", created.ID, "docs/a.md")
	if refs := body["detail"].(map[string]any)["ref_files"].([]any); len(refs) != 0 {
		t.Errorf("after remove: %v", refs)
	}
}
