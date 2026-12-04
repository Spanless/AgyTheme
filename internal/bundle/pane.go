package bundle

import (
	"strings"
	"sync"
)

var (
	paneStyles    = []string{"styles/30-telemetry.css", "pane/dock.css", "pane/pane.css"}
	paneScripts   = []string{"runtime/45-telemetry-render.js", "pane/dock-render.js", "pane/pane.js"}
	paneAssets    = append(append([]string{}, paneStyles...), paneScripts...)
	studioStyles  = []string{"studio/studio.css"}
	studioScripts = []string{"studio/studio.js"}
	studioAssets  = append(append([]string{}, studioStyles...), studioScripts...)
)

type PanePage struct {
	src  Source
	mu   sync.RWMutex
	sig  string
	page []byte
}

func NewPanePage(src Source) *PanePage { return &PanePage{src: src} }

func (p *PanePage) Source() Source { return p.src }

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
		p.page = buildHTMLPage(p.src, "用量统计", paneStyles, paneScripts)
		p.sig = sig
	}
	return p.page
}

type StudioPage struct {
	src  Source
	mu   sync.RWMutex
	sig  string
	page []byte
}

func NewStudioPage(src Source) *StudioPage { return &StudioPage{src: src} }

func (p *StudioPage) Bytes() []byte {
	if p.src.Dir == "" {
		p.mu.RLock()
		if p.page != nil {
			page := p.page
			p.mu.RUnlock()
			return page
		}
		p.mu.RUnlock()
	}
	sig := p.src.sig(studioAssets)
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.page == nil || sig != p.sig {
		p.page = buildHTMLPage(p.src, "AgyTheme Studio", studioStyles, studioScripts)
		p.sig = sig
	}
	return p.page
}

func buildHTMLPage(src Source, title string, styles, scripts []string) []byte {
	var b strings.Builder
	b.WriteString("<!doctype html>\n<html lang=\"zh-CN\" data-ag-page-type=\"plugin\">\n<head>\n<meta charset=\"utf-8\">\n" +
		"<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>" + title + "</title>\n<style>\n")
	for _, name := range styles {
		if css := src.read(name); css != "" {
			b.WriteString(inertIn(css, "</style"))
			b.WriteString("\n")
		}
	}
	b.WriteString("</style>\n</head>\n<body>\n<script>\n(function () {\n")
	for _, name := range scripts {
		if js := src.read(name); js != "" {
			b.WriteString(inertIn(js, "</script"))
			b.WriteString("\n")
		}
	}
	b.WriteString("})();\n</script>\n</body>\n</html>\n")
	return []byte(b.String())
}

// Escape closing tags so inlined JS/CSS cannot terminate the enclosing element.
func inertIn(s, closeTag string) string {
	return strings.ReplaceAll(s, closeTag, "<\\/"+closeTag[2:])
}
