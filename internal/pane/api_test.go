package pane

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/Spanless/AgyTheme/internal/metrics"
	"github.com/Spanless/AgyTheme/internal/shared"
	"github.com/Spanless/AgyTheme/internal/updater"
)

func strPtr(s string) *string { return &s }
func boolPtr(b bool) *bool    { return &b }

func TestSettingsMethodsPreserveUnknownKeysAndInstalledFeatures(t *testing.T) {
	rootDir := t.TempDir()
	pluginDir := t.TempDir()
	userDir := filepath.Join(rootDir, "user")
	if err := os.MkdirAll(userDir, 0o755); err != nil {
		t.Fatal(err)
	}
	initialCfg := `{"enabled":true,"preset":"light","contextLimit":256000,"modules":{"theme":true,"i18n":true,"metrics":true,"zoomShortcuts":true}}`
	if err := os.WriteFile(filepath.Join(userDir, "config.json"), []byte(initialCfg), 0o644); err != nil {
		t.Fatal(err)
	}
	st := bundle.InstallState{Version: "0.4.0", Features: map[string]bool{"theme": true, "i18n": false, "metrics": true, "fixes": true}}
	if err := os.WriteFile(filepath.Join(rootDir, "state.json"), shared.MarshalPretty(st, "  "), 0o644); err != nil {
		t.Fatal(err)
	}

	changed := 0
	openedDir := ""
	api := &API{
		RootDir: rootDir,
		Updater: updater.New(updater.Config{CurrentVersion: "0.4.0", PluginDir: pluginDir, RootDir: rootDir}),
		OnConfigChanged: func() {
			changed++
		},
		Doctor: func() DoctorStatus {
			return DoctorStatus{OK: true, Summary: "运行正常 · CDP 已连接", CdpReachable: true}
		},
		OpenDir: func(dir string) error {
			openedDir = dir
			return nil
		},
	}

	view, err := api.SaveSettings(SettingsPatch{
		TelemetryLayout:    strPtr("detailed"),
		TelemetryCacheMode: strPtr("step"),
		DynamicBackground:  boolPtr(false),
		Modules:            map[string]bool{"metrics": false},
	})
	if err != nil {
		t.Fatalf("SaveSettings: %v", err)
	}
	if changed != 1 {
		t.Fatalf("expected OnConfigChanged once, got %d", changed)
	}
	if view.InstalledFeatures["i18n"] != false || !view.InstalledFeatures["theme"] {
		t.Fatalf("unexpected installedFeatures: %+v", view.InstalledFeatures)
	}
	if view.Config.DynamicBackground {
		t.Fatalf("ReadSettings must report dynamicBackground=false after saving it")
	}

	var saved map[string]any
	if !shared.ReadJSONFile(filepath.Join(userDir, "config.json"), &saved) {
		t.Fatal("failed reading saved config.json")
	}
	if saved["preset"] != "light" || saved["telemetryLayout"] != "detailed" || saved["telemetryCacheMode"] != "step" {
		t.Fatalf("unexpected saved fields: %+v", saved)
	}
	if saved["dynamicBackground"] != false {
		t.Fatalf("dynamicBackground not persisted: %+v", saved)
	}
	if saved["contextLimit"] != float64(256000) {
		t.Fatalf("contextLimit was lost: %+v", saved)
	}
	savedMods := saved["modules"].(map[string]any)
	if savedMods["zoomShortcuts"] != true || savedMods["metrics"] != false {
		t.Fatalf("unexpected modules: %+v", savedMods)
	}

	doc := api.DoctorStatus()
	if !doc.OK || !doc.CdpReachable {
		t.Fatalf("unexpected DoctorStatus: %+v", doc)
	}
	dir, err := api.OpenUserDir()
	if err != nil || dir != userDir || openedDir != userDir {
		t.Fatalf("OpenUserDir: dir=%q opened=%q err=%v", dir, openedDir, err)
	}
}

func TestLegacyStudioHTTPRoutesAreNotExposedOnSidecarPane(t *testing.T) {
	api := &API{RootDir: t.TempDir()}
	h := NewHandlerWithAPI(bundle.NewPanePage(bundle.EmbeddedSource()), token, api)

	for _, tc := range []struct{ method, path string }{
		{http.MethodGet, "/api/settings"},
		{http.MethodPost, "/api/settings"},
		{http.MethodGet, "/api/themes"},
		{http.MethodGet, "/api/doctor"},
		{http.MethodPost, "/api/relaunch"},
		{http.MethodPost, "/api/update/check"},
		{http.MethodPost, "/api/update/apply"},
		{http.MethodGet, "/api/update/status"},
		{http.MethodPost, "/api/rollback"},
		{http.MethodPost, "/api/open-dir"},
		{http.MethodGet, "/studio"},
	} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(tc.method, tc.path, nil)
		req.Header.Set("x-sidecar-token", token)
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusNotFound {
			t.Errorf("%s %s: got %d, want 404", tc.method, tc.path, rec.Code)
		}
	}
}

func TestDirectMetricsAndSSEEndpoints(t *testing.T) {
	watched := ""
	sample := &metrics.Payload{Cid: "cid-1", CascadeID: "cid-1", HasData: true, Sig: "sig-1"}
	api := &API{
		RootDir:  t.TempDir(),
		WatchCid: func(cid string) { watched = cid },
		Metrics: func(cid string) (*metrics.Payload, bool) {
			if cid == "cid-1" {
				return sample, true
			}
			return nil, false
		},
		Subscribe: func() (<-chan string, func()) {
			ch := make(chan string, 1)
			return ch, func() {}
		},
	}
	h := NewHandlerWithAPI(bundle.NewPanePage(bundle.EmbeddedSource()), token, api)

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/metrics?cid=cid-1", nil)
	req.Header.Set("x-sidecar-token", token)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || watched != "cid-1" || !strings.Contains(rec.Body.String(), `"sig-1"`) {
		t.Fatalf("GET /api/metrics: %d watched=%q body=%s", rec.Code, watched, rec.Body.String())
	}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/metrics/stream?cid=cid-1&token="+token, nil).WithContext(ctx)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Header().Get("Content-Type"), "text/event-stream") ||
		!strings.Contains(rec.Body.String(), "event: metrics") {
		t.Fatalf("GET /api/metrics/stream: %d ct=%q body=%s", rec.Code, rec.Header().Get("Content-Type"), rec.Body.String())
	}

	// Empty or whitespace-only cid must be rejected with 400 before consuming an SSE slot.
	for _, path := range []string{"/api/metrics/stream?token=" + token, "/api/metrics/stream?cid=%20%20&token=" + token} {
		rec = httptest.NewRecorder()
		req = httptest.NewRequest(http.MethodGet, path, nil)
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("GET %s: got %d, want 400", path, rec.Code)
		}
	}
}

func openTestStream(t *testing.T, ctx context.Context, baseURL, cid string) (*http.Response, *bufio.Reader) {
	t.Helper()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, baseURL+"/api/metrics/stream?cid="+cid+"&token="+token, nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	br := bufio.NewReader(resp.Body)
	line, err := br.ReadString('\n')
	if err != nil || !strings.Contains(line, "event: ping") {
		resp.Body.Close()
		t.Fatalf("stream %s initial event: line=%q err=%v", cid, line, err)
	}
	return resp, br
}

func TestMetricsStreamEvictsOldestBeyondCap(t *testing.T) {
	api := &API{
		RootDir:    t.TempDir(),
		MaxStreams: 2,
		Subscribe: func() (<-chan string, func()) {
			ch := make(chan string, 1)
			return ch, func() {}
		},
	}
	srv := httptest.NewServer(NewHandlerWithAPI(bundle.NewPanePage(bundle.EmbeddedSource()), token, api))
	defer srv.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	r1, br1 := openTestStream(t, ctx, srv.URL, "cid-1")
	defer r1.Body.Close()
	r2, _ := openTestStream(t, ctx, srv.URL, "cid-2")
	defer r2.Body.Close()

	// An empty-cid request must return 400 and must NOT evict r1 or r2.
	badReq, _ := http.NewRequestWithContext(ctx, http.MethodGet, srv.URL+"/api/metrics/stream?token="+token, nil)
	badResp, err := http.DefaultClient.Do(badReq)
	if err != nil {
		t.Fatal(err)
	}
	badResp.Body.Close()
	if badResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("empty cid stream: got %d, want 400", badResp.StatusCode)
	}

	r3, _ := openTestStream(t, ctx, srv.URL, "cid-3")
	defer r3.Body.Close()

	rest, err := io.ReadAll(br1)
	if err != nil {
		t.Fatalf("reading evicted stream: %v", err)
	}
	if !strings.Contains(string(rest), "event: replaced") {
		t.Fatalf("expected replaced event on evicted stream, got %q", string(rest))
	}
}

func TestSettingsAutoUpdateDefaultsFalseAndPersists(t *testing.T) {
	rootDir := t.TempDir()
	api := &API{RootDir: rootDir}

	view := api.ReadSettings()
	if view.Config.AutoUpdate {
		t.Fatalf("expected autoUpdate default false, got true")
	}

	view, err := api.SaveSettings(SettingsPatch{AutoUpdate: boolPtr(true)})
	if err != nil {
		t.Fatalf("SaveSettings autoUpdate=true: %v", err)
	}
	if !view.Config.AutoUpdate {
		t.Fatalf("expected autoUpdate true after save")
	}

	var saved map[string]any
	if !shared.ReadJSONFile(filepath.Join(rootDir, "user", "config.json"), &saved) || saved["autoUpdate"] != true {
		t.Fatalf("expected autoUpdate persisted in config.json, got %+v", saved)
	}
}

func TestThemesAndSettingsThemeSelectionMethods(t *testing.T) {
	coreDir := t.TempDir()
	writeTheme := func(id, name string, order int) {
		dir := filepath.Join(coreDir, "themes", id)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		manifest := map[string]any{
			"id": id, "name": name, "subtitle": "sub", "description": "desc",
			"order": order, "version": "1.0.0",
			"accent":   map[string]string{"dark": "#111", "light": "#222"},
			"swatches": map[string][]string{"dark": {"#111"}, "light": {"#222"}},
		}
		if err := os.WriteFile(filepath.Join(dir, "theme.json"), shared.MarshalPretty(manifest, "  "), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	writeTheme("washi", "宣纸朱砂", 1)
	writeTheme("classic", "原生纯净", 4)

	rootDir := t.TempDir()
	changed := 0
	api := &API{
		RootDir:         rootDir,
		Source:          bundle.DirSource(coreDir),
		OnConfigChanged: func() { changed++ },
	}

	tv := api.ReadThemes()
	if tv.Active != "washi" || len(tv.Themes) != 2 || tv.Themes[0].ID != "washi" || tv.Themes[1].ID != "classic" {
		t.Fatalf("unexpected ReadThemes: %+v", tv)
	}

	if _, err := api.SaveSettings(SettingsPatch{Theme: strPtr("nonexistent")}); !errors.Is(err, ErrInvalidSettings) {
		t.Fatalf("expected ErrInvalidSettings for unknown theme, got %v", err)
	}

	view, err := api.SaveSettings(SettingsPatch{
		Theme:   strPtr("classic"),
		Modules: map[string]bool{"zoomShortcuts": false, "customCss": false},
	})
	if err != nil || changed != 1 {
		t.Fatalf("SaveSettings theme=classic: err=%v changed=%d", err, changed)
	}
	if view.Config.Theme != "classic" || len(view.Themes) != 2 {
		t.Fatalf("unexpected settingsView theme: %+v", view)
	}
	if view.Config.Modules["zoomShortcuts"] || view.Config.Modules["customCss"] {
		t.Fatalf("expected module toggles persisted, got %+v", view.Config.Modules)
	}
}

func TestThemesCSSAPI(t *testing.T) {
	coreDir := t.TempDir()
	writeFile := func(rel, content string) {
		p := filepath.Join(coreDir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	writeTheme := func(id, name string, order int) {
		manifest := map[string]any{
			"id": id, "name": name, "subtitle": "sub", "description": "desc",
			"order": order, "version": "1.0.0",
			"accent":   map[string]string{"dark": "#111", "light": "#222"},
			"swatches": map[string][]string{"dark": {"#111"}, "light": {"#222"}},
		}
		writeFile("themes/"+id+"/theme.json", string(shared.MarshalPretty(manifest, "  ")))
		palette := map[string]any{
			"version": 1,
			"light": map[string]any{
				"surfaces": map[string]string{
					"shell": "#ECE6DA", "background": "#FAF7F0", "card": "#F3EDE2", "popover": "#FFFFFF",
					"secondary": "#E7DFD1", "muted": "#F0EADF", "sidebarSecondary": "#E4DAC6", "sidebarMuted": "#E3DBCD",
				},
				"ink":   map[string]string{"foreground": "#161412", "secondary": "#3E3831", "muted": "#665E54", "placeholder": "#6E665B"},
				"brand": map[string]string{"primary": "#B03016", "primaryForeground": "#FFFFFF", "accent": "#B03016", "accentForeground": "#FFFFFF"},
				"extra": map[string]string{"--tok-light": id},
			},
			"dark": map[string]any{
				"surfaces": map[string]string{
					"shell": "#0C0C0E", "background": "#141417", "card": "#1D1C21", "popover": "#222127",
					"secondary": "#28262D", "muted": "#1A191E", "sidebarSecondary": "#292220", "sidebarMuted": "#17161B",
				},
				"ink":   map[string]string{"foreground": "#FAF8F5", "secondary": "#DDD8D0", "muted": "#A69F95", "placeholder": "#898279"},
				"brand": map[string]string{"primary": "#F67D62", "primaryForeground": "#12100E", "accent": "#F67D62", "accentForeground": "#12100E"},
				"extra": map[string]string{"--tok-dark": id},
			},
		}
		writeFile("themes/"+id+"/palette.json", string(shared.MarshalPretty(palette, "  ")))
		writeFile("themes/"+id+"/base.css", `html[data-ag-theme="`+id+`"] { --craft-base: `+id+`; }`)
		writeFile("themes/"+id+"/icons.css", `html[data-ag-theme="`+id+`"] { --craft-icons: `+id+`; }`)
		writeFile("themes/"+id+"/telemetry.css", `html[data-ag-theme="`+id+`"] { --pane-telemetry: `+id+`; }`)
	}
	writeTheme("washi", "宣纸朱砂", 1)
	writeTheme("eclipse", "日蚀暗房", 2)
	writeTheme("classic", "原生纯净", 4)

	rootDir := t.TempDir()
	userDir := filepath.Join(rootDir, "user")
	if err := os.MkdirAll(userDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(userDir, "config.json"), []byte(`{"theme":"eclipse","preset":"dark"}`), 0o644); err != nil {
		t.Fatal(err)
	}

	api := &API{
		RootDir: rootDir,
		Source:  bundle.DirSource(coreDir),
	}
	h := NewHandlerWithAPI(bundle.NewPanePage(bundle.EmbeddedSource()), token, api)

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/themes/css?theme=washi&scope=pane", nil)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("unauthenticated GET /api/themes/css: got %d, want 403", rec.Code)
	}

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/themes/css?theme=washi&scope=pane", nil)
	req.Header.Set("x-sidecar-token", token)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusMethodNotAllowed || rec.Header().Get("Allow") != "GET" {
		t.Fatalf("POST /api/themes/css: got %d allow=%q", rec.Code, rec.Header().Get("Allow"))
	}

	fetchCSS := func(query string) (string, http.Header) {
		t.Helper()
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/api/themes/css"+query, nil)
		req.Header.Set("x-sidecar-token", token)
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("GET /api/themes/css%s: status %d body=%s", query, rec.Code, rec.Body.String())
		}
		if ct := rec.Header().Get("Content-Type"); ct != "text/css; charset=utf-8" {
			t.Fatalf("Content-Type=%q, want text/css; charset=utf-8", ct)
		}
		if cc := rec.Header().Get("Cache-Control"); cc != "no-store" {
			t.Fatalf("Cache-Control=%q, want no-store", cc)
		}
		return rec.Body.String(), rec.Header()
	}

	paneBody, _ := fetchCSS("?theme=washi&scope=pane")
	if !strings.Contains(paneBody, "--tok-light: washi") || !strings.Contains(paneBody, "--tok-dark: washi") ||
		!strings.Contains(paneBody, "--pane-telemetry: washi") ||
		strings.Contains(paneBody, "--craft-base") || strings.Contains(paneBody, "--craft-icons") {
		t.Fatalf("unexpected pane scope CSS:\n%s", paneBody)
	}

	for _, sc := range []string{"studio", "tokens"} {
		body, _ := fetchCSS("?theme=washi&scope=" + sc)
		if !strings.Contains(body, "--tok-light: washi") || !strings.Contains(body, "--tok-dark: washi") ||
			strings.Contains(body, "--craft-base") || strings.Contains(body, "--craft-icons") || strings.Contains(body, "--pane-telemetry") {
			t.Fatalf("unexpected %s scope CSS:\n%s", sc, body)
		}
	}

	for _, q := range []string{"?theme=washi&scope=host", "?theme=washi"} {
		body, _ := fetchCSS(q)
		if !strings.Contains(body, "--tok-light: washi") || !strings.Contains(body, "--tok-dark: washi") ||
			!strings.Contains(body, "--craft-base: washi") || !strings.Contains(body, "--craft-icons: washi") ||
			strings.Contains(body, "--pane-telemetry: washi") {
			t.Fatalf("unexpected host scope CSS for %s:\n%s", q, body)
		}
	}

	// Missing theme resolves to active config theme (eclipse) and emits theme/preset headers.
	activeBody, activeHdr := fetchCSS("?scope=pane")
	if !strings.Contains(activeBody, "--pane-telemetry: eclipse") {
		t.Fatalf("missing theme should resolve to active config theme eclipse, got:\n%s", activeBody)
	}
	if activeHdr.Get("X-AgyTheme-Theme") != "eclipse" || activeHdr.Get("X-AgyTheme-Preset") != "dark" {
		t.Fatalf("unexpected theme bootstrap headers: theme=%q preset=%q", activeHdr.Get("X-AgyTheme-Theme"), activeHdr.Get("X-AgyTheme-Preset"))
	}

	fallbackBody, fallbackHdr := fetchCSS("?theme=nonexistent&scope=pane")
	if !strings.Contains(fallbackBody, "--pane-telemetry: classic") {
		t.Fatalf("unknown theme should fall back to classic via ResolveThemeID, got:\n%s", fallbackBody)
	}
	if got := fallbackHdr.Get("X-AgyTheme-Theme"); got != "classic" {
		t.Fatalf("unknown theme X-AgyTheme-Theme=%q, want %q", got, "classic")
	}
}

func assertPaneEq[T comparable](t *testing.T, label string, got, want T) {
	t.Helper()
	if got != want {
		t.Fatalf("%s: got %v, want %v", label, got, want)
	}
}

func TestSettingsDefaultsTelemetryCacheModeToSession(t *testing.T) {
	api := &API{RootDir: t.TempDir()}
	view := api.ReadSettings()
	assertPaneEq(t, "default telemetryCacheMode", view.Config.TelemetryCacheMode, "session")
	assertPaneEq(t, "default dynamicBackground", view.Config.DynamicBackground, true)
	assertPaneEq(t, "default autoUpdate", view.Config.AutoUpdate, false)
}

func TestSettingsLaunchModeSyncValidationAndReveal(t *testing.T) {
	rootDir := t.TempDir()
	var syncedModes []string
	var revealedPath string
	fakeLauncher := filepath.Join(rootDir, "Antigravity (AgyTheme).app")

	api := &API{
		RootDir:  rootDir,
		Platform: "darwin",
		SyncLauncher: func(channel, mode string) (string, error) {
			syncedModes = append(syncedModes, mode)
			if mode == bundle.LaunchModeLauncher {
				return fakeLauncher, nil
			}
			return "", nil
		},
		FindLauncher: func(channel string) string {
			if len(syncedModes) > 0 && syncedModes[len(syncedModes)-1] == bundle.LaunchModeLauncher {
				return fakeLauncher
			}
			return ""
		},
		RevealLauncherFn: func(path string) error {
			revealedPath = path
			return nil
		},
	}

	initial := api.ReadSettings()
	assertPaneEq(t, "platform", initial.Platform, "darwin")
	assertPaneEq(t, "default enabled", initial.Config.Enabled, true)
	assertPaneEq(t, "default launchMode", initial.Config.LaunchMode, bundle.LaunchModeAutoRelaunch)

	if _, err := api.SaveSettings(SettingsPatch{LaunchMode: strPtr("bogus")}); !errors.Is(err, ErrInvalidSettings) {
		t.Fatalf("expected ErrInvalidSettings for invalid launchMode, got %v", err)
	}

	viewLauncher, err := api.SaveSettings(SettingsPatch{LaunchMode: strPtr(bundle.LaunchModeLauncher)})
	if err != nil {
		t.Fatalf("SaveSettings launchMode=launcher failed: %v", err)
	}
	assertPaneEq(t, "launcher enables plugin", viewLauncher.Config.Enabled, true)
	assertPaneEq(t, "saved launchMode launcher", viewLauncher.Config.LaunchMode, bundle.LaunchModeLauncher)
	assertPaneEq(t, "launcherPath populated", viewLauncher.LauncherPath, fakeLauncher)

	gotPath, err := api.RevealLauncher()
	if err != nil {
		t.Fatalf("RevealLauncher failed: %v", err)
	}
	assertPaneEq(t, "revealed path returned", gotPath, fakeLauncher)
	assertPaneEq(t, "revealed path passed to OS", revealedPath, fakeLauncher)

	viewOff, err := api.SaveSettings(SettingsPatch{LaunchMode: strPtr(bundle.LaunchModeOff)})
	if err != nil {
		t.Fatalf("SaveSettings launchMode=off failed: %v", err)
	}
	assertPaneEq(t, "off disables plugin", viewOff.Config.Enabled, false)
	assertPaneEq(t, "saved launchMode off", viewOff.Config.LaunchMode, bundle.LaunchModeOff)
	assertPaneEq(t, "launcherPath cleared when off", viewOff.LauncherPath, "")

	viewReopen, err := api.SaveSettings(SettingsPatch{LaunchMode: strPtr(bundle.LaunchModeAutoRelaunch)})
	if err != nil {
		t.Fatalf("SaveSettings launchMode=auto-relaunch failed: %v", err)
	}
	assertPaneEq(t, "auto-relaunch re-enables plugin", viewReopen.Config.Enabled, true)
	assertPaneEq(t, "saved launchMode auto-relaunch", viewReopen.Config.LaunchMode, bundle.LaunchModeAutoRelaunch)
	assertPaneEq(t, "sync count", len(syncedModes), 3)
	assertPaneEq(t, "first sync", syncedModes[0], bundle.LaunchModeLauncher)
	assertPaneEq(t, "second sync", syncedModes[1], bundle.LaunchModeOff)
	assertPaneEq(t, "third sync", syncedModes[2], bundle.LaunchModeAutoRelaunch)

	// Non-darwin platforms toggle enabled cleanly without touching macOS launchers.
	winOff := false
	winOn := true
	winAPI := &API{RootDir: t.TempDir(), Platform: "windows"}
	vWinOff, err := winAPI.SaveSettings(SettingsPatch{Enabled: &winOff})
	if err != nil {
		t.Fatalf("windows SaveSettings enabled=false failed: %v", err)
	}
	assertPaneEq(t, "windows enabled=false", vWinOff.Config.Enabled, false)
	assertPaneEq(t, "windows launchMode omitted", vWinOff.Config.LaunchMode, "")
	vWinOn, err := winAPI.SaveSettings(SettingsPatch{Enabled: &winOn})
	if err != nil {
		t.Fatalf("windows SaveSettings enabled=true failed: %v", err)
	}
	assertPaneEq(t, "windows enabled=true", vWinOn.Config.Enabled, true)
}
