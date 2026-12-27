package cdp_test

import (
	"path/filepath"
	"testing"
	"time"

	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/Spanless/AgyTheme/internal/cdp"
	"github.com/Spanless/AgyTheme/internal/testkit"
)

// Relaunching closes the user's editor. Without a saved guard it could do so again and again.
func TestAutoRelaunchHappensOnceAndOnlyWithASavedGuard(t *testing.T) {
	dir := t.TempDir()
	testkit.Write(t, dir, map[string]string{"file": "not a folder"})
	now := time.Unix(1_700_000_000, 0)
	for _, tc := range []struct {
		name, guard        string
		optedIn, connected bool
		want               int
	}{
		{"cold start", filepath.Join(dir, "guard.json"), true, false, 1},
		{"again, same guard", filepath.Join(dir, "guard.json"), true, false, 0},
		{"guard cannot be saved", filepath.Join(dir, "file", "guard.json"), true, false, 0},
		{"already connected", filepath.Join(dir, "a.json"), true, true, 0},
		{"not opted in", filepath.Join(dir, "b.json"), false, false, 0},
	} {
		spawned := 0
		rc := cdp.NewRelaunchController()
		rc.GuardFile = tc.guard
		rc.Supported = func() bool { return true }
		rc.Now = func() time.Time { return now }
		rc.HasActivePort = func(*bundle.Endpoint) bool { return tc.connected }
		rc.ConversationsDir = func(string) string { return "" }
		rc.Logf = func(string, ...any) {}
		rc.Probe = func(string) []cdp.HostProc {
			return []cdp.HostProc{{Pid: 4242, Channel: "stable", AppPath: "/app/Antigravity", ElapsedSec: 5}}
		}
		rc.Spawn = func(cdp.HostProc) error { spawned++; return nil }
		cfg := bundle.ActiveConfig{Enabled: true, AutoRelaunch: tc.optedIn, Channel: "stable"}
		if ran := rc.MaybeAutoRelaunch(cfg, false, false); spawned != tc.want || ran != (tc.want == 1) {
			t.Errorf("%s: relaunched %d times, want %d", tc.name, spawned, tc.want)
		}
	}
}
