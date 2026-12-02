// Package builtin holds the agent's standard tools: the ones that ship with the
// runtime rather than coming from an MCP server. Each file is one tool (group); a
// tool that needs a workspace gets it injected, mirroring how FileSystem(workspace)
// works in the Python original.
package builtin

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/Lanxiaoxi/tudouni-aigo/internal/content"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/security"
	"github.com/Lanxiaoxi/tudouni-aigo/internal/tools"
)

// Two memory ceilings for read_file, both chosen from measured history rather
// than from where the disk gets slow (an 8MB read takes ~15ms — speed was
// never the problem; it is what a read does to memory and to the context).
//
// maxWholeReadBytes: the size a whole-file read may hold. The answer becomes
// an artifact at full level, which has to fit inside a model window; 16MB is
// about a million characters, so only a 1M-window model can actually consume
// a read this big, and everything smaller stays exactly as it was. Measured:
// a 60MB whole read allocates ~360MB of heap for the bytes plus the string
// copy.
const maxWholeReadBytes = 16 * 1024 * 1024

// maxRangeBytes: the largest single interval a ranged read may return. Real
// ranged reads top out around 130KB in the measured history, so this is a
// fuse, not a fitting parameter: it keeps "start_line=1 on a 100MB
// single-line file" — where the whole file IS the requested line — at a few
// MB of memory instead of the file's size.
const maxRangeBytes = 5 * 1024 * 1024

// maxOutlineBytes: the largest file a skeleton is built for.
//
// The extractor walks the text a line at a time and never keeps it past the
// call, but it does need the whole string, so it cannot share maxWholeReadBytes
// without inheriting that ceiling's problem: a generated 100MB file is exactly
// where a skeleton is most valuable and a whole read is impossible. 64MB covers
// every real source file with room to spare; past it the honest answer is the
// same one the whole-read ceiling gives.
const maxOutlineBytes = 64 * 1024 * 1024

// NewFileTools builds the four file-system tools, all bound to the same workspace.
//
// read_file / list_files are parallel-safe (read-only, no shared state); write_file
// and edit_file are not, because two concurrent writes can silently overwrite each
// other (the classic lost-update), and both would report success.
func NewFileTools(workspace *tools.Workspace) []tools.Tool {
	properties := map[string]any{
		"path": tools.StringSchema("文件路径", tools.MinLength(1)),
		// No Default on either bound. A default would be applied by the
		// validator, so the handler could no longer tell "the model asked
		// for the whole file" from "the model asked for 1..end" — and
		// those two must stay different, because only the second gets a
		// header. Absent is the whole-file case; present is a range.
		"start_line": tools.IntSchema(
			"从第几行开始（1 起，含这一行）。不传表示从第 1 行开始",
			tools.Minimum(1)),
		"end_line": tools.IntSchema(
			"读到第几行（1 起，含这一行）。不传表示读到文件末尾",
			tools.Minimum(1)),
	}
	description := "读取指定文件的内容（按 UTF-8 解码）。不传 start_line / end_line 就是整个文件；传了就只返回那一段" +
		"（行号从 1 开始，含首含尾，越界会夹到文件边界并说明）。文件不存在、路径指向目录、或超出工作区都会报错。\n" +
		"看大文件时给区间：grep 已经把行号给了你，只读那一段比整读省得多，也省得绕到 shell 去。" +
		"只要末尾几行（日志、测试输出）就传 tail_lines，不用先知道文件有多长。\n" +
		outlineGuidance()
	// No Default on outline: absent has to stay distinguishable from false, for the
	// same reason the bounds have none. And outline=true is mutually exclusive with
	// the bounds — see readFile.
	properties["outline"] = tools.BoolSchema(outlineParameterDescription())
	// Logs, test output and append-only files are read from the end: in the
	// logged sessions 104 shell calls inside the workspace used Get-Content
	// -Tail / head / -TotalCount for exactly this, because read_file could not
	// say "the last N lines" without knowing the file's length first.
	properties["tail_lines"] = tools.IntSchema(
		"只读文件最后这么多行（日志、测试输出这类从末尾看的文件）。返回带行号的区间头，和 start_line 读法一样。"+
			"与 start_line / end_line、outline 互斥",
		tools.Minimum(1))
	return []tools.Tool{
		{
			Name: "read_file",
			// The range parameters have to be documented where the model reads
			// them, because the choice they enable — read the interval, not the
			// file — is the one it has to make before calling.
			Description: description,
			Risk:        security.RiskLow,
			Schema:      tools.ObjectSchema(properties, "path"),
			Handler: func(ctx context.Context, args map[string]any) (tools.Result, error) {
				return readFile(workspace, args)
			},
			ParallelSafe: true,
		},
		{
			Name:        "write_file",
			Description: "把内容写入指定文件。整个文件会被替换 —— 不是追加，也不是局部修改；缺失的父目录会自动创建。所以要改动一个已存在的文件，必须先 read_file 读出原文，再基于真实内容写出完整的新文本：凭记忆或凭猜测写会丢数据。只改其中一小段（尤其是文件很长时）应该用 edit_file，不必把整篇正文背出来写回去。",
			Risk:        security.RiskMedium,
			Schema: tools.ObjectSchema(map[string]any{
				"path":    tools.StringSchema("文件路径", tools.MinLength(1)),
				"content": tools.StringSchema("文件内容"),
			}, "path", "content"),
			Handler: func(ctx context.Context, args map[string]any) (tools.Result, error) {
				return writeFile(workspace, args)
			},
		},
		{
			Name: "edit_file",
			// The description is the model's only guide to choosing edit_file over
			// write_file, so it carries the "why edit, not overwrite" explanation.
			Description: `把文件里的一段原文替换成新内容，是修改已有文件的首选方式 —— 文件其余部分不经你的手，所以不会因为把没动过的内容背错而丢数据。
old_string 必须和文件里的原文**逐字符一致**（含缩进和换行），因此通常要先 read_file 看清原文；凭记忆拼出来的片段会在匹配失败时被打回。
old_string 在文件里出现多次时，默认拒绝执行并要你把它改得唯一，除非显式设 replace_all=true。文件不存在、或不是 UTF-8 文本，都改不了（新建文件用 write_file）。`,
			Risk: security.RiskMedium,
			Schema: tools.ObjectSchema(map[string]any{
				"path": tools.StringSchema("要修改的文件路径", tools.MinLength(1)),
				"old_string": tools.StringSchema(
					"要被替换掉的原文片段，必须和文件里的内容逐字符一致（含缩进和换行）",
					tools.MinLength(1),
				),
				"new_string": tools.StringSchema("替换成的新内容；传空串表示删除这段"),
				"replace_all": tools.BoolSchema(
					"old_string 在文件里出现多次时：true 表示全部替换，false（默认）会拒绝执行并要求把 old_string 改得更长、更唯一",
					tools.Default(false),
				),
			}, "path", "old_string"),
			Handler: func(ctx context.Context, args map[string]any) (tools.Result, error) {
				return editFile(workspace, args)
			},
		},
		{
			Name:        "list_files",
			Description: "列出目录下的条目名字。只列一层、不递归；要摸清目录结构就逐层调用。" +
				"默认只返回名字；传 details=true 时每行附上类型（目录名以 / 结尾）、大小和修改时间，" +
				"想知道哪个文件大、哪个刚改过就用它，不用绕到 shell。目录不存在或路径不是目录会报错。",
			Risk: security.RiskLow,
			Schema: tools.ObjectSchema(map[string]any{
				"path": tools.StringSchema("目录路径（相对于工作区），默认为工作区根目录", tools.MinLength(1), tools.Default(".")),
				// In the logged sessions 68 shell calls inside the workspace ran
				// Get-ChildItem only to see Length / LastWriteTime.
				"details": tools.BoolSchema("true 表示每行附上类型、大小、修改时间；默认 false 只列名字", tools.Default(false)),
			}),
			Handler: func(ctx context.Context, args map[string]any) (tools.Result, error) {
				return listFiles(workspace, args)
			},
			ParallelSafe: true,
		},
	}
}

// readFile resolves inside the workspace and reports failures as text the model
// can read, never as a panic. An escape is surfaced as a structured message so the
// model can see "this is a permission error", not just a failure.
//
// Two forms, and the difference between them is load-bearing:
//
//   - **no bounds: the whole file, byte for byte.** Nothing is added. Every
//     session written before the bounds existed read files this way, and a
//     full-level render has to stay identical to what the tool returned — a header
//     here would change the payload of every read in every session.
//   - **bounds given: that interval, with a header saying which one it is.** The
//     header is not decoration: a model that reads half a file and believes it read
//     all of it is the one silent failure this whole layer is built to avoid.
func readFile(workspace *tools.Workspace, args map[string]any) (tools.Result, error) {
	path, _ := args["path"].(string)
	target, err := workspace.SafePath(path)
	if err != nil {
		msg := fmt.Sprintf(`{"ok": false, "error_type": "PermissionError", "message": %q}`, err.Error())
		return tools.TextResult(msg), nil
	}
	info, statErr := os.Stat(target)
	if statErr != nil {
		if os.IsNotExist(statErr) {
			return tools.TextResult("文件不存在：" + path), nil
		}
		return tools.TextResult("无法读取：" + path + "（" + statErr.Error() + "）"), nil
	}
	if info.IsDir() {
		return tools.TextResult("不是文件：" + path + "（要列目录里的东西用 list_files）"), nil
	}

	// The branch is on the size measured before anything is read:
	//
	//   - within maxWholeReadBytes: read whole, exactly as before — both the
	//     whole-file and the ranged form are byte-identical to the old path.
	//   - over it, no bounds: refuse, and point at the only path that works:
	//     grep the file, then read the interval.
	//   - over it, with bounds: stream. Memory holds the interval and a line
	//     counter, never the file.
	//
	// outline is checked before the ceiling because it is the one request whose
	// answer is *smaller* than the file by construction: a skeleton of a 100MB
	// generated file is a few KB, and without this ordering that file would be
	// told to grep and pick intervals, which is exactly what the skeleton exists
	// to avoid. The extractor still needs the text in memory, so the ceiling
	// that applies to it is its own, and it is stated rather than silent.
	if wantsOutline(args) {
		if info.Size() > maxOutlineBytes {
			return tools.TextResult(fmt.Sprintf(
				"文件太大："+path+"（%s），超过生成骨架的上限 %s。\n"+
					"先用 grep 定位要看的行，再带 start_line / end_line 只读那一段。",
				content.HumanSize(int(info.Size())), content.HumanSize(maxOutlineBytes))), nil
		}
		if _, tail := args["tail_lines"]; tail {
			return tools.TextResult("outline 和 tail_lines 不能同时用：" +
				"要骨架就只传 outline=true，要末尾几行就只传 tail_lines。这次没有返回内容。"), nil
		}
		if hasBounds(args) {
			return tools.TextResult("outline 和 start_line / end_line 不能同时用：" +
				"要骨架就只传 outline=true，要读某一段就只传区间。这次没有返回内容。"), nil
		}
		raw, readErr := os.ReadFile(target)
		if readErr != nil {
			return tools.TextResult("无法读取：" + path + "（" + readErr.Error() + "）"), nil
		}
		if !utf8.Valid(raw) {
			return tools.TextResult("不是 UTF-8 文本，读不了：" + path + nonTextHint(path)), nil
		}
		return readOutline(path, string(raw)), nil
	}

	if tail, ok := args["tail_lines"].(int); ok {
		if hasBounds(args) {
			return tools.TextResult("tail_lines 和 start_line / end_line 不能同时用：" +
				"要末尾几行就只传 tail_lines，要某一段就只传区间。这次没有返回内容。"), nil
		}
		// The tail is turned into an ordinary interval once the line count is
		// known, so it gets the same header, clamping and audit as a range read.
		total, countErr := countFileLines(target)
		if countErr != nil {
			return tools.TextResult("无法读取：" + path + "（" + countErr.Error() + "）"), nil
		}
		start := total - tail + 1
		if start < 1 {
			start = 1
		}
		args = map[string]any{"path": path, "start_line": start}
	}

	if info.Size() > maxWholeReadBytes {
		if !hasBounds(args) {
			return tools.TextResult(fmt.Sprintf(
				"文件太大："+path+"（%s），超过整读上限 %s。\n"+
					"先用 grep 定位要看的行，再带 start_line / end_line 只读那一段。",
				content.HumanSize(int(info.Size())), content.HumanSize(maxWholeReadBytes))), nil
		}
		return scanRange(target, path, args)
	}

	raw, readErr := os.ReadFile(target)
	if readErr != nil {
		return tools.TextResult("无法读取：" + path + "（" + readErr.Error() + "）"), nil
	}
	if !utf8.Valid(raw) {
		// The pointer to read_document is added only when that tool is registered on this
		// machine (see nonTextHint): naming a tool the model cannot call is worse than silence.
		return tools.TextResult("不是 UTF-8 文本，读不了：" + path + nonTextHint(path)), nil
	}

	text := string(raw)
	if !hasBounds(args) {
		// The text stays the file's own bytes; the line count goes on the audit
		// only. Without it a whole read logged its size in characters and nothing
		// else, so "how many whole reads were of big files" had to be guessed
		// from chars.
		return tools.Result{
			Text:  text,
			Audit: map[string]any{"total_lines": countLinesKeepingEnds(text)},
		}, nil
	}
	return readRange(path, text, args), nil
}

// scanRange reads one line interval out of a file too big to hold, without
// ever holding more than the interval plus a counter.
//
// One sequential pass does what a whole read used to do: it counts every
// line (so the header can say the file's true length, the way readRange does)
// and collects lines [start, end], stopping collection as soon as the
// interval is complete.
//
// The pass is block-based on purpose. `bufio.Reader`'s byte-at-a-time API
// allocates on every call, and a single-line file — the shape this ceiling
// exists for, 100MB with no '\n' — turns that into hundreds of megabytes of
// allocations. `Read` + `bytes.IndexByte` keeps memory flat for any input.
//
// Line semantics are readRange's, not reinvented: the same "\n"-only split
// with each line keeping its own terminator, so a CRLF file's numbering
// agrees with grep's and the bytes returned are joinable back into the file.
// The collected bytes are the only part checked for UTF-8 — that is all the
// model will ever see — and the cap maxRangeBytes trips before the interval
// is returned: without it, start_line=1 on a 100MB single-line file would
// hand back 100MB.
func scanRange(target, path string, args map[string]any) (tools.Result, error) {
	start, end := int64(1), int64(1<<62) // unbounded end means "to the file's end"
	if value, ok := args["start_line"].(int); ok {
		start = int64(value)
	}
	if value, ok := args["end_line"].(int); ok {
		end = int64(value)
	}

	f, openErr := os.Open(target)
	if openErr != nil {
		return tools.TextResult("无法读取：" + path + "（" + openErr.Error() + "）"), nil
	}
	defer f.Close()

	var collected []byte
	var total int64
	overCap := false
	sawAny := false
	endedWithBreak := true
	buf := make([]byte, 256*1024)

	// Keeps the pass's memory flat: once the interval has grown past
	// maxRangeBytes nothing more is collected, because the answer is a
	// refusal either way — a 100MB single line stays at ~5MB of memory.
	collect := func(fragment []byte) {
		if overCap {
			return
		}
		collected = append(collected, fragment...)
		if int64(len(collected)) > maxRangeBytes {
			overCap = true
		}
	}

	for {
		n, readErr := f.Read(buf)
		if n > 0 {
			sawAny = true
			rest := buf[:n]
			for len(rest) > 0 {
				at := bytes.IndexByte(rest, '\n')
				if at < 0 {
					// No break in this block: the in-progress line, number
					// total+1, continues into it.
					if total+1 >= start && total+1 <= end {
						collect(rest)
					}
					break
				}
				if total+1 >= start && total+1 <= end {
					collect(rest[:at+1]) // the break stays with its line
				}
				total++
				rest = rest[at+1:]
			}
			// The count runs to the end of the file, not to the interval: the
			// header promises "共 N 行", and the same pass reads those bytes
			// for no allocation. Collection has already stopped once the
			// interval is complete.
			endedWithBreak = len(rest) == 0
		}
		if readErr != nil {
			break
		}
	}
	// A file with no trailing newline: the unterminated tail is still a line,
	// and readRange's splitter counts it, so the totals must agree.
	if sawAny && !endedWithBreak {
		total++
	}

	if total == 0 {
		return tools.Result{
			Text:  "文件是空的：" + path + "（0 行）",
			Audit: map[string]any{"total_lines": 0},
		}, nil
	}
	if start > total {
		return tools.Result{
			Text: fmt.Sprintf("%s 只有 %d 行，从第 %d 行开始读不到内容 —— 这次没有返回任何行。"+
				"想要末尾几行就把 start_line 调小。", path, total, start),
			Audit: map[string]any{"total_lines": total},
		}, nil
	}
	if end > total {
		end = total
	}
	if end < start {
		return tools.Result{
			Text: fmt.Sprintf("%s 的第 %d-%d 行没有内容（文件共 %d 行）：end_line 不能小于 start_line。",
				path, start, end, total),
			Audit: map[string]any{"total_lines": total},
		}, nil
	}
	if overCap {
		return tools.Result{
			Text: fmt.Sprintf("%s 的第 %d-%d 行太大（超过区间上限 %s），这次没有返回内容。把区间缩小再读。",
				path, start, end, content.HumanSize(maxRangeBytes)),
			Audit: map[string]any{"total_lines": total},
		}, nil
	}
	text := string(collected)
	if !utf8.Valid(collected) {
		return tools.Result{
			Text:  fmt.Sprintf("%s 的第 %d-%d 行不是 UTF-8 文本，读不了。", path, start, end),
			Audit: map[string]any{"total_lines": total},
		}, nil
	}
	head := fmt.Sprintf("[%s：第 %d-%d 行（共 %d 行）]", path, start, end, total)
	return tools.Result{
		Text: head + "\n" + text,
		Audit: map[string]any{
			"start_line":  int(start),
			"end_line":    int(end),
			"total_lines": int(total),
		},
	}, nil
}

// hasBounds reports whether either bound was supplied.
//
// The schema gives neither bound a default, and that is deliberate: a default would
// be filled in by the validator, so the handler could no longer tell "the model asked
// for the whole file" from "the model asked for 1..the end". Only the second form
// gets a header, and only the first is byte-identical to what a session written
// before these parameters existed would have got. Absent is the whole-file case.
func hasBounds(args map[string]any) bool {
	_, fromStart := args["start_line"]
	_, toEnd := args["end_line"]
	return fromStart || toEnd
}

// readRange returns one 1-based, inclusive line interval.
//
// The numbering is the one grep prints and the one the range level renders with, so a
// line number the model read in a search result can be used here without arithmetic.
//
// Out-of-range bounds are **clamped and explained, not refused**, matching
// ArtifactStore.Read: "line number out of range" tells the model nothing it can act
// on, while saying which lines it actually got does. The one case that cannot be
// clamped into sense is a start past the end of the file, and that is answered with
// the file's real length rather than with an empty body that looks like an empty file.
func readRange(path, text string, args map[string]any) tools.Result {
	lines := splitLinesKeepingEnds(text)
	total := len(lines)

	start := 1
	if value, ok := args["start_line"].(int); ok {
		start = value
	}
	end := total
	if value, ok := args["end_line"].(int); ok {
		end = value
	}

	if total == 0 {
		return tools.Result{
			Text:  "文件是空的：" + path + "（0 行）",
			Audit: map[string]any{"total_lines": 0},
		}
	}
	if start > total {
		return tools.Result{
			Text: fmt.Sprintf("%s 只有 %d 行，从第 %d 行开始读不到内容 —— 这次没有返回任何行。"+
				"想要末尾几行就把 start_line 调小。", path, total, start),
			Audit: map[string]any{"total_lines": total},
		}
	}
	if end > total {
		end = total
	}
	if end < start {
		return tools.Result{
			Text: fmt.Sprintf("%s 的第 %d-%d 行没有内容（文件共 %d 行）：end_line 不能小于 start_line。",
				path, start, end, total),
			Audit: map[string]any{"total_lines": total},
		}
	}

	// The header carries the interval **and** the total, so "there is more" is
	// visible in the text the model actually reads. The interval is in the file's own
	// numbering; a body that stopped at the file's end still says so.
	head := fmt.Sprintf("[%s：第 %d-%d 行（共 %d 行）]", path, start, end, total)
	return tools.Result{
		Text: head + "\n" + strings.Join(lines[start-1:end], ""),
		// The audit is how the interval reaches the Artifact's metadata: the agent
		// copies a tool's audit fields into it. Two reads of one file then stay
		// distinguishable after the fact, which the reference line in history cannot
		// do — it names the size and the tool, and nothing about which part.
		Audit: map[string]any{
			"start_line":  start,
			"end_line":    end,
			"total_lines": total,
		},
	}
}

// splitLinesKeepingEnds splits on "\n" and keeps every line's own terminator, so
// joining a run of them back together reproduces the original bytes exactly. That is
// what lets a CRLF file's slice still be edited: the excerpt the model copies out
// of carries the same ending the file uses.
//
// Splitting on "\n" alone is also what makes the numbering agree with grep's: a CRLF
// file's "\r" stays inside the line it belongs to instead of becoming a line of its
// own. The trailing empty element a final newline produces is dropped, because that
// newline *terminates* the last line rather than starting an empty one — counting it
// would make the total one too high and put every line number the model quotes back
// one out. Same rule as the context store's own splitter, so "line 900" means one
// thing whether it is a tool argument or a rendered interval.
func splitLinesKeepingEnds(text string) []string {
	if text == "" {
		return nil
	}
	var lines []string
	start := 0
	for index := 0; index < len(text); index++ {
		if text[index] == '\n' {
			lines = append(lines, text[start:index+1])
			start = index + 1
		}
	}
	if start < len(text) {
		lines = append(lines, text[start:])
	}
	return lines
}

// countFileLines counts lines the way splitLinesKeepingEnds does, streaming,
// so a tail read of a file over the whole-read ceiling holds no more than one
// block in memory.
func countFileLines(target string) (int, error) {
	f, err := os.Open(target)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	buf := make([]byte, 256*1024)
	total, sawAny, endedWithBreak := 0, false, true
	for {
		n, readErr := f.Read(buf)
		if n > 0 {
			sawAny = true
			total += bytes.Count(buf[:n], []byte{'\n'})
			endedWithBreak = buf[n-1] == '\n'
		}
		if readErr != nil {
			break
		}
	}
	if sawAny && !endedWithBreak {
		total++
	}
	return total, nil
}

// countLinesKeepingEnds is len(splitLinesKeepingEnds(text)) without building
// the slice, so a whole read's count agrees with the one a ranged read reports.
func countLinesKeepingEnds(text string) int {
	if text == "" {
		return 0
	}
	count := strings.Count(text, "\n")
	if !strings.HasSuffix(text, "\n") {
		count++
	}
	return count
}

// writeFile delegates to the workspace, which enforces both the boundary and the
// control plane. A refused write is reported as text, not as a thrown error, so the
// model sees why and can pick another path.
func writeFile(workspace *tools.Workspace, args map[string]any) (tools.Result, error) {
	path, _ := args["path"].(string)
	content, _ := args["content"].(string)
	result, err := workspace.WriteFile(path, content)
	if err != nil {
		return tools.TextResult(writeFileError(path, err.Error())), nil
	}
	return tools.TextResult(result), nil
}

func writeFileError(path, msg string) string {
	switch {
	case strings.Contains(msg, "control plane"):
		return "控制面路径不可写：被拒绝（" + path + " 这块只有人和程序自己能写）"
	case strings.Contains(msg, "Path escapes workspace"):
		return "路径越界：被拒绝（" + path + " 超出工作区）"
	default:
		return "无法写入：" + path + "（" + msg + "）"
	}
}

// editFile is the file modifier. Expected failures (not found, is a dir, not UTF-8,
// no match, ambiguous match) are text results the model can act on. Only the boundary
// and the control plane are returned as real errors, because those are not something
// the model can route around with better arguments.
func editFile(workspace *tools.Workspace, args map[string]any) (tools.Result, error) {
	path, _ := args["path"].(string)
	oldString, _ := args["old_string"].(string)
	newString, _ := args["new_string"].(string)
	replaceAll, _ := args["replace_all"].(bool)

	target, err := workspace.WritablePath(path)
	if err != nil {
		// The model cannot fix an out-of-bounds or control-plane path by editing
		// the arguments, so this is a genuine error rather than a friendly refusal.
		return tools.Result{}, err
	}
	info, statErr := os.Stat(target)
	if statErr != nil {
		if os.IsNotExist(statErr) {
			return tools.TextResult("文件不存在：" + path + "（edit_file 只改已存在的文件；新建用 write_file）"), nil
		}
		return tools.TextResult("无法读取：" + path + "（" + statErr.Error() + "）"), nil
	}
	if info.IsDir() {
		return tools.TextResult("不是文件：" + path + "（要列目录里的东西用 list_files）"), nil
	}
	// The same ceiling as read_file's whole read: an edit must hold the file's
	// full text to do its replace, and there is no streamed form of "modify".
	// The refusal says so — the model cannot fix a size by choosing better
	// arguments, but it can tell the user.
	if info.Size() > maxWholeReadBytes {
		return tools.TextResult(fmt.Sprintf(
			"文件太大："+path+"（%s），超过编辑上限 %s。edit_file 需要持有全文，改不了这么大的文件；请用户拆小或用别的工具处理。",
			content.HumanSize(int(info.Size())), content.HumanSize(maxWholeReadBytes))), nil
	}
	raw, readErr := os.ReadFile(target)
	if readErr != nil {
		return tools.TextResult("无法读取：" + path + "（" + readErr.Error() + "）"), nil
	}
	if !utf8.Valid(raw) {
		return tools.TextResult("不是 UTF-8 文本，改不了：" + path), nil
	}

	// Read bytes verbatim so line endings are untouched. The model's old_string
	// comes from read_file, which normalised to "\n"; align both fragments to the
	// file's own convention before comparing. This way an LF fragment edits a CRLF
	// file and the rest of the bytes stay exactly as they were.
	original := string(raw)
	newline := "\n"
	if strings.Contains(original, "\r\n") {
		newline = "\r\n"
	}
	old := alignNewline(oldString, newline)
	new := alignNewline(newString, newline)

	if old == new {
		return tools.TextResult(path + " 没有变化：old_string 和 new_string 是同一段内容"), nil
	}

	occurrences := strings.Count(original, old)
	if occurrences == 0 {
		return tools.TextResult("在 " + path + " 里找不到 old_string，文件没有被改动。\n" +
			"先 read_file 读一遍原文 —— 缩进和换行必须逐字符一致，凭记忆拼出来的片段通常就差在这里。"), nil
	}
	if occurrences > 1 && !replaceAll {
		return tools.TextResult("old_string 在 " + path + " 里出现了 " + strconv.Itoa(occurrences) +
			" 次，无法确定改哪一处，文件没有被改动。\n" +
			"想只改一处：把 old_string 前后多带几行，让它唯一。想全部改：设 replace_all=true。"), nil
	}

	var replaced string
	if replaceAll {
		replaced = strings.ReplaceAll(original, old, new)
	} else {
		// Go's string -> []byte write does no newline translation, so the remaining
		// bytes are written back exactly as read.
		replaced = strings.Replace(original, old, new, 1)
	}
	if writeErr := os.WriteFile(target, []byte(replaced), 0o644); writeErr != nil {
		return tools.TextResult("无法写入：" + path + "（" + writeErr.Error() + "）"), nil
	}

	if replaceAll {
		return tools.TextResult("已替换全部 " + strconv.Itoa(occurrences) + " 处"), nil
	}
	return tools.TextResult("已替换 " + path + " 里 1 处"), nil
}

// alignNewline folds "\r\n" to "\n" and then expands "\n" to the file's own ending.
// This is what lets an LF fragment match inside a CRLF file.
func alignNewline(fragment, newline string) string {
	fragment = strings.ReplaceAll(fragment, "\r\n", "\n")
	if newline == "\n" {
		return fragment
	}
	return strings.ReplaceAll(fragment, "\n", newline)
}

// listFiles lists one directory level, one name per line.
func listFiles(workspace *tools.Workspace, args map[string]any) (tools.Result, error) {
	path, _ := args["path"].(string)
	if path == "" {
		path = "."
	}
	if details, _ := args["details"].(bool); details {
		return listFilesDetailed(workspace, path)
	}
	names, err := workspace.ListDir(path)
	if err != nil {
		return tools.TextResult(listFilesError(path, err.Error())), nil
	}
	if len(names) == 0 {
		return tools.TextResult("（空目录）"), nil
	}
	return tools.TextResult(strings.Join(names, "\n")), nil
}

// listFilesDetailed is the details=true form: one entry per line as
// "name<TAB>size<TAB>modified", directories marked by a trailing "/" and no
// size. The plain form stays names only, byte for byte, so existing sessions
// and the cheap default call are unchanged.
func listFilesDetailed(workspace *tools.Workspace, path string) (tools.Result, error) {
	entries, err := workspace.ListDirEntries(path)
	if err != nil {
		return tools.TextResult(listFilesError(path, err.Error())), nil
	}
	if len(entries) == 0 {
		return tools.TextResult("（空目录）"), nil
	}
	lines := make([]string, 0, len(entries))
	for _, entry := range entries {
		name := entry.Name()
		info, infoErr := entry.Info()
		if infoErr != nil {
			// Vanished between the listing and the stat: the name is still a fact.
			lines = append(lines, name+"\t?\t?")
			continue
		}
		modified := info.ModTime().Format("2006-01-02 15:04")
		if entry.IsDir() {
			lines = append(lines, name+"/\t-\t"+modified)
			continue
		}
		lines = append(lines, name+"\t"+content.HumanSize(int(info.Size()))+"\t"+modified)
	}
	return tools.TextResult(strings.Join(lines, "\n")), nil
}

func listFilesError(path, msg string) string {
	if strings.Contains(msg, "Directory not found") {
		return "目录不存在：" + path
	}
	return "不是目录：" + path + "（列目录要传目录路径）"
}
