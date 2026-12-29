package shared

import (
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"testing"
)

func TestMain(m *testing.M) {
	if os.Getenv("AGYTHEME_TEST_HOLD") == "1" {
		_, _ = io.Copy(io.Discard, os.Stdin)
		os.Exit(0)
	}
	os.Exit(m.Run())
}

func TestTrashTargetRefusesProtectedFolders(t *testing.T) {
	users := t.TempDir()
	home, temp := filepath.Join(users, "me"), filepath.Join(users, "me", "temp")
	for name, dir := range map[string]string{"HOME": home, "USERPROFILE": home, "TMPDIR": temp, "TMP": temp, "TEMP": temp} {
		t.Setenv(name, dir)
	}
	for _, path := range []string{"", "  ", string(filepath.Separator), users, home, home + string(filepath.Separator), temp} {
		if got, err := ValidateTrashTarget(path); err == nil {
			t.Errorf("%q allowed as %q", path, got)
		}
	}
	if _, err := ValidateTrashTarget(filepath.Join(temp, "file")); err != nil {
		t.Error(err)
	}
	if _, err := os.Stat(home); !os.IsNotExist(err) {
		t.Error("validation touched the disk")
	}
}

func TestInstanceLockAndProcessIdentityGuard(t *testing.T) {
	lockPath := filepath.Join(t.TempDir(), "agytheme-daemon-default.pid")
	if err := os.WriteFile(lockPath, []byte("999999999999"), 0o600); err != nil {
		t.Fatal(err)
	}
	lock, pid, ok, err := TryAcquireInstanceLock(lockPath)
	if err != nil || !ok || pid != os.Getpid() {
		t.Fatalf("TryAcquireInstanceLock = (%v, %d, %v, %v)", lock, pid, ok, err)
	}
	defer lock.Release()
	if raw, _ := os.ReadFile(lockPath); string(raw) != strconv.Itoa(os.Getpid())+"\n" {
		t.Fatalf("lock file not truncated cleanly: %q", raw)
	}
	if activePid, active := ReadActiveLockPid(lockPath); !active || activePid != os.Getpid() {
		t.Fatalf("ReadActiveLockPid = (%d, %v)", activePid, active)
	}
	lock.Release()
	if activePid, active := ReadActiveLockPid(lockPath); active || activePid != 0 {
		t.Fatalf("after Release, ReadActiveLockPid = (%d, %v)", activePid, active)
	}

	if TerminateDaemonPid(0) == nil || TerminateDaemonPid(-1) == nil {
		t.Fatal("expected error for non-positive PID")
	}
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	pr, pw, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(exe)
	cmd.Stdin = pr
	cmd.Env = append(os.Environ(), "AGYTHEME_TEST_HOLD=1")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	_ = pr.Close()
	t.Cleanup(func() {
		_ = pw.Close()
		_ = cmd.Wait()
	})
	if err := TerminateDaemonPid(cmd.Process.Pid); !errors.Is(err, ErrProcessIdentityMismatch) {
		t.Fatalf("TerminateDaemonPid on non-agytheme binary = %v, want ErrProcessIdentityMismatch", err)
	}
	if err := pw.Close(); err != nil || cmd.Wait() != nil {
		t.Fatalf("non-agytheme child was terminated or failed unexpectedly")
	}
}

func TestOnlyNewerVersionsCountAsUpdates(t *testing.T) {
	for _, tc := range []struct {
		candidate, current string
		newer              bool
	}{
		{"1.3.0", "1.2.9", true},
		{"v1.10.0", "1.9.0", true},
		{"1.3.0", "1.3.0-beta.1", true},
		{"1.3.0-alpha.10", "1.3.0-alpha.2", true},
		{"1.2.0", "1.3.0", false},
		{"v1.3.0", "1.3.0", false},
		{"1.3.0-beta.1", "1.3.0", false},
		{"1.3.0+build2", "1.3.0+build1", false},
		{"", "1.3.0", false},
		{"1.4", "1.3.0", false},
		{"themes-catalog", "1.3.0", false},
	} {
		if got := IsNewerVersion(tc.candidate, tc.current); got != tc.newer {
			t.Errorf("IsNewerVersion(%q, %q) = %v", tc.candidate, tc.current, got)
		}
	}
}
