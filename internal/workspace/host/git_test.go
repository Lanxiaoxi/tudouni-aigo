package host

import (
	"os/exec"
	"path/filepath"
	"testing"
)

func gitEntry(h *harness, path string) map[string]any {
	status := h.ok("git_status", nil)
	entries, _ := status["entries"].([]any)
	for _, raw := range entries {
		if e := raw.(map[string]any); e["path"] == path {
			return e
		}
	}
	return nil
}

func TestGitStageAndUnstage(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not on PATH")
	}
	root := t.TempDir()
	runGit(t, root, "init", "-q")
	runGit(t, root, "config", "core.autocrlf", "false")
	writeFile(t, filepath.Join(root, "a.txt"), []byte("x\n"))
	writeFile(t, filepath.Join(root, "b.txt"), []byte("x\n"))

	h := startHost(t, harnessOptions{root: root, disableWatcher: true})
	h.expect("host_init")

	h.ok("git_stage", map[string]any{"paths": []any{"a.txt"}})
	if e := gitEntry(h, "a.txt"); e == nil || e["index"] != "A" {
		t.Fatalf("a.txt after git_stage: %v", e)
	}
	if e := gitEntry(h, "b.txt"); e == nil || e["untracked"] != true {
		t.Fatalf("b.txt must stay untracked: %v", e)
	}

	h.ok("git_stage", map[string]any{"paths": []any{""}})
	if e := gitEntry(h, "b.txt"); e == nil || e["index"] != "A" {
		t.Fatalf("b.txt after staging the workspace: %v", e)
	}

	h.ok("git_unstage", map[string]any{"paths": []any{"a.txt", "b.txt"}})
	for _, p := range []string{"a.txt", "b.txt"} {
		if e := gitEntry(h, p); e == nil || e["untracked"] != true {
			t.Fatalf("%s after git_unstage: %v", p, e)
		}
	}

	h.fail("git_stage", map[string]any{"paths": []any{"../outside"}}, CodePathEscape)
	h.fail("git_stage", map[string]any{"paths": []any{}}, CodeBadRequest)
	h.fail("git_unstage", map[string]any{}, CodeBadRequest)
	h.fail("git_stage", map[string]any{"paths": []any{1}}, CodeBadRequest)
}

func TestGitStageOutsideRepository(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not on PATH")
	}
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "a.txt"), []byte("x\n"))
	h := startHost(t, harnessOptions{root: root, disableWatcher: true})
	h.expect("host_init")
	h.fail("git_stage", map[string]any{"paths": []any{"a.txt"}}, CodeNotGit)
}
