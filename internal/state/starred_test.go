package state

import (
	"os"
	"strings"
	"testing"
)

func TestSetStarredRemovesTheKeysWhenCleared(t *testing.T) {
	metadata := map[string]any{}
	SetStarred(metadata, true, 100)
	if !IsStarred(metadata) || metadata[StarredAtKey] != float64(100) {
		t.Fatalf("starring wrote %v", metadata)
	}
	SetStarred(metadata, false, 200)
	if _, present := metadata[StarredKey]; present {
		t.Error("un-starring left the flag behind")
	}
	if _, present := metadata[StarredAtKey]; present {
		t.Error("un-starring left starred_at behind")
	}
}

// A resend of the same absolute state must not move the timestamp, or every resend
// would append a fresh meta record for no change.
func TestStarringTwiceKeepsTheFirstTimestamp(t *testing.T) {
	metadata := map[string]any{}
	SetStarred(metadata, true, 100)
	SetStarred(metadata, true, 999)
	if metadata[StarredAtKey] != float64(100) {
		t.Errorf("starred_at = %v, want the first stamp 100", metadata[StarredAtKey])
	}
}

func TestIsStarredIsFalseForAnythingButTrue(t *testing.T) {
	for _, value := range []any{nil, "true", 1, "yes"} {
		if IsStarred(map[string]any{StarredKey: value}) {
			t.Errorf("%#v read as starred", value)
		}
	}
	if IsStarred(nil) {
		t.Error("nil metadata read as starred")
	}
}

func TestNormalizeTitle(t *testing.T) {
	cases := map[string]string{
		"  hello   world \n": "hello world",
		"tab\tseparated":     "tab separated",
		"bell\x07gone":       "bellgone",
		"":                   "",
		"   ":                "",
	}
	for in, want := range cases {
		if got := NormalizeTitle(in); got != want {
			t.Errorf("NormalizeTitle(%q) = %q, want %q", in, got, want)
		}
	}
	// Runes, not bytes: 100 Chinese characters are 300 bytes.
	long := strings.Repeat("会", 100)
	if got := []rune(NormalizeTitle(long)); len(got) != TitleMaxRunes {
		t.Errorf("a long title kept %d runes, want %d", len(got), TitleMaxRunes)
	}
}

func TestSetTitleClearsOnEmpty(t *testing.T) {
	metadata := map[string]any{}
	SetTitle(metadata, "  my   session ")
	if TitleOf(metadata) != "my session" {
		t.Fatalf("title = %q", TitleOf(metadata))
	}
	SetTitle(metadata, "   ")
	if _, present := metadata[TitleKey]; present {
		t.Error("an empty title was stored instead of deleting the key")
	}
}

func newMountedSession(t *testing.T) (*SessionStore, *Session, string) {
	t.Helper()
	store, err := NewSessionStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	id := "20260101-000000"
	live := NewEmptySession(id)
	live.Append(map[string]any{"role": "system", "content": "s"})
	live.Append(map[string]any{"role": "user", "content": "hi"})
	if err := store.Save(live); err != nil {
		t.Fatal(err)
	}
	return store, live, id
}

// The case that made `Archive` unsuitable for a mounted session: the live copy
// holds its own metadata, and its next checkpoint used to erase an edit made on the
// file. SaveMetadata goes through the live copy, so the star must survive it.
func TestSaveMetadataSurvivesTheMountedSessionsNextCheckpoint(t *testing.T) {
	store, live, id := newMountedSession(t)

	live.Meta().Write(func(m map[string]any) { SetStarred(m, true, 50) })
	if err := store.SaveMetadata(live); err != nil {
		t.Fatal(err)
	}
	loaded, err := store.Load(id)
	if err != nil {
		t.Fatal(err)
	}
	if !IsStarred(loaded.Metadata) {
		t.Fatal("the star was not on disk right after SaveMetadata")
	}

	live.Append(map[string]any{"role": "assistant", "content": "hello"})
	if err := store.Save(live); err != nil {
		t.Fatal(err)
	}
	loaded, _ = store.Load(id)
	if !IsStarred(loaded.Metadata) {
		t.Error("the mounted session's next checkpoint erased the star")
	}
	if len(loaded.Messages) != 3 {
		t.Errorf("the file holds %d messages, want 3 (no duplicates, none lost)", len(loaded.Messages))
	}
}

// Mid-turn there can be a tool_calls message whose results are not in yet. A
// metadata save must not write it ahead of the agent's own checkpoint.
func TestSaveMetadataWritesNoMessages(t *testing.T) {
	store, live, id := newMountedSession(t)

	live.Append(map[string]any{"role": "assistant", "content": "", "tool_calls": []any{map[string]any{"id": "c1"}}})
	live.Meta().Write(func(m map[string]any) { SetTitle(m, "named") })
	if err := store.SaveMetadata(live); err != nil {
		t.Fatal(err)
	}
	loaded, _ := store.Load(id)
	if TitleOf(loaded.Metadata) != "named" {
		t.Fatalf("title = %q", TitleOf(loaded.Metadata))
	}
	if len(loaded.Messages) != 2 {
		t.Errorf("SaveMetadata wrote %d messages, want only the 2 already on disk", len(loaded.Messages))
	}
}

// A second call with nothing changed must append nothing: the file is append-only
// and a no-op that grew it would be a leak.
func TestSaveMetadataIsANoOpWhenNothingChanged(t *testing.T) {
	store, live, id := newMountedSession(t)
	live.Meta().Write(func(m map[string]any) { SetStarred(m, true, 50) })
	if err := store.SaveMetadata(live); err != nil {
		t.Fatal(err)
	}
	path, _ := store.Path(id)
	before, _ := os.ReadFile(path)
	if err := store.SaveMetadata(live); err != nil {
		t.Fatal(err)
	}
	after, _ := os.ReadFile(path)
	if string(before) != string(after) {
		t.Error("SaveMetadata appended to the file although the metadata had not changed")
	}
	// And the ordinary Save after it must not write the same metadata again.
	if err := store.Save(live); err != nil {
		t.Fatal(err)
	}
	again, _ := os.ReadFile(path)
	if string(before) != string(again) {
		t.Error("Save re-appended metadata that SaveMetadata had already written")
	}
}

func TestEditMetadataEditsAStoredSession(t *testing.T) {
	store, _, id := newMountedSession(t)
	if err := store.EditMetadata(id, func(m map[string]any) { SetStarred(m, true, 7) }); err != nil {
		t.Fatal(err)
	}
	loaded, _ := store.Load(id)
	if !IsStarred(loaded.Metadata) {
		t.Error("the edit was not stored")
	}
}

func TestEditMetadataRefusesChildrenAndMissingFiles(t *testing.T) {
	store, _, _ := newMountedSession(t)
	if err := store.EditMetadata("sub-20260101-000000-1", func(map[string]any) {}); err == nil {
		t.Error("a delegated session was edited")
	}
	if err := store.EditMetadata("20990101-000000", func(map[string]any) {}); err == nil {
		t.Error("a session with no file was edited")
	}
	if store.Exists("20990101-000000") {
		t.Error("editing a missing session created a file")
	}
}

func TestForkTitle(t *testing.T) {
	cases := []struct{ in, want string }{
		{"", ""},
		{"   ", ""},
		{"PSL 迁移", "PSL 迁移（fork）"},
		// Forking a fork does not stack the mark.
		{"PSL 迁移（fork）", "PSL 迁移（fork）"},
		{"（fork）", ""},
	}
	for _, c := range cases {
		if got := ForkTitle(c.in); got != c.want {
			t.Errorf("ForkTitle(%q) = %q, want %q", c.in, got, c.want)
		}
	}
	// A title at the cap is shortened so the mark survives, and the result is
	// still within the cap.
	long := strings.Repeat("长", TitleMaxRunes)
	got := ForkTitle(long)
	if !strings.HasSuffix(got, ForkTitleSuffix) {
		t.Fatalf("a long title lost its fork mark: %q", got)
	}
	if n := len([]rune(got)); n > TitleMaxRunes {
		t.Fatalf("the fork title has %d runes, over the cap of %d", n, TitleMaxRunes)
	}
	if NormalizeTitle(got) != got {
		t.Fatalf("the fork title is not stable under normalisation: %q", got)
	}
}

func TestForkDropsTheStarAndMarksTheTitle(t *testing.T) {
	store, err := NewSessionStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	forkFixture(t, store, "20260101-000000")
	if err := store.EditMetadata("20260101-000000", func(m map[string]any) {
		SetStarred(m, true, 5)
		SetTitle(m, "the original")
	}); err != nil {
		t.Fatal(err)
	}
	newID, err := store.Fork("20260101-000000", "the answer to one", 0)
	if err != nil {
		t.Fatal(err)
	}
	forked, _ := store.Load(newID)
	if IsStarred(forked.Metadata) {
		t.Error("the fork inherited the star")
	}
	if got := TitleOf(forked.Metadata); got != "the original（fork）" {
		t.Errorf("the fork's title is %q, want %q", got, "the original（fork）")
	}
	// The source keeps its own name.
	source, _ := store.Load("20260101-000000")
	if got := TitleOf(source.Metadata); got != "the original" {
		t.Errorf("the source's title changed to %q", got)
	}
	if _, present := forked.Metadata[StarredAtKey]; present {
		t.Error("the fork inherited starred_at")
	}
}
