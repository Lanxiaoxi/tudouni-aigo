package agent

import (
	"fmt"
	"strings"
	"testing"

	"github.com/Lanxiaoxi/tudouni-aigo/internal/audit"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/context"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/state"
)

// compactionHarness is a session shaped for one fold:
//
//	0 system │ 1 user "task" │ 2..11 tool (folded-only bodies) │ 12 user "later"
//	│ 13 tool (tail body) │ 14..25 assistant
//
// FoldPoint lands on 12, so the ten early bodies are referenced only from the
// folded stretch and the one at 13 is still sent.
type compactionHarness struct {
	agent   *Agent
	manager *context.Manager
	chat    *fakeModel
	events  []map[string]any
	early   []string
	tail    string
}

func newCompactionHarness(t *testing.T, earlyBody, tailBody string) *compactionHarness {
	t.Helper()
	store := context.OpenArtifactStore(t.TempDir(), nil)
	window := 200_000
	manager := context.NewManager(store, nil, context.NewBudget(&window), nil)
	session := state.NewEmptySession("s")
	h := &compactionHarness{manager: manager, chat: &fakeModel{}}

	add := func(body string, index int) string {
		artifact, err := store.Create(fmt.Sprintf("%d %s", index, body), "file", context.ArtifactSource{Tool: "read_file"}, nil)
		if err != nil {
			t.Fatal(err)
		}
		manager.Add(artifact.ID, context.AddOptions{})
		session.Append(map[string]any{
			"role": "tool", "tool_call_id": fmt.Sprintf("c%d", index),
			"artifact_id": artifact.ID, "content": "[artifact " + artifact.ID + "]",
		})
		return artifact.ID
	}

	session.Append(map[string]any{"role": "system", "content": "prompt"})
	session.Append(map[string]any{"role": "user", "content": "最初的任务：修好命令提示"})
	for index := 0; index < 10; index++ {
		h.early = append(h.early, add(earlyBody, index))
	}
	session.Append(map[string]any{"role": "user", "content": "later"})
	h.tail = add(tailBody, 99)
	for index := 0; index < 12; index++ {
		session.Append(map[string]any{"role": "assistant", "content": fmt.Sprintf("回答 %d", index)})
	}

	h.agent = New(Config{
		Chat: h.chat, Session: session, Context: manager, MaxSteps: 1,
		OnEvent: func(event map[string]any) { h.events = append(h.events, event) },
	})
	return h
}

func (h *compactionHarness) count(kind string) int {
	n := 0
	for _, event := range h.events {
		if event["kind"] == kind || event["type"] == kind {
			n++
		}
	}
	return n
}

// TestCompactionReleasesBodiesOnlyTheFoldedStretchReferenced: after the fold
// those bodies are not sent, so the ledger must stop charging for them — while
// a body the tail still references stays.
func TestCompactionReleasesBodiesOnlyTheFoldedStretchReferenced(t *testing.T) {
	h := newCompactionHarness(t, "early body", "tail body")

	result := h.agent.CompactNow()
	if result["status"] != "compacted" {
		t.Fatalf("status = %v, want compacted", result["status"])
	}
	if result["released"] != 10 {
		t.Fatalf("released = %v, want 10", result["released"])
	}
	for _, id := range h.early {
		if item := h.manager.Item(id); item == nil || !item.Removed {
			t.Fatalf("folded-only body %s is still charged", id)
		}
	}
	if item := h.manager.Item(h.tail); item == nil || item.Removed {
		t.Fatal("the body the tail references was released")
	}

	// The anchored task is in the payload, before the summary.
	payload := h.agent.Payload()
	if len(payload) < 3 || payload[1]["content"] != "最初的任务：修好命令提示" {
		t.Fatalf("the first user message is not anchored: %v", payload[1]["content"])
	}
	if text, _ := payload[2]["content"].(string); !strings.HasPrefix(text, context.SummaryHeader) {
		t.Fatalf("the summary is not right after the anchor: %v", payload[2]["content"])
	}
}

// TestAutoCompactionSkipsALowYieldFold: over the threshold, but the stretch is
// small and the bulk is a body the tail still sends — folding would buy a
// round trip and a cache miss for almost nothing.
func TestAutoCompactionSkipsALowYieldFold(t *testing.T) {
	h := newCompactionHarness(t, "small", strings.Repeat("汉", 150_000))
	h.manager.LastEstimate = h.manager.Budget.CompactThreshold() + 1_000

	if result := h.agent.compact(1, true, true); result != nil {
		t.Fatalf("a low-yield fold ran: %v", result)
	}
	if h.chat.calls != 0 {
		t.Fatalf("the summariser was called %d times", h.chat.calls)
	}
	if got := h.count(audit.KindContextCompactSkipped); got != 1 {
		t.Fatalf("%d skip events, want 1", got)
	}

	// Same boundary, same verdict, and no second log line.
	h.agent.compact(2, true, true)
	if got := h.count(audit.KindContextCompactSkipped); got != 1 {
		t.Fatalf("the skip was logged again for the same boundary: %d", got)
	}

	// A person's /compact is not second-guessed.
	if result := h.agent.CompactNow(); result["status"] != "compacted" {
		t.Fatalf("manual compaction status = %v", result["status"])
	}
}

// TestAutoCompactionFoldsWhenTheStretchIsWorthIt: the folded stretch holds the
// bulk (its bodies are released by the fold), so the saving clears the bar.
func TestAutoCompactionFoldsWhenTheStretchIsWorthIt(t *testing.T) {
	h := newCompactionHarness(t, strings.Repeat("汉", 6_000), "small")
	h.manager.LastEstimate = h.manager.Budget.CompactThreshold() + 1_000

	result := h.agent.compact(1, true, true)
	if result == nil {
		t.Fatalf("a worthwhile fold was skipped; events: %v", h.events)
	}
	if h.count(audit.KindContextCompactSkipped) != 0 {
		t.Fatal("a skip was logged for a fold that ran")
	}
}
