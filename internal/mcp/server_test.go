package mcp

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	agytheme "github.com/Spanless/AgyTheme"
	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/Spanless/AgyTheme/internal/installer"
	"github.com/Spanless/AgyTheme/internal/pane"
	"github.com/Spanless/AgyTheme/internal/shared"
	"github.com/Spanless/AgyTheme/internal/updater"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func makeTestCoreDir(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	write := func(rel, content string) {
		p := filepath.Join(dir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("studio/studio.css", "body{margin:0}")
	write("studio/mcp-app-sdk.js", "window.__AG_MCP_APP_SDK__={App:function(){}};")
	write("studio/studio.js", "window.__studio_ready=true;")

	addTheme := func(id, name string, order int, marker string) {
		manifest := map[string]any{
			"id": id, "name": name, "subtitle": "sub", "description": "desc",
			"order": order, "version": "1.0.0",
			"accent":   map[string]string{"dark": "#F25C3B", "light": "#B83217"},
			"swatches": map[string][]string{"dark": {"#0C0C0E"}, "light": {"#FAF7F0"}},
		}
		pal := map[string]any{
			"version": 1,
			"light": map[string]any{
				"surfaces": map[string]string{
					"shell": "#ECE6DA", "background": "#FAF7F0", "card": "#F3EDE2", "popover": "#FFFFFF",
					"secondary": "#E7DFD1", "muted": "#F0EADF", "sidebarSecondary": "#E4DAC6", "sidebarMuted": "#E3DBCD",
				},
				"ink":   map[string]string{"foreground": "#161412", "secondary": "#3E3831", "muted": "#665E54", "placeholder": "#6E665B"},
				"brand": map[string]string{"primary": "#B03016", "primaryForeground": "#FFFFFF", "accent": "#B03016", "accentForeground": "#FFFFFF"},
				"extra": map[string]string{"--ag-test-marker": marker},
			},
			"dark": map[string]any{
				"surfaces": map[string]string{
					"shell": "#0C0C0E", "background": "#141417", "card": "#1D1C21", "popover": "#222127",
					"secondary": "#28262D", "muted": "#1A191E", "sidebarSecondary": "#292220", "sidebarMuted": "#17161B",
				},
				"ink":   map[string]string{"foreground": "#FAF8F5", "secondary": "#DDD8D0", "muted": "#A69F95", "placeholder": "#898279"},
				"brand": map[string]string{"primary": "#F67D62", "primaryForeground": "#12100E", "accent": "#F67D62", "accentForeground": "#12100E"},
				"extra": map[string]string{"--ag-test-marker": marker},
			},
		}
		write("themes/"+id+"/theme.json", string(shared.MarshalPretty(manifest, "  ")))
		write("themes/"+id+"/palette.json", string(shared.MarshalPretty(pal, "  ")))
	}
	addTheme("washi", "宣墨", 1, "washi-marker")
	addTheme("eclipse", "星空", 2, "eclipse-marker")
	return dir
}

func runRPCBatch(t *testing.T, srv *Server, lines []string) []map[string]any {
	t.Helper()
	var out bytes.Buffer
	in := strings.NewReader(strings.Join(lines, "\n") + "\n")
	if err := ServeStdio(in, &out, srv); err != nil {
		t.Fatalf("ServeStdio failed: %v", err)
	}
	rawLines := strings.Split(strings.TrimSpace(out.String()), "\n")
	res := make([]map[string]any, 0, len(rawLines))
	for _, line := range rawLines {
		if strings.TrimSpace(line) == "" {
			continue
		}
		var m map[string]any
		if err := json.Unmarshal([]byte(line), &m); err != nil {
			t.Fatalf("invalid JSON-RPC response line %q: %v", line, err)
		}
		res = append(res, m)
	}
	return res
}

func assertMCPNoErr(t *testing.T, resp map[string]any) {
	t.Helper()
	if resp["error"] != nil {
		t.Fatalf("unexpected JSON-RPC error: %v", resp["error"])
	}
}

func TestMCPHandshakeToolsMetadataAndResourceRead(t *testing.T) {
	src := bundle.DirSource(makeTestCoreDir(t))
	api := &pane.API{
		RootDir: t.TempDir(),
		Source:  src,
	}
	srv := NewServer(api, bundle.NewStudioPage(src))
	srv.Version = "0.9.0-test"

	responses := runRPCBatch(t, srv, []string{
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-21","clientInfo":{"name":"antigravity","version":"2.0"}}}`,
		`{"jsonrpc":"2.0","method":"notifications/initialized"}`,
		`{"jsonrpc":"2.0","id":2,"method":"ping"}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/list"}`,
		`{"jsonrpc":"2.0","id":4,"method":"resources/list"}`,
		`{"jsonrpc":"2.0","id":5,"method":"resources/read","params":{"uri":"ui://agytheme/studio.html"}}`,
		`{"jsonrpc":"2.0","id":6,"method":"resources/read","params":{"uri":"ui://agytheme/missing.html"}}`,
	})

	// Notification must produce no response -> 6 responses for 7 messages.
	if len(responses) != 6 {
		t.Fatalf("expected 6 responses (notification silent), got %d: %v", len(responses), responses)
	}

	// 1. initialize
	assertMCPNoErr(t, responses[0])
	initRes := responses[0]["result"].(map[string]any)
	if initRes["protocolVersion"] != "2025-11-21" {
		t.Fatalf("unexpected protocolVersion: %v", initRes["protocolVersion"])
	}
	caps := initRes["capabilities"].(map[string]any)
	if caps["tools"] == nil || caps["resources"] == nil {
		t.Fatalf("missing tools/resources capabilities: %v", caps)
	}

	// 2. ping
	assertMCPNoErr(t, responses[1])

	// 3. tools/list
	assertMCPNoErr(t, responses[2])
	toolsRaw := responses[2]["result"].(map[string]any)["tools"].([]any)
	if len(toolsRaw) != 11 {
		t.Fatalf("expected 11 tools, got %d", len(toolsRaw))
	}
	byName := map[string]map[string]any{}
	for _, item := range toolsRaw {
		tm := item.(map[string]any)
		byName[tm["name"].(string)] = tm
	}
	openMeta := byName["open_studio"]["_meta"].(map[string]any)
	if openMeta["ui/resourceUri"] != StudioResourceURI {
		t.Fatalf("open_studio missing flat ui/resourceUri: %v", openMeta)
	}
	if openMeta["ui"].(map[string]any)["resourceUri"] != StudioResourceURI {
		t.Fatalf("open_studio missing ui.resourceUri: %v", openMeta)
	}
	entrypoints := openMeta["com.google.antigravity/ui"].(map[string]any)["entrypoints"].([]any)
	ep0 := entrypoints[0].(map[string]any)
	if ep0["type"] != "global" || ep0["title"] != "AgyTheme" {
		t.Fatalf("unexpected open_studio entrypoint: %v", ep0)
	}

	appTool := byName["studio_save_settings"]["_meta"].(map[string]any)["ui"].(map[string]any)["visibility"].([]any)
	if len(appTool) != 1 || appTool[0] != "app" {
		t.Fatalf("studio_save_settings must be app-only: %v", appTool)
	}
	revealTool := byName["studio_reveal_launcher"]["_meta"].(map[string]any)["ui"].(map[string]any)["visibility"].([]any)
	if len(revealTool) != 1 || revealTool[0] != "app" {
		t.Fatalf("studio_reveal_launcher must be app-only: %v", revealTool)
	}

	// 4. resources/list
	assertMCPNoErr(t, responses[3])
	resList := responses[3]["result"].(map[string]any)["resources"].([]any)
	res0 := resList[0].(map[string]any)
	if res0["uri"] != StudioResourceURI || res0["mimeType"] != StudioResourceMIME {
		t.Fatalf("unexpected resource list entry: %v", res0)
	}
	if res0["_meta"].(map[string]any)["ui"].(map[string]any)["prefersBorder"] != false {
		t.Fatalf("resource prefersBorder must be false: %v", res0)
	}

	// 5. resources/read
	assertMCPNoErr(t, responses[4])
	contents := responses[4]["result"].(map[string]any)["contents"].([]any)
	c0 := contents[0].(map[string]any)
	htmlText := c0["text"].(string)
	if c0["mimeType"] != StudioResourceMIME ||
		!strings.Contains(htmlText, `<meta name="ag-studio-transport" content="mcp-app">`) ||
		!strings.Contains(htmlText, `<meta name="ag-version" content="`+agytheme.Version+`">`) ||
		!strings.Contains(htmlText, "__AG_MCP_APP_SDK__") || !strings.Contains(htmlText, "__studio_ready") ||
		!strings.Contains(htmlText, "window.__AG_STUDIO_BOOT__=") ||
		strings.Count(strings.ToLower(htmlText), "</script>") != 1 {
		t.Fatalf("unexpected Studio MCP HTML resource: mime=%v len=%d", c0["mimeType"], len(htmlText))
	}

	// 6. unknown resource error
	if responses[5]["error"] == nil {
		t.Fatalf("expected error for unknown resource URI")
	}
}

func TestMCPAllStudioToolCalls(t *testing.T) {
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	src := bundle.DirSource(makeTestCoreDir(t))
	rootDir := t.TempDir()
	pluginDir := t.TempDir()
	openedDir := ""
	relBody := []byte(`{"tag_name":"v9.9.0","body":"notes","html_url":"https://github.com/Spanless/AgyTheme/releases/tag/v9.9.0","assets":[]}`)
	upd := updater.New(updater.Config{
		CurrentVersion: "0.3.0",
		PluginDir:      pluginDir,
		RootDir:        rootDir,
		HTTPClient: &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				return &http.Response{
					StatusCode:    http.StatusOK,
					Header:        http.Header{"Content-Type": []string{"application/json"}},
					Body:          io.NopCloser(bytes.NewReader(relBody)),
					ContentLength: int64(len(relBody)),
				}, nil
			}),
		},
	})
	var doctorCalls atomic.Int32
	api := &pane.API{
		RootDir: rootDir,
		Source:  src,
		Updater: upd,
		Doctor: func() pane.DoctorStatus {
			doctorCalls.Add(1)
			return pane.DoctorStatus{OK: true, Summary: "运行正常 · CDP 已连接", CdpReachable: true}
		},
		OpenDir: func(dir string) error {
			openedDir = dir
			return nil
		},
	}
	srv := NewServer(api, bundle.NewStudioPage(src))
	srv.OnRefreshMCP = func() {}
	srv.RefreshDelay = 5 * time.Millisecond

	callOne := func(line string) map[string]any {
		t.Helper()
		resps := runRPCBatch(t, srv, []string{line})
		if len(resps) != 1 {
			t.Fatalf("expected 1 response for %s, got %d", line, len(resps))
		}
		return resps[0]
	}

	// open_studio on default gallery tab skips synchronous CDP Doctor probe so gallery opens without network I/O.
	galleryResp := callOne(`{"jsonrpc":"2.0","id":0,"method":"tools/call","params":{"name":"open_studio","arguments":{}}}`)
	gallerySC := galleryResp["result"].(map[string]any)["structuredContent"].(map[string]any)
	if gallerySC["tab"] != "gallery" || doctorCalls.Load() != 0 {
		t.Fatalf("gallery open_studio must skip Doctor probe: calls=%d payload=%v", doctorCalls.Load(), gallerySC)
	}
	if _, hasDoctor := gallerySC["doctor"]; hasDoctor {
		t.Fatalf("gallery open_studio must omit doctor field: %v", gallerySC)
	}

	// open_studio on settings tab includes doctor (no redundant top-level themes field; settings.themes carries the manifests)
	openResp := callOne(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"open_studio","arguments":{"tab":"settings"}}}`)
	openSC := openResp["result"].(map[string]any)["structuredContent"].(map[string]any)
	if openSC["tab"] != "settings" || !strings.Contains(openSC["themeCss"].(string), "washi-marker") || doctorCalls.Load() != 1 || openSC["doctor"] == nil {
		t.Fatalf("unexpected open_studio result: doctorCalls=%d payload=%v", doctorCalls.Load(), openSC)
	}
	if _, hasDupThemes := openSC["themes"]; hasDupThemes {
		t.Fatalf("open_studio must not duplicate top-level themes payload: %v", openSC)
	}

	// studio_get_settings
	getResp := callOne(`{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"studio_get_settings","arguments":{}}}`)
	getSC := getResp["result"].(map[string]any)["structuredContent"].(map[string]any)
	if !strings.Contains(getSC["themeCss"].(string), "washi-marker") {
		t.Fatalf("studio_get_settings missing active themeCss")
	}

	// studio_save_settings -> switches to eclipse
	saveResp := callOne(`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"studio_save_settings","arguments":{"theme":"eclipse","dynamicBackground":false}}}`)
	saveSC := saveResp["result"].(map[string]any)["structuredContent"].(map[string]any)
	saveCfg := saveSC["config"].(map[string]any)
	if saveCfg["theme"] != "eclipse" || saveCfg["dynamicBackground"] != false || !strings.Contains(saveSC["themeCss"].(string), "eclipse-marker") {
		t.Fatalf("unexpected studio_save_settings result: %v", saveSC)
	}

	// studio_get_theme_css
	cssResp := callOne(`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"studio_get_theme_css","arguments":{"theme":"washi"}}}`)
	cssSC := cssResp["result"].(map[string]any)["structuredContent"].(map[string]any)
	if cssSC["theme"] != "washi" || !strings.Contains(cssSC["css"].(string), "washi-marker") {
		t.Fatalf("unexpected studio_get_theme_css result: %v", cssSC)
	}

	// studio_doctor
	docResp := callOne(`{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"studio_doctor","arguments":{}}}`)
	docSC := docResp["result"].(map[string]any)["structuredContent"].(map[string]any)
	if docSC["ok"] != true || docSC["cdpReachable"] != true {
		t.Fatalf("unexpected studio_doctor result: %v", docSC)
	}

	// studio_update_check, studio_update_apply & studio_update_status
	updCheckResp := callOne(`{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"studio_update_check","arguments":{}}}`)
	updCheckSC := updCheckResp["result"].(map[string]any)["structuredContent"].(map[string]any)
	if updCheckSC["updateAvailable"] != true || updCheckSC["latestVersion"] != "9.9.0" {
		t.Fatalf("unexpected studio_update_check: %v", updCheckSC)
	}
	updApplyResp := callOne(`{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"studio_update_apply","arguments":{}}}`)
	updApplySC := updApplyResp["result"].(map[string]any)["structuredContent"].(map[string]any)
	if updApplySC["phase"] != "downloading" && updApplySC["phase"] != "error" {
		t.Fatalf("expected studio_update_apply to start downloading or report error, got %v", updApplySC)
	}
	// Wait for the async StartApply goroutine to settle so its update lock is released before rollback & TempDir cleanup.
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		p := upd.Status().Phase
		if p == "error" || p == "done" || p == "idle" {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	updStatusResp := callOne(`{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"studio_update_status","arguments":{}}}`)
	updStatusSC := updStatusResp["result"].(map[string]any)["structuredContent"].(map[string]any)
	if updStatusSC["latestVersion"] != "9.9.0" {
		t.Fatalf("unexpected studio_update_status: %v", updStatusSC)
	}

	// studio_rollback (no backup -> error)
	rbResp := callOne(`{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"studio_rollback","arguments":{}}}`)
	rbRes := rbResp["result"].(map[string]any)
	if rbRes["isError"] != true {
		t.Fatalf("expected studio_rollback error without backup, got %v", rbRes)
	}

	// studio_open_dir
	dirResp := callOne(`{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"studio_open_dir","arguments":{}}}`)
	dirSC := dirResp["result"].(map[string]any)["structuredContent"].(map[string]any)
	if dirSC["ok"] != true || openedDir != filepath.Join(rootDir, "user") {
		t.Fatalf("unexpected studio_open_dir: %v opened=%q", dirSC, openedDir)
	}

	// studio_save_settings launchMode + studio_reveal_launcher
	var revealedLauncher string
	fakeApp := filepath.Join(rootDir, "Antigravity (AgyTheme).app")
	api.Platform = "darwin"
	api.SyncLauncher = func(_, mode string) (string, error) {
		if mode == bundle.LaunchModeLauncher {
			return fakeApp, nil
		}
		return "", nil
	}
	api.FindLauncher = func(string) string { return fakeApp }
	api.RevealLauncherFn = func(p string) error {
		revealedLauncher = p
		return nil
	}
	lmResp := callOne(`{"jsonrpc":"2.0","id":11,"method":"tools/call","params":{"name":"studio_save_settings","arguments":{"launchMode":"launcher"}}}`)
	lmSC := lmResp["result"].(map[string]any)["structuredContent"].(map[string]any)
	if lmSC["config"].(map[string]any)["launchMode"] != "launcher" || lmSC["launcherPath"] != fakeApp {
		t.Fatalf("unexpected launchMode save result: %v", lmSC)
	}
	revResp := callOne(`{"jsonrpc":"2.0","id":12,"method":"tools/call","params":{"name":"studio_reveal_launcher","arguments":{}}}`)
	revSC := revResp["result"].(map[string]any)["structuredContent"].(map[string]any)
	if revSC["ok"] != true || revSC["path"] != fakeApp || revealedLauncher != fakeApp {
		t.Fatalf("unexpected studio_reveal_launcher: %v revealed=%q", revSC, revealedLauncher)
	}
}

func TestMCPErrorPathsAndNilGuards(t *testing.T) {
	src := bundle.DirSource(makeTestCoreDir(t))
	apiNoUpdater := &pane.API{RootDir: t.TempDir(), Source: src}
	srv := NewServer(apiNoUpdater, bundle.NewStudioPage(src))
	srv.Version = "0.4.0-test"

	responses := runRPCBatch(t, srv, []string{
		`{bad json`,
		`{"jsonrpc":"2.0","id":1,"method":"unknown/method"}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/call","params":"not-an-object"}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"nonexistent_tool","arguments":{}}}`,
		`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"studio_save_settings","arguments":{"theme":123}}}`,
		`{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"studio_save_settings","arguments":{"theme":"invalid-theme"}}}`,
		`{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"studio_update_check","arguments":{}}}`,
		`{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"studio_update_apply","arguments":{}}}`,
		`{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"studio_update_status","arguments":{}}}`,
		`{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"studio_rollback","arguments":{}}}`,
	})
	if len(responses) != 10 {
		t.Fatalf("expected 10 responses, got %d", len(responses))
	}

	byID := map[string]map[string]any{}
	for _, r := range responses {
		key := "null"
		if r["id"] != nil {
			b, _ := json.Marshal(r["id"])
			key = string(b)
		}
		byID[key] = r
	}

	// Malformed JSON -> -32700
	if code := byID["null"]["error"].(map[string]any)["code"]; code != float64(-32700) {
		t.Fatalf("parse error code=%v, want -32700", code)
	}
	// Unknown method -> -32601
	if code := byID["1"]["error"].(map[string]any)["code"]; code != float64(-32601) {
		t.Fatalf("unknown method code=%v, want -32601", code)
	}
	// Invalid tools/call params -> -32602
	if code := byID["2"]["error"].(map[string]any)["code"]; code != float64(-32602) {
		t.Fatalf("invalid params code=%v, want -32602", code)
	}
	// Unknown tool -> -32602
	if code := byID["3"]["error"].(map[string]any)["code"]; code != float64(-32602) {
		t.Fatalf("unknown tool code=%v, want -32602", code)
	}
	// Invalid studio_save_settings JSON types & validation -> isError: true
	if byID["4"]["result"].(map[string]any)["isError"] != true {
		t.Fatalf("bad save_settings type must return isError=true: %v", byID["4"])
	}
	if byID["5"]["result"].(map[string]any)["isError"] != true {
		t.Fatalf("invalid theme save_settings must return isError=true: %v", byID["5"])
	}
	// Updater == nil branches
	if byID["6"]["result"].(map[string]any)["isError"] != true {
		t.Fatalf("studio_update_check with nil Updater must return isError=true: %v", byID["6"])
	}
	if byID["7"]["result"].(map[string]any)["isError"] != true {
		t.Fatalf("studio_update_apply with nil Updater must return isError=true: %v", byID["7"])
	}
	statusSC := byID["8"]["result"].(map[string]any)["structuredContent"].(map[string]any)
	if statusSC["phase"] != "idle" || statusSC["currentVersion"] != "0.4.0-test" {
		t.Fatalf("studio_update_status with nil Updater returned %v", statusSC)
	}
	if byID["9"]["result"].(map[string]any)["isError"] != true {
		t.Fatalf("studio_rollback with nil Updater must return isError=true: %v", byID["9"])
	}

	// API == nil branch
	nilAPISrv := NewServer(nil, bundle.NewStudioPage(src))
	nilResps := runRPCBatch(t, nilAPISrv, []string{
		`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"studio_doctor","arguments":{}}}`,
	})
	if len(nilResps) != 1 || nilResps[0]["result"].(map[string]any)["isError"] != true {
		t.Fatalf("API == nil must return isError=true: %v", nilResps)
	}
}

func TestServeStdioConcurrentToolsDoNotBlockOnSlowUpdateCheck(t *testing.T) {
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	src := bundle.DirSource(makeTestCoreDir(t))
	started := make(chan struct{})
	release := make(chan struct{})
	relBody := []byte(`{"tag_name":"v0.3.0","body":"","html_url":"","assets":[]}`)
	upd := updater.New(updater.Config{
		CurrentVersion: "0.3.0",
		PluginDir:      t.TempDir(),
		RootDir:        t.TempDir(),
		HTTPClient: &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				close(started)
				<-release
				return &http.Response{
					StatusCode:    http.StatusOK,
					Header:        http.Header{"Content-Type": []string{"application/json"}},
					Body:          io.NopCloser(bytes.NewReader(relBody)),
					ContentLength: int64(len(relBody)),
				}, nil
			}),
		},
	})
	api := &pane.API{
		RootDir: t.TempDir(),
		Source:  src,
		Updater: upd,
		Doctor: func() pane.DoctorStatus {
			return pane.DoctorStatus{OK: true, Summary: "ok", CdpReachable: true}
		},
	}
	srv := NewServer(api, bundle.NewStudioPage(src))

	inR, inW := io.Pipe()
	outR, outW := io.Pipe()
	done := make(chan error, 1)
	go func() {
		done <- ServeStdio(inR, outW, srv)
		_ = outW.Close()
	}()

	reader := bufio.NewReader(outR)
	readResp := func() map[string]any {
		t.Helper()
		lineCh := make(chan string, 1)
		go func() {
			s, _ := reader.ReadString('\n')
			lineCh <- s
		}()
		select {
		case line := <-lineCh:
			var m map[string]any
			if err := json.Unmarshal([]byte(line), &m); err != nil {
				t.Fatalf("invalid JSON response %q: %v", line, err)
			}
			return m
		case <-time.After(2 * time.Second):
			t.Fatal("timed out waiting for concurrent RPC response")
			return nil
		}
	}

	// Start slow update check, wait until HTTP transport is blocked.
	_, _ = io.WriteString(inW, `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"studio_update_check","arguments":{}}}`+"\n")
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("studio_update_check did not reach HTTP transport")
	}

	// Send fast ping and studio_doctor in a single write (so unbuffered outW cannot deadlock inW).
	go func() {
		_, _ = io.WriteString(inW,
			`{"jsonrpc":"2.0","id":2,"method":"ping"}`+"\n"+
				`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"studio_doctor","arguments":{}}}`+"\n")
	}()

	rA := readResp()
	rB := readResp()
	idA := rA["id"]
	idB := rB["id"]
	if !((idA == float64(2) && idB == float64(3)) || (idA == float64(3) && idB == float64(2))) {
		t.Fatalf("expected ping(2) and studio_doctor(3) before blocked update check(1), got ids %v and %v", idA, idB)
	}

	close(release)
	rC := readResp()
	if rC["id"] != float64(1) {
		t.Fatalf("expected final response id 1, got %v", rC["id"])
	}
	_ = inW.Close()
	if err := <-done; err != nil {
		t.Fatalf("ServeStdio returned error: %v", err)
	}
}

func TestStudioRollbackSchedulesDelayedRefreshAfterResponseFlush(t *testing.T) {
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	src := bundle.DirSource(makeTestCoreDir(t))
	rootDir := t.TempDir()
	pluginDir := t.TempDir()
	binPath := installer.PluginBinary(pluginDir)
	prevPath := installer.PluginPrevBinary(pluginDir)
	if err := os.MkdirAll(filepath.Dir(binPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(binPath, []byte("cur"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(prevPath, []byte("prev"), 0o755); err != nil {
		t.Fatal(err)
	}
	stateRaw := `{"version":"0.4.0","prevVersion":"0.3.0","features":{"theme":true}}`
	if err := os.WriteFile(filepath.Join(rootDir, "state.json"), []byte(stateRaw), 0o644); err != nil {
		t.Fatal(err)
	}

	upd := updater.New(updater.Config{
		CurrentVersion: "0.4.0",
		PluginDir:      pluginDir,
		RootDir:        rootDir,
	})
	srv := NewServer(&pane.API{RootDir: rootDir, Source: src, Updater: upd}, bundle.NewStudioPage(src))
	srv.RefreshDelay = 40 * time.Millisecond

	var refreshCount atomic.Int32
	refreshed := make(chan struct{}, 2)
	srv.OnRefreshMCP = func() {
		refreshCount.Add(1)
		refreshed <- struct{}{}
	}

	resps := runRPCBatch(t, srv, []string{
		`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"studio_rollback","arguments":{}}}`,
	})
	if len(resps) != 1 || resps[0]["result"].(map[string]any)["isError"] == true {
		t.Fatalf("expected studio_rollback success, got %v", resps)
	}
	if refreshCount.Load() != 0 {
		t.Fatalf("refreshMCP must not fire synchronously before response flush")
	}
	select {
	case <-refreshed:
	case <-time.After(time.Second):
		t.Fatal("expected delayed OnRefreshMCP to fire after rollback response flush")
	}
	if got := refreshCount.Load(); got != 1 {
		t.Fatalf("expected exactly 1 delayed refresh, got %d", got)
	}
}
