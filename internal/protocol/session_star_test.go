package protocol

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/Lanxiaoxi/tudouni-aigo/internal/state"
)

// editorStub is a mounted runtime that can edit its own session's metadata, the way
// the real one does. `SessionID` is "parent" (from stubRuntime).
type editorStub struct {
	stubRuntime
	metadata map[string]any
	err      error
	calls    int
}

func (r *editorStub) EditSessionMeta(edit func(map[string]any)) error {
	r.calls++
	if r.err != nil {
		return r.err
	}
	if r.metadata == nil {
		r.metadata = map[string]any{}
	}
	edit(r.metadata)
	return nil
}

// TestStarringTheMountedSessionGoesThroughTheRuntime: the file hook would lose to the
// runtime's in-memory copy at its next checkpoint, so the mounted id must never reach
// it.
func TestStarringTheMountedSessionGoesThroughTheRuntime(t *testing.T) {
	var out strings.Builder
	fileEdits := 0
	server := NewServer(OpenStreams(strings.NewReader(""), &out), Bootstrap{
		EditSession: func(string, func(map[string]any)) error { fileEdits++; return nil },
	})
	stub := &editorStub{}
	server.Attach(stub)

	server.Dispatch(map[string]any{"v": VERSION, "t": InSessionStar, "session_id": "parent", "starred": true})

	if stub.calls != 1 || !state.IsStarred(stub.metadata) {
		t.Fatalf("the runtime saw %d edits, metadata %v; want one star", stub.calls, stub.metadata)
	}
	if fileEdits != 0 {
		t.Errorf("the file hook ran %d times for the mounted session, want 0", fileEdits)
	}
	messages := sentMessages(t, &out)
	if got := countKind(messages, OutSessions); got != 1 {
		t.Errorf("sent %d session lists, want 1", got)
	}
	if got := len(sessionNotices(messages)); got != 0 {
		t.Errorf("sent %d notices on success, want none (the star is on the row)", got)
	}
}

// TestStarringAnotherSessionEditsItsFile: only the mounted id is special.
func TestStarringAnotherSessionEditsItsFile(t *testing.T) {
	var out strings.Builder
	var seen string
	metadata := map[string]any{}
	server := NewServer(OpenStreams(strings.NewReader(""), &out), Bootstrap{
		EditSession: func(id string, edit func(map[string]any)) error {
			seen = id
			edit(metadata)
			return nil
		},
	})
	stub := &editorStub{}
	server.Attach(stub)

	server.Dispatch(map[string]any{"v": VERSION, "t": InSessionStar, "session_id": "other", "starred": true})

	if seen != "other" || !state.IsStarred(metadata) {
		t.Fatalf("file hook saw %q / %v, want a star on 'other'", seen, metadata)
	}
	if stub.calls != 0 {
		t.Errorf("the mounted runtime was edited %d times for another session", stub.calls)
	}
}

type editorTurnStub struct {
	editorStub
	started chan struct{}
	release chan struct{}
}

func (r *editorTurnStub) RunTurn(context.Context, string) (string, error) {
	r.started <- struct{}{}
	<-r.release
	return "", nil
}

// TestStarringDoesNotWaitForTheTurn is the point of the whole route: a star on the
// conversation in use must not wait for the turn that is using it.
func TestStarringDoesNotWaitForTheTurn(t *testing.T) {
	var out strings.Builder
	server := NewServer(OpenStreams(strings.NewReader(""), &out), Bootstrap{})
	turn := &editorTurnStub{
		started: make(chan struct{}, 1),
		release: make(chan struct{}),
	}
	server.Attach(turn)

	server.startTurn("work")
	select {
	case <-turn.started:
	case <-time.After(5 * time.Second):
		t.Fatal("the turn never started")
	}

	done := make(chan struct{})
	go func() {
		server.Dispatch(map[string]any{"v": VERSION, "t": InSessionStar, "session_id": "parent", "starred": true})
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		close(turn.release)
		t.Fatal("starring the mounted session blocked on the running turn")
	}
	if !state.IsStarred(turn.metadata) {
		t.Error("the star did not land while the turn ran")
	}
	close(turn.release)
	server.joinTurn()
}

func TestRenameStoresTheNormalisedTitleAndClearsOnEmpty(t *testing.T) {
	var out strings.Builder
	server := NewServer(OpenStreams(strings.NewReader(""), &out), Bootstrap{})
	stub := &editorStub{}
	server.Attach(stub)

	server.Dispatch(map[string]any{"v": VERSION, "t": InSessionRename, "session_id": "parent", "title": "  my   work \n"})
	if got := state.TitleOf(stub.metadata); got != "my work" {
		t.Fatalf("title = %q, want %q", got, "my work")
	}
	server.Dispatch(map[string]any{"v": VERSION, "t": InSessionRename, "session_id": "parent", "title": ""})
	if _, present := stub.metadata[state.TitleKey]; present {
		t.Error("an empty title did not clear the key")
	}
}

// TestRenameNeedsAStringTitle: a missing title must not be read as "clear it".
func TestRenameNeedsAStringTitle(t *testing.T) {
	var out strings.Builder
	server := NewServer(OpenStreams(strings.NewReader(""), &out), Bootstrap{})
	stub := &editorStub{}
	server.Attach(stub)

	server.Dispatch(map[string]any{"v": VERSION, "t": InSessionRename, "session_id": "parent"})
	server.Dispatch(map[string]any{"v": VERSION, "t": InSessionRename, "session_id": "parent", "title": 3})

	if stub.calls != 0 {
		t.Errorf("the runtime was edited %d times without a string title", stub.calls)
	}
	if got := len(sessionNotices(sentMessages(t, &out))); got != 2 {
		t.Errorf("sent %d refusals, want 2", got)
	}
}

func TestStarNeedsAnIDAndABoolean(t *testing.T) {
	var out strings.Builder
	server := NewServer(OpenStreams(strings.NewReader(""), &out), Bootstrap{})
	stub := &editorStub{}
	server.Attach(stub)

	server.Dispatch(map[string]any{"v": VERSION, "t": InSessionStar, "starred": true})
	server.Dispatch(map[string]any{"v": VERSION, "t": InSessionStar, "session_id": "parent"})
	server.Dispatch(map[string]any{"v": VERSION, "t": InSessionStar, "session_id": "parent", "starred": "yes"})

	if stub.calls != 0 {
		t.Errorf("the runtime was edited %d times on bad input", stub.calls)
	}
	if got := len(sessionNotices(sentMessages(t, &out))); got != 3 {
		t.Errorf("sent %d refusals, want 3", got)
	}
}

// TestAFailedEditSaysSoAndSendsNoList: nothing changed, so nothing is re-sent.
func TestAFailedEditSaysSoAndSendsNoList(t *testing.T) {
	var out strings.Builder
	server := NewServer(OpenStreams(strings.NewReader(""), &out), Bootstrap{})
	server.Attach(&editorStub{err: errors.New("disk full")})

	server.Dispatch(map[string]any{"v": VERSION, "t": InSessionStar, "session_id": "parent", "starred": true})

	messages := sentMessages(t, &out)
	notices := sessionNotices(messages)
	if len(notices) != 1 || notices[0]["level"] != "warn" {
		t.Fatalf("notices = %v, want one warn", notices)
	}
	if got := countKind(messages, OutSessions); got != 0 {
		t.Errorf("sent %d lists after a failed edit, want 0", got)
	}
}

// TestAnUnmountedEditWithNoHookRefuses is fail-closed, like the nil archiver.
func TestAnUnmountedEditWithNoHookRefuses(t *testing.T) {
	var out strings.Builder
	server := NewServer(OpenStreams(strings.NewReader(""), &out), Bootstrap{})
	server.Attach(&editorStub{})

	server.Dispatch(map[string]any{"v": VERSION, "t": InSessionStar, "session_id": "other", "starred": true})

	notices := sessionNotices(sentMessages(t, &out))
	if len(notices) != 1 || notices[0]["level"] != "warn" {
		t.Fatalf("notices = %v, want one warn refusal", notices)
	}
}

// TestARuntimeWithoutAnEditorFallsBackToTheFileHook: a runtime that cannot edit its
// own metadata (a stub, or an older build) still gets its file edited.
func TestARuntimeWithoutAnEditorFallsBackToTheFileHook(t *testing.T) {
	var out strings.Builder
	ran := 0
	server := NewServer(OpenStreams(strings.NewReader(""), &out), Bootstrap{
		EditSession: func(string, func(map[string]any)) error { ran++; return nil },
	})
	server.Attach(&archiveStub{})

	server.Dispatch(map[string]any{"v": VERSION, "t": InSessionStar, "session_id": "parent", "starred": true})

	if ran != 1 {
		t.Errorf("the file hook ran %d times, want 1", ran)
	}
}

func TestTheProtocolNumberCoversSessionStars(t *testing.T) {
	if PROTOCOL < 23 {
		t.Fatalf("PROTOCOL = %d; session stars and titles arrived in 23", PROTOCOL)
	}
}

// TestArchivingTheMountedSessionGoesThroughTheRuntime: the live session keeps its own
// copy of the metadata, so an archive written to the file alone would be erased at its
// next checkpoint. The mounted id must reach the runtime, never the file hook, and it
// must not wait for the turn.
func TestArchivingTheMountedSessionGoesThroughTheRuntime(t *testing.T) {
	var out strings.Builder
	fileCalls := 0
	server := NewServer(OpenStreams(strings.NewReader(""), &out), Bootstrap{
		ArchiveSession: func(string, bool) error { fileCalls++; return nil },
	})
	turn := &editorTurnStub{started: make(chan struct{}, 1), release: make(chan struct{})}
	server.Attach(turn)

	server.startTurn("work")
	select {
	case <-turn.started:
	case <-time.After(5 * time.Second):
		t.Fatal("the turn never started")
	}

	done := make(chan struct{})
	go func() {
		server.Dispatch(map[string]any{"v": VERSION, "t": InSessionArchive, "session_id": "parent", "archived": true})
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		close(turn.release)
		t.Fatal("archiving the mounted session waited for the running turn")
	}
	if !state.IsArchived(turn.metadata) {
		t.Error("the live metadata was not archived")
	}
	if fileCalls != 0 {
		t.Errorf("the file hook ran %d times for the mounted session, want 0", fileCalls)
	}
	messages := sentMessages(t, &out)
	if got := countKind(messages, OutSessions); got != 1 {
		t.Errorf("sent %d lists, want 1", got)
	}
	if got := len(sessionNotices(messages)); got != 1 {
		t.Errorf("sent %d notices, want the one archive confirmation", got)
	}
	close(turn.release)
	server.joinTurn()

	// And back: un-archiving removes the keys rather than writing false.
	server.Dispatch(map[string]any{"v": VERSION, "t": InSessionArchive, "session_id": "parent", "archived": false})
	if state.IsArchived(turn.metadata) {
		t.Error("un-archiving left the flag set")
	}
	if _, present := turn.metadata[state.ArchivedAtKey]; present {
		t.Error("un-archiving left archived_at behind")
	}
}

// TestArchivingAnotherSessionStillUsesTheFileHook: only the mounted id is special.
func TestArchivingAnotherSessionStillUsesTheFileHook(t *testing.T) {
	var out strings.Builder
	var seen string
	server := NewServer(OpenStreams(strings.NewReader(""), &out), Bootstrap{
		ArchiveSession: func(id string, archived bool) error { seen = id; return nil },
	})
	stub := &editorStub{}
	server.Attach(stub)

	server.Dispatch(map[string]any{"v": VERSION, "t": InSessionArchive, "session_id": "other", "archived": true})

	if seen != "other" || stub.calls != 0 {
		t.Errorf("file hook saw %q, runtime edited %d times; want the file for 'other' and no runtime edit", seen, stub.calls)
	}
}

// TestAFailedMountedArchiveSaysSoAndSendsNoList: nothing changed, so nothing is re-sent.
func TestAFailedMountedArchiveSaysSoAndSendsNoList(t *testing.T) {
	var out strings.Builder
	server := NewServer(OpenStreams(strings.NewReader(""), &out), Bootstrap{})
	server.Attach(&editorStub{err: errors.New("disk full")})

	server.Dispatch(map[string]any{"v": VERSION, "t": InSessionArchive, "session_id": "parent", "archived": true})

	messages := sentMessages(t, &out)
	notices := sessionNotices(messages)
	if len(notices) != 1 || notices[0]["level"] != "warn" {
		t.Fatalf("notices = %v, want one warn", notices)
	}
	if got := countKind(messages, OutSessions); got != 0 {
		t.Errorf("sent %d lists after a failed archive, want 0", got)
	}
}
