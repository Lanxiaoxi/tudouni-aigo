// Package filelock is a non-blocking, operating-system exclusive lock on a file.
//
// It answers one question, "is somebody holding this right now", across
// processes. The kernel drops the lock when the holding handle closes, crash
// included, so there is never a stale lock to take over. Lock files are never
// removed: removing a file somebody is waiting on lets a third process lock a new
// file of the same name while the waiter locks the old one.
package filelock

import (
	"errors"
	"os"
	"path/filepath"
)

// ErrBusy is what TryLock answers when another handle holds the lock.
var ErrBusy = errors.New("lock is held")

// Lock is one held lock.
type Lock struct {
	file *os.File
}

// TryLock creates the file (and its folder) if needed and locks it without
// waiting. The lock is per handle, so two calls in one process exclude each other.
func TryLock(path string) (*Lock, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, err
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o644)
	if err != nil {
		return nil, err
	}
	if err := tryLockFile(file); err != nil {
		file.Close()
		return nil, err
	}
	return &Lock{file: file}, nil
}

// Release gives the lock back. It is safe on nil and safe to call twice.
func (l *Lock) Release() {
	if l == nil || l.file == nil {
		return
	}
	_ = unlockFile(l.file)
	_ = l.file.Close()
	l.file = nil
}
