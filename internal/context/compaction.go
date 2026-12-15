package context

import (
	"fmt"
	"sort"
	"strings"

	"github.com/Lanxiaoxi/tudouni-aigo/internal/content"
	"github.com/Lanxiaoxi/tudouni-aigo/prompts"
)

// History compaction: an older stretch of detail becomes a working memory.
//
// It is not the same thing as degradation. Budget degrades **artifacts** — how
// much of a tool result fits in this request. Compaction touches **history
// itself** — which messages still appear in full. They answer different
// questions:
//
//	Budget      "this information, how much of it this time?"
//	Compaction  "this stretch of history, does it still need to be verbatim?"
//
// So its place on the ladder is one rung past degradation: when every artifact
// sits at metadata and it still does not fit, what is actually over the window
// is the pile of messages — and the only room left is folding old history away.
//
// Three principles, and every judgement in this file follows from them:
//
//  1. **It compacts history, not the current working state.** A summary has to
//     answer "what am I doing, what have I done, what did I find, what did I
//     decide, what is left" — that is what the model needs to keep working.
//  2. **Recent information is not compacted.** The last few steps are what the
//     model is reasoning about; they stay verbatim.
//  3. **The original history still exists.** This file does not touch
//     `session.messages` — not one byte. It only answers "fold up to here" and
//     "what is the summary", and the rendering side substitutes accordingly:
//
//     full history = the archive (the session file)
//     summary      = working memory (one artifact)
//     recent       = current attention (the messages kept verbatim)
//
//     The cost is on the record: the session file and `--history` do not shrink
//     when this runs. Saving tokens and saving disk are two different things.
//
// The boundary has to land on a `user` message. The provider requires every
// tool_calls to have a paired result, and cutting mid-turn produces a payload
// that cannot be sent — a 400 that reads like "context too long". A user message
// is always the mark of "the previous turn finished cleanly".

const (
	// CompactionKey is the metadata key. It sits at the same level as
	// model_selection (facts about the session) rather than inside ContextState,
	// because that block is only written when its version moves, and a change of
	// fold boundary should not slip through that gate.
	CompactionKey = "context_compaction"

	// BlockVersion describes the meaning of the fields in that key. It is
	// independent of the session file's own version: this one is "what does this
	// block mean". When the meaning changes, an old session should degrade to
	// "never compacted" rather than become unopenable.
	BlockVersion = 1

	// SummaryHeader says how the fold boundary is put to the model. It has to be
	// self-explanatory: the model should read "earlier conversation was replaced
	// by a summary", not "the session starts here".
	SummaryHeader = "【历史摘要】（以下是较早对话的压缩结果，更早的原文不在本次上下文里）"

	// KeepRecentMessages is how many of the most recent messages stay verbatim.
	// Counted in messages rather than tokens: tokens are estimated, while "the
	// last few turns" is a count by nature. Twelve is about six exchanges.
	KeepRecentMessages = 12

	// MinFoldMessages is the smallest fold worth doing. It blocks "compacting for
	// nothing": folding two messages costs a round trip and invalidates the
	// prefix cache — a net loss.
	MinFoldMessages = 8

	// DigestMaxChars caps the skeleton handed to the summarising model. Over the
	// cap, the **earliest** part is dropped (the latest stays) and the count is
	// stated: what happened recently matters more for "current state".
	//
	// It is the default and the floor of DigestLimit, and what an unknown window
	// gets: see DigestLimit for how the cap scales with the window.
	DigestMaxChars = 24_000

	// DigestWindowShare is the skeleton cap as a share of EffectiveLimit.
	//
	// The summary is its own request, so it does not compete with the session's
	// payload for room; what bounds it is that a summariser handed too much loses
	// the middle, and that one compaction should not take minutes. A fixed 24k
	// characters covered 41% of a 405-message fold on a 1M window — the earliest
	// 59%, the first task included, was never seen. Fifteen percent of a 1M window
	// covers that stretch whole.
	//
	// Twenty percent, from this workspace's 245 foldable sessions: a one-shot
	// fold's skeleton is 9.4k characters at the median, 42.7k at p90 and 159k at
	// the longest, and a quarter of them were over 24k. Most of those run on a
	// ~232K effective limit, where 20% is 46k — the p90 fold, whole. On a 1M
	// window it is the ceiling below, which covers the longest one.
	DigestWindowShare = 0.20

	// DigestCeilingChars caps the skeleton however large the window gets.
	DigestCeilingChars = 160_000

	// DigestWindowCap keeps the skeleton under half of EffectiveLimit. On a small
	// window the 24k floor alone would not fit: a 32K window's effective limit is
	// about 25.8K tokens, and 24k characters of Chinese is about as many tokens —
	// before the prompt and the previous summary are added.
	DigestWindowCap = 0.5

	// DigestMinChars is the least a skeleton is given after the previous summary
	// and the hook's note have taken their share. Below it the summariser is
	// asked to continue a story it is shown almost none of.
	DigestMinChars = 4_000

	// DigestUserShare is the part of the skeleton reserved for what the person
	// said, and DigestUserMinChars its floor (never more than half the cap).
	//
	// The cut comes off the front, and the front is where the task and the
	// constraints were stated — in user messages, which are short and few next to
	// the assistant's narration and the tool calls. Reserving a slice for them
	// keeps "what was asked" in view even when "what was done" has to be trimmed.
	DigestUserShare    = 0.25
	DigestUserMinChars = 6_000

	// DigestArgsChars caps one tool call's arguments. An argument can be an
	// entire file body (write_file), and what the summary needs is what changed,
	// not the whole text.
	DigestArgsChars = 160
)

// Compaction is how far this session has been folded. It is the sole carrier of
// "the summary plus the boundary".
//
// FoldedMessages is a **message count**, not an index: it is the same measure as
// the store's high-water mark ("the first N are folded into the summary"), and
// the next compaction continues from there — which is the entire basis for
// incremental folding.
//
// SummaryID points at an artifact. **Old summaries are not deleted**: each
// compaction produces a new one (with a different content-addressed id) and the
// old ones stay in the store — that is what "archive" means concretely, and it
// is the only way to see afterwards how the summary became what it is.
type Compaction struct {
	FoldedMessages int
	SummaryID      string
	Generation     int
	UpdatedAt      float64
}

// Active reports whether anything was folded and the summary is still there —
// both conditions, not either.
//
// A boundary with no summary (somebody deleted the body) is not active: then
// rendering falls back to sending history verbatim, which is safer than
// announcing a missing summary (that would make the model believe history was
// cleared).
func (c Compaction) Active() bool {
	return c.FoldedMessages > 0 && c.SummaryID != ""
}

// LoadCompaction reads the state out of session metadata. Unreadable is "not
// compacted", never an error.
//
// An old session file has no such key, and a broken key must not make a session
// unopenable — the same rule the model selection and the AGENT.md block follow.
func LoadCompaction(metadata map[string]any) (Compaction, bool) {
	if metadata == nil {
		return Compaction{}, false
	}
	return CompactionFromBlock(metadata[CompactionKey])
}

// StoreCompaction writes the state into session metadata. It does not write to
// disk — that is the checkpoint's job.
func StoreCompaction(metadata map[string]any, state Compaction) Compaction {
	if metadata != nil {
		metadata[CompactionKey] = CompactionToBlock(state)
	}
	return state
}

// CompactionToBlock is the stored shape.
func CompactionToBlock(state Compaction) map[string]any {
	return map[string]any{
		"version":         BlockVersion,
		"folded_messages": state.FoldedMessages,
		"summary_id":      state.SummaryID,
		"generation":      state.Generation,
		"updated_at":      state.UpdatedAt,
	}
}

// CompactionFromBlock is the read side. Unreadable yields false.
func CompactionFromBlock(block any) (Compaction, bool) {
	object, ok := block.(map[string]any)
	if !ok {
		return Compaction{}, false
	}
	folded := intOf(object["folded_messages"])
	if folded <= 0 {
		// Zero folded means never compacted. An "empty Compaction" is not
		// returned, because callers test "is there state at all" and a non-nil
		// empty value would answer yes.
		return Compaction{}, false
	}
	return Compaction{
		FoldedMessages: folded,
		SummaryID:      textOf(object["summary_id"]),
		Generation:     intOf(object["generation"]),
		UpdatedAt:      floatOf(object["updated_at"]),
	}, true
}

// --- boundary ---------------------------------------------------------------

// FirstUserIndex is where the first user message is. -1 when there is none.
func FirstUserIndex(messages []map[string]any) int {
	for index, message := range messages {
		if message["role"] == "user" {
			return index
		}
	}
	return -1
}

// FoldPoint is how far to fold, half-open: fold `[0, result)`.
//
// Zero means nothing gets folded this time (history too short, or no legal
// boundary). The conditions, in priority order:
//
//  1. the folded stretch needs at least MinFoldMessages, and at least
//     KeepRecentMessages have to remain after it;
//  2. the boundary must land on a **user** message;
//  3. it lies after the first user message. That message is therefore always
//     inside the folded stretch, and it is Attention — not the boundary — that
//     keeps it verbatim in the payload, next to the system prompt;
//  4. it has to be further along than last time, or this compaction adds nothing
//     and regenerating an identical summary is a wasted model call.
//
// ## How the boundary is chosen (two stages, and the order matters)
//
// **Stage one: position.** Take `upper = total - KeepRecentMessages`, the line
// that keeps only the last KeepRecentMessages. That decides how much gets
// folded: folding more means less verbatim history for the model to carry, and
// the summary's round trip costs the same either way. The other direction —
// "fold as little as possible, just enough to fit" — buys a few percent of
// headroom per compaction while the summary costs full price every time.
// Measured: folding 5 of 49 messages produced a summary more expensive than the
// messages it replaced.
//
// **Stage two: alignment.** `upper` may not land on a user message, and the
// boundary must. So walk **backwards** from `upper` to the latest user message —
// the start of the most recent complete turn:
//
//	fold here ↓
//	[ folded history ][user first kept turn][assistant][tool]…[newest]
//
// Why a complete turn rather than "stop once enough messages are kept": an
// assistant's tool_calls and the tool results that follow are a **pair**, and
// cutting between them leaves a message with tool_calls and no result, which the
// provider rejects with a 400 that reads like "context too long". Walking back a
// few steps keeps a few more messages verbatim, which is far cheaper.
//
// Taking the **latest** such user message rather than the earliest: recent
// information should stay verbatim, and "fold as much as legally possible"
// follows from that.
func FoldPoint(messages []map[string]any, folded int) int {
	total := len(messages)
	upper := total - KeepRecentMessages
	if folded < 0 {
		folded = 0
	}
	if upper-folded < MinFoldMessages {
		return 0
	}

	floor := folded
	if first := FirstUserIndex(messages) + 1; first > floor {
		floor = first
	}
	if floor < 1 {
		floor = 1
	}

	for index := upper - 1; index >= floor; index-- {
		if messages[index]["role"] == "user" {
			return index
		}
	}
	return 0
}

// --- skeleton fed to the summarising model ----------------------------------

// DigestMessages flattens the stretch that is about to be folded: it is written
// **for the summarising model, not for a person**.
//
// `[start, stop)` is the stretch.
//
// ## Why tool results are not included
//
// Two reasons pointing the same way:
//
//   - **It does not need them.** The summary has to say what happened, what was
//     found and what was decided, and none of those live in the 120k characters
//     a read_file returned — they live in the model's own sentence "I confirmed
//     X", and that sentence is already in the skeleton.
//   - **Including them defeats the purpose.** Folding a 200k-token stretch would
//     require reading 200k tokens of body, and the point of compaction is to
//     make that stretch cheap. Reading everything to write a summary buys
//     nothing but another bill.
//
// So a tool result contributes only its **reference** line
// (`[artifact art_x · 12480 字符 · read_file]`), which already carries "there
// was something this big here".
//
// ## What gets dropped is the earliest part
//
// Over the limit, the cut comes off the **front**, because "current state" and
// "next step" depend on what happened recently. How many messages were dropped
// is stated up front: with no note, "I am missing a stretch" and "that stretch
// was uneventful" look identical.
//
// ## Except what the person said
//
// Cutting purely from the front drops the task and the constraints first: they
// were stated early, in user messages. So a slice of the limit (DigestUserShare,
// at least DigestUserMinChars but never more than half) is filled with user
// messages before anything else — the first one first, then newest to oldest —
// and only the rest is filled from the back as before. A reserved user message
// that is longer than what is left of its slice is clipped rather than skipped:
// a pasted log should not crowd out every other thing the person said.
//
// Gaps are marked where they are, not only counted up front, so the summariser
// can tell "these two user turns were adjacent" from "a lot happened between".
func DigestMessages(messages []map[string]any, start int, stop *int, limit int) string {
	end := len(messages)
	if stop != nil {
		end = *stop
		if end > len(messages) {
			end = len(messages)
		}
	}
	if start < 0 {
		start = 0
	}
	if end < start {
		end = start
	}

	count := end - start
	blocks := make([]string, count)
	isUser := make([]bool, count)
	for offset := 0; offset < count; offset++ {
		message := messages[start+offset]
		blocks[offset] = DescribeMessage(message)
		isUser[offset] = message["role"] == "user"
	}

	kept := make([]bool, count)
	used := 0

	// Phase one: the reserved slice for the person's own words.
	userBudget := int(float64(limit) * DigestUserShare)
	if floor := min(DigestUserMinChars, limit/2); userBudget < floor {
		userBudget = floor
	}
	userUsed := 0
	reserve := func(offset int) {
		if kept[offset] || blocks[offset] == "" {
			return
		}
		left := userBudget - userUsed
		if left <= 0 {
			return
		}
		if size := runeLen(blocks[offset]); size > left {
			blocks[offset] = truncateRunes(blocks[offset], left) + "…（这条用户消息太长，后面截掉了）"
		}
		size := runeLen(blocks[offset])
		kept[offset] = true
		userUsed += size
		used += size
	}
	order := []int{}
	for offset := 0; offset < count; offset++ {
		if isUser[offset] {
			order = append(order, offset)
			break
		}
	}
	for offset := count - 1; offset >= 0; offset-- {
		if isUser[offset] {
			order = append(order, offset)
		}
	}
	for _, offset := range order {
		reserve(offset)
	}

	// Phase two: everything else, newest first, until the limit.
	took := used > 0
	for offset := count - 1; offset >= 0; offset-- {
		if kept[offset] || blocks[offset] == "" {
			continue
		}
		size := runeLen(blocks[offset])
		if used+size > limit && took {
			break
		}
		kept[offset] = true
		used += size
		took = true
	}

	// Lay the kept blocks out in order, with a marker wherever a run was left out.
	var out []string
	dropped, gap := 0, 0
	for offset := 0; offset < count; offset++ {
		if blocks[offset] == "" {
			continue
		}
		if !kept[offset] {
			dropped++
			gap++
			continue
		}
		if gap > 0 {
			out = append(out, fmt.Sprintf("（……这里省略了 %d 条消息……）", gap))
			gap = 0
		}
		out = append(out, blocks[offset])
	}
	if gap > 0 {
		out = append(out, fmt.Sprintf("（……这里省略了 %d 条消息……）", gap))
	}

	head := ""
	if dropped > 0 {
		head = fmt.Sprintf("（这一段里有 %d 条消息没有列在这里 —— 骨架有长度上限：用户的发言优先保留，其余只保留最近的部分，省略的位置已经标出）\n", dropped)
	}
	return head + strings.Join(out, "\n")
}

// DigestLimit is the skeleton cap for one compaction, in characters.
//
// It scales with the window: DigestWindowShare of EffectiveLimit, clamped to
// [DigestMaxChars, DigestCeilingChars], and never above DigestWindowCap of
// EffectiveLimit (the small-window guard, which can take it under the 24k
// floor). `reserved` is what else travels in the same request — the previous
// summary and the hook's note — and comes off the top, or every generation
// would ask for a little more than the last. DigestMinChars is the floor after
// that subtraction.
//
// Characters stand in for tokens one to one. For Chinese that is about right
// and for English it is generous by about four; erring towards a smaller
// skeleton is the side that cannot overflow the summarising request.
//
// An unknown window gets the fixed DigestMaxChars, minus `reserved`.
func DigestLimit(budget *Budget, reserved int) int {
	limit := DigestMaxChars
	if budget != nil && budget.Enabled() {
		effective := float64(budget.EffectiveLimit())
		limit = int(effective * DigestWindowShare)
		if limit < DigestMaxChars {
			limit = DigestMaxChars
		}
		if limit > DigestCeilingChars {
			limit = DigestCeilingChars
		}
		if ceiling := int(effective * DigestWindowCap); limit > ceiling {
			limit = ceiling
		}
	}
	limit -= reserved
	if limit < DigestMinChars {
		limit = DigestMinChars
	}
	return limit
}

// DescribeMessage is how one history message appears in the skeleton. An empty
// string means it need not appear.
//
// Four classes, each keeping what it should:
//
//   - **user** verbatim — what the person said is a fact that matters, and
//     condensing it is the summary's own job;
//   - **assistant** verbatim, plus which tools it called (name and an argument
//     preview);
//   - **tool** only the reference line;
//   - anything else (a system aside like `[model changed: …]`) as-is.
//
// A body is read through `content.Describe`, never through a type assertion, and the
// difference is a picture: `message["content"].(string)` yields "" for an array, and an
// array is what a message with an image in it has. So a user turn that said "分析这张
// 图" and attached a screenshot would enter the summary as **nothing at all** — and the
// summary is the only record of that stretch of history the model keeps, which makes it
// the one place where losing a fact is permanent.
func DescribeMessage(message map[string]any) string {
	role, _ := message["role"].(string)
	text, _ := message["content"].(string)
	if text == "" {
		// Documents what the helper above is for: an image body has no string form, and
		// the described form names the picture instead of dropping it.
		text = content.Describe(message["content"])
	}

	if role == "tool" {
		if text == "" {
			return ""
		}
		return "[工具结果] " + firstLine(text)
	}

	label := "[" + role + "]"
	switch role {
	case "user":
		label = "[用户]"
	case "assistant":
		label = "[助手]"
	case "system":
		label = "[系统]"
	}

	parts := []string{}
	if text != "" {
		parts = append(parts, strings.TrimRight(label+" "+text, " \t\n"))
	}
	if calls, ok := message["tool_calls"].([]any); ok {
		for _, entry := range calls {
			call, ok := entry.(map[string]any)
			if !ok {
				continue
			}
			name, arguments := "", ""
			if function, ok := call["function"].(map[string]any); ok {
				name, _ = function["name"].(string)
				arguments, _ = function["arguments"].(string)
			} else if raw, ok := call["name"].(string); ok {
				name = raw
				arguments, _ = call["arguments"].(string)
			}
			parts = append(parts, "  → 调用 "+name+"("+clipFlat(arguments, DigestArgsChars)+")")
		}
	}

	kept := make([]string, 0, len(parts))
	for _, part := range parts {
		if part != "" {
			kept = append(kept, part)
		}
	}
	return strings.Join(kept, "\n")
}

func firstLine(text string) string {
	line := text
	if index := strings.Index(text, "\n"); index >= 0 {
		line = text[:index]
	}
	return clipFlat(line, DigestArgsChars)
}

// clipFlat collapses whitespace and cuts to a limit.
func clipFlat(text string, limit int) string {
	flat := strings.Join(strings.Fields(text), " ")
	if runeLen(flat) <= limit {
		return flat
	}
	return truncateRunes(flat, limit) + "…"
}

// --- rendering --------------------------------------------------------------

// SummaryMessage is what the summary message looks like. **It is a plain user
// message.**
//
// Not a system message: the folded stretch contained things the user and the
// assistant said, and turning those into one system message would falsify "who
// is speaking" for that whole stretch — a model reading "the system asks me to
// analyse this project" and "the user asks me to analyse this project" are two
// different situations. A user message is also shape-identical to the user
// message it replaces (the original first user message occupied this position
// anyway).
func SummaryMessage(text string) map[string]any {
	return map[string]any{
		"role":    "user",
		"content": SummaryHeader + "\n\n" + strings.TrimSpace(text),
	}
}

// Attention is the history this request actually looks at: system prompt, the
// session's first user message, and the messages that were not folded.
//
// ## Why the system prompt is pulled out separately
//
// It is `messages[0]` (written once by Session.New), and the folded stretch is
// `[0, folded)` — the two overlap numerically. **It has to stay in the
// payload**, for three reasons, each harder than the last:
//
//   - it is the whole session's behaviour contract ("only use the tools
//     provided", "verify after writing"); without it the model behaves
//     differently;
//   - it is marked pinned precisely because it is the first system message, and
//     that judgement presumes it really is in history;
//   - the renderer passes it through untouched and tool_calls pairing has
//     nothing to do with it.
//
// So the folded stretch **never contains it**, and this function (rather than
// the caller) guarantees that: the caller should only know "fold up to here",
// while "the system prompt may not be folded away" is this module's boundary
// rule.
//
// ## Why the first user message is pulled out as well
//
// It is the session's task anchor — "what was I asked to do" — and FoldPoint
// always folds it (the boundary lies after it). Leaving it to the summary means
// the one sentence every later step is measured against survives only if the
// summarising model happened to see it and chose to keep it, and with a long
// stretch the skeleton's cut comes off the front, which is exactly where it
// sits. Measured on a real 436-message session: the first task was gone from the
// summary without a trace. So it is sent verbatim, like the system prompt, and
// the summary only has to cover what happened after it.
//
// Its cost is bounded by construction: it was in every request before the first
// compaction anyway, so keeping it never makes a payload larger than the one
// the session already sent.
//
// With `folded <= 0` it returns the list unchanged, so an uncompacted session
// takes a path byte-identical to before compaction existed.
func Attention(messages []map[string]any, folded int) []map[string]any {
	if folded <= 0 {
		return messages
	}
	start := folded
	if start > len(messages) {
		start = len(messages)
	}
	head := foldedHead(messages, start)
	view := make([]map[string]any, 0, len(head)+len(messages)-start)
	view = append(view, head...)
	view = append(view, messages[start:]...)
	return view
}

// FoldedHeadLen is how many messages a folded view carries **before** the
// summary: the system prompt and the anchored first user message, when each is
// present. Callers that need to find the summary by position (the parts
// breakdown) ask here rather than re-deriving the rule.
func FoldedHeadLen(messages []map[string]any, folded int) int {
	if folded <= 0 {
		return 0
	}
	if folded > len(messages) {
		folded = len(messages)
	}
	return len(foldedHead(messages, folded))
}

// foldedHead is the part of the folded stretch `[0, start)` that is still sent:
// the system prompt (when it is messages[0]) and the first user message.
func foldedHead(messages []map[string]any, start int) []map[string]any {
	head := make([]map[string]any, 0, 2)
	if len(messages) > 0 && messages[0]["role"] == "system" {
		head = append(head, messages[0])
	}
	if first := AnchorIndex(messages, start); first >= 0 {
		head = append(head, messages[first])
	}
	return head
}

// ReferencedArtifacts is every artifact the messages point at: a tool message's
// body, and each picture a message carries.
func ReferencedArtifacts(messages []map[string]any) map[string]bool {
	ids := map[string]bool{}
	for _, message := range messages {
		if message == nil {
			continue
		}
		if message["role"] == "tool" {
			if id := ArtifactIDOf(message); id != "" {
				ids[id] = true
			}
		}
		for _, image := range content.Parse(message["content"]).Images() {
			if image.ArtifactID != "" {
				ids[image.ArtifactID] = true
			}
		}
	}
	return ids
}

// FoldedOnlyArtifacts is the artifacts referenced **only** from the folded
// stretch `[0, folded)` — not from the anchored first user message and not from
// any unfolded message — in first-reference order.
//
// ## Why this exists
//
// After a fold those messages are no longer rendered, so their bodies are not
// sent. The ledger did not know that: every live item kept being estimated, so
// `Measure` charged the window for bodies that were not in the request. On a
// real session that was 108k of 154k tokens — compaction looked like it saved
// 20% when the request had shrunk far more, the calibration factor was learned
// against a payload the estimate did not describe, and degradation, when it
// fired, would cut bodies that were not being sent.
//
// An artifact the tail also references (the store is content-addressed, so the
// same file read twice is one artifact) stays: it is still sent.
func FoldedOnlyArtifacts(messages []map[string]any, folded int) []string {
	if folded <= 0 {
		return nil
	}
	if folded > len(messages) {
		folded = len(messages)
	}
	sent := ReferencedArtifacts(foldedHead(messages, folded))
	for id := range ReferencedArtifacts(messages[folded:]) {
		sent[id] = true
	}
	anchor := AnchorIndex(messages, folded)
	seen := map[string]bool{}
	var out []string
	for index := 0; index < folded; index++ {
		if index == anchor {
			continue
		}
		for id := range ReferencedArtifacts(messages[index : index+1]) {
			if sent[id] || seen[id] {
				continue
			}
			seen[id] = true
			out = append(out, id)
		}
	}
	sort.Strings(out)
	return out
}

// AnchorIndex is the index of the first user message when it lies inside the
// folded stretch `[0, folded)` and is therefore sent verbatim by Attention
// rather than by the unfolded tail. -1 otherwise.
func AnchorIndex(messages []map[string]any, folded int) int {
	first := FirstUserIndex(messages)
	if first < 0 || first >= folded {
		return -1
	}
	return first
}

// FoldedView is what actually goes out after folding:
//
//	[system, first user, summary(user), unfolded history…]
//
// The summary comes **after** the system prompt: that is the first message of
// the whole request (and the only section that reliably hits the prefix cache),
// while a summary is a statement about the past — there is no reason for it to
// precede the behaviour contract. It also comes after the anchored first user
// message, because that is the order things happened in: the task, then what
// was done about it, then the recent turns. The payload thus reads "contract →
// task → memory → recent", the order a person reads a conversation in.
//
// `summary == nil` gives exactly Attention's result, so that path is
// byte-identical to before compaction existed.
func FoldedView(messages []map[string]any, folded int, summary map[string]any) []map[string]any {
	view := Attention(messages, folded)
	if summary == nil {
		return view
	}
	head := FoldedHeadLen(messages, folded)
	if head > len(view) {
		head = len(view)
	}
	result := make([]map[string]any, 0, len(view)+1)
	result = append(result, view[:head]...)
	result = append(result, summary)
	result = append(result, view[head:]...)
	return result
}

// SummaryText is the summary's body. Unavailable yields false, and the caller
// says so — see MissingSummary.
func SummaryText(store *ArtifactStore, state Compaction) (string, bool) {
	if state.SummaryID == "" {
		return "", false
	}
	text, ok := store.Content(state.SummaryID)
	if !ok || text == "" {
		return "", false
	}
	return text, true
}

// MissingSummary is the line the payload carries when the summary's body is
// gone (somebody deleted the artifact directory).
//
// Not an empty string. Empty reads as "nothing happened in that whole stretch",
// which is wrong — it lets the model cheerfully redo work it already did. Saying
// how many messages were folded and where to look is what gets a useful
// response.
func MissingSummary(state Compaction) string {
	return fmt.Sprintf("%s\n\n（摘要正文已经取不到了，它原本概括了最早的 %d 条消息。如果需要那段细节，请让用户重新读一次相关文件，或者查看会话文件。）",
		SummaryHeader, state.FoldedMessages)
}

// CompactionPrompt reads the summarising prompt from the embedded package.
//
// It travels with the code rather than with the workspace: this prompt describes
// how to summarise this agent's memory, so it has the same owner as
// `prompts/system.zh.md`. A workspace's AGENT.md is somebody else's text.
func CompactionPrompt() string {
	return prompts.Compact()
}
