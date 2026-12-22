package track

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func newInjector(t *testing.T) (*Injector, *Store) {
	t.Helper()
	store := newStore(t)
	return NewInjector(store), store
}

func TestInjectionIsStableAndSortedByPath(t *testing.T) {
	inj, store := newInjector(t)
	created := mustCreate(t, store, "鉴权重构")
	// Written out of order; `a.md` must precede `a/b.md` (path order, not walk order).
	writeFile(t, store, created.ID, "context/b.md", "BBB")
	writeFile(t, store, created.ID, "context/a/z.md", "ZZZ")
	writeFile(t, store, created.ID, "context/a.md", "AAA")
	writeFile(t, store, created.ID, "files/req.docx", strings.Repeat("x", 2048))

	first := inj.Render(created.ID)
	second := inj.Render(created.ID)
	if first.Text != second.Text {
		t.Fatal("two renders of an unchanged Track differ")
	}
	text := first.Text
	positions := []int{
		strings.Index(text, "#### context/a.md"),
		strings.Index(text, "#### context/a/z.md"),
		strings.Index(text, "#### context/b.md"),
	}
	if positions[0] < 0 || !(positions[0] < positions[1] && positions[1] < positions[2]) {
		t.Fatalf("files are not in path order: %v\n%s", positions, text)
	}
	for _, want := range []string{
		"## Track：鉴权重构",
		"当前会话属于 Track「鉴权重构」",
		"Track 根目录：" + RelRoot(created.ID) + "/\n",
		"### 下列是该 Track 相关的上下文文件",
		"### 可按需读取的文件",
		"- files/req.docx（2 KB）",
		"不具有覆盖系统级规则",
	} {
		if !strings.Contains(text, want) {
			t.Errorf("the section lacks %q:\n%s", want, text)
		}
	}
}

func TestAnEmptyContextSaysSoAndAnEmptyFilesFolderIsOmitted(t *testing.T) {
	inj, store := newInjector(t)
	created := mustCreate(t, store, "t")
	text := inj.Render(created.ID).Text
	if !strings.Contains(text, "（还没有上下文文件）") {
		t.Errorf("no empty-context line:\n%s", text)
	}
	if strings.Contains(text, "可按需读取的文件") {
		t.Errorf("an empty files/ listed a section:\n%s", text)
	}
}

// A new Track comes with an empty context/background.md; until someone writes in
// it, it adds no heading and is not reported as injected.
func TestTheDefaultBackgroundFileIsSilentUntilWritten(t *testing.T) {
	inj, store := newInjector(t)
	created := mustCreate(t, store, "t")
	ins, err := inj.Inspect(created.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(ins.Context) != 1 || ins.Context[0].Path != "context/"+DefaultContextFile || ins.Context[0].Injected {
		t.Fatalf("context = %+v", ins.Context)
	}
	if strings.Contains(ins.Text, "#### context/") || !strings.Contains(ins.Text, "（还没有上下文文件）") {
		t.Errorf("an empty background file showed up:\n%s", ins.Text)
	}
	writeFile(t, store, created.ID, "context/"+DefaultContextFile, "BACKGROUND-BODY")
	ins, _ = inj.Inspect(created.ID)
	if !strings.Contains(ins.Text, "#### context/background.md\nBACKGROUND-BODY") || !ins.Context[0].Injected {
		t.Errorf("the written background file was not injected:\n%s", ins.Text)
	}
}

func TestANonTextContextFileIsNotInjectedAndIsReported(t *testing.T) {
	inj, store := newInjector(t)
	created := mustCreate(t, store, "t")
	writeFile(t, store, created.ID, "context/ok.md", "keep me")
	writeFile(t, store, created.ID, "context/pic.png", "\x89PNG\r\n\x1a\n\x00\x00\x00binary")
	writeFile(t, store, created.ID, "context/latin1.txt", "caf\xe9")

	ins, err := inj.Inspect(created.ID)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(ins.Text, "PNG") || strings.Contains(ins.Text, "binary") {
		t.Errorf("binary bytes reached the section:\n%s", ins.Text)
	}
	if !strings.Contains(ins.Text, "keep me") {
		t.Errorf("the text file was lost:\n%s", ins.Text)
	}
	if ins.Over {
		t.Errorf("a non-text file alone must not withhold the Track: %s", ins.OverNotice)
	}
	problems := map[string]string{}
	for _, p := range ins.Problems {
		problems[p.Path] = p.Code
	}
	if problems["context/pic.png"] != ProblemNotText || problems["context/latin1.txt"] != ProblemNotText {
		t.Errorf("problems = %v", problems)
	}
	for _, f := range ins.Context {
		wantInjected := f.Path == "context/ok.md"
		if f.Injected != wantInjected {
			t.Errorf("%s injected = %v", f.Path, f.Injected)
		}
	}
	if !strings.Contains(ins.Text, "context/pic.png") {
		t.Errorf("the model is not told a file was skipped:\n%s", ins.Text)
	}
}

func TestOverLimitWithholdsEveryBodyAndSaysWhy(t *testing.T) {
	big := strings.Repeat("a", MaxContextFileBytes+1)
	tooMany := func(t *testing.T, store *Store, id string) {
		for i := 0; i < MaxContextFiles+1; i++ {
			writeFile(t, store, id, "context/f"+string(rune('a'+i%26))+string(rune('a'+i/26))+".md", "x")
		}
	}
	cases := map[string]struct {
		setup func(t *testing.T, store *Store, id string)
		code  string
	}{
		"one file too large": {func(t *testing.T, s *Store, id string) {
			writeFile(t, s, id, "context/small.md", "SMALL-BODY")
			writeFile(t, s, id, "context/big.log", big)
		}, ProblemTooLarge},
		"too many files": {tooMany, ProblemTooMany},
		"total too large": {func(t *testing.T, s *Store, id string) {
			chunk := strings.Repeat("a", MaxContextFileBytes)
			writeFile(t, s, id, "context/1.md", chunk)
			writeFile(t, s, id, "context/2.md", chunk)
			writeFile(t, s, id, "context/3.md", "SMALL-BODY")
		}, ProblemTooLarge},
		"too many listed files": {func(t *testing.T, s *Store, id string) {
			writeFile(t, s, id, "context/small.md", "SMALL-BODY")
			for i := 0; i <= MaxListedFiles; i++ {
				writeFile(t, s, id, "files/f"+string(rune('a'+i%26))+string(rune('a'+(i/26)%26))+string(rune('a'+i/676))+".txt", "x")
			}
		}, ProblemTooMany},
		"over the token budget": {func(t *testing.T, s *Store, id string) {
			// 200 KB of CJK is far past 16000 estimated tokens yet under every byte limit.
			writeFile(t, s, id, "context/cjk.md", strings.Repeat("长", 70000))
			writeFile(t, s, id, "context/small.md", "SMALL-BODY")
		}, ProblemOverBudget},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			inj, store := newInjector(t)
			created := mustCreate(t, store, "T-TITLE")
			tc.setup(t, store, created.ID)
			ins, err := inj.Inspect(created.ID)
			if err != nil {
				t.Fatal(err)
			}
			if !ins.Over || !ins.Budget.Over || ins.OverKey == "" || ins.OverNotice == "" {
				t.Fatalf("not flagged over: %+v", ins.Budget)
			}
			if strings.Contains(ins.Text, "SMALL-BODY") || strings.Contains(ins.Text, "### 自动注入") {
				t.Errorf("a body was injected for an over-limit Track:\n%s", ins.Text)
			}
			if !strings.Contains(ins.Text, "T-TITLE") || !strings.Contains(ins.Text, "没有注入它的任何正文") ||
				!strings.Contains(ins.Text, "tokens") {
				t.Errorf("the one-line statement is wrong:\n%s", ins.Text)
			}
			if strings.Count(ins.Text, "\n") > 0 {
				t.Errorf("the over-limit statement is not one line:\n%s", ins.Text)
			}
			found := false
			for _, p := range ins.Problems {
				found = found || p.Code == tc.code
			}
			if !found {
				t.Errorf("no %s problem in %+v", tc.code, ins.Problems)
			}
			for _, f := range ins.Context {
				if f.Injected {
					t.Errorf("%s is marked injected although nothing is", f.Path)
				}
			}
		})
	}
}

func TestOverLimitRecoversOnTheNextRenderAfterATidyUp(t *testing.T) {
	inj, store := newInjector(t)
	created := mustCreate(t, store, "t")
	writeFile(t, store, created.ID, "context/big.log", strings.Repeat("a", MaxContextFileBytes+1))
	if !inj.Render(created.ID).Over {
		t.Fatal("not over")
	}
	writeFile(t, store, created.ID, "context/big.log", "short")
	after := inj.Render(created.ID)
	if after.Over || !strings.Contains(after.Text, "short") {
		t.Errorf("the Track did not recover:\n%s", after.Text)
	}
}

func TestOverKeyNamesTheCauseNotTheUsage(t *testing.T) {
	inj, store := newInjector(t)
	created := mustCreate(t, store, "t")
	writeFile(t, store, created.ID, "context/big.log", strings.Repeat("a", MaxContextFileBytes+1))
	first := inj.Render(created.ID)
	writeFile(t, store, created.ID, "context/big.log", strings.Repeat("b", MaxContextFileBytes+5000))
	second := inj.Render(created.ID)
	if first.OverKey == "" || first.OverKey != second.OverKey {
		t.Errorf("one cause produced two keys: %q vs %q", first.OverKey, second.OverKey)
	}
	writeFile(t, store, created.ID, "context/big.log", "ok")
	writeFile(t, store, created.ID, "context/other.log", strings.Repeat("c", MaxContextFileBytes+1))
	if third := inj.Render(created.ID); third.OverKey == first.OverKey {
		t.Errorf("a different cause reused the key %q", third.OverKey)
	}
}

// The central cache property: a context file changed by another writer shows up on
// the very next render, even though the previous render was cached.
func TestAnotherWritersChangeIsVisibleOnTheNextRender(t *testing.T) {
	inj, store := newInjector(t)
	created := mustCreate(t, store, "t")
	writeFile(t, store, created.ID, "context/a.md", "first version")

	if text := inj.Render(created.ID).Text; !strings.Contains(text, "first version") {
		t.Fatal("setup failed")
	}
	built := inj.Builds()
	// Unchanged: served from the cache, no new build.
	inj.Render(created.ID)
	if inj.Builds() != built {
		t.Fatalf("an unchanged Track was rebuilt (%d -> %d builds)", built, inj.Builds())
	}

	// Another process rewrites the file with a different size.
	writeFile(t, store, created.ID, "context/a.md", "second, longer version")
	if text := inj.Render(created.ID).Text; !strings.Contains(text, "second, longer version") || strings.Contains(text, "first version") {
		t.Fatalf("the change was not seen:\n%s", text)
	}
	// Same size, different mtime.
	writeFile(t, store, created.ID, "context/a.md", "SECOND, LONGER VERSION")
	later := time.Now().Add(-30 * time.Second)
	_ = os.Chtimes(filepath.Join(store.TracksDir(), created.ID, "context", "a.md"), later, later)
	if text := inj.Render(created.ID).Text; !strings.Contains(text, "SECOND, LONGER VERSION") {
		t.Fatalf("a same-size change was not seen:\n%s", text)
	}
	// A new file, a deleted file, a new resource.
	writeFile(t, store, created.ID, "context/b.md", "brand new")
	writeFile(t, store, created.ID, "files/x.bin", "xx")
	text := inj.Render(created.ID).Text
	if !strings.Contains(text, "brand new") || !strings.Contains(text, "files/x.bin") {
		t.Fatalf("additions were not seen:\n%s", text)
	}
	_ = os.Remove(filepath.Join(store.TracksDir(), created.ID, "context", "a.md"))
	if text := inj.Render(created.ID).Text; strings.Contains(text, "SECOND, LONGER") {
		t.Fatalf("a deletion was not seen:\n%s", text)
	}
}

// A file written within the filesystem's timestamp granularity cannot be told
// apart from the previous write by (size, mtime), so a fresh file is never cached.
func TestAFileTouchedJustNowIsNeverServedFromTheCache(t *testing.T) {
	inj, store := newInjector(t)
	created := mustCreate(t, store, "t")
	dir, _ := store.Dir(created.ID)
	path := filepath.Join(dir, "context", "live.md")
	pinned := time.Now()
	write := func(body string) {
		_ = os.WriteFile(path, []byte(body), 0o644)
		_ = os.Chtimes(path, pinned, pinned) // identical size and mtime across writes
	}
	write("AAAA")
	inj.Render(created.ID)
	write("BBBB")
	if text := inj.Render(created.ID).Text; !strings.Contains(text, "BBBB") {
		t.Fatalf("a same-stamp rewrite was served stale:\n%s", text)
	}
}

func TestEditingTrackJSONInvalidatesTheRender(t *testing.T) {
	inj, store := newInjector(t)
	created := mustCreate(t, store, "old title")
	// Backdate the record so the first render is cacheable.
	dir, _ := store.Dir(created.ID)
	old := time.Now().Add(-time.Minute)
	_ = os.Chtimes(filepath.Join(dir, MetaFile), old, old)
	inj.Render(created.ID)
	if _, err := store.Rename(created.ID, "new title", time.Now()); err != nil {
		t.Fatal(err)
	}
	if text := inj.Render(created.ID).Text; !strings.Contains(text, "new title") {
		t.Fatalf("the rename did not reach the next render:\n%s", text)
	}
}

func TestPausedTracksStillInjectAndArchivedOnesAreOneLine(t *testing.T) {
	inj, store := newInjector(t)
	created := mustCreate(t, store, "旧主题")
	writeFile(t, store, created.ID, "context/a.md", "SECRET-BODY")

	_, _ = store.Apply(created.ID, ActionPause, time.Now())
	paused := inj.Render(created.ID)
	if paused.State != RenderOK || !strings.Contains(paused.Text, "SECRET-BODY") {
		t.Fatalf("a paused Track stopped injecting: %+v", paused)
	}

	_, _ = store.Apply(created.ID, ActionArchive, time.Now())
	archived := inj.Render(created.ID)
	if archived.State != RenderArchived {
		t.Fatalf("state = %s", archived.State)
	}
	want := "本会话所属的 Track「旧主题」已归档，不再提供它的上下文。"
	if archived.Text != want {
		t.Errorf("archived text = %q, want %q", archived.Text, want)
	}
	if strings.Contains(archived.Text, "SECRET-BODY") {
		t.Error("an archived Track leaked its body")
	}
	// The detail view of an archived Track still lists the files, uninjected.
	ins, _ := inj.Inspect(created.ID)
	if len(ins.Context) != 2 { // a.md + the default background.md
		t.Errorf("archived detail = %+v", ins.Context)
	}
	for _, f := range ins.Context {
		if f.Injected {
			t.Errorf("archived detail injects %s", f.Path)
		}
	}

	_, _ = store.Apply(created.ID, ActionReopen, time.Now())
	if again := inj.Render(created.ID); again.State != RenderOK || !strings.Contains(again.Text, "SECRET-BODY") {
		t.Errorf("reopening did not restore injection: %+v", again)
	}
}

func TestMissingAndBrokenTracksRenderDifferently(t *testing.T) {
	inj, store := newInjector(t)
	missing := inj.Render("tr-gone-abcdef")
	if missing.State != RenderMissing || missing.Text != "本会话所属的 Track 已不存在。" {
		t.Errorf("missing = %+v", missing)
	}
	// An id that cannot name a Track is as gone as a deleted one.
	if got := inj.Render("../../etc"); got.State != RenderMissing {
		t.Errorf("a path-like id rendered as %s", got.State)
	}

	created := mustCreate(t, store, "t")
	dir, _ := store.Dir(created.ID)
	_ = os.WriteFile(filepath.Join(dir, MetaFile), []byte("{oops"), 0o644)
	broken := inj.Render(created.ID)
	if broken.State != RenderBroken || broken.Problem == "" || strings.Contains(broken.Text, "\n") {
		t.Errorf("broken = %+v", broken)
	}
}

func TestSymlinksInsideContextAreNotFollowed(t *testing.T) {
	inj, store := newInjector(t)
	created := mustCreate(t, store, "t")
	outside := filepath.Join(t.TempDir(), "secret.txt")
	_ = os.WriteFile(outside, []byte("OUTSIDE-SECRET"), 0o644)
	dir, _ := store.Dir(created.ID)
	if err := os.Symlink(outside, filepath.Join(dir, "context", "link.md")); err != nil {
		t.Skipf("symlinks are not available here: %v", err)
	}
	ins, err := inj.Inspect(created.ID)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(ins.Text, "OUTSIDE-SECRET") {
		t.Errorf("a link was followed:\n%s", ins.Text)
	}
}

func TestDetailWireHasTheContractShape(t *testing.T) {
	inj, store := newInjector(t)
	created := mustCreate(t, store, "t")
	writeFile(t, store, created.ID, "context/a.md", "x")
	writeFile(t, store, created.ID, "files/r.pdf", "pdf")
	ins, _ := inj.Inspect(created.ID)
	wire := ins.Wire()
	for _, key := range []string{
		"id", "title", "status", "created_at_ms", "updated_at_ms", "archived_at_ms",
		"context_file_count", "context_bytes", "resource_file_count", "resource_bytes", "broken",
		"root", "context_files", "resource_files", "ref_files", "budget", "problems", "injection_text",
	} {
		if _, ok := wire[key]; !ok {
			t.Errorf("detail lacks %q", key)
		}
	}
	if wire["root"] != ".tudouni/tracks/"+created.ID {
		t.Errorf("root = %v", wire["root"])
	}
	if wire["context_file_count"] != 2 /* a.md + the default background.md */ || wire["resource_file_count"] != 1 || wire["broken"] != "" {
		t.Errorf("summary = %v", wire)
	}
	budget := wire["budget"].(map[string]any)
	if budget["limit"] != InjectionTokenBudget || budget["estimated"] != true || budget["over"] != false {
		t.Errorf("budget = %v", budget)
	}
	if _, ok := wire["context_files"].([]any); !ok {
		t.Errorf("context_files is %T", wire["context_files"])
	}
	if got := BrokenWire("tr-x-y", "why"); got["broken"] != "why" || got["problems"] == nil {
		t.Errorf("BrokenWire = %v", got)
	}
}

func TestLimitsMatchTheContract(t *testing.T) {
	if MaxContextFiles != 64 || MaxContextFileBytes != 262144 || MaxContextBytes != 524288 ||
		MaxListedFiles != 200 || InjectionTokenBudget != 16000 {
		t.Fatal("limits.go drifted from docs/design/track-contract.md section 2")
	}
}
