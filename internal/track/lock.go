package track

import (
	"errors"
	"os"
	"path/filepath"
	"time"
)

// A lifecycle lock: an operating-system lock on a file outside the Track.
//
// A desktop window runs one runtime process per conversation, so two sessions on
// one workspace are two processes that can both press "archive". The lock
// serialises the read-validate-write cycle of track.json; it does not guard the
// content files, which have ordinary file semantics by design.
//
// It used to be an O_EXCL file taken over once it looked stale. That takeover is
// not mutual exclusion: two waiters can both judge the file stale, one removes it
// and claims a fresh one, and the other's remove then deletes that fresh claim and
// claims again, so both hold the lock. An OS lock (LockFileEx / flock) has no
// stale state at all: the kernel drops it when the holder's handle closes, crash
// included, so there is nothing to take over.
//
// The file lives in `.tudouni/tracks/.locks/<id>.lock`, not in the Track's own
// directory: Delete renames that directory while holding the lock, and Windows
// refuses to rename a directory with an open handle inside it. Lock files are
// never removed, for the same reason any lock-by-path scheme must not: removing a
// file someone is waiting on lets a third process lock a new file of the same name
// while the waiter locks the old one. They are a few dozen empty files at most,
// and the dot-prefixed folder is not listed as a Track.
const (
	// LocksDir is the folder under the tracks directory that holds the lock files.
	LocksDir = ".locks"

	lockWait      = 5 * time.Second
	lockPollEvery = 20 * time.Millisecond
	// Backoff doubles from renameRetryWait up to renameRetryCap: about 3s in
	// total. A sync client (OneDrive) or a virus scanner that opened a freshly
	// created directory holds it for hundreds of milliseconds, not a few.
	renameAttempts  = 12
	renameRetryWait = 15 * time.Millisecond
	renameRetryCap  = 400 * time.Millisecond
)

// errLockBusy is what tryLockFile answers when another handle holds the lock.
var errLockBusy = errors.New("lock is held")

type lock struct {
	file *os.File
}

// lockPath is the lock file of Track `id`. The id must already be valid.
func (s *Store) lockPath(id string) string {
	return filepath.Join(s.TracksDir(), LocksDir, id+".lock")
}

// acquire claims Track `id` for one lifecycle write.
//
// A Track directory that does not exist is `not_found` rather than an I/O error,
// checked **after** the lock is held: it is what a delete that finished first looks
// like to the waiter behind it.
func (s *Store) acquire(id string, wait time.Duration) (*lock, error) {
	dir, err := s.Dir(id)
	if err != nil {
		return nil, err
	}
	if _, err := os.Lstat(dir); os.IsNotExist(err) {
		return nil, newError(CodeNotFound, "no such Track")
	}
	path := s.lockPath(id)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, newError(CodeIO, "could not create the Track lock folder: %v", err)
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o644)
	if err != nil {
		return nil, newError(CodeIO, "could not open the Track lock: %v", err)
	}
	deadline := time.Now().Add(wait)
	for {
		err := tryLockFile(file)
		if err == nil {
			break
		}
		if !errors.Is(err, errLockBusy) {
			file.Close()
			return nil, newError(CodeIO, "could not claim the Track lock: %v", err)
		}
		if time.Now().After(deadline) {
			file.Close()
			return nil, newError(CodeLocked, "another session is changing this Track; try again in a moment")
		}
		time.Sleep(lockPollEvery)
	}
	if _, err := os.Lstat(dir); os.IsNotExist(err) {
		lk := &lock{file: file}
		lk.release()
		return nil, newError(CodeNotFound, "no such Track")
	}
	return &lock{file: file}, nil
}

// release gives the claim back. Closing the handle would drop the lock on its own;
// unlocking first makes the order explicit.
func (l *lock) release() {
	if l == nil || l.file == nil {
		return
	}
	_ = unlockFile(l.file)
	_ = l.file.Close()
	l.file = nil
}

func firstError(errs ...error) error {
	for _, err := range errs {
		if err != nil {
			return err
		}
	}
	return nil
}
