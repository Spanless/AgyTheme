package bundle

import (
	"fmt"
	"math"
	"strings"
)

// PaletteTokens is the short way to color a theme. Three colors per mode are enough and the rest is derived.
//
// A color that works in one place can look wrong in another, so every place has its own surface token. States, lines
// and nested surfaces are then worked out from the surface they sit on, never copied across places. Any field
// written under base, state or components still wins.
type PaletteTokens struct {
	Background string `json:"background"`
	Foreground string `json:"foreground"`
	Primary    string `json:"primary"`
	Accent     string `json:"accent,omitempty"`
	Line       string `json:"line,omitempty"`
	Success    string `json:"success,omitempty"`
	Warning    string `json:"warning,omitempty"`
	Error      string `json:"error,omitempty"`

	Sidebar  string `json:"sidebar,omitempty"`
	Card     string `json:"card,omitempty"`
	Composer string `json:"composer,omitempty"`
	Bubble   string `json:"bubble,omitempty"`
	Code     string `json:"code,omitempty"`
	Field    string `json:"field,omitempty"`
	Menu     string `json:"menu,omitempty"`
	Tooltip  string `json:"tooltip,omitempty"`
	Dialog   string `json:"dialog,omitempty"`
	Dock     string `json:"dock,omitempty"`

	Charts *PaletteCharts `json:"charts,omitempty"`
}

// PaletteCharts colors the usage series in the dock, its tooltip and the Studio charts. A color that is too faint on
// the dock is deepened or lifted like the other tokens, and gradients are worked out from it.
type PaletteCharts struct {
	Cache string `json:"cache,omitempty"`
	Fresh string `json:"fresh,omitempty"`
	Think string `json:"think,omitempty"`
	Resp  string `json:"resp,omitempty"`
	MCP   string `json:"mcp,omitempty"`
}

func (t *PaletteTokens) charts() PaletteCharts {
	if t.Charts == nil {
		return PaletteCharts{}
	}
	return *t.Charts
}

func validateTokens(id, mode string, t *PaletteTokens) error {
	if t == nil {
		return nil
	}
	isDark := mode == "dark"
	pole := rgb{}
	if isDark {
		pole = rgb{255, 255, 255}
	}
	ch := t.charts()
	for _, f := range []struct {
		name, val         string
		required, surface bool
	}{
		{"background", t.Background, true, true}, {"foreground", t.Foreground, true, false}, {"primary", t.Primary, true, false},
		{"accent", t.Accent, false, false}, {"line", t.Line, false, false},
		{"success", t.Success, false, false}, {"warning", t.Warning, false, false}, {"error", t.Error, false, false},
		{"sidebar", t.Sidebar, false, true}, {"card", t.Card, false, true}, {"composer", t.Composer, false, true},
		{"bubble", t.Bubble, false, true}, {"code", t.Code, false, true}, {"field", t.Field, false, true},
		{"menu", t.Menu, false, true}, {"tooltip", t.Tooltip, false, true}, {"dialog", t.Dialog, false, true}, {"dock", t.Dock, false, true},
		{"charts.cache", ch.Cache, false, false}, {"charts.fresh", ch.Fresh, false, false}, {"charts.think", ch.Think, false, false},
		{"charts.resp", ch.Resp, false, false}, {"charts.mcp", ch.MCP, false, false},
	} {
		if f.val == "" && !f.required {
			continue
		}
		c, ok := parseRGB(f.val)
		if !ok {
			return fmt.Errorf("theme %q (%s) tokens.%s must be opaque #RRGGBB hex, got %q", id, mode, f.name, f.val)
		}
		if f.surface {
			l := c.lightness()
			if !isDark && l < minLightModeBgL {
				return fmt.Errorf("theme %q (%s) tokens.%s %s (L*=%.1f) is too dark for a light surface (expected >= %.0f)", id, mode, f.name, f.val, l, minLightModeBgL)
			}
			if isDark && l > maxDarkModeBgL {
				return fmt.Errorf("theme %q (%s) tokens.%s %s (L*=%.1f) is too light for a dark surface (expected <= %.0f)", id, mode, f.name, f.val, l, maxDarkModeBgL)
			}
			// One text color serves every surface of a mode, so a surface may not cross to the other side.
			if !pole.readsOn(6, c) {
				return fmt.Errorf("theme %q (%s) tokens.%s %s is too far from a %s surface for text to stay readable", id, mode, f.name, f.val, mode)
			}
		}
	}
	if cardC, hasCard := parseRGB(t.Card); hasCard {
		cardL := cardC.lightness()
		for _, fl := range []struct{ name, val string }{{"menu", t.Menu}, {"tooltip", t.Tooltip}} {
			if fc, ok := parseRGB(fl.val); ok && fc.lightness()+0.05 < cardL {
				return fmt.Errorf("theme %q (%s) floating tokens.%s %s (L*=%.1f) sinks below tokens.card %s (L*=%.1f)",
					id, mode, fl.name, fl.val, fc.lightness(), t.Card, cardL)
			}
		}
	}
	return nil
}

// deriveTokens fills the palette fields a theme left out. It runs before the ordinary defaults, which cover
// whatever is still empty afterwards.
func deriveTokens(m ModePalette, dark bool) ModePalette {
	t := m.Tokens
	if t == nil {
		return m
	}
	s, i, b, c, d, tl, st := &m.Surfaces, &m.Ink, &m.Brand, &m.Controls, &m.Dock, &m.Telemetry, &m.Studio
	white, black := rgb{255, 255, 255}, rgb{}
	pole := black
	if dark {
		pole = white
	}
	token := func(raw string, fallback rgb) rgb {
		if v, ok := parseRGB(raw); ok {
			return v
		}
		return fallback
	}
	def := func(field *string, v rgb) rgb {
		if strings.TrimSpace(*field) == "" {
			*field = v.hex()
		}
		return token(*field, v)
	}
	bg := def(&s.Background, token(t.Background, white))
	fg := token(pickStr(i.Foreground, t.Foreground), pole)

	// Depth moves by perceived lightness, so pale and saturated bases separate equally. A raised surface is lighter
	// in both modes, a sunken one is darker in light mode and lighter in dark mode.
	depth := func(light, night float64) func(rgb) rgb {
		return func(on rgb) rgb {
			if dark {
				return on.step(fg, night)
			}
			return on.step(fg, light)
		}
	}
	lift := func(light, night float64) func(rgb) rgb {
		return func(on rgb) rgb {
			if dark {
				return on.step(fg, night)
			}
			return on.step(white, light)
		}
	}
	well, hollow := depth(1.8, 4.5), depth(3.5, 3)
	hoverOf, pressedOf := depth(3.6, 5), depth(8, 10)

	// Places. Each default starts from the surface that place really sits on.
	apart := func(v rgb) rgb {
		return v.settle(fg, func(v rgb) bool { return math.Abs(v.lightness()-bg.lightness()) >= minCorePairDeltaL+0.2 })
	}
	card := def(&s.Card, apart(token(t.Card, well(bg))))
	// Menus open above cards as well, so they rise from whichever of the two is lighter.
	top := bg
	if card.lightness() > bg.lightness() {
		top = card
	}
	defaultMenu := lift(4, 3)(top)
	if defaultMenu.lightness() < card.lightness() {
		defaultMenu = card
	}
	popover := def(&s.Popover, token(t.Menu, defaultMenu))
	secondary := def(&s.Secondary, depth(5.5, 10)(bg))
	muted := def(&s.Muted, depth(3.5, 2.5)(bg))
	deeper := bg.step(fg, 4.5)
	if dark {
		if deeper = bg.step(black, 3); math.Abs(deeper.lightness()-bg.lightness()) < 1.5 {
			deeper = bg.step(fg, 3)
		}
	}
	shell := def(&s.Shell, apart(token(t.Sidebar, deeper)))
	defaultComposer := lift(4, 5.5)(bg)
	if !dark && defaultComposer.distance(bg) < 2 {
		defaultComposer = well(bg)
	}
	composer := def(&s.Composer, token(t.Composer, defaultComposer))
	bubble := def(&s.UserBubble, token(t.Bubble, depth(4.5, 6.5)(bg)))
	code := def(&s.CodeBlock, token(t.Code, hollow(bg)))
	menu := def(&s.MenuBg, popover)
	defaultTooltip := menu
	if defaultTooltip.lightness() < card.lightness() {
		defaultTooltip = card
	}
	tooltip := def(&s.TooltipBg, token(t.Tooltip, defaultTooltip))
	dialog := def(&s.DialogBg, token(t.Dialog, bg))
	dialogNav := def(&s.DialogSidebar, hollow(dialog))
	dialogCard := def(&s.DialogCard, well(dialog))
	field := def(&s.ControlBg, token(t.Field, hollow(dialogCard)))
	dock := def(&d.Bg, token(t.Dock, shell))
	dockCard := def(&d.CardBg, lift(4, 3.5)(dock))
	dockWell := def(&d.SegTrack, hollow(dock))
	segment := def(&s.SegTrack, depth(6, 3)(dialog))
	segmentOn := def(&s.SegActiveBg, lift(4, 11)(dialog))
	composerTop := def(&s.ComposerTop, well(composer))
	raised := def(&s.SidebarRaised, lift(3, 4)(shell))
	places := []rgb{bg, card, popover, secondary, muted, shell, composer, bubble, code, menu, tooltip, dialog, dialogNav, dialogCard,
		field, dock, dockCard, dockWell, segment, segmentOn, composerTop, raised}

	// Text has to read on every place, on its hover and pressed colors, and on a 16% wash of itself as in badges.
	const text, mark = MinWCAGContrast + 0.1, minNonTextContrast + 0.1
	busy := places
	for _, on := range []rgb{shell, composer, menu, dialogNav, dialogCard, field, dockCard, dockWell} {
		busy = append(busy, hoverOf(on), pressedOf(on))
	}
	chips := []rgb{bg, card, menu, tooltip, shell, dock, dockCard, dockWell}
	onWash := func(v rgb) bool {
		for _, on := range chips {
			if !v.readsOn(text, on, v.over(0.16, on)) {
				return false
			}
		}
		return true
	}
	fg = def(&i.Foreground, fg.settle(pole, func(v rgb) bool { return v.readsOn(text, busy...) && onWash(v) }))
	fade := func(weight float64, on []rgb) rgb {
		return bg.over(weight, fg).settle(fg, func(v rgb) bool { return v.readsOn(text, on...) })
	}
	soft := def(&i.Secondary, fade(0.2, busy))
	def(&i.Muted, fade(0.4, places))
	def(&i.Placeholder, fade(0.48, []rgb{bg, composer, field}))

	// Brand colors double as text and as tinted chips, so they are deepened or lifted until both read.
	words := func(v rgb) rgb {
		return v.settle(fg, func(v rgb) bool { return onWash(v) && v.readsOn(text, bubble, dialog, dialogCard) })
	}
	primary := def(&b.Primary, token(t.Primary, fg))
	onPrimary := def(&b.PrimaryForeground, primary.label(text, bg, fg))
	hue := token(t.Accent, primary)
	accent := def(&b.Accent, words(hue))
	def(&b.AccentForeground, accent.label(text, bg, fg))
	def(&b.AccentHover, fg.over(0.16, accent))
	// Switches, sliders, markers and icons carry no text, so they stay close to the color the theme picked.
	shape := func(ratio float64, on ...rgb) rgb {
		return hue.settle(fg, func(v rgb) bool { return v.readsOn(ratio, on...) })
	}
	def(&b.IconAccent, shape(mark, bg, card, shell, composer))
	def(&c.SwitchCheckedBg, shape(2, dialog, dialogCard))
	def(&c.SliderFillBg, shape(2, dialog, dialogCard))
	def(&m.Markdown.MarkerColor, shape(2, bg, bubble))
	status := func(raw, fallback string) rgb { return words(token(pickStr(raw, fallback), fg)) }
	def(&b.Error, status(t.Error, defaultModeErrColor(dark)))
	success := def(&b.Success, status(t.Success, defaultModeSuccessColor(dark)))
	warning := def(&b.Warning, status(t.Warning, defaultModeWarnColor(dark)))
	if c.SendBg == "" && c.SendFg == "" {
		// Moving away from the label keeps it readable through every press state.
		away := black
		if onPrimary.lightness() < 50 {
			away = white
		}
		def(&c.SendHoverBg, away.over(0.1, primary))
		def(&c.SendActiveBg, away.over(0.18, primary))
	}

	// States. The same highlight looks loud on one surface and vanishes on another, so each place gets its own.
	selectedOf := func(on rgb) rgb {
		hover := hoverOf(on)
		for _, w := range []float64{0.2, 0.16, 0.12, 0.08} {
			if v := hue.over(w, on); fg.readsOn(text, v) && soft.readsOn(text, v) && v.distance(on) >= 16 && v.distance(hover) >= 12 {
				return v
			}
		}
		return pressedOf(on)
	}
	sideHover, sideSelected := def(&s.SidebarMuted, hoverOf(shell)), def(&s.SidebarSecondary, pressedOf(shell))
	hoverSlot := func(field *string, on rgb) {
		if m.State.Hover == "" {
			def(field, hoverOf(on))
		}
	}
	selectedSlot := func(field *string, on rgb) {
		if m.State.Selected == "" {
			def(field, selectedOf(on))
		}
	}
	if m.State.Hover == "" {
		def(&s.SidebarHover, sideHover)
	}
	if m.State.Selected == "" && sideSelected.distance(sideHover) > 0 {
		def(&s.SidebarSelected, selectedOf(shell))
	}
	for _, v := range []struct {
		on              rgb
		hover, selected *string
	}{
		{menu, &s.MenuHover, &s.MenuSelected}, {composer, &s.ComposerCtrlHover, nil}, {field, &s.ControlHoverBg, nil},
		{dialogCard, &s.ChoiceHoverBg, &s.ChoiceSelectedBg}, {dockCard, &d.RowHoverBg, &d.RowActiveBg}, {dockWell, &d.PillHoverBg, &d.PillActiveBg},
		{dockWell, nil, &d.FrowActiveBg}, {card, &st.Hover, &st.CardActiveBody}, {card, &st.HoverBlock, nil},
		{secondary, &c.CancelHoverBg, nil}, {raised, &s.SidebarRaisedHover, nil}, {well(menu), &d.TtSurfaceHover, &d.TtSurfaceActive},
	} {
		if v.hover != nil {
			hoverSlot(v.hover, v.on)
		}
		if v.selected != nil {
			selectedSlot(v.selected, v.on)
		}
	}
	def(&d.TtBg, tooltip)
	def(&d.TtSurface, well(menu))

	// These sit inside bubbles, cards and dialogs alike, so they tint whatever is underneath.
	wash := func(field *string, alpha float64) {
		*field = pickStr(*field, fmt.Sprintf("rgba(%d, %d, %d, %g)", fg.r, fg.g, fg.b, alpha))
	}
	wash(&s.InlineCodeBg, 0.07)
	wash(&s.BlockquoteBg, 0.045)
	wash(&s.TableHeadBg, 0.06)

	// Chart series only need to stand out from the dock and from each other. A theme with a single hue would draw
	// them all alike, so spare colors step in.
	onDock := func(v rgb) rgb {
		return v.settle(fg, func(v rgb) bool { return v.readsOn(mark, dock, dockCard, dockWell) })
	}
	spare, think := []string{"#C2571A", "#B03A78", "#2B6CB0"}, "#7540CC"
	if dark {
		spare, think = []string{"#F2A65A", "#F08BB8", "#7DB5F5"}, "#A78BFA"
	}
	def(&tl.Good, success)
	ch := t.charts()
	for _, v := range []struct {
		field *string
		color string
	}{{&tl.Cache, ch.Cache}, {&tl.Fresh, ch.Fresh}, {&tl.MCP, ch.MCP}, {&tl.Resp, ch.Resp}, {&tl.Think, ch.Think}} {
		if c, ok := parseRGB(v.color); ok {
			def(v.field, onDock(c))
		}
	}
	series := []rgb{
		def(&tl.Cache, onDock(token(pickStr(t.Success, defaultModeSuccessColor(dark)), success))),
		def(&tl.Fresh, onDock(hue)), def(&tl.MCP, warning),
	}
	for _, raw := range []string{tl.Resp, tl.Think} {
		if v, ok := parseRGB(raw); ok {
			series = append(series, v)
		}
	}
	distinct := func(field *string, wanted rgb) {
		if strings.TrimSpace(*field) != "" {
			return
		}
		options := []rgb{wanted}
		for _, raw := range spare {
			options = append(options, token(raw, wanted))
		}
		best, gap := onDock(wanted), -1.0
		for _, o := range options {
			o = onDock(o)
			near := math.Inf(1)
			for _, other := range series {
				near = min(near, o.distance(other))
			}
			if near > gap {
				best, gap = o, near
			}
			if near >= 60 {
				break
			}
		}
		series = append(series, def(field, best))
	}
	distinct(&tl.Resp, primary)
	distinct(&tl.Think, token(think, primary))

	if line, ok := parseRGB(t.Line); ok {
		def(&m.Borders.Border, line)
		def(&m.Borders.HairlineStrong, fg.over(0.18, line))
	} else {
		wash(&m.Borders.Border, 0.1)
		wash(&m.Borders.HairlineStrong, 0.18)
	}
	return m
}

// tokenPlace is a part of the window with its own surface. Inside it the --ag-token-* variables describe that
// surface, so one slot value such as var(--ag-token-line) comes out right wherever it is used.
type tokenPlace struct {
	name       string   // how slotSits refers to it
	sel        string   // empty for the document itself
	containers []string // enclosing slot IDs that paint this surface
	on         func(m ModePalette) (surface, hover, selected string)
}

func hostPlaceSurface(name string) func(ModePalette) (string, string, string) {
	switch name {
	case "sidebar":
		return func(m ModePalette) (string, string, string) {
			return m.Surfaces.Shell, m.Surfaces.SidebarHover, m.Surfaces.SidebarSelected
		}
	case "card":
		return func(m ModePalette) (string, string, string) { return m.Surfaces.Card, "", "" }
	case "composer":
		return func(m ModePalette) (string, string, string) {
			return m.Surfaces.Composer, m.Surfaces.ComposerCtrlHover, ""
		}
	case "bubble":
		return func(m ModePalette) (string, string, string) { return m.Surfaces.UserBubble, "", "" }
	case "code":
		return func(m ModePalette) (string, string, string) { return m.Surfaces.CodeBlock, "", "" }
	case "dialog":
		return func(m ModePalette) (string, string, string) { return m.Surfaces.DialogBg, "", "" }
	case "dialogNav":
		return func(m ModePalette) (string, string, string) { return m.Surfaces.DialogSidebar, "", "" }
	case "dialogCard":
		return func(m ModePalette) (string, string, string) {
			return m.Surfaces.DialogCard, m.Surfaces.ChoiceHoverBg, m.Surfaces.ChoiceSelectedBg
		}
	case "field":
		return func(m ModePalette) (string, string, string) {
			return m.Surfaces.ControlBg, m.Surfaces.ControlHoverBg, ""
		}
	case "segment":
		return func(m ModePalette) (string, string, string) {
			return m.Surfaces.SegTrack, "", m.Surfaces.SegActiveBg
		}
	case "menu":
		return func(m ModePalette) (string, string, string) {
			return m.Surfaces.MenuBg, m.Surfaces.MenuHover, m.Surfaces.MenuSelected
		}
	case "tooltip":
		return func(m ModePalette) (string, string, string) { return m.Surfaces.TooltipBg, "", "" }
	default:
		return func(m ModePalette) (string, string, string) { return m.Surfaces.Background, "", "" }
	}
}

func dockPlaceSurface(name string) func(ModePalette) (string, string, string) {
	switch name {
	case "card":
		return func(m ModePalette) (string, string, string) {
			return m.Dock.CardBg, m.Dock.RowHoverBg, m.Dock.RowActiveBg
		}
	case "segment":
		return func(m ModePalette) (string, string, string) {
			return m.Dock.SegTrack, m.Dock.PillHoverBg, m.Dock.PillActiveBg
		}
	case "tooltip":
		return func(m ModePalette) (string, string, string) {
			return m.Dock.TtBg, m.Dock.TtSurfaceHover, m.Dock.TtSurfaceActive
		}
	default:
		return func(m ModePalette) (string, string, string) { return m.Dock.Bg, "", "" }
	}
}

func studioPlaceSurface(name string) func(ModePalette) (string, string, string) {
	switch name {
	case "section":
		return func(m ModePalette) (string, string, string) {
			return solidOr(m.Studio.Surface, m.Surfaces.Card), "", ""
		}
	case "segment":
		return func(m ModePalette) (string, string, string) {
			return solidOr(m.Studio.SegTrack, m.Surfaces.SegTrack), "", ""
		}
	case "card":
		return func(m ModePalette) (string, string, string) {
			return solidOr(pickStr(m.Studio.CardBg, m.Studio.Elevated), m.Surfaces.Popover), "", ""
		}
	case "float":
		return func(m ModePalette) (string, string, string) {
			return solidOr(m.Studio.Elevated, m.Surfaces.Popover), "", ""
		}
	default:
		return func(m ModePalette) (string, string, string) { return m.Surfaces.Background, "", "" }
	}
}

func buildTokenPlaces(defs []catalogTokenPlace, surfaceFn func(string) func(ModePalette) (string, string, string)) []tokenPlace {
	out := make([]tokenPlace, len(defs))
	for i, d := range defs {
		out[i] = tokenPlace{name: d.Name, sel: d.Sel, containers: d.Containers, on: surfaceFn(d.Name)}
	}
	return out
}

func (c *slotCatalog) hostPlaces() []tokenPlace {
	return buildTokenPlaces(c.tokenPlaces["host"], hostPlaceSurface)
}

func (c *slotCatalog) dockPlaces() []tokenPlace {
	return buildTokenPlaces(c.tokenPlaces["dock"], dockPlaceSurface)
}

func (c *slotCatalog) studioPlaces() []tokenPlace {
	return buildTokenPlaces(c.tokenPlaces["studio"], studioPlaceSurface)
}

// solidOr skips gradients, which cannot be mixed or compared.
func solidOr(color, fallback string) string {
	if _, _, _, ok := resolveRGBOver(color, 0, 0, 0); ok {
		return color
	}
	return fallback
}

// placeCSS writes the nested places. The document level is part of the ordinary token block.
func placeCSS(prefixes []string, places []tokenPlace, m ModePalette, dark bool) string {
	var out []string
	for _, p := range places {
		if p.sel == "" {
			continue
		}
		d := newCSSDeclList(8)
		setPlaceVars(d, p, m, dark)
		out = append(out, joinPrefixed(prefixes, p.sel)+" {\n"+d.join()+"\n}")
	}
	return strings.Join(out, "\n")
}

func setPlaceVars(decls *cssDeclList, p tokenPlace, m ModePalette, dark bool) {
	surface, hover, selected := p.on(m)
	base, _ := parseRGB(m.Surfaces.Background)
	r, g, b, ok := resolveRGBOver(surface, base.r, base.g, base.b)
	on := rgb{r, g, b}
	fg, _ := parseRGB(m.Ink.Foreground)
	muted, _ := parseRGB(m.Ink.Muted)
	line := m.Borders.Hairline
	rawAccent := m.Brand.Accent
	if t := m.Tokens; t != nil {
		line, rawAccent = pickStr(t.Line, line), pickStr(t.Accent, rawAccent)
	}
	raised := surface
	if ok {
		toward, delta := rgb{255, 255, 255}, 3.0
		if dark || on.lightness() > 97 {
			toward = fg
		}
		raised = on.step(toward, delta).hex()
		hover = pickStr(hover, on.step(fg, 4).hex())
		if selected == "" {
			selected = on.step(fg, 9).hex()
			if a, isHex := parseRGB(rawAccent); isHex {
				if v := a.over(0.16, on); v.distance(on) >= 16 && readable(v, []string{m.Ink.Foreground, m.Ink.Secondary}) {
					selected = v.hex()
				}
			}
		}
		if v, isHex := parseRGB(line); isHex {
			line = v.matchStep(on, math.Abs(v.lightness()-base.lightness()), fg).hex()
		}
		if v, isHex := parseRGB(rawAccent); isHex {
			rawAccent = v.settle(fg, func(v rgb) bool { return v.readsOn(2, on) }).hex()
		}
		muted = muted.settle(fg, func(v rgb) bool { return v.readsOn(MinWCAGContrast, on) })
	}
	for _, v := range [][2]string{
		{"surface", surface}, {"raised", raised}, {"hover", pickStr(hover, m.State.Hover)}, {"selected", pickStr(selected, m.State.Selected)},
		{"line", line}, {"accent", rawAccent}, {"muted", muted.hex()},
	} {
		decls.set("--ag-token-"+v[0], v[1])
	}
}

// setTokenVars publishes the tokens that mean the same everywhere, for full palettes as well.
func setTokenVars(decls *cssDeclList, m ModePalette) {
	s, b := m.Surfaces, m.Brand
	for _, v := range [][2]string{
		{"background", s.Background}, {"foreground", m.Ink.Foreground}, {"primary", b.Primary}, {"success", b.Success}, {"warning", b.Warning}, {"error", b.Error},
	} {
		decls.set("--ag-token-"+v[0], v[1])
	}
}

type rgb struct{ r, g, b uint8 }

func parseRGB(raw string) (rgb, bool) {
	r, g, b, ok := parseOpaqueHex(raw)
	return rgb{r, g, b}, ok
}

func (c rgb) hex() string { return fmt.Sprintf("#%02X%02X%02X", c.r, c.g, c.b) }

func (c rgb) lightness() float64 { return cieLightnessRGB(c.r, c.g, c.b) }

func (c rgb) over(weight float64, under rgb) rgb {
	r, g, b := blendRGB(c.r, c.g, c.b, weight, under.r, under.g, under.b)
	return rgb{r, g, b}
}

func (c rgb) distance(o rgb) float64 {
	dr, dg, db := float64(c.r)-float64(o.r), float64(c.g)-float64(o.g), float64(c.b)-float64(o.b)
	return math.Sqrt(dr*dr + dg*dg + db*db)
}

func (c rgb) readsOn(ratio float64, surfaces ...rgb) bool {
	for _, s := range surfaces {
		if contrastRatioRGB(c.r, c.g, c.b, s.r, s.g, s.b) < ratio {
			return false
		}
	}
	return true
}

// step moves toward another color until the lightness differs by delta, or stops at that color.
func (c rgb) step(toward rgb, delta float64) rgb {
	return c.settle(toward, func(v rgb) bool { return math.Abs(v.lightness()-c.lightness()) >= delta })
}

// matchStep keeps a line as strong on this surface as it was meant to be on the one it was picked for.
func (c rgb) matchStep(on rgb, delta float64, ink rgb) rgb {
	gap := func(v rgb) float64 { return math.Abs(v.lightness() - on.lightness()) }
	if gap(c) > delta {
		return c.settle(on, func(v rgb) bool { return gap(v) <= delta })
	}
	return c.settle(ink, func(v rgb) bool { return gap(v) >= delta })
}

// settle moves toward another color only as far as the check needs.
func (c rgb) settle(toward rgb, pass func(rgb) bool) rgb {
	for w := 0.0; w < 1; w += 0.01 {
		if v := toward.over(w, c); pass(v) {
			return v
		}
	}
	return toward
}

// label picks text for a filled control, preferring the theme's own colors and falling back to the highest-contrast pole.
func (c rgb) label(ratio float64, own ...rgb) rgb {
	best, found := rgb{}, 0.0
	for _, o := range own {
		if r := contrastRatioRGB(o.r, o.g, o.b, c.r, c.g, c.b); r >= ratio && r > found {
			best, found = o, r
		}
	}
	if found > 0 {
		return best
	}
	for _, o := range []rgb{{255, 255, 255}, {}} {
		if r := contrastRatioRGB(o.r, o.g, o.b, c.r, c.g, c.b); r > found {
			best, found = o, r
		}
	}
	return best
}
