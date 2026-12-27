package bundle

import "fmt"

// Swarm is a native Antigravity document. It needs the same semantic colors
// as the host, but no host decorations, hooks, telemetry or Studio state.
func (r ResolvedTheme) SwarmTokenCSS() string {
	return r.swarmTokenCSS(nil)
}

func (r ResolvedTheme) swarmTokenCSS(keep map[string]bool) string {
	block := func(mode string, m ModePalette) string {
		d := newCSSDeclList(96)
		d.set("color-scheme", mode)
		applyNativeTokens(d, m, mode == "dark")
		d.set("--ag-scrollbar-thumb", m.Controls.ScrollbarThumb)
		d.set("--ag-scrollbar-thumb-hover", m.Controls.ScrollbarHover)
		d.vars(m.vars.swarm)
		d.extensions(m, keep)
		return fmt.Sprintf("%s {\n%s\n}", nativeModeSelectors(r.ID, mode), d.join())
	}
	return joinCSS(block("light", r.Palette.Light), block("dark", r.Palette.Dark))
}
