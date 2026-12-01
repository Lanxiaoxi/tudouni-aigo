package gitinfo

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
)

// A workspace that is not itself inside a repository may still hold several:
// a folder that groups a few checkouts side by side is a common layout. These
// limits keep the search a quick look rather than a crawl, because it runs on
// every `git_status` and the panel polls.
const (
	// MaxNestedDepth is how many directory levels below the workspace are looked
	// at: `a/.git`, `a/b/.git`, `a/b/c/.git`.
	MaxNestedDepth = 3
	// MaxNestedRepos caps how many repositories are reported.
	MaxNestedRepos = 32
	// maxNestedDirs bounds the directories visited while searching, so a huge
	// non-repository tree costs a bounded amount of I/O per poll.
	maxNestedDirs = 4000
)

// skippedSearchDirs are never descended into while looking for repositories:
// dependency and build trees are large and do not hold checkouts anyone browses.
var skippedSearchDirs = map[string]bool{
	"node_modules": true,
	"dist":         true,
	"target":       true,
	".tudouni":     true,
}

// FindNested lists the repositories below dir, as workspace-relative slash paths
// in sorted order. A directory counts when it has a `.git` entry (a directory, or
// the file a worktree or submodule leaves); nothing below a found repository is
// searched, since its own status already covers that tree. Links are not
// followed: a repository reached through one lies outside the workspace.
func FindNested(dir string) []string {
	var found []string
	visited := 0
	_ = filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			if d != nil && d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if !d.IsDir() {
			return nil
		}
		if p == dir {
			return nil
		}
		if d.Type()&(fs.ModeSymlink|fs.ModeIrregular) != 0 {
			return fs.SkipDir
		}
		name := d.Name()
		if name == ".git" || skippedSearchDirs[name] {
			return fs.SkipDir
		}
		rel, relErr := filepath.Rel(dir, p)
		if relErr != nil {
			return fs.SkipDir
		}
		rel = filepath.ToSlash(rel)
		visited++
		if visited > maxNestedDirs {
			return fs.SkipAll
		}
		if _, statErr := os.Lstat(filepath.Join(p, ".git")); statErr == nil {
			found = append(found, rel)
			if len(found) >= MaxNestedRepos {
				return fs.SkipAll
			}
			return fs.SkipDir
		}
		if strings.Count(rel, "/")+1 >= MaxNestedDepth {
			return fs.SkipDir
		}
		return nil
	})
	sort.Strings(found)
	return found
}

// nestedStatuses reports every repository below dir. A candidate git does not
// accept as a repository (an empty `.git`, "dubious ownership") is left out, the
// way the workspace itself would read as "not a repository"; any other failure
// is kept on the row so the panel can say which repository it could not read.
func nestedStatuses(ctx context.Context, dir string) ([]RepoStatus, error) {
	out := []RepoStatus{}
	for _, rel := range FindNested(dir) {
		sub := filepath.Join(dir, filepath.FromSlash(rel))
		repo, err := Open(ctx, sub)
		if errors.Is(err, ErrNotRepo) {
			continue
		}
		if err != nil {
			return nil, err
		}
		if repo.Prefix != "" {
			// `.git` here is not this repository's root (a stray file inside some
			// other checkout); reporting it would double-count that checkout.
			continue
		}
		state, err := repoState(ctx, repo)
		if err != nil {
			out = append(out, RepoStatus{Path: rel, Error: err.Error(), RepoState: emptyState()})
			continue
		}
		prefixEntries(state, rel)
		out = append(out, RepoStatus{Path: rel, RepoState: *state})
	}
	return out, nil
}

// prefixEntries turns paths relative to a nested repository into workspace
// paths, which is the only coordinate system the front end has.
func prefixEntries(state *RepoState, rel string) {
	for i := range state.Entries {
		state.Entries[i].Path = rel + "/" + state.Entries[i].Path
		if state.Entries[i].OrigPath != "" {
			state.Entries[i].OrigPath = path.Join(rel, state.Entries[i].OrigPath)
		}
	}
}

// locate finds the repository a workspace-relative file belongs to when the
// workspace itself is not in one: the nearest ancestor directory with a `.git`
// that git accepts as a repository root. It returns that directory and the
// file's path relative to it.
func locate(ctx context.Context, dir, rel string) (string, string, error) {
	parts := strings.Split(rel, "/")
	for i := len(parts) - 1; i >= 1; i-- {
		repoRel := strings.Join(parts[:i], "/")
		if strings.Count(repoRel, "/")+1 > MaxNestedDepth {
			continue
		}
		sub := filepath.Join(dir, filepath.FromSlash(repoRel))
		if _, err := os.Lstat(filepath.Join(sub, ".git")); err != nil {
			continue
		}
		repo, err := Open(ctx, sub)
		if errors.Is(err, ErrNotRepo) {
			continue
		}
		if err != nil {
			return "", "", err
		}
		if repo.Prefix != "" {
			continue
		}
		return sub, strings.Join(parts[i:], "/"), nil
	}
	return "", "", ErrNotRepo
}
