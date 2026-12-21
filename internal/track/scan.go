package track

import (
	"crypto/sha256"
	"encoding/hex"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"time"
)

// entry is one file found under a Track directory, as a stat walk saw it.
type entry struct {
	// Path is relative to the Track directory with forward slashes
	// ("context/notes/a.md"), which is also how the wire and the model name it.
	Path    string
	Abs     string
	Size    int64
	MtimeNs int64
	// Regular is false for links, devices and anything else that is not a plain
	// file. They are never followed: the content under a link could be anywhere,
	// and it is about to be quoted to a model.
	Regular bool
	// Err is why the entry could not be stated, "" when it could.
	Err string
}

// survey lists every file under dir/sub, sorted by path.
//
// It is the cheap half of an inspection: stat only, no reads. The fingerprint is
// made from it, so "has anything changed" costs a directory walk and nothing
// more. `truncated` says the walk stopped at walkCeiling.
//
// The order is sorted explicitly rather than trusted to the walk: WalkDir visits
// `a/b.md` before `a.md` (a directory sorts by its name), while the contract says
// path order, where `a.md` comes first.
func survey(dir, sub string) (entries []entry, truncated bool) {
	base := filepath.Join(dir, sub)
	_ = filepath.WalkDir(base, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			if path == base {
				// No such folder: an empty Track side, not a failure.
				return filepath.SkipAll
			}
			rel, relErr := filepath.Rel(dir, path)
			if relErr != nil {
				rel = path
			}
			entries = append(entries, entry{Path: filepath.ToSlash(rel), Abs: path, Err: err.Error()})
			if d != nil && d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			return nil
		}
		if len(entries) >= walkCeiling {
			truncated = true
			return filepath.SkipAll
		}
		rel, relErr := filepath.Rel(dir, path)
		if relErr != nil {
			return nil
		}
		item := entry{Path: filepath.ToSlash(rel), Abs: path}
		if !d.Type().IsRegular() {
			item.Err = "not a regular file (links are not followed)"
		} else if info, infoErr := d.Info(); infoErr != nil {
			item.Err = infoErr.Error()
		} else {
			item.Regular = true
			item.Size = info.Size()
			item.MtimeNs = info.ModTime().UnixNano()
		}
		entries = append(entries, item)
		return nil
	})
	sort.Slice(entries, func(i, j int) bool { return entries[i].Path < entries[j].Path })
	return entries, truncated
}

// metaStamp is track.json's own (size, mtime), part of the fingerprint.
type metaStamp struct {
	present bool
	size    int64
	mtimeNs int64
}

func statMeta(dir string) metaStamp {
	info, err := os.Stat(filepath.Join(dir, MetaFile))
	if err != nil {
		return metaStamp{}
	}
	return metaStamp{present: true, size: info.Size(), mtimeNs: info.ModTime().UnixNano()}
}

// fingerprint hashes what the render depends on: every (path, size, mtime) under
// `context/` and `files/`, and track.json's.
//
// It is a **performance key, never a source of truth** (design 4.5): a hit lets
// the previous render stand, and a miss reads the disk again. It is recomputed
// from a fresh stat walk on every request.
func fingerprint(meta metaStamp, ctx, res, ses []entry, ctxTrunc, resTrunc, sesTrunc bool) string {
	hash := sha256.New()
	write := func(parts ...string) {
		for _, part := range parts {
			hash.Write([]byte(part))
			hash.Write([]byte{0})
		}
	}
	write("meta", strconv.FormatBool(meta.present), strconv.FormatInt(meta.size, 10), strconv.FormatInt(meta.mtimeNs, 10))
	for _, group := range []struct {
		name      string
		list      []entry
		truncated bool
	}{{"context", ctx, ctxTrunc}, {"files", res, resTrunc}, {"sessions", ses, sesTrunc}} {
		write(group.name, strconv.FormatBool(group.truncated), strconv.Itoa(len(group.list)))
		for _, item := range group.list {
			write(item.Path, strconv.FormatBool(item.Regular), strconv.FormatInt(item.Size, 10),
				strconv.FormatInt(item.MtimeNs, 10), item.Err)
		}
	}
	return hex.EncodeToString(hash.Sum(nil))
}

// racy reports whether any stamp is too recent to trust a (size, mtime) match.
//
// Two writes inside one timestamp tick (2 s on FAT, coarse on some network
// shares) leave the stamp unchanged, so a cache keyed on it could keep serving
// the first write's text for ever. A render made while any file is this fresh is
// therefore not stored, and a lookup never reuses over a fresh file. Future
// mtimes (clock skew) count as fresh for the same reason.
func racy(now time.Time, meta metaStamp, lists ...[]entry) bool {
	threshold := now.UnixNano() - int64(racyWindowMs)*int64(time.Millisecond)
	if meta.present && meta.mtimeNs >= threshold {
		return true
	}
	for _, list := range lists {
		for _, item := range list {
			if item.Regular && item.MtimeNs >= threshold {
				return true
			}
		}
	}
	return false
}

// counts totals the regular files of one side, for the list's summary row.
func counts(list []entry) (files int, bytes int64) {
	for _, item := range list {
		if item.Regular {
			files++
			bytes += item.Size
		}
	}
	return files, bytes
}
