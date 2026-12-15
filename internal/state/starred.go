package state

import (
	"strings"
	"unicode"
)

// Session stars and titles.
//
// Both live in `session.metadata` for the reason archiving does (see archive.go):
// they are facts about the conversation, so they travel with the file, survive a
// different front end, and need no format of their own — a changed metadata block
// appends a fresh `meta` record and readers take the last one.
//
// A star is "I am still working on this". It exists because the session list is
// ordered by creation time and capped, so a conversation that is days old sinks and
// eventually falls off the end; the star is what keeps it findable.
//
// A title is a name the person chose. It is stored **beside** the generated
// preview, never over it: the preview is derived from the transcript and has to
// stay derivable, and clearing the title must give the original row back.
const (
	// StarredKey is where the flag lives in the session metadata.
	StarredKey = "starred"
	// StarredAtKey is when it was starred, in epoch seconds. A bare boolean can
	// never recover that, and "recently starred" is a different order from
	// "recently used".
	StarredAtKey = "starred_at"
	// TitleKey is the person's own name for the session.
	TitleKey = "title"

	// TitleMaxRunes caps a title. It is a row's headline, drawn on one line, so a
	// paragraph in it is a mistake the list cannot display anyway.
	TitleMaxRunes = 80
)

// IsStarred reads the flag out of a metadata block.
//
// Anything other than a true boolean reads as false, for the same reason
// `IsArchived` does: an older file has no such key, and a malformed value must not
// make a session unopenable.
func IsStarred(metadata map[string]any) bool {
	if metadata == nil {
		return false
	}
	value, _ := metadata[StarredKey].(bool)
	return value
}

// SetStarred writes the flag into a metadata block, or removes it.
//
// Removing is not the same as writing false: "not starred" is the default, so
// un-starring deletes the key and its timestamp instead of leaving a `false` that
// every once-starred file would carry forever. It does not touch the disk.
//
// Starring an already-starred session keeps the original timestamp. The message is
// an absolute state and a front end may resend it, and a resend that moved
// `starred_at` would append a fresh `meta` record to the file for no change at all.
func SetStarred(metadata map[string]any, starred bool, now float64) {
	if metadata == nil {
		return
	}
	if !starred {
		delete(metadata, StarredKey)
		delete(metadata, StarredAtKey)
		return
	}
	if IsStarred(metadata) {
		if _, stamped := metadata[StarredAtKey]; stamped {
			return
		}
	}
	metadata[StarredKey] = true
	metadata[StarredAtKey] = now
}

// TitleOf reads the person's name for the session, or "" when there is none.
func TitleOf(metadata map[string]any) string {
	if metadata == nil {
		return ""
	}
	value, _ := metadata[TitleKey].(string)
	return value
}

// NormalizeTitle is the one place that decides what a stored title looks like.
//
// It folds every whitespace run to one space, drops control characters, trims, and
// cuts at TitleMaxRunes **runes** — a Chinese character must not cost three Latin
// ones. The cut is a plain truncation without an ellipsis: this is the name the
// person typed, and an added mark would be text they never wrote.
func NormalizeTitle(raw string) string {
	cleaned := strings.Map(func(r rune) rune {
		if unicode.IsControl(r) && !unicode.IsSpace(r) {
			return -1
		}
		return r
	}, raw)
	cleaned = foldSpace(cleaned)
	runes := []rune(cleaned)
	if len(runes) > TitleMaxRunes {
		cleaned = strings.TrimSpace(string(runes[:TitleMaxRunes]))
	}
	return cleaned
}

// ForkTitleSuffix marks a fork's inherited title.
const ForkTitleSuffix = "（fork）"

// ForkTitle is the title a fork of a session named `title` starts with, or ""
// when the source has none (the fork then reads as the generated preview).
//
// The source's name is shortened, never the suffix: a cap applied after the
// suffix was added would cut it off and leave two rows with the same name, which
// is the confusion the suffix exists to prevent. Forking a fork does not stack
// suffixes — "x（fork）（fork）" says nothing the first one did not.
func ForkTitle(title string) string {
	base := NormalizeTitle(title)
	if base == "" {
		return ""
	}
	base = strings.TrimSpace(strings.TrimSuffix(base, ForkTitleSuffix))
	if base == "" {
		return ""
	}
	room := TitleMaxRunes - len([]rune(ForkTitleSuffix))
	if runes := []rune(base); len(runes) > room {
		base = strings.TrimSpace(string(runes[:room]))
	}
	return base + ForkTitleSuffix
}

// SetTitle writes a normalised title into a metadata block, or removes the key
// when nothing is left. Clearing is the way back to the generated preview, so an
// empty title is deleted rather than stored as "". It does not touch the disk.
func SetTitle(metadata map[string]any, title string) {
	if metadata == nil {
		return
	}
	title = NormalizeTitle(title)
	if title == "" {
		delete(metadata, TitleKey)
		return
	}
	metadata[TitleKey] = title
}
