package bundle

import (
	"fmt"
	"regexp"
	"strings"
)

var (
	// RequiredIconSlots enumerates the 21 dual-tone mask slots consumed by 25-icons.css.
	RequiredIconSlots = []string{
		"--ag-ico-sidebar-toggle",
		"--ag-ico-nav-back",
		"--ag-ico-nav-forward",
		"--ag-ico-search",
		"--ag-ico-new-chat",
		"--ag-ico-automation",
		"--ag-ico-skills",
		"--ag-ico-studio",
		"--ag-ico-folder",
		"--ag-ico-filter",
		"--ag-ico-pin",
		"--ag-ico-settings",
		"--ag-ico-panel-right",
		"--ag-ico-more",
		"--ag-ico-local",
		"--ag-ico-branch",
		"--ag-ico-attach",
		"--ag-ico-shield",
		"--ag-ico-mic",
		"--ag-ico-send",
		"--ag-ico-stop",
	}

	externalURLRe = regexp.MustCompile(`(?i)url\(\s*['"]?\s*(?:https?:|//)`)
	cssImportRe   = regexp.MustCompile(`(?i)@import\b`)
	cssHasRe      = regexp.MustCompile(`(?i):has\s*\(`)
)

func hasDisallowedExternalURL(val string) bool {
	return externalURLRe.MatchString(val)
}

// ValidateThemeCSS enforces safety and performance invariants on theme CSS files
// (both built-in and user drop-in packs).
func ValidateThemeCSS(themeID, fileName, css string) error {
	if strings.TrimSpace(css) == "" {
		return nil
	}
	if cssImportRe.MatchString(css) {
		return fmt.Errorf("theme %q %s must not contain @import rules", themeID, fileName)
	}
	if hasDisallowedExternalURL(css) {
		return fmt.Errorf("theme %q %s must not reference external http(s) URLs", themeID, fileName)
	}
	if cssHasRe.MatchString(css) {
		return fmt.Errorf("theme %q %s must not use expensive :has() selectors", themeID, fileName)
	}
	if strings.Contains(strings.ToLower(css), "</style") {
		return fmt.Errorf("theme %q %s contains disallowed </style sequence", themeID, fileName)
	}
	return nil
}

// ValidateIconsCSS checks that a non-empty icons.css defines all 21 required --ag-ico-* slots.
func ValidateIconsCSS(themeID, css string) error {
	if strings.TrimSpace(css) == "" {
		return nil
	}
	if err := ValidateThemeCSS(themeID, "icons.css", css); err != nil {
		return err
	}
	var missing []string
	for _, slot := range RequiredIconSlots {
		if !strings.Contains(css, slot) {
			missing = append(missing, slot)
		}
	}
	if len(missing) > 0 {
		return fmt.Errorf("theme %q icons.css missing %d required icon slot(s): %s", themeID, len(missing), strings.Join(missing, ", "))
	}
	return nil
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
  background: var(--ag-dk-pill-active-bg);
}

html[data-ag-theme="%s"] #ag-telemetry-hover {
  border: none;
  isolation: isolate;
}`, themeID, themeID, themeID, themeID, themeID)
}

// CompileStudioTraitsCSS compiles generic Studio borderless behavior on html root.
// Mode-level Studio surface overrides (appBg, topbarBg, toastBg, toastErrBg, swThumbBg)
// are compiled as CSS custom properties in CompilePaletteCSS so .ag-st-toast.is-err and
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
