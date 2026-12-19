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

func TestStartConfigWatcherStoreThemesSwapTrashAndCacheIsolation(t *testing.T) {
	trashDir := t.TempDir()
	var trashMu sync.Mutex
	var lastTrashedDir string
	seq := 0
	t.Cleanup(shared.SetTrashFuncForTest(func(absPath string) error {
		trashMu.Lock()
		seq++
		dst := filepath.Join(trashDir, strconv.Itoa(seq)+"-"+filepath.Base(absPath))
		lastTrashedDir = dst
		trashMu.Unlock()
		return os.Rename(absPath, dst)
	}))

	rootDir := t.TempDir()
	userDir := filepath.Join(rootDir, "user")
	storeThemesDir := filepath.Join(rootDir, "store", "themes")
	storeCacheDir := filepath.Join(rootDir, "store", "cache")
	for _, d := range []string{userDir, storeThemesDir, storeCacheDir} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			t.Fatal(err)
		}
	}

	changes := make(chan struct{}, 16)
	stop, ok := startConfigWatcher([]string{userDir, storeThemesDir, rootDir}, func() {
		select {
		case changes <- struct{}{}:
		default:
		}
	})
	if !ok {
		t.Skip("OS config watcher unavailable on this platform")
	}
	defer stop()

	drainChanges := func() {
		time.Sleep(80 * time.Millisecond)
		for {
			select {
			case <-changes:
			default:
				return
			}
		}
	}
	awaitChange := func(label string) {
		t.Helper()
		select {
		case <-changes:
		case <-time.After(2 * time.Second):
			t.Fatalf("timed out waiting for watcher wake on %s", label)
		}
		drainChanges()
	}

	drainChanges()

	// 1. store/cache/ writes must NOT wake sidecar watcher
	if err := os.WriteFile(filepath.Join(storeCacheDir, "catalog.json"), []byte(`{"schemaVersion":1}`), 0o600); err != nil {
		t.Fatal(err)
	}
	select {
	case <-changes:
		t.Fatal("store/cache write must not wake config watcher")
	case <-time.After(120 * time.Millisecond):
	}

	// 2. Atomic install into store/themes/celadon
	staging1 := filepath.Join(storeThemesDir, ".staging-celadon-1")
	if err := os.MkdirAll(staging1, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(staging1, "hook.js"), []byte("// v1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	finalDir := filepath.Join(storeThemesDir, "celadon")
	if err := os.Rename(staging1, finalDir); err != nil {
		t.Fatal(err)
	}
	awaitChange("initial install")

	// 3. Atomic update swap (finalDir -> backupDir -> MoveToTrash, staging2 -> finalDir)
	staging2 := filepath.Join(storeThemesDir, ".staging-celadon-2")
	if err := os.MkdirAll(staging2, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(staging2, "hook.js"), []byte("// v2\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	backupDir := filepath.Join(storeThemesDir, ".backup-celadon-1")
	if err := os.Rename(finalDir, backupDir); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(staging2, finalDir); err != nil {
		t.Fatal(err)
	}
	if err := shared.MoveToTrash(backupDir); err != nil {
		t.Fatal(err)
	}
	awaitChange("atomic update")

	// 4. Trashed backup directory must NOT remain watched, whereas new finalDir/hook.js MUST wake watcher
	trashMu.Lock()
	trashedBackup := lastTrashedDir
	trashMu.Unlock()
	if err := os.WriteFile(filepath.Join(trashedBackup, "hook.js"), []byte("// mutated in trash\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	select {
	case <-changes:
		t.Fatal("watcher leaked active watch onto trashed backup directory")
	case <-time.After(120 * time.Millisecond):
	}

	if err := os.WriteFile(filepath.Join(finalDir, "hook.js"), []byte("// v2-edited-in-place\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	awaitChange("post-update in-place file edit")

	// 5. MoveToTrash uninstall (renaming directory out of store/themes into Trash) must wake watcher
	if err := shared.MoveToTrash(finalDir); err != nil {
		t.Fatal(err)
	}
	awaitChange("MoveToTrash uninstall")
}
