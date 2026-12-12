package bundle

import (
	"fmt"
	"strings"
)

func telemetryScopeSelectors(themeID, mode string) string {
	const targets = `#ag-live-metrics-tooltip`
	if mode == "dark" {
		return strings.Join([]string{
			fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-theme-mode="dark"] %s`, themeID, targets),
			fmt.Sprintf(`html[data-ag-theme="%s"]:not([data-ag-theme-mode="light"]):is(.dark, .theme-dark, .dark-theme, [data-theme="dark"]) %s`, themeID, targets),
			fmt.Sprintf(`html[data-ag-theme="%s"]:not([data-ag-theme-mode="light"]) :is(body.dark, body.theme-dark, body.dark-theme) %s`, themeID, targets),
		}, ",\n")
	}
	return strings.Join([]string{
		fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-theme-mode="light"] %s`, themeID, targets),
		fmt.Sprintf(`html[data-ag-theme="%s"]:not([data-ag-theme-mode="dark"], [data-theme="dark"], .dark, .theme-dark, .dark-theme) body:not(.dark, .theme-dark, .dark-theme) %s`, themeID, targets),
	}, ",\n")
}

func veilSelectors(themeID, mode string) string {
	if mode == "dark" {
		return strings.Join([]string{
			fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art][data-ag-theme-mode="dark"]`, themeID),
			fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art][data-ag-theme-mode="dark"] body`, themeID),
			fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art]:not([data-ag-theme-mode="light"]):is(.dark, .theme-dark, .dark-theme, [data-theme="dark"])`, themeID),
			fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art]:not([data-ag-theme-mode="light"]):is(.dark, .theme-dark, .dark-theme, [data-theme="dark"]) body`, themeID),
			fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art]:not([data-ag-theme-mode="light"]) :is(body.dark, body.theme-dark, body.dark-theme)`, themeID),
			fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art]:not([data-ag-theme-mode="light"]) body[data-agy-theme]:is(.dark, .theme-dark, .dark-theme)`, themeID),
		}, ",\n")
	}
	return strings.Join([]string{
		fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art][data-ag-theme-mode="light"]`, themeID),
		fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art][data-ag-theme-mode="light"] body`, themeID),
		fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art]:not([data-ag-theme-mode="dark"], [data-theme="dark"], .dark, .theme-dark, .dark-theme)`, themeID),
		fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art]:not([data-ag-theme-mode="dark"], [data-theme="dark"], .dark, .theme-dark, .dark-theme) body:not(.dark, .theme-dark, .dark-theme)`, themeID),
		fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-scene-art]:not([data-ag-theme-mode="dark"]) :is(body.light, body.theme-light)`, themeID),
	}, ",\n")
}

// canonicalPortalRestoreList enumerates every overlay/portal/editor scope where solid
// surface tokens must be restored over canvas-wash translucent washes.
const canonicalPortalRestoreList = `:is([role="dialog"], [role="alertdialog"], [data-base-ui-portal], [data-floating-ui-portal], [data-radix-popper-content-wrapper], [data-radix-menu-content], [data-radix-popover-content], [data-select-popup], [data-menu-popup], [data-popover-popup], [data-hover-card-popup], [data-tooltip-popup], [data-testid="model-selector-panel"], .bg-popover, [role="menu"], [role="listbox"], [role="tooltip"], .compact-tooltip, .agy-overlay, .toast-viewport, [role="status"], [role="alert"], .surface-opaque, .agy-fastpick, .quick-input-widget, .monaco-editor, .xterm)`

func hostModePrefixes(themeID, mode string, requireSceneArt bool) []string {
	artAttr := ""
	if requireSceneArt {
		artAttr = "[data-ag-scene-art]"
	}
	const safeGuards = `[data-ag-page-type="plugin"], [data-has-browser-hole="true"], [data-ag-has-hole="true"], [data-ag-native-theme="active"]`
	if mode == "dark" {
		return []string{
			fmt.Sprintf(`html[data-ag-theme="%s"][data-ag-theme-mode="dark"]%s:not(%s) body:not([data-has-browser-hole="true"])`, themeID, artAttr, safeGuards),
			fmt.Sprintf(`html[data-ag-theme="%s"]%s:not([data-ag-theme-mode="light"], %s):is(.dark, .theme-dark, .dark-theme, [data-theme="dark"]) body:not([data-has-browser-hole="true"])`, themeID, artAttr, safeGuards),
			fmt.Sprintf(`html[data-ag-theme="%s"]%s:not([data-ag-theme-mode="light"], %s) :is(body.dark, body.theme-dark, body.dark-theme):not([data-has-browser-hole="true"])`, themeID, artAttr, safeGuards),
		}
	}
	return []string{
		fmt.Sprintf(`html[data-ag-theme="%s"]%s:not([data-ag-theme-mode="dark"], [data-theme="dark"], .dark, .theme-dark, .dark-theme, %s) body:not(.dark, .theme-dark, .dark-theme, [data-has-browser-hole="true"])`, themeID, artAttr, safeGuards),
	}
}

func joinPrefixed(prefixes []string, suffix string) string {
	out := make([]string, len(prefixes))
	for i, p := range prefixes {
		out[i] = p + " " + suffix
	}
	return strings.Join(out, ",\n")
}

// CompileHostTraitsCSS compiles only the generic Host engine capabilities (surfaceMode, sceneChrome,
// sidebarActionStyle, borderStyle). Theme-specific artistic styling stays open in each theme's
// open token slots and base.css/craft.css.
func CompileHostTraitsCSS(themeID string, p ThemePalette) string {
	if !isValidThemeID(themeID) {
		return ""
	}
	var parts []string

	modes := []struct {
		name string
		m    ModePalette
	}{
		{"light", p.Light},
		{"dark", p.Dark},
	}
	for _, entry := range modes {
		mode := entry.name
		m := entry.m

		if sc := strings.TrimSpace(m.Traits.SceneChrome); sc == "feather" || sc == "frosted-feather" {
			parts = append(parts, compileSceneChromeTrait(themeID, mode, sc, m.ArtChrome))
		}
		if strings.TrimSpace(m.Traits.SidebarActionStyle) == "truncate" {
			parts = append(parts, compileSidebarTruncateTrait(themeID, mode))
		}
		if strings.TrimSpace(m.Traits.SurfaceMode) == "canvas-wash" {
			parts = append(parts, compileCanvasWashTrait(themeID, mode, m.CanvasWash, m.Surfaces))
		} else if strings.TrimSpace(p.Traits.BorderStyle) == "borderless" {
			parts = append(parts, compileOpaqueBorderlessCardsTrait(themeID, mode))
		}
	}

	if strings.TrimSpace(p.Traits.BorderStyle) == "borderless" {
		parts = append(parts, compileHostBorderlessTrait(themeID))
	}

	if strings.TrimSpace(p.Light.Controls.SendDisabledBg) != "" || strings.TrimSpace(p.Dark.Controls.SendDisabledBg) != "" ||
		strings.TrimSpace(p.Light.Controls.SendDisabledFg) != "" || strings.TrimSpace(p.Dark.Controls.SendDisabledFg) != "" {
		parts = append(parts, fmt.Sprintf(`html[data-ag-theme="%s"] :is([data-testid="voice-live-pill"], button[data-testid="send-button"], .agy-send-button):is(:disabled, [aria-disabled="true"]) {
  background: var(--ag-send-btn-disabled-bg, var(--secondary)) !important;
  border: none !important;
  box-shadow: none !important;
  color: var(--ag-send-btn-disabled-fg, var(--muted-foreground)) !important;
  transform: none !important;
  opacity: 1 !important;
}

html[data-ag-theme="%s"] :is([data-testid="voice-live-pill"], button[data-testid="send-button"], .agy-send-button):is(:disabled, [aria-disabled="true"]) :is(span, svg, div) {
  color: var(--ag-send-btn-disabled-fg, var(--muted-foreground)) !important;
}`, themeID, themeID))
	}

	return joinCSS(parts...)
}

func compileSceneChromeTrait(themeID, mode, style string, ac PaletteArtChrome) string {
	prefixes := hostModePrefixes(themeID, mode, true)
	const shellTarget = `:is(.agy-inset-shell, .bg-sidebar):not([data-has-browser-hole="true"], .agy-inset-shell .bg-sidebar, .bg-sidebar .bg-sidebar, [role="dialog"] .bg-sidebar, [role="alertdialog"] .bg-sidebar, [data-base-ui-portal] .bg-sidebar, [data-main-content-body] .bg-sidebar, [data-side-panel-body] .bg-sidebar, .bg-popover .bg-sidebar, [role="menu"] .bg-sidebar)`
	var parts []string
	if grad := strings.TrimSpace(ac.VeilGradient); grad != "" {
		parts = append(parts, fmt.Sprintf("%s {\n  background-image:\n    %s,\n    var(--ag-scene-art) !important;\n}", joinPrefixed(prefixes, shellTarget), grad))
	}
	if style == "frosted-feather" {
		const sbTarget = `.agy-inset-shell:not([data-has-browser-hole="true"]) .bg-sidebar:not([data-has-browser-hole="true"], .bg-sidebar .bg-sidebar, [role="dialog"] .bg-sidebar, [role="alertdialog"] .bg-sidebar, [data-base-ui-portal] .bg-sidebar, [data-main-content-body] .bg-sidebar, [data-side-panel-body] .bg-sidebar, .bg-popover .bg-sidebar, [role="menu"] .bg-sidebar, button, a, [data-selected="true"], [data-active="true"], .sticky, [style*="position: sticky"], [style*="position:sticky"], .fixed, [style*="position: fixed"], [style*="position:fixed"], .absolute, [style*="position: absolute"], [style*="position:absolute"])`
		parts = append(parts, fmt.Sprintf("%s {\n  backdrop-filter: blur(18px) saturate(1.22);\n  -webkit-backdrop-filter: blur(18px) saturate(1.22);\n}", joinPrefixed(prefixes, sbTarget)))
		modeFilter := `:not([data-ag-theme-mode="dark"])`
		if mode == "dark" {
			modeFilter = `[data-ag-theme-mode="dark"]`
		}
		parts = append(parts, fmt.Sprintf(`@media (prefers-reduced-transparency: reduce) {
  html[data-ag-theme="%s"][data-ag-scene-art]%s .agy-inset-shell .bg-sidebar {
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
  }

  html[data-ag-theme="%s"][data-ag-scene-art]%s :is(.agy-inset-shell, .bg-sidebar) {
    background-image: none !important;
  }
}`, themeID, modeFilter, themeID, modeFilter))
	}
	return joinCSS(parts...)
}

func compileSidebarTruncateTrait(themeID, mode string) string {
	prefixes := hostModePrefixes(themeID, mode, false)
	const sbClean = `.bg-sidebar:not([role="dialog"] .bg-sidebar, [role="alertdialog"] .bg-sidebar, [data-base-ui-portal] .bg-sidebar, [data-main-content-body] .bg-sidebar, [data-side-panel-body] .bg-sidebar, .bg-popover .bg-sidebar, [role="menu"] .bg-sidebar)`
	var parts []string
	sel1 := joinPrefixed(prefixes, sbClean+` :is(.agy-sidebar-row, .agy-sidebar-row[data-selected="true"], .agy-sidebar-row:hover) :is(.agy-row-actions:not([data-flow-actions="true"]), .agy-row-shortcut-badge)::before`)
	sel2 := joinPrefixed(prefixes, `[data-sidebar-modifier-held="true"] .agy-sidebar-row .agy-row-shortcut-badge::before`)
	parts = append(parts, fmt.Sprintf(`%s,
%s {
  content: none !important;
  display: none !important;
  background: transparent !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}`, sel1, sel2))
	parts = append(parts, fmt.Sprintf(`%s {
  background: transparent !important;
  box-shadow: none !important;
}`, joinPrefixed(prefixes, sbClean+` .agy-sidebar-row .agy-row-actions:not([data-flow-actions="true"])`)))
	parts = append(parts, fmt.Sprintf(`%s {
  padding-right: 42px !important;
  box-sizing: border-box !important;
}`, joinPrefixed(prefixes, sbClean+` [data-testid="conversation-row-sidebar"]:is(:hover, :focus-within) span.truncate`)))
	parts = append(parts, fmt.Sprintf(`%s {
  padding-right: 28px !important;
  box-sizing: border-box !important;
}`, joinPrefixed(prefixes, `[data-sidebar-modifier-held="true"] [data-testid="conversation-row-sidebar"] span.truncate`)))
	return joinCSS(parts...)
}

func compileCanvasWashTrait(themeID, mode string, cw PaletteCanvasWash, s PaletteSurfaces) string {
	prefixes := hostModePrefixes(themeID, mode, false)
	var parts []string

	secPct, mutPct := "8.5%", "5.5%"
	if mode == "dark" {
		secPct, mutPct = "9.5%", "6%"
	}
	solidSecFallback := pickStr(s.Secondary, "color-mix(in srgb, var(--foreground) 8%, var(--background))")
	solidMutFallback := pickStr(s.Muted, "color-mix(in srgb, var(--foreground) 5%, var(--background))")

	parts = append(parts, fmt.Sprintf(`%s {
  --secondary: var(--ag-art-chrome-secondary, color-mix(in srgb, var(--foreground) %s, transparent));
  --color-secondary: var(--ag-art-chrome-secondary, color-mix(in srgb, var(--foreground) %s, transparent));
  --muted: var(--ag-art-chrome-muted, color-mix(in srgb, var(--foreground) %s, transparent));
  --color-muted: var(--ag-art-chrome-muted, color-mix(in srgb, var(--foreground) %s, transparent));
}`, joinPrefixed(prefixes, `:is(.agy-inset-shell, .bg-sidebar, [data-main-content-body], [data-side-panel-body]):not([role="dialog"] *, [role="alertdialog"] *, [data-base-ui-portal] *, [data-floating-ui-portal] *, [data-radix-popper-content-wrapper] *, [data-testid="model-selector-panel"] *, .bg-popover *, [role="menu"] *, .agy-overlay *)`), secPct, secPct, mutPct, mutPct))

	parts = append(parts, fmt.Sprintf(`%s {
  --secondary: var(--ag-solid-secondary, %s);
  --color-secondary: var(--ag-solid-secondary, %s);
  --muted: var(--ag-solid-muted, %s);
  --color-muted: var(--ag-solid-muted, %s);
}`, joinPrefixed(prefixes, canonicalPortalRestoreList), solidSecFallback, solidSecFallback, solidMutFallback, solidMutFallback))

	if v := strings.TrimSpace(cw.Main); v != "" {
		parts = append(parts, fmt.Sprintf(`%s {
  background-color: var(--background) !important;
  background-image: %s !important;
}`, joinPrefixed(prefixes, `[data-main-content-body]:not([data-has-browser-hole="true"])`), v))
	}
	if v := strings.TrimSpace(cw.Side); v != "" {
		parts = append(parts, fmt.Sprintf(`%s {
  background-color: var(--background) !important;
  background-image: %s !important;
}`, joinPrefixed(prefixes, `[data-side-panel-body]:not([data-has-browser-hole="true"])`), v))
	}

	parts = append(parts, fmt.Sprintf(`%s {
  background-color: transparent !important;
}`, joinPrefixed(prefixes, `:is([data-main-content-body], [data-side-panel-body]):not([data-has-browser-hole="true"]) :is(.bg-background, .bg-content, [class*="bg-background/"]):not([data-has-browser-hole="true"], [role="dialog"] *, [role="alertdialog"] *, [data-base-ui-portal] *, [data-floating-ui-portal] *, [data-radix-popper-content-wrapper] *, [data-testid="model-selector-panel"] *, .bg-popover *, [role="menu"] *, .agy-overlay *, .monaco-editor *, .xterm *, .surface-composer, .surface-composer *, [id="antigravity.agentSidePanelInputBox"], [id="antigravity.agentSidePanelInputBox"] *, .sticky.top-0.bg-background *, button, a, .sticky, [style*="position: sticky"], [style*="position:sticky"], .fixed, [style*="position: fixed"], [style*="position:fixed"], .absolute, [style*="position: absolute"], [style*="position:absolute"])`)))

	parts = append(parts, fmt.Sprintf(`%s {
  background: none !important;
}`, joinPrefixed(prefixes, `[data-main-content-body]:not([data-has-browser-hole="true"]) [style*="linear-gradient(to top, var(--background)"]`)))

	parts = append(parts, fmt.Sprintf(`%s {
  mask-image: linear-gradient(to bottom, #000 0%%, #000 calc(100%% - 48px), transparent 100%%) !important;
  -webkit-mask-image: linear-gradient(to bottom, #000 0%%, #000 calc(100%% - 48px), transparent 100%%) !important;
}`, joinPrefixed(prefixes, `[data-main-content-body]:not([data-has-browser-hole="true"]) [data-testid="autoscroll-viewport"]:not([style*="mask-image: linear-gradient"])`)))

	parts = append(parts, fmt.Sprintf(`%s {
  mask-image: linear-gradient(to bottom, transparent 0px, #000 28px, #000 calc(100%% - 48px), transparent 100%%) !important;
  -webkit-mask-image: linear-gradient(to bottom, transparent 0px, #000 28px, #000 calc(100%% - 48px), transparent 100%%) !important;
}`, joinPrefixed(prefixes, `[data-main-content-body]:not([data-has-browser-hole="true"]) [data-testid="autoscroll-viewport"][style*="mask-image: linear-gradient"]`)))

	if v := strings.TrimSpace(cw.SideScrim); v != "" {
		parts = append(parts, fmt.Sprintf(`%s {
  background: %s !important;
}`, joinPrefixed(prefixes, `[data-side-panel-body]:not([data-has-browser-hole="true"]) [style*="linear-gradient(to right, transparent 0%, var(--background)"]`), v))
	}

	parts = append(parts, fmt.Sprintf(`%s {
  content: none !important;
  display: none !important;
  background: transparent !important;
}`, joinPrefixed(prefixes, `[data-main-content-body]:not([data-has-browser-hole="true"]) [data-testid="conversation-row-history"] .agy-row-actions::before`)))

	stickyBg := pickStr(cw.Sticky, "color-mix(in srgb, var(--foreground) 4.5%, transparent)")
	stickyHover := pickStr(cw.StickyHover, "color-mix(in srgb, var(--foreground) 8.5%, transparent)")
	stickyStuck := pickStr(cw.StickyStuck, "color-mix(in srgb, var(--background) 88%, transparent)")
	const stickySel = `:is([data-main-content-body], [data-side-panel-body]):not([data-has-browser-hole="true"]) .sticky.top-0.bg-background:not([role="dialog"] *, [role="alertdialog"] *, [data-base-ui-portal] *, [data-floating-ui-portal] *, .bg-popover *, [role="menu"] *, .monaco-editor *, .xterm *)`
	parts = append(parts, fmt.Sprintf(`%s {
  container-type: scroll-state;
  isolation: isolate;
  background-color: %s !important;
  border-bottom-color: transparent !important;

  &:hover {
    background-color: %s !important;
  }

  & > * {
    background-color: transparent !important;
    border-bottom-color: transparent !important;
  }
}

@container scroll-state(stuck: top) {
  %s {
    & > :only-child,
    & > :not(:only-child) {
      background-color: %s !important;
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
    }
  }
}`, joinPrefixed(prefixes, stickySel), stickyBg, stickyHover, joinPrefixed(prefixes, stickySel), stickyStuck))

	cardBg := pickStr(cw.Card, "color-mix(in srgb, var(--foreground) 5.5%, transparent)")
	cardHover := pickStr(cw.CardHover, "color-mix(in srgb, var(--foreground) 9%, transparent)")
	cardSubtle := pickStr(cw.CardSubtle, "color-mix(in srgb, var(--foreground) 3.2%, transparent)")
	cardReview := pickStr(cw.CardReview, "color-mix(in srgb, var(--foreground) 7.5%, transparent)")
	cardReviewHover := pickStr(cw.CardReviewHover, "color-mix(in srgb, var(--foreground) 13%, transparent)")
	cardPlan := pickStr(cw.CardPlan, "color-mix(in srgb, var(--foreground) 4.8%, transparent)")

	parts = append(parts, fmt.Sprintf(`%s {
  background-color: %s !important;
  border-color: transparent !important;
  --tw-ring-color: transparent !important;
}`, joinPrefixed(prefixes, `:is([data-main-content-body], [data-side-panel-body]):not([data-has-browser-hole="true"]) :is(.bg-card, [class*="bg-card/"]):not(.agy-user-bubble, [data-has-browser-hole="true"], [role="dialog"] *, [role="alertdialog"] *, [data-base-ui-portal] *, [data-floating-ui-portal] *, [data-radix-popper-content-wrapper] *, [data-testid="model-selector-panel"] *, .bg-popover *, [role="menu"] *, [role="listbox"] *, .agy-overlay *, .monaco-editor *, .xterm *, .surface-composer, .surface-composer *, [id="antigravity.agentSidePanelInputBox"], [id="antigravity.agentSidePanelInputBox"] *, .sticky, [style*="position: sticky"], [style*="position:sticky"], .fixed, [style*="position: fixed"], [style*="position:fixed"], .absolute, [style*="position: absolute"], [style*="position:absolute"])`), cardBg))

	parts = append(parts, fmt.Sprintf(`%s {
  border-color: transparent !important;
  --tw-ring-color: transparent !important;
}`, joinPrefixed(prefixes, `:is([data-main-content-body], [data-side-panel-body]):not([data-has-browser-hole="true"]) :is(.ring-1, [class*="ring-1"]):not([data-has-browser-hole="true"], [role="dialog"] *, [role="alertdialog"] *, [data-base-ui-portal] *, [data-floating-ui-portal] *, .bg-popover *, [role="menu"] *, [role="listbox"] *, .agy-overlay *, .monaco-editor *, .xterm *)`)))

	parts = append(parts, fmt.Sprintf(`%s {
  & [data-testid="changed-files-card-header"] {
    background-color: %s !important;
    border-color: transparent !important;

    &.hover\:bg-muted:hover {
      background-color: %s !important;
    }
  }

  & [data-testid="changed-files-card"] > div:not([data-testid="changed-files-card-header"]) > div {
    background-color: %s !important;
    border-color: transparent !important;
  }

  & [data-testid="changed-files-card-review"] {
    background-color: %s !important;
    border-color: transparent !important;

    &:hover {
      background-color: %s !important;
    }
  }

  & [data-testid="step-plan"] {
    background-color: %s !important;
    border-color: transparent !important;
  }
}`, joinPrefixed(prefixes, `[data-main-content-body]:not([data-has-browser-hole="true"])`), cardBg, cardHover, cardSubtle, cardReview, cardReviewHover, cardPlan))

	return joinCSS(parts...)
}

func compileOpaqueBorderlessCardsTrait(themeID, mode string) string {
	prefixes := hostModePrefixes(themeID, mode, false)
	subtle := "color-mix(in srgb, var(--foreground) 3%, transparent)"
	if mode == "dark" {
		subtle = "color-mix(in srgb, var(--foreground) 3.5%, transparent)"
	}
	var parts []string
	parts = append(parts, fmt.Sprintf(`%s {
  border-color: transparent !important;
  --tw-ring-color: transparent !important;
}`, joinPrefixed(prefixes, `:is([data-main-content-body], [data-side-panel-body]):not([data-has-browser-hole="true"]) :is(.bg-card, [class*="bg-card/"], .ring-1, [class*="ring-1"]):not([data-has-browser-hole="true"], [role="dialog"] *, [role="alertdialog"] *, [data-base-ui-portal] *, [data-floating-ui-portal] *, [data-radix-popper-content-wrapper] *, [data-testid="model-selector-panel"] *, .bg-popover *, [role="menu"] *, [role="listbox"] *, .agy-overlay *, .monaco-editor *, .xterm *, .surface-composer, .surface-composer *, #antigravity\.agentSidePanelInputBox, #antigravity\.agentSidePanelInputBox *)`)))

	parts = append(parts, fmt.Sprintf(`%s {
  & [data-testid="changed-files-card"] > div:not([data-testid="changed-files-card-header"]) > div {
    background-color: %s !important;
    border-color: transparent !important;
  }
}`, joinPrefixed(prefixes, `[data-main-content-body]:not([data-has-browser-hole="true"])`), subtle))

	return joinCSS(parts...)
}

func compileHostBorderlessTrait(themeID string) string {
	return fmt.Sprintf(`html[data-ag-theme="%s"] {
  --ag-composer-border-width: 0px;
}

html[data-ag-theme="%s"] :is(:where(#antigravity\.agentSidePanelInputBox)[id], .surface-composer) {
  border: none !important;
}

html[data-ag-theme="%s"] :where(#antigravity\.agentSidePanelInputBox)[id] .surface-composer,
html[data-ag-theme="%s"] :is(:where(#antigravity\.agentSidePanelInputBox)[id], .surface-composer) .surface-composer-card {
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
}

html[data-ag-theme="%s"] :is(#ag-live-metrics-pill, .ag-live-metrics-pill)[data-ag-row-mode="bottom"]:not([data-ag-probe="1"]) {
  border-top: none !important;
}

html[data-ag-theme="%s"] #ag-live-metrics-tooltip,
html[data-ag-theme="%s"] #ag-live-metrics-tooltip::before {
  border: none !important;
}

html[data-ag-theme="%s"] #ag-live-metrics-tooltip .ag-mp-mini-foot {
  border-top: none !important;
}

@scope (html[data-ag-theme="%s"] [data-markdown-root], html[data-ag-theme="%s"] .prose, html[data-ag-theme="%s"] .markdown) to (.monaco-editor, .xterm) {
  :scope blockquote {
    border: none !important;
  }

  :scope pre > .md-code-surface {
    background-color: transparent !important;
    border: none !important;
  }

  :scope pre > .md-code-surface > :first-child:not(:only-child) {
    border-bottom: none !important;
  }

  :scope .md-table-frame {
    border: none !important;
  }

  :scope :is(table, .md-table-frame table) {
    border-collapse: separate;
    border-spacing: 0;
    border-radius: var(--ag-md-table-radius, var(--ag-radius, 8px));
    overflow: hidden;
  }

  :scope :is(th, td, .md-table-frame th, .md-table-frame td) {
    border: 0 !important;
  }
}`, themeID, themeID, themeID, themeID, themeID, themeID, themeID, themeID, themeID, themeID, themeID)
}

func applyHostTokens(decls *cssDeclList, m ModePalette, dark bool) {
	applyNativeTokens(decls, m, dark)
	s := m.Surfaces
	decls.setImp("--vscode-sideBar-background", s.Shell)
	onyxWell := s.Card
	if _, _, _, a, ok := parseRGBAColor(s.CodeBlock); ok && a >= 0.999 {
		onyxWell = s.CodeBlock
	}
	decls.setImp("--onyx-frame", s.Shell)
	decls.setImp("--onyx-well", onyxWell)
	decls.setImp("--onyx-raised", s.Card)
	decls.setImp("--onyx-selected", s.SidebarSecondary)
	decls.setImp("--onyx-key", s.Secondary)
	decls.setImp("--home-glow", "transparent")
}

func hostSharedBlock(themeID string, p ThemePalette) string {
	var blocks []string
	var decls []string
	if v := strings.TrimSpace(p.Typography.Display); v != "" {
		decls = append(decls, fmt.Sprintf("  --ag-font-display: %s;", v))
	}
	if v := p.Typography.NumFont; v != "" {
		decls = append(decls, fmt.Sprintf("  --ag-theme-num-font: %s;", v))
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
	barRad := p.Radius.Bar
	pillRad := p.Radius.Pill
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

func hostModeBlocks(themeID, mode string, m ModePalette) string {
	isDark := mode == "dark"
	s := m.Surfaces
	ink := m.Ink
	br := m.Brand
	bd := m.Borders
	sh := m.Shadows

	secondaryHover := fmt.Sprintf("color-mix(in srgb, %s 88%%, %s)", s.Secondary, ink.Foreground)

	decls := newCSSDeclList(240)
	applyHostTokens(decls, m, isDark)

	// AgyTheme semantic, surface, dialog, and control tokens (active consumers only).
	decls.set("--ag-solid-secondary", s.Secondary)
	decls.set("--ag-solid-muted", s.Muted)
	decls.set("--ag-accent", br.Accent)
	decls.set("--ag-icon-accent", br.IconAccent)
	decls.set("--ag-hairline", bd.Hairline)
	decls.set("--ag-hairline-strong", bd.HairlineStrong)
	decls.set("--ag-heading-fg", ink.Heading)
	decls.set("--ag-prose-fg", ink.Secondary)
	decls.set("--ag-strong-fg", ink.Strong)
	decls.set("--ag-link-hover", br.LinkHover)
	decls.set("--ag-link-underline", m.Markdown.LinkUnderline)

	// Scoped dialog, form-control, segmented, and choice-card open slots.
	ctrl := m.Controls
	decls.set("--ag-dialog-bg", s.DialogBg)
	decls.set("--ag-dialog-sidebar-bg", s.DialogSidebar)
	decls.set("--ag-dialog-card-bg", s.DialogCard)
	decls.set("--ag-ctrl-bg", s.ControlBg)
	decls.set("--ag-ctrl-hover-bg", s.ControlHoverBg)
	decls.set("--ag-seg-track-bg", s.SegTrack)
	decls.set("--ag-seg-active-bg", s.SegActiveBg)
	decls.set("--ag-seg-active-fg", ctrl.SegActiveFg)
	decls.set("--ag-seg-active-shadow", sh.SegActive)
	decls.set("--ag-choice-bg", s.ChoiceBg)
	decls.set("--ag-choice-hover-bg", s.ChoiceHoverBg)
	decls.set("--ag-choice-selected-bg", s.ChoiceSelectedBg)
	decls.set("--ag-choice-selected-fg", ctrl.ChoiceSelectedFg)
	decls.set("--ag-choice-selected-shadow", sh.ChoiceSelected)
	decls.set("--ag-switch-track-bg", ctrl.SwitchTrackBg)
	decls.set("--ag-switch-thumb-bg", ctrl.SwitchThumbBg)
	decls.set("--ag-switch-checked-bg", ctrl.SwitchCheckedBg)
	decls.set("--ag-slider-track-bg", ctrl.SliderTrackBg)
	decls.set("--ag-slider-fill-bg", ctrl.SliderFillBg)
	decls.set("--ag-focus-bg", ctrl.FocusBg)

	setOpt := decls.optional
	setOpt("--ag-md-line-height", m.Markdown.LineHeight)
	setOpt("--ag-md-tracking", m.Markdown.Tracking)
	setOpt("--ag-md-h-font", m.Markdown.HeadingFont)
	setOpt("--ag-md-h1-tracking", m.Markdown.H1Tracking)
	setOpt("--ag-md-h2-tracking", m.Markdown.H2Tracking)
	setOpt("--ag-md-h3-tracking", m.Markdown.H3Tracking)
	setOpt("--ag-md-link-offset", m.Markdown.LinkOffset)
	setOpt("--ag-md-link-style", m.Markdown.LinkDecorationStyle)
	setOpt("--ag-md-marker", m.Markdown.MarkerColor)
	setOpt("--ag-md-quote-radius", m.Markdown.QuoteRadius)
	setOpt("--ag-md-quote-padding", m.Markdown.QuotePadding)
	setOpt("--ag-md-quote-font", m.Markdown.QuoteFont)
	setOpt("--ag-md-quote-style", m.Markdown.QuoteStyle)
	setOpt("--ag-md-pre-radius", m.Markdown.PreRadius)
	setOpt("--ag-md-code-radius", m.Markdown.CodeRadius)
	setOpt("--ag-md-table-radius", m.Markdown.TableRadius)
	setOpt("--ag-md-th-weight", m.Markdown.TableHeadWeight)
	setOpt("--ag-md-cell-padding", m.Markdown.TableCellPadding)
	setOpt("--ag-md-th-transform", m.Markdown.TableHeadTransform)
	setOpt("--ag-md-th-tracking", m.Markdown.TableHeadTracking)
	setOpt("--ag-greeting-font", m.Markdown.GreetingFont)
	setOpt("--ag-greeting-weight", m.Markdown.GreetingWeight)
	setOpt("--ag-greeting-tracking", m.Markdown.GreetingTracking)
	setOpt("--ag-greeting-line-height", m.Markdown.GreetingLineHeight)
	setOpt("--ag-greeting-shadow", m.Markdown.GreetingShadow)

	decls.set("--ag-composer-outer-border", "transparent")
	decls.set("--ag-composer-focus-border", bd.Focus)
	decls.set("--ag-composer-top-bg", s.ComposerTop)
	decls.set("--ag-composer-card-bg", s.Composer)
	decls.set("--ag-composer-card-shadow", sh.Composer)
	decls.set("--ag-composer-card-focus-shadow", sh.ComposerFocus)
	decls.set("--ag-composer-ctrl-fg", ink.Secondary)
	decls.set("--ag-composer-ctrl-hover-bg", s.ComposerCtrlHover)
	decls.set("--ag-composer-ctrl-hover-fg", ink.Foreground)

	decls.set("--ag-disabled-bg", m.State.DisabledBg)
	decls.set("--ag-disabled-fg", m.State.DisabledFg)
	decls.set("--ag-send-btn-bg", ctrl.SendBg)
	decls.set("--ag-send-btn-fg", ctrl.SendFg)
	decls.set("--ag-send-btn-hover-bg", ctrl.SendHoverBg)
	decls.set("--ag-send-btn-active-bg", ctrl.SendActiveBg)
	setOpt("--ag-send-btn-hover-transform", ctrl.SendHoverTransform)
	setOpt("--ag-send-btn-active-transform", ctrl.SendActiveTransform)
	setOpt("--ag-send-btn-disabled-bg", ctrl.SendDisabledBg)
	setOpt("--ag-send-btn-disabled-fg", ctrl.SendDisabledFg)
	setOpt("--ag-voice-pill-radius", ctrl.VoicePillRadius)
	setOpt("--ag-voice-pill-shadow", ctrl.VoicePillShadow)
	decls.set("--ag-send-btn-border", "transparent")
	decls.set("--ag-send-btn-shadow", sh.Send)
	decls.set("--ag-send-btn-hover-shadow", sh.SendHover)
	decls.set("--ag-send-btn-active-shadow", sh.SendActive)
	decls.set("--ag-cancel-btn-bg", ctrl.CancelBg)
	decls.set("--ag-cancel-btn-hover-bg", ctrl.CancelHoverBg)
	decls.set("--ag-cancel-btn-fg", ctrl.CancelFg)
	decls.set("--ag-cancel-btn-hover-fg", ctrl.CancelHoverFg)
	setOpt("--ag-cancel-btn-radius", ctrl.CancelRadius)
	setOpt("--ag-cancel-btn-active-transform", ctrl.CancelActiveTransform)
	setOpt("--ag-scrollbar-size", ctrl.ScrollbarSize)
	setOpt("--ag-scrollbar-radius", ctrl.ScrollbarRadius)
	setOpt("--ag-menu-backdrop", ctrl.MenuBackdrop)
	setOpt("--ag-menu-check-color", ctrl.MenuCheckColor)

	decls.set("--ag-sidebar-selected-fg", ink.Foreground)
	decls.set("--ag-sidebar-selected-bg", s.SidebarSelected)
	decls.set("--ag-sidebar-hover-bg", s.SidebarHover)
	decls.set("--ag-sidebar-raised-bg", s.SidebarRaised)
	decls.set("--ag-sidebar-raised-hover-bg", s.SidebarRaisedHover)
	decls.set("--ag-subbtn-bg", s.Secondary)
	decls.set("--ag-subbtn-hover-bg", secondaryHover)

	decls.setImp("--ag-menu-bg", s.MenuBg)
	decls.set("--ag-menu-border", bd.Menu)
	decls.set("--ag-menu-shadow", sh.Menu)
	decls.set("--ag-menu-hover-bg", s.MenuHover)
	decls.set("--ag-menu-selected-bg", s.MenuSelected)
	decls.set("--ag-menu-item-fg", ink.Foreground)
	decls.set("--ag-tooltip-bg", s.TooltipBg)
	decls.set("--ag-tooltip-shadow", sh.Tooltip)

	decls.set("--ag-heading-rule", m.Markdown.HeadingRule)
	decls.set("--ag-inline-code-bg", s.InlineCodeBg)
	decls.set("--ag-inline-code-fg", ink.InlineCode)
	decls.set("--ag-codeblock-bg", s.CodeBlock)
	decls.set("--ag-codeblock-header-bg", s.CodeBlockHeader)
	decls.set("--ag-pre-shadow", m.Markdown.PreShadow)
	decls.set("--ag-blockquote-bg", s.BlockquoteBg)
	decls.set("--ag-quote-fg", ink.Secondary)
	decls.set("--ag-hr-line", m.Markdown.HrLine)
	if v := strings.TrimSpace(m.Markdown.HrBg); v != "" {
		decls.set("--ag-hr-bg", v)
	}
	decls.set("--ag-table-head-bg", s.TableHeadBg)
	decls.set("--ag-table-border", bd.Hairline)
	decls.set("--ag-table-rule-strong", m.Markdown.TableRuleStrong)
	if v := strings.TrimSpace(m.Markdown.TableStripe); v != "" {
		decls.set("--ag-table-stripe", v)
	}
	decls.set("--ag-table-row-hover", m.Markdown.TableRowHover)
	decls.set("--ag-user-bubble-bg", s.UserBubble)
	decls.set("--ag-scrollbar-thumb", ctrl.ScrollbarThumb)
	decls.set("--ag-scrollbar-thumb-hover", ctrl.ScrollbarHover)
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

	telDecls := newCSSDeclList(48)
	applyTelemetryTokens(telDecls, m, isDark)
	for _, k := range telDecls.order {
		decls.setLine(k, telDecls.lines[k])
	}

	decls.extensions(m)
	var blocks []string
	blocks = append(blocks, fmt.Sprintf("%s {\n%s\n}", nativeModeSelectors(themeID, mode, true), decls.join()))

	// Mirror telemetry tokens onto telemetry element scopes so they override 30-telemetry.css element-level defaults.
	blocks = append(blocks, fmt.Sprintf("%s {\n%s\n}", telemetryScopeSelectors(themeID, mode), telDecls.join()))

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

	return strings.Join(blocks, "\n\n")
}

func (r ResolvedTheme) HostTokenCSS() string {
	p := r.Palette
	return joinCSS(hostSharedBlock(r.ID, p), hostModeBlocks(r.ID, "light", p.Light), hostModeBlocks(r.ID, "dark", p.Dark))
}
