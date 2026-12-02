package bundle

import (
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	agytheme "github.com/Spanless/AgyTheme"
)

func TestParseFeatureSelection(t *testing.T) {
	only, err := ParseFeatureSelection("i18n,metrics", "")
	if err != nil {
		t.Fatal(err)
	}
	if !only.Explicit || !reflect.DeepEqual(only.Selected, map[string]bool{"theme": false, "i18n": true, "metrics": true, "fixes": false}) {
		t.Errorf("only: %+v", only)
	}
	wantPatch := map[string]bool{"theme": false, "i18n": true, "metrics": true, "deadlockHealer": false, "zoomShortcuts": false}
	if !reflect.DeepEqual(only.ModulesPatch, wantPatch) {
		t.Errorf("patch: %+v", only.ModulesPatch)
	}
	without, err := ParseFeatureSelection("", "metrics,fixes")
	if err != nil {
		t.Fatal(err)
	}
	if !without.Explicit || !reflect.DeepEqual(without.Selected, map[string]bool{"theme": true, "i18n": true, "metrics": false, "fixes": false}) {
		t.Errorf("without: %+v", without)
	}
	alias, _ := ParseFeatureSelection("ZH  zoom", "")
	if !alias.Selected["i18n"] || !alias.Selected["fixes"] || alias.Selected["theme"] {
		t.Errorf("alias: %+v", alias)
	}
	all, _ := ParseFeatureSelection("all", "theme")
	if all.Selected["theme"] || !all.Selected["metrics"] {
		t.Errorf("all minus theme: %+v", all)
	}
	none, _ := ParseFeatureSelection("", "")
	if none.Explicit {
		t.Errorf("default should not be explicit")
	}
	if _, err := ParseFeatureSelection("nonexistent", ""); err == nil || !strings.Contains(err.Error(), "Unknown feature") {
		t.Errorf("unknown: %v", err)
	}
	if _, err := ParseFeatureSelection(" , ", ""); err == nil || !strings.Contains(err.Error(), "Empty feature list") {
		t.Errorf("empty: %v", err)
	}
}

func TestFeatureCoreFilesExist(t *testing.T) {
	src := EmbeddedSource()
	for _, g := range FeatureGroups {
		for _, f := range g.CoreFiles {
			if !src.exists(f) {
				t.Errorf("feature %s lists missing core file %s", g.ID, f)
			}
		}
	}
}

func bootOf(t *testing.T, script string) BootPayload {
	t.Helper()
	i := strings.Index(script, `})({"version"`)
	if i < 0 {
		t.Fatal("boot payload not found in script")
	}
	var boot BootPayload
	if err := json.NewDecoder(strings.NewReader(script[i+3:])).Decode(&boot); err != nil {
		t.Fatal(err)
	}
	return boot
}

func newRoot(t *testing.T, state, config string) string {
	root := t.TempDir()
	os.MkdirAll(filepath.Join(root, "user"), 0o755)
	if state != "" {
		os.WriteFile(filepath.Join(root, "state.json"), []byte(state), 0o644)
	}
	if config != "" {
		os.WriteFile(filepath.Join(root, "user", "config.json"), []byte(config), 0o644)
	}
	return root
}

func TestNormalizePresetFallsBackToLight(t *testing.T) {
	if NormalizePreset(" dark ") != PresetDark {
		t.Error("dark should stay dark")
	}
	if NormalizePreset("onyx-dark") != PresetLight || NormalizePreset("") != PresetLight {
		t.Error("anything else should normalize to light")
	}
}

func TestBootTellsRuntimeWhetherTheSidePaneIsServed(t *testing.T) {
	served := NewController(Options{RootDir: newRoot(t, "", ""), Source: EmbeddedSource(), SidePane: true})
	served.RebuildIfNeeded()
	_, script, _ := served.State()
	if !bootOf(t, script).SidePane {
		t.Error("sidePane should be true when the side pane is served")
	}

	plain := NewController(Options{RootDir: newRoot(t, "", ""), Source: EmbeddedSource()})
	plain.RebuildIfNeeded()
	_, script, _ = plain.State()
	if bootOf(t, script).SidePane {
		t.Error("sidePane should be false without the side pane")
	}
}

func TestRebuildFullBundle(t *testing.T) {
	root := newRoot(t, "", "\uFEFF{\"preset\":\"dark\",\"channel\":\"stable\"}")
	c := NewController(Options{RootDir: root, Source: EmbeddedSource()})
	if !c.RebuildIfNeeded() {
		t.Fatal("first build should rebuild")
	}
	if c.RebuildIfNeeded() {
		t.Fatal("unchanged inputs should not rebuild")
	}
	cfg, script, pv := c.State()
	if cfg.Preset != PresetDark || cfg.Channel != "stable" {
		t.Errorf("cfg %+v", cfg)
	}
	if !strings.HasPrefix(pv, agytheme.Version+"-stable-") || len(pv) != len(agytheme.Version)+len("-stable-")+8 {
		t.Errorf("patch version %q", pv)
	}
	if strings.Contains(script, "__AG_BOOT_PAYLOAD__);") {
		t.Error("placeholder not replaced")
	}
	boot := bootOf(t, script)
	if boot.Version != pv || boot.Preset != PresetDark || len(boot.I18nDict) < 2500 || !strings.Contains(boot.CSSText, ".ag-lm-ring-arc") {
		t.Errorf("boot: version=%s preset=%s dict=%d", boot.Version, boot.Preset, len(boot.I18nDict))
	}
	if strings.Contains(boot.CSSText, "#ag-telemetry-dock {") || strings.Contains(boot.CSSText, "#ag-telemetry-hover {") {
		t.Error("host boot.CSSText must not include sidecar dock/hover body rules")
	}
	if strings.Contains(script, "function renderDockBody") || strings.Contains(script, "function renderDockUnifiedChart") {
		t.Error("host script must not include sidecar dock-render.js functions")
	}
	if len(boot.ThemeCSS) != 0 || len(boot.ThemeTokensCSS) != 1 || len(boot.ThemeCraftCSS) != 1 {
		t.Errorf("embedded bundle must inject only 1 active theme via dual-layer maps without duplicate ThemeCSS, got css=%d tokens=%d craft=%d", len(boot.ThemeCSS), len(boot.ThemeTokensCSS), len(boot.ThemeCraftCSS))
	}
	for _, m := range []string{"theme", "i18n", "metrics", "deadlockHealer", "zoomShortcuts"} {
		if boot.Modules[m] != true {
			t.Errorf("module %s should be on: %v", m, boot.Modules[m])
		}
	}

	os.WriteFile(filepath.Join(root, "user", "i18n.override.json"), []byte(`{"Settings":"偏好"}`), 0o644)
	if !c.RebuildIfNeeded() {
		t.Fatal("override change should rebuild")
	}
	_, script2, pv2 := c.State()
	if pv2 == pv || bootOf(t, script2).I18nDict["Settings"] != "偏好" {
		t.Errorf("override not applied: %s", pv2)
	}
}

func TestRebuildRespectsInstalledFeatures(t *testing.T) {
	root := newRoot(t, `{"version":"0.1.0","features":{"theme":false,"i18n":true,"metrics":false,"fixes":false}}`, `{"modules":{"theme":true,"metrics":true}}`)
	c := NewController(Options{RootDir: root, Source: EmbeddedSource()})
	c.RebuildIfNeeded()
	cfg, script, _ := c.State()
	boot := bootOf(t, script)
	for _, m := range []string{"theme", "metrics", "deadlockHealer", "zoomShortcuts"} {
		if boot.Modules[m] != false || cfg.ModuleOn(m) {
			t.Errorf("uninstalled module %s must be forced off", m)
		}
	}
	if boot.Modules["i18n"] != true || len(boot.I18nDict) < 2500 {
		t.Errorf("i18n should stay on")
	}
	if boot.CSSText != "" {
		t.Errorf("css should be empty, got %d bytes", len(boot.CSSText))
	}
	src := EmbeddedSource()
	for _, f := range []string{"runtime/20-theme-sync.js", "runtime/50-telemetry-ui.js", "runtime/10-guards.js"} {
		body := strings.TrimSpace(src.read(f))
		if len(body) > 200 && strings.Contains(script, body[:200]) {
			t.Errorf("runtime part %s of an uninstalled feature leaked into script", f)
		}
	}
	for _, f := range []string{"runtime/00-head.js", "runtime/60-i18n-engine.js"} {
		body := strings.TrimSpace(src.read(f))
		if !strings.Contains(script, body[:200]) {
			t.Errorf("runtime part %s missing", f)
		}
	}
}

func TestSafeModeIgnoresUserFiles(t *testing.T) {
	root := newRoot(t, "", `{"enabled":false,"preset":"dark","themeVars":{"x":1}}`)
	os.WriteFile(filepath.Join(root, "user", "custom.css"), []byte("body{color:red}"), 0o644)
	c := NewController(Options{RootDir: root, Source: EmbeddedSource(), Cli: CliOpts{SafeMode: true}})
	c.RebuildIfNeeded()
	_, script, _ := c.State()
	boot := bootOf(t, script)
	if !boot.Enabled || boot.Preset != PresetLight || boot.CustomCSS != "" || len(boot.ThemeVars) != 0 {
		t.Errorf("safe mode leaked user config: %+v", boot.UserConfig)
	}
}

func TestRebuildDiffSeparatesPrefsFromStructuralChanges(t *testing.T) {
	root := newRoot(t, "", `{"preset":"dark","telemetryLayout":"compact","telemetryCacheMode":"session"}`)
	c := NewController(Options{RootDir: root, Source: EmbeddedSource(), SidePane: true})
	struct1, prefs1 := c.RebuildDiff()
	if !struct1 || prefs1 {
		t.Fatalf("first build: structural=%v prefs=%v", struct1, prefs1)
	}
	_, _, pv1 := c.State()

	os.WriteFile(filepath.Join(root, "user", "config.json"), []byte(`{"preset":"dark","telemetryLayout":"detailed","telemetryCacheMode":"step"}`), 0o644)
	struct2, prefs2 := c.RebuildDiff()
	if struct2 || !prefs2 {
		t.Fatalf("prefs-only edit should not trigger structural rebuild: structural=%v prefs=%v", struct2, prefs2)
	}
	cfg2, _, pv2 := c.State()
	if pv2 != pv1 || cfg2.TelemetryLayout != "detailed" || cfg2.TelemetryCacheMode != "step" {
		t.Fatalf("unexpected state after prefs edit: pv=%s cfg=%+v", pv2, cfg2)
	}

	os.WriteFile(filepath.Join(root, "user", "config.json"), []byte(`{"preset":"dark","telemetryLayout":"detailed","telemetryCacheMode":"step","modules":{"i18n":false}}`), 0o644)
	struct3, _ := c.RebuildDiff()
	if !struct3 {
		t.Fatal("module toggle must trigger structural rebuild")
	}
}

func TestDynamicBackgroundDefaultsOnAndTogglesAsLightweightPref(t *testing.T) {
	root := newRoot(t, "", `{"preset":"dark"}`)
	c := NewController(Options{RootDir: root, Source: EmbeddedSource(), SidePane: true})
	c.RebuildDiff()
	cfg1, script1, pv1 := c.State()
	boot1 := bootOf(t, script1)
	if !cfg1.DynamicBackground || !boot1.DynamicBackground || !boot1.UserConfig.DynamicBackground {
		t.Fatalf("dynamic background must default on: cfg=%v boot=%v user=%v", cfg1.DynamicBackground, boot1.DynamicBackground, boot1.UserConfig.DynamicBackground)
	}

	os.WriteFile(filepath.Join(root, "user", "config.json"), []byte(`{"preset":"dark","dynamicBackground":false}`), 0o644)
	structural, prefs := c.RebuildDiff()
	if structural || !prefs {
		t.Fatalf("toggling dynamicBackground must be a prefs-only change: structural=%v prefs=%v", structural, prefs)
	}
	cfg2, script2, pv2 := c.State()
	boot2 := bootOf(t, script2)
	if pv2 != pv1 || cfg2.DynamicBackground || boot2.DynamicBackground || boot2.UserConfig.DynamicBackground {
		t.Fatalf("unexpected state after disabling: pv=%s→%s cfg=%v boot=%v", pv1, pv2, cfg2.DynamicBackground, boot2.DynamicBackground)
	}
}

func TestThemeDiscoveryOrderingFallbackAndStaticHookCompilation(t *testing.T) {
	coreDir := t.TempDir()
	writeCore := func(rel, content string) {
		p := filepath.Join(coreDir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	src := EmbeddedSource()
	for _, f := range []string{"runtime/00-head.js", "runtime/20-theme-sync.js", "runtime/90-tail.js", "styles/00-base.css"} {
		writeCore(f, src.read(f))
	}
	writeCore("themes/zeta/theme.json", `{"id":"zeta","name":"Zeta","order":2,"version":"1.0.0","accent":{"dark":"#111","light":"#222"},"swatches":{"dark":["#111"],"light":["#222"]}}`)
	writeCore("themes/zeta/light.css", `html[data-ag-theme="zeta"]:not([data-ag-theme-mode="dark"]) { --zeta-light: #fff; }`)
	writeCore("themes/zeta/dark.css", `html[data-ag-theme="zeta"][data-ag-theme-mode="dark"] { --zeta-dark: #000; }`)
	writeCore("themes/zeta/base.css", `html[data-ag-theme="zeta"] { --x: 1; }`)
	writeCore("themes/zeta/telemetry.css", `html[data-ag-theme="zeta"] { --ag-theme-c-cache: #12AB34; }`)
	writeCore("themes/zeta/icons.css", `html[data-ag-theme="zeta"] svg[data-ag-icon="new-chat"] > * { opacity: 0; }`)
	writeCore("themes/zeta/hook.js", `return { mount() { ctx.root.setAttribute("data-zeta", "1"); }, unmount() {} };`)
	writeCore("themes/alpha/theme.json", `{"id":"alpha","name":"Alpha","order":1,"version":"1.0.0","accent":{"dark":"#333","light":"#444"},"swatches":{"dark":["#333"],"light":["#444"]}}`)
	writeCore("themes/alpha/light.css", `html[data-ag-theme="alpha"] { --y: 2; }`)
	writeCore("themes/alpha/hook.js", `return { mount() { ctx.root.setAttribute("data-alpha", "1"); }, unmount() {} };`)
	writeCore("themes/classic/theme.json", `{"id":"classic","name":"Classic","order":4,"version":"1.0.0","accent":{"dark":"#555","light":"#666"},"swatches":{"dark":["#555"],"light":["#666"]}}`)
	writeCore("themes/classic/base.css", `html[data-ag-theme="classic"] { --z: 3; }`)
	writeCore("themes/broken/theme.json", `{not json`)

	diskSrc := DirSource(coreDir)
	packs := diskSrc.DiscoverThemes()
	if len(packs) != 3 || packs[0].Manifest.ID != "alpha" || packs[1].Manifest.ID != "zeta" || packs[2].Manifest.ID != "classic" {
		t.Fatalf("unexpected theme order: %+v", packs)
	}
	if !strings.Contains(packs[1].TelemetryCSS, "--ag-theme-c-cache: #12AB34") {
		t.Fatalf("expected zeta telemetry.css to be discovered, got %q", packs[1].TelemetryCSS)
	}
	if !strings.Contains(packs[1].IconsCSS, `data-ag-icon="new-chat"`) {
		t.Fatalf("expected zeta icons.css to be discovered, got %q", packs[1].IconsCSS)
	}
	if packs[0].TelemetryCSS != "" || packs[0].IconsCSS != "" {
		t.Fatalf("expected missing optional telemetry.css/icons.css to stay empty for alpha, got telemetry=%q icons=%q", packs[0].TelemetryCSS, packs[0].IconsCSS)
	}
	// Verify ThemePack layer split helpers: TokenCSS, CraftCSS, HostCSS, PaneCSS, and backward-compatible CombinedCSS.
	tokCSS := packs[1].TokenCSS()
	if !strings.Contains(tokCSS, "--zeta-light") || !strings.Contains(tokCSS, "--zeta-dark") ||
		strings.Contains(tokCSS, "--x: 1") || strings.Contains(tokCSS, "--ag-theme-c-cache") || strings.Contains(tokCSS, `data-ag-icon`) {
		t.Fatalf("TokenCSS should contain only light.css + dark.css, got:\n%s", tokCSS)
	}
	craftCSS := packs[1].CraftCSS()
	if !strings.Contains(craftCSS, "--x: 1") || !strings.Contains(craftCSS, `data-ag-icon="new-chat"`) ||
		strings.Contains(craftCSS, "--zeta-light") || strings.Contains(craftCSS, "--ag-theme-c-cache") {
		t.Fatalf("CraftCSS should contain only base.css + icons.css (no telemetry.css), got:\n%s", craftCSS)
	}
	hostCSS := packs[1].HostCSS()
	if !strings.Contains(hostCSS, "--zeta-light") || !strings.Contains(hostCSS, "--zeta-dark") ||
		!strings.Contains(hostCSS, "--x: 1") || !strings.Contains(hostCSS, `data-ag-icon="new-chat"`) ||
		strings.Contains(hostCSS, "--ag-theme-c-cache") {
		t.Fatalf("HostCSS should contain TokenCSS + CraftCSS without telemetry.css, got:\n%s", hostCSS)
	}
	paneCSS := packs[1].PaneCSS()
	if !strings.Contains(paneCSS, "--zeta-light") || !strings.Contains(paneCSS, "--zeta-dark") ||
		!strings.Contains(paneCSS, "--ag-theme-c-cache: #12AB34") ||
		strings.Contains(paneCSS, "--x: 1") || strings.Contains(paneCSS, `data-ag-icon`) {
		t.Fatalf("PaneCSS should contain TokenCSS + telemetry.css without host craft, got:\n%s", paneCSS)
	}
	combined := packs[1].CombinedCSS()
	idxBase := strings.Index(combined, "--x: 1")
	idxTelemetry := strings.Index(combined, "--ag-theme-c-cache")
	idxIcons := strings.Index(combined, `data-ag-icon="new-chat"`)
	if idxBase < 0 || idxTelemetry < idxBase || idxIcons < idxTelemetry {
		t.Fatalf("expected CombinedCSS order base -> telemetry -> icons, got:\n%s", combined)
	}
	if got := ResolveThemeID("missing", packs); got != "classic" {
		t.Fatalf("missing theme should fall back to classic, got %q", got)
	}
	if got := ResolveThemeID("zeta", packs); got != "zeta" {
		t.Fatalf("explicit theme should resolve to zeta, got %q", got)
	}

	root := newRoot(t, "", `{"theme":"zeta"}`)
	c := NewController(Options{
		RootDir:   root,
		Source:    diskSrc,
		SidePane:  true,
		StudioURL: "http://127.0.0.1:4321/studio?token=abc",
	})
	c.RebuildIfNeeded()
	cfg, script, _ := c.State()
	boot := bootOf(t, script)
	if cfg.Theme != "zeta" || boot.Theme != "zeta" || len(boot.Themes) != 3 {
		t.Fatalf("unexpected boot theme state: cfg=%q boot=%+v", cfg.Theme, boot.Themes)
	}
	if boot.StudioURL != "http://127.0.0.1:4321/studio?token=abc" {
		t.Fatalf("unexpected studioUrl: %q", boot.StudioURL)
	}
	// Active-theme-only host injection: ONLY zeta is present in ThemeTokensCSS/ThemeCraftCSS (ThemeCSS omitted to avoid duplicating host CSS), and telemetry.css is excluded.
	if len(boot.ThemeCSS) != 0 || len(boot.ThemeTokensCSS) != 1 || len(boot.ThemeCraftCSS) != 1 {
		t.Fatalf("expected active-theme-only dual-layer maps with empty ThemeCSS, got css=%d tokens=%d craft=%d", len(boot.ThemeCSS), len(boot.ThemeTokensCSS), len(boot.ThemeCraftCSS))
	}
	if _, leaked := boot.ThemeTokensCSS["alpha"]; leaked {
		t.Fatalf("inactive theme alpha must not be injected into boot.ThemeTokensCSS")
	}
	if _, leaked := boot.ThemeCraftCSS["classic"]; leaked {
		t.Fatalf("inactive theme classic must not be injected into boot.ThemeCraftCSS")
	}
	if !strings.Contains(boot.ThemeTokensCSS["zeta"], "--zeta-light") || !strings.Contains(boot.ThemeTokensCSS["zeta"], "--zeta-dark") ||
		strings.Contains(boot.ThemeTokensCSS["zeta"], "--x: 1") || strings.Contains(boot.ThemeTokensCSS["zeta"], "--ag-theme-c-cache") {
		t.Fatalf("boot.ThemeTokensCSS[zeta] should contain only tokens: %q", boot.ThemeTokensCSS["zeta"])
	}
	if !strings.Contains(boot.ThemeCraftCSS["zeta"], "--x: 1") || !strings.Contains(boot.ThemeCraftCSS["zeta"], `data-ag-icon="new-chat"`) ||
		strings.Contains(boot.ThemeCraftCSS["zeta"], "--zeta-light") || strings.Contains(boot.ThemeCraftCSS["zeta"], "--ag-theme-c-cache") {
		t.Fatalf("boot.ThemeCraftCSS[zeta] should contain only craft CSS (no telemetry.css): %q", boot.ThemeCraftCSS["zeta"])
	}
	if !strings.Contains(script, `THEME_HOOKS["zeta"] = function(ctx) {`) || strings.Contains(script, hooksPlaceholder) {
		t.Fatalf("active hook.js should compile statically without placeholder")
	}
	if strings.Contains(script, `THEME_HOOKS["alpha"]`) || strings.Contains(script, `data-alpha`) {
		t.Fatalf("inactive theme hook must not be compiled into host bundle")
	}

	// Feature mapping covers themes/* (including telemetry.css/icons.css), icon tagger, optional theme skeleton, and sidebar entry.
	for _, rel := range []string{"styles/10-theme-skeleton.css", "runtime/22-icon-tagger.js", "runtime/25-sidebar-entry.js", "themes/classic/base.css", "themes/classic/telemetry.css", "themes/classic/icons.css"} {
		if feat, ok := FeatureOfCoreFile(rel); !ok || feat != "theme" {
			t.Fatalf("expected %s to belong to theme feature, got (%q, %v)", rel, feat, ok)
		}
	}
}

func TestStudioPageBuildsAndEscapesInlinedAssets(t *testing.T) {
	// Missing studio files still produce valid self-contained HTML shell.
	empty := NewStudioPage(DirSource(t.TempDir())).Bytes()
	if !strings.Contains(string(empty), `data-ag-page-type="plugin"`) || !strings.Contains(string(empty), "AgyTheme Studio") {
		t.Fatalf("unexpected empty StudioPage:\n%s", empty)
	}

	dir := t.TempDir()
	os.MkdirAll(filepath.Join(dir, "studio"), 0o755)
	os.WriteFile(filepath.Join(dir, "studio", "studio.css"), []byte("/* </style> */ body{margin:0}"), 0o644)
	os.WriteFile(filepath.Join(dir, "studio", "studio.js"), []byte("var s='</script>';"), 0o644)
	page := string(NewStudioPage(DirSource(dir)).Bytes())
	if strings.Count(page, "</style>") != 1 || strings.Count(page, "</script>") != 1 {
		t.Fatalf("StudioPage leaked closing tags:\n%s", page)
	}
	if !strings.Contains(page, "body{margin:0}") {
		t.Fatalf("StudioPage missing inlined css:\n%s", page)
	}
}

func TestI18nDictionary(t *testing.T) {
	raw, err := fs.ReadFile(agytheme.CoreFS, "core/i18n.json")
	if err != nil {
		t.Fatal(err)
	}
	var dict map[string]any
	if err := json.Unmarshal(raw, &dict); err != nil {
		t.Fatal(err)
	}
	if len(dict) < 2500 {
		t.Errorf("expected >= 2500 entries, got %d", len(dict))
	}
	if _, ok := dict["Settings"].(string); !ok {
		t.Error("Settings should be translated")
	}
	for _, k := range []string{"Minimal", "Low", "Medium", "High", "Extra", "Extra High", "XHigh", "Max", "Orchestrator", "Orchestrator (Carbon)", "Orchestrator (Argon)"} {
		if _, ok := dict[k]; ok {
			t.Errorf("model/effort label %q should stay untranslated", k)
		}
	}
}
