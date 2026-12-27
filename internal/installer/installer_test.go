package installer

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/Spanless/AgyTheme/internal/shared"
	"github.com/Spanless/AgyTheme/internal/testkit"
)

func TestMigrateLegacyDataDirPreservesConflicts(t *testing.T) {
	t.Run("preserves conflicting user files and cleans identical or copied ones", func(t *testing.T) {
		testkit.Isolate(t)
		legacy, target := LegacyTargetDir(), DefaultTargetDir()
		testkit.Write(t, legacy, map[string]string{
			"user/config.json":           `{"theme":"eclipse"}`,
			"user/custom.css":            "body{}",
			"user/themes/ink/theme.json": `{"id":"ink"}`,
			"state.json":                 `{"version":"0.4.0"}`,
		})
		testkit.Write(t, target, map[string]string{
			"user/config.json": `{"theme":"washi"}`,
			"user/custom.css":  "body{}",
		})
		if migrated, err := MigrateLegacyDataDir(target); err != nil || !migrated {
			t.Fatalf("MigrateLegacyDataDir = (%v, %v), want (true, nil)", migrated, err)
		}
		gotTarget := testkit.Snapshot(t, target)
		if gotTarget["user/config.json"] != `{"theme":"washi"}` || gotTarget["user/themes/ink/theme.json"] != `{"id":"ink"}` || gotTarget["state.json"] != `{"version":"0.4.0"}` {
			t.Fatalf("unexpected target snapshot: %v", gotTarget)
		}
		gotLegacy := testkit.Snapshot(t, legacy)
		if len(gotLegacy) != 1 || gotLegacy["user/config.json"] != `{"theme":"eclipse"}` {
			t.Fatalf("expected only conflicting config.json left in legacy dir, got %v", gotLegacy)
		}
	})

	t.Run("removes empty legacy dir after clean migration", func(t *testing.T) {
		testkit.Isolate(t)
		legacy, target := LegacyTargetDir(), DefaultTargetDir()
		testkit.Write(t, legacy, map[string]string{"user/config.json": `{"theme":"eclipse"}`})
		if migrated, err := MigrateLegacyDataDir(target); err != nil || !migrated {
			t.Fatalf("MigrateLegacyDataDir = (%v, %v), want (true, nil)", migrated, err)
		}
		if shared.FileExists(legacy) || testkit.Snapshot(t, target)["user/config.json"] != `{"theme":"eclipse"}` {
			t.Fatalf("clean migration did not move config or remove empty legacy dir")
		}
	})
}

func TestRefreshMCPServerStampIdempotency(t *testing.T) {
	testkit.Isolate(t)
	calls := 0
	prev := refreshMCPRPC
	refreshMCPRPC = func() error { calls++; return nil }
	t.Cleanup(func() { refreshMCPRPC = prev })

	bin := PluginBinary(PluginDir(DefaultPluginsDir()))
	testkit.Write(t, filepath.Dir(bin), map[string]string{filepath.Base(bin): "binary-v1"})

	if err := RefreshMCPServer(); err != nil || calls != 1 {
		t.Fatalf("RefreshMCPServer: err=%v calls=%d", err, calls)
	}
	if err := RefreshMCPServerOnce(); err != nil || calls != 1 {
		t.Fatalf("RefreshMCPServerOnce after RefreshMCPServer must not restart twice: err=%v calls=%d", err, calls)
	}

	testkit.Write(t, filepath.Dir(bin), map[string]string{filepath.Base(bin): "binary-v2-swapped"})
	if err := RefreshMCPServerOnce(); err != nil || calls != 2 {
		t.Fatalf("RefreshMCPServerOnce after binary swap must refresh once: err=%v calls=%d", err, calls)
	}
	if err := RefreshMCPServerOnce(); err != nil || calls != 2 {
		t.Fatalf("second RefreshMCPServerOnce on unchanged binary must be a no-op: err=%v calls=%d", err, calls)
	}
	if raw, err := os.ReadFile(mcpBinaryStampFile()); err != nil || len(raw) == 0 {
		t.Fatalf("expected persisted mcp binary stamp: %v", err)
	}
}
