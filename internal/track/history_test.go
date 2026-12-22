package track

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Lanxiaoxi/tudouni-aigo/internal/state"
)

// historyFixture is a workspace with a Track and a session store beside it.
type historyFixture struct {
	t        *testing.T
	store    *Store
	sessions *state.SessionStore
	inj      *Injector
	track    Track
}

func newHistoryFixture(t *testing.T) *historyFixture {
	t.Helper()
	root := t.TempDir()
	store := NewStore(root)
	sessions, err := state.NewSessionStore(filepath.Join(root, ".tudouni", "sessions"))
	if err != nil {
		t.Fatal(err)
	}
	inj := NewInjector(store)
	inj.AttachSessions(sessions)
	return &historyFixture{t: t, store: store, sessions: sessions, inj: inj, track: mustCreate(t, store, "历史")}
}

// session writes a session with `messages` user/assistant messages, bound to
// `trackID` ("" for none), last active `age` ago.
func (f *historyFixture) session(id, trackID, title string, messages int, age time.Duration) {
	f.t.Helper()
	session := state.NewEmptySession(id)
	if trackID != "" {
		state.SetTrackRef(session.Metadata, trackID, 1)
	}
	if title != "" {
		session.Metadata[state.TitleKey] = title
	}
	for i := 0; i < messages; i++ {
		role := "user"
		if i%2 == 1 {
			role = "assistant"
		}
		session.Append(map[string]any{"role": role, "content": "message " + id})
	}
	if err := f.sessions.Save(session); err != nil {
		f.t.Fatal(err)
	}
	path, _ := f.sessions.Path(id)
	stamp := time.Now().Add(-age)
	_ = os.Chtimes(path, stamp, stamp)
}

func (f *historyFixture) summary(sessionID string, messages int, body string) {
	f.t.Helper()
	header := SummaryHeader{Title: sessionID, GeneratedAtMs: 1, Messages: messages}
	if err := f.store.WriteSessionSummary(f.track.ID, sessionID, header, body); err != nil {
		f.t.Fatal(err)
	}
	f.backdate(SummaryRelPath(sessionID))
}

func (f *historyFixture) backdate(rel string) {
	dir, _ := f.store.Dir(f.track.ID)
	old := time.Now().Add(-time.Minute)
	_ = os.Chtimes(filepath.Join(dir, filepath.FromSlash(rel)), old, old)
}

func (f *historyFixture) text(current string) string {
	f.t.Helper()
	rendered := f.inj.RenderFor(f.track.ID, current)
	if rendered.State != RenderOK {
		f.t.Fatalf("state = %s", rendered.State)
	}
	return rendered.Text
}

func TestCreateTurnsHistoryOnAndAMissingFieldReadsOff(t *testing.T) {
	f := newHistoryFixture(t)
	if !f.track.HistoryInjection {
		t.Fatal("a new Track must have history_injection on")
	}
	dir, _ := f.store.Dir(f.track.ID)
	raw, _ := os.ReadFile(filepath.Join(dir, MetaFile))
	if !strings.Contains(string(raw), `"history_injection": true`) {
		t.Fatalf("Create did not write the switch explicitly:\n%s", raw)
	}
	// An older runtime rewriting the record drops the field.
	var record map[string]any
	_ = json.Unmarshal(raw, &record)
	delete(record, "history_injection")
	stripped, _ := json.Marshal(record)
	_ = os.WriteFile(filepath.Join(dir, MetaFile), stripped, 0o644)
	loaded, err := f.store.Load(f.track.ID)
	if err != nil {
		t.Fatal(err)
	}
	if loaded.HistoryInjection {
		t.Fatal("a record without the field must read as off")
	}
}

func TestHistoryListsOtherMembersNewestFirstWithoutTheReader(t *testing.T) {
	f := newHistoryFixture(t)
	f.session("20260101-000001", f.track.ID, "旧会话", 4, 3*time.Hour)
	f.session("20260101-000002", f.track.ID, "新会话", 2, time.Hour)
	f.session("20260101-000003", f.track.ID, "我自己", 2, 2*time.Hour)
	f.session("20260101-000004", "", "不在 Track 里", 2, time.Hour)
	f.session("20260101-000005", "tr-other-000000", "别的 Track", 2, time.Hour)
	f.session(state.ChildSessionPrefix+"20260101-000006", f.track.ID, "子会话", 2, time.Hour)
	f.summary("20260101-000001", 4, "OLD-SUMMARY-BODY")

	text := f.text("20260101-000003")
	for _, want := range []string{
		"### 本 Track 的历史会话",
		"#### 旧会话（20260101-000001，",
		"OLD-SUMMARY-BODY",
		"- 新会话（20260101-000002，",
		"2 条消息，没有摘要）",
	} {
		if !strings.Contains(text, want) {
			t.Errorf("history lacks %q:\n%s", want, text)
		}
	}
	for _, unwanted := range []string{"我自己", "不在 Track 里", "别的 Track", "子会话"} {
		if strings.Contains(text, unwanted) {
			t.Errorf("history lists %q:\n%s", unwanted, text)
		}
	}
	if !strings.HasSuffix(text, disclaimer) || strings.Index(text, "### 本 Track 的历史会话") > strings.Index(text, disclaimer) {
		t.Errorf("the section is not before the disclaimer:\n%s", text)
	}
}

func TestHistoryIsOmittedWhenSwitchedOffOrAlone(t *testing.T) {
	f := newHistoryFixture(t)
	f.session("20260101-000001", f.track.ID, "me", 2, time.Hour)
	if text := f.text("20260101-000001"); strings.Contains(text, "历史会话") {
		t.Fatalf("a lone member got a history section:\n%s", text)
	}
	f.session("20260101-000002", f.track.ID, "other", 2, time.Hour)
	f.summary("20260101-000002", 2, "BODY")
	if _, err := f.store.SetHistory(f.track.ID, false, time.Now()); err != nil {
		t.Fatal(err)
	}
	f.backdate(MetaFile)
	if text := f.text("20260101-000001"); strings.Contains(text, "历史会话") {
		t.Fatalf("history injected with the switch off:\n%s", text)
	}
	ins, _ := f.inj.Inspect(f.track.ID)
	files := f.inj.DetailWire(ins, "")["session_files"].([]any)
	if len(files) != 1 || files[0].(map[string]any)["injected"] != false {
		t.Fatalf("session_files with the switch off = %v", files)
	}
}

func TestSetHistoryIsIdempotentAndRefusedWhenArchived(t *testing.T) {
	f := newHistoryFixture(t)
	dir, _ := f.store.Dir(f.track.ID)
	before, _ := os.ReadFile(filepath.Join(dir, MetaFile))
	if _, err := f.store.SetHistory(f.track.ID, true, time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	after, _ := os.ReadFile(filepath.Join(dir, MetaFile))
	if string(before) != string(after) {
		t.Fatal("setting the same value rewrote track.json")
	}
	if _, err := f.store.Apply(f.track.ID, ActionArchive, time.Now()); err != nil {
		t.Fatal(err)
	}
	if _, err := f.store.SetHistory(f.track.ID, false, time.Now()); ErrorOf(err).Code != CodeBadState {
		t.Fatalf("archived SetHistory = %v, want bad_state", err)
	}
}

func TestStaleEditedAndOrphanSummaries(t *testing.T) {
	f := newHistoryFixture(t)
	f.session("20260101-000001", f.track.ID, "stale", 6, time.Hour)
	f.session("20260101-000002", f.track.ID, "edited", 6, 2*time.Hour)
	f.session("20260101-000003", "", "left", 2, time.Hour)
	f.summary("20260101-000001", 4, "STALE-BODY")
	f.summary("20260101-000002", 2, "ORIGINAL")
	f.summary("20260101-000003", 2, "ORPHAN-BODY")
	// A person edits one summary: the hash no longer matches.
	dir, _ := f.store.Dir(f.track.ID)
	path := filepath.Join(dir, SessionsDir, "20260101-000002.md")
	raw, _ := os.ReadFile(path)
	_ = os.WriteFile(path, []byte(strings.Replace(string(raw), "ORIGINAL", "HAND-EDITED", 1)), 0o644)
	f.backdate(SummaryRelPath("20260101-000002"))

	text := f.text("")
	if !strings.Contains(text, "（摘要截至第 4 条消息，之后会话仍有更新。）") {
		t.Errorf("no stale line:\n%s", text)
	}
	if strings.Count(text, "之后会话仍有更新") != 1 {
		t.Errorf("an edited summary was judged stale:\n%s", text)
	}
	if !strings.Contains(text, "HAND-EDITED") || strings.Contains(text, "ORPHAN-BODY") {
		t.Errorf("edited/orphan handling:\n%s", text)
	}

	ins, _ := f.inj.Inspect(f.track.ID)
	rows := map[string]map[string]any{}
	for _, item := range f.inj.DetailWire(ins, "")["session_files"].([]any) {
		row := item.(map[string]any)
		rows[row["session_id"].(string)] = row
	}
	if r := rows["20260101-000001"]; r["stale"] != true || r["edited"] != false || r["messages"] != 4 || r["injected"] != true {
		t.Errorf("stale row = %v", r)
	}
	if r := rows["20260101-000002"]; r["edited"] != true || r["stale"] != false {
		t.Errorf("edited row = %v", r)
	}
	if r := rows["20260101-000003"]; r["problem"] != ProblemOrphan || r["member"] != false || r["injected"] != false {
		t.Errorf("orphan row = %v", r)
	}
}

func TestLeavingTheTrackTakesEffectOnTheNextRender(t *testing.T) {
	f := newHistoryFixture(t)
	f.session("20260101-000001", f.track.ID, "will-leave", 2, time.Hour)
	f.session("20260101-000002", f.track.ID, "reader", 2, time.Hour)
	if !strings.Contains(f.text("20260101-000002"), "will-leave") {
		t.Fatal("member not listed")
	}
	f.session("20260101-000001", "", "will-leave", 2, 30*time.Minute)
	if strings.Contains(f.text("20260101-000002"), "will-leave") {
		t.Fatal("a session that left is still listed")
	}
}

func TestBadNameAndOversizedSummaries(t *testing.T) {
	f := newHistoryFixture(t)
	f.session("20260101-000001", f.track.ID, "big", 2, time.Hour)
	f.session("20260101-000002", f.track.ID, "reader", 2, time.Hour)
	writeFile(t, f.store, f.track.ID, "sessions/not a session.md", "x")
	writeFile(t, f.store, f.track.ID, "sessions/20260101-000001.md", strings.Repeat("x", MaxSessionSummaryBytes+1))

	text := f.text("20260101-000002")
	if !strings.Contains(text, "- big（20260101-000001，") || !strings.Contains(text, "有摘要，因篇幅未注入") {
		t.Errorf("oversized summary line:\n%s", text)
	}
	ins, _ := f.inj.Inspect(f.track.ID)
	problems := map[string]bool{}
	for _, item := range f.inj.DetailWire(ins, "20260101-000002")["problems"].([]any) {
		row := item.(map[string]any)
		problems[row["path"].(string)+"="+row["code"].(string)] = true
	}
	if !problems["sessions/not a session.md="+ProblemBadName] || !problems["sessions/20260101-000001.md="+ProblemTooLarge] {
		t.Errorf("problems = %v", problems)
	}
}

func TestBudgetDegradesBodiesFromTheOldest(t *testing.T) {
	f := newHistoryFixture(t)
	// Each body is ~6000 tokens by the estimator's measure; only two fit in 16000.
	big := strings.Repeat("摘要内容", 1500)
	for i, age := range []time.Duration{time.Hour, 2 * time.Hour, 3 * time.Hour} {
		id := "20260101-00000" + string(rune('1'+i))
		f.session(id, f.track.ID, "s"+id, 2, age)
		f.summary(id, 2, id+"-BODY\n"+big)
	}
	text := f.text("")
	if !strings.Contains(text, "20260101-000001-BODY") {
		t.Fatalf("the newest body was not injected:\n%.300s", text)
	}
	if strings.Contains(text, "20260101-000003-BODY") {
		t.Fatal("the oldest body was injected over the budget")
	}
	if !strings.Contains(text, "- s20260101-000003（20260101-000003，") || !strings.Contains(text, "有摘要，因篇幅未注入") {
		t.Errorf("the oldest did not degrade to a directory line")
	}
	ins, _ := f.inj.Inspect(f.track.ID)
	budget := f.inj.DetailWire(ins, "")["history_budget"].(map[string]any)
	if budget["over"] != true || budget["limit"] != HistoryTokenBudget || budget["used"].(int) > HistoryTokenBudget {
		t.Errorf("history_budget = %v", budget)
	}
}

func TestDirectoryCapCountsTheRest(t *testing.T) {
	f := newHistoryFixture(t)
	for i := 0; i < MaxListedSessions+3; i++ {
		f.session(fmt.Sprintf("s-%03d", i), f.track.ID, "", 1, time.Duration(i+1)*time.Minute)
	}
	if text := f.text(""); !strings.Contains(text, "- 还有 3 个更早的会话没有列出") {
		t.Fatalf("no remainder line:\n%s", text)
	}
}

// The first part being over withholds only the first part.
func TestHistorySurvivesAnOverLimitContext(t *testing.T) {
	f := newHistoryFixture(t)
	f.session("20260101-000001", f.track.ID, "other", 2, time.Hour)
	f.summary("20260101-000001", 2, "STILL-HERE")
	writeFile(t, f.store, f.track.ID, "context/huge.md", strings.Repeat("x", MaxContextFileBytes+1))
	rendered := f.inj.RenderFor(f.track.ID, "")
	if !rendered.Over || !strings.Contains(rendered.Text, "STILL-HERE") || !strings.HasSuffix(rendered.Text, disclaimer) {
		t.Fatalf("over=%v text:\n%s", rendered.Over, rendered.Text)
	}
}

func TestParseSummaryHeaders(t *testing.T) {
	good := RenderSummaryFile(SummaryHeader{SessionID: "a", Title: "t--x", Messages: 3}, "body\n")
	parsed := ParseSummary(good)
	if !parsed.Known || parsed.Edited || parsed.Messages() != 3 || parsed.Body != "body" {
		t.Fatalf("good = %+v", parsed)
	}
	if strings.Contains(strings.SplitN(string(good), "\n", 2)[0][4:], "--x") {
		t.Errorf("a title can close the comment early: %s", good)
	}
	edited := ParseSummary([]byte(strings.Replace(string(good), "body", "changed", 1)))
	if !edited.Known || !edited.Edited {
		t.Errorf("edited = %+v", edited)
	}
	for name, raw := range map[string]string{
		"missing": "just a person's notes\n",
		"broken":  summaryMarker + "{not json -->\nbody\n",
	} {
		p := ParseSummary([]byte(raw))
		if p.Known || !p.Edited || p.Messages() != -1 || p.Body == "" {
			t.Errorf("%s = %+v", name, p)
		}
	}
}
