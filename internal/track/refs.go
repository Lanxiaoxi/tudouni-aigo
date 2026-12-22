package track

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
	"unicode"

	"github.com/Lanxiaoxi/tudouni-aigo/internal/paths"
)

// References (protocol 28, docs/design/track-contract-4.md).
//
// A reference is a workspace file the Track lists in its manifest **by path**,
// instead of holding a copy under `files/`. A copy goes stale the moment its
// source is edited; a reference is read by the model with its ordinary file
// tools, so it is always the current text. Files outside the workspace cannot
// be referenced (the file tools refuse them) and are still copied by the
// front end.
//
// The runtime only ever **stats** a referenced file, it never reads or quotes
// its content: what reaches the request is one manifest line. That is why a
// link or a junction under the path is reported rather than followed only as
// far as the stat goes; the read itself happens through the file tools, which
// enforce the workspace boundary on their own.

// ProblemMissing: a referenced file is gone (moved, renamed or deleted).
const ProblemMissing = "missing"

// refsSchema is refs.json's own version.
const refsSchema = 1

// maxRefsBytes bounds refs.json. MaxRefFiles paths fit in a fraction of it.
const maxRefsBytes = 64 << 10

type refsRecord struct {
	Schema int        `json:"schema"`
	Refs   []RefEntry `json:"refs"`
}

// RefEntry is one reference as refs.json stores it.
type RefEntry struct {
	// Path is workspace relative, forward slashes.
	Path      string `json:"path"`
	AddedAtMs int64  `json:"added_at_ms"`
}

// RefFile is one row of `ref_files`.
type RefFile struct {
	Path    string
	Size    int64
	MtimeMs int64
	// Missing says the file is not there (or is not a plain file) right now.
	Missing bool
}

// NormalizeRefPath checks a workspace-relative path for a reference: relative,
// forward slashes, no empty / `.` / `..` segment, no control characters, and not
// under `.tudouni/` (the control plane: a Track pointing into it would be
// pointing at runtime state, never at a project file).
func NormalizeRefPath(raw string) (string, error) {
	rel := strings.TrimSpace(raw)
	switch {
	case rel == "":
		return "", newError(CodeBadPath, "a reference needs a path")
	case strings.Contains(rel, "\\"):
		return "", newError(CodeBadPath, "a reference path uses forward slashes")
	case strings.HasPrefix(rel, "/") || strings.Contains(rel, ":"):
		return "", newError(CodeBadPath, "a reference path is relative to the workspace")
	}
	for _, r := range rel {
		if unicode.IsControl(r) {
			return "", newError(CodeBadPath, "a reference path must not contain control characters")
		}
	}
	parts := strings.Split(rel, "/")
	for _, part := range parts {
		if part == "" || part == "." || part == ".." {
			return "", newError(CodeBadPath, "%q is not a plain workspace path", truncateForError(rel))
		}
	}
	if strings.EqualFold(parts[0], paths.RuntimeDirName) {
		return "", newError(CodeBadPath, "files under %s/ cannot be referenced", paths.RuntimeDirName)
	}
	return rel, nil
}

// readRefs reads refs.json. A missing file is no references; an unusable one is
// reported (the second return) and read as none. It does not break the Track:
// references are a listing, and a broken listing costs only itself.
func readRefs(dir string) ([]RefEntry, string) {
	file, err := os.Open(filepath.Join(dir, RefsFile))
	if err != nil {
		if os.IsNotExist(err) {
			return nil, ""
		}
		return nil, fmt.Sprintf("%s cannot be read: %v", RefsFile, err)
	}
	defer file.Close()
	raw, err := io.ReadAll(io.LimitReader(file, maxRefsBytes+1))
	if err != nil {
		return nil, fmt.Sprintf("%s cannot be read: %v", RefsFile, err)
	}
	if len(raw) > maxRefsBytes {
		return nil, fmt.Sprintf("%s is larger than %d bytes", RefsFile, maxRefsBytes)
	}
	var record refsRecord
	if err := json.Unmarshal(raw, &record); err != nil {
		return nil, fmt.Sprintf("%s is not valid JSON: %v", RefsFile, err)
	}
	if record.Schema != refsSchema {
		return nil, fmt.Sprintf("%s has schema %d, expected %d", RefsFile, record.Schema, refsSchema)
	}
	out := make([]RefEntry, 0, len(record.Refs))
	seen := map[string]bool{}
	for _, ref := range record.Refs {
		rel, err := NormalizeRefPath(ref.Path)
		if err != nil {
			return nil, fmt.Sprintf("%s lists an unusable path: %s", RefsFile, ErrorOf(err).Message)
		}
		if seen[rel] {
			continue
		}
		seen[rel] = true
		ref.Path = rel
		out = append(out, ref)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Path < out[j].Path })
	return out, ""
}

// statRefs stats each referenced file under the workspace root. Path is the
// workspace-relative path; a file that is not a plain file carries Err.
func statRefs(workspaceRoot string, refs []RefEntry) []entry {
	out := make([]entry, 0, len(refs))
	for _, ref := range refs {
		abs := filepath.Join(workspaceRoot, filepath.FromSlash(ref.Path))
		item := entry{Path: ref.Path, Abs: abs}
		info, err := os.Lstat(abs)
		switch {
		case err != nil:
			item.Err = ProblemMissing
		case !info.Mode().IsRegular():
			item.Err = "not a regular file (links are not followed)"
		default:
			item.Regular = true
			item.Size = info.Size()
			item.MtimeNs = info.ModTime().UnixNano()
		}
		out = append(out, item)
	}
	return out
}

// refsStamp is refs.json's own stat, as one entry for the fingerprint.
func refsStamp(dir string) entry {
	item := entry{Path: RefsFile}
	if info, err := os.Stat(filepath.Join(dir, RefsFile)); err == nil {
		item.Regular = true
		item.Size = info.Size()
		item.MtimeNs = info.ModTime().UnixNano()
	} else {
		item.Err = "absent"
	}
	return item
}

// refsPrint is the references' part of the render fingerprint: refs.json's own
// stamp, its read problem, and every referenced file's stat.
func refsPrint(stamp entry, refs []entry, problem string) string {
	var b strings.Builder
	fmt.Fprintf(&b, "|refs:%t:%d:%d:%s:%s", stamp.Regular, stamp.Size, stamp.MtimeNs, stamp.Err, problem)
	for _, item := range refs {
		fmt.Fprintf(&b, "\x00%s:%t:%d:%d:%s", item.Path, item.Regular, item.Size, item.MtimeNs, item.Err)
	}
	return b.String()
}

// AddRef adds a workspace file to the Track's references. The file must exist
// and be a plain file now; a reference that is already there is a success that
// changes nothing.
func (s *Store) AddRef(id, raw string, now time.Time) error {
	rel, err := NormalizeRefPath(raw)
	if err != nil {
		return err
	}
	return s.editRefs(id, func(refs []RefEntry) ([]RefEntry, error) {
		info, statErr := os.Lstat(filepath.Join(s.root, filepath.FromSlash(rel)))
		if statErr != nil {
			return nil, newError(CodeBadPath, "%s does not exist in the workspace", rel)
		}
		if !info.Mode().IsRegular() {
			return nil, newError(CodeBadPath, "%s is not a plain file", rel)
		}
		for _, ref := range refs {
			if ref.Path == rel {
				return nil, nil
			}
		}
		if len(refs) >= MaxRefFiles {
			return nil, newError(CodeTooMany, "a Track references at most %d files", MaxRefFiles)
		}
		return append(refs, RefEntry{Path: rel, AddedAtMs: now.UnixMilli()}), nil
	})
}

// RemoveRef drops a reference. The file itself is never touched; a path that is
// not referenced is a success that changes nothing.
func (s *Store) RemoveRef(id, raw string) error {
	rel, err := NormalizeRefPath(raw)
	if err != nil {
		return err
	}
	return s.editRefs(id, func(refs []RefEntry) ([]RefEntry, error) {
		out := make([]RefEntry, 0, len(refs))
		for _, ref := range refs {
			if ref.Path != rel {
				out = append(out, ref)
			}
		}
		if len(out) == len(refs) {
			return nil, nil
		}
		return out, nil
	})
}

// editRefs runs one read-edit-write of refs.json under the Track's lock. edit
// returns nil, nil for "nothing to change".
func (s *Store) editRefs(id string, edit func([]RefEntry) ([]RefEntry, error)) error {
	dir, err := s.Dir(id)
	if err != nil {
		return err
	}
	lk, err := s.acquire(id, lockWait)
	if err != nil {
		return err
	}
	defer lk.release()
	track, err := readTrack(dir, id)
	if err != nil {
		return err
	}
	if track.Status == StatusArchived {
		return newError(CodeBadState, "an archived Track's references cannot be changed; reopen it first")
	}
	refs, problem := readRefs(dir)
	if problem != "" {
		// Rewriting would drop whatever the unreadable file holds.
		return newError(CodeBroken, "%s; fix or remove it first", problem)
	}
	next, err := edit(refs)
	if err != nil || next == nil {
		return err
	}
	sort.Slice(next, func(i, j int) bool { return next[i].Path < next[j].Path })
	raw, err := json.MarshalIndent(refsRecord{Schema: refsSchema, Refs: next}, "", "  ")
	if err != nil {
		return newError(CodeIO, "could not encode %s: %v", RefsFile, err)
	}
	return writeAtomic(dir, RefsFile, append(raw, '\n'))
}

// writeAtomic replaces dir/name through a temporary file and a rename.
func writeAtomic(dir, name string, raw []byte) error {
	temp := filepath.Join(dir, fmt.Sprintf(".%s.%d-%s.tmp", name, os.Getpid(), randomString(6)))
	file, err := os.OpenFile(temp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		return newError(CodeIO, "could not write %s: %v", name, err)
	}
	_, err = file.Write(raw)
	if err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		os.Remove(temp)
		return newError(CodeIO, "could not write %s: %v", name, err)
	}
	if err := renameWithRetry(temp, filepath.Join(dir, name)); err != nil {
		os.Remove(temp)
		return newError(CodeIO, "could not replace %s: %v", name, err)
	}
	return nil
}
