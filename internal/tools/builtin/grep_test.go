package builtin

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Lanxiaoxi/tudouni-aigo/internal/paths"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/tools"
)

// newGrepWorkspace makes a workspace holding the given files and returns the
// grep tool bound to it. The vendored ripgrep is found through TUDOUNI_HOME
// pointed at the repository root; a platform without a vendored build skips,
// because the tool is not registered there at all.
func newGrepWorkspace(t *testing.T, files map[string]string) tools.Tool {
	t.Helper()
	repoRoot, err := filepath.Abs(filepath.Join("..", "..", ".."))
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv(paths.EnvHome, repoRoot)

	root := t.TempDir()
	for name, body := range files {
		full := filepath.Join(root, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	workspace, err := tools.NewWorkspace(root)
	if err != nil {
		t.Fatal(err)
	}
	tool, ok := NewGrep(workspace)
	if !ok {
		t.Skip("no vendored ripgrep for this platform")
	}
	return tool
}

// A file path is searched rather than refused: the model asking "where in this
// file" is a question ripgrep answers directly, and the line numbers it gets
// back are what let the next read_file be a range.
func TestGrepSearchesASingleFile(t *testing.T) {
	tool := newGrepWorkspace(t, map[string]string{
		"src/a.go":     "package a\nfunc Target() {}\n",
		"src/other.go": "package a\nfunc Target() {}\n",
	})

	got := call(t, tool, map[string]any{"pattern": "func Target", "path": "src/a.go"})

	if strings.Contains(got, "不是目录") {
		t.Fatalf("a file path was refused:\n%s", got)
	}
	if !strings.Contains(got, "src/a.go") || !strings.Contains(got, "2:") {
		t.Fatalf("the hit in the file, with its line number, is missing:\n%s", got)
	}
	if strings.Contains(got, "other.go") {
		t.Fatalf("a file search leaked into its siblings:\n%s", got)
	}
}

// include cannot filter a file named on the command line (ripgrep ignores -g
// there), so it is dropped rather than silently doing nothing — and a glob that
// does not match the file's name must not turn a hit into "no matches".
func TestGrepIgnoresIncludeForASingleFile(t *testing.T) {
	tool := newGrepWorkspace(t, map[string]string{"a.go": "needle\n"})

	got := call(t, tool, map[string]any{"pattern": "needle", "path": "a.go", "include": "*.py"})

	if !strings.Contains(got, "a.go") || !strings.Contains(got, "1:") {
		t.Fatalf("include suppressed a hit in an explicitly named file:\n%s", got)
	}
}

// No hit in a single file is the ordinary "no matches" answer, not an error.
func TestGrepSingleFileWithoutMatches(t *testing.T) {
	tool := newGrepWorkspace(t, map[string]string{"a.go": "hay\n"})

	got := call(t, tool, map[string]any{"pattern": "needle", "path": "a.go"})

	if !strings.Contains(got, "没有匹配") {
		t.Fatalf("an empty search of one file was not reported as no matches:\n%s", got)
	}
}

// Directory searches keep honouring include: dropping it is only for files.
func TestGrepDirectoryStillHonoursInclude(t *testing.T) {
	tool := newGrepWorkspace(t, map[string]string{
		"a.go": "needle\n",
		"b.py": "needle\n",
	})

	got := call(t, tool, map[string]any{"pattern": "needle", "path": ".", "include": "*.py"})

	if !strings.Contains(got, "b.py") || strings.Contains(got, "a.go") {
		t.Fatalf("include no longer filters a directory search:\n%s", got)
	}
}

// A missing path is still named as missing.
func TestGrepMissingPath(t *testing.T) {
	tool := newGrepWorkspace(t, map[string]string{"a.go": "x\n"})

	got := call(t, tool, map[string]any{"pattern": "x", "path": "nope.go"})

	if !strings.Contains(got, "路径不存在") {
		t.Fatalf("a missing path was not reported:\n%s", got)
	}
}
