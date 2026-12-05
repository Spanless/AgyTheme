package daemon

import (
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Spanless/AgyTheme/internal/bundle"
)

func TestStartConfigWatcherDetectsInPlaceAndAtomicEdits(t *testing.T) {
	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "config.json")
	if err := os.WriteFile(cfgPath, []byte(`{"theme":"washi"}`), 0o644); err != nil {
		t.Fatal(err)
	}

	wakes := make(chan struct{}, 8)
	stop, ok := startConfigWatcher([]string{dir}, func() {
		select {
		case wakes <- struct{}{}:
		default:
		}
	})
	if !ok {
		t.Fatal("expected native config watcher to activate")
	}
	defer stop()

	waitWake := func(label string) {
		t.Helper()
		select {
		case <-wakes:
		case <-time.After(2 * time.Second):
			t.Fatalf("timed out waiting for %s event", label)
		}
	}

	// 1. In-place write
	if err := os.WriteFile(cfgPath, []byte(`{"theme":"eclipse"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	waitWake("in-place write")

	// 2. Atomic write + rename (WriteFileAtomic pattern)
	tmp := cfgPath + ".tmp"
	if err := os.WriteFile(tmp, []byte(`{"theme":"monolith"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(tmp, cfgPath); err != nil {
		t.Fatal(err)
	}
	waitWake("atomic rename")

	// 3. Burst coalescing
	for len(wakes) > 0 {
		<-wakes
	}
	var count atomic.Int32
	stop2, ok2 := startConfigWatcher([]string{dir}, func() {
		count.Add(1)
	})
	if !ok2 {
		t.Fatal("expected second watcher to activate")
	}
	for i := 0; i < 8; i++ {
		_ = os.WriteFile(cfgPath, []byte(`{"theme":"classic"}`), 0o644)
	}
	time.Sleep(150 * time.Millisecond)
	stop2()
	got := count.Load()
	if got < 1 || got > 2 {
		t.Fatalf("expected burst of 8 writes to coalesce into 1-2 callbacks, got %d", got)
	}
}

func TestPortFileWatcherIgnoresUnrelatedUserDataWrites(t *testing.T) {
	userData := t.TempDir()
	portFile := filepath.Join(userData, "DevToolsActivePort")

	wakes := make(chan struct{}, 4)
	stop, ok := startPortFileWatcher([]bundle.Endpoint{{Channel: "stable", PortFile: portFile}}, func() {
		select {
		case wakes <- struct{}{}:
		default:
		}
	})
	if !ok {
		t.Fatal("expected port file watcher to activate")
	}
	defer stop()

	// Unrelated Electron userData writes must NOT wake the daemon.
	if err := os.WriteFile(filepath.Join(userData, "Preferences"), []byte(`{"a":1}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(userData, "Local State"), []byte(`{"b":2}`), 0o644); err != nil {
		t.Fatal(err)
	}
	select {
	case <-wakes:
		t.Fatal("unrelated userData file write must not trigger port watcher")
	case <-time.After(150 * time.Millisecond):
	}

	// Creating DevToolsActivePort must wake immediately.
	if err := os.WriteFile(portFile, []byte("9222\n/devtools/browser/1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	select {
	case <-wakes:
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for DevToolsActivePort creation")
	}

	// Custom port file basename must also wake on create and in-place overwrite.
	customDir := t.TempDir()
	customPortFile := filepath.Join(customDir, "CustomDevToolsPort")
	wakes2 := make(chan struct{}, 4)
	stop2, ok2 := startPortFileWatcher([]bundle.Endpoint{{Channel: "stable", PortFile: customPortFile}}, func() {
		select {
		case wakes2 <- struct{}{}:
		default:
		}
	})
	if !ok2 {
		t.Fatal("expected custom port file watcher to activate")
	}
	defer stop2()
	if err := os.WriteFile(customPortFile, []byte("9333\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	select {
	case <-wakes2:
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for custom port file creation")
	}
}
