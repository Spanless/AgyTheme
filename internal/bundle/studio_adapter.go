package bundle

import (
	"fmt"
	"strings"
)

// CompileStudioTraitsCSS compiles generic Studio borderless behavior on html root.
// Mode-level Studio surface overrides (appBg, topbarBg, toastBg, toastErrBg, swThumbBg)
// are compiled as CSS custom properties in StudioTokenCSS so .ag-st-toast.is-err and
// dark mode never suffer selector specificity collisions.
func CompileStudioTraitsCSS(themeID string, p ThemePalette) string {
	if !isValidThemeID(themeID) {
		return ""
	}
	if strings.TrimSpace(p.Traits.BorderStyle) != "borderless" {
		return ""
	}
	return fmt.Sprintf(`html[data-ag-theme="%s"],
html[data-ag-theme="%s"][data-ag-theme-mode="dark"],
html[data-ag-theme="%s"][data-theme="dark"],
html[data-ag-theme="%s"]:not([data-ag-theme-mode="dark"], [data-theme="dark"], .dark) {
  --st-border: transparent;
  --st-border-strong: transparent;
  --st-recessed-shadow: none;
  --st-sw-track-shadow: none;
  --st-btn-shadow: none;
  --st-btn-hover-shadow: none;
}

html[data-ag-theme="%s"] .ag-st-topbar {
  border-bottom: none;
}

html[data-ag-theme="%s"] .ag-st-stage,
html[data-ag-theme="%s"] .ag-st-loading-stage {
  border-right: none;
  border-bottom: none;
}

html[data-ag-theme="%s"] .ag-st-card.is-active,
html[data-ag-theme="%s"] .ag-st-card[data-active="true"] {
  background: var(--st-card-active-body);
}

html[data-ag-theme="%s"] .ag-st-card .ag-st-card-body,
html[data-ag-theme="%s"] .ag-st-card.is-active .ag-st-card-body,
html[data-ag-theme="%s"] .ag-st-card[data-active="true"] .ag-st-card-body {
  background: transparent;
}

html[data-ag-theme="%s"] .ag-st-notice {
  box-shadow: none;
}

html[data-ag-theme="%s"] .ag-st-tip,
html[data-ag-theme="%s"] .ag-st-toast {
  border: none;
}`, themeID, themeID, themeID, themeID, themeID, themeID, themeID, themeID, themeID, themeID, themeID, themeID, themeID, themeID, themeID)
}

func CompileStudioPreviewTokens(src Source) string {
	return CompileStudioPreviewTokensFromPacks(src.DiscoverThemes())
}

func CompileStudioPreviewTokensFromPacks(packs []ThemePack) string {
	if len(packs) == 0 {
		return ""
	}
	var b strings.Builder
	writeMode := func(id, mode string, hasScene bool, p ThemePalette, m ModePalette) {
		composer := m.Surfaces.Composer
		hasModeBackdrop := hasScene || strings.TrimSpace(m.Wallpaper) != ""
		veil := "100%"
		veilEnd := "100%"
		if hasModeBackdrop {
			veil = fmt.Sprintf("%d%%", m.Backdrop.Chrome)
			veilEnd = fmt.Sprintf("%d%%", m.Backdrop.ChromeEnd)
		}
		sbSel := fmt.Sprintf("color-mix(in srgb, %s %s, transparent)", m.Ink.Foreground, map[string]string{"light": "11%", "dark": "14%"}[mode])
		sbRaised := fmt.Sprintf("color-mix(in srgb, %s %s, transparent)", m.Ink.Foreground, map[string]string{"light": "8%", "dark": "10%"}[mode])
		sendBg, sendFg := m.Controls.SendBg, m.Controls.SendFg
		border, hairline := m.Borders.Border, m.Borders.Hairline
		b.WriteString(".ag-st-stage[data-scene-theme=\"")
		b.WriteString(id)
		b.WriteString("\"][data-scene-mode=\"")
		b.WriteString(mode)
		b.WriteString("\"],\n.ag-st-pv-stage[data-scene-theme=\"")
		b.WriteString(id)
		b.WriteString("\"][data-scene-mode=\"")
		b.WriteString(mode)
		b.WriteString("\"] {\n")
		b.WriteString("  --sk-shell: " + m.Surfaces.Shell + ";\n")
		b.WriteString("  --sk-bg: " + m.Surfaces.Background + ";\n")
		b.WriteString("  --sk-card: " + m.Surfaces.Card + ";\n")
		b.WriteString("  --sk-composer: " + composer + ";\n")
		b.WriteString("  --sk-ink: " + m.Ink.Foreground + ";\n")
		b.WriteString("  --sk-muted: " + m.Ink.Muted + ";\n")
		b.WriteString("  --sk-border: " + border + ";\n")
		b.WriteString("  --sk-hairline: " + hairline + ";\n")
		b.WriteString("  --sk-accent: " + m.Brand.Accent + ";\n")
		b.WriteString("  --sk-send-bg: " + sendBg + ";\n")
		b.WriteString("  --sk-send-fg: " + sendFg + ";\n")
		b.WriteString("  --sk-veil: " + veil + ";\n")
		b.WriteString("  --sk-veil-end: " + veilEnd + ";\n")
		if v := strings.TrimSpace(m.Wallpaper); v != "" {
			b.WriteString("  --sk-wallpaper: " + v + ";\n")
		}
		b.WriteString("  --sk-sb-sel: " + sbSel + ";\n")
		b.WriteString("  --sk-sb-raised: " + sbRaised + ";\n")
		if v := strings.TrimSpace(m.Shadows.Composer); v != "" {
			b.WriteString("  --sk-composer-shadow: " + v + ";\n")
		}
		if v := stripInsetShadows(m.Shadows.Send); v != "" {
			b.WriteString("  --sk-send-shadow: " + v + ";\n")
		}
		if v := strings.TrimSpace(p.Radius.Composer); v != "" {
			b.WriteString("  --sk-composer-rad: " + v + ";\n")
		}
		if v := strings.TrimSpace(p.Radius.Send); v != "" {
			b.WriteString("  --sk-send-rad: " + v + ";\n")
		}
		if v := normalizePreviewFontDisplay(p.Typography.Display); v != "" {
			b.WriteString("  --sk-font-display: " + v + ";\n")
		}
		for _, v := range m.vars.preview {
			b.WriteString("  " + v.name + ": " + v.value + ";\n")
		}
		b.WriteString("}\n")
	}
	for _, pack := range packs {
		if pack.Palette == nil {
			continue
		}
		writeMode(pack.Manifest.ID, "light", pack.Manifest.HasScene, *pack.Palette, pack.Palette.Light)
		writeMode(pack.Manifest.ID, "dark", pack.Manifest.HasScene, *pack.Palette, pack.Palette.Dark)
	}
	return b.String()
}

func (r ResolvedTheme) StudioTokenCSS() string {
	return r.studioTokenCSS(nil)
}

func (r ResolvedTheme) studioTokenCSS(keep map[string]bool) string {
	p := r.Palette
	cat := r.catalog()
	places := cat.studioPlaces()
	d := newCSSDeclList(8)
	d.optional("--ag-font-display", p.Typography.Display)
	d.set("--ag-radius", p.Radius.Base)
	d.set("--ag-radius-card", p.Radius.Card)
	d.set("--ag-radius-btn", p.Radius.Btn)
	d.set("--ag-studio-radius-gallery", p.Radius.StudioGallery)
	d.set("--ag-studio-radius-seg", p.Radius.StudioSeg)
	d.set("--ag-studio-radius-pill", p.Radius.StudioPill)
	root := fmt.Sprintf("html[data-ag-theme=%q]", r.ID)
	return joinCSS(r.frameCSS(d, "", keep, func(decls *cssDeclList, m ModePalette, dark bool) {
		studioModeTokensIn(cat, decls, m, dark)
	}),
		placeCSS([]string{root + `:not([data-ag-theme-mode="dark"])`}, places, p.Light, false),
		placeCSS([]string{root + `[data-ag-theme-mode="dark"]`}, places, p.Dark, true))
}

func studioModeTokensIn(cat *slotCatalog, decls *cssDeclList, m ModePalette, dark bool) {
	frameControls(decls, m)
	setTokenVars(decls, m)
	if places := cat.studioPlaces(); len(places) > 0 {
		setPlaceVars(decls, places[0], m, dark)
	}
	s, ink, bd, br := m.Surfaces, m.Ink, m.Borders, m.Brand
	setOpt := decls.optional
	accentSoft := accentTint(m, dark)
	decls.set("--shell", s.Shell)
	decls.set("--popover", s.Popover)
	decls.set("--error", br.Error)
	decls.set("--success", br.Success)
	decls.set("--warning", br.Warning)
	decls.set("--ag-ctrl-hover-bg", s.ControlHoverBg)
	decls.set("--ag-subbtn-bg", s.Secondary)
	decls.set("--ag-subbtn-hover-bg", fmt.Sprintf("color-mix(in srgb, %s 88%%, %s)", s.Secondary, ink.Foreground))
	decls.set("--ag-switch-track-bg", m.Controls.SwitchTrackBg)
	// Studio tokens (wired in core/studio/*.css).
	st := m.Studio
	decls.set("--ag-studio-bg", s.Background)
	decls.set("--ag-studio-surface", st.Surface)
	decls.set("--ag-studio-card", st.Surface)
	decls.set("--ag-studio-border", bd.Border)
	decls.set("--ag-studio-border-strong", bd.HairlineStrong)
	decls.set("--ag-studio-hairline", bd.Hairline)
	decls.set("--ag-studio-ink", ink.Foreground)
	decls.set("--ag-studio-fg", ink.Foreground)
	decls.set("--ag-studio-ink-2", ink.Secondary)
	decls.set("--ag-studio-muted", ink.Muted)
	decls.set("--ag-studio-ink-muted", ink.Muted)
	decls.set("--ag-studio-accent", br.Accent)
	decls.set("--ag-studio-accent-fg", br.AccentForeground)
	decls.set("--ag-studio-accent-soft", accentSoft)
	decls.set("--ag-studio-sw-thumb-bg", st.SwThumbBg)
	setOpt("--ag-studio-elevated", st.Elevated)
	setOpt("--ag-studio-seg-track", st.SegTrack)
	setOpt("--ag-studio-hover", st.Hover)
	setOpt("--ag-studio-hover-block", st.HoverBlock)
	setOpt("--ag-studio-card-bg", st.CardBg)
	setOpt("--ag-studio-card-active-body", st.CardActiveBody)
	tt := m.Telemetry
	setOpt("--ag-studio-tt-cache", tt.Cache)
	setOpt("--ag-studio-tt-fresh", tt.Fresh)
	setOpt("--ag-studio-tt-think", tt.Think)
	setOpt("--ag-studio-tt-resp", tt.Resp)
	setOpt("--ag-studio-tt-mcp", tt.MCP)
	decls.vars(m.vars.studio)
	setSeriesOrder(decls, m)
}
