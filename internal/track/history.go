package track

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"sort"
	"strings"
	"sync"
	"time"

	ctxwin "github.com/Lanxiaoxi/tudouni-aigo/internal/context"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/state"
)

// The third part of a Track: the other member sessions and their handoff
// summaries (docs/design/track-contract-3.md sections 1 to 3).
//
// Membership is read from session metadata, never from `sessions/`: a summary
// file for a session that has left the Track is an orphan, listed in the detail
// and never injected.

// Problem codes specific to `sessions/`.
const (
	ProblemBadName = "bad_name"
	ProblemOrphan  = "orphan"
)

// SessionFile is one row of `session_files`.
type SessionFile struct {
	Path          string
	SessionID     string
	Size          int64
	MtimeMs       int64
	GeneratedAtMs int64
	// Messages is the header's count, -1 when unknown.
	Messages int
	Edited   bool
	Stale    bool
	Member   bool
	Injected bool
	Problem  string
}

// History is the session-history section for one reader.
type History struct {
	// Text is the section, "" when it is omitted.
	Text     string
	Files    []SessionFile
	Problems []Problem
	Budget   Budget
}

// --- membership --------------------------------------------------------------

// catalog answers "which sessions are in Track X" from the session store.
//
// It re-stats every session file on each call and re-reads the metadata only of
// files whose (size, mtime) changed, so a session moved out of a Track is seen on
// the next request (contract-3 section 3, cache).
type catalog struct {
	store *state.SessionStore
	now   func() time.Time

	mu    sync.Mutex
	known map[string]sessionFact
}

type sessionFact struct {
	size    int64
	mtimeNs int64
	// trackID is the session's Track reference, "" when it has none.
	trackID  string
	title    string
	messages int
}

func newCatalog(store *state.SessionStore, now func() time.Time) *catalog {
	return &catalog{store: store, now: now, known: map[string]sessionFact{}}
}

// member is one other member session, as the section lists it.
type member struct {
	id       string
	title    string
	messages int
	mtimeNs  int64
}

// members lists the sessions of `trackID` except `skip`, most recently active
// first, and a signature of everything the answer was computed from.
//
// Child sessions never appear: ListParentIDs filters them by name.
func (c *catalog) members(trackID, skip string) ([]member, string) {
	ids := c.store.ListParentIDs()
	threshold := c.now().UnixNano() - int64(racyWindowMs)*int64(time.Millisecond)
	hash := sha256.New()
	var out []member

	c.mu.Lock()
	defer c.mu.Unlock()
	seen := make(map[string]bool, len(ids))
	for _, id := range ids {
		seen[id] = true
		if id == skip {
			// The reader itself is never listed, and its own file changes on
			// every step: reading it would cost a scan per request for nothing.
			continue
		}
		path, err := c.store.Path(id)
		if err != nil {
			continue
		}
		info, err := os.Stat(path)
		if err != nil || !info.Mode().IsRegular() {
			delete(c.known, id)
			continue
		}
		size, mtime := info.Size(), info.ModTime().UnixNano()
		fact, ok := c.known[id]
		if !ok || fact.size != size || fact.mtimeNs != mtime || mtime >= threshold {
			summary, err := c.store.LoadSummary(id, 80)
			if err != nil {
				delete(c.known, id)
				continue
			}
			fact = sessionFact{size: size, mtimeNs: mtime, messages: summary.Messages}
			if ref, has := state.LoadTrackRef(summary.Metadata); has {
				fact.trackID = ref.ID
			}
			fact.title = sessionTitle(state.TitleOf(summary.Metadata), summary.Preview)
			if mtime < threshold {
				c.known[id] = fact
			} else {
				delete(c.known, id)
			}
		}
		fmt.Fprintf(hash, "%s\x00%d\x00%d\x00%s\x00", id, size, mtime, fact.trackID)
		if fact.trackID == trackID {
			out = append(out, member{id: id, title: fact.title, messages: fact.messages, mtimeNs: mtime})
		}
	}
	for id := range c.known {
		if !seen[id] {
			delete(c.known, id)
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].mtimeNs != out[j].mtimeNs {
			return out[i].mtimeNs > out[j].mtimeNs
		}
		return out[i].id < out[j].id
	})
	return out, hex.EncodeToString(hash.Sum(nil))
}

// sessionTitle is the title rule of contract-3 section 3: metadata title, then
// the preview, then a placeholder; line breaks folded into spaces.
func sessionTitle(title, preview string) string {
	for _, candidate := range []string{title, preview} {
		if text := strings.Join(strings.Fields(oneLine(candidate)), " "); text != "" {
			return text
		}
	}
	return "（未命名）"
}

// --- summary files -----------------------------------------------------------

type cachedSummary struct {
	size    int64
	mtimeNs int64
	parsed  ParsedSummary
	err     string
}

// readSummary parses one summary file, reusing the previous parse while its
// (size, mtime) is unchanged and old enough to trust.
func (inj *Injector) readSummary(item entry) (ParsedSummary, string) {
	threshold := inj.now().UnixNano() - int64(racyWindowMs)*int64(time.Millisecond)
	inj.summaryMu.Lock()
	if hit, ok := inj.summaries[item.Abs]; ok && hit.size == item.Size && hit.mtimeNs == item.MtimeNs && item.MtimeNs < threshold {
		inj.summaryMu.Unlock()
		return hit.parsed, hit.err
	}
	inj.summaryMu.Unlock()

	var parsed ParsedSummary
	var problem string
	file, err := os.Open(item.Abs)
	if err != nil {
		problem = err.Error()
	} else {
		raw, readErr := io.ReadAll(io.LimitReader(file, MaxSessionSummaryBytes+1))
		file.Close()
		switch {
		case readErr != nil:
			problem = readErr.Error()
		case len(raw) > MaxSessionSummaryBytes:
			problem = ProblemTooLarge
		case !IsText(raw):
			problem = "not a UTF-8 text file"
		default:
			parsed = ParseSummary(raw)
		}
	}
	if item.MtimeNs < threshold {
		inj.summaryMu.Lock()
		if len(inj.summaries) > 4*MaxSessionFiles {
			inj.summaries = map[string]cachedSummary{}
		}
		inj.summaries[item.Abs] = cachedSummary{size: item.Size, mtimeNs: item.MtimeNs, parsed: parsed, err: problem}
		inj.summaryMu.Unlock()
	}
	return parsed, problem
}

// --- the section -------------------------------------------------------------

type historyCached struct {
	ins    *Inspection
	key    string
	result History
}

// summaryBody is a member's summary that may be injected.
type summaryBody struct {
	index  int // into History.Files
	body   string
	stale  bool
	header int // the header's message count, for the stale line
}

// History computes the section and the detail rows for reader `current` ("" for
// a reader that is not a member, such as the desktop's detail view).
//
// Inspect's result is reused as long as the Track directory is unchanged; the
// part that depends on other sessions is cached on top of it, keyed by a
// signature of every session file's (id, size, mtime, track).
func (inj *Injector) History(ins *Inspection, current string) History {
	var members []member
	signature := "none"
	if inj.sessions != nil {
		members, signature = inj.sessions.members(ins.Track.ID, current)
	}
	cacheKey := ins.Track.ID + "\x00" + current
	inj.mu.Lock()
	if hit, ok := inj.historyCache[cacheKey]; ok && hit.ins == ins && hit.key == signature {
		inj.mu.Unlock()
		return hit.result
	}
	inj.mu.Unlock()

	result := inj.computeHistory(ins, current, members)

	inj.mu.Lock()
	if len(inj.historyCache) >= maxCached {
		inj.historyCache = map[string]historyCached{}
	}
	inj.historyCache[cacheKey] = historyCached{ins: ins, key: signature, result: result}
	inj.mu.Unlock()
	return result
}

func (inj *Injector) computeHistory(ins *Inspection, current string, members []member) History {
	result := History{Budget: Budget{Limit: HistoryTokenBudget, Estimated: true}}
	memberSet := map[string]member{}
	for _, m := range members {
		memberSet[m.id] = m
	}
	problem := func(path, code, message string) {
		result.Problems = append(result.Problems, Problem{Path: path, Code: code, Message: message})
	}

	bodies := map[string]summaryBody{}
	// withheld names members that have a summary which cannot be injected, and why.
	withheld := map[string]string{}

	read := 0
	for _, item := range ins.sessions {
		name := strings.TrimPrefix(item.Path, SessionsDir+"/")
		if strings.HasPrefix(name, ".") && strings.HasSuffix(name, ".tmp") {
			// A generation in flight: not a summary yet.
			continue
		}
		row := SessionFile{Path: item.Path, Size: item.Size, MtimeMs: item.MtimeNs / 1e6, Messages: -1}
		id := strings.TrimSuffix(name, ".md")
		validName := !strings.Contains(name, "/") && strings.HasSuffix(name, ".md") &&
			state.IsValidSessionID(id) && !state.IsChildSessionID(id)
		if validName {
			row.SessionID = id
			_, row.Member = memberSet[id]
			if current != "" && id == current {
				row.Member = true
			}
		}
		switch {
		case !item.Regular:
			row.Problem = ProblemUnreadable
			problem(item.Path, ProblemUnreadable, item.Err)
		case !validName:
			row.Problem = ProblemBadName
			problem(item.Path, ProblemBadName, "a summary file must be named <session id>.md")
		case read >= MaxSessionFiles:
			row.Problem = ProblemTooMany
			problem(item.Path, ProblemTooMany, fmt.Sprintf("sessions/ holds more than %d files; this one was not read", MaxSessionFiles))
		case item.Size > MaxSessionSummaryBytes:
			read++
			row.Problem = ProblemTooLarge
			problem(item.Path, ProblemTooLarge, fmt.Sprintf("%s is %s; one summary takes at most %s",
				item.Path, sizeLabel(item.Size), sizeLabel(MaxSessionSummaryBytes)))
			if row.Member {
				withheld[id] = "有摘要，因篇幅未注入"
			}
		default:
			read++
			parsed, readProblem := inj.readSummary(item)
			if readProblem != "" {
				code, label := ProblemUnreadable, "有摘要，读取失败未注入"
				if readProblem == ProblemTooLarge {
					code, label = ProblemTooLarge, "有摘要，因篇幅未注入"
					readProblem = fmt.Sprintf("%s is larger than %s", item.Path, sizeLabel(MaxSessionSummaryBytes))
				}
				row.Problem = code
				problem(item.Path, code, readProblem)
				if row.Member {
					withheld[id] = label
				}
				break
			}
			row.Edited = parsed.Edited
			row.Messages = parsed.Messages()
			if parsed.Known {
				row.GeneratedAtMs = parsed.Header.GeneratedAtMs
			}
			m, isOther := memberSet[id]
			if isOther && parsed.Known && !parsed.Edited && parsed.Header.Messages < m.messages {
				row.Stale = true
			}
			if !row.Member {
				row.Problem = ProblemOrphan
				problem(item.Path, ProblemOrphan, "the session is not in this Track (it left or was deleted); this summary is not injected")
				break
			}
			if isOther && strings.TrimSpace(parsed.Body) != "" {
				bodies[id] = summaryBody{index: len(result.Files), body: parsed.Body, stale: row.Stale, header: parsed.Header.Messages}
			}
		}
		result.Files = append(result.Files, row)
	}
	if ins.sessionsTrunc {
		problem(SessionsDir, ProblemTooMany, fmt.Sprintf("sessions/ holds more than %d files", walkCeiling))
	}

	if !ins.Track.HistoryInjection || ins.Track.Status == StatusArchived || len(members) == 0 {
		return result
	}

	// 1. Directory lines first, newest first, capped.
	listed := members
	hidden := 0
	if len(listed) > MaxListedSessions {
		hidden = len(listed) - MaxListedSessions
		listed = listed[:MaxListedSessions]
	}
	injected := map[string]bool{}
	render := func() string { return renderHistory(listed, hidden, injected, bodies, withheld) }
	text := render()
	// 3. Extreme case: the directory alone is over the budget. Drop the oldest.
	for ctxwin.EstimateTokens(text) > HistoryTokenBudget && len(listed) > 0 {
		listed = listed[:len(listed)-1]
		hidden++
		result.Budget.Over = true
		text = render()
	}
	// 2. Then bodies, from the most recent back. The first that does not fit and
	// every older one keep only their directory line.
	for _, m := range listed {
		if _, ok := bodies[m.id]; !ok {
			continue
		}
		injected[m.id] = true
		candidate := render()
		if ctxwin.EstimateTokens(candidate) > HistoryTokenBudget {
			delete(injected, m.id)
			result.Budget.Over = true
			break
		}
		text = candidate
	}
	for id := range injected {
		result.Files[bodies[id].index].Injected = true
	}
	result.Text = text
	result.Budget.Used = ctxwin.EstimateTokens(text)
	return result
}

// historyTime is how "最近活跃" is written: local time to the minute.
func historyTime(ns int64) string {
	return time.Unix(0, ns).Local().Format("2006-01-02 15:04")
}

// renderHistory is the section in the contract's shape: summaries as headed
// blocks, newest first, then one line per session without an injected body, then
// the count of sessions not listed.
func renderHistory(listed []member, hidden int, injected map[string]bool, bodies map[string]summaryBody, withheld map[string]string) string {
	var b strings.Builder
	b.WriteString("### 本 Track 的历史会话\n\n")
	b.WriteString("以下是本 Track 中其他会话的目录，按最近活跃排序；带正文的是用户为该会话生成的交接摘要。\n")
	for _, m := range listed {
		if !injected[m.id] {
			continue
		}
		body := bodies[m.id]
		fmt.Fprintf(&b, "\n#### %s（%s，最近活跃 %s，%d 条消息）\n", m.title, m.id, historyTime(m.mtimeNs), m.messages)
		if body.stale {
			fmt.Fprintf(&b, "（摘要截至第 %d 条消息，之后会话仍有更新。）\n", body.header)
		}
		b.WriteString(body.body)
		b.WriteString("\n")
	}
	var lines []string
	for _, m := range listed {
		if injected[m.id] {
			continue
		}
		state := "没有摘要"
		if _, ok := bodies[m.id]; ok {
			state = "有摘要，因篇幅未注入"
		} else if why, ok := withheld[m.id]; ok {
			state = why
		}
		lines = append(lines, fmt.Sprintf("- %s（%s，最近活跃 %s，%d 条消息，%s）",
			m.title, m.id, historyTime(m.mtimeNs), m.messages, state))
	}
	if hidden > 0 {
		lines = append(lines, fmt.Sprintf("- 还有 %d 个更早的会话没有列出", hidden))
	}
	if len(lines) > 0 {
		b.WriteString("\n")
		b.WriteString(strings.Join(lines, "\n"))
		b.WriteString("\n")
	}
	return strings.TrimRight(b.String(), "\n")
}
