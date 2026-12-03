//go:build windows

package builtin

import (
	"errors"
	"path/filepath"
	"testing"
)

// The pick is tested with fakes rather than against this machine, because what
// is installed here is not what the test is about: each branch has to be
// reachable regardless of whether the developer has PowerShell 7.

func noFile(string) bool { return false }

func notOnPath(string) (string, error) { return "", errors.New("not found") }

func TestPowerShell7UnderProgramFilesIsPreferred(t *testing.T) {
	want := filepath.Join(`C:\Program Files`, "PowerShell", "7", "pwsh.exe")
	got := pickWindowsShell(`C:\Program Files`, func(p string) bool { return p == want },
		func(string) (string, error) { t.Fatal("PATH consulted although pwsh.exe was found"); return "", nil })
	if got.program != want || got.name != "PowerShell 7" {
		t.Errorf("got %+v, want PowerShell 7 at %s", got, want)
	}
}

// A pwsh installed elsewhere (winget, scoop, a zip) is only findable on PATH.
func TestPowerShell7OnPathIsUsedWhenProgramFilesHasNone(t *testing.T) {
	got := pickWindowsShell(`C:\Program Files`, noFile, func(name string) (string, error) {
		if name == "pwsh" {
			return `D:\tools\pwsh\pwsh.exe`, nil
		}
		return "", errors.New("not found")
	})
	if got.program != `D:\tools\pwsh\pwsh.exe` || got.name != "PowerShell 7" {
		t.Errorf("got %+v, want the pwsh found on PATH", got)
	}
}

// Without PowerShell 7 the tool must keep working exactly as before, and the
// name must say 5.1 so the model does not write `&&`.
func TestWindowsPowerShellIsTheFallback(t *testing.T) {
	got := pickWindowsShell(`C:\Program Files`, noFile, notOnPath)
	if got.program != "powershell" || got.name != "Windows PowerShell 5.1" {
		t.Errorf("got %+v, want the Windows PowerShell 5.1 fallback", got)
	}
	if got := pickWindowsShell("", noFile, notOnPath); got.program != "powershell" {
		t.Errorf("an empty ProgramFiles did not fall back: %+v", got)
	}
}

// The detection is per process: the description and every command must agree
// on one shell, and the second lookup must not probe again.
func TestTheDetectedShellIsStableAcrossCalls(t *testing.T) {
	first, second := shellArgv("exit 0")[0], shellArgv("exit 0")[0]
	if first != second || detectedShell() != detectedShell() {
		t.Errorf("the shell changed between calls: %q then %q", first, second)
	}
	if name := shellName(); name != "PowerShell 7" && name != "Windows PowerShell 5.1" {
		t.Errorf("unexpected shell name %q", name)
	}
}
