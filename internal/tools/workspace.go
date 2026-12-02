package tools

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// ControlPlane names what only a person and the program itself may write.
//
// `SafePath` answers "do not go outside"; it cannot answer "do not come in here".
// What lives in these paths is not task content — it decides whether this run can
// be trusted at all:
//
//	.tudouni/
//	  permissions.json   the permission policy. Write it and you can grant yourself
//	                     anything (put shell on the no-approval list).
//	  sessions/          the conversation history. Write it and you can forge a
//	                     record of the user having approved something.
//	  logs/              the audit log. Write it and you can erase the evidence of
//	                     who approved what.
//	  skills/            skills. Write it and you can rewrite your own instructions
//	                     for every turn from now on.
//
// Guarding one directory rather than naming four paths is deliberate: these are
// four parts of one thing (this run's own state), and adding a fifth needs no edit
// here. Naming them one by one would leak, and the same instinct is why
// auto_approve refuses "high": the scope of a rule has to be readable at a glance
// and must not widen on its own as new things are added.
//
// Guarding the directory rather than each file inside it is what makes the fourth
// entry the quietest and the most durable. A skill's body is spliced into every
// request after it is loaded, so being able to write it means rewriting your own
// instructions from then on — permanently, and with no permission event to show
// for it.
//
// The old locations stay in the list. The program no longer reads or writes them,
// but they may still be on disk holding the same kind of thing, and leaving them
// out would leave a writable road back to the old layout.
//
// Only writing is blocked. Reading these files is legitimate — the agent should be
// able to see its own project's policy, and a skill's body has to be readable —
// and an agent that cannot tell why it was refused just retries.
var ControlPlane = []string{".tudouni.json", ".tudouni", ".sessions", ".logs"}

// Workspace enforces the boundary around the directory the agent works in.
type Workspace struct {
	root string
}

// NewWorkspace resolves the workspace root once.
func NewWorkspace(root string) (*Workspace, error) {
	absolute, err := filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	// Resolve symlinks now, so a link created later pointing outside is still
	// caught: the comparison happens against the resolved root every time.
	if resolved, err := filepath.EvalSymlinks(absolute); err == nil {
		absolute = resolved
	}
	return &Workspace{root: absolute}, nil
}

// Root is the resolved workspace directory.
func (w *Workspace) Root() string { return w.root }

// SafePath resolves a path inside the workspace.
//
// The comparison is made on resolved paths, so `..` and symlinks both land on the
// same check — "create a link that points at .tudouni and write through it" goes
// through this door like everything else.
//
// Resolution is best-effort because a path that does not exist yet has nothing to
// resolve, and that is the ordinary case for a file about to be created. When
// `EvalSymlinks` cannot answer, the string comparison above is only as good as the
// claim that nothing in the path is a link — so the path is walked, component by
// component, and a link found that way is refused rather than compared. See
// `linkedComponent`: on Windows this is the difference between a boundary and a
// suggestion, because a junction makes `EvalSymlinks` fail while still leading out
// of the workspace.
func (w *Workspace) SafePath(path string) (string, error) {
	target := path
	if !filepath.IsAbs(target) {
		target = filepath.Join(w.root, target)
	}
	absolute, err := filepath.Abs(target)
	if err != nil {
		return "", err
	}
	if resolved, err := filepath.EvalSymlinks(absolute); err == nil {
		absolute = resolved
	}
	if !within(absolute, w.root) {
		return "", fmt.Errorf("Path escapes workspace")
	}
	if link := w.linkedComponent(absolute); link != "" {
		return "", fmt.Errorf("Path goes through a link this program cannot resolve, so it cannot tell whether it stays inside the workspace: %s", link)
	}
	return absolute, nil
}

// linkedComponent returns the first component of path, walking down from the
// workspace root, that is a filesystem link — or "" when there is none.
//
// This is the check `filepath.EvalSymlinks` cannot make by itself. On Windows a
// junction, which needs no privilege to create, makes `EvalSymlinks` fail; the
// caller keeps the unresolved path when it does, and a string comparison then
// says "inside the workspace" about a name that leads somewhere else. Walking from
// the root is what turns that into a refusal, and starting at the root rather than
// at the path is the point: the answer has to be about the way in, not about the
// last name in it.
//
// A component that is not there yet ends the walk. It cannot be a link, and
// neither can anything under it — this is the ordinary case for a file about to be
// created, which is why the caller tolerates an unresolved path at all.
func (w *Workspace) linkedComponent(path string) string {
	rel, err := filepath.Rel(w.root, path)
	if err != nil || rel == "." || strings.HasPrefix(rel, "..") {
		// Not inside the workspace: `within` has already refused this, and there
		// is no chain of workspace components left to walk.
		return ""
	}
	current := w.root
	for _, name := range strings.Split(rel, string(filepath.Separator)) {
		if name == "" || name == "." {
			continue
		}
		current = filepath.Join(current, name)
		info, err := os.Lstat(current)
		if err != nil {
			return ""
		}
		if info.Mode()&os.ModeSymlink != 0 || isReparsePoint(info) {
			return current
		}
	}
	return ""
}

// WritablePath resolves a path for a write and refuses the control plane.
//
// It is a separate function rather than a flag on SafePath because the two
// failures point in opposite directions: escaping is "should not go out",
// control plane is "should not come in". Merged, the read path would be blocked
// by the second check too, and reading these files is legitimate.
func (w *Workspace) WritablePath(path string) (string, error) {
	target, err := w.SafePath(path)
	if err != nil {
		return "", err
	}
	rel, err := filepath.Rel(w.root, target)
	if err != nil {
		return "", err
	}
	// Only the first path segment counts: the control plane is "that file and
	// those two directories at the root", not "anything with that name". A
	// `sub/.tudouni.json` further down is an ordinary file.
	first := rel
	if index := strings.IndexAny(rel, `/\`); index >= 0 {
		first = rel[:index]
	}
	for _, name := range ControlPlane {
		// Case is folded because Windows filesystems are case-insensitive, so
		// `.TUDOUNI.JSON` writes the same thing. On Linux it is another file, but
		// there is no reason to release either spelling.
		if strings.EqualFold(first, name) {
			return "", fmt.Errorf("Path is control plane, agent must not write it: %s", first)
		}
	}
	return target, nil
}

// ReadFile reads a UTF-8 text file inside the workspace.
func (w *Workspace) ReadFile(path string) (string, error) {
	target, err := w.SafePath(path)
	if err != nil {
		return "", err
	}
	raw, err := os.ReadFile(target)
	if err != nil {
		if os.IsNotExist(err) {
			return "", fmt.Errorf("File not found: %s", path)
		}
		if os.IsPermission(err) {
			return "", fmt.Errorf("Permission denied: %s", path)
		}
		return "", err
	}
	if !isUTF8(raw) {
		return "", fmt.Errorf("不是 UTF-8 文本，读不了：%s", path)
	}
	return string(raw), nil
}

// WriteFile writes a file inside the workspace, creating parent directories.
func (w *Workspace) WriteFile(path, content string) (string, error) {
	target, err := w.WritablePath(path)
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		return "", err
	}
	if err := os.WriteFile(target, []byte(content), 0o644); err != nil {
		return "", err
	}
	return "Written: " + path, nil
}

// ListDir returns the entry names of one directory. One level, no recursion.
func (w *Workspace) ListDir(path string) ([]string, error) {
	entries, err := w.ListDirEntries(path)
	if err != nil {
		return nil, err
	}
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		names = append(names, entry.Name())
	}
	return names, nil
}

// ListDirEntries is ListDir with the entries themselves, for a caller that
// also reports type, size or modification time. Same boundary, same errors.
func (w *Workspace) ListDirEntries(path string) ([]os.DirEntry, error) {
	target, err := w.SafePath(path)
	if err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(target)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, fmt.Errorf("Directory not found: %s", path)
		}
		return nil, err
	}
	return entries, nil
}

// InspectFile resolves a path for a **declaration** and reports what is there.
//
// It is a third door beside `SafePath` and `WritablePath` because it answers a
// third question. `read_file` asks "give me the bytes" — so a directory, a
// binary file and a missing file are all failures of form. A declaration asks
// only "is this a regular file a person can be sent to", and the two sides
// disagree about which conditions matter: a 400MB video is a fine deliverable
// and a terrible `read_file`, and refusing it here on size grounds would be this
// layer inventing a policy the interface does not have.
//
// It reads no content. That is the point of the whole capability: what travels
// is a path, so nothing here may open the file — a declaration that read the
// bytes would put them on the protocol line it exists to keep them off.
//
// The boundary and the link walk are `SafePath`'s, unchanged: a declaration is
// still a claim about a file inside the workspace, and a path through a link is
// refused for the same reason it is refused there — the program cannot say
// whether it stays inside.
//
// `os.Lstat` rather than `os.Stat`: `SafePath` has already resolved the path, so
// a final component that is a link would have been followed before the walk ran,
// and what is left to check is that the thing itself is a regular file rather
// than a directory or a device.
func (w *Workspace) InspectFile(path string) (os.FileInfo, error) {
	target, err := w.SafePath(path)
	if err != nil {
		return nil, err
	}
	info, err := os.Lstat(target)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, fmt.Errorf("File not found: %s", path)
		}
		if os.IsPermission(err) {
			return nil, fmt.Errorf("Permission denied: %s", path)
		}
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("Not a regular file: %s", path)
	}
	return info, nil
}

// within reports whether path is root or lives under it.
func within(path, root string) bool {
	if path == root {
		return true
	}
	rel, err := filepath.Rel(root, path)
	if err != nil {
		return false
	}
	if rel == "." {
		return true
	}
	return !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && rel != ".."
}

func isUTF8(raw []byte) bool {
	return utf8Valid(raw)
}
