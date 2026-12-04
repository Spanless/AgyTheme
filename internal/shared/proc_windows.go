//go:build windows

package shared

import (
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

const stillActive = 259

func IsPidAlive(pid int) bool {
	if pid <= 0 {
		return false
	}
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid))
	if err != nil {
		return err == windows.ERROR_ACCESS_DENIED
	}
	defer windows.CloseHandle(h)
	var code uint32
	if err := windows.GetExitCodeProcess(h, &code); err != nil {
		return true
	}
	return code == stillActive
}

func TerminatePid(pid int) error {
	p, err := os.FindProcess(pid)
	if err != nil {
		return err
	}
	return p.Kill()
}

func KillPid(pid int) error { return TerminatePid(pid) }

func hideWindow(cmd *exec.Cmd) {
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	cmd.SysProcAttr.HideWindow = true
	cmd.SysProcAttr.CreationFlags |= windows.CREATE_NO_WINDOW
}

func detachProcess(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{
		HideWindow:    false,
		CreationFlags: windows.CREATE_NEW_PROCESS_GROUP | windows.DETACHED_PROCESS,
	}
}

func processCommandLine(pid int) string {
	if pid > 0 {
		if h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid)); err == nil {
			var buf [windows.MAX_LONG_PATH]uint16
			size := uint32(len(buf))
			qerr := windows.QueryFullProcessImageName(h, 0, &buf[0], &size)
			_ = windows.CloseHandle(h)
			if qerr == nil && size > 0 {
				return strings.ToLower(windows.UTF16ToString(buf[:size]))
			}
		}
	}
	res := RunCmd(1500*time.Millisecond, "tasklist", "/FI", "PID eq "+strconv.Itoa(pid), "/FO", "CSV", "/NH")
	out := strings.ToLower(res.Stdout)
	if !strings.Contains(out, "\""+strconv.Itoa(pid)+"\"") {
		return ""
	}
	return out
}

// FindWindowsPidsByImageNames enumerates matching PIDs in-process via CreateToolhelp32Snapshot,
// avoiding repeated tasklist.exe child-process spawns on polling ticks.
func FindWindowsPidsByImageNames(names []string) ([]int, bool) {
	snap, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return nil, false
	}
	defer windows.CloseHandle(snap)
	var pe windows.ProcessEntry32
	pe.Size = uint32(unsafe.Sizeof(pe))
	if err := windows.Process32First(snap, &pe); err != nil {
		return nil, false
	}
	var pids []int
	for {
		exe := windows.UTF16ToString(pe.ExeFile[:])
		for _, want := range names {
			if strings.EqualFold(exe, want) {
				pids = append(pids, int(pe.ProcessID))
				break
			}
		}
		if err := windows.Process32Next(snap, &pe); err != nil {
			break
		}
	}
	return pids, true
}

func SpawnBreakaway(exe string, args ...string) (int, error) {
	parts := []string{syscall.EscapeArg(exe)}
	for _, a := range args {
		parts = append(parts, syscall.EscapeArg(a))
	}
	cmdline := strings.ReplaceAll(strings.Join(parts, " "), "'", "''")
	script := "$si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }; " +
		"$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '" + cmdline + "'; ProcessStartupInformation = $si }; " +
		"if ($r.ReturnValue -ne 0) { exit [int]$r.ReturnValue }; $r.ProcessId"
	res := RunCmd(20*time.Second, "powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script)
	if res.Status != 0 {
		return 0, fmt.Errorf("Win32_Process.Create failed (status %d)", res.Status)
	}
	pid, err := strconv.Atoi(strings.TrimSpace(res.Stdout))
	if err != nil {
		return 0, fmt.Errorf("Win32_Process.Create returned %q", strings.TrimSpace(res.Stdout))
	}
	return pid, nil
}
