package runtime

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Lanxiaoxi/tudouni-aigo/internal/state"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/track"
)

// summaryRuntime is a Track member runtime with a model, plus a second member
// session on disk to summarise.
func summaryRuntime(t *testing.T, answer string) (*Runtime, *track.Store, *state.SessionStore, track.Track, string) {
	t.Helper()
	r, tracks, store := trackRuntime(t)
	r.Chat = &answeringChat{answer: answer}
	created := newTrack(t, tracks, "交接")
	bindTo(t, r, created.ID)
	target := "20260101-000777"
	session := state.NewEmptySession(target)
	state.SetTrackRef(session.Metadata, created.ID, 1)
	session.Metadata[state.TitleKey] = "鉴权重构"
	session.Append(map[string]any{"role": "user", "content": "把 token 刷新改成单飞"})
	session.Append(map[string]any{"role": "assistant", "content": "改好了 internal/auth/refresh.go"})
	if err := store.Save(session); err != nil {
		t.Fatal(err)
	}
	return r, tracks, store, created, target
}

// summarize runs one request to its end and returns the final body.
func summarize(t *testing.T, r *Runtime, trackID, sessionID string, force bool) map[string]any {
	t.Helper()
	done := make(chan map[string]any, 1)
	if immediate := r.SummarizeSession(trackID, sessionID, force, func(body map[string]any) { done <- body }); immediate != nil {
		return immediate
	}
	select {
	case body := <-done:
		return body
	case <-time.After(10 * time.Second):
		t.Fatal("no answer")
		return nil
	}
}

func TestSummarizeWritesTheFileAndLeavesTheTargetAlone(t *testing.T) {
	r, tracks, store, created, target := summaryRuntime(t, "**目标**：单飞刷新")
	path, _ := store.Path(target)
	before, _ := os.ReadFile(path)

	body := summarize(t, r, created.ID, target, false)
	if code := errorCode(body); code != "" {
		t.Fatalf("error = %v", body["error"])
	}
	changed := body["changed"].(map[string]any)
	if changed["action"] != "summarize_session" || changed["session_id"] != target || changed["track_id"] != created.ID {
		t.Errorf("changed = %v", changed)
	}
	after, _ := os.ReadFile(path)
	if !bytes.Equal(before, after) {
		t.Fatal("the summarised session's file changed")
	}
	parsed, found, err := tracks.ReadSessionSummary(created.ID, target)
	if err != nil || !found || !parsed.Known || parsed.Edited || parsed.Header.Messages != 2 ||
		parsed.Header.Title != "鉴权重构" || parsed.Body != "**目标**：单飞刷新" {
		t.Fatalf("summary = %+v, found %v, err %v", parsed, found, err)
	}
	if r.SessionValue.MessageCount() != 0 {
		t.Error("the requesting session gained messages")
	}
}

func TestSummarizeRefusals(t *testing.T) {
	r, tracks, store, created, target := summaryRuntime(t, "x")

	outsider := state.NewEmptySession("20260101-000888")
	outsider.Append(map[string]any{"role": "user", "content": "hi"})
	_ = store.Save(outsider)
	empty := state.NewEmptySession("20260101-000999")
	state.SetTrackRef(empty.Metadata, created.ID, 1)
	empty.Append(map[string]any{"role": "assistant", "content": "hello"})
	_ = store.Save(empty)

	cases := map[string]struct {
		trackID, sessionID string
		want               string
	}{
		"not_member":  {created.ID, "20260101-000888", track.CodeNotMember},
		"empty":       {created.ID, "20260101-000999", track.CodeEmpty},
		"child":       {created.ID, state.ChildSessionPrefix + "x", track.CodeBadRequest},
		"bad id":      {created.ID, "../x", track.CodeBadRequest},
		"no track":    {"tr-nothere-000000", target, track.CodeNotFound},
		"no track_id": {"", target, track.CodeBadRequest},
	}
	for name, c := range cases {
		if code := errorCode(summarize(t, r, c.trackID, c.sessionID, false)); code != c.want {
			t.Errorf("%s: code = %q, want %q", name, code, c.want)
		}
	}

	chat := r.Chat
	r.Chat = nil
	if code := errorCode(summarize(t, r, created.ID, target, false)); code != track.CodeNoModel {
		t.Errorf("no model: %q", code)
	}
	r.Chat = &answeringChat{answer: "   "}
	if code := errorCode(summarize(t, r, created.ID, target, false)); code != track.CodeModel {
		t.Errorf("blank answer: %q", code)
	}
	r.Chat = chat
	if _, err := tracks.Apply(created.ID, track.ActionArchive, time.Now()); err != nil {
		t.Fatal(err)
	}
	if code := errorCode(summarize(t, r, created.ID, target, false)); code != track.CodeBadState {
		t.Errorf("archived: %q", code)
	}
}

func TestSummarizeIsBusyWhileTheTargetRunsOrAnotherSummaryIs(t *testing.T) {
	r, tracks, store, created, target := summaryRuntime(t, "x")
	turn, err := store.ClaimTurn(target)
	if err != nil {
		t.Fatal(err)
	}
	if code := errorCode(summarize(t, r, created.ID, target, false)); code != track.CodeBusy {
		t.Errorf("target mid-turn: %q", code)
	}
	turn.Release()

	held, err := tracks.ClaimSummary(created.ID, target)
	if err != nil {
		t.Fatal(err)
	}
	if code := errorCode(summarize(t, r, created.ID, target, false)); code != track.CodeBusy {
		t.Errorf("second generation: %q", code)
	}
	held.Release()
	if code := errorCode(summarize(t, r, created.ID, target, false)); code != "" {
		t.Errorf("after both released: %q", code)
	}
}

func TestSummarizeAsksBeforeOverwritingAnEditedSummary(t *testing.T) {
	r, tracks, _, created, target := summaryRuntime(t, "FIRST")
	if code := errorCode(summarize(t, r, created.ID, target, false)); code != "" {
		t.Fatal(code)
	}
	dir, _ := tracks.Dir(created.ID)
	path := filepath.Join(dir, track.SessionsDir, target+".md")
	raw, _ := os.ReadFile(path)
	_ = os.WriteFile(path, []byte(strings.Replace(string(raw), "FIRST", "BY HAND", 1)), 0o644)

	r.Chat = &answeringChat{answer: "SECOND"}
	if code := errorCode(summarize(t, r, created.ID, target, false)); code != track.CodeEdited {
		t.Fatalf("edited without force: %q", code)
	}
	if raw, _ := os.ReadFile(path); !strings.Contains(string(raw), "BY HAND") {
		t.Fatal("the edited summary was overwritten without force")
	}
	if code := errorCode(summarize(t, r, created.ID, target, true)); code != "" {
		t.Fatalf("force: %q", code)
	}
	if parsed, _, _ := tracks.ReadSessionSummary(created.ID, target); parsed.Body != "SECOND" || parsed.Edited {
		t.Fatalf("after force: %+v", parsed)
	}
}

// The requesting session may summarise itself.
func TestSummarizeTheCurrentSession(t *testing.T) {
	r, tracks, _, created, _ := summaryRuntime(t, "SELF")
	r.SessionValue.Append(map[string]any{"role": "user", "content": "我自己的问题"})
	if code := errorCode(summarize(t, r, created.ID, r.SessionIDValue, false)); code != "" {
		t.Fatal(code)
	}
	if parsed, found, _ := tracks.ReadSessionSummary(created.ID, r.SessionIDValue); !found || parsed.Body != "SELF" {
		t.Fatalf("self summary = %+v", parsed)
	}
}

// A runtime closed mid-generation drops the result and answers nobody.
func TestSummarizeAfterCloseWritesNothing(t *testing.T) {
	r, tracks, _, created, target := summaryRuntime(t, "x")
	r.summaries.stop()
	if code := errorCode(summarize(t, r, created.ID, target, false)); code != track.CodeIO {
		t.Fatalf("after stop: %q", code)
	}
	if _, found, _ := tracks.ReadSessionSummary(created.ID, target); found {
		t.Fatal("a summary was written after close")
	}
}

func TestHistorySwitchActions(t *testing.T) {
	r, tracks, _, created, _ := summaryRuntime(t, "x")
	body := r.TrackAction("disable_history", created.ID, "")
	if errorCode(body) != "" {
		t.Fatalf("disable: %v", body["error"])
	}
	detail := body["detail"].(map[string]any)
	if detail["history_injection"] != false {
		t.Errorf("detail after disable = %v", detail["history_injection"])
	}
	if _, ok := detail["session_files"].([]any); !ok {
		t.Errorf("session_files missing: %T", detail["session_files"])
	}
	if record, _ := tracks.Load(created.ID); record.HistoryInjection {
		t.Error("track.json still says on")
	}
	if code := errorCode(r.TrackAction("enable_history", "", "")); code != track.CodeBadRequest {
		t.Errorf("no id: %q", code)
	}
	if _, err := tracks.Apply(created.ID, track.ActionArchive, time.Now()); err != nil {
		t.Fatal(err)
	}
	if code := errorCode(r.TrackAction("enable_history", created.ID, "")); code != track.CodeBadState {
		t.Errorf("archived: %q", code)
	}
}

// A turn holds the session's turn lock and gives it back when it ends.
func TestClaimTurnLockReleases(t *testing.T) {
	r, _, store := trackRuntime(t)
	release := r.claimTurnLock()
	if idle, _ := store.TurnIdle(r.SessionIDValue); idle {
		t.Fatal("the lock is not held during the turn")
	}
	release()
	if idle, _ := store.TurnIdle(r.SessionIDValue); !idle {
		t.Fatal("the lock outlived the turn")
	}
}
