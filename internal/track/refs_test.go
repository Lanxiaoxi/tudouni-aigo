package track

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func writeWorkspaceFile(t *testing.T, store *Store, rel, content string) string {
	t.Helper()
	path := filepath.Join(store.Root(), filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-time.Minute)
	_ = os.Chtimes(path, old, old)
	return path
}

// backdateRefs keeps the render cache honest in tests: a refs.json written just
// now is (correctly) never cached.
func backdateRefs(t *testing.T, store *Store, id string) {
	t.Helper()
	dir, _ := store.Dir(id)
	old := time.Now().Add(-time.Minute)
	_ = os.Chtimes(filepath.Join(dir, RefsFile), old, old)
}

func TestRefPathsAreWorkspaceRelativeAndOutsideTheControlPlane(t *testing.T) {
	for _, bad := range []string{"", "/abs.md", "C:/x.md", `docs\a.md`, "../up.md", "docs/../a.md", "a//b.md",
		".tudouni/tracks/x/context/a.md", ".TUDOUNI/a.md", "a\nb.md"} {
		if _, err := NormalizeRefPath(bad); codeOf(err) != CodeBadPath {
			t.Errorf("NormalizeRefPath(%q) = %v, want bad_path", bad, err)
		}
	}
	if rel, err := NormalizeRefPath(" docs/design/a.md "); err != nil || rel != "docs/design/a.md" {
		t.Errorf("got %q, %v", rel, err)
	}
}

func TestAReferenceIsListedByPathAndFollowsItsSource(t *testing.T) {
	inj, store := newInjector(t)
	created := mustCreate(t, store, "t")
	writeWorkspaceFile(t, store, "docs/design/spec.md", "SPEC-BODY-v1")
	if err := store.AddRef(created.ID, "docs/design/spec.md", time.Now()); err != nil {
		t.Fatal(err)
	}
	backdateRefs(t, store, created.ID)
	ins, err := inj.Inspect(created.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(ins.Text, "### 引用的工作区文件") || !strings.Contains(ins.Text, "- docs/design/spec.md（12 B）") {
		t.Fatalf("the manifest lacks the reference:\n%s", ins.Text)
	}
	if strings.Contains(ins.Text, "SPEC-BODY") {
		t.Fatal("a reference's content was quoted: it is to be read on demand, never injected")
	}
	refs := ins.Wire()["ref_files"].([]any)
	if len(refs) != 1 || refs[0].(map[string]any)["missing"] != false {
		t.Fatalf("ref_files = %v", refs)
	}

	// The source grows: the size in the manifest follows, no copy to resync.
	writeWorkspaceFile(t, store, "docs/design/spec.md", "SPEC-BODY-v2-longer")
	ins, _ = inj.Inspect(created.ID)
	if !strings.Contains(ins.Text, "- docs/design/spec.md（19 B）") {
		t.Fatalf("the render did not follow the source:\n%s", ins.Text)
	}

	// The source is gone: said in the manifest and in problems, never silently dropped.
	os.Remove(filepath.Join(store.Root(), "docs", "design", "spec.md"))
	ins, _ = inj.Inspect(created.ID)
	if !strings.Contains(ins.Text, "docs/design/spec.md：引用失效") {
		t.Fatalf("a missing reference was not said:\n%s", ins.Text)
	}
	found := false
	for _, p := range ins.Problems {
		found = found || (p.Code == ProblemMissing && p.Path == "docs/design/spec.md")
	}
	if !found || ins.Over {
		t.Errorf("problems = %v, over = %v (a missing reference must not withhold the Track)", ins.Problems, ins.Over)
	}
}

func TestAddRefRefusesWhatCannotBeReferenced(t *testing.T) {
	store := newStore(t)
	created := mustCreate(t, store, "t")
	if code := codeOf(store.AddRef(created.ID, "nope.md", time.Now())); code != CodeBadPath {
		t.Errorf("a missing file: %q", code)
	}
	os.MkdirAll(filepath.Join(store.Root(), "adir"), 0o755)
	if code := codeOf(store.AddRef(created.ID, "adir", time.Now())); code != CodeBadPath {
		t.Errorf("a directory: %q", code)
	}
	writeWorkspaceFile(t, store, "a.md", "x")
	if err := store.AddRef(created.ID, "a.md", time.Now()); err != nil {
		t.Fatal(err)
	}
	if err := store.AddRef(created.ID, "a.md", time.Now()); err != nil {
		t.Errorf("adding twice is a no-op success: %v", err)
	}
	dir, _ := store.Dir(created.ID)
	refs, problem := readRefs(dir)
	if problem != "" || len(refs) != 1 {
		t.Fatalf("refs = %v, %q", refs, problem)
	}
	if err := store.RemoveRef(created.ID, "a.md"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(store.Root(), "a.md")); err != nil {
		t.Error("removing a reference touched the file")
	}
	if refs, _ := readRefs(dir); len(refs) != 0 {
		t.Errorf("refs after remove = %v", refs)
	}
	if _, err := store.Apply(created.ID, ActionArchive, time.Now()); err != nil {
		t.Fatal(err)
	}
	if code := codeOf(store.AddRef(created.ID, "a.md", time.Now())); code != CodeBadState {
		t.Errorf("archived: %q", code)
	}
}

func TestAnUnreadableRefsFileIsReportedAndNeverOverwritten(t *testing.T) {
	inj, store := newInjector(t)
	created := mustCreate(t, store, "t")
	writeFile(t, store, created.ID, RefsFile, "{not json")
	writeWorkspaceFile(t, store, "a.md", "x")
	ins, _ := inj.Inspect(created.ID)
	found := false
	for _, p := range ins.Problems {
		found = found || (p.Path == RefsFile && p.Code == ProblemUnreadable)
	}
	if !found || ins.Over {
		t.Errorf("problems = %v, over = %v", ins.Problems, ins.Over)
	}
	if code := codeOf(store.AddRef(created.ID, "a.md", time.Now())); code != CodeBroken {
		t.Errorf("AddRef over a broken refs.json: %q", code)
	}
	dir, _ := store.Dir(created.ID)
	if raw, _ := os.ReadFile(filepath.Join(dir, RefsFile)); string(raw) != "{not json" {
		t.Error("the broken refs.json was overwritten")
	}
}
