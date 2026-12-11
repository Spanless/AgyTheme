package bundle

import (
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"testing"
)

func repoRoot(t *testing.T) string {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("cannot resolve caller path")
	}
	return filepath.Clean(filepath.Join(filepath.Dir(file), "..", ".."))
}

func assertNoDuplicateDeclsPerBlock(t *testing.T, label, css string) {
	t.Helper()
	for bi, blk := range strings.Split(css, "}") {
		open := strings.IndexByte(blk, '{')
		if open < 0 {
			continue
		}
		seen := map[string]bool{}
		for _, line := range strings.Split(blk[open+1:], "\n") {
			trimmed := strings.TrimSpace(line)
			if !strings.HasPrefix(trimmed, "--") {
				continue
			}
			colon := strings.IndexByte(trimmed, ':')
			if colon < 0 {
				continue
			}
			prop := strings.TrimSpace(trimmed[:colon])
			if seen[prop] {
				t.Fatalf("%s block %d emitted duplicate CSS property %q", label, bi, prop)
			}
			seen[prop] = true
		}
	}
}

func TestEmbeddedThemesI18nAndDefaultConfig(t *testing.T) {
	src := EmbeddedSource()
	packs, errs := src.DiscoverThemesWithErrors()
	if len(errs) != 0 {
		t.Fatalf("unexpected embedded theme errors: %+v", errs)
	}
	if len(packs) < 4 {
		t.Fatalf("expected >=4 embedded themes, got %d", len(packs))
	}
	hasClassic := false
	for _, pack := range packs {
		mf := pack.Manifest
		if mf.ID == "classic" {
			hasClassic = true
		}
		if mf.Source != "builtin" {
			t.Fatalf("embedded theme %s expected source=builtin, got %q", mf.ID, mf.Source)
		}
		pal, err := ParsePalette(src.read("themes/" + mf.ID + "/palette.json"))
		if err != nil {
			t.Fatalf("theme %s ParsePalette: %v", mf.ID, err)
		}
		if err := ValidatePalette(mf.ID, pal); err != nil {
			t.Fatalf("theme %s ValidatePalette: %v", mf.ID, err)
		}
		if pack.Palette == nil {
			t.Fatalf("embedded theme %s failed to compile palette", mf.ID)
		}
		if mf.Preview != nil {
			if err := validatePreviewSlot(mf.ID, "preview.greetingSlot", mf.Preview.GreetingSlot); err != nil {
				t.Fatalf("theme %s preview.greetingSlot: %v", mf.ID, err)
			}
			if err := validatePreviewSlot(mf.ID, "preview.composerSlot", mf.Preview.ComposerSlot); err != nil {
				t.Fatalf("theme %s preview.composerSlot: %v", mf.ID, err)
			}
		}
		if err := ValidateThemeCSS(mf.ID, "base.css", src.read("themes/"+mf.ID+"/base.css")); err != nil {
			t.Fatalf("theme %s base.css: %v", mf.ID, err)
		}
		if err := ValidateThemeCSS(mf.ID, "craft.css", src.read("themes/"+mf.ID+"/craft.css")); err != nil {
			t.Fatalf("theme %s craft.css: %v", mf.ID, err)
		}
		if err := ValidateThemeCSS(mf.ID, "telemetry.css", src.read("themes/"+mf.ID+"/telemetry.css")); err != nil {
			t.Fatalf("theme %s telemetry.css: %v", mf.ID, err)
		}
		if err := ValidateIconsCSS(mf.ID, src.read("themes/"+mf.ID+"/icons.css")); err != nil {
			t.Fatalf("theme %s icons.css: %v", mf.ID, err)
		}
		assertNoDuplicateDeclsPerBlock(t, mf.ID+"/palette", CompilePaletteCSS(mf.ID, pal))
		assertNoDuplicateDeclsPerBlock(t, mf.ID+"/host", pack.HostCSS())
		assertNoDuplicateDeclsPerBlock(t, mf.ID+"/pane", pack.PaneCSS())
		assertNoDuplicateDeclsPerBlock(t, mf.ID+"/studio", pack.StudioCSS())
		assertBuiltinThemeParity(t, mf, pal)
	}
	if !hasClassic {
		t.Fatal("classic fallback theme is required")
	}

	root := repoRoot(t)
	for _, schemaRel := range []string{"schemas/theme.schema.json", "schemas/palette.schema.json"} {
		rawSchema, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(schemaRel)))
		if err != nil {
			t.Fatalf("read %s: %v", schemaRel, err)
		}
		var doc map[string]any
		if err := json.Unmarshal(rawSchema, &doc); err != nil {
			t.Fatalf("%s invalid JSON: %v", schemaRel, err)
		}
	}

	var dict map[string]any
	if err := json.Unmarshal([]byte(src.read("i18n.json")), &dict); err != nil {
		t.Fatalf("core/i18n.json invalid JSON: %v", err)
	}
	if len(dict) < 2500 {
		t.Fatalf("core/i18n.json too small: %d entries", len(dict))
	}
	for _, keepEnglish := range []string{"Minimal", "Low", "Medium", "High", "Extra", "Extra High", "XHigh", "Max", "Worktree"} {
		if _, exists := dict[keepEnglish]; exists {
			t.Fatalf("core/i18n.json must not translate %q", keepEnglish)
		}
	}

	var cfg map[string]any
	rawCfg, err := os.ReadFile(filepath.Join(root, "user", "config.json"))
	if err != nil {
		t.Fatalf("read user/config.json: %v", err)
	}
	if err := json.Unmarshal(rawCfg, &cfg); err != nil {
		t.Fatalf("user/config.json invalid JSON: %v", err)
	}
	if cfg["autoUpdate"] != false || cfg["autoRelaunch"] != false || cfg["dynamicBackground"] != true {
		t.Fatalf("unsafe defaults in user/config.json: autoUpdate=%v autoRelaunch=%v dynamicBackground=%v",
			cfg["autoUpdate"], cfg["autoRelaunch"], cfg["dynamicBackground"])
	}
}

func assertBuiltinThemeParity(t *testing.T, mf ThemeManifest, pal ThemePalette) {
	t.Helper()
	id := mf.ID
	if mf.SceneSubtitle == nil || strings.TrimSpace(mf.SceneSubtitle.Light) == "" || strings.TrimSpace(mf.SceneSubtitle.Dark) == "" {
		t.Errorf("builtin theme %s missing sceneSubtitle.light/dark", id)
	}
	if mf.StageFallback == nil || strings.TrimSpace(mf.StageFallback.Light) == "" || strings.TrimSpace(mf.StageFallback.Dark) == "" {
		t.Errorf("builtin theme %s missing stageFallback.light/dark", id)
	}
	if len(mf.Swatches.Light) != 4 || len(mf.Swatches.Dark) != 4 {
		t.Errorf("builtin theme %s swatches must have 4 entries [shell, background, composer, accent]", id)
	} else {
		if !strings.EqualFold(mf.Swatches.Light[0], pal.Light.Surfaces.Shell) || !strings.EqualFold(mf.Swatches.Light[1], pal.Light.Surfaces.Background) {
			t.Errorf("builtin theme %s light swatches[0..1] (%v) must match surfaces.shell/background (%s, %s)",
				id, mf.Swatches.Light[:2], pal.Light.Surfaces.Shell, pal.Light.Surfaces.Background)
		}
		if !strings.EqualFold(mf.Swatches.Dark[0], pal.Dark.Surfaces.Shell) || !strings.EqualFold(mf.Swatches.Dark[1], pal.Dark.Surfaces.Background) {
			t.Errorf("builtin theme %s dark swatches[0..1] (%v) must match surfaces.shell/background (%s, %s)",
				id, mf.Swatches.Dark[:2], pal.Dark.Surfaces.Shell, pal.Dark.Surfaces.Background)
		}
	}
	if strings.TrimSpace(pal.Traits.BorderStyle) == "" {
		t.Errorf("builtin theme %s must explicitly declare traits.borderStyle", id)
	}
	if strings.TrimSpace(pal.Radius.Menu) == "" || strings.TrimSpace(pal.Radius.StudioGallery) == "" || strings.TrimSpace(pal.Radius.StudioSeg) == "" || strings.TrimSpace(pal.Radius.StudioPill) == "" {
		t.Errorf("builtin theme %s missing radius.menu/studioGallery/studioSeg/studioPill", id)
	}
	if strings.TrimSpace(pal.DockStyle.BarHeight) == "" || strings.TrimSpace(pal.DockStyle.CurveWidth) == "" || strings.TrimSpace(pal.DockStyle.HoverRadius) == "" {
		t.Errorf("builtin theme %s missing core dockStyle slots (barHeight/curveWidth/hoverRadius)", id)
	}

	checkMode := func(mode string, m ModePalette) {
		if strings.TrimSpace(m.Traits.SurfaceMode) == "" || strings.TrimSpace(m.Traits.SceneChrome) == "" || strings.TrimSpace(m.Traits.SidebarActionStyle) == "" {
			t.Errorf("builtin theme %s (%s) must explicitly declare traits.surfaceMode/sceneChrome/sidebarActionStyle", id, mode)
		}
		if m.Surfaces.SidebarHover == "" || m.Surfaces.SidebarSelected == "" || m.Surfaces.MenuBg == "" || m.Surfaces.MenuHover == "" || m.Surfaces.ComposerCtrlHover == "" {
			t.Errorf("builtin theme %s (%s) missing interactive surfaces (sidebarHover/sidebarSelected/menuBg/menuHover/composerCtrlHover)", id, mode)
		}
		if m.Controls.CancelBg == "" || m.Controls.CancelFg == "" || m.Controls.SendDisabledBg == "" || m.Controls.SendDisabledFg == "" || m.Controls.ScrollbarThumb == "" || m.Controls.MenuCheckColor == "" {
			t.Errorf("builtin theme %s (%s) missing core controls slots", id, mode)
		}
		if m.Markdown.LineHeight == "" || m.Markdown.LinkUnderline == "" || m.Markdown.MarkerColor == "" || m.Markdown.QuoteRadius == "" || m.Markdown.PreRadius == "" || m.Markdown.CodeRadius == "" || m.Markdown.GreetingWeight == "" {
			t.Errorf("builtin theme %s (%s) missing core markdown slots", id, mode)
		}
		if m.Dock.Bg == "" || m.Dock.CardBg == "" || m.Dock.FrowBg == "" || m.Dock.PillActiveBg == "" || m.Dock.PillActiveFg == "" || m.Dock.TtBg == "" || m.Dock.TtSurface == "" {
			t.Errorf("builtin theme %s (%s) missing core dock surface slots", id, mode)
		}
		if m.Studio.Surface == "" || m.Studio.Elevated == "" || m.Studio.CardBg == "" || m.Studio.CardActiveBody == "" || m.Studio.ToastBg == "" {
			t.Errorf("builtin theme %s (%s) missing core studio surface slots", id, mode)
		}
		if strings.Contains(m.Studio.CardActiveShadow, "0 0 0 1") {
			t.Errorf("builtin theme %s (%s) studio.cardActiveShadow must use tonal elevation without border-line ring", id, mode)
		}
	}
	checkMode("light", pal.Light)
	checkMode("dark", pal.Dark)
}

func TestFloatingSurfaceOpenSlotsCompileAndValidate(t *testing.T) {
	src := EmbeddedSource()
	pal, err := ParsePalette(src.read("themes/eclipse/palette.json"))
	if err != nil {
		t.Fatalf("parse eclipse palette: %v", err)
	}
	pal.Radius.Menu = "14px"
	pal.Light.Surfaces.MenuBg = "rgba(248, 234, 239, 0.92)"
	pal.Light.Controls.MenuBackdrop = "blur(14px) saturate(1.15)"
	pal.Light.Dock.TtBg = "#F8EDF1"
	if err := ValidatePalette("custom-float", pal); err != nil {
		t.Fatalf("expected valid floating surface slots, got: %v", err)
	}
	css := CompilePaletteCSS("custom-float", pal)
	for _, want := range []string{
		"--ag-radius-menu: 14px;",
		"--ag-menu-bg: rgba(248, 234, 239, 0.92) !important;",
		"--ag-menu-backdrop: blur(14px) saturate(1.15);",
		"--ag-tt-bg: #F8EDF1;",
	} {
		if !strings.Contains(css, want) {
			t.Fatalf("compiled CSS missing expected declaration %q", want)
		}
	}

	// Unreadable menuBg or ttBg must be rejected by WCAG AA validation.
	badMenu := pal
	badMenu.Light.Surfaces.MenuBg = "#2D2A3E"
	if err := ValidatePalette("bad-menu", badMenu); err == nil {
		t.Fatal("expected WCAG contrast error for unreadable surfaces.menuBg")
	}
	badTt := pal
	badTt.Light.Dock.TtBg = "#2D2A3E"
	if err := ValidatePalette("bad-tt", badTt); err == nil {
		t.Fatal("expected WCAG contrast error for unreadable dock.ttBg")
	}
}

func TestRepoForbidsPermanentDeleteCommands(t *testing.T) {
	root := repoRoot(t)
	banned := []*regexp.Regexp{
		regexp.MustCompile(`\brm\s+-[a-zA-Z]*[rf]`),
		regexp.MustCompile(`(?i)\bRemove-Item\b`),
		regexp.MustCompile(`\bos\.RemoveAll\s*\(`),
		regexp.MustCompile(`\bshutil\.rmtree\s*\(`),
	}
	scanTargets := []string{
		"cmd", "internal", "scripts", "references",
		"README.md", "SKILL.md", "SECURITY.md",
	}
	for _, rel := range scanTargets {
		target := filepath.Join(root, rel)
		info, err := os.Stat(target)
		if err != nil {
			continue
		}
		checkFile := func(p string) {
			if strings.HasSuffix(p, "_test.go") {
				return
			}
			data, err := os.ReadFile(p)
			if err != nil {
				t.Fatalf("read %s: %v", p, err)
			}
			for _, re := range banned {
				if re.Match(data) {
					relPath, _ := filepath.Rel(root, p)
					t.Errorf("%s matched forbidden permanent-delete pattern %s (must use OS Trash)", relPath, re)
				}
			}
		}
		if !info.IsDir() {
			checkFile(target)
			continue
		}
		_ = filepath.WalkDir(target, func(p string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return nil
			}
			checkFile(p)
			return nil
		})
	}
}
