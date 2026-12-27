package bundle

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Spanless/AgyTheme/internal/testkit"
)

func TestShippedThemesLoad(t *testing.T) {
	packs, errs := EmbeddedSource().DiscoverThemesWithErrors()
	if len(errs) != 0 {
		t.Fatalf("built-in themes: %+v", errs)
	}
	builtin := map[string]bool{}
	for _, p := range packs {
		builtin[p.Manifest.ID] = true
	}
	if !builtin[DefaultTheme] || !builtin[FallbackTheme] {
		t.Fatalf("default or fallback theme missing from %v", builtin)
	}
	manifests, err := filepath.Glob("../../packs/*/theme.json")
	if err != nil || len(manifests) == 0 {
		t.Fatalf("no theme packs found: %v", err)
	}
	for _, m := range manifests {
		dir := filepath.Dir(m)
		id := filepath.Base(dir)
		if builtin[id] {
			t.Errorf("pack %s reuses a built-in id", id)
		}
		if _, err := ValidatePackDir(dir, id, "official"); err != nil {
			t.Errorf("pack %s: %v", id, err)
		}
	}
}

func TestThemePrecedenceAndIsolation(t *testing.T) {
	broken := testkit.Theme(FallbackTheme)
	broken["palette.json"] = `{"version":2}`
	for _, tc := range []struct {
		name, id    string
		store, user map[string]string
		want        string
		errors      int
	}{
		{"store theme loads", "ink", testkit.Theme("ink"), nil, "official", 0},
		{"user beats store", "ink", testkit.Theme("ink"), testkit.Theme("ink"), "user", 0},
		{"user beats built-in", FallbackTheme, nil, testkit.Theme(FallbackTheme), "user", 0},
		{"store cannot replace built-in", FallbackTheme, testkit.Theme(FallbackTheme), nil, "builtin", 1},
		{"broken override leaves built-in", FallbackTheme, nil, broken, "builtin", 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store, user := filepath.Join(t.TempDir(), "store"), filepath.Join(t.TempDir(), "user")
			if tc.store != nil {
				testkit.Write(t, filepath.Join(store, tc.id), tc.store)
			}
			if tc.user != nil {
				testkit.Write(t, filepath.Join(user, tc.id), tc.user)
			}
			src := EmbeddedSource().WithStoreThemes(store).WithUserThemes(user, false)
			_, errs := src.DiscoverThemesWithErrors()
			got, _ := src.FindExactThemePack(tc.id)
			if got.Manifest.Source != tc.want || len(errs) != tc.errors {
				t.Fatalf("source = %q, want %q; errors = %+v, want %d", got.Manifest.Source, tc.want, errs, tc.errors)
			}
		})
	}
}

// A theme's scene and user/custom.js are code from outside. They run only with a readable config that allows them.
func TestUserScriptsNeedPermission(t *testing.T) {
	testkit.Isolate(t)
	const custom = "window.__custom_marker = 1;"
	setup := func(t *testing.T, config string, safe bool) (*Controller, string) {
		root := t.TempDir()
		testkit.Write(t, filepath.Join(root, "user", "themes", "ink"), testkit.Theme("ink"))
		testkit.Write(t, filepath.Join(root, "store", "themes", "jade"), testkit.Theme("jade"))
		testkit.Write(t, filepath.Join(root, "user"), map[string]string{"custom.js": custom, "config.json": config})
		c := NewController(Options{RootDir: root, Source: EmbeddedSource(), Cli: CliOpts{SafeMode: safe}})
		c.RebuildDiff()
		return c, filepath.Join(root, "user")
	}
	published := func(c *Controller) string {
		_, full, _ := c.State()
		ink, _ := c.ThemeChunkJS("ink")
		jade, _ := c.ThemeChunkJS("jade")
		return full + c.ActiveHostScript() + c.NewDocShim() + ink + jade
	}
	const allowed = `{"theme":"ink","modules":{"customJs":true}}`
	markers := []string{custom, "scene-ink", "scene-jade"}

	c, userDir := setup(t, allowed, false)
	for _, m := range markers {
		if !strings.Contains(published(c), m) {
			t.Fatalf("allowed script missing: %s", m)
		}
	}
	corrupt := []string{``, `null`, `{"theme":"ink","modules":{"customJs":true},}`}
	for _, config := range corrupt {
		testkit.Write(t, userDir, map[string]string{"config.json": config})
		c.RebuildDiff()
		if c.Config().Enabled {
			t.Errorf("config %q left the app enabled", config)
		}
		for _, m := range markers {
			if strings.Contains(published(c), m) {
				t.Errorf("config %q still published %s", config, m)
			}
		}
	}
	testkit.Write(t, userDir, map[string]string{"config.json": allowed})
	c.RebuildDiff()
	if !strings.Contains(published(c), "scene-ink") {
		t.Error("repaired config did not recover")
	}

	for name, blocked := range map[string]struct {
		config string
		safe   bool
	}{
		"customJs off":   {`{"theme":"ink","modules":{"customJs":false}}`, false},
		"safe mode":      {allowed, true},
		"corrupt, fresh": {corrupt[2], false},
	} {
		c, _ := setup(t, blocked.config, blocked.safe)
		for _, m := range markers {
			if strings.Contains(published(c), m) {
				t.Errorf("%s: published %s", name, m)
			}
		}
	}
}

// Themes are edited while the app runs, so a half-saved file must not disturb it.
func TestSlotFiles(t *testing.T) {
	load := func(change map[string]string) (*ThemePack, error) {
		files := testkit.Theme("ink")
		for name, body := range change {
			files[name] = body
		}
		dir := filepath.Join(t.TempDir(), "ink")
		testkit.Write(t, dir, files)
		return ValidatePackDir(dir, "ink", "user")
	}
	const components, slots = `{"button":{"radius":"3px"}}`, `{"sidebar.item":{"radius":"9px","selected":{"fill":"var(--theme-a)"}}}`
	single := strings.Replace(testkit.Palette, `"version": 2,`, `"version": 2, "components": `+components+`, "slots": `+slots+`,`, 1)
	single = strings.NewReplacer(`"light": {`, `"light": {"extensions":{"--theme-a":"#F0E0C0"},`, `"dark": {`, `"dark": {"extensions":{"--theme-a":"#302818"},`).Replace(single)
	one, err := load(map[string]string{"palette.json": single})
	if err != nil {
		t.Fatal(err)
	}
	split := map[string]string{
		"slots/shared.json":  `{"components":` + components + `,"light":{"--theme-a":"#F0E0C0"}}`,
		"slots/sidebar.json": `{"slots":` + slots + `,"dark":{"--theme-a":"#302818"}}`,
	}
	many, err := load(split)
	if err != nil {
		t.Fatal(err)
	}
	if one.HostCSS() != many.HostCSS() || one.PaneCSS() != many.PaneCSS() || one.StudioCSS() != many.StudioCSS() {
		t.Error("a theme split into files looks different from the same theme in one file")
	}

	for name, tc := range map[string]struct{ file, body, want string }{
		"written twice": {"slots/menu.json", `{"light":{"--theme-a":"red"}}`, "slots/shared.json and slots/menu.json"},
		"wrong file":    {"slots/menu.json", `{"slots":{"sidebar.row":{}}}`, "slots/sidebar.json"},
		"newer engine":  {"theme.json", `{"id":"ink","name":"ink","version":"1.0.0","minEngine":"999.0.0","later":1}`, "needs AgyTheme 999.0.0"},
	} {
		change := map[string]string{"slots/shared.json": split["slots/shared.json"], tc.file: tc.body}
		if _, err := load(change); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: got %v, want an error naming %q", name, err, tc.want)
		}
	}
}

func TestLiveEdits(t *testing.T) {
	testkit.Isolate(t)
	root := t.TempDir()
	dir := filepath.Join(root, "user", "themes", "ink")
	testkit.Write(t, dir, testkit.Theme("ink"))
	testkit.Write(t, root, map[string]string{"user/config.json": `{"theme":"ink"}`})
	c := NewController(Options{RootDir: root, Source: EmbeddedSource()})
	c.RebuildDiff()
	for _, tc := range []struct {
		file, body string
		want       RuntimeChanges
	}{
		{"telemetry.css", ".dock-edit { opacity: .9 }", RuntimeChanges{Dock: true}},
		{"slots/dock.json", `{"slots":{"dock.card":{"radius":"3px"}}}`, RuntimeChanges{Dock: true}},
		{"base.css", ".host-edit { opacity: .9 }", RuntimeChanges{Host: true}},
		{"hook.js", "return (", RuntimeChanges{}},
		{"hook.js", testkit.Scene("scene-edited"), RuntimeChanges{Host: true}},
		{"palette.json", "{", RuntimeChanges{}},
	} {
		testkit.Write(t, dir, map[string]string{tc.file: tc.body})
		if got := c.RebuildDiff(); got != tc.want {
			t.Errorf("%s = %q changed %+v, want %+v", tc.file, tc.body, got, tc.want)
		}
	}
	if script := c.ActiveHostScript(); !strings.Contains(script, "scene-edited") || !strings.Contains(script, ".host-edit") {
		t.Error("last good version is not the one running")
	}
	// The kept version must still lose its script when permission goes away.
	src := EmbeddedSource().WithUserThemes(filepath.Dir(dir), true)
	if p, ok := src.FindExactThemePack("ink"); ok && p.HookJS != "" {
		t.Error("kept version ignored the script permission")
	}
}

func TestAuthoringGuideExampleLoads(t *testing.T) {
	doc, err := os.ReadFile("../../references/theme-authoring.md")
	if err != nil {
		t.Fatal(err)
	}
	blocks := strings.Split(string(doc), "```json")
	if len(blocks) < 3 {
		t.Fatal("the guide lost its opening theme.json and palette.json example")
	}
	files := map[string]string{}
	for i, name := range []string{"theme.json", "palette.json"} {
		files[name], _, _ = strings.Cut(blocks[i+1], "```")
	}
	dir := filepath.Join(t.TempDir(), "mint")
	testkit.Write(t, dir, files)
	if _, err := ValidatePackDir(dir, "mint", "user"); err != nil {
		t.Fatal(err)
	}
}
