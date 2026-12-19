package mcp_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/Spanless/AgyTheme/internal/mcp"
	"github.com/Spanless/AgyTheme/internal/pane"
)

func TestStudioThemeSync(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "user", "themes", "ink")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	put := func(path, body string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	src := bundle.EmbeddedSource()
	palette, err := os.ReadFile("../../core/themes/classic/palette.json")
	if err != nil {
		t.Fatal(err)
	}
	put(filepath.Join(dir, "theme.json"), `{"id":"ink","name":"Ink"}`)
	put(filepath.Join(dir, "palette.json"), string(palette))
	config := filepath.Join(root, "user", "config.json")
	put(config, `{"theme":"ink","modules":{"customJs":true}}`)
	hook := filepath.Join(dir, "hook.js")
	put(hook, "return ctx.createLiveScene(ctx, {id:'one'});")
	srv := mcp.NewServer(&pane.API{RootDir: root, Source: src}, bundle.NewStudioPage(src))

	type syncUpdate struct {
		Cursor   string            `json:"cursor"`
		Hooks    map[string]string `json:"hooks"`
		Settings *pane.SettingsView `json:"settings"`
	}
	known := map[string]string{}
	refresh := func(cursor string) syncUpdate {
		t.Helper()
		res := callStdioTool(t, srv, "studio_sync_themes", map[string]any{"cursor": cursor, "known": known})
		if res.IsError || (len(res.Content) > 0 && strings.Contains(res.Content[0].Text, "createLiveScene")) {
			t.Fatal("sync error or code leaked into tool text")
		}
		var u syncUpdate
		if err := json.Unmarshal(res.StructuredContent, &u); err != nil {
			t.Fatal(err)
		}
		if u.Cursor == "" {
			t.Fatal("missing cursor")
		}
		if u.Settings != nil {
			for _, m := range u.Settings.Themes {
				known[m.ID] = m.Source + ":" + m.HookRevision
			}
		}
		return u
	}

	first := refresh("")
	if !strings.Contains(first.Hooks["ink"], "one") {
		t.Fatal("initial scene missing")
	}
	if idle := refresh(first.Cursor); idle.Settings != nil || len(idle.Hooks) != 0 {
		t.Fatal("unchanged poll returned resources")
	}

	for _, name := range []string{"open_studio", "studio_get_settings"} {
		res := callStdioTool(t, srv, name, map[string]any{})
		var payload struct {
			Cursor   string                 `json:"cursor"`
			Settings struct{ Cursor string `json:"cursor"` } `json:"settings"`
		}
		if err := json.Unmarshal(res.StructuredContent, &payload); err != nil {
			t.Fatal(err)
		}
		cursor := payload.Cursor
		if name == "open_studio" {
			cursor = payload.Settings.Cursor
		}
		if cursor != first.Cursor || refresh(cursor).Settings != nil {
			t.Fatalf("%s failed to provide a reusable cursor", name)
		}
	}

	saveRes := callStdioTool(t, srv, "studio_save_settings", map[string]any{"autoUpdate": false})
	var saved struct {
		Cursor string `json:"cursor"`
	}
	if err := json.Unmarshal(saveRes.StructuredContent, &saved); err != nil || saved.Cursor == "" || refresh(saved.Cursor).Settings != nil {
		t.Fatal("save caused duplicate full snapshot")
	}
	first.Cursor = saved.Cursor

	put(hook, "return (")
	bad := refresh(first.Cursor)
	if bad.Settings == nil || len(bad.Settings.ThemeErrors) != 1 || len(bad.Hooks) != 0 || bad.Settings.ThemeHashes["ink"] != first.Settings.ThemeHashes["ink"] {
		t.Fatal("failed save replaced good version")
	}
	put(hook, "return ctx.createLiveScene(ctx, {id:'second'});")
	fixed := refresh(bad.Cursor)
	if len(fixed.Hooks) != 1 || !strings.Contains(fixed.Hooks["ink"], "second") || len(fixed.Settings.ThemeErrors) != 0 {
		t.Fatal("repair did not send only the new script")
	}
	put(config, `{"theme":"ink","modules":{"customJs":false}}`)
	off := refresh(fixed.Cursor)
	if off.Settings == nil || off.Settings.Config.Modules["customJs"] || len(off.Hooks) != 0 || known["ink"] != "user:" {
		t.Fatal("script survived permission change")
	}
}
