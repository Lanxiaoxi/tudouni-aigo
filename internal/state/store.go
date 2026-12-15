// Package state holds the things that outlive a single turn: the session, the
// model catalog, the task list, the audit counters.
//
// Two storage disciplines live here and they are deliberately different:
//
//   - The **session file** is append-only JSONL. A turn appends the messages it
//     produced; nothing is ever rewritten. Write amplification is therefore
//     exactly 1.0 — the cost of saving a turn is the size of that turn, not the
//     size of the conversation.
//   - The **audit log** is a separate append-only JSONL file with one line per
//     event (see the audit package).
//
// Neither of them rewrites the whole file. The old generation did, and the cost
// of a long session grew with its length.
package state

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// Constants describing the session file format.
const (
	// StateVersion is the format version written into every file. A file with a
	// higher version is refused rather than guessed at.
	StateVersion = 1
	// Suffix is the session file extension.
	Suffix = ".jsonl"
)

// Record types inside a session file.
const (
	RecordHead = "head"
	RecordMeta = "meta"
	RecordMsg  = "msg"
	RecordCtx  = "ctx"
)

// sessionIDPattern is the only shape a session id may take. It is strict
// because the id is spliced into file names (`sessions/<id>.jsonl`), so a
// permissive pattern would be a path-traversal hole.
var sessionIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

// ChildSessionPrefix marks the session of a delegated subagent.
//
// The prefix lives here, next to the pattern that decides what a file name may
// look like, because it is a naming rule rather than a subagent concept: what it
// buys is that a child session can be told apart from a person's session by
// **name alone**, without opening every file in the directory to read its
// metadata. Subagent sessions share this store — that is what makes a delegation
// auditable afterwards — so something has to distinguish them, and the third
// place that would otherwise need to know is the one that drifts.
const ChildSessionPrefix = "sub-"

// IsChildSessionID reports whether a session id names a delegated subagent.
func IsChildSessionID(id string) bool {
	return strings.HasPrefix(id, ChildSessionPrefix)
}

// IsValidSessionID reports whether an id may be used as a file name.
func IsValidSessionID(id string) bool {
	return sessionIDPattern.MatchString(id)
}

// SessionStore is the append-only JSONL session store.
type SessionStore struct {
	dir string
	// watermark records how much of each session has already been written, so
	// a save writes only what is new. Cleared on write failure: a failed write
	// must not convince the next one that the data is already on disk.
	//
	// The mutex guards this map, and it is not theoretical. A delegated subagent
	// writes its own session from inside the parent's turn — the child's
	// checkpoints run while the parent is mid-step — so two goroutines reach
	// `Save` with two different session ids and one map between them. A read and a
	// write of a Go map at the same time is not a lost update, it is a crash.
	//
	// It is held across the whole save rather than only around the map. A store
	// save happens between whole steps, so the contention is a mutex acquisition
	// per step against a file write; serialising it costs nothing measurable and
	// removes the need to reason about which parts of the body touch the map.
	mu        sync.Mutex
	watermark map[string]*watermark
}

type watermark struct {
	messages  int
	metaKey   string
	ctxSeen   bool
	ctxKey    string
	headSeen  bool
	createdAt float64
}

// NewSessionStore opens (and creates) a store rooted at dir.
func NewSessionStore(dir string) (*SessionStore, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	return &SessionStore{dir: dir, watermark: map[string]*watermark{}}, nil
}

// Dir returns the directory the store writes into.
func (s *SessionStore) Dir() string { return s.dir }

// Path returns the file holding one session.
func (s *SessionStore) Path(id string) (string, error) {
	if !IsValidSessionID(id) {
		return "", fmt.Errorf("%s", missingKey("store.bad_session_id", "name", id))
	}
	return filepath.Join(s.dir, id+Suffix), nil
}

// Exists reports whether a session file is present.
func (s *SessionStore) Exists(id string) bool {
	path, err := s.Path(id)
	if err != nil {
		return false
	}
	info, err := os.Stat(path)
	return err == nil && !info.IsDir()
}

// Delete removes one session file.
//
// Delegated subagent sessions are refused, not skipped: a `sub-` file belongs
// to a task in its parent's transcript, and removing it by name would leave
// the parent's tool_call pointing at a result nobody can read any more — the
// audit trail dies quietly instead of loudly. The picker never lists them, so
// a request to delete one is a bug on the caller's side, and refusing is the
// cheapest way to find out.
//
// The watermark is dropped with the file. A later Save for the same id would
// otherwise believe everything is already on disk and append onto a fresh file
// whose head record was never written.
func (s *SessionStore) Delete(id string) error {
	if IsChildSessionID(id) {
		return fmt.Errorf("%s", missingKey("store.delete_child", "name", id))
	}
	path, err := s.Path(id)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.Remove(path); err != nil {
		if os.IsNotExist(err) {
			return fmt.Errorf("%s", missingKey("store.missing_file", "path", path))
		}
		return err
	}
	delete(s.watermark, id)
	return nil
}

// Archive sets or clears the archived flag on one stored session.
//
// It is a load-modify-save rather than a separate file format, because archiving
// is a metadata change and `Save` already appends a fresh `meta` record whenever
// the metadata differs from what the file holds. The reader takes the last such
// record, so this needs no new machinery and no rewrite of the transcript.
//
// The id must name a real file: archiving something that is not there is a bug on
// the caller's side, and silently creating an empty session would be the worst
// possible way to report it. Delegated subagents are refused for the same reason
// `Delete` refuses them — they are not sessions anyone lists.
//
// It does **not** wait for a running turn. The caller is responsible for not
// archiving a session it is running: a writer appending to the file while this
// rewrites its metadata is a race no amount of care here can settle, which is why
// the front end gates the action on "no live child holds this id" instead.
func (s *SessionStore) Archive(id string, archived bool) error {
	if IsChildSessionID(id) {
		return fmt.Errorf("%s", missingKey("store.archive_child", "name", id))
	}
	if !s.Exists(id) {
		path, err := s.Path(id)
		if err != nil {
			return err
		}
		return fmt.Errorf("%s", missingKey("store.missing_file", "path", path))
	}
	session, err := s.Load(id)
	if err != nil {
		return err
	}
	SetArchived(session.Metadata, archived, float64(time.Now().Unix()))
	return s.Save(session)
}

// EditMetadata applies one change to a stored session's metadata and saves it.
//
// It is `Archive` without the opinion: the star and the title are the same kind of
// edit, and a function parameter says that better than a third copy of
// load-modify-save. It is for a session **nobody has mounted**. A mounted one holds
// its own copy of the metadata in memory, and an edit made here would be written
// over by that copy at its next checkpoint (the watermark compares against what the
// file holds, sees the live copy differ, and appends it) — the mounted runtime goes
// through `SaveMetadata` instead.
//
// Delegated subagents are refused for the reason `Archive` refuses them.
func (s *SessionStore) EditMetadata(id string, edit func(metadata map[string]any)) error {
	if IsChildSessionID(id) {
		return fmt.Errorf("%s", missingKey("store.edit_child", "name", id))
	}
	if !s.Exists(id) {
		path, err := s.Path(id)
		if err != nil {
			return err
		}
		return fmt.Errorf("%s", missingKey("store.missing_file", "path", path))
	}
	session, err := s.Load(id)
	if err != nil {
		return err
	}
	if session.Metadata == nil {
		session.Metadata = map[string]any{}
	}
	edit(session.Metadata)
	return s.Save(session)
}

// SaveMetadata appends the session's metadata to its file when it differs from
// what the file holds, and writes **nothing else**.
//
// It exists for the mounted session, where `Save` is the wrong tool in the middle
// of a turn: `Save` also writes the messages and the context ledger, and the
// messages of a half-finished step (a `tool_calls` message whose results have not
// arrived) must reach the file only at the turn's own checkpoint, or a crash leaves
// a file the next request refuses. A metadata record has no such constraint — a
// reader takes the last one wherever it sits among the `msg` records — so a star or
// a new title can be saved the moment it is chosen, while the turn is still running.
//
// It takes the store's lock, so it is serialised against `Save`, and it advances
// the same watermark: the next `Save` sees the metadata already written and does
// not append it again.
//
// A session with no file yet has nothing to append to; the edit stays in memory and
// the first `Save` writes it with the head record.
func (s *SessionStore) SaveMetadata(session *Session) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	mark := s.watermark[session.SessionID]
	if mark == nil || !mark.headSeen {
		return nil
	}
	metadata := session.Meta().Snapshot()
	key := canonicalKey(metadata)
	if key == mark.metaKey {
		return nil
	}
	path, err := s.Path(session.SessionID)
	if err != nil {
		return err
	}
	file, err := os.OpenFile(path, os.O_RDWR|os.O_APPEND, 0o600)
	if err != nil {
		delete(s.watermark, session.SessionID)
		return err
	}
	if err := closeHalfLine(file); err != nil {
		file.Close()
		delete(s.watermark, session.SessionID)
		return err
	}
	line, err := encodeRecord(map[string]any{
		"v":        StateVersion,
		"type":     RecordMeta,
		"metadata": metadata,
	})
	if err == nil {
		_, err = file.WriteString(line)
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		// Same rule as `Save`: a failed write must not convince the next one that
		// the data is already on disk.
		delete(s.watermark, session.SessionID)
		return err
	}
	mark.metaKey = key
	return nil
}

// Fork copies one saved session up to a chosen reply, under a fresh id, and
// returns the new id.
//
// It is the "start a new conversation from this reply" behind a front end's
// fork button. The front end names the reply by its **text**, and `userBefore`
// — the number of user rows it drew above it — breaks the tie when the model
// produced the same reply more than once. Text is the locator because it is
// the one fact a front end can always state about the row it drew; the count
// is a disambiguator only, because it is exact only until the runtime inserts
// a change note the front end never echoed as a row.
//
// The cut lands on the **end of the matched message's turn**, not on the
// message itself: a reply is an assistant message, and an assistant that made
// tool calls is followed by their results — cutting on the message would leave
// `tool_calls` without results in the fork, and the next request the fork
// sends is refused. The end of a turn is the next user-role message (the
// agent appends user prompts before the model speaks), so the copy always
// ends on a boundary where the message list is consistent.
//
// Matching runs from the end, so a fork lands on the newest copy when nothing
// breaks the tie.
//
// The caller must be sure no turn is running when it asks: the copy reads the
// file, and a turn's last messages reach it only at the turn's checkpoint.
// The protocol layer joins the turn before calling.
//
// The copy keeps the source's system message and metadata — the same prompt,
// the same model choice — but none of the marks a person put on the *source*: not
// its archived flag (a fork is a new, active conversation, and archiving would hide
// it from the default list) and not its star. A title is carried with a fork mark
// (`ForkTitle`): the copy starts as the same conversation, so the person's name
// still describes it, and the mark keeps the two rows apart in the list. A source
// with no title leaves the fork on the generated preview.
func (s *SessionStore) Fork(id, reply string, userBefore int) (string, error) {
	if IsChildSessionID(id) {
		return "", fmt.Errorf("%s", missingKey("store.fork_child", "name", id))
	}
	source, err := s.Load(id)
	if err != nil {
		return "", err
	}

	// Newest first, for the reason in the header. Any assistant message that
	// carries the text is a candidate — a final reply or a mid-turn one.
	candidates := make([]int, 0, 1)
	for index := len(source.Messages) - 1; index >= 0; index-- {
		message := source.Messages[index]
		role, _ := message["role"].(string)
		if role != "assistant" {
			continue
		}
		text, ok := MessageText(message)
		if ok && text == reply {
			candidates = append(candidates, index)
		}
	}
	if len(candidates) == 0 {
		return "", fmt.Errorf("%s", missingKey("store.fork_no_match", "name", id))
	}

	matched := candidates[0]
	if len(candidates) > 1 && userBefore >= 0 {
		for _, index := range candidates {
			if userRowsBefore(source.Messages, index) == userBefore {
				matched = index
				break
			}
		}
	}

	// The turn the matched message belongs to runs up to the next user-role
	// message; everything between is assistant work and tool results.
	cut := matched
	for index := cut + 1; index < len(source.Messages); index++ {
		role, _ := source.Messages[index]["role"].(string)
		if role == "user" {
			break
		}
		cut = index
	}

	newID := s.NewSessionID()
	forked := NewEmptySession(newID)
	forked.Messages = append([]map[string]any(nil), source.Messages[:cut+1]...)
	for key, value := range source.Metadata {
		switch key {
		case ArchivedKey, ArchivedAtKey, StarredKey, StarredAtKey, TitleKey:
			continue
		}
		forked.Metadata[key] = value
	}
	if title := ForkTitle(TitleOf(source.Metadata)); title != "" {
		forked.Metadata[TitleKey] = title
	}
	// The context ledger and the artifact bodies are **not** copied here: this
	// package does not know what either one is. `runtime.ForkSession` wraps this
	// call and carries both, because a fork without them holds references to
	// bodies that live under the source's id only.
	forked.CreatedAt = float64(time.Now().Unix())
	if err := s.Save(forked); err != nil {
		return "", err
	}
	return newID, nil
}

// userRowsBefore counts the user rows the desktop transcript draws above the
// message at index — user role, non-empty text, and that is all. It is the
// same rule `projectHistory` in the desktop's `adapt.ts` rebuilds from: the
// rebuild reads only `role` and `content`, so a runtime note (a user-role
// message the runtime inserted itself) draws as a row there and counts here.
// A count that excluded notes would disagree with the row list on exactly the
// sessions the disambiguation is needed for (a model changed along the way).
func userRowsBefore(messages []map[string]any, index int) int {
	count := 0
	for _, message := range messages[:index] {
		role, _ := message["role"].(string)
		if role != "user" {
			continue
		}
		if text, ok := MessageText(message); !ok || text == "" {
			continue
		}
		count++
	}
	return count
}

// ListIDs returns the ids of every session file, sorted.
//
// It includes delegated subagents. A caller that is offering sessions for a
// person to pick should use ListParentIDs instead: a child session belongs to a
// task that is already over, and it is not something anybody resumes.
func (s *SessionStore) ListIDs() []string {
	entries, err := os.ReadDir(s.dir)
	if err != nil {
		return nil
	}
	ids := make([]string, 0, len(entries))
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || !strings.HasSuffix(name, Suffix) {
			continue
		}
		id := strings.TrimSuffix(name, Suffix)
		if IsValidSessionID(id) {
			ids = append(ids, id)
		}
	}
	sort.Strings(ids)
	return ids
}

// ListParentIDs returns the ids of sessions that are not delegated subagents.
//
// The filter is by name, which is the whole reason child sessions are named the
// way they are: deciding it by metadata would mean opening every session file in
// the directory — including the subagent ones — before the picker could draw
// anything.
func (s *SessionStore) ListParentIDs() []string {
	ids := s.ListIDs()
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		if !IsChildSessionID(id) {
			out = append(out, id)
		}
	}
	return out
}

// NewSessionID mints an id from the current time.
//
// The shape is `YYYYMMDD-HHMMSS`. Collisions get a `-2`, `-3`, … suffix. Minting
// an id means touching the disk to check for a collision, which is why a front
// end is never allowed to invent one.
func (s *SessionStore) NewSessionID() string {
	return s.NewSessionIDAt(time.Now())
}

// NewSessionIDAt is NewSessionID with an injected clock, for tests.
func (s *SessionStore) NewSessionIDAt(now time.Time) string {
	base := now.Format("20060102-150405")
	if !s.Exists(base) {
		return base
	}
	for n := 2; ; n++ {
		candidate := fmt.Sprintf("%s-%d", base, n)
		if !s.Exists(candidate) {
			return candidate
		}
	}
}

// Save appends whatever the session has that the file does not yet contain.
//
// It never rewrites. The first save writes a `head` record; a changed metadata
// block appends a fresh `meta` record (readers take the last one); new messages
// are appended as `msg` records; a changed context version appends a `ctx`
// record.
func (s *SessionStore) Save(session *Session) error {
	// Serialised for the whole body; see the field comment. Two sessions being
	// saved at once is the normal case once delegation exists, not an edge.
	s.mu.Lock()
	defer s.mu.Unlock()

	// Snapshot first, under the session's lock, and write from the copy. Holding
	// the lock across the file I/O would block every tool write for as long as the
	// disk takes, and a save is exactly the moment a turn is appending.
	messages := session.MessagesSnapshot()
	metadata := session.Meta().Snapshot()
	contextValue := session.contextValue()

	path, err := s.Path(session.SessionID)
	if err != nil {
		return err
	}

	mark := s.watermark[session.SessionID]
	if mark == nil {
		mark = &watermark{}
		s.watermark[session.SessionID] = mark
	}

	// The store only appends. A session that suddenly has fewer messages than
	// we already wrote is a bug upstream, and papering over it would corrupt
	// the file quietly.
	if len(messages) < mark.messages {
		return fmt.Errorf("%s", missingKey("store.shrunk",
			"name", session.SessionID, "before", mark.messages, "after", len(messages)))
	}

	// O_RDWR as well as append: the tail of the file has to be read before
	// anything is written to it, and that needs a readable handle. Every write
	// still lands at the end, which is all O_APPEND was ever for.
	file, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR|os.O_APPEND, 0o600)
	if err != nil {
		delete(s.watermark, session.SessionID)
		return err
	}
	if err := closeHalfLine(file); err != nil {
		file.Close()
		delete(s.watermark, session.SessionID)
		return err
	}
	writer := bufio.NewWriter(file)

	write := func(record map[string]any) error {
		line, err := encodeRecord(record)
		if err != nil {
			return err
		}
		_, err = writer.WriteString(line)
		return err
	}

	if !mark.headSeen {
		createdAt := session.CreatedAt
		if createdAt == 0 {
			createdAt = float64(time.Now().Unix())
		}
		mark.createdAt = createdAt
		err := write(map[string]any{
			"v":          StateVersion,
			"type":       RecordHead,
			"session_id": session.SessionID,
			"created_at": createdAt,
		})
		if err != nil {
			writer.Flush()
			file.Close()
			delete(s.watermark, session.SessionID)
			return err
		}
		mark.headSeen = true
	}

	metaKey := canonicalKey(metadata)
	if !mark.headSeen || metaKey != mark.metaKey {
		if err := write(map[string]any{
			"v":        StateVersion,
			"type":     RecordMeta,
			"metadata": metadata,
		}); err != nil {
			writer.Flush()
			file.Close()
			delete(s.watermark, session.SessionID)
			return err
		}
		mark.metaKey = metaKey
	}

	for _, message := range messages[mark.messages:] {
		if err := write(map[string]any{
			"v":       StateVersion,
			"type":    RecordMsg,
			"message": message,
		}); err != nil {
			writer.Flush()
			file.Close()
			delete(s.watermark, session.SessionID)
			return err
		}
	}
	mark.messages = len(messages)

	if contextValue != nil {
		ctxKey := canonicalKey(contextValue)
		if !mark.ctxSeen || ctxKey != mark.ctxKey {
			if err := write(map[string]any{
				"v":       StateVersion,
				"type":    RecordCtx,
				"context": contextValue,
			}); err != nil {
				writer.Flush()
				file.Close()
				delete(s.watermark, session.SessionID)
				return err
			}
			mark.ctxSeen = true
			mark.ctxKey = ctxKey
		}
	}

	if err := writer.Flush(); err != nil {
		file.Close()
		delete(s.watermark, session.SessionID)
		return err
	}
	if err := file.Close(); err != nil {
		delete(s.watermark, session.SessionID)
		return err
	}
	return nil
}

// closeHalfLine makes sure the file ends with a newline before anything is
// appended to it.
//
// A process killed mid-write, or a disk that filled up, leaves a record with no
// terminating newline. `Load` skips what it cannot parse on purpose, but an
// append onto the end of that half line welds the next record to it — and then
// the half line has taken a whole record down with it, which is exactly what the
// tolerance in `Load` exists to prevent. The record it takes is often an
// assistant turn carrying `tool_calls`, whose paired results are each on their
// own line and therefore survive: history then holds results whose calls are
// missing, and every later request is refused.
//
// The file is append-only and this writes in append mode, so the newline this
// adds cannot land anywhere but the end. A blank line at the end is harmless:
// `Load` skips empty lines.
func closeHalfLine(file *os.File) error {
	info, err := file.Stat()
	if err != nil {
		return err
	}
	if info.Size() == 0 {
		return nil
	}
	// ReadAt rather than Seek: the handle is in append mode, where the offset a
	// write uses is not the offset a seek sets. Reading at an explicit offset
	// keeps this from becoming a second thing that moves the file position.
	var last [1]byte
	if _, err := file.ReadAt(last[:], info.Size()-1); err != nil {
		return err
	}
	if last[0] == '\n' {
		return nil
	}
	_, err = file.Write([]byte{'\n'})
	return err
}

// Load replays a session file back into a Session.
//
// `head` supplies the creation time, `meta` and `ctx` take the last one seen,
// and `msg` records accumulate. Lines that do not parse are skipped: a process
// killed mid-write leaves a half line, and one half line must not make the
// whole session unreadable.
func (s *SessionStore) Load(id string) (*Session, error) {
	path, err := s.Path(id)
	if err != nil {
		return nil, err
	}
	file, err := os.Open(path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, fmt.Errorf("%s", missingKey("store.missing_file", "path", path))
		}
		return nil, err
	}
	defer file.Close()

	session := NewEmptySession(id)
	mark := &watermark{}
	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 0, 64*1024), 256<<20)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var record map[string]any
		if err := json.Unmarshal([]byte(line), &record); err != nil {
			continue
		}
		if version, ok := numberField(record, "v"); ok && int(version) > StateVersion {
			return nil, fmt.Errorf("%s", missingKey("store.newer_version",
				"name", id, "version", int(version), "known", StateVersion))
		}
		switch stringField(record, "type") {
		case RecordHead:
			if value, ok := numberField(record, "created_at"); ok {
				session.CreatedAt = value
			}
			mark.headSeen = true
		case RecordMeta:
			if meta, ok := record["metadata"].(map[string]any); ok {
				session.Metadata = meta
			}
			mark.metaKey = canonicalKey(session.Metadata)
		case RecordMsg:
			if message, ok := record["message"].(map[string]any); ok {
				session.Messages = append(session.Messages, message)
			}
		case RecordCtx:
			if ctx, ok := record["context"]; ok {
				session.Context = ctx
				mark.ctxKey = canonicalKey(ctx)
			}
		}
	}
	if err := scanner.Err(); err != nil {
		return nil, err
	}
	mark.messages = len(session.Messages)
	mark.ctxSeen = session.Context != nil

	// The mutex, because `Save` holds it for its whole body and the two really do
	// run at once: a turn is on its own goroutine, and the session picker lists
	// the stored sessions — `Load` included — from the protocol read loop. It
	// matters twice over. An unsynchronised write here is the crash the field
	// comment describes, and overwriting a mark that `Save` has already advanced
	// beyond what this read saw would make the next save append those messages a
	// second time. A session that is already tracked therefore keeps its mark;
	// this only seeds one for a file nobody is writing.
	s.mu.Lock()
	if _, tracked := s.watermark[id]; !tracked {
		s.watermark[id] = mark
	}
	s.mu.Unlock()
	return session, nil
}

// SessionSummary is the subset of a session file the picker and the welcome
// screen need: enough to name, order, and describe a session without holding it
// in memory.
//
// It exists because a session file is mostly `ctx` records — in one measured
// session, 47 MB of the 52 MB file — and `Load` parses every one of them. The
// session list asked only for numbers and one line of preview, and paid the
// cost of the whole transcript, twice (once to sort, once to describe).
type SessionSummary struct {
	CreatedAt float64
	// ModifiedAt is the file's mtime, or 0 when the file cannot be stated. It is
	// the same value `FileTimes` reports; the field saves the list a second stat
	// per session, not a second opinion about what "modified" means.
	ModifiedAt float64
	// Messages counts every stored message, exactly like `len(session.Messages)`
	// after a `Load`: records whose message field is malformed still occupy a
	// line and still count.
	Messages int
	// Steps counts assistant messages, like `Session.StepCount`.
	Steps int
	Metadata map[string]any
	// Preview is the session list's one line: the first user message that says
	// what the session is about, then that turn's answer when the budget has
	// room for both (see digestPreview). It is whitespace-folded, capped at the
	// caller's budget, and empty only when the session never spoke.
	//
	// It is computed here rather than by the caller because "how a preview is
	// cut" has to have one owner, or two front ends will disagree about the same
	// row — see docs/spec/protocol.md, §3.6.
	Preview string
}

// ctxRecordPrefix is the leading bytes of an encoded `ctx` record.
//
// `encodeRecord` writes a `map[string]any` through `encoding/json`, which sorts
// map keys, so a context record — `{"context":…,"type":"ctx","v":1}` — always
// starts with these bytes. A `ctx` record is the bulk of a real session file (one
// measured session kept 47 MB of its 52 MB in them) and a summary never reads
// one, so recognising it here keeps those bytes out of the JSON decoder entirely.
//
// It is a fast path, not a correctness requirement: a line that does not match
// falls through to the typed decode below, which handles every record shape. The
// version check a skipped line misses is still performed on the `head` record —
// always the first line of a file, and never a `ctx` record.
var ctxRecordPrefix = []byte(`{"context":`)

// summaryRecord is the wire shape of one session record as `LoadSummary` sees
// it. Fields it does not declare — above all `context`, which is the bulk of a
// real file — are scanned and dropped by `encoding/json` without being decoded,
// which is the whole reason this type exists.
type summaryRecord struct {
	V         float64        `json:"v"`
	Type      string         `json:"type"`
	CreatedAt float64        `json:"created_at"`
	Metadata  map[string]any `json:"metadata"`
	Message   map[string]any `json:"message"`
}

// LoadSummary reads just enough of a session file to fill a SessionSummary.
//
// The scan differs from `Load` in three deliberate ways. It never materialises a
// `ctx` record — the context is references to artifacts on disk, can be the bulk
// of the file, and nothing in a summary looks at it. It keeps only three message
// facts instead of the transcript: the first user message, the first one that
// says what the session is about, and that turn's answer (the digest's two
// halves and its fallback). And it cleans no text while scanning: the digest is
// built once at the end, because this loop runs per line of a file that can be
// tens of megabytes.
//
// Errors match `Load`: a missing file is a `store.missing_file` key, a line that
// does not parse is skipped, and a file written by a newer version is refused
// rather than guessed at.
func (s *SessionStore) LoadSummary(id string, previewChars int) (*SessionSummary, error) {
	path, err := s.Path(id)
	if err != nil {
		return nil, err
	}
	file, err := os.Open(path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, fmt.Errorf("%s", missingKey("store.missing_file", "path", path))
		}
		return nil, err
	}
	defer file.Close()

	if previewChars <= 0 {
		previewChars = PreviewBudget
	}
	summary := &SessionSummary{Metadata: map[string]any{}}
	// The three facts the digest is built from: the first user message, the
	// first one that says what the session is about, and the answer to that
	// message's turn. They are held as the raw strings the decoder produced —
	// cleaning and folding one is only worth doing once, at the end.
	var firstUser, topic, answer string
	// answerLocked says the topic's turn is over. See the user branch below.
	var answerLocked bool
	scanner := bufio.NewScanner(file)
	// The buffer cap is derived from the file's own size, so no line can ever
	// exceed it and a huge `ctx` record is skipped rather than failing the read.
	// Parsing is still cheap: the record is never unmarshalled.
	maxLine := 16 << 20
	if info, err := file.Stat(); err == nil {
		summary.ModifiedAt = float64(info.ModTime().Unix())
		if size := int(info.Size()) + 1; size > maxLine {
			maxLine = size
		}
	}
	if maxLine > 256<<20 {
		maxLine = 256 << 20
	}
	scanner.Buffer(make([]byte, 0, 64*1024), maxLine)
	for scanner.Scan() {
		data := scanner.Bytes()
		if len(data) == 0 {
			continue
		}
		// Fast path for `ctx` records: skip the line before the decoder sees it.
		// See ctxRecordPrefix for why this is safe to miss.
		if bytes.HasPrefix(data, ctxRecordPrefix) {
			continue
		}
		// One typed decode per line. The struct has no `context` field, so a
		// record carrying one is scanned without a single allocation for its
		// value, where a `map[string]any` decode would copy all of it. `Bytes`
		// rather than `Text` for the same reason one level up: no second copy.
		var record summaryRecord
		if err := json.Unmarshal(data, &record); err != nil {
			// A line that does not parse is a half line from a killed write, and
			// skipping it is exactly what Load does.
			continue
		}
		if int(record.V) > StateVersion {
			return nil, fmt.Errorf("%s", missingKey("store.newer_version",
				"name", id, "version", int(record.V), "known", StateVersion))
		}
		switch record.Type {
		case RecordHead:
			summary.CreatedAt = record.CreatedAt
		case RecordMeta:
			// The last one wins, exactly like Load: metadata is rewritten as a
			// fresh record whenever it changes, and readers take the newest.
			if record.Metadata != nil {
				summary.Metadata = record.Metadata
			}
		case RecordMsg:
			if record.Message == nil {
				// A record whose message field is not an object is a line Load
				// would not append either; the counts have to agree with it.
				continue
			}
			summary.Messages++
			role, _ := record.Message["role"].(string)
			if role == "assistant" {
				summary.Steps++
			}
			text, ok := MessageText(record.Message)
			if !ok {
				continue
			}
			switch role {
			case "user":
				// The first one is the fallback: when every message is a greeting
				// or a command, "hi" is still a truer row than a blank one.
				if firstUser == "" {
					firstUser = text
				}
				switch {
				case topic == "":
					if !previewNoise(record.Message, text) {
						topic = text
					}
				case answer != "" && !answerLocked:
					// A later user message closes the topic's turn: the answer
					// recorded so far is that turn's last word. A later answer
					// belongs to a different question, and pairing it with the
					// topic would describe two conversations in one row.
					answerLocked = true
				}
			case "assistant":
				if strings.TrimSpace(text) != "" && topic != "" && !answerLocked {
					answer = text
				}
			}
		}
	}
	if err := scanner.Err(); err != nil {
		return nil, err
	}
	if topic == "" {
		topic = firstUser
	}
	summary.Preview = digestPreview(topic, answer, previewChars)
	if summary.Preview == "" && firstUser != "" {
		// The topic cleaned away to nothing (a message that was only a code
		// fence, say). The row still has to say the session spoke, even if all
		// it can show is what was typed.
		summary.Preview = clipRunes(foldSpace(firstUser), previewChars)
	}
	return summary, nil
}

// Read walks a session file record by record without replaying it.
//
// This is what `/status` and `--audit` need: the records, not a Session.
func (s *SessionStore) Read(id string) ([]map[string]any, error) {
	path, err := s.Path(id)
	if err != nil {
		return nil, err
	}
	file, err := os.Open(path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, fmt.Errorf("%s", missingKey("store.missing_file", "path", path))
		}
		return nil, err
	}
	defer file.Close()

	var records []map[string]any
	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 0, 64*1024), 256<<20)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var record map[string]any
		if err := json.Unmarshal([]byte(line), &record); err != nil {
			continue
		}
		records = append(records, record)
	}
	return records, scanner.Err()
}

// FileTimes reports when a session file was created and last written.
// modified_at is the question the welcome screen asks ("when did we last talk"),
// and it is an mtime — deliberately not the same thing as created_at.
func (s *SessionStore) FileTimes(id string) (created, modified *float64) {
	path, err := s.Path(id)
	if err != nil {
		return nil, nil
	}
	info, err := os.Stat(path)
	if err != nil {
		return nil, nil
	}
	seconds := float64(info.ModTime().Unix())
	return &seconds, &seconds
}

func encodeRecord(record map[string]any) (string, error) {
	encoder := json.NewEncoder(&strings.Builder{})
	_ = encoder
	builder := &strings.Builder{}
	enc := json.NewEncoder(builder)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(record); err != nil {
		return "", err
	}
	return builder.String(), nil
}

func canonicalKey(value any) string {
	if value == nil {
		return ""
	}
	builder := &strings.Builder{}
	enc := json.NewEncoder(builder)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(value); err != nil {
		return ""
	}
	return builder.String()
}

func stringField(record map[string]any, key string) string {
	value, _ := record[key].(string)
	return value
}

func numberField(record map[string]any, key string) (float64, bool) {
	switch value := record[key].(type) {
	case float64:
		return value, true
	case int:
		return float64(value), true
	case int64:
		return float64(value), true
	default:
		return 0, false
	}
}
