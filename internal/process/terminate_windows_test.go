//go:build windows

package process

import (
	"context"
	"os/exec"
	"testing"
	"time"
)

// A process something else already killed is not "could not stop it".
//
// This is the sequence every grep timeout used to go through: CommandContext's
// default cancel kills the child and Wait releases the handle, then
// TerminateTree arrives — taskkill exits 128 (no such pid) and Process.Kill
// answers "invalid argument". Both failing was reported as a failure on all 153
// logged timeouts, while the process had in fact exited.
func TestTerminateTreeOnAProcessAlreadyKilledIsNotAFailure(t *testing.T) {
	for i := 0; i < 3; i++ {
		ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
		cmd := exec.CommandContext(ctx, "ping", "-n", "30", "127.0.0.1")
		if err := cmd.Start(); err != nil {
			cancel()
			t.Fatal(err)
		}
		pid := cmd.Process.Pid
		done := make(chan error, 1)
		go func() { done <- cmd.Wait() }()
		<-ctx.Done()
		<-done // the default cancel has killed it and Wait has reaped it

		if err := TerminateTree(cmd); err != nil {
			t.Errorf("run %d: a process that had already exited was reported as not stopped: %v", i, err)
		}
		if pidAlive(pid) {
			t.Errorf("run %d: the process is still running", i)
		}
		cancel()
	}
}

// A live process is still killed, and reported as killed.
func TestTerminateTreeKillsALiveProcess(t *testing.T) {
	cmd := exec.Command("ping", "-n", "30", "127.0.0.1")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	pid := cmd.Process.Pid
	if !pidAlive(pid) {
		t.Fatal("the process is not running before the kill")
	}
	if err := TerminateTree(cmd); err != nil {
		t.Fatalf("killing a live process failed: %v", err)
	}
	_ = cmd.Wait()
	if pidAlive(pid) {
		t.Fatal("the process survived TerminateTree")
	}
}
