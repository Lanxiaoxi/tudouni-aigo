package track

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func newStore(t *testing.T) *Store {
	t.Helper()
	return NewStore(t.TempDir())
}

func mustCreate(t *testing.T, store *Store, title string) Track {
	t.Helper()
	created, err := store.Create(title, time.Now())
	if err != nil {
		t.Fatalf("Create(%q): %v", title, err)
	}
	// Backdate the record past the racy window: a freshly written track.json is
	// (correctly) never served from the render cache, which would make every cache
	// test below measure the freshness guard instead of the fingerprint.
	dir, _ := store.Dir(created.ID)
	old := time.Now().Add(-time.Minute)
	_ = os.Chtimes(filepath.Join(dir, MetaFile), old, old)
	_ = os.Chtimes(filepath.Join(dir, ContextDir, DefaultContextFile), old, old)
	return created
}

func codeOf(err error) string {
	if err == nil {
		return ""
	}
	return ErrorOf(err).Code
}

// writeFile writes a file under a Track and backdates it past the racy window, so
// a cache test is about the fingerprint and not about the freshness guard.
func writeFile(t *testing.T, store *Store, id, rel, content string) {
	t.Helper()
	dir, _ := store.Dir(id)
	path := filepath.Join(dir, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-time.Minute)
	_ = os.Chtimes(path, old, old)
}

func TestIDsHaveTheContractShape(t *testing.T) {
	id := NewID(time.Now())
	if !ValidID(id) {
		t.Fatalf("a minted id is not valid: %q", id)
	}
	for _, bad := range []string{
		"", "tr-", "tr-abc-123456", "tr-abcd-12345", "tr-abcd-1234567",
		"TR-abcd-123456", "tr-abcd-12345A", "../tr-abcd-123456", "tr-abcd-123456/x",
		"tr-abcd-123456\n", "tr-abcdefghijklmnopq-123456",
	} {
		if ValidID(bad) {
			t.Errorf("%q must not be a valid id", bad)
		}
	}
	if NewID(time.Now()) == NewID(time.Now()) {
		t.Error("two ids minted in the same instant collided")
	}
}

func TestTitlesAreTrimmedAndBounded(t *testing.T) {
	if got, err := NormalizeTitle("  鉴权重构 \n"); err != nil || got != "鉴权重构" {
		t.Fatalf("got %q, %v", got, err)
	}
	for name, bad := range map[string]string{
		"empty":     "",
		"blank":     "  \t ",
		"newline":   "a\nb",
		"tab":       "a\tb",
		"too long":  strings.Repeat("长", MaxTitleRunes+1),
		"bad utf-8": "a\xffb",
	} {
		if _, err := NormalizeTitle(bad); codeOf(err) != CodeBadTitle {
			t.Errorf("%s: err = %v, want bad_title", name, err)
		}
	}
	if _, err := NormalizeTitle(strings.Repeat("长", MaxTitleRunes)); err != nil {
		t.Errorf("a title of exactly the limit was refused: %v", err)
	}
}

func TestCreateMakesTheLayoutAndLoadsBack(t *testing.T) {
	store := newStore(t)
	created := mustCreate(t, store, " 鉴权重构 ")
	if created.Status != StatusActive || created.Title != "鉴权重构" || created.Schema != SchemaVersion {
		t.Fatalf("created = %+v", created)
	}
	dir, _ := store.Dir(created.ID)
	for _, sub := range []string{ContextDir, FilesDir} {
		if info, err := os.Stat(filepath.Join(dir, sub)); err != nil || !info.IsDir() {
			t.Errorf("%s was not created: %v", sub, err)
		}
	}
	if info, err := os.Stat(filepath.Join(dir, ContextDir, DefaultContextFile)); err != nil || info.Size() != 0 {
		t.Errorf("the default context file is missing or not empty: %v", err)
	}
	loaded, err := store.Load(created.ID)
	if err != nil || loaded != created {
		t.Fatalf("Load = %+v, %v; want %+v", loaded, err, created)
	}
	// No staging directory is left beside it.
	items, _ := os.ReadDir(store.TracksDir())
	for _, item := range items {
		if strings.HasPrefix(item.Name(), ".") {
			t.Errorf("leftover %s", item.Name())
		}
	}
}

// Windows refuses to rename a directory while a sync client or scanner holds a
// handle in it; Create must then fall back to building the Track in place.
func TestCreateFallsBackWhenTheStagingRenameIsRefused(t *testing.T) {
	store := newStore(t)
	saved := renameStage
	renameStage = func(from, to string) error {
		return &os.LinkError{Op: "rename", Old: from, New: to, Err: os.ErrPermission}
	}
	t.Cleanup(func() { renameStage = saved })

	created := mustCreate(t, store, "test")
	loaded, err := store.Load(created.ID)
	if err != nil || loaded != created {
		t.Fatalf("Load = %+v, %v; want %+v", loaded, err, created)
	}
	dir, _ := store.Dir(created.ID)
	for _, sub := range []string{ContextDir, FilesDir} {
		if info, err := os.Stat(filepath.Join(dir, sub)); err != nil || !info.IsDir() {
			t.Errorf("%s was not created: %v", sub, err)
		}
	}
	if _, err := os.Stat(filepath.Join(dir, ContextDir, DefaultContextFile)); err != nil {
		t.Errorf("the default context file is missing: %v", err)
	}
	items, _ := os.ReadDir(store.TracksDir())
	for _, item := range items {
		if strings.HasPrefix(item.Name(), ".") {
			t.Errorf("leftover %s", item.Name())
		}
	}
}

func TestLifecycleTransitions(t *testing.T) {
	store := newStore(t)
	now := time.Now()
	type step struct {
		action Action
		want   Status
		code   string // "" = allowed
	}
	cases := []struct {
		name  string
		steps []step
	}{
		{"pause and resume", []step{{ActionPause, StatusPaused, ""}, {ActionResume, StatusActive, ""}}},
		{"archive from active and reopen", []step{{ActionArchive, StatusArchived, ""}, {ActionReopen, StatusActive, ""}}},
		{"archive from paused", []step{{ActionPause, StatusPaused, ""}, {ActionArchive, StatusArchived, ""}}},
		{"resume an active one", []step{{ActionResume, StatusActive, CodeBadState}}},
		{"pause a paused one", []step{{ActionPause, StatusPaused, ""}, {ActionPause, StatusPaused, CodeBadState}}},
		{"reopen an active one", []step{{ActionReopen, StatusActive, CodeBadState}}},
		{"pause an archived one", []step{{ActionArchive, StatusArchived, ""}, {ActionPause, StatusArchived, CodeBadState}}},
		{"resume an archived one", []step{{ActionArchive, StatusArchived, ""}, {ActionResume, StatusArchived, CodeBadState}}},
		{"archive an archived one", []step{{ActionArchive, StatusArchived, ""}, {ActionArchive, StatusArchived, CodeBadState}}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			created := mustCreate(t, store, tc.name)
			for _, s := range tc.steps {
				got, err := store.Apply(created.ID, s.action, now)
				if s.code != "" {
					if codeOf(err) != s.code {
						t.Fatalf("%s: err = %v, want %s", s.action, err, s.code)
					}
				} else if err != nil {
					t.Fatalf("%s: %v", s.action, err)
				} else if got.Status != s.want {
					t.Fatalf("%s: status = %s, want %s", s.action, got.Status, s.want)
				}
				// A refusal changes nothing on disk.
				onDisk, _ := store.Load(created.ID)
				if onDisk.Status != s.want {
					t.Fatalf("after %s the file says %s, want %s", s.action, onDisk.Status, s.want)
				}
			}
		})
	}
}

func TestArchivingStampsAndReopeningClears(t *testing.T) {
	store := newStore(t)
	created := mustCreate(t, store, "t")
	at := time.UnixMilli(1_800_000_000_000)
	archived, err := store.Apply(created.ID, ActionArchive, at)
	if err != nil || archived.ArchivedAtMs != 1_800_000_000_000 || archived.UpdatedAtMs != archived.ArchivedAtMs {
		t.Fatalf("archived = %+v, %v", archived, err)
	}
	reopened, err := store.Apply(created.ID, ActionReopen, at.Add(time.Second))
	if err != nil || reopened.ArchivedAtMs != 0 {
		t.Fatalf("reopened = %+v, %v", reopened, err)
	}
}

func TestRenameKeepsStatusAndValidates(t *testing.T) {
	store := newStore(t)
	created := mustCreate(t, store, "old")
	_, _ = store.Apply(created.ID, ActionPause, time.Now())
	renamed, err := store.Rename(created.ID, " new ", time.Now())
	if err != nil || renamed.Title != "new" || renamed.Status != StatusPaused {
		t.Fatalf("renamed = %+v, %v", renamed, err)
	}
	if _, err := store.Rename(created.ID, "a\nb", time.Now()); codeOf(err) != CodeBadTitle {
		t.Errorf("a multi-line title was accepted: %v", err)
	}
	if _, err := store.Rename("tr-aaaa-bbbbbb", "x", time.Now()); codeOf(err) != CodeNotFound {
		t.Errorf("renaming a missing Track: %v", err)
	}
	if _, err := store.Rename("../x", "x", time.Now()); codeOf(err) != CodeBadID {
		t.Errorf("a path-like id was accepted: %v", err)
	}
}

func TestDeleteOnlyWorksOnArchivedTracks(t *testing.T) {
	store := newStore(t)
	created := mustCreate(t, store, "t")
	writeFile(t, store, created.ID, "context/a.md", "hi")
	if err := store.Delete(created.ID, time.Now()); codeOf(err) != CodeBadState {
		t.Fatalf("deleting an active Track: %v", err)
	}
	_, _ = store.Apply(created.ID, ActionArchive, time.Now())
	if err := store.Delete(created.ID, time.Now()); err != nil {
		t.Fatalf("deleting an archived Track: %v", err)
	}
	dir, _ := store.Dir(created.ID)
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Errorf("the directory survived: %v", err)
	}
	if _, err := store.Load(created.ID); codeOf(err) != CodeNotFound {
		t.Errorf("Load after delete: %v", err)
	}
	if err := store.Delete(created.ID, time.Now()); codeOf(err) != CodeNotFound {
		t.Errorf("a second delete: %v", err)
	}
	// The lock folder stays by design (lock files are never removed); nothing else may.
	items, _ := os.ReadDir(store.TracksDir())
	for _, item := range items {
		if item.Name() != LocksDir {
			t.Errorf("the tracks directory still holds %s", item.Name())
		}
	}
}

func TestADirectoryWithABrokenRecordIsListedWithAReason(t *testing.T) {
	store := newStore(t)
	good := mustCreate(t, store, "good")
	cases := map[string]string{
		"garbage":      "{not json",
		"wrong schema": `{"schema":9,"id":"%ID%","title":"t","status":"active","created_at_ms":1,"updated_at_ms":1}`,
		"wrong id":     `{"schema":1,"id":"tr-zzzz-zzzzzz","title":"t","status":"active","created_at_ms":1,"updated_at_ms":1}`,
		"bad status":   `{"schema":1,"id":"%ID%","title":"t","status":"done","created_at_ms":1,"updated_at_ms":1}`,
		"no title":     `{"schema":1,"id":"%ID%","title":"","status":"active","created_at_ms":1,"updated_at_ms":1}`,
		"empty file":   ``,
	}
	i := 0
	ids := map[string]string{}
	for name, body := range cases {
		i++
		id := "tr-brk" + string(rune('a'+i)) + "-abcdef"
		ids[name] = id
		dir := filepath.Join(store.TracksDir(), id)
		_ = os.MkdirAll(dir, 0o755)
		_ = os.WriteFile(filepath.Join(dir, MetaFile), []byte(strings.ReplaceAll(body, "%ID%", id)), 0o644)
	}
	// A directory with no record at all, and one that is not an id.
	missing := "tr-nometa-abcdef"
	_ = os.MkdirAll(filepath.Join(store.TracksDir(), missing), 0o755)
	_ = os.MkdirAll(filepath.Join(store.TracksDir(), "scratch"), 0o755)
	// Staging and trash names are not Tracks.
	_ = os.MkdirAll(filepath.Join(store.TracksDir(), ".new-tr-aaaa-bbbbbb"), 0o755)

	rows, err := store.Summaries()
	if err != nil {
		t.Fatal(err)
	}
	broken := map[string]string{}
	var healthy []string
	for _, row := range rows {
		if row.Broken != "" {
			broken[row.ID] = row.Broken
		} else {
			healthy = append(healthy, row.ID)
		}
	}
	if len(healthy) != 1 || healthy[0] != good.ID {
		t.Errorf("healthy = %v, want only %s", healthy, good.ID)
	}
	for name, id := range ids {
		if broken[id] == "" {
			t.Errorf("%s: %s was not reported broken (rows %v)", name, id, broken)
		}
	}
	if broken[missing] == "" || broken["scratch"] == "" {
		t.Errorf("record-less and non-id directories must be listed: %v", broken)
	}
	if len(broken) != len(cases)+2 {
		t.Errorf("broken rows = %d, want %d: %v", len(broken), len(cases)+2, broken)
	}
	// A broken Track refuses verbs and is never repaired by them.
	id := ids["garbage"]
	if _, err := store.Apply(id, ActionPause, time.Now()); codeOf(err) != CodeBroken {
		t.Errorf("Apply on a broken Track: %v", err)
	}
	raw, _ := os.ReadFile(filepath.Join(store.TracksDir(), id, MetaFile))
	if string(raw) != "{not json" {
		t.Errorf("a refused verb rewrote the broken record: %q", raw)
	}
	if err := store.Delete(id, time.Now()); codeOf(err) != CodeBroken {
		t.Errorf("Delete on a broken Track: %v", err)
	}
}

func TestAnEmptyWorkspaceHasNoTracks(t *testing.T) {
	rows, err := newStore(t).Summaries()
	if err != nil || rows == nil || len(rows) != 0 {
		t.Fatalf("rows = %v, %v", rows, err)
	}
}

func TestConcurrentTransitionsLeaveOneConsistentRecord(t *testing.T) {
	store := newStore(t)
	created := mustCreate(t, store, "t")
	const workers = 8
	results := make(chan error, workers)
	for i := 0; i < workers; i++ {
		go func() {
			_, err := store.Apply(created.ID, ActionPause, time.Now())
			results <- err
		}()
	}
	allowed := 0
	for i := 0; i < workers; i++ {
		err := <-results
		switch codeOf(err) {
		case "":
			allowed++
		case CodeBadState:
		default:
			t.Errorf("unexpected failure: %v", err)
		}
	}
	// Exactly one pause can win: the rest are judged against the record the
	// first one wrote, which is the point of reading after taking the lock.
	if allowed != 1 {
		t.Errorf("%d concurrent pauses succeeded, want 1", allowed)
	}
	if loaded, err := store.Load(created.ID); err != nil || loaded.Status != StatusPaused {
		t.Errorf("final record = %+v, %v", loaded, err)
	}
}

// A lock file left behind (by a crash, or simply by an earlier verb: lock files
// are never removed) holds nothing: only a live handle does.
func TestALeftoverLockFileDoesNotBlock(t *testing.T) {
	store := newStore(t)
	created := mustCreate(t, store, "t")
	path := store.lockPath(created.ID)
	_ = os.MkdirAll(filepath.Dir(path), 0o755)
	_ = os.WriteFile(path, []byte("1\n1\nold\n"), 0o644)
	if _, err := store.Apply(created.ID, ActionPause, time.Now()); err != nil {
		t.Fatalf("a leftover lock file blocked the verb: %v", err)
	}
	// The lock folder is not a Track.
	rows, err := store.List()
	if err != nil || len(rows) != 1 || rows[0].Broken != "" {
		t.Errorf("List = %+v, %v", rows, err)
	}
}

// A held lock makes a second claimant wait and then give up with `locked`; it is
// the OS lock, so this holds within one process too.
func TestAHeldLockRefusesAndReleasingFreesIt(t *testing.T) {
	store := newStore(t)
	created := mustCreate(t, store, "t")
	held, err := store.acquire(created.ID, lockWait)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.acquire(created.ID, 60*time.Millisecond); codeOf(err) != CodeLocked {
		t.Fatalf("second claim while held: %v", err)
	}
	held.release()
	again, err := store.acquire(created.ID, lockWait)
	if err != nil {
		t.Fatalf("claim after release: %v", err)
	}
	again.release()
}

// The race the O_EXCL scheme lost: many claimants at once, each holding the lock
// for a moment. A counter that ever reads above one is two holders at once.
func TestTheLockExcludesUnderContention(t *testing.T) {
	store := newStore(t)
	created := mustCreate(t, store, "t")
	const workers = 16
	var inside, worst int32
	var mu sync.Mutex
	done := make(chan error, workers)
	for i := 0; i < workers; i++ {
		go func() {
			lk, err := store.acquire(created.ID, 10*time.Second)
			if err != nil {
				done <- err
				return
			}
			mu.Lock()
			inside++
			if inside > worst {
				worst = inside
			}
			mu.Unlock()
			time.Sleep(2 * time.Millisecond)
			mu.Lock()
			inside--
			mu.Unlock()
			lk.release()
			done <- nil
		}()
	}
	for i := 0; i < workers; i++ {
		if err := <-done; err != nil {
			t.Fatalf("claim failed: %v", err)
		}
	}
	if worst != 1 {
		t.Errorf("%d holders at once, want 1", worst)
	}
}

// Delete renames the Track directory while holding its lock; the lock must not be
// a handle inside that directory, or Windows refuses the rename.
func TestDeleteSucceedsWhileItsOwnLockIsHeld(t *testing.T) {
	store := newStore(t)
	created := mustCreate(t, store, "t")
	_, _ = store.Apply(created.ID, ActionArchive, time.Now())
	if err := store.Delete(created.ID, time.Now()); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	if _, err := store.acquire(created.ID, lockWait); codeOf(err) != CodeNotFound {
		t.Errorf("claiming a deleted Track: %v", err)
	}
}

func TestIsTextIsUTF8WithoutNUL(t *testing.T) {
	for name, tc := range map[string]struct {
		data []byte
		want bool
	}{
		"ascii":    {[]byte("hello"), true},
		"cjk":      {[]byte("你好"), true},
		"empty":    {nil, true},
		"nul":      {[]byte("a\x00b"), false},
		"invalid":  {[]byte{0xff, 0xfe}, false},
		"png head": {[]byte("\x89PNG\r\n\x1a\n\x00\x00"), false},
	} {
		if got := IsText(tc.data); got != tc.want {
			t.Errorf("%s: IsText = %v, want %v", name, got, tc.want)
		}
	}
}
