// Package testkit holds the fixtures tests share. Only _test.go files may import it.
package testkit

import (
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"testing"

	"github.com/Spanless/AgyTheme/internal/shared"
)

// Isolate keeps a test away from the machine it runs on. Every per-user location points at a temporary folder,
// settings from the environment are cleared, and nothing can reach the real trash.
func Isolate(t testing.TB) {
	t.Helper()
	home, bin := t.TempDir(), t.TempDir()
	for _, name := range []string{
		"HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "ProgramFiles", "TMPDIR", "TMP", "TEMP",
		"XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_RUNTIME_DIR",
	} {
		t.Setenv(name, home)
	}
	for _, name := range []string{
		"PLUGIN_DATA", "AGYTHEME_PLUGINS_DIR", "AGYTHEME_INSTALL_ID", "AGYTHEME_API_BASE_URL", "AGYTHEME_STORE_BASE_URL",
		"ANTIGRAVITY_LS_ADDRESS", "ANTIGRAVITY_CSRF_TOKEN",
	} {
		t.Setenv(name, "")
	}
	var mu sync.Mutex
	n := 0
	t.Cleanup(shared.SetTrashFuncForTest(func(path string) error {
		mu.Lock()
		defer mu.Unlock()
		n++
		return os.Rename(path, filepath.Join(bin, strconv.Itoa(n)))
	}))
}

// Palette is the shortest valid palette.json.
const Palette = `{
  "version": 2,
  "light": { "tokens": { "background": "#F6F0E2", "foreground": "#2E2417", "primary": "#2F6B5E" } },
  "dark": { "tokens": { "background": "#171A21", "foreground": "#E9E4D8", "primary": "#7FC4B2" } }
}`

// Scene is a valid hook.js that can be recognized by its marker.
func Scene(marker string) string {
	return "return { createLiveScene: function () { return { dispose: function () {} }; } }; // " + marker
}

// Theme returns the files of a valid theme with a scene. The scene marker is "scene-<id>".
func Theme(id string) map[string]string {
	return map[string]string{
		"theme.json":   `{"id":"` + id + `","name":"` + id + `","version":"1.0.0"}`,
		"palette.json": Palette,
		"hook.js":      Scene("scene-" + id),
	}
}

// Write creates files below dir. Names may contain slashes.
func Write(t testing.TB, dir string, files map[string]string) {
	t.Helper()
	for name, body := range files {
		path := filepath.Join(dir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

// Snapshot returns every file below dir with its contents, to show that a failed operation left nothing behind.
func Snapshot(t testing.TB, dir string) map[string]string {
	t.Helper()
	files := map[string]string{}
	err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		body, err := os.ReadFile(path)
		rel, _ := filepath.Rel(dir, path)
		files[filepath.ToSlash(rel)] = string(body)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return files
}

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// Client answers every request from h in memory, so no test opens a socket.
func Client(h http.HandlerFunc) *http.Client {
	return &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
		rec := httptest.NewRecorder()
		h(rec, r)
		res := rec.Result()
		res.Request = r
		return res, nil
	})}
}
