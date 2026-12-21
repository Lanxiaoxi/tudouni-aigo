package agent

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/Lanxiaoxi/tudouni-aigo/internal/context"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/security"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/state"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/tools"
)

// rowsHarness is a request with every kind of row the browser lists: a system
// prompt, a user message, an assistant turn that called a tool, the tool's
// result backed by an artifact, an artifact nothing points at, a trailing note
// and a tool definition.
func rowsHarness(t *testing.T) (*Agent, *context.Manager, string, string) {
	t.Helper()
	store := context.OpenArtifactStore(filepath.Join(t.TempDir(), "artifacts"), nil)
	tokens := 200_000
	manager := context.NewManager(store, nil, context.NewBudget(&tokens), nil)

	command, err := store.Create("total 0\nfile-a\nfile-b\n", "command",
		context.ArtifactSource{Tool: "run_command"}, map[string]any{"command": "ls"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	manager.Add(command.ID, context.AddOptions{})
	orphan, err := store.Create(stringOf('o', 3_000), "file",
		context.ArtifactSource{Tool: "read_file", Path: "notes.md"}, nil)
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	manager.Add(orphan.ID, context.AddOptions{})

	session := state.NewEmptySession("s")
	session.Append(map[string]any{"role": "system", "content": "you are a test"})
	session.Append(map[string]any{"role": "user", "content": "what is in this directory"})
	session.Append(map[string]any{
		"role": "assistant", "content": nil,
		"tool_calls": []any{map[string]any{
			"id": "c1", "type": "function",
			"function": map[string]any{"name": "run_command", "arguments": `{"command":"ls"}`},
		}},
	})
	session.Append(map[string]any{
		"role": "tool", "content": "see artifact", "artifact_id": command.ID, "tool_call_id": "c1",
	})

	registry := tools.NewRegistry()
	if err := registry.Register(tools.Tool{
		Name: "run_command", Description: "run a command", Risk: security.RiskHigh,
		Schema: map[string]any{"type": "object", "properties": map[string]any{}},
	}); err != nil {
		t.Fatalf("Register: %v", err)
	}

	agent := New(Config{
		Chat:     &fakeModel{},
		Tools:    registry,
		Policy:   security.NewPolicy(),
		Session:  session,
		Context:  manager,
		MaxSteps: 1,
		Notes:    func() string { return "task: look around" },
	})
	return agent, manager, command.ID, orphan.ID
}

// TestContextRowsAddUpToMeasure is the browser's one invariant: the rows are the
// headline cut a third way, so they add up to it exactly.
func TestContextRowsAddUpToMeasure(t *testing.T) {
	agent, _, commandID, orphanID := rowsHarness(t)
	rows := agent.ContextRows()

	sum := 0
	byID := map[string]ContextRow{}
	for _, row := range rows {
		if row.Tokens <= 0 {
			t.Fatalf("row %q carries %d tokens", row.ID, row.Tokens)
		}
		if _, dup := byID[row.ID]; dup {
			t.Fatalf("row %q is listed twice", row.ID)
		}
		byID[row.ID] = row
		sum += row.Tokens
	}
	if measured := agent.Measure(); sum != measured {
		t.Fatalf("the rows add up to %d but Measure says %d: %+v", sum, measured, rows)
	}

	// Payload order: system first, then the history, then the tail.
	if rows[0].ID != "system" {
		t.Fatalf("the first row is %q, want system", rows[0].ID)
	}
	if last := rows[len(rows)-1]; last.ID != "tools" {
		t.Fatalf("the last row is %q, want tools", last.ID)
	}
	if rows[len(rows)-2].ID != "note" {
		t.Fatalf("the note does not sit before the tool definitions: %+v", rows)
	}

	// The tool message and its artifact are one row.
	var toolRow *ContextRow
	for index := range rows {
		if rows[index].ArtifactID == commandID {
			toolRow = &rows[index]
		}
	}
	if toolRow == nil || toolRow.Role != "tool" || toolRow.Part != PartCommands {
		t.Fatalf("the command's body was not attached to its tool message: %+v", rows)
	}
	if toolRow.Level == "" || !strings.Contains(toolRow.Source, "run_command") {
		t.Fatalf("the artifact facts are missing: %+v", *toolRow)
	}

	// An artifact nothing points at still has a row.
	orphan, ok := byID["item:"+orphanID]
	if !ok || orphan.Part != PartFiles || !strings.Contains(orphan.Source, "notes.md") {
		t.Fatalf("the unreferenced artifact has no row of its own: %+v", rows)
	}

	// An assistant turn with no words previews the calls it made.
	found := false
	for _, row := range rows {
		if row.Role == "assistant" && strings.Contains(row.Preview, "run_command") {
			found = true
		}
	}
	if !found {
		t.Fatalf("the tool-calling turn has no readable preview: %+v", rows)
	}
}

func TestContextRowBodyIsWhatTheRequestSends(t *testing.T) {
	agent, _, commandID, orphanID := rowsHarness(t)

	if body, ok := agent.ContextRowBody("system"); !ok || body != "you are a test" {
		t.Fatalf("system body = %q, %v", body, ok)
	}
	if body, ok := agent.ContextRowBody("note"); !ok || !strings.Contains(body, "task: look around") {
		t.Fatalf("note body = %q, %v", body, ok)
	}
	if body, ok := agent.ContextRowBody("tools"); !ok || !strings.Contains(body, `"run_command"`) {
		t.Fatalf("tools body = %q, %v", body, ok)
	}
	if body, ok := agent.ContextRowBody("item:" + orphanID); !ok || !strings.Contains(body, "ooo") {
		t.Fatalf("item body = %q, %v", body, ok)
	}

	for _, row := range agent.ContextRows() {
		if row.ArtifactID != commandID {
			continue
		}
		body, ok := agent.ContextRowBody(row.ID)
		if !ok || !strings.Contains(body, "file-a") {
			t.Fatalf("the tool row's body is not the rendered artifact: %q, %v", body, ok)
		}
	}
	for _, row := range agent.ContextRows() {
		if row.Role != "assistant" {
			continue
		}
		if body, _ := agent.ContextRowBody(row.ID); !strings.Contains(body, "[tool_calls]") {
			t.Fatalf("the assistant row's body leaves out the calls it re-sends: %q", body)
		}
	}

	for _, id := range []string{"msg:999", "msg:x", "item:nope", "bogus"} {
		if _, ok := agent.ContextRowBody(id); ok {
			t.Fatalf("%q named nothing but returned a body", id)
		}
	}
}

func TestContextRowsWithoutALedger(t *testing.T) {
	session := state.NewEmptySession("s")
	session.Append(map[string]any{"role": "user", "content": "hi"})
	agent := New(Config{
		Chat: &fakeModel{}, Tools: tools.NewRegistry(), Policy: security.NewPolicy(),
		Session: session, MaxSteps: 1,
	})
	if rows := agent.ContextRows(); rows != nil {
		t.Fatalf("no ledger means no rows, got %v", rows)
	}
}

// TestNoteChangeKeepsTheLastRealChange pins the diff's two readings: a note that
// changed since the last request is shown against what that request sent, and a
// note that has not is shown against the one before it.
func TestNoteChangeKeepsTheLastRealChange(t *testing.T) {
	agent, _, _, _ := rowsHarness(t)
	note := "task: one"
	agent.Notes = func() string { return note }

	if before, after := agent.NoteChange(); before != "" || !strings.Contains(after, "task: one") {
		t.Fatalf("before any request: %q → %q", before, after)
	}
	agent.Payload()
	if before, after := agent.NoteChange(); before != "" || !strings.Contains(after, "task: one") {
		t.Fatalf("after the first request: %q → %q", before, after)
	}

	note = "task: one\nskill: html-ppt"
	if before, after := agent.NoteChange(); !strings.Contains(before, "task: one") ||
		strings.Contains(before, "skill") || !strings.Contains(after, "skill: html-ppt") {
		t.Fatalf("a pending change: %q → %q", before, after)
	}
	agent.Payload()
	agent.Payload() // an unchanged step must not overwrite the change
	if before, after := agent.NoteChange(); strings.Contains(before, "skill") || !strings.Contains(after, "skill") {
		t.Fatalf("after the change went out: %q → %q", before, after)
	}
}
