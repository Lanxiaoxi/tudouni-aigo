package track

// The wire shapes of `ui(track)` (docs/design/track-contract.md section 5).
//
// They are built as `map[string]any` with `[]any` for arrays, the way every other
// payload in this program is, so a live message and one that went through a JSON
// round trip have the same types and the schema conformance test can check either.

// Wire is the list row: TrackSummary.
func (s Summary) Wire() map[string]any {
	return map[string]any{
		"id":                  s.ID,
		"title":               s.Title,
		"status":              string(s.Status),
		"created_at_ms":       s.CreatedAtMs,
		"updated_at_ms":       s.UpdatedAtMs,
		"archived_at_ms":      s.ArchivedAtMs,
		"context_file_count":  s.ContextFileCount,
		"context_bytes":       s.ContextBytes,
		"resource_file_count": s.ResourceFileCount,
		"resource_bytes":      s.ResourceBytes,
		"broken":              s.Broken,
		"history_injection":   s.HistoryInjection,
		"session_file_count":  s.SessionFileCount,
		"session_bytes":       s.SessionBytes,
	}
}

// DetailWire is TrackDetail with the third part, as session `current` sees it
// ("" for a reader that is not a member). `injection_text` is the whole block a
// member session's request carries, the history section included.
func (inj *Injector) DetailWire(ins *Inspection, current string) map[string]any {
	wire := ins.Wire()
	history := inj.History(ins, current)
	files := make([]any, 0, len(history.Files))
	for _, file := range history.Files {
		files = append(files, map[string]any{
			"path": file.Path, "session_id": file.SessionID, "size": file.Size, "mtime_ms": file.MtimeMs,
			"generated_at_ms": file.GeneratedAtMs, "messages": file.Messages,
			"edited": file.Edited, "stale": file.Stale, "member": file.Member, "injected": file.Injected,
			"problem": file.Problem,
		})
	}
	problems, _ := wire["problems"].([]any)
	for _, item := range history.Problems {
		problems = append(problems, map[string]any{"path": item.Path, "code": item.Code, "message": item.Message})
	}
	wire["problems"] = problems
	wire["session_files"] = files
	wire["history_budget"] = map[string]any{
		"used": history.Budget.Used, "limit": history.Budget.Limit,
		"estimated": history.Budget.Estimated, "over": history.Budget.Over,
	}
	if ins.Track.Status != StatusArchived {
		wire["injection_text"] = spliceHistory(ins.Text, history.Text)
	}
	return wire
}

// Wire is TrackDetail: the summary plus the file lists, the budget and the text a
// member session sees.
func (i *Inspection) Wire() map[string]any {
	wire := i.Summary.Wire()
	contextFiles := make([]any, 0, len(i.Context))
	for _, file := range i.Context {
		contextFiles = append(contextFiles, map[string]any{
			"path": file.Path, "size": file.Size, "mtime_ms": file.MtimeMs,
			"injected": file.Injected, "problem": file.Problem,
		})
	}
	resourceFiles := make([]any, 0, len(i.Resource))
	for _, file := range i.Resource {
		resourceFiles = append(resourceFiles, map[string]any{
			"path": file.Path, "size": file.Size, "mtime_ms": file.MtimeMs,
		})
	}
	refFiles := make([]any, 0, len(i.Refs))
	for _, file := range i.Refs {
		refFiles = append(refFiles, map[string]any{
			"path": file.Path, "size": file.Size, "mtime_ms": file.MtimeMs, "missing": file.Missing,
		})
	}
	problems := make([]any, 0, len(i.Problems))
	for _, item := range i.Problems {
		problems = append(problems, map[string]any{
			"path": item.Path, "code": item.Code, "message": item.Message,
		})
	}
	wire["root"] = i.Root
	wire["context_files"] = contextFiles
	wire["resource_files"] = resourceFiles
	wire["ref_files"] = refFiles
	wire["budget"] = map[string]any{
		"used": i.Budget.Used, "limit": i.Budget.Limit, "estimated": i.Budget.Estimated, "over": i.Budget.Over,
	}
	wire["problems"] = problems
	wire["injection_text"] = i.Text
	return wire
}

// BrokenWire is the detail of a Track whose record is unusable: the summary row
// with its reason and empty lists, so a front end has one shape to read.
func BrokenWire(id, reason string) map[string]any {
	wire := Summary{ID: id, Broken: reason}.Wire()
	wire["root"] = ""
	wire["context_files"] = []any{}
	wire["resource_files"] = []any{}
	wire["ref_files"] = []any{}
	wire["budget"] = map[string]any{"used": 0, "limit": InjectionTokenBudget, "estimated": true, "over": false}
	wire["problems"] = []any{}
	wire["injection_text"] = ""
	wire["session_files"] = []any{}
	wire["history_budget"] = map[string]any{"used": 0, "limit": HistoryTokenBudget, "estimated": true, "over": false}
	return wire
}

// Brief is `{id, title, status}`: what `init.track` and `bound` carry.
func Brief(id, title string, status string) map[string]any {
	return map[string]any{"id": id, "title": title, "status": status}
}
