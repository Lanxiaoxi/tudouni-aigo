package memory

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"
)

// Usage is how often each published memory has been recalled, and when last.
//
// It answers the panel's "which of these has never helped" question: a memory that
// is never recalled is either obsolete or has triggers nobody's words ever match,
// and both are things a person should look at. It is deliberately **not** a ranking
// signal — feeding recall counts back into retrieval would make the popular memories
// more popular and leave a new one no way in.
//
// It lives in its own file rather than in the entry's frontmatter: the Markdown is
// the fact, and rewriting it on every recall would churn `updated_at`, the file's
// mtime (which triggers an index rebuild) and every diff of the memory directory.
// Like the index it is derived bookkeeping: losing it loses statistics, not memories.
type Usage struct {
	Version int `json:"version"`
	// Since is when counting began (RFC3339). Memories published before it show zero
	// recalls for reasons that have nothing to do with their triggers, and the panel
	// needs this to say so instead of flagging every old memory as dead weight.
	Since   string                `json:"since"`
	Entries map[string]UsageEntry `json:"entries"`
}

// UsageEntry is one memory's recall record.
type UsageEntry struct {
	// Count is how many times the memory was delivered to the model: injected by an
	// automatic recall, or returned by `memory_search`.
	Count int `json:"count"`
	// LastRecalledAt is RFC3339, empty when never recalled.
	LastRecalledAt string `json:"last_recalled_at"`
}

// UsageVersion is the shape of usage.json this build writes.
const UsageVersion = 1

const usageFileName = "usage.json"

func (r *repository) usagePath() string { return filepath.Join(r.root, usageFileName) }

// loadUsage reads usage.json. A missing file is an empty record; a corrupt one is
// reported and treated as empty, because statistics must never stop memory working.
func (r *repository) loadUsage() (*Usage, error) {
	usage := &Usage{Version: UsageVersion, Entries: map[string]UsageEntry{}}
	raw, err := os.ReadFile(r.usagePath())
	if err != nil {
		if os.IsNotExist(err) {
			return usage, nil
		}
		return usage, fmt.Errorf("reading %s: %w", r.usagePath(), err)
	}
	var decoded Usage
	if err := json.Unmarshal(raw, &decoded); err != nil || decoded.Version != UsageVersion {
		if err == nil {
			err = fmt.Errorf("unknown version %d", decoded.Version)
		}
		return usage, fmt.Errorf("%s is unreadable (%v); recall statistics restart from zero", r.usagePath(), err)
	}
	usage.Since = decoded.Since
	if decoded.Entries != nil {
		usage.Entries = decoded.Entries
	}
	return usage, nil
}

func (r *repository) saveUsage(usage *Usage) error {
	usage.Version = UsageVersion
	payload, err := json.MarshalIndent(usage, "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(r.usagePath(), append(payload, '\n'))
}

// RecordRecall counts one delivery of each id to the model.
//
// It takes the cross-process write lock: several sessions share a workspace and a
// read-modify-write without it would lose one session's counts. The ids come from
// this package's own search results, but they are validated anyway since they are
// map keys in a file a person may open. Duplicates within one call count once.
func (w *Workspace) RecordRecall(ids []string) error {
	if len(ids) == 0 {
		return nil
	}
	w.mu.Lock()
	defer w.mu.Unlock()

	release, err := w.repo.lock()
	if err != nil {
		return err
	}
	defer release()

	usage, loadErr := w.repo.loadUsage()
	if loadErr != nil {
		// A corrupt file is overwritten by a fresh one below; it is still worth saying
		// once that the old numbers are gone.
		w.noteProblem("%v", loadErr)
	}
	now := time.Now().Format(time.RFC3339)
	if usage.Since == "" {
		usage.Since = now
	}
	seen := map[string]bool{}
	for _, id := range ids {
		if seen[id] || validateID(id) != nil {
			continue
		}
		seen[id] = true
		record := usage.Entries[id]
		record.Count++
		record.LastRecalledAt = now
		usage.Entries[id] = record
	}
	return w.repo.saveUsage(usage)
}

// usageLocked reads the record for the snapshot; problems degrade to an empty one.
func (w *Workspace) usageLocked() *Usage {
	usage, err := w.repo.loadUsage()
	if err != nil {
		w.noteProblem("%v", err)
	}
	return usage
}
