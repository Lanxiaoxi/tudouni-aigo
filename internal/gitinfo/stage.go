package gitinfo

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
)

// MaxStagePaths caps one stage or unstage request. The list a panel can send is
// already bounded by MaxEntries; this is the same bound plus room for the
// rename origins an unstage carries along.
const MaxStagePaths = 2 * MaxEntries

// Stage adds the given workspace-relative paths to the index, the way
// `git add -A -- <path>` does: a modified or new file is staged, a deleted one is
// staged as a deletion, and a directory stages everything changed below it. ""
// names the workspace itself.
//
// This and Unstage are the only writes in this package. They touch the index and
// nothing else: the working tree is never modified, so neither can lose work.
func Stage(ctx context.Context, dir string, paths []string) error {
	return applyIndex(ctx, dir, paths, []string{"add", "-A"})
}

// Unstage removes the given paths' staged changes from the index, leaving the
// working tree alone (`git reset -q -- <path>`). Unlike `git restore --staged`,
// `reset` also works on an unborn branch, where there is no HEAD to restore from.
//
// A staged rename is two paths in the index; a caller unstaging one should pass
// both, or the other half stays staged as an addition or a deletion.
func Unstage(ctx context.Context, dir string, paths []string) error {
	return applyIndex(ctx, dir, paths, []string{"reset", "-q"})
}

// applyIndex groups paths by the repository they live in and runs one git
// command per repository.
func applyIndex(ctx context.Context, dir string, paths []string, command []string) error {
	if len(paths) == 0 {
		return fmt.Errorf("%w: no paths given", ErrBadPath)
	}
	if len(paths) > MaxStagePaths {
		return fmt.Errorf("%w: at most %d paths per request", ErrBadPath, MaxStagePaths)
	}
	cleaned := make([]string, 0, len(paths))
	for _, p := range paths {
		c, err := cleanTarget(p)
		if err != nil {
			return err
		}
		cleaned = append(cleaned, c)
	}

	groups := map[string][]string{}
	if _, err := Open(ctx, dir); err == nil {
		groups[dir] = cleaned
	} else if errors.Is(err, ErrNotRepo) {
		// The workspace holds repositories instead of sitting in one: route each
		// path to the repository that owns it.
		for _, c := range cleaned {
			sub, inner, lerr := locateTarget(ctx, dir, c)
			if lerr != nil {
				return lerr
			}
			groups[sub] = append(groups[sub], inner)
		}
	} else {
		return err
	}

	repos := make([]string, 0, len(groups))
	for r := range groups {
		repos = append(repos, r)
	}
	sort.Strings(repos)
	for _, r := range repos {
		if err := runPathspecs(ctx, r, command, groups[r]); err != nil {
			return err
		}
	}
	return nil
}

// cleanTarget is cleanRel that also accepts the workspace itself ("" or ".").
func cleanTarget(rel string) (string, error) {
	if rel == "" || rel == "." {
		return "", nil
	}
	return cleanRel(rel)
}

// runPathspecs runs `git <command> --pathspec-from-file=- --pathspec-file-nul`
// with the paths on stdin. The list can hold thousands of names, which on
// Windows would overflow a command line; stdin has no such limit. Every name is
// a literal pathspec, and "" (the directory git runs in) becomes ".".
func runPathspecs(ctx context.Context, dir string, command, paths []string) error {
	var stdin bytes.Buffer
	for _, p := range paths {
		if p == "" {
			stdin.WriteString(".")
		} else {
			stdin.WriteString(literal(p))
		}
		stdin.WriteByte(0)
	}
	args := append(append([]string{}, command...), "--pathspec-from-file=-", "--pathspec-file-nul")

	ctx, cancel := context.WithTimeout(ctx, commandTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, "git", gitArgs(args)...)
	cmd.Dir = dir
	cmd.Env = gitEnv()
	cmd.Stdin = &stdin
	var out, errBuf bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &errBuf
	if err := cmd.Run(); err != nil {
		var exit *exec.ExitError
		if !errors.As(err, &exit) {
			return err
		}
		msg := strings.TrimSpace(errBuf.String())
		if msg == "" {
			msg = strings.TrimSpace(out.String())
		}
		return fmt.Errorf("git %s failed (exit %d): %s", command[0], exit.ExitCode(), msg)
	}
	return nil
}

// locateTarget is locate for a path that may itself be a repository root (a
// "stage everything in this repository" request names the root). It returns the
// repository directory and the path inside it, "" for the root.
func locateTarget(ctx context.Context, dir, rel string) (string, string, error) {
	if rel == "" {
		return "", "", ErrNotRepo
	}
	parts := strings.Split(rel, "/")
	for i := len(parts); i >= 1; i-- {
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
