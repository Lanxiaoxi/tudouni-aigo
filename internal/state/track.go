package state

import "strings"

// The Track membership of a session (docs/design/track-contract.md section 3).
//
// Membership lives **only** here, in the session's metadata, and never in the
// Track's directory: two copies of "who belongs to this Track" would be two
// answers that drift the first time one writer dies between the two writes. The
// session list reads it back from the same record (`sessions.items[].track_id`).
//
// The record is a bare reference. What the Track *is* (its title, its status, its
// files) is read from disk at the moment it is needed, so a rename or an archive
// reaches every member session on its next request without anybody having to
// update them.
const (
	// TrackKey is where the reference lives in session metadata, at the same
	// level as GoalKey and TicketKey.
	TrackKey = "track"
)

// TrackRef is the reference a session holds on its Track.
type TrackRef struct {
	ID         string
	JoinedAtMs int64
}

// Wire is the reference as the metadata record stores it.
func (r TrackRef) Wire() map[string]any {
	return map[string]any{"id": r.ID, "joined_at_ms": r.JoinedAtMs}
}

// LoadTrackRef reads the reference out of metadata. A missing, mistyped or id-less
// block reads as "not in a Track": a session must never be handed a Track it
// cannot name.
func LoadTrackRef(metadata map[string]any) (TrackRef, bool) {
	raw, ok := metadata[TrackKey].(map[string]any)
	if !ok {
		return TrackRef{}, false
	}
	id, _ := raw["id"].(string)
	if strings.TrimSpace(id) == "" {
		return TrackRef{}, false
	}
	return TrackRef{ID: id, JoinedAtMs: wireInt(raw["joined_at_ms"])}, true
}

// SetTrackRef records the reference and reports whether the record changed.
//
// Binding the Track the session is already in keeps its original `joined_at_ms`
// and changes nothing, so a front end that re-sends the bind on every open does
// not cost a session write each time (the same rule BindTicket follows).
func SetTrackRef(metadata map[string]any, id string, nowMs int64) bool {
	if previous, ok := LoadTrackRef(metadata); ok && previous.ID == id {
		return false
	}
	metadata[TrackKey] = TrackRef{ID: id, JoinedAtMs: nowMs}.Wire()
	return true
}

// ClearTrackRef removes the reference and reports whether there was one.
func ClearTrackRef(metadata map[string]any) bool {
	if _, present := metadata[TrackKey]; !present {
		return false
	}
	delete(metadata, TrackKey)
	return true
}
