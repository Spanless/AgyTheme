package shared

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
)

func TestInstanceLockMutualExclusionAndReadActivePid(t *testing.T) {
	lockPath := filepath.Join(t.TempDir(), "agytheme-daemon-default.pid")
	if pid, active := ReadActiveLockPid(lockPath); active || pid != 0 {
		t.Fatalf("missing lock should be inactive: pid=%d active=%v", pid, active)
	}

	lock, pid, ok, err := TryAcquireInstanceLock(lockPath)
	if err != nil || !ok || lock == nil || pid != os.Getpid() {
		t.Fatalf("first acquire failed: lock=%v pid=%d ok=%v err=%v", lock, pid, ok, err)
	}

	if activePid, active := ReadActiveLockPid(lockPath); !active || activePid != os.Getpid() {
		t.Fatalf("ReadActiveLockPid while locked: pid=%d active=%v, want (%d, true)", activePid, active, os.Getpid())
	}

	lock2, holder, ok2, err2 := TryAcquireInstanceLock(lockPath)
	if err2 != nil || ok2 || lock2 != nil || holder != os.Getpid() {
		t.Fatalf("second acquire should be blocked by holder: lock=%v holder=%d ok=%v err=%v", lock2, holder, ok2, err2)
	}

	lock.Release()
	if activePid, active := ReadActiveLockPid(lockPath); active || activePid != 0 {
		t.Fatalf("ReadActiveLockPid after Release: pid=%d active=%v, want (0, false)", activePid, active)
	}

	lock3, pid3, ok3, err3 := TryAcquireInstanceLock(lockPath)
	if err3 != nil || !ok3 || lock3 == nil || pid3 != os.Getpid() {
		t.Fatalf("re-acquire after Release failed: lock=%v pid=%d ok=%v err=%v", lock3, pid3, ok3, err3)
	}
	lock3.Release()
}

func TestInstanceLockStaleUnlockedFileAndTakeover(t *testing.T) {
	lockPath := filepath.Join(t.TempDir(), "stale.pid")
	if err := os.WriteFile(lockPath, []byte("999999"), 0o600); err != nil {
		t.Fatal(err)
	}
	if pid, active := ReadActiveLockPid(lockPath); active || pid != 0 {
		t.Fatalf("stale unlocked file should be inactive: pid=%d active=%v", pid, active)
	}
	lock, pid, ok, err := TryAcquireInstanceLock(lockPath)
	if err != nil || !ok || lock == nil || pid != os.Getpid() {
		t.Fatalf("takeover of stale file failed: lock=%v pid=%d ok=%v err=%v", lock, pid, ok, err)
	}
	defer lock.Release()
	raw, err := os.ReadFile(lockPath)
	if err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(string(raw)) != strconv.Itoa(os.Getpid()) {
		t.Fatalf("stale PID not overwritten cleanly: got %q, want %d", string(raw), os.Getpid())
	}
}

func TestInstanceLockCorruptAndEmptyPidBytesWhileLocked(t *testing.T) {
	lockPath := filepath.Join(t.TempDir(), "corrupt.pid")
	lock, _, ok, err := TryAcquireInstanceLock(lockPath)
	if err != nil || !ok || lock == nil {
		t.Fatalf("acquire failed: ok=%v err=%v", ok, err)
	}
	defer lock.Release()

	// Overwrite offset 0 with corrupt text while lock remains held.
	if err := os.WriteFile(lockPath, []byte("not-a-pid"), 0o600); err != nil {
		t.Fatal(err)
	}
	if pid, active := ReadActiveLockPid(lockPath); !active || pid != 0 {
		t.Fatalf("corrupt PID while locked: got (%d, %v), want (0, true)", pid, active)
	}
	if l2, holder, ok2, err2 := TryAcquireInstanceLock(lockPath); err2 != nil || ok2 || l2 != nil || holder != 0 {
		t.Fatalf("contended acquire on corrupt PID: lock=%v holder=%d ok=%v err=%v", l2, holder, ok2, err2)
	}

	// Truncate to empty bytes while lock remains held.
	if err := os.WriteFile(lockPath, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if pid, active := ReadActiveLockPid(lockPath); !active || pid != 0 {
		t.Fatalf("empty PID while locked: got (%d, %v), want (0, true)", pid, active)
	}
}

func TestInstanceLockNilAndDoubleReleaseIdempotent(t *testing.T) {
	var nilLock *InstanceLock
	nilLock.Release()

	lockPath := filepath.Join(t.TempDir(), "double-release.pid")
	lock1, _, ok, err := TryAcquireInstanceLock(lockPath)
	if err != nil || !ok || lock1 == nil {
		t.Fatalf("acquire failed: ok=%v err=%v", ok, err)
	}
	lock1.Release()

	lock2, _, ok2, err2 := TryAcquireInstanceLock(lockPath)
	if err2 != nil || !ok2 || lock2 == nil {
		t.Fatalf("re-acquire failed: ok=%v err=%v", ok2, err2)
	}
	defer lock2.Release()

	// Calling Release again on the already-released lock1 must not disturb lock2.
	lock1.Release()
	if pid, active := ReadActiveLockPid(lockPath); !active || pid != os.Getpid() {
		t.Fatalf("double Release disturbed active lock2: pid=%d active=%v", pid, active)
	}
}

func TestReadActiveLockPidConcurrentProbesDoNotContend(t *testing.T) {
	lockPath := filepath.Join(t.TempDir(), "probe.pid")
	if err := os.WriteFile(lockPath, []byte("424242"), 0o600); err != nil {
		t.Fatal(err)
	}
	const workers = 16
	const iters = 40
	var wg sync.WaitGroup
	errCh := make(chan string, workers)
	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < iters; i++ {
				if pid, active := ReadActiveLockPid(lockPath); active || pid != 0 {
					errCh <- fmt.Sprintf("false active probe: pid=%d active=%v", pid, active)
					return
				}
			}
		}()
	}
	wg.Wait()
	close(errCh)
	for msg := range errCh {
		t.Fatal(msg)
	}
}

func TestInstanceLockSubprocessHelper(t *testing.T) {
	if os.Getenv("AGYTHEME_TEST_LOCK_HELPER") != "1" {
		return
	}
	lockPath := os.Getenv("AGYTHEME_TEST_LOCK_PATH")
	lock, _, ok, err := TryAcquireInstanceLock(lockPath)
	if err != nil || !ok || lock == nil {
		fmt.Fprintf(os.Stderr, "helper failed to acquire lock: ok=%v err=%v\n", ok, err)
		os.Exit(2)
	}
	// Signal parent that lock is held, then block until killed or stdin closed without calling Release().
	fmt.Println("LOCKED")
	_, _ = io.ReadAll(os.Stdin)
	os.Exit(0)
}

func TestInstanceLockSubprocessCrashReleasesLock(t *testing.T) {
	lockPath := filepath.Join(t.TempDir(), "crash-release.pid")
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(exe, "-test.run=^TestInstanceLockSubprocessHelper$")
	cmd.Env = append(os.Environ(),
		"AGYTHEME_TEST_LOCK_HELPER=1",
		"AGYTHEME_TEST_LOCK_PATH="+lockPath,
	)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = stdin.Close()
		if cmd.Process != nil {
			_ = cmd.Process.Kill()
		}
		_ = cmd.Wait()
	}()

	line, err := bufio.NewReader(stdout).ReadString('\n')
	if err != nil || strings.TrimSpace(line) != "LOCKED" {
		t.Fatalf("helper did not report LOCKED: line=%q err=%v", line, err)
	}
	childPid := cmd.Process.Pid

	if activePid, active := ReadActiveLockPid(lockPath); !active || activePid != childPid {
		t.Fatalf("ReadActiveLockPid while child holds lock: got (%d, %v), want (%d, true)", activePid, active, childPid)
	}
	if l, holder, ok, err := TryAcquireInstanceLock(lockPath); err != nil || ok || l != nil || holder != childPid {
		t.Fatalf("parent acquire while child holds lock: lock=%v holder=%d ok=%v err=%v", l, holder, ok, err)
	}

	// Simulate abrupt crash without calling Release().
	if err := cmd.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	_ = cmd.Wait()

	// Stale PID bytes remain on disk, yet OS auto-released the lock.
	if activePid, active := ReadActiveLockPid(lockPath); active || activePid != 0 {
		t.Fatalf("ReadActiveLockPid after child crash: got (%d, %v), want (0, false)", activePid, active)
	}
	lock, pid, ok, err := TryAcquireInstanceLock(lockPath)
	if err != nil || !ok || lock == nil || pid != os.Getpid() {
		t.Fatalf("acquire after child crash failed: lock=%v pid=%d ok=%v err=%v", lock, pid, ok, err)
	}
	lock.Release()
}

func TestStripUtf8Bom(t *testing.T) {
	var v struct {
		Enabled bool   `json:"enabled"`
		Preset  string `json:"preset"`
	}
	if err := json.Unmarshal([]byte(StripUtf8Bom("\uFEFF{\"enabled\":true,\"preset\":\"light\"}")), &v); err != nil {
		t.Fatal(err)
	}
	if !v.Enabled || v.Preset != "light" {
		t.Fatalf("unexpected %+v", v)
	}
	if StripUtf8Bom(`{"ok":1}`) != `{"ok":1}` {
		t.Fatal("altered plain string")
	}
}

func TestOrderedMapRoundTrip(t *testing.T) {
	src := `{"z":1,"a":{"y":"<b>&","b":[1,{"k":true,"c":null}]},"m":2.5}`
	m := NewOrderedMap()
	if err := json.Unmarshal([]byte(src), m); err != nil {
		t.Fatal(err)
	}
	out, err := MarshalNoEscape(m)
	if err != nil {
		t.Fatal(err)
	}
	if string(out) != src {
		t.Fatalf("round trip mismatch:\n%s\n%s", out, src)
	}
	m.Set("a2", "x")
	m.Delete("z")
	m.Set("m", 3.0)
	if got := m.Keys(); len(got) != 3 || got[0] != "a" || got[1] != "m" || got[2] != "a2" {
		t.Fatalf("keys %v", got)
	}
	pretty := string(MarshalPretty(map[string]any{"a": []any{}, "b": map[string]any{}}, "  "))
	if pretty != "{\n  \"a\": [],\n  \"b\": {}\n}\n" {
		t.Fatalf("pretty %q", pretty)
	}
}

func TestInspectJsoncRootObject(t *testing.T) {
	raw := "// comment\n{\n  /* \"remote-debugging-port\": 1 */\n  \"enable-crash-reporter\": true\n}\n"
	info := InspectJsoncRootObject(raw, "remote-debugging-port")
	if info.HasRemoteDebuggingPort || !info.HasTopProps || info.OpenBraceIdx < 0 || info.CloseBraceIdx <= info.OpenBraceIdx {
		t.Fatalf("unexpected %+v", info)
	}
	info2 := InspectJsoncRootObject("{\"remote-debugging-port\": 9222}", "remote-debugging-port")
	if !info2.HasRemoteDebuggingPort || info2.TargetIntValue != 9222 {
		t.Fatalf("expected property detected: %+v", info2)
	}
	unterminated := "{\"remote-debugging-port\": /* unterminated"
	if got := SkipJsoncTrivia(unterminated, strings.Index(unterminated, "/*")); got != len(unterminated) {
		t.Fatalf("SkipJsoncTrivia unterminated block comment: got %d, want %d", got, len(unterminated))
	}
	info3 := InspectJsoncRootObject("{\n  /* unterminated block comment", "remote-debugging-port")
	if info3.OpenBraceIdx != 0 || info3.CloseBraceIdx != -1 || info3.HasRemoteDebuggingPort {
		t.Fatalf("unexpected unterminated comment info: %+v", info3)
	}
}

func TestIsAllowedOriginEnforcesHostBoundaries(t *testing.T) {
	if !IsAllowedOrigin("http://127.0.0.1:51234/index.html", nil) {
		t.Error("expected loopback ipv4 origin allowed")
	}
	if !IsAllowedOrigin("https://localhost:8443/c/abc", nil) {
		t.Error("expected localhost origin allowed")
	}
	if !IsAllowedOrigin("vscode-file://vscode-app/index.html", nil) {
		t.Error("expected vscode-file origin allowed")
	}
	if !IsAllowedOrigin("plugin://swarm--abc/index.html", nil) {
		t.Error("expected swarm plugin origin allowed")
	}
	if IsAllowedOrigin("https://localhost.evil.example/", nil) {
		t.Error("prefix bypass localhost.evil.example must be rejected")
	}
	if IsAllowedOrigin("http://127.0.0.1.nip.io/", nil) {
		t.Error("prefix bypass 127.0.0.1.nip.io must be rejected")
	}
	if IsAllowedOrigin("https://localhost@evil.example/", nil) {
		t.Error("userinfo bypass localhost@evil.example must be rejected")
	}
	if IsAllowedOrigin("vscode-file-evil://x", nil) {
		t.Error("scheme prefix bypass vscode-file-evil must be rejected")
	}
	if IsAllowedOrigin("http://127.0.0.1:9000/app", []string{"http://127.0.0.1:8080"}) {
		t.Error("mismatched explicit port must be rejected")
	}
	if !IsAllowedOrigin("http://127.0.0.1:8080/app", []string{"http://127.0.0.1:8080"}) {
		t.Error("matching explicit port must be allowed")
	}
}

func TestIsLoopbackHost(t *testing.T) {
	if !IsLoopbackHost("127.0.0.1") || !IsLoopbackHost("localhost") || !IsLoopbackHost("::1") || !IsLoopbackHost("[::1]") {
		t.Error("expected loopback hosts accepted")
	}
	if IsLoopbackHost("localhost.evil.example") || IsLoopbackHost("192.168.1.1") || IsLoopbackHost("example.com") || IsLoopbackHost("") {
		t.Error("expected non-loopback hosts rejected")
	}
}
