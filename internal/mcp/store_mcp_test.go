package mcp_test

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
	"github.com/Spanless/AgyTheme/internal/mcp"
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

type wireToolResult struct {
	IsError           bool            `json:"isError"`
	Content           []struct{ Text string `json:"text"` } `json:"content"`
	StructuredContent json.RawMessage `json:"structuredContent"`
}

func callStdioTool(t *testing.T, srv *mcp.Server, name string, args any) wireToolResult {
	t.Helper()
	reqBytes, err := json.Marshal(map[string]any{
		"jsonrpc": "2.0",
		"id":      1,
		"method":  "tools/call",
		"params":  map[string]any{"name": name, "arguments": args},
	})
	if err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	if err := mcp.ServeStdio(bytes.NewReader(append(reqBytes, '\n')), &out, srv); err != nil {
		t.Fatalf("ServeStdio(%s): %v", name, err)
	}
	var env struct {
		Error  *struct{ Message string `json:"message"` } `json:"error"`
		Result wireToolResult                              `json:"result"`
	}
	if err := json.Unmarshal(bytes.TrimSpace(out.Bytes()), &env); err != nil {
		t.Fatalf("unmarshal %s response: %v", name, err)
	}
	if env.Error != nil {
		t.Fatalf("%s json-rpc error: %s", name, env.Error.Message)
	}
	return env.Result
}

func startSyntheticStoreServer(t *testing.T, id, ver string) *httptest.Server {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, body := range map[string]string{
		"theme.json":   fmt.Sprintf(`{"id":%q,"name":"青瓷扩展","version":%q,"order":30}`, id, ver),
		"palette.json": mcpSyntheticPaletteJSON,
		"hook.js":      `return { createLiveScene: function () { return { dispose: function () {} }; } };`,
	} {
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
	zipBytes := buf.Bytes()
	sum := sha256.Sum256(zipBytes)
	assetName := fmt.Sprintf("theme-%s-%s.zip", id, ver)
	catBytes, _ := json.Marshal(store.Catalog{
		SchemaVersion: 1,
		Tag:           "themes-catalog",
		Themes: []store.CatalogTheme{{
			ID: id, Name: "青瓷扩展", Version: ver, Order: 30,
			Asset: assetName, SizeBytes: int64(len(zipBytes)), SHA256: hex.EncodeToString(sum[:]), HasScene: true,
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

func TestMCPStoreToolsPermissionGateHooksScopeAndOverrideFallback(t *testing.T) {
	redirectTrashForMCPTest(t)
	httpSrv := startSyntheticStoreServer(t, "celadon", "1.0.0")

	rootDir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(rootDir, "user"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(rootDir, "user", "config.json"), []byte(`{"features":{"customJs":false}}`), 0o600); err != nil {
		t.Fatal(err)
	}

	api := &pane.API{
		RootDir: rootDir,
		Source:  bundle.EmbeddedSource(),
		Store:   store.New(store.Config{RootDir: rootDir, BaseURL: httpSrv.URL}),
	}
	srv := mcp.NewServer(api, bundle.NewStudioPage(api.Source))

	if catRes := callStdioTool(t, srv, "studio_store_catalog", map[string]any{"force": true}); catRes.IsError {
		t.Fatalf("studio_store_catalog error: %s", string(catRes.StructuredContent))
	}

	type storeMutationPayload struct {
		Hooks    map[string]string   `json:"hooks"`
		Catalog  store.CatalogResult `json:"catalog"`
		Settings pane.SettingsView   `json:"settings"`
	}

	// 1. Legacy features.customJs=false blocks official hook.js in Studio and sets HasBlockedScene.
	instOffRes := callStdioTool(t, srv, "studio_store_install", map[string]any{"id": "celadon"})
	if instOffRes.IsError {
		t.Fatalf("studio_store_install error: %s", string(instOffRes.StructuredContent))
	}
	var instOff storeMutationPayload
	if err := json.Unmarshal(instOffRes.StructuredContent, &instOff); err != nil {
		t.Fatal(err)
	}
	if len(instOff.Hooks) != 0 || instOff.Settings.Config.Modules["customJs"] {
		t.Fatalf("expected gated hooks when legacy features.customJs=false, got hooks=%v", instOff.Hooks)
	}
	foundBlocked := false
	for _, th := range instOff.Settings.Themes {
		if th.ID == "celadon" && th.Source == "official" && !th.HasScene && th.HasBlockedScene {
			foundBlocked = true
		}
	}
	if !foundBlocked {
		t.Fatal("expected blocked official celadon manifest")
	}

	// 2. Enabling customJs=true returns only celadon's hook on install.
	_ = callStdioTool(t, srv, "studio_save_settings", map[string]any{
		"theme":   "celadon",
		"modules": map[string]bool{"customJs": true},
	})
	instOnRes := callStdioTool(t, srv, "studio_store_install", map[string]any{"id": "celadon"})
	var instOn storeMutationPayload
	if err := json.Unmarshal(instOnRes.StructuredContent, &instOn); err != nil {
		t.Fatal(err)
	}
	if len(instOn.Hooks) != 1 || !strings.Contains(instOn.Hooks["celadon"], "createLiveScene") {
		t.Fatalf("expected only celadon hook, got %v", instOn.Hooks)
	}

	// 3. Uninstalling official celadon preserves active theme when user/themes/celadon override exists, and resets otherwise.
	overrideDir := filepath.Join(rootDir, "user", "themes", "celadon")
	if err := os.MkdirAll(overrideDir, 0o755); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(overrideDir, "theme.json"), []byte(`{"id":"celadon","name":"用户青瓷","version":"9.9.9","order":30}`), 0o644)
	_ = os.WriteFile(filepath.Join(overrideDir, "palette.json"), []byte(mcpSyntheticPaletteJSON), 0o644)

	var unKeep storeMutationPayload
	_ = json.Unmarshal(callStdioTool(t, srv, "studio_store_uninstall", map[string]any{"id": "celadon"}).StructuredContent, &unKeep)
	if unKeep.Settings.Config.Theme != "celadon" {
		t.Fatalf("expected user override to keep active theme celadon, got %q", unKeep.Settings.Config.Theme)
	}

	if err := shared.MoveToTrash(overrideDir); err != nil {
		t.Fatal(err)
	}
	_ = callStdioTool(t, srv, "studio_store_install", map[string]any{"id": "celadon"})
	_ = callStdioTool(t, srv, "studio_save_settings", map[string]any{"theme": "celadon"})

	// Re-create user/themes/celadon override over installed store/themes/celadon, then uninstall source="user":
	// must trash only user/themes/celadon, keep theme="celadon", clear overriddenByUser, and deliver revealed official hook.
	if err := os.MkdirAll(overrideDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(overrideDir, "theme.json"), []byte(`{"id":"celadon","name":"用户覆盖青瓷","version":"9.9.9","order":30}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(overrideDir, "palette.json"), []byte(mcpSyntheticPaletteJSON), 0o644); err != nil {
		t.Fatal(err)
	}

	unUserOverrideRes := callStdioTool(t, srv, "studio_store_uninstall", map[string]any{
		"id":     "celadon",
		"source": "user",
		"known":  map[string]string{},
	})
	if unUserOverrideRes.IsError {
		t.Fatalf("uninstall user override failed: %s", string(unUserOverrideRes.StructuredContent))
	}
	var unUserOverride storeMutationPayload
	if err := json.Unmarshal(unUserOverrideRes.StructuredContent, &unUserOverride); err != nil {
		t.Fatal(err)
	}
	if unUserOverride.Settings.Config.Theme != "celadon" {
		t.Fatalf("expected underlying official celadon to remain active, got %q", unUserOverride.Settings.Config.Theme)
	}
	if !strings.Contains(unUserOverride.Hooks["celadon"], "createLiveScene") {
		t.Fatalf("expected revealed official celadon hook on user-override uninstall, got %v", unUserOverride.Hooks)
	}
	if len(unUserOverride.Catalog.Themes) != 1 || unUserOverride.Catalog.Themes[0].OverriddenByUser {
		t.Fatalf("expected catalog OverriddenByUser=false after user-override uninstall, got %+v", unUserOverride.Catalog.Themes)
	}

	var unFallback storeMutationPayload
	if err := json.Unmarshal(callStdioTool(t, srv, "studio_store_uninstall", map[string]any{"id": "celadon"}).StructuredContent, &unFallback); err != nil {
		t.Fatal(err)
	}
	if unFallback.Settings.Config.Theme != bundle.DefaultTheme {
		t.Fatalf("expected active theme fallback to %q, got %q", bundle.DefaultTheme, unFallback.Settings.Config.Theme)
	}

	// Standalone active user custom theme falls back to DefaultTheme on source="user" uninstall;
	// broken user theme directory can also be uninstalled, while missing user override of builtin fails closed.
	standaloneDir := filepath.Join(rootDir, "user", "themes", "custom-ink")
	brokenDir := filepath.Join(rootDir, "user", "themes", "broken-pack")
	if err := os.MkdirAll(standaloneDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(brokenDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(standaloneDir, "theme.json"), []byte(`{"id":"custom-ink","name":"自定水墨","version":"1.0.0","order":40}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(standaloneDir, "palette.json"), []byte(mcpSyntheticPaletteJSON), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(brokenDir, "theme.json"), []byte(`{"broken":`), 0o644); err != nil {
		t.Fatal(err)
	}

	_ = callStdioTool(t, srv, "studio_save_settings", map[string]any{"theme": "custom-ink"})
	var unStandalone storeMutationPayload
	unStandaloneRes := callStdioTool(t, srv, "studio_store_uninstall", map[string]any{"id": "custom-ink", "source": "user"})
	if unStandaloneRes.IsError {
		t.Fatalf("uninstall standalone custom theme failed: %s", string(unStandaloneRes.StructuredContent))
	}
	if err := json.Unmarshal(unStandaloneRes.StructuredContent, &unStandalone); err != nil {
		t.Fatal(err)
	}
	if unStandalone.Settings.Config.Theme != bundle.DefaultTheme {
		t.Fatalf("expected standalone user theme fallback to %q, got %q", bundle.DefaultTheme, unStandalone.Settings.Config.Theme)
	}
	if len(unStandalone.Settings.ThemeErrors) != 1 || unStandalone.Settings.ThemeErrors[0].ID != "broken-pack" {
		t.Fatalf("expected broken-pack in ThemeErrors before uninstall, got %+v", unStandalone.Settings.ThemeErrors)
	}

	var unBroken storeMutationPayload
	unBrokenRes := callStdioTool(t, srv, "studio_store_uninstall", map[string]any{"id": "broken-pack", "source": "user"})
	if unBrokenRes.IsError {
		t.Fatalf("uninstall broken custom theme failed: %s", string(unBrokenRes.StructuredContent))
	}
	if err := json.Unmarshal(unBrokenRes.StructuredContent, &unBroken); err != nil {
		t.Fatal(err)
	}
	if len(unBroken.Settings.ThemeErrors) != 0 {
		t.Fatalf("expected ThemeErrors cleared after uninstalling broken-pack, got %+v", unBroken.Settings.ThemeErrors)
	}

	if missingBuiltin := callStdioTool(t, srv, "studio_store_uninstall", map[string]any{"id": "washi", "source": "user"}); !missingBuiltin.IsError {
		t.Fatal("expected uninstalling non-existent user/themes/washi to return IsError=true")
	}
}

func TestMCPStoreConcurrentSaveUninstallAndSync(t *testing.T) {
	redirectTrashForMCPTest(t)
	httpSrv := startSyntheticStoreServer(t, "celadon", "1.0.0")

	rootDir := t.TempDir()
	api := &pane.API{
		RootDir: rootDir,
		Source:  bundle.EmbeddedSource(),
		Store:   store.New(store.Config{RootDir: rootDir, BaseURL: httpSrv.URL}),
	}
	srv := mcp.NewServer(api, bundle.NewStudioPage(api.Source))
	_ = callStdioTool(t, srv, "studio_store_catalog", map[string]any{"force": true})
	_ = callStdioTool(t, srv, "studio_store_install", map[string]any{"id": "celadon"})

	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := 0; i < 10; i++ {
			_ = callStdioTool(t, srv, "studio_store_uninstall", map[string]any{"id": "celadon"})
			_ = callStdioTool(t, srv, "studio_store_install", map[string]any{"id": "celadon"})
		}
		_ = callStdioTool(t, srv, "studio_store_uninstall", map[string]any{"id": "celadon"})
	}()

	for w := 0; w < 2; w++ {
		wg.Add(1)
		go func(worker int) {
			defer wg.Done()
			themes := []string{"celadon", "eclipse", "washi"}
			for i := 0; i < 15; i++ {
				_ = callStdioTool(t, srv, "studio_save_settings", map[string]any{
					"theme":   themes[(i+worker)%len(themes)],
					"modules": map[string]bool{"customJs": i%2 == 0},
				})
			}
		}(w)
	}

	for r := 0; r < 2; r++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			cursor := ""
			for i := 0; i < 20; i++ {
				res := callStdioTool(t, srv, "studio_sync_themes", map[string]any{"cursor": cursor})
				if res.IsError {
					t.Errorf("studio_sync_themes error: %s", string(res.StructuredContent))
					return
				}
				var payload struct {
					Cursor   string             `json:"cursor"`
					Settings *pane.SettingsView `json:"settings"`
				}
				if err := json.Unmarshal(res.StructuredContent, &payload); err == nil {
					if payload.Cursor != "" {
						cursor = payload.Cursor
					}
					if payload.Settings != nil && payload.Settings.Config.Theme == bundle.FallbackTheme {
						t.Errorf("transient FallbackTheme (%q) leaked during concurrent store swap", payload.Settings.Config.Theme)
						return
					}
				}
			}
		}()
	}
	wg.Wait()

	var rawCfg map[string]any
	if shared.ReadJSONFile(filepath.Join(rootDir, "user", "config.json"), &rawCfg) {
		if persisted, _ := rawCfg["theme"].(string); persisted == "celadon" {
			t.Fatalf("uninstalled theme %q remained persisted in user/config.json", persisted)
		}
	}
}
