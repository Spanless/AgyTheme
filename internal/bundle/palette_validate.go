package bundle

import (
	"fmt"
	"math"
	"strconv"
	"strings"
)

func validateEnum(id, scope, field, val string, allowed ...string) error {
	v := strings.TrimSpace(val)
	if v == "" {
		return nil
	}
	for _, a := range allowed {
		if v == a {
			return nil
		}
	}
	return fmt.Errorf("theme %q (%s) %s must be one of [%s], got %q", id, scope, field, strings.Join(allowed, ", "), v)
}

func ValidatePalette(id string, p ThemePalette) error {
	if !isValidThemeID(id) {
		return fmt.Errorf("invalid theme id %q", id)
	}
	if p.Version != PaletteVersion {
		return fmt.Errorf("theme %q palette version must be %d, got %d", id, PaletteVersion, p.Version)
	}
	if err := validateEnum(id, "shared", "traits.borderStyle", p.Traits.BorderStyle, "hairline", "borderless"); err != nil {
		return err
	}
	ds := p.DockStyle
	sharedStrings := []struct {
		name string
		val  string
	}{
		{"typography.display", p.Typography.Display},
		{"typography.numFont", p.Typography.NumFont},
		{"radius.base", p.Radius.Base},
		{"radius.card", p.Radius.Card},
		{"radius.menu", p.Radius.Menu},
		{"radius.btn", p.Radius.Btn},
		{"radius.row", p.Radius.Row},
		{"radius.composer", p.Radius.Composer},
		{"radius.send", p.Radius.Send},
		{"radius.bar", p.Radius.Bar},
		{"radius.pill", p.Radius.Pill},
		{"radius.studioGallery", p.Radius.StudioGallery},
		{"radius.studioSeg", p.Radius.StudioSeg},
		{"radius.studioPill", p.Radius.StudioPill},
		{"dockStyle.titleFont", ds.TitleFont},
		{"dockStyle.titleSize", ds.TitleSize},
		{"dockStyle.titleWeight", ds.TitleWeight},
		{"dockStyle.titleTracking", ds.TitleTracking},
		{"dockStyle.titleTransform", ds.TitleTransform},
		{"dockStyle.titleColor", ds.TitleColor},
		{"dockStyle.titleDotSize", ds.TitleDotSize},
		{"dockStyle.titleDotRadius", ds.TitleDotRadius},
		{"dockStyle.titleDotColor", ds.TitleDotColor},
		{"dockStyle.titleDotOpacity", ds.TitleDotOpacity},
		{"dockStyle.numWeight", ds.NumWeight},
		{"dockStyle.cpctSize", ds.CpctSize},
		{"dockStyle.cpctTracking", ds.CpctTracking},
		{"dockStyle.dtotTracking", ds.DtotTracking},
		{"dockStyle.barHeight", ds.BarHeight},
		{"dockStyle.barRadius", ds.BarRadius},
		{"dockStyle.barSegRadius", ds.BarSegRadius},
		{"dockStyle.barCapRadius", ds.BarCapRadius},
		{"dockStyle.tlbarRadius", ds.TlbarRadius},
		{"dockStyle.tlthumbColor", ds.TlthumbColor},
		{"dockStyle.tlthumbOpacity", ds.TlthumbOpacity},
		{"dockStyle.legendRadius", ds.LegendRadius},
		{"dockStyle.fdotSize", ds.FdotSize},
		{"dockStyle.hcDotRadius", ds.HcDotRadius},
		{"dockStyle.pillsRadius", ds.PillsRadius},
		{"dockStyle.pillBtnRadius", ds.PillBtnRadius},
		{"dockStyle.pillActiveWeight", ds.PillActiveWeight},
		{"dockStyle.badgeRadius", ds.BadgeRadius},
		{"dockStyle.rowRadius", ds.RowRadius},
		{"dockStyle.curveWidth", ds.CurveWidth},
		{"dockStyle.curveOpacity", ds.CurveOpacity},
		{"dockStyle.curveFillOpacity", ds.CurveFillOpacity},
		{"dockStyle.hoverBorder", ds.HoverBorder},
		{"dockStyle.hoverRadius", ds.HoverRadius},
		{"dockStyle.hoverTitleFont", ds.HoverTitleFont},
		{"dockStyle.hoverTitleTracking", ds.HoverTitleTracking},
		{"dockStyle.wfRadius", ds.WfRadius},
	}
	for _, f := range sharedStrings {
		if err := validateCSSSyntax(id, "shared", f.name, f.val); err != nil {
			return err
		}
		if hasDisallowedExternalURL(f.val) {
			return fmt.Errorf("theme %q (shared) %s must not reference external http(s) URLs", id, f.name)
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

	if err := validateEnum(id, mode, "traits.surfaceMode", m.Traits.SurfaceMode, "opaque", "canvas-wash"); err != nil {
		return err
	}
	if err := validateEnum(id, mode, "traits.sceneChrome", m.Traits.SceneChrome, "veil", "feather", "frosted-feather"); err != nil {
		return err
	}
	if err := validateEnum(id, mode, "traits.sidebarActionStyle", m.Traits.SidebarActionStyle, "fade", "truncate"); err != nil {
		return err
	}

	freeFormFields := []struct {
		name string
		val  string
	}{
		{"surfaces.sidebarHover", m.Surfaces.SidebarHover},
		{"surfaces.sidebarSelected", m.Surfaces.SidebarSelected},
		{"surfaces.menuBg", m.Surfaces.MenuBg},
		{"surfaces.menuHover", m.Surfaces.MenuHover},
		{"surfaces.composer", m.Surfaces.Composer},
		{"surfaces.composerTop", m.Surfaces.ComposerTop},
		{"surfaces.composerCtrlHover", m.Surfaces.ComposerCtrlHover},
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
		{"controls.sendBg", m.Controls.SendBg},
		{"controls.sendBgSolid", m.Controls.SendBgSolid},
		{"controls.sendBgImage", m.Controls.SendBgImage},
		{"controls.sendFg", m.Controls.SendFg},
		{"controls.sendHoverBg", m.Controls.SendHoverBg},
		{"controls.sendHoverBgImage", m.Controls.SendHoverBgImage},
		{"controls.sendActiveBgImage", m.Controls.SendActiveBgImage},
		{"controls.sendHoverTransform", m.Controls.SendHoverTransform},
		{"controls.sendActiveTransform", m.Controls.SendActiveTransform},
		{"controls.sendDisabledBg", m.Controls.SendDisabledBg},
		{"controls.sendDisabledFg", m.Controls.SendDisabledFg},
		{"controls.voicePillRadius", m.Controls.VoicePillRadius},
		{"controls.voicePillShadow", m.Controls.VoicePillShadow},
		{"controls.cancelBg", m.Controls.CancelBg},
		{"controls.cancelFg", m.Controls.CancelFg},
		{"controls.cancelHoverBg", m.Controls.CancelHoverBg},
		{"controls.cancelHoverFg", m.Controls.CancelHoverFg},
		{"controls.cancelRadius", m.Controls.CancelRadius},
		{"controls.cancelActiveTransform", m.Controls.CancelActiveTransform},
		{"controls.scrollbarSize", m.Controls.ScrollbarSize},
		{"controls.scrollbarRadius", m.Controls.ScrollbarRadius},
		{"controls.scrollbarThumb", m.Controls.ScrollbarThumb},
		{"controls.scrollbarHover", m.Controls.ScrollbarHover},
		{"controls.scrollbarActive", m.Controls.ScrollbarActive},
		{"controls.menuBackdrop", m.Controls.MenuBackdrop},
		{"controls.menuCheckColor", m.Controls.MenuCheckColor},
		{"markdown.lineHeight", m.Markdown.LineHeight},
		{"markdown.tracking", m.Markdown.Tracking},
		{"markdown.headingFont", m.Markdown.HeadingFont},
		{"markdown.h1Tracking", m.Markdown.H1Tracking},
		{"markdown.h2Tracking", m.Markdown.H2Tracking},
		{"markdown.h3Tracking", m.Markdown.H3Tracking},
		{"markdown.headingRule", m.Markdown.HeadingRule},
		{"markdown.hrLine", m.Markdown.HrLine},
		{"markdown.hrBg", m.Markdown.HrBg},
		{"markdown.linkUnderline", m.Markdown.LinkUnderline},
		{"markdown.linkOffset", m.Markdown.LinkOffset},
		{"markdown.markerColor", m.Markdown.MarkerColor},
		{"markdown.quoteRadius", m.Markdown.QuoteRadius},
		{"markdown.quotePadding", m.Markdown.QuotePadding},
		{"markdown.preRadius", m.Markdown.PreRadius},
		{"markdown.codeRadius", m.Markdown.CodeRadius},
		{"markdown.tableRadius", m.Markdown.TableRadius},
		{"markdown.tableStripe", m.Markdown.TableStripe},
		{"markdown.tableRowHover", m.Markdown.TableRowHover},
		{"markdown.tableRuleStrong", m.Markdown.TableRuleStrong},
		{"markdown.preShadow", m.Markdown.PreShadow},
		{"markdown.greetingFont", m.Markdown.GreetingFont},
		{"markdown.greetingWeight", m.Markdown.GreetingWeight},
		{"markdown.greetingTracking", m.Markdown.GreetingTracking},
		{"markdown.greetingLineHeight", m.Markdown.GreetingLineHeight},
		{"markdown.greetingShadow", m.Markdown.GreetingShadow},
		{"telemetry.cache", m.Telemetry.Cache},
		{"telemetry.good", m.Telemetry.Good},
		{"telemetry.fresh", m.Telemetry.Fresh},
		{"telemetry.think", m.Telemetry.Think},
		{"telemetry.resp", m.Telemetry.Resp},
		{"telemetry.mcp", m.Telemetry.MCP},
		{"telemetry.wait", m.Telemetry.Wait},
		{"telemetry.cp", m.Telemetry.CP},
		{"telemetry.curve", m.Telemetry.Curve},
		{"telemetry.bars.cache", m.Telemetry.Bars.Cache},
		{"telemetry.bars.fresh", m.Telemetry.Bars.Fresh},
		{"telemetry.bars.think", m.Telemetry.Bars.Think},
		{"telemetry.bars.resp", m.Telemetry.Bars.Resp},
		{"telemetry.bars.mcp", m.Telemetry.Bars.MCP},
		{"dock.bg", m.Dock.Bg},
		{"dock.cardBg", m.Dock.CardBg},
		{"dock.surfaceDeep", m.Dock.SurfaceDeep},
		{"dock.segTrack", m.Dock.SegTrack},
		{"dock.trackBg", m.Dock.TrackBg},
		{"dock.rowHoverBg", m.Dock.RowHoverBg},
		{"dock.rowActiveBg", m.Dock.RowActiveBg},
		{"dock.frowBg", m.Dock.FrowBg},
		{"dock.frowActiveBg", m.Dock.FrowActiveBg},
		{"dock.pillHoverBg", m.Dock.PillHoverBg},
		{"dock.pillActiveBg", m.Dock.PillActiveBg},
		{"dock.pillActiveFg", m.Dock.PillActiveFg},
		{"dock.pillActiveShadow", m.Dock.PillActiveShadow},
		{"dock.ttBg", m.Dock.TtBg},
		{"dock.ttSurface", m.Dock.TtSurface},
		{"dock.ttSurfaceHover", m.Dock.TtSurfaceHover},
		{"dock.ttSurfaceActive", m.Dock.TtSurfaceActive},
		{"dock.ttTrack", m.Dock.TtTrack},
		{"veil.shell", m.Veil.Shell},
		{"veil.shellEnd", m.Veil.ShellEnd},
		{"veil.rail", m.Veil.Rail},
		{"artChrome.chromeSecondary", m.ArtChrome.ChromeSecondary},
		{"artChrome.chromeMuted", m.ArtChrome.ChromeMuted},
		{"artChrome.sbHover", m.ArtChrome.SbHover},
		{"artChrome.sbSelected", m.ArtChrome.SbSelected},
		{"artChrome.sbRaised", m.ArtChrome.SbRaised},
		{"artChrome.sbRaisedHover", m.ArtChrome.SbRaisedHover},
		{"artChrome.sbFade", m.ArtChrome.SbFade},
		{"artChrome.sbFadeSelected", m.ArtChrome.SbFadeSelected},
		{"artChrome.sbStuck", m.ArtChrome.SbStuck},
		{"artChrome.veilGradient", m.ArtChrome.VeilGradient},
		{"canvasWash.main", m.CanvasWash.Main},
		{"canvasWash.side", m.CanvasWash.Side},
		{"canvasWash.sticky", m.CanvasWash.Sticky},
		{"canvasWash.stickyHover", m.CanvasWash.StickyHover},
		{"canvasWash.stickyStuck", m.CanvasWash.StickyStuck},
		{"canvasWash.card", m.CanvasWash.Card},
		{"canvasWash.cardHover", m.CanvasWash.CardHover},
		{"canvasWash.cardSubtle", m.CanvasWash.CardSubtle},
		{"canvasWash.cardReview", m.CanvasWash.CardReview},
		{"canvasWash.cardReviewHover", m.CanvasWash.CardReviewHover},
		{"canvasWash.cardPlan", m.CanvasWash.CardPlan},
		{"canvasWash.sideScrim", m.CanvasWash.SideScrim},
		{"crest.bg", m.Crest.Bg},
		{"crest.image", m.Crest.Image},
		{"studio.appBg", m.Studio.AppBg},
		{"studio.topbarBg", m.Studio.TopbarBg},
		{"studio.surface", m.Studio.Surface},
		{"studio.elevated", m.Studio.Elevated},
		{"studio.elevatedHover", m.Studio.ElevatedHover},
		{"studio.recessed", m.Studio.Recessed},
		{"studio.segTrack", m.Studio.SegTrack},
		{"studio.pillBg", m.Studio.PillBg},
		{"studio.pillShadow", m.Studio.PillShadow},
		{"studio.hover", m.Studio.Hover},
		{"studio.hoverBlock", m.Studio.HoverBlock},
		{"studio.track", m.Studio.Track},
		{"studio.btnBg", m.Studio.BtnBg},
		{"studio.btnHoverBg", m.Studio.BtnHoverBg},
		{"studio.groupShadow", m.Studio.GroupShadow},
		{"studio.cardBg", m.Studio.CardBg},
		{"studio.cardActiveBody", m.Studio.CardActiveBody},
		{"studio.cardShadow", m.Studio.CardShadow},
		{"studio.cardHoverShadow", m.Studio.CardHoverShadow},
		{"studio.cardActiveShadow", m.Studio.CardActiveShadow},
		{"studio.toastBg", m.Studio.ToastBg},
		{"studio.toastErrBg", m.Studio.ToastErrBg},
	}
	for _, f := range freeFormFields {
		if err := validateCSSSyntax(id, mode, f.name, f.val); err != nil {
			return err
		}
		if hasDisallowedExternalURL(f.val) {
			return fmt.Errorf("theme %q (%s) %s must not reference external http(s) URLs", id, mode, f.name)
		}
	}

	for k, v := range m.Extra {
		if !isSafeCSSVarName(k) {
			return fmt.Errorf("theme %q (%s) extra key %q is not a valid CSS custom property", id, mode, k)
		}
		if err := validateCSSSyntax(id, mode, "extra "+k, v); err != nil {
			return err
		}
		if hasDisallowedExternalURL(v) {
			return fmt.Errorf("theme %q (%s) extra %s must not reference external http(s) URLs", id, mode, k)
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

	if menuBgRaw := strings.TrimSpace(m.Surfaces.MenuBg); menuBgRaw != "" {
		if br, bgC, bb, alpha, ok := parseRGBAColor(menuBgRaw); ok {
			cr, cg, cb, _ := parseOpaqueHex(m.Surfaces.Background)
			effR, effG, effB := blendRGB(br, bgC, bb, alpha, cr, cg, cb)
			fr, fgC, fb, _ := parseOpaqueHex(m.Ink.Foreground)
			if ratio := contrastRatioRGB(fr, fgC, fb, effR, effG, effB); ratio < MinWCAGContrast {
				return fmt.Errorf("theme %q (%s) ink.foreground vs surfaces.menuBg contrast %.2f:1 is below WCAG AA %.1f:1 (%s on %s)",
					id, mode, ratio, MinWCAGContrast, m.Ink.Foreground, menuBgRaw)
			}
		}
	}

	// Telemetry live chip, wait/error note, and good badge contrast over tinted surfaces.
	ttBgRaw := pickStr(m.Dock.TtBg, m.Extra["--ag-tt-bg"], m.Surfaces.Popover)
	ttCheckBg := m.Surfaces.Popover
	if _, _, _, ok := parseOpaqueHex(ttBgRaw); ok {
		ttCheckBg = ttBgRaw
		if strings.TrimSpace(m.Dock.TtBg) != "" {
			if err := checkOpaque("ink.foreground vs dock.ttBg", m.Ink.Foreground, ttCheckBg); err != nil {
				return err
			}
		}
	} else if br, bgC, bb, alpha, ok := parseRGBAColor(ttBgRaw); ok {
		cr, cg, cb, _ := parseOpaqueHex(m.Surfaces.Background)
		effR, effG, effB := blendRGB(br, bgC, bb, alpha, cr, cg, cb)
		fr, fgC, fb, _ := parseOpaqueHex(m.Ink.Foreground)
		if ratio := contrastRatioRGB(fr, fgC, fb, effR, effG, effB); ratio < MinWCAGContrast {
			return fmt.Errorf("theme %q (%s) ink.foreground vs dock.ttBg contrast %.2f:1 is below WCAG AA %.1f:1 (%s on %s)",
				id, mode, ratio, MinWCAGContrast, m.Ink.Foreground, ttBgRaw)
		}
	}
	accentTint := 0.11
	if isDark {
		accentTint = 0.16
	}
	if err := checkTinted("telemetry live-chip (brand.accent)", m.Brand.Accent, ttCheckBg, accentTint); err != nil {
		return err
	}
	errCol := pickStr(m.Brand.Error, defaultModeErrColor(isDark))
	if err := checkTinted("telemetry error note (brand.error)", errCol, ttCheckBg, 0.14); err != nil {
		return err
	}
	warnCol := pickStr(m.Brand.Warning, defaultModeWarnColor(isDark))
	dkCardBg := pickStr(m.Dock.CardBg, m.Extra["--ag-dk-card-bg"], m.Surfaces.Background)
	dkFrowBg := pickStr(m.Dock.FrowBg, m.Extra["--ag-dk-frow-bg"], m.Surfaces.Card)
	if err := checkTinted("telemetry warn note (brand.warning)", warnCol, ttCheckBg, 0.14); err != nil {
		return err
	}
	if err := checkTinted("telemetry warn badge (brand.warning)", warnCol, dkCardBg, 0.14); err != nil {
		return err
	}
	okCol := pickStr(m.Brand.Success, defaultModeSuccessColor(isDark))
	goodFg := pickStr(m.Telemetry.Good, m.Extra["--ag-c-good"], m.Telemetry.Cache, okCol)
	if _, _, _, ok := parseOpaqueHex(goodFg); ok {
		if err := checkOpaque("telemetry good text vs tooltip surface", goodFg, ttCheckBg); err != nil {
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
