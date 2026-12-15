package runtime

import (
	"path/filepath"
	"testing"

	ctxwin "github.com/Lanxiaoxi/tudouni-aigo/internal/context"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/paths"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/state"
)

// TestForkCarriesArtifactsAndLedger is the report this exists for: a fork of a
// long session opened with every earlier tool result pointing at an empty
// artifact directory, because the bodies live under the source's id. The fork
// must be able to fetch every body its kept messages reference, at the level
// the source last showed it, and the ledger must not keep items past the cut.
func TestForkCarriesArtifactsAndLedger(t *testing.T) {
	workspace := t.TempDir()
	t.Chdir(workspace)
	store, err := state.NewSessionStore(filepath.Join(workspace, ".tudouni", "sessions"))
	if err != nil {
		t.Fatal(err)
	}

	const sourceID = "20260101-000000"
	artifacts := ctxwin.OpenArtifactStore(paths.SessionArtifactsDir(sourceID), nil)
	kept, err := artifacts.Create("body of the first read", "file", ctxwin.ArtifactSource{Tool: "read_file", Path: "a.go"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	// Same content from another source: the store suffixes this id with `-2`,
	// and the fork's reference only works if that exact id survives the copy.
	twin, err := artifacts.Create("body of the first read", "file", ctxwin.ArtifactSource{Tool: "read_file", Path: "b.go"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	later, err := artifacts.Create("a body past the cut", "file", ctxwin.ArtifactSource{Tool: "read_file", Path: "c.go"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if twin.ID == kept.ID {
		t.Fatalf("fixture: the twin did not get its own id")
	}

	tool := func(artifact ctxwin.Artifact) map[string]any {
		return map[string]any{
			"role":         "tool",
			"tool_call_id": "c-" + artifact.ID,
			"content":      ctxwin.BuildReference(artifact.ID, artifact.Chars, "read_file"),
			"artifact_id":  artifact.ID,
		}
	}
	session := state.NewEmptySession(sourceID)
	session.Append(map[string]any{"role": "system", "content": "the system prompt"})
	session.Append(map[string]any{"role": "user", "content": "first question"})
	session.Append(map[string]any{"role": "assistant", "content": "", "tool_calls": []any{}})
	session.Append(tool(kept))
	session.Append(tool(twin))
	session.Append(map[string]any{"role": "assistant", "content": "the answer to one"})
	session.Append(map[string]any{"role": "user", "content": "second question"})
	session.Append(map[string]any{"role": "assistant", "content": "", "tool_calls": []any{}})
	session.Append(tool(later))
	session.Append(map[string]any{"role": "assistant", "content": "the answer to two"})
	session.SetContext(&ctxwin.ContextState{Version: 3, Items: []*ctxwin.ContextItem{
		{ArtifactID: kept.ID, Representation: ctxwin.RepresentationPreview, Zone: ctxwin.ZoneDynamic, Sequence: 0},
		{ArtifactID: twin.ID, Representation: ctxwin.RepresentationFull, Zone: ctxwin.ZoneDynamic, Sequence: 1},
		{ArtifactID: later.ID, Representation: ctxwin.RepresentationFull, Zone: ctxwin.ZoneDynamic, Sequence: 2},
	}})
	if err := store.Save(session); err != nil {
		t.Fatal(err)
	}

	newID, err := ForkSession(store, sourceID, "the answer to one", -1)
	if err != nil {
		t.Fatal(err)
	}

	forkedStore := ctxwin.OpenArtifactStore(paths.SessionArtifactsDir(newID), nil)
	if missing := forkedStore.Load(); len(missing) != 0 {
		t.Fatalf("the fork's manifest names bodies that are not there: %v", missing)
	}
	for _, artifact := range []ctxwin.Artifact{kept, twin} {
		body, ok := forkedStore.Content(artifact.ID)
		if !ok || body != "body of the first read" {
			t.Fatalf("the fork cannot fetch %s (ok=%v, body=%q)", artifact.ID, ok, body)
		}
	}

	forked, err := store.Load(newID)
	if err != nil {
		t.Fatal(err)
	}
	ledger, err := ctxwin.ContextStateFromJSON(forked.ContextHandle())
	if err != nil {
		t.Fatal(err)
	}
	if len(ledger.Items) != 2 {
		t.Fatalf("the fork's ledger has %d items, want 2 (the item past the cut is dropped)", len(ledger.Items))
	}
	if item := ledger.Get(kept.ID); item == nil || item.Representation != ctxwin.RepresentationPreview {
		t.Fatalf("the fork lost the level the source showed %s at: %+v", kept.ID, item)
	}
	if ledger.Get(later.ID) != nil {
		t.Fatal("the fork's ledger kept an artifact no kept message references")
	}

	// The source is untouched.
	sourceStore := ctxwin.OpenArtifactStore(paths.SessionArtifactsDir(sourceID), nil)
	sourceStore.Load()
	if sourceStore.Len() != 3 {
		t.Fatalf("the source has %d artifacts after the fork, want 3", sourceStore.Len())
	}
}

// TestForkOfASessionWithNoArtifacts: a conversation that never called a tool
// has no artifact directory, and forking it must neither fail nor create one.
func TestForkOfASessionWithNoArtifacts(t *testing.T) {
	workspace := t.TempDir()
	t.Chdir(workspace)
	store, err := state.NewSessionStore(filepath.Join(workspace, ".tudouni", "sessions"))
	if err != nil {
		t.Fatal(err)
	}
	session := state.NewEmptySession("20260101-000000")
	session.Append(map[string]any{"role": "system", "content": "s"})
	session.Append(map[string]any{"role": "user", "content": "hi"})
	session.Append(map[string]any{"role": "assistant", "content": "hello"})
	if err := store.Save(session); err != nil {
		t.Fatal(err)
	}
	newID, err := ForkSession(store, "20260101-000000", "hello", -1)
	if err != nil {
		t.Fatal(err)
	}
	if !store.Exists(newID) {
		t.Fatal("the fork was not written")
	}
}
