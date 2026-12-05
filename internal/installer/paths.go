package installer

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/Spanless/AgyTheme/internal/shared"
)

const (
	InstallDirName  = "agytheme"
	binaryBaseName  = "agytheme"
	daemonPidPrefix = "agytheme-daemon-"
)

func DefaultTargetDir() string {
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".gemini", "antigravity", InstallDirName)
}

func BinaryNameForOS(goos string) string {
	if strings.EqualFold(strings.TrimSpace(goos), "windows") {
		return binaryBaseName + ".exe"
	}
	return binaryBaseName
}

func BinaryName() string {
	return BinaryNameForOS(runtime.GOOS)
}

func StopRunningDaemonProcesses() []int {
	stopped := []int{}
	var activePaths []string
	dirs := []string{shared.RuntimeDir()}
	if tmp := os.TempDir(); tmp != "" && tmp != dirs[0] {
		dirs = append(dirs, tmp)
	}
	for _, dir := range dirs {
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, e := range entries {
			name := e.Name()
			if !strings.HasPrefix(name, daemonPidPrefix) || !strings.HasSuffix(name, ".pid") {
				continue
			}
			pidPath := filepath.Join(dir, name)
			pid, active := shared.ReadActiveLockPid(pidPath)
			if active && pid > 0 && pid != os.Getpid() {
				if shared.TerminatePid(pid) == nil {
					stopped = append(stopped, pid)
					activePaths = append(activePaths, pidPath)
				}
			}
		}
	}
	for _, pidPath := range activePaths {
		for i := 0; i < 20; i++ {
			if _, active := shared.ReadActiveLockPid(pidPath); !active {
				break
			}
			shared.SleepMs(100)
		}
	}
	return stopped
}
