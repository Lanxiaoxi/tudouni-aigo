package track

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/Lanxiaoxi/tudouni-aigo/internal/paths"
)

// Store is the set of Tracks of one workspace, on disk.
//
// It holds nothing but the workspace root: every call reads the disk, because
// another process (a second session, the desktop, a person with an editor) may
// have changed it since the last one, and a cache here would be a second opinion
// about a fact the filesystem already states.
type Store struct {
	root string
}

// NewStore makes a store over a workspace root.
func NewStore(workspaceRoot string) *Store { return &Store{root: workspaceRoot} }

// Root is the workspace directory this store was made for.
func (s *Store) Root() string { return s.root }

// TracksDir is `<workspace>/.tudouni/tracks`.
func (s *Store) TracksDir() string {
	return filepath.Join(s.root, paths.RuntimeDirName, DirName)
}

// RelRoot is a Track's root as the model and the front end see it: workspace
// relative, forward slashes, no trailing slash. The id must be valid.
func RelRoot(id string) string { return paths.RuntimeDirName + "/" + DirName + "/" + id }

// Dir is a Track's directory. The id is validated first: it is the only thing
// that keeps a string from the wire out of the path.
func (s *Store) Dir(id string) (string, error) {
	if !ValidID(id) {
		return "", newError(CodeBadID, "%q is not a Track id", truncateForError(id))
	}
	return filepath.Join(s.TracksDir(), id), nil
}

func truncateForError(text string) string {
	const limit = 60
	if utf8.RuneCountInString(text) <= limit {
		return text
	}
	return string([]rune(text)[:limit]) + "…"
}

// maxMetaBytes bounds track.json. A real one is a few hundred bytes, so a bigger
// file is somebody's mistake, and reading it whole on every request is a cost
// nobody agreed to.
const maxMetaBytes = 64 << 10

// Load reads one Track's record.
//
// The two failures a caller must tell apart are separate codes: `not_found` (the
// directory is gone, so a binding to it can be dropped) and `broken` (the
// directory is there but its record cannot be trusted, so a binding must be kept
// and the damage reported).
func (s *Store) Load(id string) (Track, error) {
	dir, err := s.Dir(id)
	if err != nil {
		return Track{}, err
	}
	info, err := os.Lstat(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return Track{}, newError(CodeNotFound, "no Track %s", id)
		}
		return Track{}, newError(CodeBroken, "the Track directory cannot be read: %v", err)
	}
	if !info.IsDir() {
		// A link is refused rather than followed: it could point anywhere, and
		// the content under it is about to be quoted to a model.
		return Track{}, newError(CodeBroken, "%s is not a plain directory", id)
	}
	return readTrack(dir, id)
}

func readTrack(dir, id string) (Track, error) {
	file, err := os.Open(filepath.Join(dir, MetaFile))
	if err != nil {
		if os.IsNotExist(err) {
			return Track{}, newError(CodeBroken, "%s is missing", MetaFile)
		}
		return Track{}, newError(CodeBroken, "%s cannot be read: %v", MetaFile, err)
	}
	defer file.Close()
	raw, err := io.ReadAll(io.LimitReader(file, maxMetaBytes+1))
	if err != nil {
		return Track{}, newError(CodeBroken, "%s cannot be read: %v", MetaFile, err)
	}
	if len(raw) > maxMetaBytes {
		return Track{}, newError(CodeBroken, "%s is larger than %d bytes", MetaFile, maxMetaBytes)
	}
	var track Track
	if err := json.Unmarshal(raw, &track); err != nil {
		return Track{}, newError(CodeBroken, "%s is not valid JSON: %v", MetaFile, err)
	}
	if reason := validateRecord(track, id); reason != "" {
		return Track{}, newError(CodeBroken, "%s", reason)
	}
	return track, nil
}

// validateRecord says what is wrong with a decoded record, or "".
//
// The id has to match the directory name: a copied directory carrying the
// original's record would otherwise be two Tracks answering to one id.
func validateRecord(track Track, dirID string) string {
	switch {
	case track.Schema != SchemaVersion:
		if track.Schema > SchemaVersion {
			return fmt.Sprintf("%s was written by a newer version (schema %d)", MetaFile, track.Schema)
		}
		return fmt.Sprintf("%s has schema %d, expected %d", MetaFile, track.Schema, SchemaVersion)
	case track.ID != dirID:
		return fmt.Sprintf("%s says id %q but the directory is %q", MetaFile, truncateForError(track.ID), dirID)
	case !track.Status.Valid():
		return fmt.Sprintf("%s has an unknown status %q", MetaFile, truncateForError(string(track.Status)))
	case track.CreatedAtMs < 0 || track.UpdatedAtMs < 0 || track.ArchivedAtMs < 0:
		return fmt.Sprintf("%s has a negative timestamp", MetaFile)
	}
	if title, err := NormalizeTitle(track.Title); err != nil || title != track.Title {
		return fmt.Sprintf("%s has an unusable title", MetaFile)
	}
	return ""
}

// writeTrack replaces track.json through a temporary file in the same directory,
// so a reader sees the old record or the new one and never half of either.
func writeTrack(dir string, track Track) error {
	raw, err := json.MarshalIndent(track, "", "  ")
	if err != nil {
		return newError(CodeIO, "could not encode %s: %v", MetaFile, err)
	}
	raw = append(raw, '\n')
	temp := filepath.Join(dir, fmt.Sprintf(".%s.%d-%s.tmp", MetaFile, os.Getpid(), randomString(6)))
	file, err := os.OpenFile(temp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		return newError(CodeIO, "could not write %s: %v", MetaFile, err)
	}
	_, err = file.Write(raw)
	if err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		os.Remove(temp)
		return newError(CodeIO, "could not write %s: %v", MetaFile, err)
	}
	if err := renameWithRetry(temp, filepath.Join(dir, MetaFile)); err != nil {
		os.Remove(temp)
		return newError(CodeIO, "could not replace %s: %v", MetaFile, err)
	}
	return nil
}

// renameWithRetry exists for Windows: Go opens files without FILE_SHARE_DELETE, so
// replacing a file that a reader has open at that instant (another session
// rendering the Track) fails with an access error that clears a few milliseconds
// later.
func renameWithRetry(from, to string) error {
	var err error
	wait := renameRetryWait
	for attempt := 0; attempt < renameAttempts; attempt++ {
		if err = os.Rename(from, to); err == nil {
			return nil
		}
		if attempt == renameAttempts-1 {
			break
		}
		time.Sleep(wait)
		if wait *= 2; wait > renameRetryCap {
			wait = renameRetryCap
		}
	}
	return err
}

// renameStage moves a staged Track directory into place. It is a variable so
// tests can simulate a directory rename that Windows keeps refusing.
var renameStage = renameWithRetry

// Create makes a new active Track and returns its record.
//
// The directory is built under a dot-prefixed staging name and renamed into place,
// so no reader ever lists a Track whose track.json has not been written yet (it
// would show up as broken).
func (s *Store) Create(title string, now time.Time) (Track, error) {
	title, err := NormalizeTitle(title)
	if err != nil {
		return Track{}, err
	}
	base := s.TracksDir()
	if err := os.MkdirAll(base, 0o755); err != nil {
		return Track{}, newError(CodeIO, "could not create %s: %v", base, err)
	}
	stamp := now.UnixMilli()
	for attempt := 0; attempt < 5; attempt++ {
		id := NewID(now)
		final := filepath.Join(base, id)
		if _, err := os.Lstat(final); err == nil {
			continue
		}
		stage := filepath.Join(base, ".new-"+id)
		if err := os.Mkdir(stage, 0o755); err != nil {
			return Track{}, newError(CodeIO, "could not create the Track directory: %v", err)
		}
		// A new Track writes the history switch explicitly on; only a record
		// without the field (older runtime) reads as off.
		track := Track{Schema: SchemaVersion, ID: id, Title: title, Status: StatusActive, CreatedAtMs: stamp, UpdatedAtMs: stamp,
			HistoryInjection: true}
		failure := firstError(
			os.Mkdir(filepath.Join(stage, ContextDir), 0o755),
			os.Mkdir(filepath.Join(stage, FilesDir), 0o755),
		)
		if failure == nil {
			failure = writeDefaultContext(stage)
		}
		if failure == nil {
			failure = writeTrack(stage, track)
		}
		if failure != nil {
			os.RemoveAll(stage)
			return Track{}, ErrorOf(failure)
		}
		if renameErr := renameStage(stage, final); renameErr != nil {
			// Renaming a directory fails on Windows for as long as anything
			// holds a handle inside it, and a sync client (OneDrive) or scanner
			// may keep one on a brand-new directory well past any retry budget.
			// Fall back to building in place: the record is written first, so
			// the window in which a reader can see a record-less directory is
			// one file write rather than the whole build.
			os.RemoveAll(stage)
			if err := createInPlace(final, track); err != nil {
				return Track{}, newError(CodeIO, "could not create the Track directory (staging rename: %v): %v", renameErr, ErrorOf(err).Message)
			}
		}
		return track, nil
	}
	return Track{}, newError(CodeIO, "could not find a free Track id")
}

// createInPlace builds a Track directly under its final name. os.Mkdir fails if
// the name is taken, so it never adopts somebody else's directory.
func createInPlace(final string, track Track) error {
	if err := os.Mkdir(final, 0o755); err != nil {
		return newError(CodeIO, "could not create the Track directory: %v", err)
	}
	failure := writeTrack(final, track)
	if failure == nil {
		failure = firstError(
			os.Mkdir(filepath.Join(final, ContextDir), 0o755),
			os.Mkdir(filepath.Join(final, FilesDir), 0o755),
		)
	}
	if failure == nil {
		failure = writeDefaultContext(final)
	}
	if failure != nil {
		os.RemoveAll(final)
		return failure
	}
	return nil
}

// writeDefaultContext seeds context/ with one empty file. Nearly every Track
// starts with the user creating a background file by hand, so it is there already;
// an empty file injects nothing (renderBody skips it).
func writeDefaultContext(dir string) error {
	path := filepath.Join(dir, ContextDir, DefaultContextFile)
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		return newError(CodeIO, "could not create %s/%s: %v", ContextDir, DefaultContextFile, err)
	}
	if err := file.Close(); err != nil {
		return newError(CodeIO, "could not create %s/%s: %v", ContextDir, DefaultContextFile, err)
	}
	return nil
}

// mutate runs one read-validate-write cycle on a Track's record under its lock.
func (s *Store) mutate(id string, now time.Time, edit func(*Track) error) (Track, error) {
	dir, err := s.Dir(id)
	if err != nil {
		return Track{}, err
	}
	lk, err := s.acquire(id, lockWait)
	if err != nil {
		return Track{}, err
	}
	defer lk.release()
	// Read **after** the lock is taken: the record the caller looked at may be
	// seconds old, and the transition has to be judged against the current one.
	track, err := readTrack(dir, id)
	if err != nil {
		return Track{}, err
	}
	if err := edit(&track); err != nil {
		return Track{}, err
	}
	track.UpdatedAtMs = now.UnixMilli()
	if err := writeTrack(dir, track); err != nil {
		return Track{}, err
	}
	return track, nil
}

// Apply performs one status verb: pause, resume, archive or reopen.
func (s *Store) Apply(id string, action Action, now time.Time) (Track, error) {
	switch action {
	case ActionPause, ActionResume, ActionArchive, ActionReopen:
	default:
		return Track{}, newError(CodeUnknownAction, "%q is not a status action", string(action))
	}
	return s.mutate(id, now, func(track *Track) error {
		to, ok := next(track.Status, action)
		if !ok {
			return newError(CodeBadState, "cannot %s a Track that is %s", action, track.Status)
		}
		track.Status = to
		switch to {
		case StatusArchived:
			track.ArchivedAtMs = now.UnixMilli()
		default:
			track.ArchivedAtMs = 0
		}
		return nil
	})
}

// Rename changes a Track's title in any status.
func (s *Store) Rename(id, title string, now time.Time) (Track, error) {
	title, err := NormalizeTitle(title)
	if err != nil {
		return Track{}, err
	}
	return s.mutate(id, now, func(track *Track) error {
		track.Title = title
		return nil
	})
}

// Delete removes an archived Track's whole directory.
//
// The directory is renamed away before it is deleted. A rename is atomic and fails
// as a whole when something holds a file inside open (Windows), leaving the Track
// exactly as it was; deleting in place could leave a Track with its record gone and
// its files half there, which lists as broken and cannot be deleted by this verb.
func (s *Store) Delete(id string, now time.Time) error {
	dir, err := s.Dir(id)
	if err != nil {
		return err
	}
	lk, err := s.acquire(id, lockWait)
	if err != nil {
		return err
	}
	defer lk.release()
	track, err := readTrack(dir, id)
	if err != nil {
		if typed := ErrorOf(err); typed.Code == CodeBroken {
			return newError(CodeBroken, "%s; fix %s or remove the directory by hand", typed.Message, MetaFile)
		}
		return err
	}
	if track.Status != StatusArchived {
		return newError(CodeBadState, "only an archived Track can be deleted, this one is %s", track.Status)
	}
	trash := filepath.Join(s.TracksDir(), fmt.Sprintf(".deleted-%s-%s", id, randomString(6)))
	if err := renameWithRetry(dir, trash); err != nil {
		return newError(CodeIO, "could not remove the Track (is one of its files open?): %v", err)
	}
	// The record is gone either way from here; a leftover that cannot be removed
	// right now is a dot-prefixed directory nothing lists.
	_ = os.RemoveAll(trash)
	return nil
}

// Entry is one row of the Track list: a usable record, or the reason there is none.
type Entry struct {
	ID     string
	Track  Track
	Broken string
}

// List reads every Track directory.
//
// A directory that does not hold a usable Track is listed with the reason rather
// than skipped or repaired: skipping would hide the damage, and repairing means
// guessing. Dot-prefixed names are staging and trash, and plain files are not
// Tracks.
func (s *Store) List() ([]Entry, error) {
	items, err := os.ReadDir(s.TracksDir())
	if err != nil {
		if os.IsNotExist(err) {
			return []Entry{}, nil
		}
		return nil, newError(CodeIO, "could not list Tracks: %v", err)
	}
	entries := []Entry{}
	for _, item := range items {
		name := item.Name()
		if strings.HasPrefix(name, ".") {
			continue
		}
		if !item.IsDir() && item.Type()&os.ModeSymlink == 0 {
			continue
		}
		if !ValidID(name) {
			entries = append(entries, Entry{ID: name, Broken: "the directory name is not a Track id"})
			continue
		}
		track, err := s.Load(name)
		if err != nil {
			entries = append(entries, Entry{ID: name, Broken: ErrorOf(err).Message})
			continue
		}
		entries = append(entries, Entry{ID: name, Track: track})
	}
	sort.SliceStable(entries, func(i, j int) bool {
		a, b := entries[i], entries[j]
		if (a.Broken == "") != (b.Broken == "") {
			return a.Broken == ""
		}
		if a.Track.CreatedAtMs != b.Track.CreatedAtMs {
			return a.Track.CreatedAtMs < b.Track.CreatedAtMs
		}
		return a.ID < b.ID
	})
	return entries, nil
}
