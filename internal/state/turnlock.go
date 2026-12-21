package state

import (
	"errors"
	"path/filepath"

	"github.com/Lanxiaoxi/tudouni-aigo/internal/filelock"
)

// The session turn lock (docs/design/track-contract-3.md section 5).
//
// A runtime holds `<sessions>/.locks/<id>.lock` for the length of one turn. The
// lock only answers "is this session running a turn right now", for another
// process that wants to summarise it; it does not exclude two turns, which is why
// failing to take it never stops a turn. The kernel drops it on a crash, so
// there is no stale state, and the file is never removed.

// TurnLocksDir is the folder inside the store that holds the turn locks. ListIDs
// skips directories, so it is never read as a session.
const TurnLocksDir = ".locks"

// ErrTurnBusy says another handle holds the session's turn lock.
var ErrTurnBusy = errors.New("the session is running a turn")

func (s *SessionStore) turnLockPath(id string) (string, error) {
	if _, err := s.Path(id); err != nil {
		return "", err
	}
	return filepath.Join(s.dir, TurnLocksDir, id+".lock"), nil
}

// ClaimTurn takes session `id`'s turn lock without waiting. ErrTurnBusy means
// another handle holds it.
func (s *SessionStore) ClaimTurn(id string) (*filelock.Lock, error) {
	path, err := s.turnLockPath(id)
	if err != nil {
		return nil, err
	}
	lk, err := filelock.TryLock(path)
	if errors.Is(err, filelock.ErrBusy) {
		return nil, ErrTurnBusy
	}
	return lk, err
}

// TurnIdle reports whether session `id` is not running a turn at this instant:
// it takes the lock and gives it straight back. A caller must not read more into
// it than that moment.
func (s *SessionStore) TurnIdle(id string) (bool, error) {
	lk, err := s.ClaimTurn(id)
	if errors.Is(err, ErrTurnBusy) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	lk.Release()
	return true, nil
}
