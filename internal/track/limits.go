package track

// Ceilings on what one Track may push into a request.
//
// They live in one file, with plain decimal literals, because the desktop mirrors
// them and a test there reads this file to keep the two equal: rename one or
// change a number and that test fails loudly, which is the point. Do not compute
// these from each other.
//
// **None of them truncates.** A Track whose `context/` is over any ceiling gets
// no body injected for that request at all (see Injector.Resolve): a silently cut
// file may be exactly the one that mattered, and the model has no way to tell a
// cut Track from a whole one.
const (
	// MaxContextFiles is how many text files `context/` may hold.
	MaxContextFiles = 64
	// MaxContextFileBytes is the size of one injected file (256 KiB).
	MaxContextFileBytes = 262144
	// MaxContextBytes is the total size of the injected files (512 KiB).
	MaxContextBytes = 524288
	// MaxListedFiles is how many entries of `files/` the manifest may list. The
	// manifest is part of the injection, so an unbounded folder would be an
	// unbounded per-request cost.
	MaxListedFiles = 200
	// MaxRefFiles is how many workspace files refs.json may reference. They
	// are listed in the manifest like files/, so they are bounded like it.
	MaxRefFiles = 100
	// InjectionTokenBudget is the whole Track section, in estimated tokens
	// (internal/context.EstimateTokens, which errs high on purpose).
	InjectionTokenBudget = 16000

	// MaxTitleRunes bounds a Track title. It is quoted in every request of every
	// member session, so it has to be short enough to be a name.
	MaxTitleRunes = 80

	// HistoryTokenBudget is the session-history section (the third part), in
	// estimated tokens, counted apart from InjectionTokenBudget. The estimator
	// counts one CJK character as one token (real tokenizers are nearer 0.6), so
	// 8000 held only six or seven Chinese summaries; 16000 matches the first two
	// parts' budget and keeps a busy Track's recent sessions whole.
	HistoryTokenBudget = 16000
	// MaxListedSessions is how many member sessions the history directory lists.
	MaxListedSessions = 50
	// MaxSessionSummaryBytes is the size of one handoff summary file (32 KiB).
	// A bigger one keeps its directory line and loses its body.
	MaxSessionSummaryBytes = 32768
	// MaxSessionFiles is how many files of `sessions/` are looked at.
	MaxSessionFiles = 200
	// SummaryTargetRunes is the length the handoff prompt asks for. The runtime
	// does not cut what comes back.
	SummaryTargetRunes = 800
)

const (
	// walkCeiling bounds how many files one directory walk collects. It is far
	// above every limit above (a folder this large is already over MaxListedFiles
	// or MaxContextFiles), so it only matters for keeping a pathological folder
	// from turning a list request into a crawl.
	walkCeiling = 10000
	// sniffBytes is how much of an oversized file is read to tell binary from text.
	sniffBytes = 8192
	// racyWindowMs: a file touched this recently is never served from the render
	// cache. Size and mtime cannot tell two writes within one filesystem timestamp
	// tick apart (FAT keeps 2 s), and a cache that keeps serving the old text of a
	// file somebody is editing right now is the failure this window exists for.
	racyWindowMs = 2500
)
