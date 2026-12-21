package filelock

import (
	"errors"
	"path/filepath"
	"testing"
)

func TestTryLockExcludesASecondHandleUntilReleased(t *testing.T) {
	path := filepath.Join(t.TempDir(), "locks", "a.lock")
	first, err := TryLock(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := TryLock(path); !errors.Is(err, ErrBusy) {
		t.Fatalf("second TryLock = %v, want ErrBusy", err)
	}
	first.Release()
	first.Release()
	again, err := TryLock(path)
	if err != nil {
		t.Fatalf("after release: %v", err)
	}
	again.Release()
}
