package host

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

// writeMax bounds one `fs_write`. The content travels as one JSON string on one
// line, and an inbound line is capped at maxLineBytes; escaping can double a
// body, so half of that is the most that is guaranteed to fit.
const writeMax = 16 << 20

// The mutating `fs_*` requests: what the Explorer's editor and its tree's
// new/rename/delete actions send.
//
// They are a person's own actions on their workspace, made through the same
// boundary as the reads (`resolve` → `SafePath`), and deliberately **not** run
// through the agent's permission policy: that policy governs what the model may
// do on someone's behalf, and nobody needs to approve their own keystrokes. For
// the same reason the control plane (`.tudouni`, `.tudouni.json`, …) is not
// refused here — it is "writable only by hand", and this is by hand.
//
// The root itself can never be the target of a create, rename or delete: the
// workspace is the thing these requests act inside, not something they may
// remove or move.

// mutateTarget resolves a path for a mutating request and refuses the root.
//
// It returns the lexical path, not SafePath's resolved one. SafePath already
// refused anything that goes through a link, so the two name the same file —
// except for case: on a case-insensitive filesystem the resolved form of
// `A.txt` is the existing `a.txt`, which would turn a rename that only changes
// case into a no-op.
func (s *filesystemService) mutateTarget(p, what string) (resolved, *wireError) {
	target, werr := s.resolve(p)
	if werr != nil {
		return resolved{}, werr
	}
	if target.rel == "" {
		return resolved{}, errf(CodeBadRequest, "%s: the workspace root cannot be the target", what)
	}
	return target, nil
}

// --- fs_write -------------------------------------------------------------------

// write replaces the content of an existing file.
//
// `base_mtime_ms` / `base_size` are what the caller last saw (from `fs_read` or
// a previous `fs_write`). When given and the file no longer matches, the answer
// is `conflict` and nothing is written: the file was changed by somebody else —
// the agent, a terminal, another program — and silently overwriting that is the
// one outcome an editor must not have. Omitting both is the caller's explicit
// "overwrite anyway".
func (s *filesystemService) write(msg map[string]any) (any, *wireError) {
	target, werr := s.mutateTarget(argString(msg, "path"), "fs_write")
	if werr != nil {
		return nil, werr
	}
	raw, present := msg["content"]
	content, isString := raw.(string)
	if !present || !isString {
		return nil, errf(CodeBadRequest, "content must be a string")
	}
	if len(content) > writeMax {
		return nil, errf(CodeTooLarge, "content is %d bytes, limit is %d", len(content), writeMax)
	}
	baseMtime, werr := argInt64(msg, "base_mtime_ms", -1)
	if werr != nil {
		return nil, werr
	}
	baseSize, werr := argInt64(msg, "base_size", -1)
	if werr != nil {
		return nil, werr
	}

	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	info, err := os.Lstat(target.lexical)
	if err != nil {
		return nil, ioError(err, "fs_write")
	}
	if !info.Mode().IsRegular() {
		return nil, errf(CodeBadRequest, "not a regular file")
	}
	if (baseMtime >= 0 && info.ModTime().UnixMilli() != baseMtime) || (baseSize >= 0 && info.Size() != baseSize) {
		return nil, errf(CodeConflict, "the file changed on disk since it was read")
	}
	if err := replaceFile(target.lexical, []byte(content), info.Mode().Perm()); err != nil {
		return nil, ioError(err, "fs_write")
	}
	after, err := os.Lstat(target.lexical)
	if err != nil {
		return nil, ioError(err, "fs_write")
	}
	return makeEntry(filepath.Base(target.lexical), target.rel, after), nil
}

// replaceFile writes data over path, atomically when the platform lets it.
//
// The content goes to a temporary file next to the target and is renamed over
// it, so a crash or a full disk leaves the old file rather than half of the new
// one. Windows refuses that rename while another program holds the file open
// without sharing delete (some editors and indexers do); failing the save then
// would be worse than the risk the temporary file avoids, so it falls back to
// writing in place.
func replaceFile(path string, data []byte, perm fs.FileMode) error {
	dir, name := filepath.Split(path)
	tmp, err := os.CreateTemp(dir, "."+name+".tudouni-save-*")
	if err == nil {
		tmpName := tmp.Name()
		_, werr := tmp.Write(data)
		if werr == nil {
			werr = tmp.Sync()
		}
		cerr := tmp.Close()
		if werr == nil {
			werr = cerr
		}
		if werr == nil {
			// Best effort: CreateTemp makes 0600, and the file should keep the
			// mode it had. Windows has no meaningful mode bits to keep.
			_ = os.Chmod(tmpName, perm)
			if rerr := os.Rename(tmpName, path); rerr == nil {
				return nil
			}
		}
		_ = os.Remove(tmpName)
	}
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_TRUNC, 0)
	if err != nil {
		return err
	}
	if _, err := file.Write(data); err != nil {
		file.Close()
		return err
	}
	return file.Close()
}

// --- fs_create ------------------------------------------------------------------

// create makes a new empty file or a directory. Missing parents are created, so
// typing `src/util/new.go` in the tree works the way a person expects; an
// existing target is `exists`, never truncated.
func (s *filesystemService) create(msg map[string]any) (any, *wireError) {
	target, werr := s.mutateTarget(argString(msg, "path"), "fs_create")
	if werr != nil {
		return nil, werr
	}
	kind := argString(msg, "kind")
	if kind == "" {
		kind = "file"
	}
	if kind != "file" && kind != "dir" {
		return nil, errf(CodeBadRequest, `kind must be "file" or "dir"`)
	}

	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	if _, err := os.Lstat(target.lexical); err == nil {
		return nil, errf(CodeExists, "%s already exists", target.rel)
	}
	if err := os.MkdirAll(filepath.Dir(target.lexical), 0o755); err != nil {
		return nil, ioError(err, "fs_create")
	}
	if kind == "dir" {
		if err := os.Mkdir(target.lexical, 0o755); err != nil {
			return nil, createError(err)
		}
	} else {
		file, err := os.OpenFile(target.lexical, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
		if err != nil {
			return nil, createError(err)
		}
		file.Close()
	}
	info, err := os.Lstat(target.lexical)
	if err != nil {
		return nil, ioError(err, "fs_create")
	}
	return makeEntry(filepath.Base(target.lexical), target.rel, info), nil
}

func createError(err error) *wireError {
	if errors.Is(err, fs.ErrExist) {
		return errf(CodeExists, "already exists")
	}
	return ioError(err, "fs_create")
}

// --- fs_rename ------------------------------------------------------------------

// rename moves a file or directory within the workspace. It never replaces
// anything: a `to` that exists is `exists` — except when it is the same file,
// which is what a case-only rename looks like on Windows and macOS.
func (s *filesystemService) rename(msg map[string]any) (any, *wireError) {
	from, werr := s.mutateTarget(argString(msg, "from"), "fs_rename")
	if werr != nil {
		return nil, werr
	}
	to, werr := s.mutateTarget(argString(msg, "to"), "fs_rename")
	if werr != nil {
		return nil, werr
	}
	if from.rel == to.rel {
		return nil, errf(CodeBadRequest, "from and to are the same path")
	}
	if strings.HasPrefix(strings.ToLower(to.rel)+"/", strings.ToLower(from.rel)+"/") &&
		!strings.EqualFold(to.rel, from.rel) {
		return nil, errf(CodeBadRequest, "cannot move a directory into itself")
	}

	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	fromInfo, err := os.Lstat(from.lexical)
	if err != nil {
		return nil, ioError(err, "fs_rename")
	}
	if toInfo, err := os.Lstat(to.lexical); err == nil && !os.SameFile(fromInfo, toInfo) {
		return nil, errf(CodeExists, "%s already exists", to.rel)
	}
	if err := os.MkdirAll(filepath.Dir(to.lexical), 0o755); err != nil {
		return nil, ioError(err, "fs_rename")
	}
	if err := os.Rename(from.lexical, to.lexical); err != nil {
		return nil, ioError(err, "fs_rename")
	}
	info, err := os.Lstat(to.lexical)
	if err != nil {
		return nil, ioError(err, "fs_rename")
	}
	return makeEntry(filepath.Base(to.lexical), to.rel, info), nil
}

// --- fs_delete ------------------------------------------------------------------

// remove deletes a file, or a directory with everything in it. Asking first is
// the front end's job; by the time this runs the person has said yes.
//
// os.RemoveAll does not follow links: a symlink or junction inside the tree is
// removed as a link and its target is left alone (TestFsDeleteKeepsLinkTargets).
// The target itself cannot be a link — `resolve` refuses any path through one.
func (s *filesystemService) remove(msg map[string]any) (any, *wireError) {
	target, werr := s.mutateTarget(argString(msg, "path"), "fs_delete")
	if werr != nil {
		return nil, werr
	}

	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	info, err := os.Lstat(target.lexical)
	if err != nil {
		return nil, ioError(err, "fs_delete")
	}
	if info.IsDir() {
		err = os.RemoveAll(target.lexical)
	} else {
		err = os.Remove(target.lexical)
	}
	if err != nil {
		return nil, ioError(err, "fs_delete")
	}
	return map[string]any{}, nil
}
