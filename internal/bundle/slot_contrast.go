package bundle

import (
	"fmt"
	"slices"
	"strconv"
	"strings"
)

// expandVars replaces var() with the values a page defines. It reports false when one of them is unknown.
func expandVars(value string, lookup func(string) string, depth int) (string, bool) {
	start := strings.Index(value, "var(")
	if start < 0 {
		return value, true
	}
	open, end := 0, -1
	for i := start + 3; i < len(value) && end < 0; i++ {
		switch value[i] {
		case '(':
			open++
		case ')':
			if open--; open == 0 {
				end = i
			}
		}
	}
	if end < 0 || depth > 16 {
		return "", false
	}
	name, fallback, _ := strings.Cut(value[start+4:end], ",")
	inner := pickStr(lookup(strings.TrimSpace(name)), strings.TrimSpace(fallback))
	if inner == "" {
		return "", false
	}
	inner, ok := expandVars(inner, lookup, depth+1)
	if !ok {
		return "", false
	}
	rest, ok := expandVars(value[end+1:], lookup, depth)
	return value[:start] + inner + rest, ok
}

// cssTopFields splits s on whitespace outside parentheses so calc(...) and clamp(...) stay intact.
func cssTopFields(s string) (out []string) {
	depth, start := 0, -1
	for i := 0; i < len(s); i++ {
		switch s[i] {
		case '(':
			if start < 0 {
				start = i
			}
			depth++
		case ')':
			if depth > 0 {
				depth--
			}
		case ' ', '\t', '\n', '\r':
			if depth == 0 {
				if start >= 0 {
					out = append(out, s[start:i])
					start = -1
				}
				continue
			}
		default:
			if start < 0 {
				start = i
			}
		}
	}
	if start >= 0 {
		out = append(out, s[start:])
	}
	return out
}

func isThinCSSLength(size string) bool {
	s := strings.TrimSpace(size)
	if strings.HasPrefix(strings.ToLower(s), "clamp(") && strings.HasSuffix(s, ")") {
		parts := cssList(s[6 : len(s)-1])
		if len(parts) == 3 {
			s = strings.TrimSpace(parts[2])
		}
	}
	n, err := strconv.ParseFloat(strings.TrimSuffix(s, "px"), 64)
	return err == nil && n <= 12
}

// thinLayer reports whether a background layer is a line along an edge, too thin for text to sit on.
func thinLayer(layer string) bool {
	depth, slash := 0, -1
	for i, c := range layer {
		switch c {
		case '(':
			depth++
		case ')':
			depth--
		case '/':
			if depth == 0 {
				slash = i
			}
		}
	}
	if slash < 0 {
		return false
	}
	tail := cssTopFields(layer[slash+1:])
	once := slices.Contains(tail, "no-repeat")
	return len(tail) > 1 && (isThinCSSLength(tail[0]) && (once || slices.Contains(tail, "repeat-y")) ||
		isThinCSSLength(tail[1]) && (once || slices.Contains(tail, "repeat-x")))
}

// slotPage is what the contrast check knows about one document before any slot is painted.
type slotPage struct {
	name    string
	has     func(slotScope) bool
	tokens  func(*slotCatalog, *cssDeclList, ModePalette, bool)
	surface func(ModePalette) string
	places  func(*slotCatalog) []tokenPlace
}

var slotPages = []slotPage{
	{"window", func(s slotScope) bool { return s == slotAnywhere || s == slotShell }, func(cat *slotCatalog, d *cssDeclList, m ModePalette, dark bool) {
		applyHostTokens(d, m, dark)
		setTokenVars(d, m)
		places := cat.hostPlaces()
		if len(places) > 0 {
			setPlaceVars(d, places[0], m, dark)
		}
		d.set("--ag-accent", m.Brand.Accent)
	}, func(m ModePalette) string { return m.Surfaces.Background }, (*slotCatalog).hostPlaces},
	{"usage dock", func(s slotScope) bool { return s == slotDock }, dockModeTokensIn, func(m ModePalette) string { return solidOr(m.Dock.Bg, m.Surfaces.Background) }, (*slotCatalog).dockPlaces},
	{"Studio", func(s slotScope) bool { return s == slotStudio }, func(cat *slotCatalog, d *cssDeclList, m ModePalette, dark bool) {
		studioModeTokensIn(cat, d, m, dark)
		d.set("--st-accent", m.Brand.Accent)
	}, func(m ModePalette) string { return m.Surfaces.Background }, (*slotCatalog).studioPlaces},
}

// slotGround is one enclosing surface (tokenPlace) that text can sit on, isolated from unrelated surfaces.
type slotGround struct {
	name        string
	value       func(string) string
	under       []rgb
	inks        []string
	fills       [][]string
	covered     map[string]bool
	unknownInk  bool
	unknownFill bool
}

func (g slotGround) paints(fill string) (out [][]string, ok bool) {
	fill, ok = expandVars(fill, g.value, 0)
	if !ok {
		return nil, false
	}
	rawLayers := cssList(fill)
	kept := slices.DeleteFunc(slices.Clone(rawLayers), thinLayer)
	if len(rawLayers) > 0 && len(kept) == 0 {
		for _, u := range g.under {
			out = append(out, []string{u.hex()})
		}
		return out, len(out) > 0
	}
	layers := strings.Join(kept, ", ")
	for _, u := range g.under {
		colors := controlBackgroundColors(layers, u.r, u.g, u.b, true)
		if len(colors) == 0 {
			return nil, false
		}
		out = append(out, colors)
	}
	return out, true
}

// slotReader holds per-ground contrast state for one document in one mode.
type slotReader struct {
	cat     *slotCatalog
	m       ModePalette
	grounds []slotGround
}

func (page slotPage) reader(cat *slotCatalog, m ModePalette, dark bool, p ThemePalette) *slotReader {
	vars := newCSSDeclList(240)
	frameBase(vars, m, nil)
	page.tokens(cat, vars, m, dark)
	r := &slotReader{cat: cat, m: m}
	pr, pg, pb, _ := resolveRGBOver(page.surface(m), 0, 0, 0)
	base := rgb{pr, pg, pb}
	for _, place := range page.places(cat) {
		own := newCSSDeclList(8)
		setPlaceVars(own, place, m, dark)
		surface, _, _ := place.on(m)
		surface = solidOr(surface, page.surface(m))
		sr, sg, sb, _ := resolveRGBOver(surface, pr, pg, pb)
		g := slotGround{
			name: place.name,
			value: func(name string) string {
				if v := own.value(name); v != "" {
					return v
				}
				v := vars.value(name)
				if full, ok := expandVars(v, vars.value, 1); ok {
					return full
				}
				return v
			},
			under: []rgb{base, {sr, sg, sb}},
			inks:  []string{m.Ink.Foreground},
			fills: [][]string{{surface}},
		}
		// carveIn removes every element matched by an explicit child. A
		// subset (e.g. settings inside a dialog) still leaves the parent
		// responsible for the rest of the surface.
		if place.sel != "" {
			for id := range p.Slots {
				child := cat.byName(id)
				if child != nil && child.parent != "" && child.at == place.sel+" *" && cat.sitsOn(child) == place.name {
					put(&g.covered, child.parent, true)
				}
			}
		}
		for idx, cid := range place.containers {
			cdef := cat.byName(cid)
			if cdef == nil {
				continue
			}
			cspec, cfrom := p.resolveIn(cat, cdef)
			if len(cfrom) == 0 {
				continue
			}
			if cspec.Ink != "" {
				if ink, ok := expandVars(cspec.Ink, g.value, 0); !ok {
					g.unknownInk = true
				} else if _, ok := paintStop(ink); !ok {
					g.unknownInk = true
				} else if idx == 0 {
					g.inks = []string{ink}
				} else if !slices.Contains(g.inks, ink) {
					g.inks = append(g.inks, ink)
				}
			}
			if cspec.Fill == "" {
				continue
			}
			fills, ok := g.paints(cspec.Fill)
			if !ok {
				g.unknownFill = true
				continue
			}
			if idx == 0 && !strings.EqualFold(strings.TrimSpace(cspec.Fill), "transparent") {
				g.fills = fills
				var nextUnder []rgb
				for _, fset := range fills {
					for _, col := range fset {
						if c, ok := parseRGB(col); ok && !slices.Contains(nextUnder, c) {
							nextUnder = append(nextUnder, c)
						}
					}
				}
				if len(nextUnder) > 0 {
					g.under = nextUnder
				}
			} else {
				for _, f := range fills {
					if !slices.ContainsFunc(g.fills, func(existing []string) bool { return slices.Equal(existing, f) }) {
						g.fills = append(g.fills, f)
					}
				}
			}
		}
		r.grounds = append(r.grounds, g)
	}
	return r
}

// on lists the enclosing surface(s) a slot sits on.
func (r *slotReader) on(def *slotDef) []slotGround {
	target := r.cat.sitsOn(def)
	if target != "" {
		for _, g := range r.grounds {
			if g.name == target {
				if g.covered[def.name] {
					return nil
				}
				return []slotGround{g}
			}
		}
	}
	// General host controls appear on primary reading/chrome surfaces, never inside user bubbles or code blocks.
	if def.scope == slotAnywhere || def.scope == slotShell {
		var out []slotGround
		for _, g := range r.grounds {
			if g.covered[def.name] {
				continue
			}
			if g.name == "page" || g.name == "sidebar" || g.name == "menu" || g.name == "dialog" {
				out = append(out, g)
			}
		}
		return out
	}
	for _, g := range r.grounds {
		if g.covered[def.name] {
			return slices.DeleteFunc(slices.Clone(r.grounds), func(g slotGround) bool { return g.covered[def.name] })
		}
	}
	return r.grounds
}

// ratio returns the contrast of ink on fill over def's enclosing ground(s).
// Only browser-only pictures or dynamic CSS expressions on def's own ground are skipped.
func (r *slotReader) ratio(def *slotDef, ink, fill string) (float64, bool) {
	got, _, known := r.minimumContrast(def, ink, fill)
	return got, known
}

func (r *slotReader) minimumContrast(def *slotDef, ink, fill string) (minimum float64, place string, known bool) {
	if ink == "" && def.ownInk {
		return 0, "", false
	}
	if fill == "" && def.accent {
		return 0, "", false
	}
	minimum = 21
	for _, g := range r.on(def) {
		inks := g.inks
		switch {
		case ink != "":
			color, ok := expandVars(ink, g.value, 0)
			if !ok {
				continue
			}
			inks = []string{color}
		case def.kind == "buttonPrimary":
			inks = []string{r.m.Brand.PrimaryForeground, r.m.Brand.AccentForeground}
		case g.unknownInk:
			continue
		}

		fills := g.fills
		if fill != "" {
			var ok bool
			if fills, ok = g.paints(fill); !ok {
				continue
			}
		} else if g.unknownFill {
			continue
		}

		for _, candidateInk := range inks {
			text, ok := paintStop(candidateInk)
			if !ok {
				continue
			}
			for _, colors := range fills {
				for _, color := range colors {
					on, ok := parseRGB(color)
					if !ok {
						continue
					}
					over := rgb{text.r, text.g, text.b}.over(text.a, on)
					ratio := contrastRatioRGB(over.r, over.g, over.b, on.r, on.g, on.b)
					if !known || ratio < minimum {
						minimum, place, known = ratio, g.name, true
					}
				}
			}
		}
	}
	if !known {
		return 0, "", false
	}
	return minimum, place, true
}

// resolveSlotContrast chooses one mix for both modes. Only generated
// fills may change. The same choice is used by CSS and by nested followers.
func (p *ThemePalette) resolveSlotContrast(id string, cat *slotCatalog) error {
	p.followMix = make(map[string]int)
	readers := p.slotReadersIn(cat)
	check := func(def *slotDef, spec SlotSpec, from []string) error {
		for i, r := range readers(def.scope) {
			mode := "light"
			if i == 1 {
				mode = "dark"
			}
			if err := r.checkContrast(id, mode, def, spec, from); err != nil {
				return err
			}
		}
		return nil
	}
	for _, def := range cat.followers {
		if def.exact || def.fillOnly || def.noText || def.svg != "" {
			continue
		}
		spec, from := p.resolveIn(cat, def)
		if len(from) == 0 || !strings.HasPrefix(from[0], slotFollows) {
			continue
		}
		for mix := defaultFollowMix; mix > 0 && check(def, spec, from) != nil; mix -= 10 {
			p.followMix[def.name] = mix - 10
			spec, from = p.resolveIn(cat, def)
			// A follower may itself be a container for other text.
			readers = p.slotReadersIn(cat)
		}
	}
	for i := range cat.table {
		def := &cat.table[i]
		if _, own := p.Slots[def.name]; def.fillOnly || def.noText || def.svg != "" || def.parent != "" && !own {
			continue
		}
		spec, from := p.resolveIn(cat, def)
		if len(from) == 0 {
			continue
		}
		if err := check(def, spec, from); err != nil {
			return err
		}
	}
	return nil
}

func (r *slotReader) checkContrast(id, mode string, def *slotDef, spec SlotSpec, from []string) error {
	if def.slides(spec) && spec.Slide.Invert {
		for _, g := range r.on(def) {
			fill, _ := expandVars(spec.Fill, g.value, 0)
			if track, ok := paintStop(fill); !ok || track.a < 1 {
				return fmt.Errorf("theme %q (%s) slots.%s needs an opaque color as fill, slide.invert turns it into its opposite, written in %s", id, mode, def.name, strings.Join(from, " + "))
			}
		}
	}
	check := func(state string, paint SlotPaint) error {
		judge := func(what, ink string, minRatio float64) error {
			got, place, known := r.minimumContrast(def, ink, pickStr(paint.Fill, spec.Fill))
			if !known || got >= minRatio {
				return nil
			}
			return fmt.Errorf("theme %q (%s) slots.%s%s %s contrast %.2f:1 is below WCAG %.1f:1, on %s, written in %s",
				id, mode, def.name, state, what, got, minRatio, place, strings.Join(from, " + "))
		}
		if paint.InkMuted != "" {
			if err := judge("inkMuted", paint.InkMuted, minNonTextContrast); err != nil {
				return err
			}
		}
		if paint.Ink+paint.Fill == "" {
			return nil
		}
		minText := MinWCAGContrast
		if def.kind == "label" {
			minText = minNonTextContrast
		}
		return judge("text", pickStr(paint.Ink, spec.Ink), minText)
	}
	if err := check("", spec.SlotPaint); err != nil {
		return err
	}
	for _, state := range slotStateOrder {
		if s := *spec.state(state); s != nil {
			if err := check("."+state, *s); err != nil {
				return err
			}
		}
	}
	return nil
}

func (p ThemePalette) slotReadersIn(cat *slotCatalog) func(slotScope) []*slotReader {
	built := map[string][]*slotReader{}
	return func(scope slotScope) []*slotReader {
		for _, page := range slotPages {
			if page.has(scope) {
				if built[page.name] == nil {
					built[page.name] = []*slotReader{page.reader(cat, p.Light, false, p), page.reader(cat, p.Dark, true, p)}
				}
				return built[page.name]
			}
		}
		return nil
	}
}
