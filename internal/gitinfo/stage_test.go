package gitinfo

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func entryOf(t *testing.T, dir, path string) (Entry, bool) {
	t.Helper()
	status, err := GetStatus(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	entries := status.Entries
	if !status.Repo {
		entries = nil
		for _, r := range status.Repos {
			entries = append(entries, r.Entries...)
		}
	}
	for _, e := range entries {
		if e.Path == path {
			return e, true
		}
	}
	return Entry{}, false
}

func TestStageAndUnstageOneFile(t *testing.T) {
	dir := newRepo(t)
	write(t, filepath.Join(dir, "a.txt"), "one\n")
	write(t, filepath.Join(dir, "b.txt"), "one\n")
	git(t, dir, "add", ".")
	git(t, dir, "commit", "-q", "-m", "init")
	write(t, filepath.Join(dir, "a.txt"), "two\n")
	write(t, filepath.Join(dir, "b.txt"), "two\n")
	write(t, filepath.Join(dir, "new file.txt"), "new\n")

	ctx := context.Background()
	if err := Stage(ctx, dir, []string{"a.txt", "new file.txt"}); err != nil {
		t.Fatal(err)
	}
	if e, _ := entryOf(t, dir, "a.txt"); e.Index != "M" || e.Worktree != "." {
		t.Fatalf("a.txt after stage: %+v", e)
	}
	if e, _ := entryOf(t, dir, "new file.txt"); e.Index != "A" || e.Untracked {
		t.Fatalf("new file.txt after stage: %+v", e)
	}
	// Only what was named is staged.
	if e, _ := entryOf(t, dir, "b.txt"); e.Index != "." || e.Worktree != "M" {
		t.Fatalf("b.txt must stay unstaged: %+v", e)
	}

	if err := Unstage(ctx, dir, []string{"a.txt", "new file.txt"}); err != nil {
		t.Fatal(err)
	}
	if e, _ := entryOf(t, dir, "a.txt"); e.Index != "." || e.Worktree != "M" {
		t.Fatalf("a.txt after unstage: %+v", e)
	}
	if e, _ := entryOf(t, dir, "new file.txt"); !e.Untracked {
		t.Fatalf("new file.txt after unstage must be untracked again: %+v", e)
	}
	// The working tree is never touched.
	if data, _ := os.ReadFile(filepath.Join(dir, "a.txt")); string(data) != "two\n" {
		t.Fatalf("working tree changed: %q", data)
	}
}

func TestStageDeletionAndStageAll(t *testing.T) {
	dir := newRepo(t)
	write(t, filepath.Join(dir, "gone.txt"), "x\n")
	write(t, filepath.Join(dir, "sub", "k.txt"), "x\n")
	git(t, dir, "add", ".")
	git(t, dir, "commit", "-q", "-m", "init")
	if err := os.Remove(filepath.Join(dir, "gone.txt")); err != nil {
		t.Fatal(err)
	}
	write(t, filepath.Join(dir, "sub", "k.txt"), "y\n")
	write(t, filepath.Join(dir, "sub", "n.txt"), "n\n")

	ctx := context.Background()
	if err := Stage(ctx, dir, []string{"gone.txt"}); err != nil {
		t.Fatal(err)
	}
	if e, _ := entryOf(t, dir, "gone.txt"); e.Index != "D" {
		t.Fatalf("deletion not staged: %+v", e)
	}
	// "" is the workspace: everything below it.
	if err := Stage(ctx, dir, []string{""}); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{"sub/k.txt", "sub/n.txt"} {
		if e, _ := entryOf(t, dir, p); e.Index == "." || e.Worktree != "." || e.Untracked {
			t.Fatalf("%s not staged by stage-all: %+v", p, e)
		}
	}
	if err := Unstage(ctx, dir, []string{""}); err != nil {
		t.Fatal(err)
	}
	if e, _ := entryOf(t, dir, "sub/n.txt"); !e.Untracked {
		t.Fatalf("unstage-all must leave n.txt untracked: %+v", e)
	}
}

func TestUnstageOnUnbornBranch(t *testing.T) {
	dir := newRepo(t)
	write(t, filepath.Join(dir, "a.txt"), "x\n")
	ctx := context.Background()
	if err := Stage(ctx, dir, []string{"a.txt"}); err != nil {
		t.Fatal(err)
	}
	if e, _ := entryOf(t, dir, "a.txt"); e.Index != "A" {
		t.Fatalf("stage on unborn: %+v", e)
	}
	if err := Unstage(ctx, dir, []string{"a.txt"}); err != nil {
		t.Fatal(err)
	}
	if e, _ := entryOf(t, dir, "a.txt"); !e.Untracked {
		t.Fatalf("unstage on unborn: %+v", e)
	}
}

func TestStageTreatsNamesLiterally(t *testing.T) {
	dir := newRepo(t)
	write(t, filepath.Join(dir, "keep.txt"), "x\n")
	// `[b]` is a glob class matching "b"; `*` would be clearer but is not a legal
	// file name character on Windows.
	write(t, filepath.Join(dir, "a[b].txt"), "x\n")
	write(t, filepath.Join(dir, "ab.txt"), "x\n")
	git(t, dir, "add", "keep.txt")
	git(t, dir, "commit", "-q", "-m", "init")
	if err := Stage(context.Background(), dir, []string{"a[b].txt"}); err != nil {
		t.Fatal(err)
	}
	if e, _ := entryOf(t, dir, "ab.txt"); !e.Untracked {
		t.Fatalf("a glob must not have matched ab.txt: %+v", e)
	}
	if e, _ := entryOf(t, dir, "a[b].txt"); e.Index != "A" {
		t.Fatalf("the literal name was not staged: %+v", e)
	}
}

func TestStageInNestedRepositories(t *testing.T) {
	needGit(t)
	ws := t.TempDir()
	one := filepath.Join(ws, "one")
	two := filepath.Join(ws, "group", "two")
	for _, d := range []string{one, two} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
		git(t, d, "init", "-q")
		write(t, filepath.Join(d, "f.txt"), "x\n")
	}
	ctx := context.Background()
	if err := Stage(ctx, ws, []string{"one/f.txt", "group/two"}); err != nil {
		t.Fatal(err)
	}
	if e, _ := entryOf(t, ws, "one/f.txt"); e.Index != "A" {
		t.Fatalf("one/f.txt: %+v", e)
	}
	if e, _ := entryOf(t, ws, "group/two/f.txt"); e.Index != "A" {
		t.Fatalf("group/two/f.txt (staged via its repository root): %+v", e)
	}
	if err := Stage(ctx, ws, []string{"loose.txt"}); !errors.Is(err, ErrNotRepo) {
		t.Fatalf("a path in no repository: %v, want ErrNotRepo", err)
	}
	if err := Stage(ctx, ws, []string{""}); !errors.Is(err, ErrNotRepo) {
		t.Fatalf("the non-repository workspace itself: %v, want ErrNotRepo", err)
	}
}

func TestStageRejectsBadPaths(t *testing.T) {
	dir := newRepo(t)
	ctx := context.Background()
	for _, p := range []string{"../x", "/abs", "a/../../x"} {
		if err := Stage(ctx, dir, []string{p}); !errors.Is(err, ErrBadPath) {
			t.Fatalf("%q: %v, want ErrBadPath", p, err)
		}
	}
	if err := Stage(ctx, dir, nil); !errors.Is(err, ErrBadPath) {
		t.Fatalf("empty list: %v, want ErrBadPath", err)
	}
}
