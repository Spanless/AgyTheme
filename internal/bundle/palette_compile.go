package bundle

import (
	"fmt"
	"sort"
	"strings"
)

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
	if v := strings.TrimSpace(p.Radius.Menu); v != "" {
		decls = append(decls, fmt.Sprintf("  --ag-radius-menu: %s;", v))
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
	if v := strings.TrimSpace(p.Radius.StudioGallery); v != "" {
		decls = append(decls, fmt.Sprintf("  --ag-studio-radius-gallery: %s;", v))
	}
	if v := strings.TrimSpace(p.Radius.StudioSeg); v != "" {
		decls = append(decls, fmt.Sprintf("  --ag-studio-radius-seg: %s;", v))
	}
	if v := strings.TrimSpace(p.Radius.StudioPill); v != "" {
		decls = append(decls, fmt.Sprintf("  --ag-studio-radius-pill: %s;", v))
	}
	ds := p.DockStyle
	addSharedVar := func(k, v string) {
		if s := strings.TrimSpace(v); s != "" {
			decls = append(decls, fmt.Sprintf("  %s: %s;", k, s))
		}
	}
	addSharedVar("--ag-dk-title-font", ds.TitleFont)
	addSharedVar("--ag-dk-title-size", ds.TitleSize)
	addSharedVar("--ag-dk-title-weight", ds.TitleWeight)
	addSharedVar("--ag-dk-title-tracking", ds.TitleTracking)
	addSharedVar("--ag-dk-title-transform", ds.TitleTransform)
	addSharedVar("--ag-dk-title-color", ds.TitleColor)
	if strings.TrimSpace(ds.TitleDotSize) != "" {
		decls = append(decls, "  --ag-dk-title-dot-display: inline-block;")
		addSharedVar("--ag-dk-title-dot-size", ds.TitleDotSize)
	}
	addSharedVar("--ag-dk-title-dot-radius", ds.TitleDotRadius)
	addSharedVar("--ag-dk-title-dot-color", ds.TitleDotColor)
	addSharedVar("--ag-dk-title-dot-opacity", ds.TitleDotOpacity)
	addSharedVar("--ag-dk-num-weight", ds.NumWeight)
	addSharedVar("--ag-dk-cpct-size", ds.CpctSize)
	addSharedVar("--ag-dk-cpct-tracking", ds.CpctTracking)
	addSharedVar("--ag-dk-dtot-tracking", ds.DtotTracking)
	addSharedVar("--ag-dk-bar-h", ds.BarHeight)
	addSharedVar("--ag-dk-bar-radius-custom", ds.BarRadius)
	addSharedVar("--ag-dk-bar-seg-radius", ds.BarSegRadius)
	addSharedVar("--ag-dk-bar-cap-radius", ds.BarCapRadius)
	addSharedVar("--ag-dk-tlbar-radius", ds.TlbarRadius)
	addSharedVar("--ag-dk-tlthumb-color", ds.TlthumbColor)
	addSharedVar("--ag-dk-tlthumb-opacity", ds.TlthumbOpacity)
	addSharedVar("--ag-dk-dot-radius", ds.LegendRadius)
	addSharedVar("--ag-dk-fdot-size", ds.FdotSize)
	addSharedVar("--ag-dk-hc-dot-radius", ds.HcDotRadius)
	addSharedVar("--ag-dk-pills-radius", ds.PillsRadius)
	addSharedVar("--ag-dk-pill-btn-radius", ds.PillBtnRadius)
	addSharedVar("--ag-dk-pill-active-weight", ds.PillActiveWeight)
	addSharedVar("--ag-dk-badge-radius", ds.BadgeRadius)
	addSharedVar("--ag-dk-row-radius", ds.RowRadius)
	addSharedVar("--ag-dk-curve-w", ds.CurveWidth)
	addSharedVar("--ag-dk-curve-opacity", ds.CurveOpacity)
	addSharedVar("--ag-dk-curve-fill-opacity", ds.CurveFillOpacity)
	addSharedVar("--ag-dk-hover-border", ds.HoverBorder)
	addSharedVar("--ag-dk-hover-radius", ds.HoverRadius)
	addSharedVar("--ag-dk-hover-title-font", ds.HoverTitleFont)
	addSharedVar("--ag-dk-hover-title-tracking", ds.HoverTitleTracking)
	addSharedVar("--ag-dk-wf-radius", ds.WfRadius)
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
	decls.set("--ag-solid-secondary", s.Secondary)
	decls.set("--ag-solid-muted", s.Muted)
	decls.set("--ag-accent", br.Accent)
	decls.set("--ag-accent-border", fmt.Sprintf("color-mix(in srgb, %s 44%%, transparent)", br.Accent))
	decls.set("--ag-icon-accent", iconAccent)
	decls.set("--ag-hairline", hairline)
	decls.set("--ag-hairline-strong", hairlineStrong)
	decls.set("--ag-heading-fg", headingFg)
	decls.set("--ag-prose-fg", ink.Secondary)
	decls.set("--ag-strong-fg", strongFg)
	decls.set("--ag-link-hover", linkHover)
	decls.set("--ag-link-underline", pickStr(m.Markdown.LinkUnderline, fmt.Sprintf("color-mix(in srgb, %s 42%%, transparent)", link)))
	setOpt := func(k, v string) {
		if s := strings.TrimSpace(v); s != "" {
			decls.set(k, s)
		}
	}
	setOpt("--ag-md-line-height", m.Markdown.LineHeight)
	setOpt("--ag-md-tracking", m.Markdown.Tracking)
	setOpt("--ag-md-h-font", m.Markdown.HeadingFont)
	setOpt("--ag-md-h1-tracking", m.Markdown.H1Tracking)
	setOpt("--ag-md-h2-tracking", m.Markdown.H2Tracking)
	setOpt("--ag-md-h3-tracking", m.Markdown.H3Tracking)
	setOpt("--ag-md-link-offset", m.Markdown.LinkOffset)
	setOpt("--ag-md-marker", m.Markdown.MarkerColor)
	setOpt("--ag-md-quote-radius", m.Markdown.QuoteRadius)
	setOpt("--ag-md-quote-padding", m.Markdown.QuotePadding)
	setOpt("--ag-md-pre-radius", m.Markdown.PreRadius)
	setOpt("--ag-md-code-radius", m.Markdown.CodeRadius)
	setOpt("--ag-md-table-radius", m.Markdown.TableRadius)
	setOpt("--ag-greeting-font", m.Markdown.GreetingFont)
	setOpt("--ag-greeting-weight", m.Markdown.GreetingWeight)
	setOpt("--ag-greeting-tracking", m.Markdown.GreetingTracking)
	setOpt("--ag-greeting-line-height", m.Markdown.GreetingLineHeight)
	setOpt("--ag-greeting-shadow", m.Markdown.GreetingShadow)

	composerOuterBorder := "transparent"
	composerFocusBorder := focusBorder
	if strings.TrimSpace(p.Traits.BorderStyle) == "borderless" {
		composerFocusBorder = "transparent"
	}
	decls.set("--ag-composer-outer-border", composerOuterBorder)
	decls.set("--ag-composer-focus-border", composerFocusBorder)
	decls.set("--ag-composer-top-bg", composerTopBg)
	decls.set("--ag-composer-card-bg", composerBg)
	decls.set("--ag-composer-card-shadow", composerShadow)
	decls.set("--ag-composer-card-focus-shadow", composerFocusShadow)
	composerCtrlHoverBg := s.Muted
	if isDark {
		composerCtrlHoverBg = s.Secondary
	}
	composerCtrlHoverBg = pickStr(s.ComposerCtrlHover, composerCtrlHoverBg)
	decls.set("--ag-composer-ctrl-fg", ink.Secondary)
	decls.set("--ag-composer-ctrl-hover-bg", composerCtrlHoverBg)
	decls.set("--ag-composer-ctrl-hover-fg", ink.Foreground)

	ctrl := m.Controls
	sendBg := pickStr(ctrl.SendBg, br.Primary)
	sendBgImg := strings.TrimSpace(ctrl.SendBgImage)
	if sendBgImg == "" && strings.Contains(strings.ToLower(sendBg), "gradient(") {
		sendBgImg = sendBg
	}
	sendHoverBgVal := pickStr(ctrl.SendHoverBg, sendHoverBg)
	sendHoverBgImg := strings.TrimSpace(ctrl.SendHoverBgImage)
	sendHoverSolid := sendHoverBgVal
	if strings.Contains(strings.ToLower(sendHoverBgVal), "gradient(") {
		if sendHoverBgImg == "" {
			sendHoverBgImg = sendHoverBgVal
		}
		sendHoverSolid = pickStr(ctrl.SendBgSolid, br.Primary)
	}
	decls.set("--ag-send-btn-bg", sendBg)
	decls.set("--ag-send-btn-bg-solid", pickStr(ctrl.SendBgSolid, br.Primary))
	setOpt("--ag-send-btn-bg-image", sendBgImg)
	decls.set("--ag-send-btn-fg", pickStr(ctrl.SendFg, br.PrimaryForeground))
	decls.set("--ag-send-btn-hover-bg", sendHoverSolid)
	setOpt("--ag-send-btn-hover-bg-image", sendHoverBgImg)
	setOpt("--ag-send-btn-active-bg-image", ctrl.SendActiveBgImage)
	setOpt("--ag-send-btn-hover-transform", ctrl.SendHoverTransform)
	setOpt("--ag-send-btn-active-transform", ctrl.SendActiveTransform)
	setOpt("--ag-send-btn-disabled-bg", ctrl.SendDisabledBg)
	setOpt("--ag-send-btn-disabled-fg", ctrl.SendDisabledFg)
	setOpt("--ag-voice-pill-radius", ctrl.VoicePillRadius)
	setOpt("--ag-voice-pill-shadow", ctrl.VoicePillShadow)
	decls.set("--ag-send-btn-border", "transparent")
	decls.set("--ag-send-btn-shadow", sendShadow)
	decls.set("--ag-send-btn-hover-shadow", sendHoverShadow)
	decls.set("--ag-send-btn-active-shadow", sendActiveShadow)
	decls.set("--ag-cancel-btn-bg", pickStr(ctrl.CancelBg, s.Secondary))
	decls.set("--ag-cancel-btn-hover-bg", pickStr(ctrl.CancelHoverBg, secondaryHover))
	decls.set("--ag-cancel-btn-fg", pickStr(ctrl.CancelFg, ink.Secondary))
	decls.set("--ag-cancel-btn-hover-fg", pickStr(ctrl.CancelHoverFg, ink.Foreground))
	setOpt("--ag-cancel-btn-radius", ctrl.CancelRadius)
	setOpt("--ag-cancel-btn-active-transform", ctrl.CancelActiveTransform)
	setOpt("--ag-scrollbar-size", ctrl.ScrollbarSize)
	setOpt("--ag-scrollbar-radius", ctrl.ScrollbarRadius)
	setOpt("--ag-menu-backdrop", ctrl.MenuBackdrop)
	setOpt("--ag-menu-check-color", ctrl.MenuCheckColor)

	decls.set("--ag-sidebar-selected-fg", ink.Foreground)
	decls.set("--ag-sidebar-selected-bg", pickStr(s.SidebarSelected, s.SidebarSecondary))
	decls.set("--ag-sidebar-hover-bg", pickStr(s.SidebarHover, s.SidebarMuted))
	decls.set("--ag-subbtn-bg", s.Secondary)
	decls.set("--ag-subbtn-hover-bg", secondaryHover)

	menuHoverBg := s.Card
	if isDark {
		menuHoverBg = s.Secondary
	}
	menuHoverBg = pickStr(s.MenuHover, menuHoverBg)
	decls.setImp("--ag-menu-bg", hostVal("--ag-menu-bg", pickStr(s.MenuBg, s.Popover)))
	decls.set("--ag-menu-border", menuBorder)
	decls.set("--ag-menu-shadow", menuShadow)
	decls.set("--ag-menu-hover-bg", menuHoverBg)
	decls.set("--ag-menu-item-fg", ink.Foreground)

	decls.set("--ag-heading-rule", pickStr(m.Markdown.HeadingRule, hairline))
	decls.set("--ag-inline-code-bg", inlineCodeBg)
	decls.set("--ag-inline-code-fg", inlineCodeFg)
	decls.set("--ag-codeblock-bg", codeBlockBg)
	decls.set("--ag-pre-shadow", pickStr(m.Markdown.PreShadow, "none"))
	decls.set("--ag-blockquote-bg", blockquoteBg)
	decls.set("--ag-quote-fg", ink.Secondary)
	decls.set("--ag-hr-line", pickStr(m.Markdown.HrLine, hairline))
	if v := strings.TrimSpace(m.Markdown.HrBg); v != "" {
		decls.set("--ag-hr-bg", v)
	}
	decls.set("--ag-table-head-bg", tableHeadBg)
	decls.set("--ag-table-border", hairline)
	decls.set("--ag-table-rule-strong", pickStr(m.Markdown.TableRuleStrong, hairlineStrong))
	if v := strings.TrimSpace(m.Markdown.TableStripe); v != "" {
		decls.set("--ag-table-stripe", v)
	}
	decls.set("--ag-table-row-hover", pickStr(m.Markdown.TableRowHover, fmt.Sprintf("color-mix(in srgb, %s 3.5%%, transparent)", ink.Foreground)))
	decls.set("--ag-user-bubble-bg", userBubbleBg)
	decls.set("--ag-scrollbar-thumb", pickStr(ctrl.ScrollbarThumb, fmt.Sprintf("color-mix(in srgb, %s 16%%, transparent)", ink.Foreground)))
	decls.set("--ag-scrollbar-thumb-hover", pickStr(ctrl.ScrollbarHover, fmt.Sprintf("color-mix(in srgb, %s 44%%, transparent)", br.Accent)))
	if v := strings.TrimSpace(ctrl.ScrollbarActive); v != "" {
		decls.set("--ag-scrollbar-thumb-active", v)
	}

	// Scene-art chrome tokens (consumed by 20-scene-art.css).
	ac := m.ArtChrome
	if v := strings.TrimSpace(ac.ChromeSecondary); v != "" {
		decls.set("--ag-art-chrome-secondary", v)
	}
	if v := strings.TrimSpace(ac.ChromeMuted); v != "" {
		decls.set("--ag-art-chrome-muted", v)
	}
	if v := strings.TrimSpace(ac.SbHover); v != "" {
		decls.set("--ag-art-sb-hover", v)
	}
	if v := strings.TrimSpace(ac.SbSelected); v != "" {
		decls.set("--ag-art-sb-selected", v)
	}
	if v := strings.TrimSpace(ac.SbRaised); v != "" {
		decls.set("--ag-art-sb-raised", v)
	}
	if v := strings.TrimSpace(ac.SbRaisedHover); v != "" {
		decls.set("--ag-art-sb-raised-hover", v)
	}
	if v := strings.TrimSpace(ac.SbFade); v != "" {
		decls.set("--ag-art-sb-fade", v)
	}
	if v := strings.TrimSpace(ac.SbFadeSelected); v != "" {
		decls.set("--ag-art-sb-fade-selected", v)
	}
	if v := strings.TrimSpace(ac.SbStuck); v != "" {
		decls.set("--ag-art-sb-stuck", v)
	}

	// Composer decorative crest slot tokens.
	if v := strings.TrimSpace(m.Crest.Bg); v != "" {
		decls.set("--ag-composer-crest-bg", v)
	}
	if v := strings.TrimSpace(m.Crest.Image); v != "" {
		decls.set("--ag-composer-crest-image", v)
	}

	// Studio tokens (wired in core/studio/*.css).
	st := m.Studio
	decls.set("--ag-studio-bg", s.Background)
	decls.set("--ag-studio-surface", pickStr(st.Surface, s.Card))
	decls.set("--ag-studio-card", pickStr(st.Surface, s.Card))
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
	if v := strings.TrimSpace(st.Elevated); v != "" {
		decls.set("--ag-studio-elevated", v)
	}
	if v := strings.TrimSpace(st.ElevatedHover); v != "" {
		decls.set("--ag-studio-elevated-hover", v)
	}
	if v := strings.TrimSpace(st.Recessed); v != "" {
		decls.set("--ag-studio-recessed", v)
	}
	if v := strings.TrimSpace(st.SegTrack); v != "" {
		decls.set("--ag-studio-seg-track", v)
	}
	if v := strings.TrimSpace(st.PillBg); v != "" {
		decls.set("--ag-studio-pill-bg", v)
	}
	if v := strings.TrimSpace(st.PillShadow); v != "" {
		decls.set("--ag-studio-pill-shadow", v)
	}
	if v := strings.TrimSpace(st.Hover); v != "" {
		decls.set("--ag-studio-hover", v)
	}
	if v := strings.TrimSpace(st.HoverBlock); v != "" {
		decls.set("--ag-studio-hover-block", v)
	}
	if v := strings.TrimSpace(st.Track); v != "" {
		decls.set("--ag-studio-track", v)
	}
	if v := strings.TrimSpace(st.BtnBg); v != "" {
		decls.set("--ag-studio-btn-bg", v)
	}
	if v := strings.TrimSpace(st.BtnHoverBg); v != "" {
		decls.set("--ag-studio-btn-hover-bg", v)
	}
	if v := strings.TrimSpace(st.GroupShadow); v != "" {
		decls.set("--ag-studio-group-shadow", v)
	}
	if v := strings.TrimSpace(st.CardBg); v != "" {
		decls.set("--ag-studio-card-bg", v)
	}
	if v := strings.TrimSpace(st.CardActiveBody); v != "" {
		decls.set("--ag-studio-card-active-body", v)
	}
	if v := strings.TrimSpace(st.CardShadow); v != "" {
		decls.set("--ag-studio-card-shadow", v)
	}
	if v := strings.TrimSpace(st.CardHoverShadow); v != "" {
		decls.set("--ag-studio-card-hover-shadow", v)
	}
	if v := strings.TrimSpace(st.CardActiveShadow); v != "" {
		decls.set("--ag-studio-card-active-shadow", v)
	}

	// Telemetry theme bridge, dock, tooltip, and series tokens.
	dk := m.Dock
	telDecls := newCSSDeclList(64)
	telDecls.set("--ag-theme-c-cache", telCache)
	telDecls.set("--ag-theme-c-fresh", telFresh)
	telDecls.set("--ag-theme-c-think", telThink)
	telDecls.set("--ag-theme-c-resp", telResp)
	telDecls.set("--ag-theme-c-mcp", telMCP)
	telDecls.set("--ag-theme-c-wait", telWait)
	telDecls.set("--ag-theme-c-cp", telCP)
	telDecls.set("--ag-theme-c-curve", telCurve)
	telDecls.set("--ag-dk-bg", pickStr(dk.Bg, s.Shell))
	telDecls.set("--ag-dk-surface-deep", pickStr(dk.SurfaceDeep, dk.SegTrack, s.Shell))
	if v := strings.TrimSpace(dk.SurfaceDeep); v != "" {
		telDecls.set("--ag-dk-csub-bg", v)
	}
	telDecls.set("--ag-dk-seg-track", pickStr(dk.SegTrack, s.Shell))
	telDecls.set("--ag-dk-track-bg", pickStr(dk.TrackBg, dk.TtTrack, dk.SegTrack, s.Shell))
	telDecls.set("--ag-dk-card-bg", pickStr(dk.CardBg, s.Background))
	telDecls.set("--ag-dk-row-hover-bg", pickStr(dk.RowHoverBg, dk.TtSurfaceHover, s.Card))
	telDecls.set("--ag-dk-row-active-bg", pickStr(dk.RowActiveBg, dk.TtSurfaceActive, s.Secondary))
	telDecls.set("--ag-dk-frow-bg", pickStr(dk.FrowBg, dk.SurfaceDeep, dk.TtSurface, s.Card))
	telDecls.set("--ag-dk-frow-active-bg", pickStr(dk.FrowActiveBg, dk.TtSurfaceActive, dkCardHover))
	telDecls.set("--ag-dk-pill-tray-bg", pickStr(dk.SegTrack, s.Shell))
	telDecls.set("--ag-dk-pill-hover-bg", pickStr(dk.PillHoverBg, dk.TtSurfaceHover, s.Card))
	telDecls.set("--ag-dk-pill-active-bg", pickStr(dk.PillActiveBg, dkCardHover))
	if v := strings.TrimSpace(dk.PillActiveFg); v != "" {
		telDecls.set("--ag-dk-pill-active-fg", v)
	}
	telDecls.set("--ag-dk-pill-active-shadow", pickStr(dk.PillActiveShadow, pillActiveShadow))
	telDecls.set("--ag-tt-bg", pickStr(dk.TtBg, s.Popover))
	telDecls.set("--ag-tt-border", menuBorder)
	telDecls.set("--ag-tt-border-strong", hairlineStrong)
	telDecls.set("--ag-tt-shadow", menuShadow)
	telDecls.set("--ag-tt-pill-shadow", pillActiveShadow)
	telDecls.set("--ag-tt-surface", pickStr(dk.TtSurface, s.Card))
	telDecls.set("--ag-tt-surface-hover", pickStr(dk.TtSurfaceHover, s.Secondary))
	telDecls.set("--ag-tt-surface-active", pickStr(dk.TtSurfaceActive, dk.TtSurfaceHover, s.Secondary))
	telDecls.set("--ag-tt-hairline", hairline)
	telDecls.set("--ag-tt-ink", ink.Foreground)
	telDecls.set("--ag-tt-ink-2", ink.Secondary)
	telDecls.set("--ag-tt-ink-3", ink.Muted)
	telDecls.set("--ag-tt-ink-4", ink.Placeholder)
	telDecls.set("--ag-tt-track", pickStr(dk.TtTrack, dk.TrackBg, s.Shell))
	telDecls.set("--ag-tt-accent", br.Accent)
	telDecls.set("--ag-tt-accent-bg", accentSoft)
	telDecls.set("--ag-c-cache", telCache)
	telDecls.set("--ag-c-good", pickStr(tel.Good, telCache))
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
	if v := strings.TrimSpace(tel.Bars.Cache); v != "" {
		telDecls.set("--ag-bar-cache", v)
	}
	if v := strings.TrimSpace(tel.Bars.Fresh); v != "" {
		telDecls.set("--ag-bar-fresh", v)
	}
	if v := strings.TrimSpace(tel.Bars.Think); v != "" {
		telDecls.set("--ag-bar-think", v)
		telDecls.set("--ag-c-ctx-sys", telThink)
		telDecls.set("--ag-bar-ctx-sys", v)
	}
	if v := strings.TrimSpace(tel.Bars.Resp); v != "" {
		telDecls.set("--ag-bar-resp", v)
	}
	if v := strings.TrimSpace(tel.Bars.MCP); v != "" {
		telDecls.set("--ag-bar-mcp", v)
	}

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
