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
	}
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
	problems := make([]any, 0, len(i.Problems))
	for _, item := range i.Problems {
		problems = append(problems, map[string]any{
			"path": item.Path, "code": item.Code, "message": item.Message,
		})
	}
	wire["root"] = i.Root
	wire["context_files"] = contextFiles
	wire["resource_files"] = resourceFiles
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
	wire["budget"] = map[string]any{"used": 0, "limit": InjectionTokenBudget, "estimated": true, "over": false}
	wire["problems"] = []any{}
	wire["injection_text"] = ""
	return wire
}

// Brief is `{id, title, status}`: what `init.track` and `bound` carry.
func Brief(id, title string, status string) map[string]any {
	return map[string]any{"id": id, "title": title, "status": status}
}
