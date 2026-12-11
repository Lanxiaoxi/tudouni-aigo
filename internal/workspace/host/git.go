package host

import (
	"errors"

	"github.com/Lanxiaoxi/tudouni-aigo/internal/gitinfo"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/protocol"
)

// handleGit serves the `git_*` requests. `git_status` and `git_diff` are
// read-only; `git_stage` and `git_unstage` write the index and nothing else, so
// neither can lose work in the working tree.
func (h *Host) handleGit(t string, msg map[string]any) (any, *wireError) {
	switch t {
	case MsgGitStatus:
		status, err := gitinfo.GetStatus(h.reqCtx, h.root)
		if err != nil {
			return nil, gitError(err)
		}
		return status, nil
	case MsgGitDiff:
		// The path crosses the same boundary as every file path before it is turned
		// into a git argument; gitinfo then treats it as a literal pathspec.
		target, werr := h.files.resolve(argString(msg, "path"))
		if werr != nil {
			return nil, werr
		}
		if target.rel == "" {
			return nil, errf(CodeBadRequest, "path must name a file")
		}
		source := argString(msg, "source")
		if source == "" {
			source = gitinfo.SourceWorktree
		}
		switch source {
		case gitinfo.SourceWorktree, gitinfo.SourceIndex, gitinfo.SourceUntracked:
		default:
			return nil, errf(CodeBadRequest, "source must be worktree, index or untracked")
		}
		result, err := gitinfo.GetDiff(h.reqCtx, h.root, target.rel, source)
		if err != nil {
			return nil, gitError(err)
		}
		return result, nil
	case MsgGitStage, MsgGitUnstage:
		return h.gitIndexWrite(t, msg)
	}
	return nil, errf(CodeUnsupported, "unknown message %q", t)
}

// gitIndexWrite serves `git_stage` / `git_unstage`. Like the `fs_*` writes these
// are the person's own actions from the Dock: they do not pass through the
// agent's permission policy. Every path still crosses the workspace boundary
// first, and the writes are serialised with the file writes so two index
// updates from one host never race for index.lock.
func (h *Host) gitIndexWrite(t string, msg map[string]any) (any, *wireError) {
	raw, ok := protocol.Strings(msg, "paths")
	if !ok || len(raw) == 0 {
		return nil, errf(CodeBadRequest, "paths must be a non-empty array of strings")
	}
	if len(raw) > gitinfo.MaxStagePaths {
		return nil, errf(CodeBadRequest, "at most %d paths per request", gitinfo.MaxStagePaths)
	}
	rels := make([]string, 0, len(raw))
	for _, p := range raw {
		target, werr := h.files.resolve(p)
		if werr != nil {
			return nil, werr
		}
		rels = append(rels, target.rel)
	}

	h.files.writeMu.Lock()
	defer h.files.writeMu.Unlock()
	var err error
	if t == MsgGitStage {
		err = gitinfo.Stage(h.reqCtx, h.root, rels)
	} else {
		err = gitinfo.Unstage(h.reqCtx, h.root, rels)
	}
	if err != nil {
		return nil, gitError(err)
	}
	return map[string]any{}, nil
}

func gitError(err error) *wireError {
	switch {
	case errors.Is(err, gitinfo.ErrNoGit), errors.Is(err, gitinfo.ErrNotRepo):
		return errf(CodeNotGit, "%s", err.Error())
	case errors.Is(err, gitinfo.ErrBadPath):
		return errf(CodeBadRequest, "%s", err.Error())
	}
	return errf(CodeInternal, "%s", err.Error())
}
