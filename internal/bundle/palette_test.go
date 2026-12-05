package bundle

import (
	"strings"
	"testing"
)

func sampleValidPalette() ThemePalette {
	return ThemePalette{
		Version: 1,
		Typography: PaletteTypography{
			Display:     "'Songti SC', Georgia, serif",
			NumFont:     "'Songti SC', Georgia, serif",
			WeightLight: 400,
			WeightBold:  600,
		},
		Radius: PaletteRadius{
			Base:     "8px",
			Card:     "10px",
			Btn:      "7px",
			Row:      "8px",
			Composer: "13px",
			Send:     "6px",
			Bar:      "2px",
			Pill:     "6px",
		},
		Light: ModePalette{
			Surfaces: PaletteSurfaces{
				Shell:            "#ECE6DA",
				Background:       "#FAF7F0",
				Card:             "#F3EDE2",
				Popover:          "#FFFFFF",
				Secondary:        "#E7DFD1",
				Muted:            "#F0EADF",
				SidebarSecondary: "#E4DAC6",
				SidebarMuted:     "#E3DBCD",
				Composer:         "#FFFFFF",
				ComposerTop:      "#F3EDE2",
				CodeBlock:        "#EFE9DD",
				UserBubble:       "#EFE9DD",
				InlineCodeBg:     "rgba(201, 138, 20, 0.13)",
				BlockquoteBg:     "#F3EDE2",
				TableHeadBg:      "#F3EDE2",
				Scrim:            "rgba(20, 16, 12, 0.36)",
			},
			Ink: PaletteInk{
				Foreground:  "#161412",
				Secondary:   "#3E3831",
				Muted:       "#665E54",
				Placeholder: "#6E665B",
				Heading:     "#12100E",
				Code:        "#1E1A16",
				InlineCode:  "#AE3410",
				Strong:      "#805206",
			},
			Brand: PaletteBrand{
				Primary:           "#B03016",
				PrimaryForeground: "#FFFFFF",
				Accent:            "#B03016",
				AccentHover:       "#962711",
				AccentForeground:  "#FFFFFF",
				IconAccent:        "#B03016",
				Link:              "#B63B16",
				LinkHover:         "#9A2E0F",
				Error:             "#AB291E",
				Warning:           "#805206",
				Success:           "#256B52",
				Selection:         "rgba(217, 62, 30, 0.16)",
				CommentSelection:  "rgba(201, 138, 20, 0.18)",
			},
			Borders: PaletteBorders{
				Border:         "rgba(24, 20, 16, 0.09)",
				Menu:           "rgba(24, 20, 16, 0.10)",
				Focus:          "rgba(24, 20, 16, 0.22)",
				Hairline:       "rgba(24, 20, 16, 0.08)",
				HairlineStrong: "rgba(24, 20, 16, 0.16)",
			},
			Shadows: PaletteShadows{
				Composer:      "0 6px 22px -6px rgba(24, 20, 16, 0.09)",
				ComposerFocus: "0 10px 28px -6px rgba(24, 20, 16, 0.13)",
				Menu:          "0 16px 38px rgba(24, 20, 16, 0.12)",
				Send:          "0 3px 10px -2px rgba(217, 62, 30, 0.36)",
				SendHover:     "0 5px 14px -2px rgba(217, 62, 30, 0.46)",
				SendActive:    "0 1px 3px rgba(24, 20, 16, 0.22)",
			},
			Telemetry: PaletteTelemetry{
				Cache: "#2656B5",
				Fresh: "#C98A14",
				Think: "#C44560",
				Resp:  "#B03016",
				MCP:   "#D96B16",
				Wait:  "rgba(102, 94, 84, 0.26)",
				CP:    "#2656B5",
				Curve: "#B03016",
			},
			Veil: PaletteVeil{
				Shell:    "74%",
				ShellEnd: "56%",
			},
			Extra: map[string]string{
				"--ag-z-token":  "2px",
				"--ag-a-token":  "1px",
				"--ag-dk-bg":    "#ECE6DA",
				"--ag-dk-card-bg": "#FAF7F0",
			},
		},
		Dark: ModePalette{
			Surfaces: PaletteSurfaces{
				Shell:            "#0C0C0E",
				Background:       "#141417",
				Card:             "#1D1C21",
				Popover:          "#222127",
				Secondary:        "#28262D",
				Muted:            "#1A191E",
				SidebarSecondary: "#292220",
				SidebarMuted:     "#17161B",
				Composer:         "#1C1B20",
				ComposerTop:      "#151419",
				CodeBlock:        "#100F13",
				UserBubble:       "#232127",
				InlineCodeBg:     "rgba(242, 190, 66, 0.14)",
				BlockquoteBg:     "#1A191E",
				TableHeadBg:      "#1B1A1F",
				Scrim:            "rgba(7, 7, 9, 0.78)",
			},
			Ink: PaletteInk{
				Foreground:  "#FAF8F5",
				Secondary:   "#DDD8D0",
				Muted:       "#A69F95",
				Placeholder: "#898279",
				Heading:     "#FFFFFF",
				Code:        "#F2EDE6",
				InlineCode:  "#F7CE68",
				Strong:      "#F2BE42",
			},
			Brand: PaletteBrand{
				Primary:           "#F67D62",
				PrimaryForeground: "#12100E",
				Accent:            "#F67D62",
				AccentHover:       "#FF937A",
				AccentForeground:  "#12100E",
				IconAccent:        "#F67D62",
				Link:              "#F7966B",
				LinkHover:         "#FFB28E",
				Error:             "#F4766D",
				Warning:           "#F2BE42",
				Success:           "#4FB88A",
				Selection:         "rgba(242, 92, 59, 0.28)",
				CommentSelection:  "rgba(242, 190, 66, 0.22)",
			},
			Borders: PaletteBorders{
				Border:         "rgba(250, 248, 245, 0.08)",
				Menu:           "rgba(255, 244, 226, 0.10)",
				Focus:          "rgba(255, 244, 226, 0.18)",
				Hairline:       "rgba(250, 248, 245, 0.07)",
				HairlineStrong: "rgba(255, 244, 226, 0.14)",
			},
			Shadows: PaletteShadows{
				Composer:      "0 10px 30px -10px rgba(0, 0, 0, 0.52)",
				ComposerFocus: "0 14px 36px -10px rgba(0, 0, 0, 0.62)",
				Menu:          "0 20px 48px rgba(0, 0, 0, 0.72)",
				Send:          "0 3px 10px -2px rgba(217, 70, 38, 0.50)",
				SendHover:     "0 5px 14px -2px rgba(242, 92, 59, 0.60)",
				SendActive:    "0 1px 4px rgba(0, 0, 0, 0.50)",
			},
			Telemetry: PaletteTelemetry{
				Cache: "#629CF9",
				Fresh: "#F2BE42",
				Think: "#E87084",
				Resp:  "#F67D62",
				MCP:   "#F59245",
				Wait:  "rgba(166, 159, 149, 0.34)",
				CP:    "#629CF9",
				Curve: "#F67D62",
			},
			Veil: PaletteVeil{
				Shell:    "64%",
				ShellEnd: "44%",
			},
			Extra: map[string]string{
				"--ag-c-good": "#629CF9",
			},
		},
	}
}

func assertPaletteContains(t *testing.T, css, needle string) {
	t.Helper()
	if !strings.Contains(css, needle) {
		t.Fatalf("compiled CSS missing %q", needle)
	}
}

func assertPaletteErr(t *testing.T, label string, err error) {
	t.Helper()
	if err == nil {
		t.Fatalf("%s: expected validation error, got nil", label)
	}
}

func TestParseAndValidatePalette(t *testing.T) {
	raw := "\uFEFF" + `{
		"version": 1,
		"typography": { "display": "Georgia, serif" },
		"radius": { "card": "10px" },
		"light": {
			"surfaces": {
				"shell": "#ECE6DA", "background": "#FAF7F0", "card": "#F3EDE2", "popover": "#FFFFFF",
				"secondary": "#E7DFD1", "muted": "#F0EADF", "sidebarSecondary": "#E4DAC6", "sidebarMuted": "#E3DBCD"
			},
			"ink": { "foreground": "#161412", "secondary": "#3E3831", "muted": "#665E54", "placeholder": "#6E665B" },
			"brand": { "primary": "#B03016", "primaryForeground": "#FFFFFF", "accent": "#B03016", "accentForeground": "#FFFFFF" },
			"borders": {}, "shadows": {}, "telemetry": {}
		},
		"dark": {
			"surfaces": {
				"shell": "#0C0C0E", "background": "#141417", "card": "#1D1C21", "popover": "#222127",
				"secondary": "#28262D", "muted": "#1A191E", "sidebarSecondary": "#292220", "sidebarMuted": "#17161B"
			},
			"ink": { "foreground": "#FAF8F5", "secondary": "#DDD8D0", "muted": "#A69F95", "placeholder": "#898279" },
			"brand": { "primary": "#F67D62", "primaryForeground": "#12100E", "accent": "#F67D62", "accentForeground": "#12100E" },
			"borders": {}, "shadows": {}, "telemetry": {}
		}
	}`
	parsed, err := ParsePalette(raw)
	if err != nil {
		t.Fatalf("ParsePalette failed: %v", err)
	}
	if err := ValidatePalette("washi", parsed); err != nil {
		t.Fatalf("ValidatePalette failed: %v", err)
	}

	_, errEmpty := ParsePalette("   ")
	assertPaletteErr(t, "empty palette", errEmpty)

	_, errBadJSON := ParsePalette("{not-json")
	assertPaletteErr(t, "bad json", errBadJSON)
}

func TestValidatePaletteRejectsNonOpaqueSurfacesAndLowContrast(t *testing.T) {
	badVer := sampleValidPalette()
	badVer.Version = 2
	assertPaletteErr(t, "unsupported version", ValidatePalette("demo", badVer))

	assertPaletteErr(t, "invalid theme id", ValidatePalette("bad/id", sampleValidPalette()))

	rgbaSurface := sampleValidPalette()
	rgbaSurface.Light.Surfaces.Popover = "rgba(255, 255, 255, 0.9)"
	assertPaletteErr(t, "non-opaque popover", ValidatePalette("demo", rgbaSurface))

	shortHex := sampleValidPalette()
	shortHex.Dark.Surfaces.Shell = "#000"
	assertPaletteErr(t, "3-digit hex surface", ValidatePalette("demo", shortHex))

	lowFgBg := sampleValidPalette()
	lowFgBg.Light.Ink.Foreground = "#A0A0A0"
	assertPaletteErr(t, "low fg vs bg contrast", ValidatePalette("demo", lowFgBg))

	lowFgCard := sampleValidPalette()
	lowFgCard.Dark.Surfaces.Card = "#9E9E9E"
	assertPaletteErr(t, "low fg vs card contrast", ValidatePalette("demo", lowFgCard))

	lowSecBg := sampleValidPalette()
	lowSecBg.Light.Ink.Secondary = "#999999"
	assertPaletteErr(t, "low secondary vs bg contrast", ValidatePalette("demo", lowSecBg))

	lowPrimary := sampleValidPalette()
	lowPrimary.Light.Brand.Primary = "#FFE066"
	lowPrimary.Light.Brand.PrimaryForeground = "#FFFFFF"
	assertPaletteErr(t, "low primary contrast", ValidatePalette("demo", lowPrimary))

	lowAccent := sampleValidPalette()
	lowAccent.Dark.Brand.Accent = "#202024"
	lowAccent.Dark.Brand.AccentForeground = "#12100E"
	assertPaletteErr(t, "low accent contrast", ValidatePalette("demo", lowAccent))

	badExtraKey := sampleValidPalette()
	badExtraKey.Light.Extra = map[string]string{"color": "red"}
	assertPaletteErr(t, "non-var extra key", ValidatePalette("demo", badExtraKey))

	badExtraVal := sampleValidPalette()
	badExtraVal.Dark.Extra = map[string]string{"--ag-x": "1px; color: red"}
	assertPaletteErr(t, "unsafe extra value", ValidatePalette("demo", badExtraVal))

	badTypography := sampleValidPalette()
	badTypography.Typography.Display = "serif; } body { display: none"
	assertPaletteErr(t, "unsafe typography css syntax", ValidatePalette("demo", badTypography))

	badShadow := sampleValidPalette()
	badShadow.Light.Shadows.Composer = "0 2px 4px black\n} body{color:red}"
	assertPaletteErr(t, "unsafe shadow css syntax", ValidatePalette("demo", badShadow))

	lowLinkCard := sampleValidPalette()
	lowLinkCard.Light.Brand.Link = "#C4421A"
	assertPaletteErr(t, "low brand.link vs card contrast", ValidatePalette("demo", lowLinkCard))

	lowInlineCode := sampleValidPalette()
	lowInlineCode.Light.Ink.InlineCode = "#B83A14"
	assertPaletteErr(t, "low inlineCode vs inlineCodeBg contrast", ValidatePalette("demo", lowInlineCode))

	lowLiveChip := sampleValidPalette()
	lowLiveChip.Dark.Brand.Accent = "#F25C3B"
	assertPaletteErr(t, "low live-chip contrast", ValidatePalette("demo", lowLiveChip))

	lowErrNote := sampleValidPalette()
	lowErrNote.Dark.Brand.Error = "#F05A50"
	assertPaletteErr(t, "low error note contrast", ValidatePalette("demo", lowErrNote))

	lowGoodBadge := sampleValidPalette()
	lowGoodBadge.Light.Telemetry.Cache = "#059669"
	assertPaletteErr(t, "low telemetry good badge contrast", ValidatePalette("demo", lowGoodBadge))
}

func TestCompilePaletteCSSDeterministicAndComplete(t *testing.T) {
	p := sampleValidPalette()
	if err := ValidatePalette("washi", p); err != nil {
		t.Fatalf("sampleValidPalette invalid: %v", err)
	}
	css1 := CompilePaletteCSS("washi", p)
	css2 := CompilePaletteCSS("washi", p)
	if css1 != css2 {
		t.Fatalf("CompilePaletteCSS is not deterministic")
	}

	assertPaletteContains(t, css1, `html[data-ag-theme="washi"][data-ag-theme-mode="light"]`)
	assertPaletteContains(t, css1, `html[data-ag-theme="washi"][data-ag-theme-mode="light"] body[data-agy-theme]`)
	assertPaletteContains(t, css1, `html[data-ag-theme="washi"][data-ag-theme-mode="dark"]`)
	assertPaletteContains(t, css1, `html[data-ag-theme="washi"][data-ag-theme-mode="dark"] body[data-agy-theme]`)
	assertPaletteContains(t, css1, `--font-weight-light: 400 !important;`)
	assertPaletteContains(t, css1, `--font-weight-bold: 600 !important;`)
	assertPaletteContains(t, css1, `--ag-font-display: 'Songti SC', Georgia, serif;`)
	assertPaletteContains(t, css1, `--background: #FAF7F0 !important;`)
	assertPaletteContains(t, css1, `--vscode-sideBar-background: #ECE6DA !important;`)
	assertPaletteContains(t, css1, `--popover: #FFFFFF !important;`)
	assertPaletteContains(t, css1, `--onyx-key: #E7DFD1 !important;`)
	assertPaletteContains(t, css1, `--editor-selection-background: rgba(217, 62, 30, 0.16) !important;`)
	assertPaletteContains(t, css1, `--ag-icon-accent: #B03016;`)
	assertPaletteContains(t, css1, `--ag-icon-accent: #F67D62;`)
	assertPaletteContains(t, css1, `--ag-studio-bg: #FAF7F0;`)
	assertPaletteContains(t, css1, `--ag-studio-bg: #141417;`)
	assertPaletteContains(t, css1, `--ag-studio-accent-fg: #FFFFFF;`)
	assertPaletteContains(t, css1, `--ag-studio-accent-soft: `)
	assertPaletteContains(t, css1, `--ag-theme-c-cache: #2656B5;`)
	assertPaletteContains(t, css1, `--ag-c-good: #2656B5;`)
	assertPaletteContains(t, css1, `--ag-c-good: #629CF9;`)
	assertPaletteContains(t, css1, `--ag-dk-bg: #0C0C0E;`)
	assertPaletteContains(t, css1, `--ag-tt-bg: #222127;`)
	assertPaletteContains(t, css1, `--ag-c-curve: #F67D62;`)
	assertPaletteContains(t, css1, `--ag-art-veil-shell: 74%;`)
	for _, pruned := range []string{"--ag-art-veil-rail:", "--ag-studio-surface-hover:", "--ag-dk-card-hover-bg:", "--ag-dk-glow:", "--ag-hr-color:", "--ag-canvas-bg:"} {
		if strings.Contains(css1, pruned) {
			t.Fatalf("pruned token %q leaked into compiled CSS", pruned)
		}
	}

	idxA := strings.Index(css1, "--ag-a-token: 1px;")
	idxZ := strings.Index(css1, "--ag-z-token: 2px;")
	if idxA < 0 || idxZ < 0 || idxA > idxZ {
		t.Fatalf("extra vars must be sorted deterministically: idxA=%d idxZ=%d", idxA, idxZ)
	}
	assertNoDuplicateDeclsPerBlock(t, "sampleValidPalette", css1)

	lightOnly := compilePaletteModeCSS("washi", "light", p)
	assertPaletteContains(t, lightOnly, `--background: #FAF7F0 !important;`)
	assertPaletteContains(t, lightOnly, `--ag-composer-ctrl-hover-bg: #F0EADF;`)
	assertPaletteContains(t, lightOnly, `--ag-menu-hover-bg: #F3EDE2;`)
	if strings.Contains(lightOnly, `--background: #141417 !important;`) {
		t.Fatalf("light mode CSS leaked dark mode tokens")
	}

	darkOnly := compilePaletteModeCSS("washi", "dark", p)
	assertPaletteContains(t, darkOnly, `--background: #141417 !important;`)
	assertPaletteContains(t, darkOnly, `--ag-composer-ctrl-hover-bg: #28262D;`)
	assertPaletteContains(t, darkOnly, `--ag-menu-hover-bg: #28262D;`)
	if strings.Contains(darkOnly, `--background: #FAF7F0 !important;`) {
		t.Fatalf("dark mode CSS leaked light mode tokens")
	}
}

func assertNoDuplicateDeclsPerBlock(t *testing.T, label, css string) {
	t.Helper()
	blocks := strings.Split(css, "}")
	for bi, blk := range blocks {
		open := strings.IndexByte(blk, '{')
		if open < 0 {
			continue
		}
		seen := map[string]bool{}
		for _, line := range strings.Split(blk[open+1:], "\n") {
			trimmed := strings.TrimSpace(line)
			if trimmed == "" || !strings.HasPrefix(trimmed, "--") {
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

func TestEmbeddedPalettesPassWCAGAndEmitZeroDuplicateDecls(t *testing.T) {
	src := EmbeddedSource()
	manifests := src.ThemeManifests()
	if len(manifests) < 4 {
		t.Fatalf("expected >=4 embedded themes, got %d", len(manifests))
	}
	for _, mf := range manifests {
		raw := src.read("themes/" + mf.ID + "/palette.json")
		pal, err := ParsePalette(raw)
		if err != nil {
			t.Fatalf("theme %s ParsePalette: %v", mf.ID, err)
		}
		if err := ValidatePalette(mf.ID, pal); err != nil {
			t.Fatalf("theme %s ValidatePalette: %v", mf.ID, err)
		}
		css := CompilePaletteCSS(mf.ID, pal)
		assertNoDuplicateDeclsPerBlock(t, mf.ID, css)
	}
}
