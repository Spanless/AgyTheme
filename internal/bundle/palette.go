package bundle

import (
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"

	"github.com/Spanless/AgyTheme/internal/shared"
)

const (
	PaletteVersion   = 1
	MinWCAGContrast  = 4.5
)

type ThemePalette struct {
	Version    int               `json:"version"`
	Typography PaletteTypography `json:"typography"`
	Radius     PaletteRadius     `json:"radius"`
	Light      ModePalette       `json:"light"`
	Dark       ModePalette       `json:"dark"`
}

type PaletteTypography struct {
	Display     string `json:"display,omitempty"`
	NumFont     string `json:"numFont,omitempty"`
	WeightLight int    `json:"weightLight,omitempty"`
	WeightBold  int    `json:"weightBold,omitempty"`
}

type PaletteRadius struct {
	Base     string `json:"base,omitempty"`
	Card     string `json:"card,omitempty"`
	Btn      string `json:"btn,omitempty"`
	Row      string `json:"row,omitempty"`
	Composer string `json:"composer,omitempty"`
	Send     string `json:"send,omitempty"`
	Bar      string `json:"bar,omitempty"`
	Pill     string `json:"pill,omitempty"`
}

type ModePalette struct {
	Surfaces  PaletteSurfaces   `json:"surfaces"`
	Ink       PaletteInk        `json:"ink"`
	Brand     PaletteBrand      `json:"brand"`
	Borders   PaletteBorders    `json:"borders"`
	Shadows   PaletteShadows    `json:"shadows"`
	Telemetry PaletteTelemetry  `json:"telemetry"`
	Veil      PaletteVeil       `json:"veil,omitempty"`
	Extra     map[string]string `json:"extra,omitempty"`
}

type PaletteSurfaces struct {
	Shell            string `json:"shell"`
	Background       string `json:"background"`
	Card             string `json:"card"`
	Popover          string `json:"popover"`
	Secondary        string `json:"secondary"`
	Muted            string `json:"muted"`
	SidebarSecondary string `json:"sidebarSecondary"`
	SidebarMuted     string `json:"sidebarMuted"`
	Composer         string `json:"composer,omitempty"`
	ComposerTop      string `json:"composerTop,omitempty"`
	CodeBlock        string `json:"codeBlock,omitempty"`
	UserBubble       string `json:"userBubble,omitempty"`
	InlineCodeBg     string `json:"inlineCodeBg,omitempty"`
	BlockquoteBg     string `json:"blockquoteBg,omitempty"`
	TableHeadBg      string `json:"tableHeadBg,omitempty"`
	Scrim            string `json:"scrim,omitempty"`
}

type PaletteInk struct {
	Foreground  string `json:"foreground"`
	Secondary   string `json:"secondary"`
	Muted       string `json:"muted"`
	Placeholder string `json:"placeholder"`
	Heading     string `json:"heading,omitempty"`
	Code        string `json:"code,omitempty"`
	InlineCode  string `json:"inlineCode,omitempty"`
	Strong      string `json:"strong,omitempty"`
}

type PaletteBrand struct {
	Primary           string `json:"primary"`
	PrimaryForeground string `json:"primaryForeground"`
	Accent            string `json:"accent"`
	AccentHover       string `json:"accentHover,omitempty"`
	AccentForeground  string `json:"accentForeground"`
	IconAccent        string `json:"iconAccent,omitempty"`
	Link              string `json:"link,omitempty"`
	LinkHover         string `json:"linkHover,omitempty"`
	Error             string `json:"error,omitempty"`
	Warning           string `json:"warning,omitempty"`
	Success           string `json:"success,omitempty"`
	Selection         string `json:"selection,omitempty"`
	CommentSelection  string `json:"commentSelection,omitempty"`
}

type PaletteBorders struct {
	Border         string `json:"border,omitempty"`
	Menu           string `json:"menu,omitempty"`
	Focus          string `json:"focus,omitempty"`
	Hairline       string `json:"hairline,omitempty"`
	HairlineStrong string `json:"hairlineStrong,omitempty"`
}

type PaletteShadows struct {
	Composer      string `json:"composer,omitempty"`
	ComposerFocus string `json:"composerFocus,omitempty"`
	Menu          string `json:"menu,omitempty"`
	Send          string `json:"send,omitempty"`
	SendHover     string `json:"sendHover,omitempty"`
	SendActive    string `json:"sendActive,omitempty"`
}

type PaletteTelemetry struct {
	Cache string `json:"cache,omitempty"`
	Fresh string `json:"fresh,omitempty"`
	Think string `json:"think,omitempty"`
	Resp  string `json:"resp,omitempty"`
	MCP   string `json:"mcp,omitempty"`
	Wait  string `json:"wait,omitempty"`
	CP    string `json:"cp,omitempty"`
	Curve string `json:"curve,omitempty"`
}

type PaletteVeil struct {
	Shell    string `json:"shell,omitempty"`
	ShellEnd string `json:"shellEnd,omitempty"`
	Rail     string `json:"rail,omitempty"`
}

func ParsePalette(raw string) (ThemePalette, error) {
	clean := strings.TrimSpace(shared.StripUtf8Bom(raw))
	if clean == "" {
		return ThemePalette{}, fmt.Errorf("empty palette.json")
	}
	var p ThemePalette
	if err := json.Unmarshal([]byte(clean), &p); err != nil {
		return ThemePalette{}, fmt.Errorf("invalid palette.json: %w", err)
	}
	return p, nil
}

func ValidatePalette(id string, p ThemePalette) error {
	if !isValidThemeID(id) {
		return fmt.Errorf("invalid theme id %q", id)
	}
	if p.Version != PaletteVersion {
		return fmt.Errorf("theme %q palette version must be %d, got %d", id, PaletteVersion, p.Version)
	}
	sharedStrings := []struct {
		name string
		val  string
	}{
		{"typography.display", p.Typography.Display},
		{"typography.numFont", p.Typography.NumFont},
		{"radius.base", p.Radius.Base},
		{"radius.card", p.Radius.Card},
		{"radius.btn", p.Radius.Btn},
		{"radius.row", p.Radius.Row},
		{"radius.composer", p.Radius.Composer},
		{"radius.send", p.Radius.Send},
		{"radius.bar", p.Radius.Bar},
		{"radius.pill", p.Radius.Pill},
	}
	for _, f := range sharedStrings {
		if err := validateCSSSyntax(id, "shared", f.name, f.val); err != nil {
			return err
		}
	}
	if err := validateModePalette(id, "light", p.Light); err != nil {
		return err
	}
	if err := validateModePalette(id, "dark", p.Dark); err != nil {
		return err
	}
	return nil
}

func validateCSSSyntax(id, scope, field, val string) error {
	if strings.ContainsAny(val, "{};\n\r") {
		return fmt.Errorf("theme %q (%s) %s contains disallowed CSS syntax", id, scope, field)
	}
	return nil
}

func defaultModeErrColor(isDark bool) string {
	if isDark {
		return "#F47B7B"
	}
	return "#B81B1B"
}

func defaultModeWarnColor(isDark bool) string {
	if isDark {
		return "#FBBF24"
	}
	return "#934D03"
}

func defaultModeSuccessColor(isDark bool) string {
	if isDark {
		return "#34D399"
	}
	return "#046C4E"
}

func validateModePalette(id, mode string, m ModePalette) error {
	isDark := mode == "dark"
	coreSurfaces := [8]struct {
		name string
		val  string
	}{
		{"surfaces.shell", m.Surfaces.Shell},
		{"surfaces.background", m.Surfaces.Background},
		{"surfaces.card", m.Surfaces.Card},
		{"surfaces.popover", m.Surfaces.Popover},
		{"surfaces.secondary", m.Surfaces.Secondary},
		{"surfaces.muted", m.Surfaces.Muted},
		{"surfaces.sidebarSecondary", m.Surfaces.SidebarSecondary},
		{"surfaces.sidebarMuted", m.Surfaces.SidebarMuted},
	}
	for _, s := range coreSurfaces {
		if _, _, _, ok := parseOpaqueHex(s.val); !ok {
			return fmt.Errorf("theme %q (%s) %s must be opaque #RRGGBB hex, got %q", id, mode, s.name, s.val)
		}
	}

	requiredHex := []struct {
		name string
		val  string
	}{
		{"ink.foreground", m.Ink.Foreground},
		{"ink.secondary", m.Ink.Secondary},
		{"ink.muted", m.Ink.Muted},
		{"ink.placeholder", m.Ink.Placeholder},
		{"brand.primary", m.Brand.Primary},
		{"brand.primaryForeground", m.Brand.PrimaryForeground},
		{"brand.accent", m.Brand.Accent},
		{"brand.accentForeground", m.Brand.AccentForeground},
	}
	for _, item := range requiredHex {
		if _, _, _, ok := parseOpaqueHex(item.val); !ok {
			return fmt.Errorf("theme %q (%s) %s must be opaque #RRGGBB hex, got %q", id, mode, item.name, item.val)
		}
	}

	optionalInk := []struct {
		name string
		val  string
	}{
		{"ink.heading", m.Ink.Heading},
		{"ink.code", m.Ink.Code},
		{"ink.inlineCode", m.Ink.InlineCode},
		{"ink.strong", m.Ink.Strong},
	}
	for _, item := range optionalInk {
		if strings.TrimSpace(item.val) == "" {
			continue
		}
		if _, _, _, ok := parseOpaqueHex(item.val); !ok {
			return fmt.Errorf("theme %q (%s) %s must be opaque #RRGGBB hex, got %q", id, mode, item.name, item.val)
		}
	}

	freeFormFields := []struct {
		name string
		val  string
	}{
		{"surfaces.composer", m.Surfaces.Composer},
		{"surfaces.composerTop", m.Surfaces.ComposerTop},
		{"surfaces.codeBlock", m.Surfaces.CodeBlock},
		{"surfaces.userBubble", m.Surfaces.UserBubble},
		{"surfaces.inlineCodeBg", m.Surfaces.InlineCodeBg},
		{"surfaces.blockquoteBg", m.Surfaces.BlockquoteBg},
		{"surfaces.tableHeadBg", m.Surfaces.TableHeadBg},
		{"surfaces.scrim", m.Surfaces.Scrim},
		{"brand.accentHover", m.Brand.AccentHover},
		{"brand.iconAccent", m.Brand.IconAccent},
		{"brand.link", m.Brand.Link},
		{"brand.linkHover", m.Brand.LinkHover},
		{"brand.error", m.Brand.Error},
		{"brand.warning", m.Brand.Warning},
		{"brand.success", m.Brand.Success},
		{"brand.selection", m.Brand.Selection},
		{"brand.commentSelection", m.Brand.CommentSelection},
		{"borders.border", m.Borders.Border},
		{"borders.menu", m.Borders.Menu},
		{"borders.focus", m.Borders.Focus},
		{"borders.hairline", m.Borders.Hairline},
		{"borders.hairlineStrong", m.Borders.HairlineStrong},
		{"shadows.composer", m.Shadows.Composer},
		{"shadows.composerFocus", m.Shadows.ComposerFocus},
		{"shadows.menu", m.Shadows.Menu},
		{"shadows.send", m.Shadows.Send},
		{"shadows.sendHover", m.Shadows.SendHover},
		{"shadows.sendActive", m.Shadows.SendActive},
		{"telemetry.cache", m.Telemetry.Cache},
		{"telemetry.fresh", m.Telemetry.Fresh},
		{"telemetry.think", m.Telemetry.Think},
		{"telemetry.resp", m.Telemetry.Resp},
		{"telemetry.mcp", m.Telemetry.MCP},
		{"telemetry.wait", m.Telemetry.Wait},
		{"telemetry.cp", m.Telemetry.CP},
		{"telemetry.curve", m.Telemetry.Curve},
		{"veil.shell", m.Veil.Shell},
		{"veil.shellEnd", m.Veil.ShellEnd},
		{"veil.rail", m.Veil.Rail},
	}
	for _, f := range freeFormFields {
		if err := validateCSSSyntax(id, mode, f.name, f.val); err != nil {
			return err
		}
	}

	for k, v := range m.Extra {
		if !isSafeCSSVarName(k) {
			return fmt.Errorf("theme %q (%s) extra key %q is not a valid CSS custom property", id, mode, k)
		}
		if err := validateCSSSyntax(id, mode, "extra "+k, v); err != nil {
			return err
		}
	}

	checkOpaque := func(label, fg, bg string) error {
		ratio, ok := contrastRatioHex(fg, bg)
		if !ok || ratio < MinWCAGContrast {
			return fmt.Errorf("theme %q (%s) %s contrast %.2f:1 is below WCAG AA %.1f:1 (%s on %s)",
				id, mode, label, ratio, MinWCAGContrast, fg, bg)
		}
		return nil
	}
	checkTinted := func(label, fg, bg string, alpha float64) error {
		fr, fgC, fb, ok1 := parseOpaqueHex(fg)
		br, bgC, bb, ok2 := parseOpaqueHex(bg)
		if !ok1 || !ok2 {
			return nil
		}
		mr, mg, mb := blendRGB(fr, fgC, fb, alpha, br, bgC, bb)
		ratio := contrastRatioRGB(fr, fgC, fb, mr, mg, mb)
		if ratio < MinWCAGContrast {
			return fmt.Errorf("theme %q (%s) %s contrast %.2f:1 is below WCAG AA %.1f:1 (%s on %.0f%% tint over %s)",
				id, mode, label, ratio, MinWCAGContrast, fg, alpha*100, bg)
		}
		return nil
	}

	contrastPairs := []struct {
		label string
		fg    string
		bg    string
	}{
		{"ink.foreground vs surfaces.background", m.Ink.Foreground, m.Surfaces.Background},
		{"ink.foreground vs surfaces.card", m.Ink.Foreground, m.Surfaces.Card},
		{"ink.foreground vs surfaces.popover", m.Ink.Foreground, m.Surfaces.Popover},
		{"ink.secondary vs surfaces.background", m.Ink.Secondary, m.Surfaces.Background},
		{"brand.primaryForeground vs brand.primary", m.Brand.PrimaryForeground, m.Brand.Primary},
		{"brand.accentForeground vs brand.accent", m.Brand.AccentForeground, m.Brand.Accent},
	}
	for _, pair := range contrastPairs {
		if err := checkOpaque(pair.label, pair.fg, pair.bg); err != nil {
			return err
		}
	}

	// Markdown link and inline code readability on card surfaces.
	linkCol := pickStr(m.Brand.Link, m.Brand.Accent)
	if _, _, _, ok := parseOpaqueHex(linkCol); ok {
		if err := checkOpaque("brand.link vs surfaces.card", linkCol, m.Surfaces.Card); err != nil {
			return err
		}
		if err := checkOpaque("brand.link vs surfaces.background", linkCol, m.Surfaces.Background); err != nil {
			return err
		}
	}
	inlineCodeFg := pickStr(m.Ink.InlineCode, m.Ink.Code, m.Ink.Foreground)
	if err := checkOpaque("ink.inlineCode vs surfaces.card", inlineCodeFg, m.Surfaces.Card); err != nil {
		return err
	}
	if bgRaw := strings.TrimSpace(m.Surfaces.InlineCodeBg); bgRaw != "" {
		if br, bgC, bb, alpha, ok := parseRGBAColor(bgRaw); ok {
			cr, cg, cb, _ := parseOpaqueHex(m.Surfaces.Card)
			effR, effG, effB := blendRGB(br, bgC, bb, alpha, cr, cg, cb)
			fr, fgC, fb, _ := parseOpaqueHex(inlineCodeFg)
			if ratio := contrastRatioRGB(fr, fgC, fb, effR, effG, effB); ratio < MinWCAGContrast {
				return fmt.Errorf("theme %q (%s) ink.inlineCode vs surfaces.inlineCodeBg contrast %.2f:1 is below WCAG AA %.1f:1 (%s on %s over %s)",
					id, mode, ratio, MinWCAGContrast, inlineCodeFg, bgRaw, m.Surfaces.Card)
			}
		}
	}

	// Telemetry live chip, wait/error note, and good badge contrast over tinted surfaces.
	accentTint := 0.11
	if isDark {
		accentTint = 0.16
	}
	if err := checkTinted("telemetry live-chip (brand.accent)", m.Brand.Accent, m.Surfaces.Popover, accentTint); err != nil {
		return err
	}
	errCol := pickStr(m.Brand.Error, defaultModeErrColor(isDark))
	if err := checkTinted("telemetry error note (brand.error)", errCol, m.Surfaces.Popover, 0.14); err != nil {
		return err
	}
	warnCol := pickStr(m.Brand.Warning, defaultModeWarnColor(isDark))
	dkCardBg := pickStr(m.Extra["--ag-dk-card-bg"], m.Surfaces.Background)
	dkFrowBg := pickStr(m.Extra["--ag-dk-frow-bg"], m.Surfaces.Card)
	if err := checkTinted("telemetry warn note (brand.warning)", warnCol, m.Surfaces.Popover, 0.14); err != nil {
		return err
	}
	if err := checkTinted("telemetry warn badge (brand.warning)", warnCol, dkCardBg, 0.14); err != nil {
		return err
	}
	okCol := pickStr(m.Brand.Success, defaultModeSuccessColor(isDark))
	goodFg := pickStr(m.Extra["--ag-c-good"], m.Telemetry.Cache, okCol)
	if _, _, _, ok := parseOpaqueHex(goodFg); ok {
		if err := checkOpaque("telemetry good text vs surfaces.popover", goodFg, m.Surfaces.Popover); err != nil {
			return err
		}
		if err := checkTinted("telemetry good badge vs dkCardBg", goodFg, dkCardBg, 0.14); err != nil {
			return err
		}
		if err := checkTinted("telemetry good badge vs dkFrowBg", goodFg, dkFrowBg, 0.14); err != nil {
			return err
		}
	}
	return nil
}

func parseRGBAColor(raw string) (r, g, b uint8, a float64, ok bool) {
	s := strings.TrimSpace(raw)
	if r8, g8, b8, hexOK := parseOpaqueHex(s); hexOK {
		return r8, g8, b8, 1.0, true
	}
	lower := strings.ToLower(s)
	var inner string
	switch {
	case strings.HasPrefix(lower, "rgba(") && strings.HasSuffix(lower, ")"):
		inner = s[5 : len(s)-1]
	case strings.HasPrefix(lower, "rgb(") && strings.HasSuffix(lower, ")"):
		inner = s[4 : len(s)-1]
	default:
		return 0, 0, 0, 0, false
	}
	parts := strings.Split(inner, ",")
	if len(parts) != 3 && len(parts) != 4 {
		return 0, 0, 0, 0, false
	}
	rf, err1 := strconv.ParseFloat(strings.TrimSpace(parts[0]), 64)
	gf, err2 := strconv.ParseFloat(strings.TrimSpace(parts[1]), 64)
	bf, err3 := strconv.ParseFloat(strings.TrimSpace(parts[2]), 64)
	if err1 != nil || err2 != nil || err3 != nil || rf < 0 || rf > 255 || gf < 0 || gf > 255 || bf < 0 || bf > 255 {
		return 0, 0, 0, 0, false
	}
	alpha := 1.0
	if len(parts) == 4 {
		af, err4 := strconv.ParseFloat(strings.TrimSpace(parts[3]), 64)
		if err4 != nil || af < 0 || af > 1 {
			return 0, 0, 0, 0, false
		}
		alpha = af
	}
	return uint8(math.Round(rf)), uint8(math.Round(gf)), uint8(math.Round(bf)), alpha, true
}

func blendRGB(fgR, fgG, fgB uint8, alpha float64, bgR, bgG, bgB uint8) (uint8, uint8, uint8) {
	mix := func(f, b uint8) uint8 {
		v := math.Round(float64(f)*alpha + float64(b)*(1-alpha))
		if v < 0 {
			return 0
		}
		if v > 255 {
			return 255
		}
		return uint8(v)
	}
	return mix(fgR, bgR), mix(fgG, bgG), mix(fgB, bgB)
}

func contrastRatioRGB(r1, g1, b1, r2, g2, b2 uint8) float64 {
	l1 := relLuminance(r1, g1, b1)
	l2 := relLuminance(r2, g2, b2)
	if l1 < l2 {
		l1, l2 = l2, l1
	}
	return (l1 + 0.05) / (l2 + 0.05)
}

func parseOpaqueHex(raw string) (r, g, b uint8, ok bool) {
	s := strings.TrimSpace(raw)
	if len(s) != 7 || s[0] != '#' {
		return 0, 0, 0, false
	}
	v, err := strconv.ParseUint(s[1:], 16, 32)
	if err != nil {
		return 0, 0, 0, false
	}
	return uint8(v >> 16), uint8((v >> 8) & 0xff), uint8(v & 0xff), true
}

func relLuminance(r, g, b uint8) float64 {
	lin := func(c uint8) float64 {
		s := float64(c) / 255.0
		if s <= 0.04045 {
			return s / 12.92
		}
		return math.Pow((s+0.055)/1.055, 2.4)
	}
	return 0.2126*lin(r) + 0.7152*lin(g) + 0.0722*lin(b)
}

func contrastRatioHex(c1, c2 string) (float64, bool) {
	r1, g1, b1, ok1 := parseOpaqueHex(c1)
	r2, g2, b2, ok2 := parseOpaqueHex(c2)
	if !ok1 || !ok2 {
		return 0, false
	}
	l1 := relLuminance(r1, g1, b1)
	l2 := relLuminance(r2, g2, b2)
	if l1 < l2 {
		l1, l2 = l2, l1
	}
	return (l1 + 0.05) / (l2 + 0.05), true
}

func isSafeCSSVarName(k string) bool {
	if len(k) < 3 || !strings.HasPrefix(k, "--") {
		return false
	}
	for i := 2; i < len(k); i++ {
		c := k[i]
		ok := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_'
		if !ok {
			return false
		}
	}
	return true
}

func pickStr(vals ...string) string {
	for _, v := range vals {
		if s := strings.TrimSpace(v); s != "" {
			return s
		}
	}
	return ""
}

func CompilePaletteCSS(themeID string, p ThemePalette) string {
	if !isValidThemeID(themeID) {
		return ""
	}
	var parts []string
	if sharedBlock := compilePaletteSharedBlock(themeID, p); sharedBlock != "" {
		parts = append(parts, sharedBlock)
	}
	parts = append(parts, compileModeBlocks(themeID, "light", p, p.Light))
	parts = append(parts, compileModeBlocks(themeID, "dark", p, p.Dark))
	return strings.Join(parts, "\n\n")
}

func compilePaletteModeCSS(themeID, mode string, p ThemePalette) string {
	if !isValidThemeID(themeID) {
		return ""
	}
	m := p.Light
	normMode := "light"
	if strings.EqualFold(strings.TrimSpace(mode), "dark") {
		m = p.Dark
		normMode = "dark"
	}
	var parts []string
	if sharedBlock := compilePaletteSharedBlock(themeID, p); sharedBlock != "" {
		parts = append(parts, sharedBlock)
	}
	parts = append(parts, compileModeBlocks(themeID, normMode, p, m))
	return strings.Join(parts, "\n\n")
}

func compilePaletteSharedBlock(themeID string, p ThemePalette) string {
	var blocks []string
	var decls []string
	if v := strings.TrimSpace(p.Typography.Display); v != "" {
		decls = append(decls, fmt.Sprintf("  --ag-font-display: %s;", v))
	}
	if v := pickStr(p.Typography.NumFont, p.Typography.Display); v != "" {
		decls = append(decls, fmt.Sprintf("  --ag-theme-num-font: %s;", v))
		decls = append(decls, "  --ag-dk-num-font: var(--ag-theme-num-font);")
	}
	if v := strings.TrimSpace(p.Radius.Base); v != "" {
		decls = append(decls, fmt.Sprintf("  --ag-radius: %s;", v))
	}
	if v := strings.TrimSpace(p.Radius.Card); v != "" {
		decls = append(decls, fmt.Sprintf("  --ag-radius-card: %s;", v))
	}
	if v := strings.TrimSpace(p.Radius.Btn); v != "" {
		decls = append(decls, fmt.Sprintf("  --ag-radius-btn: %s;", v))
	}
	if v := strings.TrimSpace(p.Radius.Row); v != "" {
		decls = append(decls, fmt.Sprintf("  --ag-radius-row: %s;", v))
	}
	if v := strings.TrimSpace(p.Radius.Composer); v != "" {
		decls = append(decls, fmt.Sprintf("  --ag-composer-outer-radius: %s;", v))
	}
	if v := strings.TrimSpace(p.Radius.Send); v != "" {
		decls = append(decls, fmt.Sprintf("  --ag-send-radius: %s;", v))
	}
	barRad := pickStr(p.Radius.Bar, "2px")
	pillRad := pickStr(p.Radius.Pill, "6px")
	decls = append(decls,
		fmt.Sprintf("  --ag-theme-bar-radius: %s;", barRad),
		fmt.Sprintf("  --ag-theme-pill-radius: %s;", pillRad),
	)
	blocks = append(blocks, fmt.Sprintf("html[data-ag-theme=%q] {\n%s\n}", themeID, strings.Join(decls, "\n")))

	if p.Typography.WeightLight > 0 || p.Typography.WeightBold > 0 {
		var wDecls []string
		if p.Typography.WeightLight > 0 {
			wDecls = append(wDecls, fmt.Sprintf("  --font-weight-light: %d !important;", p.Typography.WeightLight))
		}
		if p.Typography.WeightBold > 0 {
			wDecls = append(wDecls, fmt.Sprintf("  --font-weight-bold: %d !important;", p.Typography.WeightBold))
		}
		blocks = append(blocks, fmt.Sprintf(
			"html[data-ag-theme=%q],\nhtml[data-ag-theme=%q] body,\nhtml[data-ag-theme=%q] body[data-agy-theme],\nhtml[data-ag-theme=%q] body[data-agy-font] {\n%s\n}",
			themeID, themeID, themeID, themeID, strings.Join(wDecls, "\n"),
		))
	}
	return strings.Join(blocks, "\n\n")
}

func modeSelectors(themeID, mode string) string {
	if mode == "dark" {
		return strings.Join([]string{
			fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-theme-mode="dark"]`, themeID),
			fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-theme-mode="dark"] body`, themeID),
			fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-theme-mode="dark"] body[data-agy-theme]`, themeID),
			fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-theme-mode="dark"] body[data-agy-theme][data-newux-theme="onyx"]`, themeID),
			fmt.Sprintf(`html[data-ag-theme="%s"]:not([data-ag-theme-mode="light"]) body.dark`, themeID),
			fmt.Sprintf(`html[data-ag-theme="%s"]:not([data-ag-theme-mode="light"]) body.theme-dark`, themeID),
			fmt.Sprintf(`html[data-ag-theme="%s"]:not([data-ag-theme-mode="light"]) body[data-agy-theme].dark`, themeID),
			fmt.Sprintf(`html[data-ag-theme="%s"]:not([data-ag-theme-mode="light"]) body[data-agy-theme][data-newux-theme="onyx"].dark`, themeID),
			fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-page-type="plugin"][data-ag-theme-mode="dark"]`, themeID),
			fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-page-type="plugin"][data-ag-theme-mode="dark"] body`, themeID),
		}, ",\n")
	}
	return strings.Join([]string{
		fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-theme-mode="light"]`, themeID),
		fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-theme-mode="light"] body`, themeID),
		fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-theme-mode="light"] body[data-agy-theme]`, themeID),
		fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-theme-mode="light"] body[data-agy-theme][data-newux-theme="onyx"]`, themeID),
		fmt.Sprintf(`html[data-ag-theme="%s"]:not([data-ag-theme-mode="dark"])`, themeID),
		fmt.Sprintf(`html[data-ag-theme="%s"]:not([data-ag-theme-mode="dark"]) body:not(.dark):not(.theme-dark)`, themeID),
		fmt.Sprintf(`html[data-ag-theme="%s"]:not([data-ag-theme-mode="dark"]) body[data-agy-theme]:not(.dark):not(.theme-dark)`, themeID),
		fmt.Sprintf(`html[data-ag-theme="%s"]:not([data-ag-theme-mode="dark"]) body[data-agy-theme][data-newux-theme="onyx"]:not(.dark):not(.theme-dark)`, themeID),
		fmt.Sprintf(`html[data-ag-theme="%s"]:not([data-ag-theme-mode="dark"]) body.light`, themeID),
		fmt.Sprintf(`html[data-ag-theme="%s"]:not([data-ag-theme-mode="dark"]) body.theme-light`, themeID),
		fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-page-type="plugin"]:not([data-ag-theme-mode="dark"])`, themeID),
		fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-page-type="plugin"]:not([data-ag-theme-mode="dark"]) body`, themeID),
	}, ",\n")
}

func telemetryScopeSelectors(themeID, mode string) string {
	const targets = `:is(#ag-live-metrics-tooltip, #ag-telemetry-dock, #ag-telemetry-hover)`
	if mode == "dark" {
		return strings.Join([]string{
			fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-theme-mode="dark"] %s`, themeID, targets),
			fmt.Sprintf(`html[data-ag-theme="%s"]:not([data-ag-theme-mode="light"]) body.dark %s`, themeID, targets),
			fmt.Sprintf(`html[data-ag-theme="%s"]:not([data-ag-theme-mode="light"]) body.theme-dark %s`, themeID, targets),
			fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-page-type="plugin"][data-ag-theme-mode="dark"] %s`, themeID, targets),
		}, ",\n")
	}
	return strings.Join([]string{
		fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-theme-mode="light"] %s`, themeID, targets),
		fmt.Sprintf(`html[data-ag-theme="%s"]:not([data-ag-theme-mode="dark"]) body:not(.dark):not(.theme-dark) %s`, themeID, targets),
		fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-page-type="plugin"]:not([data-ag-theme-mode="dark"]) %s`, themeID, targets),
	}, ",\n")
}

func veilSelectors(themeID, mode string) string {
	if mode == "dark" {
		return strings.Join([]string{
			fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art][data-ag-theme-mode="dark"]`, themeID),
			fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art][data-ag-theme-mode="dark"] body`, themeID),
			fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art]:not([data-ag-theme-mode="light"]) body.dark`, themeID),
			fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art]:not([data-ag-theme-mode="light"]) body.theme-dark`, themeID),
			fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art]:not([data-ag-theme-mode="light"]) body[data-agy-theme].dark`, themeID),
		}, ",\n")
	}
	return strings.Join([]string{
		fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art][data-ag-theme-mode="light"]`, themeID),
		fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art][data-ag-theme-mode="light"] body`, themeID),
		fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art]:not([data-ag-theme-mode="dark"])`, themeID),
		fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art]:not([data-ag-theme-mode="dark"]) body:not(.dark):not(.theme-dark)`, themeID),
		fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art]:not([data-ag-theme-mode="dark"]) body.light`, themeID),
		fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art]:not([data-ag-theme-mode="dark"]) body.theme-light`, themeID),
	}, ",\n")
}

type cssDeclList struct {
	order []string
	lines map[string]string
}

func newCSSDeclList(capHint int) *cssDeclList {
	return &cssDeclList{
		order: make([]string, 0, capHint),
		lines: make(map[string]string, capHint),
	}
}

func (l *cssDeclList) setLine(k, line string) {
	if _, exists := l.lines[k]; !exists {
		l.order = append(l.order, k)
	}
	l.lines[k] = line
}

func (l *cssDeclList) set(k, v string) {
	l.setLine(k, fmt.Sprintf("  %s: %s;", k, strings.TrimSpace(v)))
}

func (l *cssDeclList) setImp(k, v string) {
	l.setLine(k, fmt.Sprintf("  %s: %s !important;", k, strings.TrimSpace(v)))
}

func (l *cssDeclList) clone(extraCap int) *cssDeclList {
	cp := newCSSDeclList(len(l.order) + extraCap)
	for _, k := range l.order {
		cp.setLine(k, l.lines[k])
	}
	return cp
}

func (l *cssDeclList) join() string {
	out := make([]string, len(l.order))
	for i, k := range l.order {
		out[i] = l.lines[k]
	}
	return strings.Join(out, "\n")
}

func compileModeBlocks(themeID, mode string, p ThemePalette, m ModePalette) string {
	isDark := mode == "dark"
	s := m.Surfaces
	ink := m.Ink
	br := m.Brand
	bd := m.Borders
	sh := m.Shadows
	tel := m.Telemetry

	// Derived defaults keep partial optional fields consistent while honoring explicit overrides.
	border := pickStr(bd.Border, func() string {
		if isDark {
			return "rgba(255, 255, 255, 0.08)"
		}
		return "rgba(17, 19, 24, 0.08)"
	}())
	menuBorder := pickStr(bd.Menu, border)
	focusBorder := pickStr(bd.Focus, menuBorder)
	hairline := pickStr(bd.Hairline, border)
	hairlineStrong := pickStr(bd.HairlineStrong, menuBorder)

	composerBg := pickStr(s.Composer, s.Popover)
	composerTopBg := pickStr(s.ComposerTop, s.Card)
	codeBlockBg := pickStr(s.CodeBlock, s.Muted)
	userBubbleBg := pickStr(s.UserBubble, s.Muted)
	inlineCodeBg := pickStr(s.InlineCodeBg, s.Muted)
	blockquoteBg := pickStr(s.BlockquoteBg, s.Card)
	tableHeadBg := pickStr(s.TableHeadBg, s.Card)
	scrim := pickStr(s.Scrim, func() string {
		if isDark {
			return "rgba(0, 0, 0, 0.74)"
		}
		return "rgba(17, 19, 24, 0.34)"
	}())

	headingFg := pickStr(ink.Heading, ink.Foreground)
	codeFg := pickStr(ink.Code, ink.Foreground)
	inlineCodeFg := pickStr(ink.InlineCode, codeFg)
	strongFg := pickStr(ink.Strong, ink.Foreground)

	accentHover := pickStr(br.AccentHover, br.Accent)
	iconAccent := pickStr(br.IconAccent, br.Accent)
	link := pickStr(br.Link, br.Accent)
	linkHover := pickStr(br.LinkHover, accentHover)
	errCol := pickStr(br.Error, defaultModeErrColor(isDark))
	warnCol := pickStr(br.Warning, defaultModeWarnColor(isDark))
	okCol := pickStr(br.Success, defaultModeSuccessColor(isDark))
	selection := pickStr(br.Selection, fmt.Sprintf("color-mix(in srgb, %s %s, transparent)", br.Accent, func() string {
		if isDark {
			return "26%"
		}
		return "16%"
	}()))
	commentSelection := pickStr(br.CommentSelection, fmt.Sprintf("color-mix(in srgb, %s 18%%, transparent)", warnCol))

	glassHighlight := "rgba(255, 255, 255, 0.92)"
	accentSoftPct := "11%"
	pillActiveShadow := "0 1px 3px rgba(0, 0, 0, 0.09)"
	dkCardHover := s.Popover
	if isDark {
		glassHighlight = "rgba(255, 255, 255, 0.06)"
		accentSoftPct = "16%"
		pillActiveShadow = "0 1px 3px rgba(0, 0, 0, 0.36)"
		dkCardHover = s.Secondary
	}
	accentSoft := fmt.Sprintf("color-mix(in srgb, %s %s, transparent)", br.Accent, accentSoftPct)

	composerShadow := pickStr(sh.Composer, func() string {
		if isDark {
			return "0 10px 30px -10px rgba(0, 0, 0, 0.52), 0 2px 6px rgba(0, 0, 0, 0.30)"
		}
		return "0 6px 22px -6px rgba(17, 19, 24, 0.09), 0 1px 4px rgba(17, 19, 24, 0.05)"
	}())
	composerFocusShadow := pickStr(sh.ComposerFocus, composerShadow)
	menuShadow := pickStr(sh.Menu, func() string {
		if isDark {
			return "0 20px 48px rgba(0, 0, 0, 0.72), 0 4px 12px rgba(0, 0, 0, 0.42)"
		}
		return "0 16px 38px rgba(17, 19, 24, 0.13), 0 3px 8px rgba(17, 19, 24, 0.06)"
	}())
	sendShadow := pickStr(sh.Send, "none")
	sendHoverShadow := pickStr(sh.SendHover, sendShadow)
	sendActiveShadow := pickStr(sh.SendActive, "none")

	sendHoverBg := accentHover
	if !strings.EqualFold(br.Primary, br.Accent) {
		sendHoverBg = fmt.Sprintf("color-mix(in srgb, %s 88%%, %s)", br.Primary, br.PrimaryForeground)
	}
	secondaryHover := fmt.Sprintf("color-mix(in srgb, %s 88%%, %s)", s.Secondary, ink.Foreground)

	telCache := pickStr(tel.Cache, okCol)
	telFresh := pickStr(tel.Fresh, br.Accent)
	telThink := pickStr(tel.Think, func() string {
		if isDark {
			return "#A78BFA"
		}
		return "#8B5CF6"
	}())
	telResp := pickStr(tel.Resp, br.Primary)
	telMCP := pickStr(tel.MCP, warnCol)
	telWait := pickStr(tel.Wait, fmt.Sprintf("color-mix(in srgb, %s 34%%, transparent)", ink.Muted))
	telCP := pickStr(tel.CP, link)
	telCurve := pickStr(tel.Curve, br.Accent)

	barRad := pickStr(p.Radius.Bar, "2px")
	pillRad := pickStr(p.Radius.Pill, "6px")

	// Allow extra to override host !important tokens cleanly without duplicate declarations.
	hostVal := func(name, def string) string {
		if v, ok := m.Extra[name]; ok && strings.TrimSpace(v) != "" {
			return strings.TrimSuffix(strings.TrimSpace(v), "!important")
		}
		return def
	}
	hostImportantKeys := map[string]bool{
		"--background": true, "--content": true, "--foreground": true, "--secondary-foreground": true,
		"--muted-foreground": true, "--placeholder": true, "--shell": true, "--sidebar": true,
		"--vscode-sideBar-background": true, "--sidebar-secondary": true, "--sidebar-muted": true,
		"--sidebar-border": true, "--border": true, "--card": true, "--card-border": true,
		"--card-edge": true, "--sash-line": true, "--popover": true, "--popover-foreground": true,
		"--primary": true, "--primary-foreground": true, "--secondary": true, "--muted": true,
		"--glass": true, "--glass-border": true, "--glass-highlight": true, "--scrim": true,
		"--onyx-frame": true, "--onyx-well": true, "--onyx-raised": true, "--onyx-selected": true,
		"--onyx-key": true, "--home-glow": true, "--code-foreground": true,
		"--editor-selection-background": true, "--editor-comment-selection-background": true,
		"--error": true, "--warning": true, "--link": true, "--success": true,
		"--ag-menu-bg": true,
	}

	decls := newCSSDeclList(160)

	// 40 native host semantic CSS variables.
	decls.setImp("--background", hostVal("--background", s.Background))
	decls.setImp("--content", hostVal("--content", s.Background))
	decls.setImp("--foreground", hostVal("--foreground", ink.Foreground))
	decls.setImp("--secondary-foreground", hostVal("--secondary-foreground", ink.Secondary))
	decls.setImp("--muted-foreground", hostVal("--muted-foreground", ink.Muted))
	decls.setImp("--placeholder", hostVal("--placeholder", ink.Placeholder))
	decls.setImp("--shell", hostVal("--shell", s.Shell))
	decls.setImp("--sidebar", hostVal("--sidebar", s.Shell))
	decls.setImp("--vscode-sideBar-background", hostVal("--vscode-sideBar-background", s.Shell))
	decls.setImp("--sidebar-secondary", hostVal("--sidebar-secondary", s.SidebarSecondary))
	decls.setImp("--sidebar-muted", hostVal("--sidebar-muted", s.SidebarMuted))
	decls.setImp("--sidebar-border", hostVal("--sidebar-border", "transparent"))
	decls.setImp("--border", hostVal("--border", border))
	decls.setImp("--card", hostVal("--card", s.Card))
	decls.setImp("--card-border", hostVal("--card-border", "transparent"))
	decls.setImp("--card-edge", hostVal("--card-edge", "transparent"))
	decls.setImp("--sash-line", hostVal("--sash-line", "transparent"))
	decls.setImp("--popover", hostVal("--popover", s.Popover))
	decls.setImp("--popover-foreground", hostVal("--popover-foreground", ink.Foreground))
	decls.setImp("--primary", hostVal("--primary", br.Primary))
	decls.setImp("--primary-foreground", hostVal("--primary-foreground", br.PrimaryForeground))
	decls.setImp("--secondary", hostVal("--secondary", s.Secondary))
	decls.setImp("--muted", hostVal("--muted", s.Muted))
	decls.setImp("--glass", hostVal("--glass", s.Popover))
	decls.setImp("--glass-border", hostVal("--glass-border", menuBorder))
	decls.setImp("--glass-highlight", hostVal("--glass-highlight", glassHighlight))
	decls.setImp("--scrim", hostVal("--scrim", scrim))
	decls.setImp("--onyx-frame", hostVal("--onyx-frame", s.Shell))
	decls.setImp("--onyx-well", hostVal("--onyx-well", codeBlockBg))
	decls.setImp("--onyx-raised", hostVal("--onyx-raised", s.Card))
	decls.setImp("--onyx-selected", hostVal("--onyx-selected", s.SidebarSecondary))
	decls.setImp("--onyx-key", hostVal("--onyx-key", s.Secondary))
	decls.setImp("--home-glow", hostVal("--home-glow", "transparent"))
	decls.setImp("--code-foreground", hostVal("--code-foreground", codeFg))
	decls.setImp("--editor-selection-background", hostVal("--editor-selection-background", selection))
	decls.setImp("--editor-comment-selection-background", hostVal("--editor-comment-selection-background", commentSelection))
	decls.setImp("--error", hostVal("--error", errCol))
	decls.setImp("--warning", hostVal("--warning", warnCol))
	decls.setImp("--link", hostVal("--link", link))
	decls.setImp("--success", hostVal("--success", okCol))

	// AgyTheme semantic & surface tokens (active consumers only).
	decls.set("--ag-accent", br.Accent)
	decls.set("--ag-accent-border", fmt.Sprintf("color-mix(in srgb, %s 44%%, transparent)", br.Accent))
	decls.set("--ag-icon-accent", iconAccent)
	decls.set("--ag-hairline", hairline)
	decls.set("--ag-hairline-strong", hairlineStrong)
	decls.set("--ag-heading-fg", headingFg)
	decls.set("--ag-prose-fg", ink.Secondary)
	decls.set("--ag-strong-fg", strongFg)
	decls.set("--ag-link-hover", linkHover)
	decls.set("--ag-link-underline", fmt.Sprintf("color-mix(in srgb, %s 42%%, transparent)", link))

	decls.set("--ag-composer-outer-border", "transparent")
	decls.set("--ag-composer-focus-border", focusBorder)
	decls.set("--ag-composer-top-bg", composerTopBg)
	decls.set("--ag-composer-card-bg", composerBg)
	decls.set("--ag-composer-card-shadow", composerShadow)
	decls.set("--ag-composer-card-focus-shadow", composerFocusShadow)
	composerCtrlHoverBg := s.Muted
	if isDark {
		composerCtrlHoverBg = s.Secondary
	}
	decls.set("--ag-composer-ctrl-fg", ink.Secondary)
	decls.set("--ag-composer-ctrl-hover-bg", composerCtrlHoverBg)
	decls.set("--ag-composer-ctrl-hover-fg", ink.Foreground)

	decls.set("--ag-send-btn-bg", br.Primary)
	decls.set("--ag-send-btn-bg-solid", br.Primary)
	decls.set("--ag-send-btn-fg", br.PrimaryForeground)
	decls.set("--ag-send-btn-hover-bg", sendHoverBg)
	decls.set("--ag-send-btn-border", "transparent")
	decls.set("--ag-send-btn-shadow", sendShadow)
	decls.set("--ag-send-btn-hover-shadow", sendHoverShadow)
	decls.set("--ag-send-btn-active-shadow", sendActiveShadow)
	decls.set("--ag-cancel-btn-bg", s.Secondary)
	decls.set("--ag-cancel-btn-hover-bg", secondaryHover)
	decls.set("--ag-cancel-btn-fg", ink.Secondary)
	decls.set("--ag-cancel-btn-hover-fg", ink.Foreground)

	decls.set("--ag-sidebar-selected-fg", ink.Foreground)
	decls.set("--ag-sidebar-selected-bg", s.SidebarSecondary)
	decls.set("--ag-sidebar-hover-bg", s.SidebarMuted)
	decls.set("--ag-subbtn-bg", s.Secondary)
	decls.set("--ag-subbtn-hover-bg", secondaryHover)

	menuHoverBg := s.Card
	if isDark {
		menuHoverBg = s.Secondary
	}
	decls.setImp("--ag-menu-bg", hostVal("--ag-menu-bg", s.Popover))
	decls.set("--ag-menu-border", menuBorder)
	decls.set("--ag-menu-shadow", menuShadow)
	decls.set("--ag-menu-hover-bg", menuHoverBg)
	decls.set("--ag-menu-item-fg", ink.Foreground)

	decls.set("--ag-heading-rule", hairline)
	decls.set("--ag-inline-code-bg", inlineCodeBg)
	decls.set("--ag-inline-code-fg", inlineCodeFg)
	decls.set("--ag-codeblock-bg", codeBlockBg)
	decls.set("--ag-pre-shadow", "none")
	decls.set("--ag-blockquote-bg", blockquoteBg)
	decls.set("--ag-quote-fg", ink.Secondary)
	decls.set("--ag-hr-line", hairline)
	decls.set("--ag-table-head-bg", tableHeadBg)
	decls.set("--ag-table-border", hairline)
	decls.set("--ag-table-rule-strong", hairlineStrong)
	decls.set("--ag-table-row-hover", fmt.Sprintf("color-mix(in srgb, %s 3.5%%, transparent)", ink.Foreground))
	decls.set("--ag-user-bubble-bg", userBubbleBg)
	decls.set("--ag-scrollbar-thumb", fmt.Sprintf("color-mix(in srgb, %s 16%%, transparent)", ink.Foreground))
	decls.set("--ag-scrollbar-thumb-hover", fmt.Sprintf("color-mix(in srgb, %s 44%%, transparent)", br.Accent))

	// Studio tokens (wired in core/studio/studio.css).
	decls.set("--ag-studio-bg", s.Background)
	decls.set("--ag-studio-surface", s.Card)
	decls.set("--ag-studio-card", s.Card)
	decls.set("--ag-studio-border", border)
	decls.set("--ag-studio-border-strong", hairlineStrong)
	decls.set("--ag-studio-hairline", hairline)
	decls.set("--ag-studio-ink", ink.Foreground)
	decls.set("--ag-studio-fg", ink.Foreground)
	decls.set("--ag-studio-muted", ink.Muted)
	decls.set("--ag-studio-ink-muted", ink.Muted)
	decls.set("--ag-studio-accent", br.Accent)
	decls.set("--ag-studio-accent-fg", br.AccentForeground)
	decls.set("--ag-studio-accent-soft", accentSoft)

	// Telemetry theme bridge, dock, tooltip, and series tokens.
	telDecls := newCSSDeclList(56)
	telDecls.set("--ag-theme-c-cache", telCache)
	telDecls.set("--ag-theme-c-fresh", telFresh)
	telDecls.set("--ag-theme-c-think", telThink)
	telDecls.set("--ag-theme-c-resp", telResp)
	telDecls.set("--ag-theme-c-mcp", telMCP)
	telDecls.set("--ag-theme-c-wait", telWait)
	telDecls.set("--ag-theme-c-cp", telCP)
	telDecls.set("--ag-theme-c-curve", telCurve)
	telDecls.set("--ag-dk-bg", s.Shell)
	telDecls.set("--ag-dk-surface-deep", s.Shell)
	telDecls.set("--ag-dk-seg-track", s.Shell)
	telDecls.set("--ag-dk-card-bg", s.Background)
	telDecls.set("--ag-dk-row-hover-bg", s.Card)
	telDecls.set("--ag-dk-row-active-bg", s.Secondary)
	telDecls.set("--ag-dk-frow-bg", s.Card)
	telDecls.set("--ag-dk-frow-active-bg", dkCardHover)
	telDecls.set("--ag-dk-pill-tray-bg", s.Shell)
	telDecls.set("--ag-dk-pill-hover-bg", s.Card)
	telDecls.set("--ag-dk-pill-active-bg", dkCardHover)
	telDecls.set("--ag-dk-pill-active-shadow", pillActiveShadow)
	telDecls.set("--ag-tt-bg", s.Popover)
	telDecls.set("--ag-tt-border", menuBorder)
	telDecls.set("--ag-tt-border-strong", hairlineStrong)
	telDecls.set("--ag-tt-shadow", menuShadow)
	telDecls.set("--ag-tt-pill-shadow", pillActiveShadow)
	telDecls.set("--ag-tt-surface", s.Card)
	telDecls.set("--ag-tt-surface-hover", s.Secondary)
	telDecls.set("--ag-tt-surface-active", s.Secondary)
	telDecls.set("--ag-tt-hairline", hairline)
	telDecls.set("--ag-tt-ink", ink.Foreground)
	telDecls.set("--ag-tt-ink-2", ink.Secondary)
	telDecls.set("--ag-tt-ink-3", ink.Muted)
	telDecls.set("--ag-tt-ink-4", ink.Placeholder)
	telDecls.set("--ag-tt-track", s.Shell)
	telDecls.set("--ag-tt-accent", br.Accent)
	telDecls.set("--ag-tt-accent-bg", accentSoft)
	telDecls.set("--ag-c-cache", telCache)
	telDecls.set("--ag-c-good", telCache)
	telDecls.set("--ag-c-fresh", telFresh)
	telDecls.set("--ag-c-think", telThink)
	telDecls.set("--ag-c-resp", telResp)
	telDecls.set("--ag-c-mcp", telMCP)
	telDecls.set("--ag-c-wait", telWait)
	telDecls.set("--ag-c-cp", telCP)
	telDecls.set("--ag-c-curve", telCurve)
	telDecls.set("--ag-c-warn", warnCol)
	telDecls.set("--ag-c-warn-bg", fmt.Sprintf("color-mix(in srgb, %s 14%%, transparent)", warnCol))
	telDecls.set("--ag-c-crit", errCol)
	telDecls.set("--ag-c-crit-bg", fmt.Sprintf("color-mix(in srgb, %s 14%%, transparent)", errCol))

	for _, k := range telDecls.order {
		decls.setLine(k, telDecls.lines[k])
	}

	// Deterministic sorted theme-specific extra variables, deduplicated in-place.
	if len(m.Extra) > 0 {
		keys := make([]string, 0, len(m.Extra))
		for k := range m.Extra {
			if hostImportantKeys[k] {
				continue
			}
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			decls.set(k, m.Extra[k])
		}
	}

	var blocks []string
	blocks = append(blocks, fmt.Sprintf("%s {\n%s\n}", modeSelectors(themeID, mode), decls.join()))

	// Mirror telemetry tokens onto telemetry element scopes so they override 30-telemetry.css element-level defaults.
	telBlock := telDecls.clone(len(m.Extra) + 2)
	telBlock.set("--ag-dk-bar-radius", barRad)
	telBlock.set("--ag-dk-pill-radius", pillRad)
	if len(m.Extra) > 0 {
		var telExtraKeys []string
		for k := range m.Extra {
			if strings.HasPrefix(k, "--ag-dk-") || strings.HasPrefix(k, "--ag-tt-") ||
				strings.HasPrefix(k, "--ag-c-") || strings.HasPrefix(k, "--ag-theme-c-") ||
				strings.HasPrefix(k, "--ag-bar-") {
				telExtraKeys = append(telExtraKeys, k)
			}
		}
		sort.Strings(telExtraKeys)
		for _, k := range telExtraKeys {
			telBlock.set(k, m.Extra[k])
		}
	}
	blocks = append(blocks, fmt.Sprintf("%s {\n%s\n}", telemetryScopeSelectors(themeID, mode), telBlock.join()))

	// Optional scene-art veil tokens.
	var veilDecls []string
	if v := strings.TrimSpace(m.Veil.Shell); v != "" {
		veilDecls = append(veilDecls, fmt.Sprintf("  --ag-art-veil-shell: %s;", v))
	}
	if v := strings.TrimSpace(m.Veil.ShellEnd); v != "" {
		veilDecls = append(veilDecls, fmt.Sprintf("  --ag-art-veil-shell-end: %s;", v))
	}
	if len(veilDecls) > 0 {
		blocks = append(blocks, fmt.Sprintf("%s {\n%s\n}", veilSelectors(themeID, mode), strings.Join(veilDecls, "\n")))
	}

	// Explicit color-scheme for plugin frames (Studio / Telemetry pane / Swarm iframe).
	if isDark {
		blocks = append(blocks, fmt.Sprintf(
			"html[data-ag-theme=\"%s\"][data-ag-page-type=\"plugin\"][data-ag-theme-mode=\"dark\"],\nhtml[data-ag-theme=\"%s\"][data-ag-page-type=\"plugin\"][data-ag-theme-mode=\"dark\"] body {\n  color-scheme: dark;\n}",
			themeID, themeID,
		))
	} else {
		blocks = append(blocks, fmt.Sprintf(
			"html[data-ag-theme=\"%s\"][data-ag-page-type=\"plugin\"]:not([data-ag-theme-mode=\"dark\"]),\nhtml[data-ag-theme=\"%s\"][data-ag-page-type=\"plugin\"]:not([data-ag-theme-mode=\"dark\"]) body {\n  color-scheme: light;\n}",
			themeID, themeID,
		))
	}

	return strings.Join(blocks, "\n\n")
}
