package daemon

import (
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/Spanless/AgyTheme/internal/shared"
	"github.com/Spanless/AgyTheme/internal/testkit"
)

func TestConfigWatcherTrashDetachAndSiblingIsolation(t *testing.T) {
	testkit.Isolate(t)
	trashDir := t.TempDir()
	var mu sync.Mutex
	var lastTrashed string
	seq := 0
	t.Cleanup(shared.SetTrashFuncForTest(func(absPath string) error {
		mu.Lock()
		defer mu.Unlock()
		seq++
		lastTrashed = filepath.Join(trashDir, strconv.Itoa(seq)+"-"+filepath.Base(absPath))
		return os.Rename(absPath, lastTrashed)
	}))

	root := t.TempDir()
	userDir := filepath.Join(root, "user")
	storeThemes := filepath.Join(root, "store", "themes")
	storeCache := filepath.Join(root, "store", "cache")
	for _, d := range []string{userDir, storeThemes, storeCache} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			t.Fatal(err)
		}
	}

	changes := make(chan struct{}, 16)
	stop, ok := startConfigWatcher([]string{userDir, storeThemes, root}, func() {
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
		time.Sleep(70 * time.Millisecond)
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

	testkit.Write(t, storeCache, map[string]string{"catalog.json": "{}"})
	select {
	case <-changes:
		t.Fatal("unwatched store/cache write woke config watcher")
	case <-time.After(120 * time.Millisecond):
	}

	packDir := filepath.Join(storeThemes, "ink")
	testkit.Write(t, packDir, map[string]string{"slots/chat.json": `{}`})
	awaitWake("slot file create")

	if err := shared.MoveToTrash(packDir); err != nil {
		t.Fatal(err)
	}
	awaitWake("trash removal")

	mu.Lock()
	detached := lastTrashed
	mu.Unlock()
	testkit.Write(t, detached, map[string]string{"slots/chat.json": `{"light":{"--theme-a":"#fff"}}`})
	select {
	case <-changes:
		t.Fatal("watcher leaked active watch onto trashed directory")
	case <-time.After(120 * time.Millisecond):
	}

	testkit.Write(t, userDir, map[string]string{"config.json": `{"theme":"washi"}`})
	awaitWake("live config edit")
}
