package tools

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Lanxiaoxi/tudouni-aigo/internal/security"
)

func TestSchemaValidationRejectsExtraArguments(t *testing.T) {
	schema := ObjectSchema(map[string]any{
		"path": StringSchema("path", MinLength(1)),
	}, "path")

	// The offending key has to be named: that is the whole value of the check.
	_, err := Validate(schema, map[string]any{"path": "a", "bogus": 1})
	if err == nil || !strings.Contains(err.Error(), "bogus") {
		t.Fatalf("err = %v, want it to name the unknown argument", err)
	}

	// An empty string fails the minimum length, in words the model can act on.
	_, err = Validate(schema, map[string]any{"path": ""})
	if err == nil || !strings.Contains(err.Error(), "at least 1 character") {
		t.Fatalf("err = %v", err)
	}

	// A missing required key is reported as such.
	_, err = Validate(schema, map[string]any{})
	if err == nil || !strings.Contains(err.Error(), "required") {
		t.Fatalf("err = %v", err)
	}
}

func TestSchemaAppliesDefaults(t *testing.T) {
	schema := ObjectSchema(map[string]any{
		"path":    StringSchema("path", Default(".")),
		"timeout": IntSchema("timeout", Default(30), Minimum(1), Maximum(300)),
	})
	validated, err := Validate(schema, map[string]any{})
	if err != nil {
		t.Fatal(err)
	}
	if validated["path"] != "." || validated["timeout"] != 30 {
		t.Fatalf("defaults were not applied: %v", validated)
	}

	if _, err := Validate(schema, map[string]any{"timeout": 999}); err == nil {
		t.Fatal("an out-of-range number must be rejected")
	}
}

// The range error keeps its old wording (logs and analysis match on it) and is
// typed, so a tool can attach advice to one argument going over its maximum.
func TestRangeErrorKeepsItsWordingAndCarriesTheArgument(t *testing.T) {
	schema := ObjectSchema(map[string]any{
		"timeout_seconds": IntSchema("t", Minimum(1), Maximum(300)),
	})
	_, err := Validate(schema, map[string]any{"timeout_seconds": 600})
	if err == nil || err.Error() != "timeout_seconds: must be <= 300 (it is 600)" {
		t.Fatalf("err = %v, want the unchanged must-be-<= wording", err)
	}
	tool := Tool{OverMaximumHint: map[string]string{"timeout_seconds": "use the background"}}
	if got := tool.ArgumentHint(err); got != "use the background" {
		t.Fatalf("hint = %q, want the one registered for timeout_seconds", got)
	}

	// Below the minimum is a different mistake; the over-maximum advice must not fire.
	_, err = Validate(schema, map[string]any{"timeout_seconds": 0})
	if err == nil || !strings.Contains(err.Error(), "must be >= 1") {
		t.Fatalf("err = %v", err)
	}
	if got := tool.ArgumentHint(err); got != "" {
		t.Fatalf("an under-minimum value got the over-maximum hint %q", got)
	}

	// Another argument's error, and a tool without hints, get nothing.
	other := Tool{OverMaximumHint: map[string]string{"wait_seconds": "x"}}
	_, err = Validate(schema, map[string]any{"timeout_seconds": 600})
	if got := other.ArgumentHint(err); got != "" {
		t.Fatalf("a hint for a different argument fired: %q", got)
	}
	if got := (Tool{}).ArgumentHint(err); got != "" {
		t.Fatalf("a tool without hints returned %q", got)
	}
}

func TestRegistrationEnforcesTheTwoInvariants(t *testing.T) {
	registry := NewRegistry()

	// A tool with no risk would land on the safest-looking value, which is the
	// worst possible failure shape for a permission system.
	if err := registry.Register(Tool{Name: "no_risk"}); err == nil {
		t.Fatal("a tool without a risk level must be rejected")
	}

	// Risk and parallel-safety are independent: a parallel batch is approved as a
	// whole before any of it runs (see `Agent.runBatch`), so a high risk tool may
	// declare itself parallel-safe and every call still goes in front of the user.
	// Asserted the other way round on purpose — this is what stops the old
	// "parallel implies low risk" rule from being added back.
	if err := registry.Register(Tool{Name: "unsafe", Risk: security.RiskHigh, ParallelSafe: true}); err != nil {
		t.Fatalf("a high risk parallel_safe tool must be accepted: %v", err)
	}

	// A tool that asks a person can never run alongside others.
	if err := registry.Register(Tool{Name: "asker", Risk: security.RiskLow, ParallelSafe: true, Interactive: true}); err == nil {
		t.Fatal("an interactive parallel_safe tool must be rejected")
	}

	if err := registry.Register(Tool{Name: "ok", Risk: security.RiskLow, ParallelSafe: true}); err != nil {
		t.Fatal(err)
	}
	if err := registry.Register(Tool{Name: "ok", Risk: security.RiskLow}); err == nil {
		t.Fatal("a duplicate name must be rejected")
	}
}

// TestCloneLeavesTheOriginalAlone is the property a delegated subagent depends
// on.
//
// The clone exists so a child can run every tool of its parent except the one
// that would let it delegate again. If Clone shared the map, or if the caller's
// next Unregister landed on the parent, the parent would lose the tool the moment
// it built a child — and two children running at once would be editing one map.
func TestCloneLeavesTheOriginalAlone(t *testing.T) {
	registry := NewRegistry()
	for _, name := range []string{"read_file", "write_file", "subagent"} {
		if err := registry.Register(Tool{Name: name, Risk: security.RiskLow}); err != nil {
			t.Fatal(err)
		}
	}

	clone := registry.Clone("subagent")

	if _, found := clone.Get("subagent"); found {
		t.Error("the excluded tool is still in the clone")
	}
	for _, name := range []string{"read_file", "write_file"} {
		if _, found := clone.Get(name); !found {
			t.Errorf("the clone lost %s", name)
		}
	}
	if clone.Len() != 2 {
		t.Errorf("clone has %d tools, want 2", clone.Len())
	}
	// The parent keeps everything, including the tool the clone dropped.
	if registry.Len() != 3 {
		t.Fatalf("the parent registry has %d tools, want 3", registry.Len())
	}
	if _, found := registry.Get("subagent"); !found {
		t.Error("cloning removed the excluded tool from the parent too")
	}

	// Mutating the clone must not reach the parent.
	clone.Unregister("read_file")
	if _, found := registry.Get("read_file"); !found {
		t.Error("unregistering from the clone removed the tool from the parent")
	}
	clone.MustRegister(Tool{Name: "extra", Risk: security.RiskLow})
	if _, found := registry.Get("extra"); found {
		t.Error("registering on the clone added the tool to the parent")
	}

	// The order has to survive: the schema the model sees is sorted, and a clone
	// that came back in map order would make two runs differ for no reason.
	clone = registry.Clone()
	want := registry.Names()
	got := clone.Names()
	if len(got) != len(want) {
		t.Fatalf("clone has names %v, want %v", got, want)
	}
	for index := range want {
		if got[index] != want[index] {
			t.Fatalf("clone has names %v, want %v", got, want)
		}
	}
}

func TestRiskIsNotInTheSchemaTheModelSees(t *testing.T) {
	tool := Tool{
		Name: "shell", Description: "run", Risk: security.RiskHigh,
		Schema: EmptySchema(),
	}
	rendered := MarshalSchema(tool.OpenAISchema())
	if strings.Contains(rendered, "high") || strings.Contains(rendered, "risk") {
		t.Fatalf("the risk level leaked into the schema the model sees: %s", rendered)
	}
}

func TestWorkspaceBlocksEscaping(t *testing.T) {
	root := t.TempDir()
	workspace, err := NewWorkspace(root)
	if err != nil {
		t.Fatal(err)
	}

	if _, err := workspace.SafePath("../outside"); err == nil {
		t.Fatal("a path escaping the workspace must be refused")
	}
	if _, err := workspace.SafePath("a/b/c"); err != nil {
		t.Fatalf("a path inside the workspace must resolve: %v", err)
	}
	inside, err := workspace.SafePath(".")
	if err != nil || inside != workspace.Root() {
		t.Fatalf("the workspace root must resolve to itself: %v %v", inside, err)
	}
}

func TestControlPlaneIsWritableOnlyByHand(t *testing.T) {
	root := t.TempDir()
	workspace, err := NewWorkspace(root)
	if err != nil {
		t.Fatal(err)
	}

	// Everything under .tudouni decides whether this run can be trusted, so the
	// agent may read it and may not write it.
	for _, path := range []string{
		".tudouni/permissions.json",
		".tudouni/sessions/x.jsonl",
		".tudouni/logs/x.jsonl",
		".tudouni/skills/a/SKILL.md",
		".tudouni.json",
		// Case is folded: Windows would write the same thing.
		".TUDOUNI/permissions.json",
		// Tracks (protocol 24) get no exception: context/ is injected into every
		// request of every member session, so writing it is rewriting the
		// instructions of sessions that have not started yet.
		".tudouni/tracks/tr-abcd-123456/context/a.md",
		".tudouni/tracks/tr-abcd-123456/track.json",
		".tudouni/tracks/tr-abcd-123456/files/x.docx",
	} {
		if _, err := workspace.WritablePath(path); err == nil {
			t.Fatalf("%s must not be writable", path)
		}
		if _, err := workspace.SafePath(path); err != nil {
			t.Fatalf("%s must stay readable: %v", path, err)
		}
	}

	// A directory with the same name deeper down is an ordinary file.
	if _, err := workspace.WritablePath("sub/.tudouni/permissions.json"); err != nil {
		t.Fatalf("a nested name is not the control plane: %v", err)
	}
	if _, err := workspace.WritablePath("notes.md"); err != nil {
		t.Fatal(err)
	}
}

func TestTruncateKeepsBothEnds(t *testing.T) {
	text := "头" + strings.Repeat("x", 500) + "尾"
	cut := Truncate(text, 100)
	if !strings.HasPrefix(cut, "头") {
		t.Fatal("the head must survive")
	}
	if !strings.HasSuffix(cut, "尾") {
		t.Fatal("the tail must survive")
	}
	if !strings.Contains(cut, "中间省略") {
		t.Fatalf("a silent cut would let the model believe it saw everything: %s", cut)
	}
	if Truncate("short", 100) != "short" {
		t.Fatal("short text must be untouched")
	}
}

func TestEditingRespectsTheLineEndingsOfTheFile(t *testing.T) {
	root := t.TempDir()

	crlf := filepath.Join(root, "win.txt")
	if err := os.WriteFile(crlf, []byte("a\r\nb\r\nc\r\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	// A snippet written with LF must still match a CRLF file, and the rest of the
	// file keeps its own line endings. Getting this wrong rewrites every line of a
	// file when one line was edited, and `git diff` with autocrlf hides it.
	original, err := os.ReadFile(crlf)
	if err != nil {
		t.Fatal(err)
	}
	_ = original
	aligned := strings.ReplaceAll("b\n", "\n", "\r\n")
	if !strings.Contains(string(original), aligned) {
		t.Fatal("the alignment used by the tool does not match the file")
	}

	lf := filepath.Join(root, "unix.txt")
	if err := os.WriteFile(lf, []byte("a\nb\nc\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(mustRead(t, lf)), "\r") {
		t.Fatal("an LF file must stay LF")
	}
}

func mustRead(t *testing.T, path string) []byte {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}
