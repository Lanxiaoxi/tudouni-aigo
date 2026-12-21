package state

import (
	"errors"
	"testing"
)

func TestTurnLockIsHeldUntilReleasedAndNotListed(t *testing.T) {
	store, err := NewSessionStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	session := NewEmptySession("20260101-120000")
	session.Append(map[string]any{"role": "user", "content": "hi"})
	if err := store.Save(session); err != nil {
		t.Fatal(err)
	}
	held, err := store.ClaimTurn(session.SessionID)
	if err != nil {
		t.Fatal(err)
	}
	if idle, err := store.TurnIdle(session.SessionID); err != nil || idle {
		t.Fatalf("TurnIdle while held = %v, %v", idle, err)
	}
	if _, err := store.ClaimTurn(session.SessionID); !errors.Is(err, ErrTurnBusy) {
		t.Fatalf("second ClaimTurn = %v", err)
	}
	held.Release()
	if idle, err := store.TurnIdle(session.SessionID); err != nil || !idle {
		t.Fatalf("TurnIdle after release = %v, %v", idle, err)
	}
	ids := store.ListIDs()
	if len(ids) != 1 || ids[0] != session.SessionID {
		t.Fatalf("ListIDs = %v, the lock folder leaked in", ids)
	}
	if _, err := store.ClaimTurn("../x"); err == nil {
		t.Fatal("a bad id was accepted")
	}
}
