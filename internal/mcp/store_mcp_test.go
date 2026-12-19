package mcp

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/Spanless/AgyTheme/internal/pane"
	"github.com/Spanless/AgyTheme/internal/shared"
	"github.com/Spanless/AgyTheme/internal/store"
)

func redirectTrashForMCPTest(t *testing.T) {
	t.Helper()
	trashDir := t.TempDir()
	var mu sync.Mutex
	seq := 0
	t.Cleanup(shared.SetTrashFuncForTest(func(absPath string) error {
		mu.Lock()
		seq++
		n := seq
		mu.Unlock()
		return os.Rename(absPath, filepath.Join(trashDir, strconv.Itoa(n)+"-"+filepath.Base(absPath)))
	}))
}

const mcpSyntheticPaletteJSON = `{
  "version": 2,
  "traits": { "borderStyle": "borderless" },
  "light": {
    "base": {
      "surfaces": {
        "shell": "#E7F0ED", "background": "#F5FAF8", "card": "#EDF5F2", "popover": "#F9FCFB",
        "secondary": "#E2ECE8", "muted": "#EAF2EF", "sidebarSecondary": "#DCE9E4", "sidebarMuted": "#E2EEE9"
      },
      "ink": { "foreground": "#162A27", "secondary": "#334E4A", "muted": "#4A6560", "placeholder": "#607B76" },
      "brand": {
        "primary": "#1E6B61", "primaryForeground": "#FFFFFF", "accent": "#1E6B61", "accentForeground": "#FFFFFF",
        "link": "#185C53", "error": "#A62B38", "warning": "#8A5000", "success": "#1B6652"
      }
    }
  },
  "dark": {
    "base": {
      "surfaces": {
        "shell": "#0E1716", "background": "#142120", "card": "#1A2B29", "popover": "#1F3330",
        "secondary": "#213633", "muted": "#182826", "sidebarSecondary": "#1E3230", "sidebarMuted": "#162624"
      },
      "ink": { "foreground": "#E5F2EF", "secondary": "#B9D1CC", "muted": "#93B0AA", "placeholder": "#76938D" },
      "brand": {
        "primary": "#6CC9BC", "primaryForeground": "#0C1817", "accent": "#6CC9BC", "accentForeground": "#0C1817",
        "link": "#7AD4C8", "error": "#FF9BA5", "warning": "#F2C063", "success": "#6CC9BC"
      }
    }
  }
}`

func makeSyntheticMCPPackZip(t *testing.T, id, version string) ([]byte, string) {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	files := map[string]string{
		"theme.json":   fmt.Sprintf(`{"id":%q,"name":"青瓷扩展","version":%q,"order":30}`, id, version),
		"palette.json": mcpSyntheticPaletteJSON,
		"hook.js":      `return { createLiveScene: function () { return { dispose: function () {} }; } };`,
	}
	for name, body := range files {
		w, err := zw.Create(id + "/" + name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	b := buf.Bytes()
	sum := sha256.Sum256(b)
	return b, hex.EncodeToString(sum[:])
}

func writeSyntheticUserThemeDir(t *testing.T, rootDir, id, title string) string {
	t.Helper()
	dir := filepath.Join(rootDir, "user", "themes", id)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "theme.json"), []byte(fmt.Sprintf(`{"id":%q,"name":%q,"version":"9.9.9","order":30}`, id, title)), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "palette.json"), []byte(mcpSyntheticPaletteJSON), 0o644); err != nil {
		t.Fatal(err)
	}
	return dir
}

func callMCPToolForTest(t *testing.T, srv *Server, name string, args any) callToolResult {
	t.Helper()
	rawArgs, _ := json.Marshal(args)
	params, _ := json.Marshal(map[string]any{"name": name, "arguments": json.RawMessage(rawArgs)})
	res, rpcErr, _ := srv.handleToolsCall(params)
	if rpcErr != nil {
		t.Fatalf("%s rpc error: %+v", name, rpcErr)
	}
	ctr, ok := res.(callToolResult)
	if !ok {
		t.Fatalf("%s unexpected result type: %T", name, res)
	}
	return ctr
}

func startSyntheticStoreServer(t *testing.T, id, ver string) *httptest.Server {
	t.Helper()
	zipBytes, shaHex := makeSyntheticMCPPackZip(t, id, ver)
	assetName := fmt.Sprintf("theme-%s-%s.zip", id, ver)
	catBytes, _ := json.Marshal(store.Catalog{
		SchemaVersion: 1,
		Tag:           "themes-catalog",
		Themes: []store.CatalogTheme{{
			ID:        id,
			Name:      "青瓷扩展",
			Version:   ver,
			Order:     30,
			Asset:     assetName,
			SizeBytes: int64(len(zipBytes)),
			SHA256:    shaHex,
			HasScene:  true,
		}},
	})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch strings.TrimPrefix(r.URL.Path, "/") {
		case store.CatalogFileName:
			_, _ = w.Write(catBytes)
		case assetName:
			_, _ = w.Write(zipBytes)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestMCPStoreToolsLegacyFeaturesGateHooksScopeAndOverrideFallback(t *testing.T) {
	redirectTrashForMCPTest(t)
	httpSrv := startSyntheticStoreServer(t, "celadon", "1.0.0")

	rootDir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(rootDir, "user"), 0o755); err != nil {
		t.Fatal(err)
	}
	// Legacy features.customJs=false (without modules.customJs) must gate official hook.js in Studio just like Host
	if err := os.WriteFile(filepath.Join(rootDir, "user", "config.json"), []byte(`{"features":{"customJs":false}}`), 0o600); err != nil {
		t.Fatal(err)
	}

	api := &pane.API{
		RootDir: rootDir,
		Source:  bundle.EmbeddedSource(),
		Store:   store.New(store.Config{RootDir: rootDir, BaseURL: httpSrv.URL}),
	}
	srv := NewServer(api, bundle.NewStudioPage(api.Source))

	catRes := callMCPToolForTest(t, srv, "studio_store_catalog", map[string]any{"force": true})
	if catRes.IsError {
		t.Fatalf("studio_store_catalog error: %+v", catRes)
	}

	// 1. Install while legacy features.customJs=false -> hooks must be empty and HasBlockedScene=true
	instOff := callMCPToolForTest(t, srv, "studio_store_install", map[string]any{"id": "celadon"})
	if instOff.IsError {
		t.Fatalf("studio_store_install error: %+v", instOff)
	}
	instOffMap := instOff.StructuredContent.(map[string]any)
	if hooksOff := instOffMap["hooks"].(map[string]string); len(hooksOff) != 0 {
		t.Fatalf("expected empty hooks on install when legacy features.customJs=false, got keys=%v", hooksOff)
	}
	settingsOff := instOffMap["settings"].(pane.SettingsView)
	if settingsOff.Config.Modules["customJs"] {
		t.Fatal("SettingsView.Config.Modules[customJs] must honor legacy features.customJs=false")
	}
	foundBlocked := false
	for _, th := range settingsOff.Themes {
		if th.ID == "celadon" {
			if th.Source != "official" || th.HasScene || !th.HasBlockedScene {
				t.Fatalf("expected blocked official scene manifest, got %+v", th)
			}
			foundBlocked = true
		}
	}
	if !foundBlocked {
		t.Fatal("celadon missing from settings.themes")
	}

	// 2. Enable customJs=true and reinstall -> studio_store_install returns ONLY celadon's hook (no built-in hooks)
	saveRes := callMCPToolForTest(t, srv, "studio_save_settings", map[string]any{
		"theme":   "celadon",
		"modules": map[string]bool{"customJs": true},
	})
	if saveRes.IsError {
		t.Fatalf("studio_save_settings error: %+v", saveRes)
	}
	instOn := callMCPToolForTest(t, srv, "studio_store_install", map[string]any{"id": "celadon"})
	if instOn.IsError {
		t.Fatalf("re-install error: %+v", instOn)
	}
	hooksOn := instOn.StructuredContent.(map[string]any)["hooks"].(map[string]string)
	if len(hooksOn) != 1 || !strings.Contains(hooksOn["celadon"], "createLiveScene") {
		t.Fatalf("studio_store_install should return only the installed pack hook, got len=%d hooks=%v", len(hooksOn), hooksOn)
	}

	// 3. When user/themes/celadon override exists, uninstalling store/themes/celadon MUST preserve active theme "celadon"
	userOverrideDir := writeSyntheticUserThemeDir(t, rootDir, "celadon", "用户青瓷覆盖")
	unWithOverride := callMCPToolForTest(t, srv, "studio_store_uninstall", map[string]any{"id": "celadon"})
	if unWithOverride.IsError {
		t.Fatalf("uninstall with override error: %+v", unWithOverride)
	}
	unWithOverrideMap := unWithOverride.StructuredContent.(map[string]any)
	if unHooks := unWithOverrideMap["hooks"].(map[string]string); len(unHooks) != 0 {
		t.Fatalf("studio_store_uninstall must return empty hooks map, got %v", unHooks)
	}
	settingsKeep := unWithOverrideMap["settings"].(pane.SettingsView)
	if settingsKeep.Config.Theme != "celadon" {
		t.Fatalf("active theme must remain celadon when user/themes/celadon override exists, got %q", settingsKeep.Config.Theme)
	}

	// 4. Remove user override, reinstall official celadon, activate, and uninstall -> resets active theme to DefaultTheme
	if err := shared.MoveToTrash(userOverrideDir); err != nil {
		t.Fatal(err)
	}
	if r := callMCPToolForTest(t, srv, "studio_store_install", map[string]any{"id": "celadon"}); r.IsError {
		t.Fatalf("reinstall failed: %+v", r)
	}
	if r := callMCPToolForTest(t, srv, "studio_save_settings", map[string]any{"theme": "celadon"}); r.IsError {
		t.Fatalf("activate celadon failed: %+v", r)
	}
	unFinal := callMCPToolForTest(t, srv, "studio_store_uninstall", map[string]any{"id": "celadon"})
	if unFinal.IsError {
		t.Fatalf("final uninstall failed: %+v", unFinal)
	}
	settingsFinal := unFinal.StructuredContent.(map[string]any)["settings"].(pane.SettingsView)
	if settingsFinal.Config.Theme != bundle.DefaultTheme {
		t.Fatalf("expected active theme fallback to %q, got %q", bundle.DefaultTheme, settingsFinal.Config.Theme)
	}
}

func TestMCPStoreConcurrentSaveUninstallAndSyncRace(t *testing.T) {
	redirectTrashForMCPTest(t)
	httpSrv := startSyntheticStoreServer(t, "celadon", "1.0.0")

	rootDir := t.TempDir()
	api := &pane.API{
		RootDir: rootDir,
		Source:  bundle.EmbeddedSource(),
		Store:   store.New(store.Config{RootDir: rootDir, BaseURL: httpSrv.URL}),
	}
	srv := NewServer(api, bundle.NewStudioPage(api.Source))
	_ = callMCPToolForTest(t, srv, "studio_store_catalog", map[string]any{"force": true})
	_ = callMCPToolForTest(t, srv, "studio_store_install", map[string]any{"id": "celadon"})

	var wg sync.WaitGroup
	// Writer 1: install/uninstall loop
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := 0; i < 12; i++ {
			_ = callMCPToolForTest(t, srv, "studio_store_uninstall", map[string]any{"id": "celadon"})
			_ = callMCPToolForTest(t, srv, "studio_store_install", map[string]any{"id": "celadon"})
		}
		// End uninstalled so we can verify uninstalled theme ID is never left persisted in user/config.json
		_ = callMCPToolForTest(t, srv, "studio_store_uninstall", map[string]any{"id": "celadon"})
	}()

	// Writer 2: concurrent SaveSettings attempting celadon / eclipse + customJs toggles
	for w := 0; w < 2; w++ {
		wg.Add(1)
		go func(worker int) {
			defer wg.Done()
			themes := []string{"celadon", "eclipse", "washi"}
			for i := 0; i < 18; i++ {
				pick := themes[(i+worker)%len(themes)]
				_ = callMCPToolForTest(t, srv, "studio_save_settings", map[string]any{
					"theme":   pick,
					"modules": map[string]bool{"customJs": i%2 == 0},
				})
			}
		}(w)
	}

	// Reader: concurrent studio_sync_themes polling
	for r := 0; r < 2; r++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			cursor := ""
			for i := 0; i < 24; i++ {
				res := callMCPToolForTest(t, srv, "studio_sync_themes", map[string]any{"cursor": cursor})
				if res.IsError {
					t.Errorf("studio_sync_themes unexpected error: %+v", res)
					return
				}
				if m, ok := res.StructuredContent.(map[string]any); ok {
					if c, ok := m["cursor"].(string); ok {
						cursor = c
					}
					if sv, ok := m["settings"].(pane.SettingsView); ok && sv.Config.Theme == bundle.FallbackTheme {
						t.Errorf("transient FallbackTheme (%q) leaked during concurrent store swap/uninstall", sv.Config.Theme)
						return
					}
				}
			}
		}()
	}
	wg.Wait()

	// Final invariant: since celadon ended uninstalled (and no user override exists), raw config.json must NOT persist "celadon"!
	var rawCfg map[string]any
	if shared.ReadJSONFile(filepath.Join(rootDir, "user", "config.json"), &rawCfg) {
		if persisted, _ := rawCfg["theme"].(string); persisted == "celadon" {
			t.Fatalf("TOCTOU regression: uninstalled theme %q remained persisted in user/config.json", persisted)
		}
	}
}
