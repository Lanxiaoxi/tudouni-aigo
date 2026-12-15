package runtime

import (
	"os"

	ctxwin "github.com/Lanxiaoxi/tudouni-aigo/internal/context"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/paths"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/state"
)

// ForkSession copies a session up to a reply, **with what its references point
// at**, and returns the new id.
//
// `SessionStore.Fork` copies the file: messages and metadata. That is not the
// whole session. A tool message holds a reference line and an `artifact_id`,
// and the body lives under `.tudouni/artifacts/<id>/` — the session's own id,
// on purpose, so two sessions cannot read each other's bodies. A fork under a
// new id therefore opened with every earlier tool result pointing at an empty
// directory, and nothing said so: the store only reports bodies its manifest
// names, and there was no manifest.
//
// So this wraps the store's copy with the two things it cannot do itself:
//
//  1. the artifact directory is copied to the new id, ids unchanged;
//  2. the context ledger (which level each result was shown at) is carried,
//     trimmed to the artifacts the kept messages still reference — items past
//     the cut would otherwise be counted by the budget for results the fork
//     never had.
//
// A failure after the file was written removes the copy again. Returning the
// id of a fork whose references are broken is the bug this exists to fix, and
// a half-made fork the person did not ask for is worse than a refusal.
func ForkSession(store *state.SessionStore, id, reply string, userBefore int) (string, error) {
	source, err := store.Load(id)
	if err != nil {
		return "", err
	}
	newID, err := store.Fork(id, reply, userBefore)
	if err != nil {
		return "", err
	}
	if err := carryArtifacts(store, source, newID); err != nil {
		_ = store.Delete(newID)
		_ = os.RemoveAll(paths.SessionArtifactsDir(newID))
		return "", err
	}
	return newID, nil
}

func carryArtifacts(store *state.SessionStore, source *state.Session, newID string) error {
	if _, err := ctxwin.CopyArtifactsDir(
		paths.SessionArtifactsDir(source.SessionID),
		paths.SessionArtifactsDir(newID),
	); err != nil {
		return err
	}

	saved := source.ContextHandle()
	if saved == nil {
		return nil
	}
	ledger, err := ctxwin.ContextStateFromJSON(saved)
	if err != nil {
		// The source's own ledger does not decode, so the source opens with a
		// fresh one too (see openContext). The fork does the same rather than
		// failing: the bodies are there, and that is what the references need.
		return nil
	}

	forked, err := store.Load(newID)
	if err != nil {
		return err
	}
	referenced := map[string]bool{}
	for _, message := range forked.MessagesSnapshot() {
		collectArtifactIDs(message, referenced)
	}
	kept := make([]*ctxwin.ContextItem, 0, len(ledger.Items))
	for _, item := range ledger.Items {
		if referenced[item.ArtifactID] {
			kept = append(kept, item)
		}
	}
	ledger.Items = kept
	forked.SetContext(ledger)
	return store.Save(forked)
}

// collectArtifactIDs finds every artifact a message points at: a tool
// message's `artifact_id`, the id parsed from an older reference line, and the
// `artifact_id` of each picture part inside a content array.
func collectArtifactIDs(value any, into map[string]bool) {
	switch typed := value.(type) {
	case map[string]any:
		if id := ctxwin.ArtifactIDOf(typed); id != "" {
			into[id] = true
		}
		for _, child := range typed {
			collectArtifactIDs(child, into)
		}
	case []any:
		for _, child := range typed {
			collectArtifactIDs(child, into)
		}
	case []map[string]any:
		for _, child := range typed {
			collectArtifactIDs(child, into)
		}
	}
}
