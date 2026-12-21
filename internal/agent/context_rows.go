package agent

import (
	"encoding/json"
	"strconv"
	"strings"

	"github.com/Lanxiaoxi/tudouni-aigo/internal/content"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/context"
)

// The context browser's half of the agent: the request listed row by row, in the
// order the payload sends it, and the body of any one row on demand.
//
// It is the same walk as `Measure` and `ContextParts`, cut a third way. The two
// earlier cuts answer "how much" and "how much of each kind"; this one answers
// "which message, which file". The invariant is the same and it is pinned by a
// test: the rows add up to `Measure`, so a browser whose rows did not sum to the
// headline above them cannot be built.

// ContextRow is one entry of the request as the browser lists it.
//
// A tool message and the artifact body it points at are **one row**: the person
// asked "what did that read_file cost", and splitting the reference line from
// the body would answer with two numbers that only make sense added together.
// An artifact no history message points at gets its own row, so nothing priced
// by the budget is left out.
type ContextRow struct {
	// ID addresses the row for ContextRowBody: `system`, `msg:<n>`, `item:<id>`,
	// `note`, `tools`. Message ids are positions in this request's view, so they
	// are only valid until history changes — the browser re-lists after a turn.
	ID string
	// Part is the breakdown bucket this row's bulk belongs to (the Part* keys),
	// so the browser can colour and filter rows the way the bar is coloured.
	Part   string
	Role   string
	Tokens int
	// Preview is one flattened line for the list; the body is fetched on demand.
	Preview string
	// The artifact facts, set when the row carries an artifact body.
	ArtifactID   string
	ArtifactType string
	Source       string
	Level        string
	Pinned       bool
	Chars        int
}

// ContextRowPreviewLimit bounds a row's one-line preview, in characters.
const ContextRowPreviewLimit = 160

// ContextRows lists the request in payload order, or nil without a context layer.
func (a *Agent) ContextRows() []ContextRow {
	if a.Context == nil {
		return nil
	}
	renderer := a.renderer()
	if renderer == nil {
		return nil
	}
	budget := a.Context.Budget
	factor := budget.Factor()

	var rows []ContextRow

	messages := a.Session.MessagesSnapshot()
	if tokens := a.systemPromptTokens(); tokens > 0 {
		system := content.Parse(messages[0]["content"]).TextOf()
		rows = append(rows, ContextRow{
			ID: "system", Part: PartSystem, Role: "system", Tokens: tokens,
			Preview: preview(system, ContextRowPreviewLimit),
		})
	}

	// The live items, by id, so each can be attached to the message that points
	// at it. Whatever is left over afterwards is listed on its own.
	live := map[string]*context.ContextItem{}
	var order []string
	for _, item := range a.Context.State.Live() {
		if item.Removed {
			continue
		}
		if _, seen := live[item.ArtifactID]; !seen {
			order = append(order, item.ArtifactID)
		}
		live[item.ArtifactID] = item
	}
	itemRow := func(row *ContextRow, item *context.ContextItem) {
		row.Tokens += budget.ItemCost(item, renderer.RenderItem)
		row.ArtifactID = item.ArtifactID
		row.Level = string(item.Representation)
		row.Pinned = item.Pinned
		row.Part = PartFiles
		if artifact, known := a.Context.Store.Get(item.ArtifactID); known {
			row.Part = artifactPart(artifact.Type)
			row.ArtifactType = artifact.Type
			row.Chars = artifact.Size()
			row.Source = strings.TrimSpace(artifact.Source.Tool + " " + artifact.Source.Path)
		}
		delete(live, item.ArtifactID)
	}

	summary := a.summaryMessage()
	view, folded, summaryKey := a.foldedViewWithKey(summary)
	key := a.renderKeyFor(renderer, a.Session.MessageCount(), folded, summaryKey)
	_, costs := a.cachedRender(renderer, view, key)
	summaryIndex := -1
	if summary != nil {
		summaryIndex = context.FoldedHeadLen(messages, folded)
	}

	for index, message := range view {
		role := roleOf(message)
		if role == "system" {
			continue
		}
		cost := costs[index]
		tokens := cost.flat
		if cost.scaled != 0 {
			tokens += int(float64(cost.scaled) * factor)
		}
		body := content.Parse(message["content"])
		row := ContextRow{
			ID:      "msg:" + strconv.Itoa(index),
			Role:    role,
			Tokens:  tokens,
			Part:    PartMessages,
			Preview: preview(messagePreviewText(message, body), ContextRowPreviewLimit),
		}
		switch {
		case index == summaryIndex:
			row.Part = PartSummary
		case role == "tool":
			row.Part = PartToolResults
			if item, ok := live[context.ArtifactIDOf(message)]; ok {
				itemRow(&row, item)
			}
		default:
			// A user message carrying a picture: the picture's item is priced by
			// the ledger, so it belongs to this row.
			for _, image := range body.Images() {
				if item, ok := live[image.ArtifactID]; ok {
					itemRow(&row, item)
				}
			}
		}
		if row.Tokens > 0 {
			rows = append(rows, row)
		}
	}

	// Items nothing in the view points at (an attached picture whose message was
	// folded, a body kept pinned): still priced, so still listed.
	for _, id := range order {
		item, ok := live[id]
		if !ok {
			continue
		}
		row := ContextRow{ID: "item:" + id, Role: "artifact"}
		itemRow(&row, item)
		row.Preview = row.Source
		if row.Tokens > 0 {
			rows = append(rows, row)
		}
	}

	if note := a.noteText(); note != "" {
		rows = append(rows, ContextRow{
			ID: "note", Part: PartNote, Role: "user",
			Tokens:  context.MessageOverhead + budget.Tokens(note),
			Preview: preview(strings.TrimPrefix(note, noteHeader), ContextRowPreviewLimit),
		})
	}
	if tokens := a.toolSchemaTokens(); tokens > 0 {
		names := a.Tools.Names()
		rows = append(rows, ContextRow{
			ID: "tools", Part: PartTools, Role: "tools", Tokens: tokens,
			Preview: preview(strconv.Itoa(len(names))+" · "+strings.Join(names, ", "), ContextRowPreviewLimit),
		})
	}
	return rows
}

// messagePreviewText is what a message's list line says: its words, or the calls
// it made when it has none (an assistant turn that only called tools).
func messagePreviewText(message map[string]any, body content.Content) string {
	if text := strings.TrimSpace(body.TextOf()); text != "" {
		return text
	}
	if names := toolCallNames(message); len(names) > 0 {
		return "→ " + strings.Join(names, ", ")
	}
	return ""
}

func toolCallNames(message map[string]any) []string {
	calls, _ := message["tool_calls"].([]any)
	var names []string
	for _, raw := range calls {
		call, _ := raw.(map[string]any)
		function, _ := call["function"].(map[string]any)
		if name, _ := function["name"].(string); name != "" {
			names = append(names, name)
		}
	}
	return names
}

// ContextRowBody is one row's body **as this request sends it**: at the level
// the budget left it at, after the vision gate — what the model reads, not the
// file on disk. False when the id names nothing in the current request.
func (a *Agent) ContextRowBody(id string) (string, bool) {
	if a.Context == nil {
		return "", false
	}
	renderer := a.renderer()
	if renderer == nil {
		return "", false
	}
	switch {
	case id == "system":
		messages := a.Session.MessagesSnapshot()
		if len(messages) == 0 || messages[0]["role"] != "system" {
			return "", false
		}
		return content.Parse(messages[0]["content"]).TextOf(), true
	case id == "note":
		note := a.noteText()
		return note, note != ""
	case id == "tools":
		schemas := a.toolSchemas()
		if len(schemas) == 0 {
			return "", false
		}
		raw, err := json.MarshalIndent(schemas, "", "  ")
		if err != nil {
			return "", false
		}
		return string(raw), true
	case strings.HasPrefix(id, "item:"):
		item := a.Context.Item(strings.TrimPrefix(id, "item:"))
		if item == nil || item.Removed {
			return "", false
		}
		return renderer.RenderItem(item).Text, true
	case strings.HasPrefix(id, "msg:"):
		index, err := strconv.Atoi(strings.TrimPrefix(id, "msg:"))
		if err != nil {
			return "", false
		}
		view := a.foldedView(a.summaryMessage())
		if index < 0 || index >= len(view) {
			return "", false
		}
		message := view[index]
		var text string
		if roleOf(message) == "tool" {
			text = content.Parse(renderer.RenderToolContent(message)).TextOf()
		} else {
			text = content.Parse(renderer.RenderMessage(message)["content"]).TextOf()
		}
		// The calls an assistant turn made are re-sent every round and priced with
		// it, so they are part of what this row is.
		if calls, ok := message["tool_calls"]; ok {
			if raw, err := json.MarshalIndent(calls, "", "  "); err == nil {
				if text != "" {
					text += "\n\n"
				}
				text += "[tool_calls]\n" + string(raw)
			}
		}
		return text, true
	}
	return "", false
}

// NoteChange is the trailing note's most recent change: the note as an earlier
// request sent it, and the note as it stands now.
//
// When the note has changed since the last request, the pair is "last sent →
// what the next request will carry". When it has not, the pair is the change
// that produced the note now in force, so a skill loaded two steps ago can still
// be read as a diff. Both empty means no request has carried a note yet.
func (a *Agent) NoteChange() (before, after string) {
	current := a.noteText()
	a.noteMu.Lock()
	defer a.noteMu.Unlock()
	if current != a.sentNote {
		return a.sentNote, current
	}
	return a.previousNote, current
}

// recordNote remembers the note a request is about to carry. Only a change moves
// the pair: most steps carry the note the previous one did, and recording those
// would overwrite the one change worth showing.
func (a *Agent) recordNote(note string) {
	a.noteMu.Lock()
	defer a.noteMu.Unlock()
	if note == a.sentNote {
		return
	}
	a.previousNote, a.sentNote = a.sentNote, note
}
