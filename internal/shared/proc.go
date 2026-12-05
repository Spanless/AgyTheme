package shared

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"time"
)

type CmdResult struct {
	Stdout string
	Status int
}

func RunCmd(timeout time.Duration, name string, args ...string) CmdResult {
	if timeout <= 0 {
		timeout = 30 * time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, name, args...)
	HideWindow(cmd)
	var out bytes.Buffer
	cmd.Stdout = &out
	err := cmd.Run()
	status := 0
	if err != nil {
		status = -1
		if ee, ok := err.(*exec.ExitError); ok && ctx.Err() == nil {
			status = ee.ExitCode()
		}
	}
	return CmdResult{Stdout: out.String(), Status: status}
}

func SpawnDetachedHidden(exe string, args ...string) (int, error) {
	cmd := exec.Command(exe, args...)
	detachProcess(cmd)
	HideWindow(cmd)
	if err := cmd.Start(); err != nil {
		return 0, err
	}
	pid := cmd.Process.Pid
	_ = cmd.Process.Release()
	return pid, nil
}

func SelfExecutable() string {
	p, err := os.Executable()
	if err != nil {
		return os.Args[0]
	}
	return p
}
