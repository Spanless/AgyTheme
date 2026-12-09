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
	if pd := strings.TrimSpace(os.Getenv("PLUGIN_DATA")); pd != "" && !strings.Contains(pd, "${") {
		return filepath.Clean(pd)
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".gemini", "antigravity", "plugin_data", InstallDirName)
}

func LegacyTargetDir() string {
	home, _ := os.UserHomeDir()
	if home == "" {
		return ""
	}
	return filepath.Join(home, ".gemini", "antigravity", InstallDirName)
}

func SidecarHostDataDir() string {
	home, _ := os.UserHomeDir()
	if home == "" {
		return ""
	}
	return filepath.Join(home, ".gemini", "antigravity", "sidecar_data", PluginName)
}

func PathsEqual(a, b string) bool {
	ca, cb := filepath.Clean(a), filepath.Clean(b)
	if runtime.GOOS == "windows" {
		return strings.EqualFold(ca, cb)
	}
	return ca == cb
}

// MigrateLegacyDataDir moves user/ and state.json from ~/.gemini/antigravity/agytheme
// into targetDir (PLUGIN_DATA) without overwriting existing files, then cleans obsolete
// runtime directories and removes the legacy directory if empty.
//
// While a pre-migration process still holds a lock under legacy/run, it only copies: that
// process keeps reading its legacy config and stays discoverable by its PID lock so callers
// can stop it first. A later call (after it exits) finishes the cleanup.
func MigrateLegacyDataDir(targetDir string) (bool, error) {
	legacy := LegacyTargetDir()
	if legacy == "" || strings.TrimSpace(targetDir) == "" || PathsEqual(targetDir, legacy) {
		return false, nil
	}
	if !shared.FileExists(legacy) {
		return false, nil
	}

	legacyBusy := legacyRuntimeInUse(filepath.Join(legacy, "run"))
	migrated := false
	dstUserDir := filepath.Join(targetDir, "user")
	legacyUserDir := filepath.Join(legacy, "user")
	if entries, err := os.ReadDir(legacyUserDir); err == nil && len(entries) > 0 {
		if err := os.MkdirAll(dstUserDir, 0o700); err != nil {
			return false, err
		}
		for _, e := range entries {
			if e.IsDir() {
				continue
			}
			srcPath := filepath.Join(legacyUserDir, e.Name())
			dstPath := filepath.Join(dstUserDir, e.Name())
			if !shared.FileExists(dstPath) {
				perm := os.FileMode(0o644)
				if e.Name() == "config.json" {
					perm = 0o600
				}
				data, rErr := os.ReadFile(srcPath)
				if rErr != nil {
					return migrated, rErr
				}
				if wErr := WriteFileAtomic(dstPath, data, perm); wErr != nil {
					return migrated, wErr
				}
				migrated = true
			}
			if !legacyBusy {
				_ = shared.MoveToTrash(srcPath)
			}
		}
		if !legacyBusy {
			_ = os.Remove(legacyUserDir)
		}
	}

	legacyState := filepath.Join(legacy, "state.json")
	dstState := filepath.Join(targetDir, "state.json")
	if shared.FileExists(legacyState) {
		if !shared.FileExists(dstState) {
			if err := os.MkdirAll(targetDir, 0o755); err == nil {
				if data, err := os.ReadFile(legacyState); err == nil {
					if WriteFileAtomic(dstState, data, 0o644) == nil {
						migrated = true
					}
				}
			}
		}
		if !legacyBusy {
			_ = shared.MoveToTrash(legacyState)
		}
	}
	if legacyBusy {
		return migrated, nil
	}

	_ = shared.MoveToTrash(filepath.Join(legacy, "logs"))
	_ = shared.MoveToTrash(filepath.Join(legacy, "run"))
	// Remove legacy root only when empty so unrelated user files are never deleted.
	_ = os.Remove(legacy)
	return migrated, nil
}

// legacyRuntimeInUse reports whether any lock under legacy/run is held. Current versions never lock
// there (RuntimeDir moved), so any holder is a pre-migration process.
func legacyRuntimeInUse(runDir string) bool {
	entries, err := os.ReadDir(runDir)
	if err != nil {
		return false
	}
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		if _, active := shared.ReadActiveLockPid(filepath.Join(runDir, e.Name())); active {
			return true
		}
	}
	return false
}

// CleanupPluginBin removes leftover updater/rollback/staged binaries from pluginDir/bin.
func CleanupPluginBin(binDir string) []string {
	removed := []string{}
	entries, err := os.ReadDir(binDir)
	if err != nil {
		return removed
	}
	keep := map[string]bool{BinaryName(): true, BinaryName() + ".prev": true}
	for _, e := range entries {
		name := e.Name()
		if keep[name] || e.IsDir() {
			continue
		}
		isManaged := false
		if strings.HasPrefix(name, binaryBaseName) {
			isManaged = strings.HasPrefix(name, binaryBaseName+"-") ||
				strings.HasSuffix(name, ".old") ||
				strings.HasSuffix(name, ".tmp") ||
				strings.HasSuffix(name, ".failed") ||
				strings.HasSuffix(name, ".rollback")
		} else if strings.HasPrefix(name, "."+binaryBaseName) {
			isManaged = strings.HasSuffix(name, ".new") || strings.HasSuffix(name, ".tmp")
		}
		if isManaged && os.Remove(filepath.Join(binDir, name)) == nil {
			removed = append(removed, name)
		}
	}
	return removed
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
	candidates := []string{shared.RuntimeDir()}
	if legacy := LegacyTargetDir(); legacy != "" {
		candidates = append(candidates, filepath.Join(legacy, "run"))
	}
	if tmp := os.TempDir(); tmp != "" {
		candidates = append(candidates, tmp)
	}
	dirs := make([]string, 0, len(candidates))
	for _, d := range candidates {
		if d == "" {
			continue
		}
		dup := false
		for _, prev := range dirs {
			if PathsEqual(prev, d) {
				dup = true
				break
			}
		}
		if !dup {
			dirs = append(dirs, d)
		}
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
