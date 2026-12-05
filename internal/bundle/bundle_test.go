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
	wantPatch := map[string]bool{"theme": false, "i18n": true, "metrics": true, "zoomShortcuts": false}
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

func bootOf(t *testing.T, script string) bootPayload {
	t.Helper()
	i := strings.Index(script, `})({"version"`)
	if i < 0 {
		t.Fatal("boot payload not found in script")
	}
	var boot bootPayload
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
	if boot.Version != pv || boot.Preset != PresetDark || len(boot.I18nDict) < 2500 || !strings.Contains(boot.CSSText, ".ag-live-metrics-pill") || strings.Contains(boot.CSSText, ".ag-lm-ring-arc") {
		t.Errorf("boot: version=%s preset=%s dict=%d", boot.Version, boot.Preset, len(boot.I18nDict))
	}
	if strings.Contains(boot.CSSText, "#ag-telemetry-dock {") || strings.Contains(boot.CSSText, "#ag-telemetry-hover {") {
		t.Error("host boot.CSSText must not include sidecar dock/hover body rules")
	}
	if strings.Contains(script, "function renderDockBody") || strings.Contains(script, "function renderDockUnifiedChart") {
		t.Error("host script must not include sidecar dock-render.js functions")
	}
	if len(boot.Themes) < 4 || len(boot.ThemeTokensCSS) != len(boot.Themes) || len(boot.ThemeCraftCSS) != len(boot.Themes) {
		t.Errorf("embedded bundle must include all built-in themes via dual-layer maps, got themes=%d tokens=%d craft=%d", len(boot.Themes), len(boot.ThemeTokensCSS), len(boot.ThemeCraftCSS))
	}
	for _, m := range []string{"theme", "i18n", "metrics", "zoomShortcuts"} {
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
	for _, m := range []string{"theme", "metrics", "zoomShortcuts"} {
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

func TestThemeSwitchIsLightweightPrefWithStablePatchVersion(t *testing.T) {
	root := newRoot(t, "", `{"theme":"washi","preset":"dark"}`)
	c := NewController(Options{RootDir: root, Source: EmbeddedSource(), SidePane: true})
	struct1, prefs1 := c.RebuildDiff()
	if !struct1 || prefs1 {
		t.Fatalf("first build: structural=%v prefs=%v", struct1, prefs1)
	}
	cfg1, script1, pv1 := c.State()
	boot1 := bootOf(t, script1)
	if cfg1.Theme != "washi" || boot1.Theme != "washi" || boot1.UserConfig.Theme != "washi" {
		t.Fatalf("initial theme mismatch: cfg=%q boot=%q user=%q", cfg1.Theme, boot1.Theme, boot1.UserConfig.Theme)
	}

	os.WriteFile(filepath.Join(root, "user", "config.json"), []byte(`{"theme":"eclipse","preset":"dark"}`), 0o644)
	struct2, prefs2 := c.RebuildDiff()
	if struct2 || !prefs2 {
		t.Fatalf("switching theme must be a prefs-only change: structural=%v prefs=%v", struct2, prefs2)
	}
	cfg2, script2, pv2 := c.State()
	boot2 := bootOf(t, script2)
	if pv2 != pv1 || cfg2.Theme != "eclipse" || boot2.Theme != "eclipse" || boot2.UserConfig.Theme != "eclipse" {
		t.Fatalf("unexpected state after theme switch: pv=%s->%s cfg=%q boot=%q", pv1, pv2, cfg2.Theme, boot2.Theme)
	}
	if boot2.ThemeTokensCSS["washi"] == "" || boot2.ThemeTokensCSS["eclipse"] == "" || boot2.ThemeCraftCSS["monolith"] == "" {
		t.Fatalf("all built-in themes must remain embedded for instant switching")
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
	zetaPal, _ := json.Marshal(sampleValidPalette())
	alphaPal := sampleValidPalette()
	alphaPal.Light.Extra = map[string]string{"--alpha-only": "2"}
	alphaPalRaw, _ := json.Marshal(alphaPal)

	writeCore("themes/zeta/theme.json", `{"id":"zeta","name":"Zeta","order":2,"version":"1.0.0","accent":{"dark":"#111","light":"#222"},"swatches":{"dark":["#111"],"light":["#222"]}}`)
	writeCore("themes/zeta/palette.json", string(zetaPal))
	writeCore("themes/zeta/base.css", `html[data-ag-theme="zeta"] { --x: 1; }`)
	writeCore("themes/zeta/telemetry.css", `html[data-ag-theme="zeta"] #ag-telemetry-dock { --zeta-dock: 1; }`)
	writeCore("themes/zeta/icons.css", `html[data-ag-theme="zeta"] svg[data-ag-icon="new-chat"] > * { opacity: 0; }`)
	writeCore("themes/zeta/hook.js", `return { mount() { ctx.root.setAttribute("data-zeta", "1"); }, unmount() {} };`)
	writeCore("themes/alpha/theme.json", `{"id":"alpha","name":"Alpha","order":1,"version":"1.0.0","accent":{"dark":"#333","light":"#444"},"swatches":{"dark":["#333"],"light":["#444"]}}`)
	writeCore("themes/alpha/palette.json", string(alphaPalRaw))
	writeCore("themes/alpha/hook.js", `return { mount() { ctx.root.setAttribute("data-alpha", "1"); }, unmount() {} };`)
	writeCore("themes/classic/theme.json", `{"id":"classic","name":"Classic","order":4,"version":"1.0.0","accent":{"dark":"#555","light":"#666"},"swatches":{"dark":["#555"],"light":["#666"]}}`)
	writeCore("themes/classic/base.css", `html[data-ag-theme="classic"] { --z: 3; }`)
	writeCore("themes/broken/theme.json", `{not json`)

	diskSrc := DirSource(coreDir)
	packs := diskSrc.DiscoverThemes()
	if len(packs) != 3 || packs[0].Manifest.ID != "alpha" || packs[1].Manifest.ID != "zeta" || packs[2].Manifest.ID != "classic" {
		t.Fatalf("unexpected theme order: %+v", packs)
	}
	if !strings.Contains(packs[1].TelemetryCSS, "--zeta-dock: 1") {
		t.Fatalf("expected zeta telemetry.css to be discovered, got %q", packs[1].TelemetryCSS)
	}
	if !strings.Contains(packs[1].IconsCSS, `data-ag-icon="new-chat"`) {
		t.Fatalf("expected zeta icons.css to be discovered, got %q", packs[1].IconsCSS)
	}
	if packs[0].TelemetryCSS != "" || packs[0].IconsCSS != "" {
		t.Fatalf("expected missing optional telemetry.css/icons.css to stay empty for alpha, got telemetry=%q icons=%q", packs[0].TelemetryCSS, packs[0].IconsCSS)
	}
	// Verify ThemePack layer split helpers: TokenCSS (palette.json), CraftCSS (base+icons, NO telemetry), HostCSS, PaneCSS, StudioCSS.
	tokCSS := packs[1].TokenCSS()
	if !strings.Contains(tokCSS, `--background: #FAF7F0 !important;`) || !strings.Contains(tokCSS, `--background: #141417 !important;`) ||
		strings.Contains(tokCSS, "--x: 1") || strings.Contains(tokCSS, "--zeta-dock") || strings.Contains(tokCSS, `data-ag-icon`) {
		t.Fatalf("TokenCSS should contain only compiled palette CSS, got:\n%s", tokCSS)
	}
	craftCSS := packs[1].CraftCSS()
	if !strings.Contains(craftCSS, "--x: 1") || !strings.Contains(craftCSS, `data-ag-icon="new-chat"`) ||
		strings.Contains(craftCSS, "--zeta-dock") || strings.Contains(craftCSS, "--background: #FAF7F0") {
		t.Fatalf("CraftCSS should contain base.css + icons.css only (excluding telemetry.css and tokens), got:\n%s", craftCSS)
	}
	hostCSS := packs[1].HostCSS()
	if !strings.Contains(hostCSS, `--background: #FAF7F0 !important;`) || !strings.Contains(hostCSS, "--x: 1") ||
		!strings.Contains(hostCSS, `data-ag-icon="new-chat"`) || strings.Contains(hostCSS, "--zeta-dock") {
		t.Fatalf("HostCSS should contain TokenCSS + CraftCSS without telemetry.css, got:\n%s", hostCSS)
	}
	paneCSS := packs[1].PaneCSS()
	if !strings.Contains(paneCSS, `--background: #FAF7F0 !important;`) || !strings.Contains(paneCSS, "--zeta-dock: 1") ||
		strings.Contains(paneCSS, "--x: 1") || strings.Contains(paneCSS, `data-ag-icon`) {
		t.Fatalf("PaneCSS should contain TokenCSS + telemetry.css without host craft, got:\n%s", paneCSS)
	}
	if packs[1].StudioCSS() != tokCSS {
		t.Fatalf("StudioCSS must match TokenCSS")
	}
	if got := ResolveThemeID("missing", packs); got != "classic" {
		t.Fatalf("missing theme should fall back to classic, got %q", got)
	}
	if got := ResolveThemeID("zeta", packs); got != "zeta" {
		t.Fatalf("explicit theme should resolve to zeta, got %q", got)
	}

	root := newRoot(t, "", `{"theme":"zeta"}`)
	c := NewController(Options{
		RootDir:  root,
		Source:   diskSrc,
		SidePane: true,
	})
	c.RebuildIfNeeded()
	cfg, script, _ := c.State()
	boot := bootOf(t, script)
	if cfg.Theme != "zeta" || boot.Theme != "zeta" || len(boot.Themes) != 3 {
		t.Fatalf("unexpected boot theme state: cfg=%q boot=%+v", cfg.Theme, boot.Themes)
	}
	// State() builds the full all-theme bundle for CLI bundle / --once / tests.
	if len(boot.ThemeTokensCSS) != 3 || len(boot.ThemeCraftCSS) != 3 {
		t.Fatalf("expected all-themes dual-layer maps, got tokens=%d craft=%d", len(boot.ThemeTokensCSS), len(boot.ThemeCraftCSS))
	}
	if !strings.Contains(boot.ThemeTokensCSS["alpha"], "--alpha-only: 2;") {
		t.Fatalf("discovered theme alpha must be embedded in boot.ThemeTokensCSS, got %q", boot.ThemeTokensCSS["alpha"])
	}
	if !strings.Contains(boot.ThemeCraftCSS["classic"], "--z: 3") {
		t.Fatalf("discovered theme classic must be embedded in boot.ThemeCraftCSS, got %q", boot.ThemeCraftCSS["classic"])
	}
	if !strings.Contains(boot.ThemeCraftCSS["zeta"], "--x: 1") || !strings.Contains(boot.ThemeCraftCSS["zeta"], `data-ag-icon="new-chat"`) ||
		strings.Contains(boot.ThemeCraftCSS["zeta"], "--zeta-dock") {
		t.Fatalf("boot.ThemeCraftCSS[zeta] should exclude telemetry.css: %q", boot.ThemeCraftCSS["zeta"])
	}
	if !strings.Contains(script, `THEME_HOOKS["zeta"] = function(ctx) {`) || !strings.Contains(script, `THEME_HOOKS["alpha"] = function(ctx) {`) || strings.Contains(script, hooksPlaceholder) {
		t.Fatalf("all theme hooks should compile statically without placeholder")
	}

	// Split-Stage CDP helpers: NewDocShim, ActiveHostScript, SwarmScript, ThemeChunkJS.
	shim := c.NewDocShim()
	if !strings.Contains(shim, `__agRequestBoot('host')`) || !strings.Contains(shim, `ag-theme-tokens`) || !strings.Contains(shim, `"zeta"`) || strings.Contains(shim, `--alpha-only`) {
		t.Fatalf("unexpected NewDocShim output")
	}

	activeHost := c.ActiveHostScript()
	activeBoot := bootOf(t, activeHost)
	if len(activeBoot.ThemeTokensCSS) != 1 || activeBoot.ThemeTokensCSS["zeta"] == "" || activeBoot.ThemeTokensCSS["alpha"] != "" {
		t.Fatalf("ActiveHostScript must contain ONLY active theme tokens, got keys=%d", len(activeBoot.ThemeTokensCSS))
	}
	if len(activeBoot.ThemeCraftCSS) != 1 || activeBoot.ThemeCraftCSS["zeta"] == "" || strings.Contains(activeHost, `THEME_HOOKS["alpha"]`) {
		t.Fatalf("ActiveHostScript must contain ONLY active theme craft & hook")
	}

	swarmScript := c.SwarmScript()
	swarmBoot := bootOf(t, swarmScript)
	if len(swarmBoot.ThemeTokensCSS) != 1 || swarmBoot.ThemeTokensCSS["zeta"] == "" || len(swarmBoot.ThemeCraftCSS) != 0 || len(swarmBoot.I18nDict) != 0 {
		t.Fatalf("SwarmScript must include only active TokenCSS and zero craft/i18n")
	}
	if strings.Contains(swarmScript, `THEME_HOOKS["zeta"]`) {
		t.Fatalf("SwarmScript must not compile theme hooks")
	}

	chunk, ok := c.ThemeChunkJS("alpha")
	if !ok || !strings.Contains(chunk, `__ag_load_theme_chunk("alpha"`) || !strings.Contains(chunk, `--alpha-only`) || !strings.Contains(chunk, `data-alpha`) {
		t.Fatalf("ThemeChunkJS(alpha) missing expected payload: ok=%v", ok)
	}
	if _, ok := c.ThemeChunkJS("nonexistent"); ok {
		t.Fatalf("ThemeChunkJS must return false for unknown theme")
	}

	// Feature mapping covers themes/* (including palette.json/telemetry.css/icons.css), icon tagger, and 25-icons.css.
	for _, rel := range []string{"styles/10-theme-skeleton.css", "styles/25-icons.css", "runtime/22-icon-tagger.js", "themes/classic/palette.json", "themes/classic/base.css", "themes/classic/telemetry.css", "themes/classic/icons.css"} {
		if feat, ok := FeatureOfCoreFile(rel); !ok || feat != "theme" {
			t.Fatalf("expected %s to belong to theme feature, got (%q, %v)", rel, feat, ok)
		}
	}
	if _, ok := FeatureOfCoreFile("runtime/25-sidebar-entry.js"); ok {
		t.Fatalf("deleted runtime/25-sidebar-entry.js must not remain in FeatureGroups")
	}
}

func TestStudioPageBuildsAndEscapesInlinedAssets(t *testing.T) {
	// Missing studio files still produce valid self-contained MCP App HTML shell.
	empty := NewStudioPage(DirSource(t.TempDir())).MCPBytes()
	if !strings.Contains(string(empty), `data-ag-page-type="plugin"`) || !strings.Contains(string(empty), "AgyTheme Studio") {
		t.Fatalf("unexpected empty StudioPage:\n%s", empty)
	}

	dir := t.TempDir()
	os.MkdirAll(filepath.Join(dir, "studio"), 0o755)
	os.WriteFile(filepath.Join(dir, "studio", "studio.css"), []byte("/* </style> </STYLE> </Style> */ body{margin:0}"), 0o644)
	os.WriteFile(filepath.Join(dir, "studio", "mcp-app-sdk.js"), []byte("window.__AG_MCP_APP_SDK__={};/* </script> </SCRIPT> */"), 0o644)
	os.WriteFile(filepath.Join(dir, "studio", "studio.js"), []byte("var s='</script></Script>';"), 0o644)
	sp := NewStudioPage(DirSource(dir))
	mcpPage := string(sp.MCPBytes())
	lower := strings.ToLower(mcpPage)
	if strings.Count(lower, "</style>") != 1 || strings.Count(lower, "</script>") != 1 {
		t.Fatalf("StudioPage MCPBytes leaked closing tags:\n%s", mcpPage)
	}
	if !strings.Contains(mcpPage, "body{margin:0}") ||
		!strings.Contains(mcpPage, `<meta name="ag-studio-transport" content="mcp-app">`) ||
		!strings.Contains(mcpPage, `<meta name="ag-version" content="`+agytheme.Version+`">`) ||
		!strings.Contains(mcpPage, "__AG_MCP_APP_SDK__") {
		t.Fatalf("StudioPage MCPBytes missing transport meta, version meta, styles, or sdk:\n%s", mcpPage)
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

func assertBundleEq[T comparable](t *testing.T, label string, got, want T) {
	t.Helper()
	if got != want {
		t.Fatalf("%s: got %v, want %v", label, got, want)
	}
}

func assertBundleNoErr(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestTelemetryCacheModeDefaultsToSession(t *testing.T) {
	emptyCtrl := NewController(Options{RootDir: newRoot(t, "", `{}`), Source: EmbeddedSource()})
	assertBundleEq(t, "initial default telemetryCacheMode", emptyCtrl.Config().TelemetryCacheMode, "session")

	emptyCtrl.RebuildIfNeeded()
	cfg, script, _ := emptyCtrl.State()
	boot := bootOf(t, script)
	assertBundleEq(t, "rebuilt cfg telemetryCacheMode", cfg.TelemetryCacheMode, "session")
	assertBundleEq(t, "boot telemetryCacheMode", boot.TelemetryCacheMode, "session")
	assertBundleEq(t, "boot userConfig telemetryCacheMode", boot.UserConfig.TelemetryCacheMode, "session")

	invalidCtrl := NewController(Options{RootDir: newRoot(t, "", `{"telemetryCacheMode":"unknown"}`), Source: EmbeddedSource()})
	invalidCtrl.RebuildIfNeeded()
	assertBundleEq(t, "invalid telemetryCacheMode fallback", invalidCtrl.Config().TelemetryCacheMode, "session")

	stepCtrl := NewController(Options{RootDir: newRoot(t, "", `{"telemetryCacheMode":"step"}`), Source: EmbeddedSource()})
	stepCtrl.RebuildIfNeeded()
	assertBundleEq(t, "explicit step telemetryCacheMode", stepCtrl.Config().TelemetryCacheMode, "step")
}

func TestEmbeddedUserConfigTemplateDefaults(t *testing.T) {
	raw, err := fs.ReadFile(agytheme.UserFS, "user/config.json")
	assertBundleNoErr(t, err)
	var cfg map[string]any
	assertBundleNoErr(t, json.Unmarshal(raw, &cfg))
	assertBundleEq(t, "telemetryCacheMode", cfg["telemetryCacheMode"], any("session"))
	assertBundleEq(t, "dynamicBackground", cfg["dynamicBackground"], any(true))
	assertBundleEq(t, "autoUpdate", cfg["autoUpdate"], any(false))
	assertBundleEq(t, "standard module key count", len(ModuleKeys), 6)
}
