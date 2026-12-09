package host

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

func TestFsWriteReplacesContentAndReportsTheNewVersion(t *testing.T) {
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "a.txt"), []byte("old\r\n"))
	h := startHost(t, harnessOptions{root: root, disableWatcher: true})
	init := h.expect("host_init")
	caps := init["workspace_capabilities"].(map[string]any)
	if caps["file_write"] != true {
		t.Fatalf("host_init should announce file_write: %v", caps)
	}

	read := h.ok("fs_read", map[string]any{"path": "a.txt"})
	entry := h.ok("fs_write", map[string]any{
		"path": "a.txt", "content": "new\r\ncontent\r\n",
		"base_mtime_ms": read["mtime_ms"], "base_size": read["size"],
	})
	got, err := os.ReadFile(filepath.Join(root, "a.txt"))
	if err != nil || string(got) != "new\r\ncontent\r\n" {
		t.Fatalf("content on disk = %q, %v (bytes must be written as sent)", got, err)
	}
	if entry["path"] != "a.txt" || entry["size"].(float64) != 14 || entry["kind"] != "file" {
		t.Fatalf("fs_write answer: %v", entry)
	}
	// No temporary file is left next to the target.
	items, _ := os.ReadDir(root)
	if len(items) != 1 {
		t.Fatalf("leftovers after a save: %v", items)
	}
}

func TestFsWriteRefusesAStaleBase(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "a.txt")
	writeFile(t, path, []byte("v1"))
	h := startHost(t, harnessOptions{root: root, disableWatcher: true})
	h.expect("host_init")

	read := h.ok("fs_read", map[string]any{"path": "a.txt"})
	// Somebody else changes the file: a different size, and a different mtime.
	writeFile(t, path, []byte("changed by the agent"))
	later := time.Now().Add(2 * time.Second)
	if err := os.Chtimes(path, later, later); err != nil {
		t.Fatal(err)
	}

	h.fail("fs_write", map[string]any{
		"path": "a.txt", "content": "mine",
		"base_mtime_ms": read["mtime_ms"], "base_size": read["size"],
	}, CodeConflict)
	if got, _ := os.ReadFile(path); string(got) != "changed by the agent" {
		t.Fatalf("a conflicting write must not touch the file, got %q", got)
	}
	// Without a base the caller has chosen to overwrite.
	h.ok("fs_write", map[string]any{"path": "a.txt", "content": "mine"})
	if got, _ := os.ReadFile(path); string(got) != "mine" {
		t.Fatalf("overwrite: %q", got)
	}
}

func TestFsWriteRefusals(t *testing.T) {
	parent := t.TempDir()
	root := filepath.Join(parent, "ws")
	writeFile(t, filepath.Join(root, "a.txt"), []byte("a"))
	writeFile(t, filepath.Join(parent, "secret.txt"), []byte("secret"))
	if err := os.MkdirAll(filepath.Join(root, "dir"), 0o755); err != nil {
		t.Fatal(err)
	}
	h := startHost(t, harnessOptions{root: root, disableWatcher: true})
	h.expect("host_init")

	h.fail("fs_write", map[string]any{"path": "../secret.txt", "content": "x"}, CodePathEscape)
	h.fail("fs_write", map[string]any{"path": "missing.txt", "content": "x"}, CodeNotFound)
	h.fail("fs_write", map[string]any{"path": "dir", "content": "x"}, CodeBadRequest)
	h.fail("fs_write", map[string]any{"path": "", "content": "x"}, CodeBadRequest)
	h.fail("fs_write", map[string]any{"path": "a.txt"}, CodeBadRequest)
	h.fail("fs_write", map[string]any{"path": "a.txt", "content": 5}, CodeBadRequest)
	if got, _ := os.ReadFile(filepath.Join(parent, "secret.txt")); string(got) != "secret" {
		t.Fatalf("the file outside the workspace changed: %q", got)
	}
}

func TestFsCreateFilesAndDirectories(t *testing.T) {
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "taken.txt"), []byte("keep"))
	h := startHost(t, harnessOptions{root: root, disableWatcher: true})
	h.expect("host_init")

	file := h.ok("fs_create", map[string]any{"path": "src/util/new.go"})
	if file["kind"] != "file" || file["path"] != "src/util/new.go" || file["size"].(float64) != 0 {
		t.Fatalf("created file: %v", file)
	}
	dir := h.ok("fs_create", map[string]any{"path": "docs", "kind": "dir"})
	if dir["kind"] != "dir" {
		t.Fatalf("created dir: %v", dir)
	}
	if info, err := os.Stat(filepath.Join(root, "docs")); err != nil || !info.IsDir() {
		t.Fatalf("docs is not a directory: %v", err)
	}

	h.fail("fs_create", map[string]any{"path": "taken.txt"}, CodeExists)
	h.fail("fs_create", map[string]any{"path": "docs", "kind": "dir"}, CodeExists)
	h.fail("fs_create", map[string]any{"path": "x", "kind": "socket"}, CodeBadRequest)
	h.fail("fs_create", map[string]any{"path": "."}, CodeBadRequest)
	h.fail("fs_create", map[string]any{"path": "../out.txt"}, CodePathEscape)
	if got, _ := os.ReadFile(filepath.Join(root, "taken.txt")); string(got) != "keep" {
		t.Fatalf("create over an existing file truncated it: %q", got)
	}
}

func TestFsRename(t *testing.T) {
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "a.txt"), []byte("a"))
	writeFile(t, filepath.Join(root, "b.txt"), []byte("b"))
	writeFile(t, filepath.Join(root, "pkg", "x.go"), []byte("x"))
	h := startHost(t, harnessOptions{root: root, disableWatcher: true})
	h.expect("host_init")

	moved := h.ok("fs_rename", map[string]any{"from": "a.txt", "to": "sub/c.txt"})
	if moved["path"] != "sub/c.txt" {
		t.Fatalf("rename answer: %v", moved)
	}
	if got, _ := os.ReadFile(filepath.Join(root, "sub", "c.txt")); string(got) != "a" {
		t.Fatalf("renamed content: %q", got)
	}
	if _, err := os.Stat(filepath.Join(root, "a.txt")); !os.IsNotExist(err) {
		t.Fatalf("the old name is still there: %v", err)
	}

	h.fail("fs_rename", map[string]any{"from": "b.txt", "to": "sub/c.txt"}, CodeExists)
	h.fail("fs_rename", map[string]any{"from": "nope.txt", "to": "z.txt"}, CodeNotFound)
	h.fail("fs_rename", map[string]any{"from": "pkg", "to": "pkg/inner"}, CodeBadRequest)
	h.fail("fs_rename", map[string]any{"from": "b.txt", "to": "b.txt"}, CodeBadRequest)
	h.fail("fs_rename", map[string]any{"from": "b.txt", "to": "../b.txt"}, CodePathEscape)
	h.fail("fs_rename", map[string]any{"from": "", "to": "elsewhere"}, CodeBadRequest)

	// A directory moves with its content.
	h.ok("fs_rename", map[string]any{"from": "pkg", "to": "lib"})
	if got, _ := os.ReadFile(filepath.Join(root, "lib", "x.go")); string(got) != "x" {
		t.Fatalf("directory rename: %q", got)
	}

	// A case-only rename is allowed even where the filesystem folds case.
	h.ok("fs_rename", map[string]any{"from": "b.txt", "to": "B.txt"})
	items, _ := os.ReadDir(root)
	found := false
	for _, item := range items {
		if item.Name() == "B.txt" {
			found = true
		}
	}
	if !found {
		t.Fatalf("case-only rename did not take effect: %v", items)
	}
}

func TestFsDelete(t *testing.T) {
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "a.txt"), []byte("a"))
	writeFile(t, filepath.Join(root, "tree", "deep", "f.txt"), []byte("f"))
	h := startHost(t, harnessOptions{root: root, disableWatcher: true})
	h.expect("host_init")

	h.ok("fs_delete", map[string]any{"path": "a.txt"})
	h.ok("fs_delete", map[string]any{"path": "tree"})
	for _, name := range []string{"a.txt", "tree"} {
		if _, err := os.Stat(filepath.Join(root, name)); !os.IsNotExist(err) {
			t.Fatalf("%s still exists: %v", name, err)
		}
	}
	h.fail("fs_delete", map[string]any{"path": "a.txt"}, CodeNotFound)
	h.fail("fs_delete", map[string]any{"path": ""}, CodeBadRequest)
	h.fail("fs_delete", map[string]any{"path": "."}, CodeBadRequest)
	h.fail("fs_delete", map[string]any{"path": ".."}, CodePathEscape)
	if _, err := os.Stat(root); err != nil {
		t.Fatalf("the workspace root is gone: %v", err)
	}
}

// TestFsDeleteKeepsLinkTargets: deleting a directory that contains a link to
// somewhere outside removes the link, never what it points at.
func TestFsDeleteKeepsLinkTargets(t *testing.T) {
	parent := t.TempDir()
	root := filepath.Join(parent, "ws")
	outside := filepath.Join(parent, "outside")
	writeFile(t, filepath.Join(outside, "precious.txt"), []byte("keep"))
	if err := os.MkdirAll(filepath.Join(root, "tree"), 0o755); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(root, "tree", "link")
	if err := os.Symlink(outside, link); err != nil {
		if runtime.GOOS == "windows" {
			if out, jerr := exec.Command("cmd", "/c", "mklink", "/J", link, outside).CombinedOutput(); jerr != nil {
				t.Skipf("cannot create a symlink or junction here: %v / %v %s", err, jerr, out)
			}
		} else {
			t.Skipf("cannot create a symlink here: %v", err)
		}
	}
	h := startHost(t, harnessOptions{root: root, disableWatcher: true})
	h.expect("host_init")

	// Through the link is refused outright.
	h.fail("fs_delete", map[string]any{"path": "tree/link/precious.txt"}, CodePathEscape)
	h.fail("fs_write", map[string]any{"path": "tree/link/precious.txt", "content": "x"}, CodePathEscape)

	h.ok("fs_delete", map[string]any{"path": "tree"})
	if got, err := os.ReadFile(filepath.Join(outside, "precious.txt")); err != nil || string(got) != "keep" {
		t.Fatalf("the link target was touched: %q %v", got, err)
	}
}
