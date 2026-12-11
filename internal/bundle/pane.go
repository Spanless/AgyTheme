package bundle

import (
	"html"
	"regexp"
	"strings"
	"sync"

	agytheme "github.com/Spanless/AgyTheme"
)

var (
	paneStyles       = []string{"styles/30-telemetry.css", "pane/dock.css", "pane/pane.css"}
	paneScripts      = []string{"runtime/45-telemetry-render.js", "pane/dock-render.js", "pane/pane.js"}
	paneAssets       = append(append([]string{}, paneStyles...), paneScripts...)
	studioStyles     = []string{"studio/00-tokens.css", "studio/10-gallery.css", "studio/20-settings.css"}
	studioMCPScripts = []string{
		"studio/mcp-app-sdk.js",
		"runtime/23-live-scene-gl.js",
		"studio/00-state.js",
		"studio/10-scene-engine.js",
		"studio/20-dom.js",
		"studio/30-gallery.js",
		"studio/40-settings.js",
		"studio/50-boot.js",
	}
	studioMCPAssets  = append(append([]string{}, studioStyles...), studioMCPScripts...)
)

type PanePage struct {
	src  Source
	mu   sync.RWMutex
	sig  string
	page []byte
}

func NewPanePage(src Source) *PanePage { return &PanePage{src: src} }

func (p *PanePage) Bytes() []byte {
	if p.src.Dir == "" {
		p.mu.RLock()
		if p.page != nil {
			page := p.page
			p.mu.RUnlock()
			return page
		}
		p.mu.RUnlock()
	}
	sig := p.src.sig(paneAssets)
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.page == nil || sig != p.sig {
		p.page = buildHTMLPage(p.src, "用量统计", "", "", "", paneStyles, paneScripts)
		p.sig = sig
	}
	return p.page
}

type StudioPage struct {
	src     Source
	mu      sync.RWMutex
	mcpSig  string
	mcpPage []byte
}

func NewStudioPage(src Source) *StudioPage { return &StudioPage{src: src} }

func studioSigFiles(src Source, base []string) []string {
	if src.Dir == "" {
		return base
	}
	themeFiles := src.listThemeFiles()
	out := make([]string, 0, len(base)+len(themeFiles))
	out = append(out, base...)
	for _, f := range themeFiles {
		if strings.HasSuffix(f, "/hook.js") || strings.HasSuffix(f, "/palette.json") {
			out = append(out, f)
		}
	}
	return out
}

func CompileStudioPreviewTokens(src Source) string {
	packs := src.DiscoverThemes()
	if len(packs) == 0 {
		return ""
	}
	var b strings.Builder
	writeMode := func(id, mode string, p ThemePalette, m ModePalette) {
		composer := strings.TrimSpace(m.Surfaces.Composer)
		if composer == "" {
			composer = m.Surfaces.Popover
		}
		if composer == "" {
			composer = m.Surfaces.Card
		}
		veil := strings.TrimSpace(m.Veil.Shell)
		if veil == "" {
			veil = "100%"
		}
		veilEnd := strings.TrimSpace(m.Veil.ShellEnd)
		if veilEnd == "" {
			veilEnd = veil
		}
		sbSel := pickStr(m.ArtChrome.SbSelected, m.Extra["--ag-art-sb-selected"], m.Surfaces.SidebarSelected, m.Extra["--ag-sidebar-selected-bg"], m.Surfaces.SidebarSecondary)
		sbRaised := pickStr(m.ArtChrome.SbRaised, m.Extra["--ag-art-sb-raised"], composer)
		sendBg := pickStr(m.Controls.SendBg, m.Extra["--ag-send-btn-bg"], m.Brand.Primary)
		sendFg := pickStr(m.Controls.SendFg, m.Extra["--ag-send-btn-fg"], m.Brand.PrimaryForeground, m.Brand.AccentForeground)
		border := strings.TrimSpace(m.Borders.Border)
		if border == "" {
			border = "rgba(128, 128, 128, 0.14)"
		}
		hairline := strings.TrimSpace(m.Borders.Hairline)
		if hairline == "" {
			hairline = border
		}
		crestBg := pickStr(m.Crest.Bg, m.Extra["--ag-composer-crest-bg"])
		b.WriteString(".ag-st-stage[data-scene-theme=\"")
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
		b.WriteString("  --sk-sb-sel: " + sbSel + ";\n")
		b.WriteString("  --sk-sb-raised: " + sbRaised + ";\n")
		if v := strings.TrimSpace(m.Shadows.Composer); v != "" {
			b.WriteString("  --sk-composer-shadow: " + v + ";\n")
		}
		if v := strings.TrimSpace(m.Shadows.Send); v != "" {
			b.WriteString("  --sk-send-shadow: " + v + ";\n")
		}
		if v := strings.TrimSpace(p.Radius.Composer); v != "" {
			b.WriteString("  --sk-composer-rad: " + v + ";\n")
		}
		if v := strings.TrimSpace(p.Radius.Send); v != "" {
			b.WriteString("  --sk-send-rad: " + v + ";\n")
		}
		if v := strings.TrimSpace(p.Typography.Display); v != "" {
			b.WriteString("  --sk-font-display: " + v + ";\n")
		}
		if crestBg != "" {
			b.WriteString("  --sk-crest-bg: " + crestBg + ";\n")
		}
		b.WriteString("}\n")
	}
	for _, pack := range packs {
		if pack.Palette == nil {
			continue
		}
		writeMode(pack.Manifest.ID, "light", *pack.Palette, pack.Palette.Light)
		writeMode(pack.Manifest.ID, "dark", *pack.Palette, pack.Palette.Dark)
	}
	return b.String()
}

func compileStudioSceneHooks(src Source) string {
	var hooksCode string
	if src.isEmbeddedThemesOnly() {
		_, _, _, hooksCode = loadEmbeddedAllThemes(src)
	} else {
		hooksCode = compileThemeHooks(src.DiscoverThemes())
	}
	if strings.TrimSpace(hooksCode) == "" {
		return ""
	}
	return "var THEME_HOOKS = Object.create(null);\n" + hooksCode + "window.__AG_STUDIO_SCENE_HOOKS__ = THEME_HOOKS;\n"
}

func (p *StudioPage) MCPBytes() []byte {
	return p.MCPBytesWithSource(p.src)
}

func (p *StudioPage) MCPBytesWithSource(src Source) []byte {
	if src.FS == nil {
		src = p.src
	}
	if src.isEmbeddedThemesOnly() {
		p.mu.RLock()
		if p.mcpPage != nil && p.mcpSig == "embedded" {
			page := p.mcpPage
			p.mu.RUnlock()
			return page
		}
		p.mu.RUnlock()
	}
	sig := src.sig(studioSigFiles(src, studioMCPAssets))
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.mcpPage == nil || sig != p.mcpSig {
		extraMeta := "<meta name=\"ag-studio-transport\" content=\"mcp-app\">\n" +
			"<meta name=\"ag-version\" content=\"" + html.EscapeString(agytheme.Version) + "\">\n"
		p.mcpPage = buildHTMLPage(
			src,
			"AgyTheme Studio",
			extraMeta,
			CompileStudioPreviewTokens(src),
			compileStudioSceneHooks(src),
			studioStyles,
			studioMCPScripts,
		)
		p.mcpSig = sig
	}
	return p.mcpPage
}

func buildHTMLPage(src Source, title, extraMeta, extraStyle, preambleScript string, styles, scripts []string) []byte {
	var b strings.Builder
	b.WriteString("<!doctype html>\n<html lang=\"zh-CN\" data-ag-page-type=\"plugin\">\n<head>\n<meta charset=\"utf-8\">\n" +
		"<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n" +
		"<meta name=\"color-scheme\" content=\"light dark\">\n" + extraMeta + "<title>" + title + "</title>\n<style>\n")
	for _, name := range styles {
		if css := src.read(name); css != "" {
			b.WriteString(inertIn(css, inertStyleRe))
			b.WriteString("\n")
		}
	}
	if extraStyle != "" {
		b.WriteString(inertIn(extraStyle, inertStyleRe))
		b.WriteString("\n")
	}
	// Keep mode/theme bootstrap inside the single <script> tag to satisfy strict single-tag escaping tests.
	b.WriteString("</style>\n</head>\n<body>\n<script>\n(function () {\n" +
		"try{var _sp=new URLSearchParams(window.location.search||''),_m=_sp.get('mode'),_t=_sp.get('theme');" +
		"if(_m!=='dark'&&_m!=='light')_m=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';" +
		"document.documentElement.setAttribute('data-ag-theme-mode',_m);document.documentElement.style.colorScheme=_m;" +
		"if(document.body)document.body.classList.toggle('dark',_m==='dark');" +
		"if(_t&&/^[a-zA-Z0-9_-]+$/.test(_t))document.documentElement.setAttribute('data-ag-theme',_t);}catch(_e){}\n")
	if preambleScript != "" {
		b.WriteString(inertIn(preambleScript, inertScriptRe))
		b.WriteString("\n")
	}
	for _, name := range scripts {
		if js := src.read(name); js != "" {
			b.WriteString(inertIn(js, inertScriptRe))
			b.WriteString("\n")
		}
	}
	b.WriteString("})();\n</script>\n</body>\n</html>\n")
	return []byte(b.String())
}

var (
	inertStyleRe  = regexp.MustCompile(`(?i)</style`)
	inertScriptRe = regexp.MustCompile(`(?i)</script`)
)

// Escape closing tags case-insensitively so inlined JS/CSS cannot terminate the enclosing element.
func inertIn(s string, re *regexp.Regexp) string {
	return re.ReplaceAllStringFunc(s, func(match string) string {
		return "<\\/" + match[2:]
	})
}
