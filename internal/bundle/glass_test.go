package bundle

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The switch must leave no trace while it is off.
func TestLiquidGlassSwitch(t *testing.T) {
	build := func(config string) string {
		root := t.TempDir()
		if err := os.MkdirAll(filepath.Join(root, "user"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(root, "user", "config.json"), []byte(config), 0o644); err != nil {
			t.Fatal(err)
		}
		c := NewController(Options{RootDir: root, Source: EmbeddedSource()})
		c.RebuildIfNeeded()
		_, script, _ := c.State()
		return script
	}
	plain, off, on := build(`{}`), build(`{"liquidGlass":false}`), build(`{"liquidGlass":true}`)
	if plain == "" || plain != off || strings.Contains(off, "ag-liquid-glass") {
		t.Fatal("the glass switch changes the bundle while it is off")
	}
	if !strings.Contains(on, "ag-liquid-glass") || strings.Contains(on, "__AG_GLASS_TARGETS__") {
		t.Fatal("the glass runtime is missing or has no targets")
	}
}
