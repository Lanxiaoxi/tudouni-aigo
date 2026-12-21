package protocol

import (
	"errors"
	"testing"
)

// browserStub is a runtime that can list the request.
type browserStub struct {
	*stubRuntime
	asked string
}

func (b *browserStub) ContextInspect() map[string]any {
	return map[string]any{
		"rows": []any{
			map[string]any{"row_id": "system", "part": "system", "role": "system", "tokens": 120, "preview": "you are"},
			map[string]any{"row_id": "msg:1", "part": "messages", "role": "user", "tokens": 30, "preview": "hi"},
		},
		"estimated_tokens": 150,
		"window":           nil,
		"note_before":      "",
		"note_after":       "task: x",
	}
}

func (b *browserStub) ContextItemRead(rowID string) (map[string]any, error) {
	b.asked = rowID
	if rowID != "system" {
		return nil, errors.New("msg:9 is not part of the current request")
	}
	return map[string]any{"row_id": rowID, "body": "you are a test", "chars": 14, "truncated": false}, nil
}

func TestContextInspectAnswersWithTheRows(t *testing.T) {
	message := onlyMessage(t, driveServer(t, &browserStub{stubRuntime: &stubRuntime{}},
		map[string]any{"v": VERSION, "t": InContextInspect}))
	if kind, _ := String(message, "kind"); kind != UIContextItems {
		t.Fatalf("kind = %q, want %q", kind, UIContextItems)
	}
	rows, ok := message["rows"].([]any)
	if !ok || len(rows) != 2 {
		t.Fatalf("rows = %v", message["rows"])
	}
	checkMessage(t, loadSchema(t, "outbound.schema.json")["ui"], message)
}

func TestContextItemReadAnswersOneBodyAndRefusesInBand(t *testing.T) {
	stub := &browserStub{stubRuntime: &stubRuntime{}}
	message := onlyMessage(t, driveServer(t, stub,
		map[string]any{"v": VERSION, "t": InContextItemRead, "row_id": "system"}))
	if kind, _ := String(message, "kind"); kind != UIContextItem {
		t.Fatalf("kind = %q", kind)
	}
	if body, _ := String(message, "body"); body != "you are a test" || stub.asked != "system" {
		t.Fatalf("body = %q, asked %q", body, stub.asked)
	}
	checkMessage(t, loadSchema(t, "outbound.schema.json")["ui"], message)

	// A stale row and a missing row id are refused as the panel's own message,
	// carrying the row id so the browser can tell which request failed.
	stale := onlyMessage(t, driveServer(t, stub,
		map[string]any{"v": VERSION, "t": InContextItemRead, "row_id": "msg:9"}))
	if TypeOf(stale) != OutUI || stale["problem"] == nil || stale["row_id"] != "msg:9" {
		t.Fatalf("a stale row was not refused in band: %v", stale)
	}
	missing := onlyMessage(t, driveServer(t, stub,
		map[string]any{"v": VERSION, "t": InContextItemRead}))
	if missing["problem"] == nil {
		t.Fatalf("a read without row_id was not refused: %v", missing)
	}
}

func TestContextBrowserSaysUnsupportedInBand(t *testing.T) {
	for _, kind := range []string{InContextInspect, InContextItemRead} {
		message := onlyMessage(t, driveServer(t, &stubRuntime{},
			map[string]any{"v": VERSION, "t": kind, "row_id": "system"}))
		if TypeOf(message) != OutUI || message["problem"] == nil {
			t.Errorf("%s against a runtime without the browser answered %v, want ui with problem", kind, message)
		}
	}
}

func TestTheContextBrowserMessagesMatchTheInboundSchema(t *testing.T) {
	inbound := loadSchema(t, "inbound.schema.json")
	for _, kind := range []string{InContextInspect, InContextItemRead} {
		spec, ok := inbound[kind]
		if !ok {
			t.Fatalf("the inbound schema does not declare %s", kind)
		}
		for _, key := range RequiredKeys[kind] {
			found := false
			for _, declared := range spec.Required {
				found = found || declared == key
			}
			if !found {
				t.Errorf("RequiredKeys[%s] names %q but the schema does not require it", kind, key)
			}
		}
	}
	checkMessage(t, inbound[InContextItemRead],
		map[string]any{"v": VERSION, "t": InContextItemRead, "row_id": "msg:3"})
}
