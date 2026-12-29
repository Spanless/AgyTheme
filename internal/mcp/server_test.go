package mcp_test

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/Spanless/AgyTheme/internal/mcp"
	"github.com/Spanless/AgyTheme/internal/pane"
	"github.com/Spanless/AgyTheme/internal/store"
	"github.com/Spanless/AgyTheme/internal/testkit"
)

func rpc(t *testing.T, srv *mcp.Server, method string, params any, result any) {
	t.Helper()
	req, err := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
	if err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	if err := mcp.ServeStdio(bytes.NewReader(append(req, '\n')), &out, srv); err != nil {
		t.Fatal(err)
	}
	var reply struct{ Error, Result json.RawMessage }
	if err := json.Unmarshal(out.Bytes(), &reply); err != nil || reply.Error != nil {
		t.Fatalf("%s: %v %s", method, err, reply.Error)
	}
	if err := json.Unmarshal(reply.Result, result); err != nil {
		t.Fatal(err)
	}
}

// Studio is a separate page that only knows tools by name.
func TestStudioCallsOnlyExistingTools(t *testing.T) {
	testkit.Isolate(t)
	src := bundle.EmbeddedSource()
	srv := mcp.NewServer(&pane.API{RootDir: t.TempDir(), Source: src}, bundle.NewStudioPage(src))
	var list struct{ Tools []struct{ Name string } }
	rpc(t, srv, "tools/list", map[string]any{}, &list)
	offered := map[string]bool{}
	for _, tool := range list.Tools {
		offered[tool.Name] = true
	}
	files, _ := filepath.Glob("../../core/studio/*.js")
	called := 0
	for _, file := range files {
		script, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range regexp.MustCompile(`['"](studio_[a-z_]+)['"]`).FindAllStringSubmatch(string(script), -1) {
			called++
			if !offered[m[1]] {
				t.Errorf("%s calls %s, which the server does not offer", filepath.Base(file), m[1])
			}
		}
	}
	if called == 0 {
		t.Fatal("found no tool calls in Studio")
	}
}

func TestStudioSyncSendsScriptsOnlyWhenAllowed(t *testing.T) {
	testkit.Isolate(t)
	root := t.TempDir()
	theme := filepath.Join(root, "user", "themes", "ink")
	testkit.Write(t, theme, testkit.Theme("ink"))
	config := func(allowed string) {
		testkit.Write(t, root, map[string]string{"user/config.json": `{"theme":"ink","modules":{"customJs":` + allowed + `}}`})
	}
	config("true")
	src := bundle.EmbeddedSource()
	srv := mcp.NewServer(&pane.API{RootDir: root, Source: src}, bundle.NewStudioPage(src))

	type update struct {
		Cursor   string
		Hooks    map[string]string
		Settings *pane.SettingsView
	}
	known := map[string]string{}
	sync := func(cursor string) update {
		t.Helper()
		var res struct {
			IsError           bool
			Content           []struct{ Text string }
			StructuredContent update
		}
		rpc(t, srv, "tools/call", map[string]any{"name": "studio_sync_themes", "arguments": map[string]any{"cursor": cursor, "known": known}}, &res)
		if res.IsError {
			t.Fatal("sync failed")
		}
		for _, c := range res.Content {
			if strings.Contains(c.Text, "scene-") {
				t.Error("theme code leaked into the text a model reads")
			}
		}
		if u := res.StructuredContent; u.Settings != nil {
			for _, m := range u.Settings.Themes {
				known[m.ID] = m.Source + ":" + m.HookRevision
			}
		}
		return res.StructuredContent
	}

	first := sync("")
	if !strings.Contains(first.Hooks["ink"], "scene-ink") {
		t.Fatal("allowed scene was not sent")
	}
	if idle := sync(first.Cursor); idle.Settings != nil || len(idle.Hooks) != 0 {
		t.Error("nothing changed, but everything was sent again")
	}
	testkit.Write(t, theme, map[string]string{"hook.js": "return ("})
	broken := sync(first.Cursor)
	if broken.Settings == nil || len(broken.Settings.ThemeErrors) != 1 || len(broken.Hooks) != 0 {
		t.Errorf("a broken scene must be reported and not sent: %+v", broken.Hooks)
	}
	testkit.Write(t, theme, map[string]string{"hook.js": testkit.Scene("scene-2")})
	if fixed := sync(broken.Cursor); !strings.Contains(fixed.Hooks["ink"], "scene-2") {
		t.Error("repaired scene was not sent")
	}
	config("false")
	if off := sync(""); len(off.Hooks) != 0 || known["ink"] != "user:" {
		t.Errorf("scripts still offered after they were turned off: %v, %q", off.Hooks, known["ink"])
	}
}

func TestStoreInstallAndUninstallHydrateAllHooksAndFallbackActiveTheme(t *testing.T) {
	testkit.Isolate(t)
	root := t.TempDir()
	testkit.Write(t, filepath.Join(root, "user", "themes", "moss"), testkit.Theme("moss"))
	testkit.Write(t, root, map[string]string{"user/config.json": `{"theme":"washi","modules":{"customJs":true}}`})

	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, body := range testkit.Theme("ink") {
		w, err := zw.Create("ink/" + name)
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

	src := bundle.EmbeddedSource()
	st := store.New(store.Config{
		RootDir: root,
		BaseURL: store.DefaultBaseURL,
		HTTPClient: testkit.Client(func(w http.ResponseWriter, r *http.Request) {
			if path.Base(r.URL.Path) == store.CatalogFileName {
				_ = json.NewEncoder(w).Encode(store.Catalog{
					SchemaVersion: 1,
					Tag:           store.DefaultCatalogTag,
					Themes: []store.CatalogTheme{{
						ID: "ink", Name: "Ink", Version: "1.0.0", Asset: "ink.zip",
						SizeBytes: int64(len(zipBytes)), SHA256: hex.EncodeToString(sum[:]), HasScene: true,
					}},
				})
				return
			}
			_, _ = w.Write(zipBytes)
		}),
	})
	srv := mcp.NewServer(&pane.API{RootDir: root, Source: src, Store: st}, bundle.NewStudioPage(src))

	var list struct {
		Tools []struct {
			Name        string
			InputSchema struct{ Properties map[string]any }
		}
	}
	rpc(t, srv, "tools/list", map[string]any{}, &list)
	hasKnownProp := false
	for _, tool := range list.Tools {
		if tool.Name == "studio_store_install" {
			_, hasKnownProp = tool.InputSchema.Properties["known"]
		}
	}
	if !hasKnownProp {
		t.Fatal("studio_store_install inputSchema is missing known property")
	}

	type storeReply struct {
		IsError           bool
		StructuredContent struct {
			Hooks    map[string]string
			Settings pane.SettingsView
		}
	}
	var installed storeReply
	rpc(t, srv, "tools/call", map[string]any{"name": "studio_store_install", "arguments": map[string]any{"id": "ink", "known": map[string]string{}}}, &installed)
	if installed.IsError || !strings.Contains(installed.StructuredContent.Hooks["ink"], "scene-ink") || !strings.Contains(installed.StructuredContent.Hooks["moss"], "scene-moss") {
		t.Fatalf("expected install to hydrate both ink and sibling moss hooks, got %+v", installed.StructuredContent.Hooks)
	}

	var saved storeReply
	rpc(t, srv, "tools/call", map[string]any{"name": "studio_save_settings", "arguments": map[string]any{"theme": "ink"}}, &saved)
	testkit.Write(t, filepath.Join(root, "user", "themes", "fern"), testkit.Theme("fern"))

	known := map[string]string{}
	for _, m := range installed.StructuredContent.Settings.Themes {
		if m.ID == "moss" {
			known["moss"] = m.Source + ":" + m.HookRevision
		}
	}
	var uninstalled storeReply
	rpc(t, srv, "tools/call", map[string]any{"name": "studio_store_uninstall", "arguments": map[string]any{"id": "ink", "known": known}}, &uninstalled)
	if uninstalled.IsError || uninstalled.StructuredContent.Settings.Config.Theme != bundle.DefaultTheme {
		t.Fatalf("expected active theme fallback to %q on uninstall, got %q", bundle.DefaultTheme, uninstalled.StructuredContent.Settings.Config.Theme)
	}
	if !strings.Contains(uninstalled.StructuredContent.Hooks["fern"], "scene-fern") || uninstalled.StructuredContent.Hooks["moss"] != "" {
		t.Fatalf("expected unhydrated sibling fern hook without known moss duplicate, got %+v", uninstalled.StructuredContent.Hooks)
	}
}
