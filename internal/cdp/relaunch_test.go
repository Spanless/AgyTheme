package cdp

import (
	"errors"
	"math"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/Spanless/AgyTheme/internal/bundle"
)

func TestParseDarwinEtimeSeconds(t *testing.T) {
	if got := ParseDarwinEtimeSeconds("00:08"); got != 8 {
		t.Fatalf("expected 8, got %v", got)
	}
	if got := ParseDarwinEtimeSeconds("02:15"); got != 135 {
		t.Fatalf("expected 135, got %v", got)
	}
	if got := ParseDarwinEtimeSeconds("01:02:03"); got != 3723 {
		t.Fatalf("expected 3723, got %v", got)
	}
	if got := ParseDarwinEtimeSeconds("2-01:02:03"); got != 176523 {
		t.Fatalf("expected 176523, got %v", got)
	}
	if got := ParseDarwinEtimeSeconds("bad"); !math.IsNaN(got) {
		t.Fatalf("expected NaN for invalid etime, got %v", got)
	}
}

func TestParseDarwinHostProcs(t *testing.T) {
	psOut := "" +
		"  101 00:05 /Applications/Antigravity.app/Contents/MacOS/Antigravity\n" +
		"  102 00:04 /Applications/Antigravity.app/Contents/Frameworks/Antigravity Helper (Renderer).app/Contents/MacOS/Antigravity Helper (Renderer) --type=renderer\n" +
		"  103 00:04 /Applications/Antigravity.app/Contents/MacOS/Antigravity --type=utility\n" +
		"  104 00:03 /Applications/Antigravity.app/Contents/Resources/bin/language_server_macos_arm\n" +
		"  105 00:03 /Users/test/.gemini/config/plugins/agytheme/bin/agytheme sidecar\n" +
		"  106 00:12 /Users/My Name/Applications/Antigravity - Insiders.app/Contents/MacOS/Antigravity - Insiders --updated --remote-debugging-port=0\n"

	all := ParseDarwinHostProcs(psOut, true, true)
	if len(all) != 2 {
		t.Fatalf("expected 2 host procs, got %d: %+v", len(all), all)
	}
	if all[0].Pid != 101 || all[0].Channel != "stable" || all[0].AppPath != "/Applications/Antigravity.app" || all[0].ElapsedSec != 5 || all[0].HasCdpFlag || all[0].HasUpdatedFlag {
		t.Fatalf("unexpected stable proc: %+v", all[0])
	}
	if all[1].Pid != 106 || all[1].Channel != "insiders" || all[1].AppPath != "/Users/My Name/Applications/Antigravity - Insiders.app" || all[1].ElapsedSec != 12 || !all[1].HasCdpFlag || !all[1].HasUpdatedFlag {
		t.Fatalf("unexpected insiders proc: %+v", all[1])
	}

	stableOnly := ParseDarwinHostProcs(psOut, true, false)
	if len(stableOnly) != 1 || stableOnly[0].Pid != 101 {
		t.Fatalf("expected only stable proc 101, got %+v", stableOnly)
	}
	insidersOnly := ParseDarwinHostProcs(psOut, false, true)
	if len(insidersOnly) != 1 || insidersOnly[0].Pid != 106 {
		t.Fatalf("expected only insiders proc 106, got %+v", insidersOnly)
	}
}

func TestEvaluateColdStartDecisionTriggersAndRespectsUptimeWindows(t *testing.T) {
	nowMs := 1_000_000.0
	fresh := &HostProc{Pid: 42, Channel: "stable", AppPath: "/Applications/Antigravity.app", ElapsedSec: 9}
	d := EvaluateColdStartDecision(fresh, false, false, RelaunchGuard{}, nowMs, false)
	if d.Action != "relaunch" || d.Reason != "cold-start-unflagged" {
		t.Fatalf("expected cold-start relaunch, got %+v", d)
	}

	postUpdate := &HostProc{Pid: 43, Channel: "stable", AppPath: "/Applications/Antigravity.app", ElapsedSec: 38, HasUpdatedFlag: true}
	d = EvaluateColdStartDecision(postUpdate, false, false, RelaunchGuard{}, nowMs, false)
	if d.Action != "relaunch" || d.Reason != "cold-start-post-update" {
		t.Fatalf("expected post-update relaunch within 45s window, got %+v", d)
	}

	oldNormal := &HostProc{Pid: 44, Channel: "stable", ElapsedSec: 31}
	d = EvaluateColdStartDecision(oldNormal, false, false, RelaunchGuard{}, nowMs, false)
	if d.Action != "exempt" || d.Reason != "uptime-exceeded" {
		t.Fatalf("expected uptime-exceeded exempt for 31s normal proc, got %+v", d)
	}

	oldPostUpdate := &HostProc{Pid: 45, Channel: "stable", ElapsedSec: 46, HasUpdatedFlag: true}
	d = EvaluateColdStartDecision(oldPostUpdate, false, false, RelaunchGuard{}, nowMs, false)
	if d.Action != "exempt" || d.Reason != "uptime-exceeded" {
		t.Fatalf("expected uptime-exceeded exempt for 46s post-update proc, got %+v", d)
	}

	badUptime := &HostProc{Pid: 46, Channel: "stable", ElapsedSec: math.NaN()}
	d = EvaluateColdStartDecision(badUptime, false, false, RelaunchGuard{}, nowMs, false)
	if d.Action != "exempt" || d.Reason != "uptime-exceeded" {
		t.Fatalf("expected uptime-exceeded exempt for NaN uptime, got %+v", d)
	}
}

func TestEvaluateColdStartDecisionActiveWalExemptsImmediately(t *testing.T) {
	fresh := &HostProc{Pid: 51, Channel: "stable", ElapsedSec: 5}
	d := EvaluateColdStartDecision(fresh, false, true, RelaunchGuard{}, 1_000_000, false)
	if d.Action != "exempt" || d.Reason != "active-wal" {
		t.Fatalf("expected immediate permanent exempt for active WAL, got %+v", d)
	}
}

func TestEvaluateColdStartDecisionCircuitBreakerAndSkipRules(t *testing.T) {
	nowMs := 1_000_000.0
	fresh := &HostProc{Pid: 60, Channel: "stable", ElapsedSec: 4}

	if d := EvaluateColdStartDecision(nil, false, false, RelaunchGuard{}, nowMs, false); d.Action != "skip" {
		t.Fatalf("expected skip for nil proc, got %+v", d)
	}
	if d := EvaluateColdStartDecision(&HostProc{Pid: 60, ElapsedSec: 4, HasCdpFlag: true}, false, false, RelaunchGuard{}, nowMs, false); d.Action != "skip" {
		t.Fatalf("expected skip for proc with CDP flag, got %+v", d)
	}
	if d := EvaluateColdStartDecision(fresh, true, false, RelaunchGuard{}, nowMs, false); d.Action != "skip" {
		t.Fatalf("expected skip when port already active, got %+v", d)
	}
	if d := EvaluateColdStartDecision(fresh, false, false, RelaunchGuard{}, nowMs, true); d.Action != "skip" {
		t.Fatalf("expected skip when ignored, got %+v", d)
	}

	samePidGuard := RelaunchGuard{HandledPids: []int{60}}
	if d := EvaluateColdStartDecision(fresh, false, false, samePidGuard, nowMs, false); d.Action != "exempt" || d.Reason != "pid-already-handled" {
		t.Fatalf("expected pid-already-handled exempt, got %+v", d)
	}

	minGapGuard := RelaunchGuard{LastRelaunchAtMs: nowMs - 10_000, RecentRelaunchesMs: []float64{nowMs - 10_000}}
	if d := EvaluateColdStartDecision(fresh, false, false, minGapGuard, nowMs, false); d.Action != "exempt" || d.Reason != "min-gap-cooldown" {
		t.Fatalf("expected min-gap-cooldown exempt, got %+v", d)
	}

	windowGuard := RelaunchGuard{
		LastRelaunchAtMs:   nowMs - 25_000,
		RecentRelaunchesMs: []float64{nowMs - 80_000, nowMs - 25_000},
	}
	if d := EvaluateColdStartDecision(fresh, false, false, windowGuard, nowMs, false); d.Action != "exempt" || d.Reason != "window-cooldown" {
		t.Fatalf("expected window-cooldown exempt, got %+v", d)
	}

	expiredGuard := RelaunchGuard{
		LastRelaunchAtMs:   nowMs - 130_000,
		RecentRelaunchesMs: []float64{nowMs - 200_000, nowMs - 130_000},
	}
	if d := EvaluateColdStartDecision(fresh, false, false, expiredGuard, nowMs, false); d.Action != "relaunch" {
		t.Fatalf("expected relaunch once cooldown window expired, got %+v", d)
	}
}

func TestHasActiveConversationWalWrite(t *testing.T) {
	dir := t.TempDir()
	now := time.Now()

	smallWal := filepath.Join(dir, "small.db-wal")
	if err := os.WriteFile(smallWal, make([]byte, 1024), 0o600); err != nil {
		t.Fatal(err)
	}
	if HasActiveConversationWalWrite(dir, ActiveWalWindow, now) {
		t.Fatal("expected small WAL <= 4096 bytes to be ignored")
	}

	staleWal := filepath.Join(dir, "stale.db-wal")
	if err := os.WriteFile(staleWal, make([]byte, 8192), 0o600); err != nil {
		t.Fatal(err)
	}
	oldTime := now.Add(-30 * time.Second)
	if err := os.Chtimes(staleWal, oldTime, oldTime); err != nil {
		t.Fatal(err)
	}
	if HasActiveConversationWalWrite(dir, ActiveWalWindow, now) {
		t.Fatal("expected stale WAL older than window to be ignored")
	}

	otherFile := filepath.Join(dir, "active.db")
	if err := os.WriteFile(otherFile, make([]byte, 8192), 0o600); err != nil {
		t.Fatal(err)
	}
	if HasActiveConversationWalWrite(dir, ActiveWalWindow, now) {
		t.Fatal("expected non-.db-wal files to be ignored")
	}

	freshWal := filepath.Join(dir, "active.db-wal")
	if err := os.WriteFile(freshWal, make([]byte, 8192), 0o600); err != nil {
		t.Fatal(err)
	}
	if !HasActiveConversationWalWrite(dir, ActiveWalWindow, now) {
		t.Fatal("expected fresh large WAL to report active")
	}
}

func TestRelaunchControllerPersistsGuardBeforeSpawnAndNeverRetriesSamePid(t *testing.T) {
	dir := t.TempDir()
	guardFile := filepath.Join(dir, "relaunch-guard.json")
	now := time.UnixMilli(2_000_000)

	var spawned []HostProc
	var guardWrittenBeforeSpawn bool

	rc := NewRelaunchController()
	rc.GuardFile = guardFile
	rc.Supported = func() bool { return true }
	rc.Now = func() time.Time { return now }
	rc.Probe = func(channelMode string) []HostProc {
		return []HostProc{{
			Pid:        777,
			Channel:    "stable",
			AppPath:    "/Applications/Antigravity.app",
			ElapsedSec: 6,
		}}
	}
	rc.HasActivePort = func(*bundle.Endpoint) bool { return false }
	rc.ConversationsDir = func(string) string { return filepath.Join(dir, "empty-conv") }
	rc.Logf = func(string, ...any) {}
	rc.Spawn = func(proc HostProc) error {
		g := ReadRelaunchGuard(guardFile)
		guardWrittenBeforeSpawn = g.LastOldPid == proc.Pid && len(g.HandledPids) == 1 && g.HandledPids[0] == proc.Pid
		spawned = append(spawned, proc)
		return nil
	}

	cfg := bundle.ActiveConfig{
		Enabled: true,
		Channel: "auto",
		Modules: map[string]any{"theme": true},
		Endpoints: []bundle.Endpoint{{
			Channel:  "stable",
			PortFile: filepath.Join(dir, "DevToolsActivePort"),
		}},
	}

	if !rc.MaybeAutoRelaunch(cfg, false, false) {
		t.Fatal("expected first cold-start call to trigger relaunch")
	}
	if !guardWrittenBeforeSpawn {
		t.Fatal("expected relaunch-guard.json to be persisted before Spawn ran")
	}
	if len(spawned) != 1 || spawned[0].Pid != 777 {
		t.Fatalf("expected 1 spawn for PID 777, got %+v", spawned)
	}

	if rc.MaybeAutoRelaunch(cfg, false, false) {
		t.Fatal("expected second call for same PID to be skipped")
	}
	if len(spawned) != 1 {
		t.Fatalf("expected no duplicate spawn, got %d", len(spawned))
	}
}

func TestRelaunchControllerGatesDisabledSafeModeRunOnceAndUnsupportedOS(t *testing.T) {
	probed := 0
	rc := NewRelaunchController()
	rc.GuardFile = filepath.Join(t.TempDir(), "guard.json")
	rc.Supported = func() bool { return true }
	rc.Probe = func(string) []HostProc {
		probed++
		return []HostProc{{Pid: 800, Channel: "stable", AppPath: "/Applications/Antigravity.app", ElapsedSec: 3}}
	}
	rc.HasActivePort = func(*bundle.Endpoint) bool { return false }
	rc.ConversationsDir = func(string) string { return "" }
	rc.Spawn = func(HostProc) error { return nil }
	rc.Logf = func(string, ...any) {}

	disabledCfg := bundle.ActiveConfig{Enabled: true, Channel: "auto", Modules: map[string]any{"cdpAutoRelaunch": false}}
	if rc.MaybeAutoRelaunch(disabledCfg, false, false) {
		t.Fatal("expected modules.cdpAutoRelaunch=false to disable relaunch")
	}
	launcherCfg := bundle.ActiveConfig{Enabled: true, Channel: "auto", LaunchMode: bundle.LaunchModeLauncher, Modules: map[string]any{}}
	if rc.MaybeAutoRelaunch(launcherCfg, false, false) {
		t.Fatal("expected launchMode=launcher to disable relaunch")
	}
	offCfg := bundle.ActiveConfig{Enabled: true, Channel: "auto", LaunchMode: bundle.LaunchModeOff, Modules: map[string]any{}}
	if rc.MaybeAutoRelaunch(offCfg, false, false) {
		t.Fatal("expected launchMode=off to disable relaunch")
	}

	enabledCfg := bundle.ActiveConfig{Enabled: true, Channel: "auto", Modules: map[string]any{}}
	if rc.MaybeAutoRelaunch(enabledCfg, true, false) {
		t.Fatal("expected safeMode to disable relaunch")
	}
	if rc.MaybeAutoRelaunch(enabledCfg, false, true) {
		t.Fatal("expected runOnce to disable relaunch")
	}
	if rc.MaybeAutoRelaunch(bundle.ActiveConfig{Enabled: false}, false, false) {
		t.Fatal("expected enabled=false to disable relaunch")
	}

	rc.Supported = func() bool { return false }
	if rc.MaybeAutoRelaunch(enabledCfg, false, false) {
		t.Fatal("expected unsupported OS to disable relaunch")
	}
	if probed != 0 {
		t.Fatalf("expected zero process probes when gated off, got %d", probed)
	}
}

func TestRelaunchControllerExemptsActiveWalPermanentlyWithoutDelayedAmbush(t *testing.T) {
	dir := t.TempDir()
	convDir := filepath.Join(dir, "conversations")
	if err := os.MkdirAll(convDir, 0o700); err != nil {
		t.Fatal(err)
	}
	walPath := filepath.Join(convDir, "active.db-wal")
	if err := os.WriteFile(walPath, make([]byte, 8192), 0o600); err != nil {
		t.Fatal(err)
	}

	now := time.Now()
	spawned := 0
	rc := NewRelaunchController()
	rc.GuardFile = filepath.Join(dir, "guard.json")
	rc.Supported = func() bool { return true }
	rc.Now = func() time.Time { return now }
	rc.Probe = func(string) []HostProc {
		return []HostProc{{Pid: 901, Channel: "stable", AppPath: "/Applications/Antigravity.app", ElapsedSec: 5}}
	}
	rc.HasActivePort = func(*bundle.Endpoint) bool { return false }
	rc.ConversationsDir = func(string) string { return convDir }
	rc.Logf = func(string, ...any) {}
	rc.Spawn = func(HostProc) error {
		spawned++
		return nil
	}

	cfg := bundle.ActiveConfig{Enabled: true, Channel: "auto", Modules: map[string]any{}}
	if rc.MaybeAutoRelaunch(cfg, false, false) {
		t.Fatal("expected active WAL to block relaunch")
	}

	// Simulate the conversation finishing later: the same PID must remain permanently exempt.
	if err := os.Remove(walPath); err != nil {
		t.Fatal(err)
	}
	now = now.Add(20 * time.Second)
	if rc.MaybeAutoRelaunch(cfg, false, false) {
		t.Fatal("expected previously WAL-exempted PID to never trigger a delayed relaunch")
	}
	if spawned != 0 {
		t.Fatalf("expected 0 spawns, got %d", spawned)
	}
}

func TestExecuteRelaunchHostGracefulExitAndSafetyAborts(t *testing.T) {
	t.Run("graceful SIGTERM exit launches app with CDP flag", func(t *testing.T) {
		checks := 0
		signaled := 0
		openedApp := ""
		err := executeRelaunchHostWith(555, "/Applications/Antigravity.app", relaunchHostOps{
			verifyPid: func(pid int, appPath string) bool { return pid == 555 && appPath == "/Applications/Antigravity.app" },
			terminate: func(pid int) error { signaled = pid; return nil },
			isAlive: func(pid int) bool {
				checks++
				return checks < 2
			},
			openApp:      func(appPath string) error { openedApp = appPath; return nil },
			sleep:        func(time.Duration) {},
			exitTimeout:  500 * time.Millisecond,
			pollInterval: 10 * time.Millisecond,
			settleDelay:  5 * time.Millisecond,
		})
		if err != nil {
			t.Fatalf("expected nil error, got %v", err)
		}
		if signaled != 555 {
			t.Fatalf("expected SIGTERM to PID 555, got %d", signaled)
		}
		if openedApp != "/Applications/Antigravity.app" {
			t.Fatalf("expected open for /Applications/Antigravity.app, got %q", openedApp)
		}
	})

	t.Run("timeout aborts cleanly without relaunching duplicate instance", func(t *testing.T) {
		opened := false
		err := executeRelaunchHostWith(556, "/Applications/Antigravity.app", relaunchHostOps{
			verifyPid:    func(int, string) bool { return true },
			terminate:    func(int) error { return nil },
			isAlive:      func(int) bool { return true },
			openApp:      func(string) error { opened = true; return nil },
			sleep:        func(time.Duration) {},
			exitTimeout:  30 * time.Millisecond,
			pollInterval: 10 * time.Millisecond,
			settleDelay:  5 * time.Millisecond,
		})
		if err == nil {
			t.Fatal("expected error when host did not exit within graceful timeout")
		}
		if opened {
			t.Fatal("must not call open when previous process failed to exit cleanly")
		}
	})

	t.Run("PID verification mismatch aborts without signaling or opening", func(t *testing.T) {
		signaled := false
		opened := false
		err := executeRelaunchHostWith(557, "/Applications/Antigravity.app", relaunchHostOps{
			verifyPid:    func(int, string) bool { return false },
			terminate:    func(int) error { signaled = true; return nil },
			isAlive:      func(int) bool { return true },
			openApp:      func(string) error { opened = true; return nil },
			sleep:        func(time.Duration) {},
			exitTimeout:  30 * time.Millisecond,
			pollInterval: 10 * time.Millisecond,
			settleDelay:  5 * time.Millisecond,
		})
		if err == nil {
			t.Fatal("expected error on PID verification mismatch")
		}
		if signaled || opened {
			t.Fatalf("expected no signal/open on mismatch, got signaled=%v opened=%v", signaled, opened)
		}
	})

	t.Run("open error is surfaced", func(t *testing.T) {
		wantErr := errors.New("open failed")
		err := executeRelaunchHostWith(558, "/Applications/Antigravity.app", relaunchHostOps{
			verifyPid:    func(int, string) bool { return true },
			terminate:    func(int) error { return nil },
			isAlive:      func(int) bool { return false },
			openApp:      func(string) error { return wantErr },
			sleep:        func(time.Duration) {},
			exitTimeout:  30 * time.Millisecond,
			pollInterval: 10 * time.Millisecond,
			settleDelay:  5 * time.Millisecond,
		})
		if !errors.Is(err, wantErr) {
			t.Fatalf("expected %v, got %v", wantErr, err)
		}
	})
}
