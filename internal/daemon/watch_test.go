package daemon

import (
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/Spanless/AgyTheme/internal/shared"
)

func TestConfigWatcherDirectorySwapTrashDetachAndSiblingIsolation(t *testing.T) {
	trashDir := t.TempDir()
	var trashMu sync.Mutex
	var lastTrashed string
	seq := 0
	t.Cleanup(shared.SetTrashFuncForTest(func(absPath string) error {
		trashMu.Lock()
		seq++
		dst := filepath.Join(trashDir, strconv.Itoa(seq)+"-"+filepath.Base(absPath))
		lastTrashed = dst
		trashMu.Unlock()
		return os.Rename(absPath, dst)
	}))

	rootDir := t.TempDir()
	watchedA := filepath.Join(rootDir, "user")
	watchedB := filepath.Join(rootDir, "store", "themes")
	unwatchedSibling := filepath.Join(rootDir, "store", "cache")
	for _, d := range []string{watchedA, watchedB, unwatchedSibling} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			t.Fatal(err)
		}
	}

	changes := make(chan struct{}, 16)
	stop, ok := startConfigWatcher([]string{watchedA, watchedB, rootDir}, func() {
		select {
		case changes <- struct{}{}:
		default:
		}
	})
	if !ok {
		t.Skip("OS config watcher unavailable on this platform")
	}
	defer stop()

	drain := func() {
		time.Sleep(80 * time.Millisecond)
		for len(changes) > 0 {
			<-changes
		}
	}
	awaitWake := func(step string) {
		t.Helper()
		select {
		case <-changes:
		case <-time.After(2 * time.Second):
			t.Fatalf("timed out waiting for watcher wake on %s", step)
		}
		drain()
	}
	drain()

	// Unwatched sibling directories must not trigger spurious wakeups.
	if err := os.WriteFile(filepath.Join(unwatchedSibling, "catalog.json"), []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	select {
	case <-changes:
		t.Fatal("unwatched sibling write must not wake config watcher")
	case <-time.After(120 * time.Millisecond):
	}

	// Subdirectory creation, atomic replacement, and MoveToTrash detachment.
	packDir := filepath.Join(watchedB, "celadon")
	if err := os.MkdirAll(packDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(packDir, "hook.js"), []byte("// v1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	awaitWake("pack create")

	replacement := filepath.Join(t.TempDir(), "celadon-v2")
	if err := os.MkdirAll(replacement, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(replacement, "hook.js"), []byte("// v2\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := shared.MoveToTrash(packDir); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(replacement, packDir); err != nil {
		t.Fatal(err)
	}
	awaitWake("directory swap")

	// Edits inside the detached trashed directory must not wake watcher, while live packDir edits do.
	trashMu.Lock()
	detached := lastTrashed
	trashMu.Unlock()
	if err := os.WriteFile(filepath.Join(detached, "hook.js"), []byte("// trashed\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	select {
	case <-changes:
		t.Fatal("watcher leaked active watch onto trashed directory")
	case <-time.After(120 * time.Millisecond):
	}

	if err := os.WriteFile(filepath.Join(packDir, "hook.js"), []byte("// v2-edit\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	awaitWake("live edit")

	if err := shared.MoveToTrash(packDir); err != nil {
		t.Fatal(err)
	}
	awaitWake("trash removal")
}
