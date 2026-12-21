package runtime

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Lanxiaoxi/tudouni-aigo/internal/agent"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/audit"
	ctxwin "github.com/Lanxiaoxi/tudouni-aigo/internal/context"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/model"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/paths"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/state"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/track"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/usage"
	"github.com/Lanxiaoxi/tudouni-aigo/prompts"
)

// Handoff summaries (docs/design/track-contract-3.md section 4).
//
// `summarize_session` is answered in two halves. The checks that need no model
// (the Track, membership, the two locks, an edited summary) run on the protocol's
// read loop and refuse at once. The model call runs on its own goroutine and
// answers once, through the callback, so the read loop is never held for the
// seconds a summary takes.
//
// The summarised session is only ever **read**: its messages, metadata,
// checkpoint and artifacts are never written. Spend and the audit record go to
// the requesting session.

// summaryJobs tracks the generations this runtime started, so Close can make
// them drop their result rather than write a summary for a runtime that is gone.
type summaryJobs struct {
	mu     sync.Mutex
	ctx    context.Context
	cancel context.CancelFunc
	closed bool
}

// start returns the context a generation runs under, or ok=false after stop.
func (j *summaryJobs) start() (context.Context, bool) {
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.closed {
		return nil, false
	}
	if j.ctx == nil {
		j.ctx, j.cancel = context.WithCancel(context.Background())
	}
	return j.ctx, true
}

// commit runs `write` unless stop has happened, holding the lock so stop cannot
// land in the middle of it. It reports whether the write ran.
func (j *summaryJobs) commit(write func()) bool {
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.closed {
		return false
	}
	write()
	return true
}

// stop abandons every generation in flight. Idempotent.
func (j *summaryJobs) stop() {
	j.mu.Lock()
	defer j.mu.Unlock()
	j.closed = true
	if j.cancel != nil {
		j.cancel()
	}
}

// summarizeTarget is the input of one generation, decided before the model runs.
type summarizeTarget struct {
	trackID   string
	sessionID string
	chat      model.ChatModel
	budget    *ctxwin.Budget
}

// SummarizeSession implements protocol.TrackSummarizer.
//
// A non-nil return is the whole answer (a refusal found before any model call).
// nil means the generation started and `answer` will be called exactly once,
// from another goroutine, with the body of the `ui(track)` that ends it.
func (r *Runtime) SummarizeSession(trackID, sessionID string, force bool, answer func(map[string]any)) map[string]any {
	refuse := func(err error) map[string]any {
		body := r.trackBody()
		body["error"] = track.ErrorOf(err).Wire()
		return body
	}
	target, release, err := r.prepareSummary(trackID, sessionID, force)
	if err != nil {
		return refuse(err)
	}
	ctx, ok := r.summaries.start()
	if !ok {
		release()
		return refuse(&track.Error{Code: track.CodeIO, Message: "this session is closing"})
	}
	go func() {
		defer release()
		err := r.generateSummary(ctx, target)
		if ctx.Err() != nil {
			// The runtime was closed under it: nothing was written, and nobody
			// is left to answer.
			return
		}
		body := r.trackBody()
		if err != nil {
			body["error"] = track.ErrorOf(err).Wire()
			answer(body)
			return
		}
		body["changed"] = map[string]any{
			"track_id": trackID, "action": string(track.ActionSummarizeSession), "session_id": sessionID,
		}
		if detail, detailErr := r.trackDetail(trackID); detailErr == nil {
			body["detail"] = detail
		}
		answer(body)
	}()
	return nil
}

// prepareSummary is steps 1 to 4 of the flow. On success the returned release
// gives back the per-session summary lock, which the generation holds to its end.
func (r *Runtime) prepareSummary(trackID, sessionID string, force bool) (summarizeTarget, func(), error) {
	none := func() {}
	if r.Tracks == nil {
		return summarizeTarget{}, none, &track.Error{Code: track.CodeIO, Message: "Tracks are not available in this session"}
	}
	if trackID == "" {
		return summarizeTarget{}, none, &track.Error{Code: track.CodeBadRequest, Message: "summarize_session needs a track_id"}
	}
	store := r.Tracks.Store()
	record, err := store.Load(trackID)
	if err != nil {
		return summarizeTarget{}, none, err
	}
	if record.Status == track.StatusArchived {
		return summarizeTarget{}, none, &track.Error{Code: track.CodeBadState,
			Message: "an archived Track takes no new summaries; reopen it first"}
	}
	if !state.IsValidSessionID(sessionID) || state.IsChildSessionID(sessionID) {
		return summarizeTarget{}, none, &track.Error{Code: track.CodeBadRequest,
			Message: "summarize_session needs the session_id of a member session"}
	}
	if !r.sessionInTrack(sessionID, trackID) {
		return summarizeTarget{}, none, &track.Error{Code: track.CodeNotMember,
			Message: "the session is not in this Track"}
	}
	if r.Chat == nil {
		return summarizeTarget{}, none, &track.Error{Code: track.CodeNoModel,
			Message: "this session has no model to write the summary with"}
	}

	lk, err := store.ClaimSummary(trackID, sessionID)
	if err != nil {
		return summarizeTarget{}, none, err
	}
	release := lk.Release
	fail := func(err error) (summarizeTarget, func(), error) {
		release()
		return summarizeTarget{}, none, err
	}
	// Only "not running at this instant": the lock is given straight back, so the
	// target can start a turn while its summary is being written.
	if r.Store != nil {
		idle, err := r.Store.TurnIdle(sessionID)
		if err != nil {
			return fail(&track.Error{Code: track.CodeIO, Message: "could not check the session's turn lock: " + err.Error()})
		}
		if !idle {
			return fail(&track.Error{Code: track.CodeBusy, Message: "the session is running a turn; try again when it ends"})
		}
	}
	if existing, found, err := store.ReadSessionSummary(trackID, sessionID); err != nil {
		return fail(err)
	} else if found && existing.Edited && !force {
		return fail(&track.Error{Code: track.CodeEdited,
			Message: "the summary was edited by hand; send force: true to overwrite it"})
	}
	var budget *ctxwin.Budget
	if r.ContextValue != nil {
		budget = r.ContextValue.Budget
	}
	return summarizeTarget{trackID: trackID, sessionID: sessionID, chat: r.Chat, budget: budget}, release, nil
}

// sessionInTrack reads one session's Track reference: this session's from
// memory (it may not be on disk yet), any other's from its file.
func (r *Runtime) sessionInTrack(sessionID, trackID string) bool {
	if sessionID == r.SessionIDValue && r.SessionValue != nil {
		ref, ok := r.trackRef()
		return ok && ref.ID == trackID
	}
	if r.Store == nil {
		return false
	}
	summary, err := r.Store.LoadSummary(sessionID, 1)
	if err != nil {
		return false
	}
	ref, ok := state.LoadTrackRef(summary.Metadata)
	return ok && ref.ID == trackID
}

// snapshot is step 5: the messages and metadata of the target, read only.
func (r *Runtime) summarySnapshot(sessionID string) ([]map[string]any, map[string]any, error) {
	if sessionID == r.SessionIDValue && r.SessionValue != nil {
		return r.SessionValue.MessagesSnapshot(), r.metaSnapshot(), nil
	}
	if r.Store == nil {
		return nil, nil, &track.Error{Code: track.CodeIO, Message: "no session store"}
	}
	loaded, err := r.Store.Load(sessionID)
	if err != nil {
		return nil, nil, &track.Error{Code: track.CodeIO, Message: "could not read the session: " + err.Error()}
	}
	return loaded.Messages, loaded.Metadata, nil
}

// generateSummary is steps 5 to 9.
func (r *Runtime) generateSummary(ctx context.Context, target summarizeTarget) error {
	messages, metadata, err := r.summarySnapshot(target.sessionID)
	if err != nil {
		return err
	}
	if !hasUserMessage(messages) {
		return &track.Error{Code: track.CodeEmpty, Message: "the session has nothing to summarise yet"}
	}

	var parts []string
	start := 0
	if compaction, ok := ctxwin.LoadCompaction(metadata); ok && compaction.Active() {
		store := ctxwin.OpenArtifactStore(paths.SessionArtifactsDir(target.sessionID), nil)
		if text, found := ctxwin.SummaryText(store, compaction); found {
			parts = append(parts, "## 较早历史的压缩摘要\n\n"+text)
		}
		start = compaction.FoldedMessages
		if start > len(messages) {
			start = len(messages)
		}
	}
	system := strings.ReplaceAll(prompts.TrackHandoff(), "{{SUMMARY_TARGET_RUNES}}", strconv.Itoa(track.SummaryTargetRunes))
	reserved := len([]rune(system))
	for _, part := range parts {
		reserved += len([]rune(part))
	}
	limit := ctxwin.DigestLimit(target.budget, reserved)
	parts = append(parts, fmt.Sprintf("## 对话骨架（第 %d 到第 %d 条）\n\n%s",
		start+1, len(messages), ctxwin.DigestMessages(messages, start, nil, limit)))

	started := time.Now()
	response, err := agent.CallWithRetry(target.chat,
		[]map[string]any{
			{"role": "system", "content": system},
			{"role": "user", "content": strings.Join(parts, "\n\n")},
		},
		nil, model.CompleteOptions{Ctx: ctx}, agent.RetryHooks{Ctx: ctx})
	durationMs := time.Since(started).Milliseconds()
	if err != nil {
		return &track.Error{Code: track.CodeModel, Message: "the model call failed: " + err.Error()}
	}
	body := ""
	if response.Content != nil {
		body = strings.TrimSpace(*response.Content)
	}
	r.recordSummaryCall(target, response.Usage, durationMs)
	if body == "" {
		return &track.Error{Code: track.CodeModel, Message: "the model returned an empty summary"}
	}

	header := track.SummaryHeader{
		Title:         summaryTitle(metadata, messages),
		GeneratedAtMs: time.Now().UnixMilli(),
		Messages:      len(messages),
	}
	var writeErr error
	if !r.summaries.commit(func() {
		writeErr = r.Tracks.Store().WriteSessionSummary(target.trackID, target.sessionID, header, body)
	}) {
		return &track.Error{Code: track.CodeIO, Message: "the session closed before the summary was written"}
	}
	if writeErr != nil {
		return writeErr
	}
	r.writeAudit(audit.Event(audit.KindTrackSessionSummarized, r.SessionIDValue, "", 0, map[string]any{
		"track_id": target.trackID, "session_id": target.sessionID,
		"messages": len(messages), "chars": len([]rune(body)), "duration_ms": durationMs,
		"model": target.chat.ModelName(),
	}))
	return nil
}

func hasUserMessage(messages []map[string]any) bool {
	for _, message := range messages {
		if role, _ := message["role"].(string); role == "user" {
			return true
		}
	}
	return false
}

// summaryTitle is the title the header records: the session's title, else its
// first user line.
func summaryTitle(metadata map[string]any, messages []map[string]any) string {
	if title := strings.TrimSpace(state.TitleOf(metadata)); title != "" {
		return title
	}
	for _, message := range messages {
		if role, _ := message["role"].(string); role != "user" {
			continue
		}
		if text, ok := state.MessageText(message); ok {
			if line := strings.Join(strings.Fields(text), " "); line != "" {
				return headRunes(line, 60)
			}
		}
	}
	return ""
}

// recordSummaryCall books the model call to the ledger as `track_summary`. It
// goes to the sinks directly rather than through onEvent, which would also draw
// it as a transcript row: the call is not part of this conversation.
func (r *Runtime) recordSummaryCall(target summarizeTarget, spent *model.TokenUsage, durationMs int64) {
	data := map[string]any{
		"status": "ok", "duration_ms": durationMs, "model": target.chat.ModelName(),
		"track_id": target.trackID, "target_session_id": target.sessionID,
	}
	if spent != nil {
		data["prompt_tokens"] = spent.PromptTokens
		if spent.CacheReported || spent.CachedTokens > 0 {
			data["cached_tokens"] = spent.CachedTokens
		}
		data["miss_tokens"] = spent.MissTokens()
		data["completion_tokens"] = spent.CompletionTokens
	}
	record := audit.Event(usage.KindTrackSummaryCall, r.SessionIDValue, "", 0, data)
	r.writeAudit(record)
	if r.Usage != nil {
		r.Usage.Observe(record)
	}
}

func (r *Runtime) writeAudit(record map[string]any) {
	if r.Logs == nil {
		return
	}
	if err := r.Logs.Write(record); err != nil {
		warn("audit write failed: %v", err)
	}
}
