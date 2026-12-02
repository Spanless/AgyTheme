package pane

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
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

func TestSettingsAPIPreservesUnknownKeysAndHonorsAuth(t *testing.T) {
	rootDir := t.TempDir()
	pluginDir := t.TempDir()
	userDir := filepath.Join(rootDir, "user")
	if err := os.MkdirAll(userDir, 0o755); err != nil {
		t.Fatal(err)
	}
	initialCfg := `{"enabled":true,"preset":"light","contextLimit":256000,"modules":{"theme":true,"i18n":true,"metrics":true,"deadlockHealer":true}}`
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
		RootDir:   rootDir,
		PluginDir: pluginDir,
		Updater:   updater.New(updater.Config{CurrentVersion: "0.4.0", PluginDir: pluginDir, RootDir: rootDir}),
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
	h := NewHandlerWithAPI(bundle.NewPanePage(bundle.EmbeddedSource()), token, api)

	// Initial GET / sets auth cookie.
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.Header.Set("x-sidecar-token", token)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /: %d", rec.Code)
	}
	cookies := rec.Result().Cookies()
	if len(cookies) == 0 || cookies[0].Name != authCookie {
		t.Fatalf("expected auth cookie, got %v", cookies)
	}

	// Cookie-authenticated POST without X-AgyTheme-UI header must be rejected.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewBufferString(`{"preset":"dark"}`))
	req.AddCookie(cookies[0])
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 without UI header, got %d", rec.Code)
	}

	// Valid POST updates layout/cacheMode/modules while preserving unknown fields including preset.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewBufferString(`{"telemetryLayout":"detailed","telemetryCacheMode":"step","dynamicBackground":false,"modules":{"metrics":false}}`))
	req.AddCookie(cookies[0])
	req.Header.Set("X-AgyTheme-UI", "1")
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /api/settings: %d %s", rec.Code, rec.Body.String())
	}
	if changed != 1 {
		t.Fatalf("expected OnConfigChanged once, got %d", changed)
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
	if savedMods["deadlockHealer"] != true || savedMods["metrics"] != false {
		t.Fatalf("unexpected modules: %+v", savedMods)
	}

	// GET /api/settings exposes installedFeatures from state.json.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/settings", nil)
	req.AddCookie(cookies[0])
	h.ServeHTTP(rec, req)
	var view settingsView
	if err := json.Unmarshal(rec.Body.Bytes(), &view); err != nil {
		t.Fatal(err)
	}
	if view.InstalledFeatures["i18n"] != false || !view.InstalledFeatures["theme"] {
		t.Fatalf("unexpected installedFeatures: %+v", view.InstalledFeatures)
	}
	if view.Config.DynamicBackground {
		t.Fatalf("GET /api/settings must report dynamicBackground=false after saving it")
	}

	// GET /api/doctor & POST /api/open-dir
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/doctor", nil)
	req.Header.Set("x-sidecar-token", token)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !bytes.Contains(rec.Body.Bytes(), []byte("CDP")) {
		t.Fatalf("GET /api/doctor: %d %s", rec.Code, rec.Body.String())
	}

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/open-dir", nil)
	req.Header.Set("x-sidecar-token", token)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || openedDir != userDir {
		t.Fatalf("POST /api/open-dir: %d dir=%q", rec.Code, openedDir)
	}
}

func TestDirectMetricsAndSSEEndpoints(t *testing.T) {
	watched := ""
	sample := &metrics.Payload{Cid: "cid-1", CascadeID: "cid-1", HasData: true, Sig: "sig-1"}
	api := &API{
		RootDir:   t.TempDir(),
		PluginDir: t.TempDir(),
		WatchCid:  func(cid string) { watched = cid },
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
}

func TestRelaunchEndpointBusyAndForce(t *testing.T) {
	calls := []bool{}
	api := &API{
		RootDir:   t.TempDir(),
		PluginDir: t.TempDir(),
		Relaunch: func(force bool) (bool, error) {
			calls = append(calls, force)
			if !force {
				return true, errTestBusy
			}
			return false, nil
		},
	}
	h := NewHandlerWithAPI(bundle.NewPanePage(bundle.EmbeddedSource()), token, api)

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/relaunch", nil)
	req.Header.Set("x-sidecar-token", token)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), `"busy":true`) {
		t.Fatalf("busy POST /api/relaunch: %d %s", rec.Code, rec.Body.String())
	}

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/relaunch", bytes.NewBufferString(`{"force":true}`))
	req.Header.Set("x-sidecar-token", token)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"relaunching":true`) {
		t.Fatalf("force POST /api/relaunch: %d %s", rec.Code, rec.Body.String())
	}
	if len(calls) != 2 || calls[0] != false || calls[1] != true {
		t.Fatalf("unexpected calls: %v", calls)
	}
}

var errTestBusy = &testErr{"active conversation"}

type testErr struct{ msg string }

func (e *testErr) Error() string { return e.msg }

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
		PluginDir:  t.TempDir(),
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

func TestSettingsAPIAutoUpdateDefaultsFalseAndPersists(t *testing.T) {
	rootDir := t.TempDir()
	api := &API{
		RootDir:   rootDir,
		PluginDir: t.TempDir(),
	}
	h := NewHandlerWithAPI(bundle.NewPanePage(bundle.EmbeddedSource()), token, api)

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
	req.Header.Set("x-sidecar-token", token)
	h.ServeHTTP(rec, req)
	var view settingsView
	if err := json.Unmarshal(rec.Body.Bytes(), &view); err != nil {
		t.Fatal(err)
	}
	if view.Config.AutoUpdate {
		t.Fatalf("expected autoUpdate default false, got true")
	}

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewBufferString(`{"autoUpdate":true}`))
	req.Header.Set("x-sidecar-token", token)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /api/settings autoUpdate=true: %d %s", rec.Code, rec.Body.String())
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &view); err != nil {
		t.Fatal(err)
	}
	if !view.Config.AutoUpdate {
		t.Fatalf("expected autoUpdate true after save")
	}

	var saved map[string]any
	if !shared.ReadJSONFile(filepath.Join(rootDir, "user", "config.json"), &saved) || saved["autoUpdate"] != true {
		t.Fatalf("expected autoUpdate persisted in config.json, got %+v", saved)
	}
}

func TestThemesAndSettingsThemeSelectionAPI(t *testing.T) {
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
		PluginDir:       t.TempDir(),
		Source:          bundle.DirSource(coreDir),
		OnConfigChanged: func() { changed++ },
	}
	h := NewHandlerWithAPI(bundle.NewPanePage(bundle.EmbeddedSource()), token, api)

	// GET /api/themes returns sorted themes and resolved default active theme.
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/themes", nil)
	req.Header.Set("x-sidecar-token", token)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/themes: %d %s", rec.Code, rec.Body.String())
	}
	var tv themesView
	if err := json.Unmarshal(rec.Body.Bytes(), &tv); err != nil {
		t.Fatal(err)
	}
	if tv.Active != "washi" || len(tv.Themes) != 2 || tv.Themes[0].ID != "washi" || tv.Themes[1].ID != "classic" {
		t.Fatalf("unexpected /api/themes: %+v", tv)
	}

	// POST /api/settings rejects unknown theme IDs.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewBufferString(`{"theme":"nonexistent"}`))
	req.Header.Set("x-sidecar-token", token)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for unknown theme, got %d", rec.Code)
	}

	// POST /api/settings accepts valid theme + expanded module keys and triggers OnConfigChanged.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewBufferString(`{"theme":"classic","modules":{"zoomShortcuts":false,"deadlockHealer":false,"customCss":false}}`))
	req.Header.Set("x-sidecar-token", token)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || changed != 1 {
		t.Fatalf("POST /api/settings theme=classic: %d changed=%d body=%s", rec.Code, changed, rec.Body.String())
	}
	var view settingsView
	if err := json.Unmarshal(rec.Body.Bytes(), &view); err != nil {
		t.Fatal(err)
	}
	if view.Config.Theme != "classic" || len(view.Themes) != 2 {
		t.Fatalf("unexpected settingsView theme: %+v", view)
	}
	if view.Config.Modules["zoomShortcuts"] || view.Config.Modules["deadlockHealer"] || view.Config.Modules["customCss"] {
		t.Fatalf("expected expanded module toggles persisted, got %+v", view.Config.Modules)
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
		writeFile("themes/"+id+"/light.css", `html[data-ag-theme="`+id+`"] { --tok-light: `+id+`; }`)
		writeFile("themes/"+id+"/dark.css", `html[data-ag-theme="`+id+`"] { --tok-dark: `+id+`; }`)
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
	if err := os.WriteFile(filepath.Join(userDir, "config.json"), []byte(`{"theme":"eclipse"}`), 0o644); err != nil {
		t.Fatal(err)
	}

	api := &API{
		RootDir:   rootDir,
		PluginDir: t.TempDir(),
		Source:    bundle.DirSource(coreDir),
	}
	h := NewHandlerWithAPI(bundle.NewPanePage(bundle.EmbeddedSource()), token, api)

	// Unauthenticated request must be rejected.
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/themes/css?theme=washi&scope=pane", nil)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("unauthenticated GET /api/themes/css: got %d, want 403", rec.Code)
	}

	// Non-GET method must return 405 Method Not Allowed.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/themes/css?theme=washi&scope=pane", nil)
	req.Header.Set("x-sidecar-token", token)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusMethodNotAllowed || rec.Header().Get("Allow") != "GET" {
		t.Fatalf("POST /api/themes/css: got %d allow=%q", rec.Code, rec.Header().Get("Allow"))
	}

	fetchCSS := func(query string) string {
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
		return rec.Body.String()
	}

	// scope=pane -> TokenCSS + telemetry.css (NO base.css / icons.css)
	paneBody := fetchCSS("?theme=washi&scope=pane")
	if !strings.Contains(paneBody, "--tok-light: washi") || !strings.Contains(paneBody, "--tok-dark: washi") ||
		!strings.Contains(paneBody, "--pane-telemetry: washi") ||
		strings.Contains(paneBody, "--craft-base") || strings.Contains(paneBody, "--craft-icons") {
		t.Fatalf("unexpected pane scope CSS:\n%s", paneBody)
	}

	// scope=studio & scope=tokens -> TokenCSS only
	for _, sc := range []string{"studio", "tokens"} {
		body := fetchCSS("?theme=washi&scope=" + sc)
		if !strings.Contains(body, "--tok-light: washi") || !strings.Contains(body, "--tok-dark: washi") ||
			strings.Contains(body, "--craft-base") || strings.Contains(body, "--craft-icons") || strings.Contains(body, "--pane-telemetry") {
			t.Fatalf("unexpected %s scope CSS:\n%s", sc, body)
		}
	}

	// scope=host (and default omitted scope) -> HostCSS (TokenCSS + CraftCSS, NO telemetry.css)
	for _, q := range []string{"?theme=washi&scope=host", "?theme=washi"} {
		body := fetchCSS(q)
		if !strings.Contains(body, "--tok-light: washi") || !strings.Contains(body, "--tok-dark: washi") ||
			!strings.Contains(body, "--craft-base: washi") || !strings.Contains(body, "--craft-icons: washi") ||
			strings.Contains(body, "--pane-telemetry") {
			t.Fatalf("unexpected host scope CSS for %s:\n%s", q, body)
		}
	}

	// Missing theme resolves to active config theme (eclipse).
	activeBody := fetchCSS("?scope=pane")
	if !strings.Contains(activeBody, "--pane-telemetry: eclipse") {
		t.Fatalf("missing theme should resolve to active config theme eclipse, got:\n%s", activeBody)
	}

	// Unknown theme resolves via ResolveThemeID fallback (classic).
	fallbackBody := fetchCSS("?theme=nonexistent&scope=pane")
	if !strings.Contains(fallbackBody, "--pane-telemetry: classic") {
		t.Fatalf("unknown theme should fall back to classic via ResolveThemeID, got:\n%s", fallbackBody)
	}
}
