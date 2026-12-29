package bundle

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/Spanless/AgyTheme/internal/testkit"
)

func TestPaletteRejectsUnreadableOrUnsafeValues(t *testing.T) {
	if _, err := ParsePalette(`{"version":2,"light":{"typo":{}}}`); err == nil {
		t.Error("unknown field accepted")
	}
	// Each case names the field it must be rejected for, so that no other rule can hide a missing check.
	for field, change := range map[string]func(*ModePalette){
		"tokens.background":       func(m *ModePalette) { m.Tokens.Background = "#14181D" },
		"brand.primaryForeground": func(m *ModePalette) { m.Brand.PrimaryForeground = "#3F7D6F" },
		"surfaces.shell":          func(m *ModePalette) { m.Surfaces.Shell = m.Tokens.Background },
		"surfaces.menuBg":         func(m *ModePalette) { m.Surfaces.MenuBg = "rgba(180, 170, 150, 0.9)" }, // sinks below the page
		"surfaces.dialogBg":       func(m *ModePalette) { m.Surfaces.DialogBg = `url("https://example.org/x.png")` },
		"controls.focusBg":        func(m *ModePalette) { m.Controls.FocusBg = "red; } body { display: none" },
		"--ag-send-btn-fg":        func(m *ModePalette) { m.Extensions = map[string]string{"--ag-send-btn-fg": "#ABCDEF"} },
		"--theme-comment":         func(m *ModePalette) { m.Extensions = map[string]string{"--theme-comment": "red /*"} },
		"--theme-tag":             func(m *ModePalette) { m.Extensions = map[string]string{"--theme-tag": "red </STYLE>"} },
		"--theme-bang":            func(m *ModePalette) { m.Extensions = map[string]string{"--theme-bang": "#123456 !important"} },
		"controls.sendFg": func(m *ModePalette) { // unreadable on one stop only
			m.Controls.SendBg, m.Controls.SendFg = "linear-gradient(90deg, #123456, #FEFEFE 75%, #000000)", "#FFFFFF"
		},
	} {
		p, err := ParsePalette(testkit.Palette)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := ResolveTheme("ink", p); err != nil {
			t.Fatalf("starting palette: %v", err)
		}
		change(&p.Light)
		if _, err := ResolveTheme("ink", p); err == nil || !strings.Contains(err.Error(), field) {
			t.Errorf("bad %s: %v", field, err)
		}
	}
}

func TestSlots(t *testing.T) {
	with := func(components, slots string) (ResolvedTheme, error) {
		p, err := ParsePalette(strings.Replace(testkit.Palette, `"version": 2,`, `"version": 2, "components": `+components+`, "slots": `+slots+`,`, 1))
		if err != nil {
			return ResolvedTheme{}, err
		}
		return ResolveTheme("ink", p)
	}
	// Themes written for a newer version still load, and custom.css can still win through its own layer.
	r, err := with(`{"fromTheFuture":{"anything":1}}`, `{"composer.box":{"fill":"#FFFDF6","ink":"#202020"},"from.theFuture":{"anything":1}}`)
	if err != nil {
		t.Fatal(err)
	}
	if css, _, _ := r.SlotCSS(); !strings.Contains(css, "#FFFDF6") || !strings.HasPrefix(css, "@layer ag-user, ag-theme, ag-slots;") {
		t.Errorf("composer slot compiled to:\n%s", css)
	}
	// A divider belongs to the fixed rail only. Choice decorations survive narrowing to settings.
	r, err = with(`{}`, `{
		"dialog.nav":{"fill":"#DADADA","ink":"#202020"},
		"dialog.navDivider":{"fill":"#123456"},
		"request.option":{"fill":"#F4F4F4","ink":"#1A1A1A","selected":{"fill":"#DDEEFF","ink":"#112233"}},
		"composer.metricsTip":{"fill":"#FFFDF6","ink":"#1A1A1A","pad":"12px 14px","frame":{"image":"linear-gradient(#246 0 0)","slice":"8","width":"4px"}},
		"control.choice.settings":{"selected":{
			"frame":{"image":"linear-gradient(#246 0 0)"},
			"ornament":{"image":"linear-gradient(#E43 0 0)"}
		}}
	}`)
	if err != nil {
		t.Fatal(err)
	}
	host, dock, studio := r.SlotCSS()
	if strings.Count(host, "#123456") != 1 || !strings.Contains(host, "linear-gradient(#246 0 0)") ||
		!strings.Contains(host, "linear-gradient(#E43 0 0)") || !strings.Contains(host, "linear-gradient(#0000, #0000) 1 !important") ||
		!strings.Contains(host, "#DDEEFF") || !strings.Contains(host, "#ag-live-metrics-tooltip .ag-mp-mini") ||
		!strings.Contains(host, "#ag-live-metrics-tooltip::before { content: none !important;") || dock+studio != "" {
		t.Errorf("unexpected slot output: %s / %s / %s", host, dock, studio)
	}
	for name, bad := range map[string][2]string{
		"diff changes syntax":  {`{}`, `{"pane.diffInsertedText":{"ink":"red"}}`},
		"shadow on backdrop":   {`{}`, `{"dialog.backdrop":{"shadow":"none"}}`},
		"misspelled field":     {`{}`, `{"composer.box":{"fil":"red"}}`},
		"escapes the rule":     {`{}`, `{"composer.box":{"fill":"red; } body { display: none"}}`},
		"remote image":         {`{}`, `{"composer.box":{"ornament":{"image":"url(https://example.org/x)"}}}`},
		"unsupported state":    {`{}`, `{"composer.box":{"selected":{"fill":"red"}}}`},
		"unsafe component":     {`{"button":{"fill":"red; } body { display: none"}}`, `{}`},
		"unreadable once both": {`{"button":{"fill":"#FFFFFF"}}`, `{"control.button.dialog":{"ink":"#EEEEEE"}}`},
	} {
		if _, err := with(bad[0], bad[1]); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

// The closest level wins field by field: component, then area.part, then area.part.place.
func TestSlotLevels(t *testing.T) {
	off := false
	p := ThemePalette{
		Components: ComponentMap{"button": {SlotPaint: SlotPaint{Fill: "silk", Ink: "ink", Frame: &SlotFrame{Image: "gold"}}, Radius: "4px", Pad: "9px",
			Hover: &SlotPaint{Fill: "silk lit", Shadow: "glow"}}},
		Slots: SlotMap{
			"studio.button":             {Radius: "6px"},
			"studio.button.checkUpdate": {SlotPaint: SlotPaint{Fill: "gilt", Frame: &SlotFrame{Image: "none"}}},
			"studio.button.themesDir":   {Inherit: &off, Radius: "1px"},
		},
	}
	for id, want := range map[string]SlotSpec{
		// The dock button takes no frame and nothing here takes padding.
		"dock.button":   {SlotPaint: SlotPaint{Fill: "silk", Ink: "ink"}, Radius: "4px", Hover: &SlotPaint{Fill: "silk lit", Shadow: "glow"}},
		"studio.button": {SlotPaint: SlotPaint{Fill: "silk", Ink: "ink", Frame: &SlotFrame{Image: "gold"}}, Radius: "6px", Hover: &SlotPaint{Fill: "silk lit", Shadow: "glow"}},
		// A new fill leaves the hover color that was chosen for the old one behind.
		"studio.button.checkUpdate": {SlotPaint: SlotPaint{Fill: "gilt", Ink: "ink"}, Radius: "6px", Hover: &SlotPaint{Shadow: "glow"}},
		"studio.button.themesDir":   {Radius: "1px"},
		"studio.card":               {},
	} {
		if got, _ := p.resolve(slotByName(id)); !reflect.DeepEqual(got, want) {
			t.Errorf("%s: got %+v, want %+v", id, got, want)
		}
	}
	// Each element is painted by one id only, so the wide rules step aside for the narrow ones.
	_, _, css := ResolvedTheme{ID: "ink", Palette: p}.SlotCSS()
	if strings.Count(css, `:not([data-ag-id="checkUpdate"])`) == 0 || strings.Count(css, `:not([data-ag-id="themesDir"])`) == 0 {
		t.Errorf("studio.button still paints its narrower places:\n%s", css)
	}
}

func TestThemeCSSRejectsUnsafeRules(t *testing.T) {
	for _, bad := range []string{
		`.x { --background: red }`,
		`.x { --back\67 round/**/: red }`,
		`@im\70 ort "local.css";`,
		`@property --background { syntax:"<color>"; inherits:true; initial-value:black }`,
		`div:h\61 s(span) { color:red }`,
		`.x { background:url(\68 ttps://example.org/x) }`,
		`.x { background:url("file:///etc/passwd") }`,
		`.x { background:image-set("//example.org/x" 2x) }`,
		`.x { content:"</style>" }`,
		`.x { color:red`,
	} {
		if ValidateThemeCSS("ink", "base.css", bad) == nil {
			t.Errorf("accepted %s", bad)
		}
	}
	for _, good := range []string{
		`/* avoid :has() and @import */ .x { --theme-local: #abc; color: var(--foreground) }`,
		`.x { background: url("data:image/svg+xml,%3Csvg/%3E"); }`,
	} {
		if err := ValidateThemeCSS("ink", "base.css", good); err != nil {
			t.Errorf("%s: %v", good, err)
		}
	}
}

func TestPerGroundContrastAndTokenEdgeCases(t *testing.T) {
	// Pure-white 3-color light mode + dark custom tooltip (#2C3540) + mid-luminance saturated primary.
	raw := `{
		"version": 2,
		"light": { "tokens": { "background": "#FFFFFF", "foreground": "#111318", "primary": "#1E88E5" } },
		"dark":  { "tokens": { "background": "#12161C", "foreground": "#E6EDF3", "primary": "#D95F02", "tooltip": "#2C3540" } }
	}`
	p, err := ParsePalette(raw)
	if err != nil {
		t.Fatal(err)
	}
	res, err := ResolveTheme("edge", p)
	if err != nil {
		t.Fatalf("expected valid 3-color edge palette, got: %v", err)
	}
	if strings.EqualFold(res.Palette.Light.Surfaces.Composer, "#FFFFFF") {
		t.Errorf("pure-white background collapsed derived composer onto #FFFFFF")
	}

	// Per-ground contrast: dark card fill on light theme without overriding dark default ink must fail,
	// and a data:image texture on sidebar.panel must NOT blind markdown.heading1 contrast on page/card.
	for name, slots := range map[string]SlotMap{
		"black card with dark default ink": {
			"chat.card": {SlotPaint: SlotPaint{Fill: "#000000"}},
		},
		"white heading on light page despite textured sidebar": {
			"sidebar.panel":     {SlotPaint: SlotPaint{Fill: `url("data:image/svg+xml,%3Csvg/%3E")`}},
			"markdown.heading1": {SlotPaint: SlotPaint{Ink: "#FFFFFF"}},
		},
		"4.05:1 gold ink on body prose heading still rejected": {
			"markdown.heading1": {SlotPaint: SlotPaint{Ink: "#9E782A"}},
		},
		"1.00:1 invisible label still rejected": {
			"menu.label": {SlotPaint: SlotPaint{Ink: "#FFFFFF"}},
		},
	} {
		bad := p
		bad.Slots = slots
		if _, err := ResolveTheme("edge", bad); err == nil {
			t.Errorf("%s: expected WCAG contrast rejection, got nil", name)
		}
	}

	// Non-text markers/icons (tokens.go shape(2,...)), selection highlight washes, and >=3.0:1 muted/label accents
	// must load cleanly even when < 4.5:1 body prose contrast (e.g. Dunhuang 4.05:1 gold li::marker).
	nonText := p
	nonText.Slots = SlotMap{
		"markdown.listMarker": {SlotPaint: SlotPaint{Ink: "#9E782A"}},
		"studio.iconButton":   {SlotPaint: SlotPaint{Ink: "#9E782A"}},
		"menu.label":          {SlotPaint: SlotPaint{Ink: "#9E782A"}},
		"sidebar.item":        {SlotPaint: SlotPaint{InkMuted: "#9E782A"}},
		"control.selection":   {SlotPaint: SlotPaint{Fill: "rgba(212, 168, 83, 0.55)"}},
	}
	if _, err := ResolveTheme("dunhuang-like", nonText); err != nil {
		t.Errorf("expected non-text marker/icon/selection & >=3:1 muted/label slots to load, got: %v", err)
	}
}

func TestLegacyPointsAndExtensionTreeShaking(t *testing.T) {
	manifest := `{"id":"legacy","name":"Legacy","subtitle":"v0.4","description":"compat","version":"0.4.0"}`
	pal := `{
		"version": 2,
		"dockStyle": { "titleFont": "Georgia, serif", "titleDotSize": "6px" },
		"slots": {
			"composer.box": { "fill": "var(--theme-host-fill)", "ink": "var(--foreground)" },
			"dock.card": { "fill": "var(--theme-dock-fill)", "ink": "var(--foreground)" },
			"studio.card": { "fill": "var(--theme-st-alias)", "ink": "var(--foreground)" },
			"dialog.navItem": { "focus": { "shadow": "0 0 0 2px #336699" } },
			"control.button": { "fill": "var(--theme-host-fill)", "ink": "var(--foreground)" },
			"control.pill": { "fill": "var(--theme-host-fill)", "ink": "var(--foreground)", "focus": { "shadow": "0 0 0 2px #225588" } },
			"control.pill.settings": { "shadow": "none" }
		},
		"light": {
			"tokens": { "background": "#F6F4EF", "foreground": "#1C1E21", "primary": "#2A5C8A" },
			"components": {
				"controls": { "scrollbarSize": "8px" },
				"markdown": { "lineHeight": "1.7" },
				"telemetry": { "bars": { "cache": "#2E7D32" } },
				"studio": { "appBg": "#F2EFE9" }
			},
			"art": { "crest": { "bg": "#EAE5DC", "image": "url(\"data:image/svg+xml,%3Csvg/%3E\")" } },
			"extensions": {
				"--theme-host-fill": "#EFECE6",
				"--theme-dock-fill": "#EAE6DF",
				"--theme-st-leaf": "#EFECE6",
				"--theme-st-alias": "var(--theme-st-leaf)",
				"--theme-unused-blob": "#123456"
			}
		},
		"dark": {
			"tokens": { "background": "#15181D", "foreground": "#E6EAF0", "primary": "#6CA6DC" },
			"extensions": {
				"--theme-host-fill": "#22262E",
				"--theme-dock-fill": "#1F242C",
				"--theme-st-leaf": "#20252D",
				"--theme-st-alias": "var(--theme-st-leaf)",
				"--theme-unused-blob": "#654321"
			}
		}
	}`
	files := map[string]string{
		"theme.json":   manifest,
		"palette.json": pal,
		"craft.css":    ".legacy-craft { color: var(--foreground); }",
	}
	pack, err := compilePack("legacy", "user", false, func(name string) (string, error) { return files[name], nil })
	if err != nil {
		t.Fatalf("legacy compilePack failed: %v", err)
	}
	if len(pack.Palette.Deprecated) == 0 {
		t.Errorf("expected deprecated fields recorded for legacy palette")
	}
	host, dock, studio, swarm := pack.HostCSS(), pack.PaneCSS(), pack.StudioCSS(), pack.SwarmCSS()
	if !strings.Contains(host, ".legacy-craft") || !strings.Contains(host, "--ag-composer-crest-image") || !strings.Contains(host, "0 0 0 2px #336699") || !strings.Contains(host, "0 0 0 2px #225588") {
		t.Errorf("missing expected legacy or inherited dialog/settings focus CSS in host")
	}
	if !strings.Contains(dock, "--ag-dk-title-dot-display: inline-block") {
		t.Errorf("missing legacy dockStyle variable in dock CSS")
	}
	// Verify per-target --theme-* tree-shaking (including transitive Studio variable resolution).
	if !strings.Contains(host, "--theme-host-fill:") || strings.Contains(host, "--theme-dock-fill:") || strings.Contains(host, "--theme-st-leaf:") || strings.Contains(host, "--theme-unused-blob:") {
		t.Errorf("host CSS extension tree-shaking failed")
	}
	if !strings.Contains(dock, "--theme-dock-fill:") || strings.Contains(dock, "--theme-host-fill:") || strings.Contains(dock, "--theme-unused-blob:") {
		t.Errorf("dock CSS extension tree-shaking failed")
	}
	if !strings.Contains(studio, "--theme-st-alias:") || !strings.Contains(studio, "--theme-st-leaf:") || strings.Contains(studio, "--theme-host-fill:") || strings.Contains(studio, "--theme-unused-blob:") {
		t.Errorf("studio CSS transitive extension tree-shaking failed")
	}
	if strings.Contains(swarm, "--theme-") {
		t.Errorf("swarm CSS retained unused --theme-* variables:\n%s", swarm)
	}

	// Verify DirSource live slots/catalog.json override compiles custom slots without recompiling Go,
	// and minimal DirSource without slots/catalog.json falls back cleanly to defaultCatalog().
	coreTmp := t.TempDir()
	themeDir := filepath.Join(coreTmp, "themes", "live")
	if err := os.MkdirAll(filepath.Join(coreTmp, "slots"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(themeDir, 0o755); err != nil {
		t.Fatal(err)
	}
	catRaw := EmbeddedSource().read(slotCatalogFile)
	customCat := strings.Replace(catRaw, `"name": "window.statusBar",`, `"name": "window.customRibbon", "sel": ".agy-custom-ribbon", "scope": "shell" }, { "name": "window.statusBar",`, 1)
	if err := os.WriteFile(filepath.Join(coreTmp, "slots", "catalog.json"), []byte(customCat), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(themeDir, "theme.json"), []byte(`{"id":"live","name":"Live","subtitle":"s","description":"d","version":"0.5.0"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	livePal := strings.Replace(testkit.Palette, `"version": 2,`, `"version": 2, "slots": {"window.customRibbon": {"fill": "#EAE6DF", "ink": "#181818"}},`, 1)
	if err := os.WriteFile(filepath.Join(themeDir, "palette.json"), []byte(livePal), 0o644); err != nil {
		t.Fatal(err)
	}
	livePacks, liveErrs := DirSource(coreTmp).DiscoverThemesWithErrors()
	if len(liveErrs) > 0 || len(livePacks) != 1 || !strings.Contains(livePacks[0].HostCSS(), ".agy-custom-ribbon") {
		t.Errorf("DirSource live catalog override failed: errs=%v packs=%d", liveErrs, len(livePacks))
	}

	// Verify declarative Dock chart/tag/context slots replace raw telemetry.css without CSS var self-cycles.
	dockPal, err := ParsePalette(testkit.Palette)
	if err != nil {
		t.Fatal(err)
	}
	dockPal.Slots = SlotMap{
		"dock.chartLine":     {SlotPaint: SlotPaint{Opacity: "1"}},
		"dock.chartArea":     {SlotPaint: SlotPaint{Opacity: "0.3", Mask: "linear-gradient(#000, transparent)"}},
		"dock.tag":           {SlotPaint: SlotPaint{Fill: "transparent", Shadow: "inset 0 0 0 1px rgba(0,0,0,0.1)"}, Radius: "5px"},
		"dock.tag.good":      {SlotPaint: SlotPaint{Fill: "var(--ag-dk-frow-bg, var(--ag-tt-surface))", Ink: "var(--ag-tt-ink)", InkMuted: "var(--ag-tt-ink-2)"}},
		"dock.context.msg":   {SlotPaint: SlotPaint{Fill: "var(--ag-c-cache)"}},
		"dock.context.tools": {SlotPaint: SlotPaint{Fill: "var(--ag-c-fresh)"}},
		"dock.context.sys":   {SlotPaint: SlotPaint{Fill: "var(--ag-c-resp)"}},
		"dock.context.cfg":   {SlotPaint: SlotPaint{Opacity: "0.46"}},
	}
	dockRes, err := ResolveTheme("classic-dock", dockPal)
	if err != nil {
		t.Fatalf("declarative dock slots rejected: %v", err)
	}
	_, dockCSS, _ := dockRes.SlotCSS()
	for _, want := range []string{
		":is(.ag-u-line, .ag-u-single) { opacity: 1 !important; }",
		".ag-u-area { fill-opacity: 0.3 !important; -webkit-mask-image: linear-gradient(#000, transparent) !important; mask-image: linear-gradient(#000, transparent) !important; }",
		".ag-dk-fbadge:is(.is-good):not(.is-warn) b { color: var(--ag-tt-ink) !important; }",
		".ag-dk-fbadge:is(.is-good):not(.is-warn) { background: var(--ag-dk-frow-bg, var(--ag-tt-surface)) !important; color: var(--ag-tt-ink-2) !important;",
		":is(.ag-c-ctx-cfg):not(.ag-dk-cbar:hover > *, [data-ctx-focus] .ag-dk-cbar > *) { opacity: 0.46 !important; }",
	} {
		if !strings.Contains(dockCSS, want) {
			t.Errorf("dockCSS missing %q:\n%s", want, dockCSS)
		}
	}
	if strings.Contains(dockCSS, "--ag-tt-ink-2:") {
		t.Errorf("dockCSS emitted self-referential --ag-tt-ink-2 cycle:\n%s", dockCSS)
	}
}
