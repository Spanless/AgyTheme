package bundle

import (
	"fmt"
	"strings"
)

// CompileDockTraitsCSS compiles only the generic borderless focus/hover behavior for Pane Dock.
// All visual knobs (title font/dot, bar shape/height/gradients, legend shape, curve stroke) are
// open CSS custom-property slots consumed directly by core/pane/dock.css.
func CompileDockTraitsCSS(themeID string, p ThemePalette) string {
	if !isValidThemeID(themeID) {
		return ""
	}
	if strings.TrimSpace(p.Traits.BorderStyle) != "borderless" {
		return ""
	}
	return fmt.Sprintf(`html[data-ag-theme="%s"] #ag-telemetry-dock .ag-dk-pills button:focus-visible,
html[data-ag-theme="%s"] #ag-telemetry-dock .ag-dk-crow:focus-visible,
html[data-ag-theme="%s"] #ag-telemetry-dock .ag-dk-pin:focus-visible {
  box-shadow: none;
  background-color: var(--ag-focus-bg, var(--ag-tt-accent-bg));
}

html[data-ag-theme="%s"] #ag-telemetry-dock .ag-dk-pills button.is-active:focus-visible {
  box-shadow: var(--ag-dk-pill-active-shadow);
  background: color-mix(in srgb, var(--ag-tt-accent) 14%%, var(--ag-dk-pill-active-bg));
}

html[data-ag-theme="%s"] #ag-telemetry-hover {
  border: none;
  isolation: isolate;
}`, themeID, themeID, themeID, themeID, themeID)
}

func (r ResolvedTheme) DockTokenCSS() string {
	return r.dockTokenCSS(nil)
}

func (r ResolvedTheme) dockTokenCSS(keep map[string]bool) string {
	p := r.Palette
	cat := r.catalog()
	places := cat.dockPlaces()
	d := newCSSDeclList(48)
	d.set("--ag-radius", p.Radius.Base)
	d.set("--ag-radius-card", p.Radius.Card)
	d.set("--ag-theme-bar-radius", p.Radius.Bar)
	d.set("--ag-theme-pill-radius", p.Radius.Pill)
	d.optional("--ag-theme-num-font", p.Typography.NumFont)
	d.set("--ag-dk-bar-radius", p.Radius.Bar)
	d.set("--ag-dk-pill-radius", p.Radius.Pill)
	d.optional("--ag-font-display", p.Typography.Display)
	d.optional("--ag-dk-num-font", p.Typography.NumFont)
	d.vars(p.vars.dock)

	root := fmt.Sprintf("html[data-ag-theme=%q]", r.ID)
	return joinCSS(r.frameCSS(d, ":is(#ag-telemetry-dock, #ag-telemetry-hover)", keep, func(decls *cssDeclList, m ModePalette, dark bool) {
		dockModeTokensIn(cat, decls, m, dark)
	}),
		placeCSS([]string{root + `:not([data-ag-theme-mode="dark"])`}, places, p.Light, false),
		placeCSS([]string{root + `[data-ag-theme-mode="dark"]`}, places, p.Dark, true))
}

func dockModeTokensIn(cat *slotCatalog, telDecls *cssDeclList, m ModePalette, dark bool) {
	frameControls(telDecls, m)
	setTokenVars(telDecls, m)
	if places := cat.dockPlaces(); len(places) > 0 {
		setPlaceVars(telDecls, places[0], m, dark)
	}
	applyTelemetryTokens(telDecls, m, dark)
	dk := m.Dock
	telDecls.set("--ag-tt-pill-shadow", dk.PillActiveShadow)
	telDecls.set("--ag-dk-bg", dk.Bg)
	telDecls.set("--ag-dk-surface-deep", dk.SurfaceDeep)
	telDecls.set("--ag-dk-csub-bg", dk.SurfaceDeep)
	telDecls.set("--ag-dk-seg-track", dk.SegTrack)
	telDecls.set("--ag-dk-track-bg", dk.TrackBg)
	telDecls.set("--ag-dk-card-bg", dk.CardBg)
	telDecls.set("--ag-dk-row-hover-bg", dk.RowHoverBg)
	telDecls.set("--ag-dk-row-active-bg", dk.RowActiveBg)
	telDecls.set("--ag-dk-frow-bg", dk.FrowBg)
	telDecls.set("--ag-dk-frow-active-bg", dk.FrowActiveBg)
	telDecls.set("--ag-dk-pill-tray-bg", dk.SegTrack)
	telDecls.set("--ag-dk-pill-hover-bg", dk.PillHoverBg)
	telDecls.set("--ag-dk-pill-active-bg", dk.PillActiveBg)
	if v := strings.TrimSpace(dk.PillActiveFg); v != "" {
		telDecls.set("--ag-dk-pill-active-fg", v)
	}
	telDecls.set("--ag-dk-pill-active-shadow", dk.PillActiveShadow)
}

// The host tooltip and the standalone Dock display the same data series.
func applyTelemetryTokens(telDecls *cssDeclList, m ModePalette, dark bool) {
	tel, dk, bd, sh, ink, br := m.Telemetry, m.Dock, m.Borders, m.Shadows, m.Ink, m.Brand
	accentSoft := accentTint(m, dark)
	telDecls.set("--ag-theme-c-cache", tel.Cache)
	telDecls.set("--ag-theme-c-fresh", tel.Fresh)
	telDecls.set("--ag-theme-c-think", tel.Think)
	telDecls.set("--ag-theme-c-resp", tel.Resp)
	telDecls.set("--ag-theme-c-mcp", tel.MCP)
	telDecls.set("--ag-theme-c-wait", tel.Wait)
	telDecls.set("--ag-theme-c-cp", tel.CP)
	telDecls.set("--ag-theme-c-curve", tel.Curve)
	telDecls.set("--ag-tt-bg", dk.TtBg)
	telDecls.set("--ag-tt-border", bd.Menu)
	telDecls.set("--ag-tt-border-strong", bd.HairlineStrong)
	telDecls.set("--ag-tt-shadow", sh.Menu)
	telDecls.set("--ag-tt-surface", dk.TtSurface)
	telDecls.set("--ag-tt-surface-hover", dk.TtSurfaceHover)
	telDecls.set("--ag-tt-surface-active", dk.TtSurfaceActive)
	telDecls.set("--ag-tt-hairline", bd.Hairline)
	telDecls.set("--ag-tt-ink", ink.Foreground)
	telDecls.set("--ag-tt-ink-2", ink.Secondary)
	telDecls.set("--ag-tt-ink-3", ink.Muted)
	telDecls.set("--ag-tt-ink-4", ink.Placeholder)
	telDecls.set("--ag-tt-track", dk.TtTrack)
	telDecls.set("--ag-tt-accent", br.Accent)
	telDecls.set("--ag-tt-accent-bg", accentSoft)
	telDecls.set("--ag-c-cache", tel.Cache)
	telDecls.set("--ag-c-good", tel.Good)
	telDecls.set("--ag-c-fresh", tel.Fresh)
	telDecls.set("--ag-c-think", tel.Think)
	telDecls.set("--ag-c-ctx-sys", tel.Think)
	telDecls.set("--ag-c-resp", tel.Resp)
	telDecls.set("--ag-c-mcp", tel.MCP)
	telDecls.set("--ag-c-wait", tel.Wait)
	telDecls.set("--ag-c-cp", tel.CP)
	telDecls.set("--ag-c-curve", tel.Curve)
	telDecls.set("--ag-c-warn", br.Warning)
	telDecls.set("--ag-c-warn-bg", fmt.Sprintf("color-mix(in srgb, %s 14%%, transparent)", br.Warning))
	telDecls.set("--ag-c-crit", br.Error)
	telDecls.set("--ag-c-crit-bg", fmt.Sprintf("color-mix(in srgb, %s 14%%, transparent)", br.Error))
	telDecls.vars(m.vars.telemetry)
}
