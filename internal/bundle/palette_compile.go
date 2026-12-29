package bundle

import (
	"fmt"
	"regexp"
	"sort"
	"strings"
)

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

func (l *cssDeclList) join() string {
	out := make([]string, len(l.order))
	for i, k := range l.order {
		out[i] = l.lines[k]
	}
	return strings.Join(out, "\n")
}

func (l *cssDeclList) value(k string) string {
	return strings.TrimSuffix(strings.TrimSuffix(strings.TrimPrefix(l.lines[k], "  "+k+": "), ";"), " !important")
}

func (l *cssDeclList) optional(k, v string) {
	if strings.TrimSpace(v) != "" {
		l.set(k, v)
	}
}

func (l *cssDeclList) vars(list []cssVar) {
	for _, v := range list {
		l.set(v.name, v.value)
	}
}

var themeExtRefRe = regexp.MustCompile(`--theme-[A-Za-z0-9_-]+`)

// reachableExtensions returns the transitive subset of --theme-* custom properties
// referenced anywhere in seeds so Host-only megabyte data URIs are not duplicated
// into Dock, Studio, or Swarm documents.
func reachableExtensions(light, dark map[string]string, seeds ...string) map[string]bool {
	keep := make(map[string]bool)
	if len(light) == 0 && len(dark) == 0 {
		return keep
	}
	var queue []string
	enqueue := func(text string) {
		for _, match := range themeExtRefRe.FindAllString(text, -1) {
			if keep[match] {
				continue
			}
			_, inL := light[match]
			_, inD := dark[match]
			if inL || inD {
				keep[match] = true
				queue = append(queue, match)
			}
		}
	}
	for _, s := range seeds {
		if s != "" {
			enqueue(s)
		}
	}
	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		if v := light[cur]; v != "" {
			enqueue(v)
		}
		if v := dark[cur]; v != "" {
			enqueue(v)
		}
	}
	return keep
}

func (l *cssDeclList) extensions(m ModePalette, keep map[string]bool) {
	keys := make([]string, 0, len(m.Extensions))
	for k := range m.Extensions {
		if keep != nil && !keep[k] {
			continue
		}
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		l.set(k, m.Extensions[k])
	}
}

// Only Studio and Dock own their entire document and inherit tokens from html.
func (r ResolvedTheme) frameCSS(shared *cssDeclList, descendants string, keep map[string]bool, emit func(*cssDeclList, ModePalette, bool)) string {
	var blocks []string
	root := fmt.Sprintf("html[data-ag-theme=%q]", r.ID)
	if len(shared.order) > 0 {
		selector := root
		if descendants != "" {
			selector += ",\n" + root + " " + descendants
		}
		blocks = append(blocks, selector+" {\n"+shared.join()+"\n}")
	}
	for _, mode := range []string{"light", "dark"} {
		dark := mode == "dark"
		m := r.Palette.Light
		selector := root + `:not([data-ag-theme-mode="dark"])`
		if dark {
			m = r.Palette.Dark
			selector = root + `[data-ag-theme-mode="dark"]`
		}
		d := newCSSDeclList(96)
		d.set("color-scheme", mode)
		frameBase(d, m, keep)
		emit(d, m, dark)
		if descendants != "" {
			selector += ",\n" + selector + " " + descendants
		}
		blocks = append(blocks, selector+" {\n"+d.join()+"\n}")
	}
	return joinCSS(blocks...)
}

// frameBase holds what every plugin page gets, including the theme's own reachable --theme-* variables.
func frameBase(d *cssDeclList, m ModePalette, keep map[string]bool) {
	d.set("--background", m.Surfaces.Background)
	d.set("--card", m.Surfaces.Card)
	d.set("--foreground", m.Ink.Foreground)
	d.set("--muted-foreground", m.Ink.Muted)
	d.set("--ag-scrollbar-thumb", m.Controls.ScrollbarThumb)
	d.set("--ag-scrollbar-thumb-hover", m.Controls.ScrollbarHover)
	d.extensions(m, keep)
}

func frameControls(d *cssDeclList, m ModePalette) {
	d.set("--ag-disabled-bg", m.State.DisabledBg)
	d.set("--ag-disabled-fg", m.State.DisabledFg)
	d.set("--ag-focus-bg", m.Controls.FocusBg)
}

func accentTint(m ModePalette, dark bool) string {
	strength := "11%"
	if dark {
		strength = "16%"
	}
	return fmt.Sprintf("color-mix(in srgb, %s %s, transparent)", m.Brand.Accent, strength)
}
