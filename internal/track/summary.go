package track

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/Lanxiaoxi/tudouni-aigo/internal/filelock"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/state"
)

// Handoff summaries: `sessions/<session-id>.md` (docs/design/track-contract-3.md
// section 1). The first line is a comment the runtime writes; everything after it
// is the body a person may edit.

// summaryMarker opens the header line.
const summaryMarker = "<!-- tudouni-session-summary "

// SummarySchema is the header's own version.
const SummarySchema = 1

// SummaryHeader is the JSON inside the first line.
type SummaryHeader struct {
	Schema        int    `json:"schema"`
	SessionID     string `json:"session_id"`
	Title         string `json:"title"`
	GeneratedAtMs int64  `json:"generated_at_ms"`
	Messages      int    `json:"messages"`
	BodySHA256    string `json:"body_sha256"`
}

// ParsedSummary is what one summary file says.
type ParsedSummary struct {
	// Known is false when the header line is missing or does not parse: the file
	// is then read as written by a person (Edited, Messages unknown).
	Known  bool
	Header SummaryHeader
	// Body is the text after the header line, trimmed for injection.
	Body string
	// Edited says the body's hash no longer matches the header, or there is no
	// usable header at all.
	Edited bool
}

// Messages is the header's message count, -1 when unknown.
func (p ParsedSummary) Messages() int {
	if !p.Known {
		return -1
	}
	return p.Header.Messages
}

// ParseSummary reads one summary file's bytes. It never fails: an unusable header
// makes the whole file a person's text.
func ParseSummary(raw []byte) ParsedSummary {
	raw = bytes.TrimPrefix(raw, []byte("\ufeff"))
	first, rest, found := bytes.Cut(raw, []byte("\n"))
	line := strings.TrimRight(string(first), "\r")
	if strings.HasPrefix(line, summaryMarker) && strings.HasSuffix(line, "-->") {
		payload := strings.TrimSuffix(strings.TrimPrefix(line, summaryMarker), "-->")
		var header SummaryHeader
		if err := json.Unmarshal([]byte(strings.TrimSpace(payload)), &header); err == nil && header.Schema == SummarySchema {
			if !found {
				rest = nil
			}
			return ParsedSummary{
				Known:  true,
				Header: header,
				Body:   strings.TrimSpace(string(rest)),
				Edited: hashBody(rest) != header.BodySHA256,
			}
		}
		// A header that looks like ours but does not parse is still not body text.
		if !found {
			rest = nil
		}
		return ParsedSummary{Body: strings.TrimSpace(string(rest)), Edited: true}
	}
	return ParsedSummary{Body: strings.TrimSpace(string(raw)), Edited: true}
}

func hashBody(body []byte) string {
	sum := sha256.Sum256(body)
	return hex.EncodeToString(sum[:])
}

// RenderSummaryFile is the bytes of a summary file: the header line, then body.
// The hash is computed here, so a caller cannot write a header that disagrees
// with its body.
func RenderSummaryFile(header SummaryHeader, body string) []byte {
	bodyBytes := []byte(strings.TrimSpace(body) + "\n")
	header.Schema = SummarySchema
	header.BodySHA256 = hashBody(bodyBytes)
	// The title is quoted inside an HTML comment: "--" would end it early.
	header.Title = strings.ReplaceAll(oneLine(header.Title), "--", "- -")
	encoded, _ := json.Marshal(header)
	var out bytes.Buffer
	out.WriteString(summaryMarker)
	out.Write(encoded)
	out.WriteString(" -->\n")
	out.Write(bodyBytes)
	return out.Bytes()
}

// SummaryRelPath is a summary's path relative to the Track directory.
func SummaryRelPath(sessionID string) string { return SessionsDir + "/" + sessionID + ".md" }

// summaryPath is the summary file of one session. The ids must be valid.
func (s *Store) summaryPath(trackID, sessionID string) (string, error) {
	dir, err := s.Dir(trackID)
	if err != nil {
		return "", err
	}
	if !state.IsValidSessionID(sessionID) || state.IsChildSessionID(sessionID) {
		return "", newError(CodeBadRequest, "%q is not a session id a summary can be written for", truncateForError(sessionID))
	}
	return filepath.Join(dir, SessionsDir, sessionID+".md"), nil
}

// ReadSessionSummary reads an existing summary. exists is false when there is none.
func (s *Store) ReadSessionSummary(trackID, sessionID string) (ParsedSummary, bool, error) {
	path, err := s.summaryPath(trackID, sessionID)
	if err != nil {
		return ParsedSummary{}, false, err
	}
	file, err := os.Open(path)
	if err != nil {
		if os.IsNotExist(err) {
			return ParsedSummary{}, false, nil
		}
		return ParsedSummary{}, false, newError(CodeIO, "could not read the summary: %v", err)
	}
	defer file.Close()
	raw, err := io.ReadAll(io.LimitReader(file, MaxSessionSummaryBytes+1))
	if err != nil {
		return ParsedSummary{}, false, newError(CodeIO, "could not read the summary: %v", err)
	}
	return ParseSummary(raw), true, nil
}

// WriteSessionSummary replaces one session's summary through a temporary file and
// a rename, creating `sessions/` on the first write.
func (s *Store) WriteSessionSummary(trackID, sessionID string, header SummaryHeader, body string) error {
	path, err := s.summaryPath(trackID, sessionID)
	if err != nil {
		return err
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return newError(CodeIO, "could not create %s/: %v", SessionsDir, err)
	}
	header.SessionID = sessionID
	raw := RenderSummaryFile(header, body)
	temp := filepath.Join(dir, fmt.Sprintf(".%s.%d-%s.tmp", sessionID, os.Getpid(), randomString(6)))
	file, err := os.OpenFile(temp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		return newError(CodeIO, "could not write the summary: %v", err)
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
		return newError(CodeIO, "could not write the summary: %v", err)
	}
	if err := renameWithRetry(temp, path); err != nil {
		os.Remove(temp)
		return newError(CodeIO, "could not replace the summary: %v", err)
	}
	return nil
}

// ClaimSummary takes the per-(Track, session) generation lock without waiting.
// A second generation for the same session answers `busy`.
func (s *Store) ClaimSummary(trackID, sessionID string) (*filelock.Lock, error) {
	if _, err := s.summaryPath(trackID, sessionID); err != nil {
		return nil, err
	}
	path := filepath.Join(s.TracksDir(), LocksDir, trackID+".summary."+sessionID+".lock")
	lk, err := filelock.TryLock(path)
	if err != nil {
		if err == filelock.ErrBusy {
			return nil, newError(CodeBusy, "a summary of this session is already being written")
		}
		return nil, newError(CodeIO, "could not claim the summary lock: %v", err)
	}
	return lk, nil
}

// SetHistory turns the history injection on or off. Archived Tracks refuse; a
// value that does not change is a success that leaves track.json untouched.
func (s *Store) SetHistory(id string, on bool, now time.Time) (Track, error) {
	dir, err := s.Dir(id)
	if err != nil {
		return Track{}, err
	}
	lk, err := s.acquire(id, lockWait)
	if err != nil {
		return Track{}, err
	}
	defer lk.release()
	track, err := readTrack(dir, id)
	if err != nil {
		return Track{}, err
	}
	if track.Status == StatusArchived {
		return Track{}, newError(CodeBadState, "an archived Track's history switch cannot be changed; reopen it first")
	}
	if track.HistoryInjection == on {
		return track, nil
	}
	track.HistoryInjection = on
	track.UpdatedAtMs = now.UnixMilli()
	if err := writeTrack(dir, track); err != nil {
		return Track{}, err
	}
	return track, nil
}
