//go:build !windows

package shared

import (
	"os/exec"
	"syscall"
)

func TerminatePid(pid int) error { return syscall.Kill(pid, syscall.SIGTERM) }

// HideWindow is a no-op on non-Windows platforms.
func HideWindow(cmd *exec.Cmd) {}

func detachProcess(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
}
