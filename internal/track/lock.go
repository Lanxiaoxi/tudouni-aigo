package track

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// A lifecycle lock, claimed with O_EXCL.
//
// A desktop window runs one runtime process per conversation, so two sessions on
// one workspace are two processes that can both press "archive". The lock is a
// file in the Track's own directory, which makes it advisory (nothing stops a
// person deleting it) and per Track (two Tracks never wait for each other). It
// serialises the read-validate-write cycle of track.json; it does not guard the
// content files, which have ordinary file semantics by design.
//
// It is the same shape as the code index's lock (internal/codeintel/lock.go)
// with a much shorter fuse: a lifecycle write takes milliseconds, so a claim
// older than lockStaleAfter was left by a process that died holding it.
const (
	lockStaleAfter  = 30 * time.Second
	lockWait        = 5 * time.Second
	lockPollEvery   = 20 * time.Millisecond
	// Backoff doubles from renameRetryWait up to renameRetryCap: about 2s in
	// total. A sync client (OneDrive) or a virus scanner that opened a freshly
	// created directory holds it for hundreds of milliseconds, not a few.
	renameAttempts  = 12
	renameRetryWait = 15 * time.Millisecond
	renameRetryCap  = 400 * time.Millisecond
)

type lock struct {
	path  string
	token string
}

// acquire claims the Track directory `dir`.
//
// A directory that does not exist is `not_found` rather than an I/O error: it is
// what a delete that finished first looks like to the waiter behind it.
func acquire(dir string, wait time.Duration) (*lock, error) {
	path := filepath.Join(dir, LockFile)
	deadline := time.Now().Add(wait)
	for {
		file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
		if err == nil {
			token := fmt.Sprintf("%d-%d", os.Getpid(), time.Now().UnixNano())
			_, writeErr := fmt.Fprintf(file, "%d\n%d\n%s\n", os.Getpid(), time.Now().UnixNano(), token)
			closeErr := file.Close()
			if writeErr != nil || closeErr != nil {
				os.Remove(path)
				return nil, newError(CodeIO, "could not write the lock file: %v", firstError(writeErr, closeErr))
			}
			return &lock{path: path, token: token}, nil
		}
		if os.IsNotExist(err) {
			return nil, newError(CodeNotFound, "no such Track")
		}
		if !os.IsExist(err) {
			return nil, newError(CodeIO, "could not claim the Track lock: %v", err)
		}
		if info, statErr := os.Stat(path); statErr == nil && time.Since(info.ModTime()) > lockStaleAfter {
			// Two waiters can both decide this and both remove; exactly one
			// wins the O_EXCL on the next lap, so the loser simply loops.
			os.Remove(path)
			continue
		}
		if time.Now().After(deadline) {
			return nil, newError(CodeLocked, "another session is changing this Track; try again in a moment")
		}
		time.Sleep(lockPollEvery)
	}
}

// release gives the claim back, but only if the file is still this claim's: a
// holder that outlived the stale window must not delete its successor's lock.
func (l *lock) release() {
	if l == nil {
		return
	}
	raw, err := os.ReadFile(l.path)
	if err != nil {
		return
	}
	lines := strings.Split(strings.TrimSpace(string(raw)), "\n")
	if len(lines) >= 3 && strings.TrimSpace(lines[2]) == l.token {
		os.Remove(l.path)
	}
}

func firstError(errs ...error) error {
	for _, err := range errs {
		if err != nil {
			return err
		}
	}
	return nil
}
