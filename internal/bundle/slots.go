package bundle

import (
	"bytes"
	"encoding/json"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strings"
)

// Slots are the primary styling interface for themes. core/slots/catalog.json is the only place that knows where they
// live in Antigravity's DOM, so a host update is fixed there once instead of in every theme. base.css stays available
// inside @layer ag-theme for anything the slots do not cover.
//
// A look is written at up to three levels, and the closest one wins field by field:
//
//	components  "button"                one look for every button in every document
//	slots       "dialog.panel"          one part of the interface
//	slots       "control.button.dialog" a narrower place inside "control.button"
//
// Each element belongs to one id, and the compiler merges the levels before it writes any CSS. Which level wins
// therefore never depends on selector weight.

// SlotMap is keyed by id. Fields are strict so typos fail loudly. Unknown names are skipped, which lets a theme that
// uses a newer id still load in an older app. The slot report lists them.
type SlotMap map[string]SlotSpec

// ComponentMap is keyed by component name.
type ComponentMap map[string]SlotSpec

// SlotSpec has the same shape for every slot.
type SlotSpec struct {
	SlotPaint
	Radius   string     `json:"radius,omitempty"`
	Pad      string     `json:"pad,omitempty"`
	Hover    *SlotPaint `json:"hover,omitempty"`
	Focus    *SlotPaint `json:"focus,omitempty"`
	Selected *SlotPaint `json:"selected,omitempty"`
	Active   *SlotPaint `json:"active,omitempty"`
	Slide    *SlotSlide `json:"slide,omitempty"`   // tracks of segmented controls only
	Inherit  *bool      `json:"inherit,omitempty"` // false starts from the palette instead of the wider levels
}

type SlotPaint struct {
	Fill     string        `json:"fill,omitempty"`
	Ink      string        `json:"ink,omitempty"`
	InkMuted string        `json:"inkMuted,omitempty"` // secondary text such as subtitles and times
	Shadow   string        `json:"shadow,omitempty"`
	Opacity  string        `json:"opacity,omitempty"`
	Mask     string        `json:"mask,omitempty"`
	Frame    *SlotFrame    `json:"frame,omitempty"`
	Ornament *SlotOrnament `json:"ornament,omitempty"`
}

// SlotFrame is a nine-slice border when Slice is set, otherwise Image is painted as an even ring of Width.
type SlotFrame struct {
	Image  string `json:"image"`
	Slice  string `json:"slice,omitempty"`
	Width  string `json:"width,omitempty"`
	Outset string `json:"outset,omitempty"`
	Repeat string `json:"repeat,omitempty"`
}

// SlotOrnament is one decorative layer placed like a CSS background.
type SlotOrnament struct {
	Image   string `json:"image"`
	At      string `json:"at,omitempty"`
	Size    string `json:"size,omitempty"`
	Repeat  string `json:"repeat,omitempty"`
	Outset  string `json:"outset,omitempty"`
	Mask    string `json:"mask,omitempty"`
	Opacity string `json:"opacity,omitempty"`
}

func (m *SlotMap) UnmarshalJSON(raw []byte) error {
	return m.unmarshalWith(raw, defaultCatalog())
}

func (m *SlotMap) unmarshalWith(raw []byte, cat *slotCatalog) error {
	out, err := decodeSlots(raw, "slots", func(name string) bool { return cat.byName(name) != nil })
	*m = out
	return err
}

func (m *ComponentMap) UnmarshalJSON(raw []byte) error {
	return m.unmarshalWith(raw, defaultCatalog())
}

func (m *ComponentMap) unmarshalWith(raw []byte, cat *slotCatalog) error {
	out, err := decodeSlots(raw, "components", func(name string) bool { return cat.components[name] != nil })
	*m = out
	return err
}

func decodeSlots(raw []byte, field string, known func(string) bool) (map[string]SlotSpec, error) {
	var entries map[string]json.RawMessage
	if err := json.Unmarshal(raw, &entries); err != nil {
		return nil, err
	}
	out := make(map[string]SlotSpec, len(entries))
	for name, body := range entries {
		if !known(name) {
			out[name] = SlotSpec{} // kept so the slot report can name it
			continue
		}
		var spec SlotSpec
		dec := json.NewDecoder(bytes.NewReader(body))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&spec); err != nil {
			return nil, fmt.Errorf("%s.%s: %w", field, name, err)
		}
		out[name] = spec
	}
	return out, nil
}

type slotScope uint8

const (
	slotAnywhere slotScope = iota // every themed document
	slotShell                     // app chrome, off while a native browser view shows through
	slotDock                      // the usage dock, a separate document
	slotStudio                    // AgyTheme Studio, a separate document
)

type slotFrameMode uint8

const (
	frameAuto   slotFrameMode = iota // resolved by expandPlaces via canSlice
	frameNone                        // takes no frame (e.g. table cells, lines, pages)
	frameSliced                      // nine-slice border-image on the element itself
	frameLayer                       // dedicated ::before layer (supports even rings and nine-slices)
)

type slotDef struct {
	name, kind, parent, at string
	sel, deco, edge        string
	border, text           string
	textState              map[string]string
	pad, padBelow          string
	box, over, page        string
	inner, sticky, loose   string
	keep, rim, from        string
	state                  map[string]string
	slide                  *slotSlider
	yields                 []string
	z                      [2]string // [0] = frame z-index, [1] = ornament z-index
	svg                    string    // "" | "line" | "area"
	scope                  slotScope
	frameMode              slotFrameMode
	exact, ornament        bool
	hideBefore             bool
	noFill, fillOnly       bool
	padded, opacity        bool
	masked, static         bool
	clipped, accent        bool
	soft, wide             bool
	noText, ownInk         bool
}

// slotPlace narrows a slot to the elements that also match at.
type slotPlace struct{ name, at, inner string }

func expandPlaces(parts []slotWithPlaces) (table []slotDef) {
	for _, row := range parts {
		def := row.def
		if def.frameMode == frameAuto {
			if def.canSlice() {
				def.frameMode = frameSliced
			} else {
				def.frameMode = frameNone
			}
		}
		table = append(table, def)
		for _, place := range row.in {
			child := def
			child.name, child.parent, child.at = def.name+"."+place.name, def.name, place.at
			child.from = ""
			if place.inner != "" {
				child.inner = place.inner
			}
			child.keep = removeKeepItem(child.keep, place.at)
			child.restrict(":is(" + place.at + ")")
			table = append(table, child)
		}
	}
	return table
}

func removeKeepItem(keep, target string) string {
	if keep == "" || target == "" {
		return keep
	}
	var kept []string
	for _, part := range splitCSS(keep, ",") {
		if trimmed := strings.TrimSpace(part); trimmed != "" && trimmed != target {
			kept = append(kept, trimmed)
		}
	}
	return strings.Join(kept, ", ")
}

func (d *slotDef) wrapped() bool {
	return d.deco != "" && !strings.HasPrefix(d.deco, d.sel)
}

func (d *slotDef) noBoxStyle() bool {
	return d.fillOnly || d.svg != ""
}

// canSlice reports whether a slot without a frame layer can draw a nine-slice frame as its own border image.
func (d *slotDef) canSlice() bool {
	return d.frameMode != frameLayer && d.frameMode != frameNone && !d.fillOnly && !d.noFill &&
		d.svg == "" && d.box == "" && d.kind != "page" && !strings.Contains(d.sel, "::")
}

// selfDrawn reports whether a frame is the border image of the element itself.
func (d *slotDef) selfDrawn(f *SlotFrame) bool {
	return d.frameMode == frameSliced || (d.frameMode == frameLayer && f.Slice != "" && d.z[0] == "" && d.scope != slotStudio)
}

// restrict adds a condition to every selector that picks the slot's own elements.
func (d *slotDef) restrict(cond string) {
	oldSel := d.sel
	for _, sel := range []*string{&d.sel, &d.deco, &d.edge} {
		if at := strings.Index(*sel, "::"); at >= 0 {
			*sel = (*sel)[:at] + cond + (*sel)[at:]
		} else if *sel != "" {
			*sel += cond
		}
	}
	if oldSel != "" && strings.HasPrefix(d.text, oldSel+" ") {
		d.text = d.sel + d.text[len(oldSel):]
	}
}

func slotByName(name string) *slotDef {
	return defaultCatalog().byName(name)
}

// supported drops what a slot cannot show. A component is written once for all of its ids, so not every field fits each.
func (d *slotDef) supported(s SlotSpec) SlotSpec {
	paint := func(p SlotPaint) SlotPaint {
		if d.noFill {
			p.Fill = ""
		}
		if d.fillOnly {
			p.Ink, p.Shadow = "", ""
		}
		if d.svg != "" {
			p.Shadow = ""
		}
		if d.accent {
			p.Fill, p.Ink, p.Shadow = "", "", ""
		}
		if !d.soft {
			p.InkMuted = ""
		}
		if !d.opacity {
			p.Opacity = ""
		}
		if !d.masked {
			p.Mask = ""
		}
		if f := p.Frame; f != nil && d.frameMode != frameLayer && (d.frameMode != frameSliced || f.Slice == "" && f.shown()) {
			p.Frame = nil
		}
		if !d.ornament {
			p.Ornament = nil
		}
		return p
	}
	s.SlotPaint = paint(s.SlotPaint)
	if d.noBoxStyle() {
		s.Radius = ""
	}
	if !d.padded {
		s.Pad = ""
	}
	if d.slide == nil {
		s.Slide = nil
	}
	for _, state := range slotStateOrder {
		p := s.state(state)
		if *p == nil {
			continue
		}
		if fit := paint(**p); d.state[state] != "" && fit != (SlotPaint{}) {
			*p = &fit
		} else {
			*p = nil
		}
	}
	return s
}

// over fills the fields s leaves out from a wider level. State colors belong to the resting colors they were chosen
// for, so a slot that changes its own fill or ink does not take them along and gets the automatic states instead.
// Resting shadow overrides clear hover/selected/active edge shadows while preserving an inherited keyboard focus ring.
func (s SlotSpec) over(wide SlotSpec) SlotSpec {
	recolored, reshaped := s.Fill+s.Ink != "", s.Shadow != ""
	s.SlotPaint = s.SlotPaint.over(wide.SlotPaint)
	s.Radius, s.Pad = pickStr(s.Radius, wide.Radius), pickStr(s.Pad, wide.Pad)
	if s.Slide == nil {
		s.Slide = wide.Slide
	}
	for _, state := range slotStateOrder {
		p, w := s.state(state), wide.state(state)
		if *w == nil {
			continue
		}
		base := **w
		if recolored {
			base.Fill, base.Ink, base.InkMuted = "", "", ""
		}
		if reshaped && state != "focus" {
			base.Shadow = ""
		}
		merged := base
		if *p != nil {
			merged = (**p).over(base)
		}
		if merged != (SlotPaint{}) {
			*p = &merged
		}
	}
	return s
}

func (p SlotPaint) over(w SlotPaint) SlotPaint {
	p.Fill, p.Ink, p.InkMuted, p.Shadow = pickStr(p.Fill, w.Fill), pickStr(p.Ink, w.Ink), pickStr(p.InkMuted, w.InkMuted), pickStr(p.Shadow, w.Shadow)
	p.Opacity, p.Mask = pickStr(p.Opacity, w.Opacity), pickStr(p.Mask, w.Mask)
	if p.Frame == nil {
		p.Frame = w.Frame
	}
	if p.Ornament == nil {
		p.Ornament = w.Ornament
	}
	return p
}

// withFocus completes a focus look from the hover look, like a narrower id is completed from a wider one.
func (s SlotSpec) withFocus() SlotSpec {
	if s.Focus == nil || s.Hover == nil {
		return s
	}
	hover := *s.Hover
	if s.Focus.Fill != "" {
		hover.Ink, hover.InkMuted = "", ""
	}
	own := s.Focus.over(hover)
	s.Focus = &own
	return s
}

func (p ThemePalette) resolve(def *slotDef) (SlotSpec, []string) {
	return p.resolveIn(defaultCatalog(), def)
}

// resolveIn merges everything that applies to a slot and names what it came from, closest first.
func (p ThemePalette) resolveIn(cat *slotCatalog, def *slotDef) (spec SlotSpec, from []string) {
	if def == nil {
		return SlotSpec{}, nil
	}
	for d := def; d != nil; d = cat.byName(d.parent) {
		own, ok := p.Slots[d.name]
		if !ok {
			continue
		}
		spec, from = spec.over(own), append(from, d.name)
		if own.Inherit != nil && !*own.Inherit {
			return spec.withFocus().withoutNone(), from
		}
	}
	if shared, ok := p.Components[def.kind]; ok {
		if fit := def.supported(shared); fit != (SlotSpec{}) || def.page != "" {
			spec, from = spec.over(fit), append(from, "component "+def.kind)
		}
	}
	if len(from) == 0 {
		return p.followIn(cat, def)
	}
	return spec.withFocus().withoutNone(), from
}

func (f *SlotFrame) shown() bool    { return f != nil && f.Image != "none" }
func (o *SlotOrnament) shown() bool { return o != nil && o.Image != "none" }

func (s SlotSpec) withoutNone() SlotSpec {
	frame, ornament := false, false
	clean := func(p *SlotPaint) {
		if frame = frame || p.Frame.shown(); !frame {
			p.Frame = nil
		}
		if ornament = ornament || p.Ornament.shown(); !ornament {
			p.Ornament = nil
		}
	}
	clean(&s.SlotPaint)
	for _, state := range slotStateOrder {
		if p := s.state(state); *p != nil {
			own := **p
			clean(&own)
			*p = &own
		}
	}
	return s
}

const slotFollows = "follows "
const defaultFollowMix = 60

func (p ThemePalette) followIn(cat *slotCatalog, def *slotDef) (SlotSpec, []string) {
	if def.from == "" {
		return SlotSpec{}, nil
	}
	parent, from := p.resolveIn(cat, cat.byName(def.from))
	if len(from) == 0 {
		return SlotSpec{}, nil
	}
	mix, set := p.followMix[def.name]
	if !set {
		mix = defaultFollowMix
	}
	adapt := func(token, fill string) string {
		if fill == "" || def.exact || def.fillOnly || mix == 0 {
			return fill
		}
		return fmt.Sprintf("linear-gradient(color-mix(in srgb, var(--ag-token-%s) %d%%, transparent) 0 0), %s", token, mix, fill)
	}
	follow := func(state string, sp *SlotPaint) *SlotPaint {
		if sp == nil || def.state[state] == "" || sp.Fill+sp.Ink+sp.InkMuted == "" {
			return nil
		}
		token := "hover"
		if state == "selected" {
			token = state
		}
		return &SlotPaint{Fill: adapt(token, sp.Fill), Ink: sp.Ink, InkMuted: sp.InkMuted}
	}
	from = []string{slotFollows + def.from}
	if def.exact && !def.fillOnly {
		return parent, from
	}
	out := SlotSpec{
		SlotPaint: SlotPaint{Fill: adapt("surface", parent.Fill), Ink: parent.Ink, InkMuted: parent.InkMuted},
		Hover:     follow("hover", parent.Hover),
		Focus:     follow("focus", parent.Focus),
		Selected:  follow("selected", parent.Selected),
		Active:    follow("active", parent.Active),
	}
	if out = def.supported(out); out == (SlotSpec{}) {
		return SlotSpec{}, nil
	}
	return out, from
}

// carve returns the slot without the elements that belong to a closer id, so that every element is painted once.
func (p ThemePalette) carveIn(cat *slotCatalog, def *slotDef) *slotDef {
	own := *def
	passed := false
	for i := range cat.table {
		other := &cat.table[i]
		passed = passed || other.name == def.name
		narrower := other.parent == def.name || passed && def.parent != "" && other.parent == def.parent && other.name != def.name
		if _, ok := p.Slots[other.name]; ok && narrower {
			own.restrict(":not(" + other.at + ")")
		}
	}
	for _, name := range def.yields {
		closer := cat.byName(name)
		if closer == nil {
			continue
		}
		if _, from := p.resolveIn(cat, closer); len(from) > 0 {
			own.restrict(":not(" + closer.sel + ")")
		}
	}
	return &own
}

// Later states win, matching how the host layers them.
var slotStateOrder = []string{"hover", "focus", "selected", "active"}

func (s *SlotSpec) state(name string) **SlotPaint {
	switch name {
	case "hover":
		return &s.Hover
	case "focus":
		return &s.Focus
	case "selected":
		return &s.Selected
	}
	return &s.Active
}

var slotLengths = regexp.MustCompile(`^(?:0|(?:\d*\.)?\d+(?:px|em|rem))(?: +(?:0|(?:\d*\.)?\d+(?:px|em|rem))){0,3}$`)

func validateSlots(id string, cat *slotCatalog, p ThemePalette) error {
	for _, name := range slices.Sorted(maps.Keys(p.Slots)) {
		if def := cat.byName(name); def != nil {
			if err := validateSlot(id, "slots."+name, def, p.Slots[name]); err != nil {
				return err
			}
		}
	}
	for _, name := range slices.Sorted(maps.Keys(p.Components)) {
		if def := cat.components[name]; def != nil {
			if p.Components[name].Inherit != nil {
				return fmt.Errorf("theme %q components.%s cannot use inherit, it is the widest level", id, name)
			}
			if err := validateSlot(id, "components."+name, def, p.Components[name]); err != nil {
				return err
			}
		}
	}
	return nil
}

func validateSlot(id, at string, def *slotDef, spec SlotSpec) error {
	if spec.Pad != "" && !def.padded {
		return fmt.Errorf("theme %q %s does not support pad", id, at)
	}
	if spec.Pad != "" && !slotLengths.MatchString(spec.Pad) {
		return fmt.Errorf("theme %q %s.pad must be one to four px, em or rem lengths", id, at)
	}
	if spec.Radius != "" && def.noBoxStyle() {
		return fmt.Errorf("theme %q %s does not support radius", id, at)
	}
	if err := validateCSSSyntax(id, "shared", at+".radius", spec.Radius); err != nil {
		return err
	}
	if spec.Slide != nil {
		if def.slide == nil {
			return fmt.Errorf("theme %q %s does not support slide", id, at)
		}
		if err := spec.Slide.validate(id, at); err != nil {
			return err
		}
	}
	if err := validateSlotPaint(id, at, def, spec.SlotPaint); err != nil {
		return err
	}
	for _, state := range slotStateOrder {
		p := *spec.state(state)
		if p == nil {
			continue
		}
		if def.state[state] == "" {
			return fmt.Errorf("theme %q %s does not have a %s state", id, at, state)
		}
		if err := validateSlotPaint(id, at+"."+state, def, *p); err != nil {
			return err
		}
	}
	return nil
}

func validateSlotPaint(id, at string, def *slotDef, p SlotPaint) error {
	if def.noFill && p.Fill != "" {
		return fmt.Errorf("theme %q %s does not support fill, use art.wallpaper or a scene", id, at)
	}
	if def.fillOnly && p.Ink != "" {
		return fmt.Errorf("theme %q %s only supports fill", id, at)
	}
	if def.noBoxStyle() && p.Shadow != "" {
		return fmt.Errorf("theme %q %s does not support shadow", id, at)
	}
	if !def.soft && p.InkMuted != "" {
		return fmt.Errorf("theme %q %s does not support inkMuted, it holds no secondary text", id, at)
	}
	if !def.opacity && p.Opacity != "" {
		return fmt.Errorf("theme %q %s does not support opacity", id, at)
	}
	if !def.masked && p.Mask != "" {
		return fmt.Errorf("theme %q %s does not support mask", id, at)
	}
	fields := [][2]string{
		{"fill", p.Fill}, {"ink", p.Ink}, {"inkMuted", p.InkMuted},
		{"shadow", p.Shadow}, {"opacity", p.Opacity}, {"mask", p.Mask},
	}
	var pictures []pictureValue
	if p.Opacity != "" {
		pictures = append(pictures, pictureValue{"opacity", p.Opacity, false, isOpacity, "a number such as 0.8"})
	}
	if f := p.Frame; f != nil {
		if def.frameMode == frameNone {
			return fmt.Errorf("theme %q %s does not support frame", id, at)
		}
		if strings.TrimSpace(f.Image) == "" {
			return fmt.Errorf("theme %q %s.frame needs an image", id, at)
		}
		if def.frameMode != frameLayer && f.Slice == "" && f.shown() {
			return fmt.Errorf("theme %q %s.frame needs a slice here, an even line can be an inset shadow", id, at)
		}
		for _, l := range [][2]string{{"width", f.Width}, {"outset", f.Outset}} {
			if l[1] != "" && !slotLengths.MatchString(l[1]) {
				return fmt.Errorf("theme %q %s.frame.%s must be one to four px, em or rem lengths", id, at, l[0])
			}
		}
		fields = append(fields, [2]string{"frame.image", f.Image}, [2]string{"frame.slice", f.Slice}, [2]string{"frame.repeat", f.Repeat})
		pictures = append(pictures, f.values()...)
	}
	if o := p.Ornament; o != nil {
		if !def.ornament {
			return fmt.Errorf("theme %q %s does not support ornament", id, at)
		}
		if strings.TrimSpace(o.Image) == "" {
			return fmt.Errorf("theme %q %s.ornament needs an image", id, at)
		}
		if o.Outset != "" && !slotLengths.MatchString(o.Outset) {
			return fmt.Errorf("theme %q %s.ornament.outset must be one to four px, em or rem lengths", id, at)
		}
		fields = append(fields, [2]string{"ornament.image", o.Image}, [2]string{"ornament.at", o.At}, [2]string{"ornament.size", o.Size},
			[2]string{"ornament.repeat", o.Repeat}, [2]string{"ornament.mask", o.Mask}, [2]string{"ornament.opacity", o.Opacity})
		pictures = append(pictures, o.values()...)
	}
	for _, f := range fields {
		if err := validateCSSSyntax(id, "shared", at+"."+f[0], f[1]); err != nil {
			return err
		}
	}
	return validatePictureValues(id, at, pictures)
}

// SlotCSS compiles one sheet per document. Only slots the theme fills emit rules.
//
// Rules live in @layer ag-slots inside the 3-layer order @layer ag-user, ag-theme, ag-slots; so important
// declarations in ag-slots beat unlayered important rules in the skeleton and host, theme base.css inside
// @layer ag-theme beats ag-slots when needed, and user/custom.css inside @layer ag-user wins over all.
func (r ResolvedTheme) SlotCSS() (host, dock, studio string) {
	cat := r.catalog()
	var h, d, s strings.Builder
	slides := map[*strings.Builder]string{}
	readers := r.Palette.slotReadersIn(cat)

	navGlow := ""
	if nav := cat.byName("dialog.navItem"); nav != nil {
		lender, _ := r.Palette.resolveIn(cat, nav)
		navGlow = lender.focusGlow()
	}
	dialogFallbackGlow := pickStr(navGlow, "0 0 0 2px color-mix(in srgb, var(--ag-accent, var(--primary)) 52%, transparent)")

	for i := range cat.table {
		def := &cat.table[i]
		if _, own := r.Palette.Slots[def.name]; def.parent != "" && !own {
			continue
		}
		spec, from := r.Palette.resolveIn(cat, def)
		if len(from) == 0 {
			continue
		}
		out := &h
		switch def.scope {
		case slotDock:
			out = &d
		case slotStudio:
			out = &s
			if s.Len() == 0 {
				prefix := slotPrefix(r.ID, slotStudio)
				fmt.Fprintf(out, "%s%s:focus-visible { outline: 2px solid var(--st-accent) !important; outline-offset: 2px !important; }\n", prefix, cat.stFocus)
				fmt.Fprintf(out, "%s { --st-skel-block: color-mix(in srgb, var(--ag-token-foreground) 11%%, transparent) !important; }\n", strings.TrimSuffix(prefix, " "))
			}
		}
		if def.page != "" {
			fmt.Fprintf(&h, "%s%s { background: transparent !important; }\n", slotPrefix(r.ID, slotShell), def.page)
		}

		dialogGlow := ""
		if strings.HasPrefix(def.name, "control.") && def.state["hover"] != "" && def.state["focus"] != "" && spec.Focus == nil {
			if def.parent != "" && !def.hostRing(cat) {
				spec.Focus = &SlotPaint{Shadow: dialogFallbackGlow}
				spec = spec.withFocus()
			} else if def.parent == "" && cat.hasDialogSub[def.name] {
				dialogGlow = dialogFallbackGlow
			}
		}

		glow := spec.focusGlow()
		if glow == "" && strings.HasPrefix(def.name, "menu.item") {
			glow = navGlow
		}
		carved := r.Palette.carveIn(cat, def)
		writeSlot(out, r.ID, cat, carved, def.withReadableSoft(def.withAutoStates(spec, readers), readers), glow, dialogGlow, func(fill string) bool {
			return !slices.ContainsFunc(readers(def.scope), func(rd *slotReader) bool {
				if len(rd.grounds) == 0 {
					return true
				}
				full, known := expandVars(fill, rd.grounds[0].value, 0)
				return !known || strings.Contains(full, "url(") || strings.Contains(full, "gradient(") || strings.Contains(full, "image")
			})
		})
		slides[out] += r.Palette.slideCSSIn(cat, r.ID, carved, spec)
		if def.name == "pane.side" && spec.Frame != nil {
			if left := cat.byName("pane.main"); left != nil {
				if other, _ := r.Palette.resolveIn(cat, left); other.Frame != nil {
					docked := def.sel + ":is(" + cat.dockedSel + " *)::before"
					if def.over != "" {
						docked += ", " + slotPrefix(r.ID, def.scope) + def.over + ":is(" + cat.dockedSel + " *, " + cat.dockedSel + " ~ *, " + cat.dockedSel + " ~ * *)::before"
					}
					fmt.Fprintf(out, "%s%s { %s}\n", slotPrefix(r.ID, def.scope), docked, slotOpenLeft(*spec.Frame))
				}
			}
		}
	}
	if h.Len() > 0 {
		fmt.Fprintf(&h, slotJoinedCSS, slotPrefix(r.ID, slotAnywhere))
	}
	wrap := func(b *strings.Builder) string {
		if b.Len() == 0 && slides[b] == "" {
			return ""
		}
		arm := ""
		if slides[b] != "" {
			arm = slotSlideArm
		}
		return "@layer ag-user, ag-theme, ag-slots;\n" + arm + "@layer ag-slots {\n" + slotFadeCSS + b.String() + slides[b] + "}"
	}
	return wrap(&h), wrap(&d), wrap(&s)
}

func slotPrefix(id string, scope slotScope) string {
	if scope == slotShell {
		return fmt.Sprintf(`html[data-ag-theme=%q]:not([data-ag-page-type="plugin"], [data-ag-native-theme="active"]) body:not([data-has-browser-hole="true"]) `, id)
	}
	return fmt.Sprintf(`html[data-ag-theme=%q]:not([data-ag-native-theme="active"]) `, id)
}

var studioSolidTints = [][2]string{
	{"--st-accent-soft", "--st-accent"},
	{"--st-warn-soft", "--st-warn"},
	{"--st-err-soft", "--st-err"},
	{"--st-ok-soft", "--st-ok"},
	{"--st-info-soft", "--st-tt-fresh"},
}

func writeSlot(
	b *strings.Builder,
	id string,
	cat *slotCatalog,
	def *slotDef,
	spec SlotSpec,
	glow, dialogGlow string,
	plain func(fill string) bool,
) {
	prefix := slotPrefix(id, def.scope)
	rule := func(sel, decls string) {
		if decls != "" {
			fmt.Fprintf(b, "%s%s { %s}\n", prefix, sel, decls)
		}
	}
	takeOff := func(sel, pseudo, decls string) {
		rule(sel+pseudo, decls)
		if def.loose != "" {
			rule(sel+def.loose+pseudo, decls)
		}
	}
	wrapped := def.wrapped()
	own, layer := false, false
	for _, p := range spec.paints() {
		if p.Frame.shown() {
			self := def.selfDrawn(p.Frame)
			own, layer = own || self, layer || !self
		}
	}
	if wrapped && (own || layer) {
		rule(def.deco, "background: none !important; ")
	}
	clip := ""
	if layer && !wrapped && def.scope != slotStudio {
		clip = "background-clip: padding-box !important; "
	}
	paint := func(state string, p SlotPaint) {
		unrim := state != "" && def.rim == state
		suffix := def.state[state]
		if focus := def.state["focus"]; state == "hover" && focus != "" && spec.Focus == nil {
			suffix = ":is(" + suffix + ", " + focus + ")"
		}
		if def.box != "" {
			rule(def.sel+suffix+"::before", slotStripFill(def, p.Fill))
		} else if def.sel != "" {
			sel := def.sel
			if def.keep != "" {
				sel += ":not(" + def.keep + ")"
			}
			switch def.svg {
			case "line":
				rule(sel+suffix, slotDecl("--ag-ctx-col", p.Ink)+slotDecl("opacity", p.Opacity))
			case "area":
				decls := slotDecl("fill", p.Fill) + slotDecl("fill-opacity", p.Opacity)
				if p.Mask != "" {
					decls += slotDecl("-webkit-mask-image", p.Mask) + slotDecl("mask-image", p.Mask)
				}
				rule(sel+suffix, decls)
			default:
				ink := slotDecl("color", p.Ink)
				if def.text != "" {
					textSel := def.text
					if def.keep != "" && strings.HasPrefix(textSel, def.sel) {
						textSel = def.sel + ":not(" + def.keep + ")" + textSel[len(def.sel):]
					}
					if def.soft {
						rule(textSel+def.textState[state], ink)
						ink = slotDecl("color", pickStr(p.InkMuted, p.Ink))
					} else {
						rule(textSel+def.textState[state], ink)
						ink = ""
					}
				} else if def.soft {
					ink += slotInkVars(def.scope, p.Ink)
					if muted := p.InkMuted; muted != "" || p.Ink != "" {
						muted = pickStr(muted, spec.InkMuted)
						ink += slotMutedVars(def.scope, pickStr(p.Ink, spec.Ink, "var(--foreground)"), muted)
					}
				}
				if def.scope != slotDock && def.scope != slotStudio && (p.Ink != "" || p.InkMuted != "") {
					ink += slotDecl("--ag-ink-faint", pickStr(p.InkMuted, spec.InkMuted, "color-mix(in srgb, currentColor 84%, transparent)"))
				}
				extra := ""
				if unrim {
					extra += "border-color: transparent !important; --tw-ring-shadow: 0 0 #0000 !important; "
					if p.Frame != nil || !own {
						extra += slotNoBorder
					}
				}
				if p.Opacity != "" {
					if strings.HasPrefix(def.name, "dock.context") {
						rule(sel+":not(.ag-dk-cbar:hover > *, [data-ctx-focus] .ag-dk-cbar > *)"+suffix, slotDecl("opacity", p.Opacity))
					} else {
						extra += slotDecl("opacity", p.Opacity)
					}
				} else if strings.HasPrefix(def.name, "control.tag") && p.Fill+p.Ink != "" {
					extra += "opacity: 1 !important; "
				}
				if p.Mask != "" {
					extra += slotDecl("-webkit-mask-image", p.Mask) + slotDecl("mask-image", p.Mask)
				}
				fill := slotDecl("background", p.Fill)
				if fill != "" {
					fill += clip
				}
				rule(sel+suffix, fill+ink+slotDecl("box-shadow", p.Shadow)+extra)
			}
		}
		if def.edge != "" && p.Fill != "" && suffix == "" {
			rule(def.edge, def.border+slotDecl("border-color", p.Fill)+"border-image: "+p.Fill+" 1 !important; ")
		}
		deco := pickStr(def.deco, def.sel) + suffix
		f, edge := p.Frame, deco
		if wrapped {
			edge = def.sel + suffix
		}
		self := f.shown() && def.selfDrawn(f)
		if f != nil && state != "" && own && !self {
			if unrim {
				takeOff(edge, "", slotNoBorder)
			} else {
				takeOff(edge, "", "border-image: none !important; ")
			}
		}
		if f != nil && state != "" && layer && (self || !f.shown()) {
			takeOff(deco, "::before", "content: none !important; ")
		}
		if self {
			rule(slotDecoSel(def, edge, f.Outset), slotSlicedCSS(*f))
			if def.hideBefore {
				rule(deco+"::before", "content: none !important; ")
			}
			if slotJoins[def.kind] && def.scope != slotDock && def.scope != slotStudio {
				rule(edge+".rounded-r-none", slotOpenSide(*f, 1))
				rule(edge+".rounded-l-none", slotOpenSide(*f, 3))
			}
		} else if f.shown() {
			if def.scope != slotStudio {
				rule(deco, "border-color: transparent !important; ")
			}
			rule(slotDecoSel(def, deco, f.Outset)+"::before", slotFrameCSS(def, *f))
			if def.over != "" {
				rule(def.over+"::before", slotFrameCSS(def, *f))
			}
		}
		if o := p.Ornament; o != nil && !o.shown() {
			takeOff(edge, "::after", "content: none !important; ")
		} else if o != nil {
			rule(slotDecoSel(def, edge, o.Outset)+"::after", slotOrnamentCSS(def, *o))
		}
	}

	if def.page != "" {
		through := strings.TrimSuffix(prefix, " ") + `:where([data-ag-see-through])`
		cleared := def.sel
		if def.scope == slotStudio {
			cleared = strings.Trim(cleared+", .ag-st-topbar", ", ")
		}
		fmt.Fprintf(b, "%s, %s :where(body, %s) { background: transparent !important; backdrop-filter: none !important; }\n", through, through, cleared)
		if def.scope == slotStudio {
			var tints string
			for _, pair := range studioSolidTints {
				tints += slotDecl(pair[0], "color-mix(in srgb, var("+pair[1]+") 14%, var(--ag-token-raised))")
			}
			fmt.Fprintf(b, "%s { %s}\n", through, tints)
		}
	}
	fades := spec.selectedFades(def)
	picture := fades && !layer && !plain(spec.Selected.Fill)
	if spec.decorated(def) || picture || (def.static && def.box != "" && spec.Fill != "") {
		anchor := "isolation: isolate !important; "
		if def.static && def.scope == slotStudio || def.scope == slotDock {
			anchor += "position: relative; "
		} else if def.static {
			anchor += "position: relative !important; "
		}
		rule(pickStr(def.deco, def.sel), anchor)
		if wrapped {
			rule(def.sel, anchor+"position: relative; ")
		}
	}
	if spec.outset(def) && (def.loose != "" || def.clipped) {
		rule(def.sel+def.loose, "overflow: visible !important; ")
	}
	rule(def.sel, slotDecl("border-radius", spec.Radius))
	if spec.Pad != "" && def.padBelow != "" {
		pad := slotSides(spec.Pad)
		rule(def.pad, slotPadCSS(strings.Join([]string{pad[0], pad[1], "0", pad[3]}, " ")))
		rule(def.padBelow, slotMargins("0", pad[1], pad[2], pad[3]))
		rule(def.padBelow+":not("+def.pad+" ~ *)", slotMargins(pad[0], "0", "0", "0"))
	} else {
		rule(pickStr(def.pad, def.sel), slotPadCSS(spec.Pad))
	}
	paint("", spec.SlotPaint)
	if spec.Fill != "" && def.inner != "" {
		rule(strings.ReplaceAll(def.inner, "&", def.sel), "background: none !important; box-shadow: none !important; ")
	}
	if spec.Fill != "" && def.sticky != "" {
		rule(def.sticky, "background: var(--ag-token-surface, var(--background)) !important; isolation: isolate !important; ")
		rule(def.sticky+"::before", slotLayer+"inset: 0 !important; z-index: -1 !important; background: "+spec.Fill+" !important; ")
	}
	for _, state := range slotStateOrder {
		p := *spec.state(state)
		if def.state[state] == "" {
			continue
		}
		var out SlotPaint
		if p != nil {
			out = *p
		}
		paint(state, out)
	}
	if fades {
		b.WriteString(def.fadeCSS(prefix, *spec.Selected, picture))
	}
	focus, on := def.state["focus"], def.state["selected"]
	if strings.HasPrefix(def.name, "menu.item") && spec.focusGlow() == "" && spec.Selected != nil && spec.Selected.Fill != "" && plain(spec.Selected.Fill) {
		hint := ""
		for _, p := range []*SlotPaint{spec.Hover, spec.Focus} {
			if p != nil {
				hint = pickStr(p.Fill, hint)
			}
		}
		if hint != "" && plain(hint) {
			rule(def.sel+on+focus, "background-image: linear-gradient("+hint+", "+hint+") !important; ")
			glow = ""
		}
	}
	if glow != "" && focus != "" && on != "" && spec.Selected != nil && (spec.Selected.Shadow != "" || spec.focusGlow() == "") {
		sel := def.sel
		if def.keep != "" {
			sel += ":not(" + def.keep + ")"
		}
		rule(sel+on+focus, slotDecl("box-shadow", glow))
	}
	if dialogGlow != "" && focus != "" {
		dsel := def.sel
		if def.keep != "" {
			dsel += ":not(" + def.keep + ")"
		}
		rule(dsel+":is("+cat.dialogSel+" *, "+cat.settingsSel+" *)"+focus, slotDecl("box-shadow", dialogGlow))
	}
	if focus != "" && spec.Focus != nil && spec.Focus.marks() && def.hostRing(cat) {
		out := def.sel + focus + `:not([role="dialog"] *, [role="alertdialog"] *)`
		if on != "" && glow == "" && !spec.Focus.marksOver(spec.Selected) {
			out += ":not(" + on + ")"
		}
		rule(out, "outline: none !important; ")
		rule(out+" > :is(a, input, textarea):focus-visible", "outline: none !important; ")
	}
}

const (
	slotFadeTime = "min(var(--ag-fade, 0s), var(--theme-select-fade, 1s))"
	slotFade     = slotFadeTime + " ease-out"
	slotFadeCSS  = "@media (prefers-reduced-motion: no-preference) { html:not([data-ag-theme-switching]) { --ag-fade: .15s; } }\n"
)

func (s *SlotSpec) selectedFades(def *slotDef) bool {
	_, pressed := slotPressed[def.kind]
	return pressed && def.state["selected"] != "" && s.Selected != nil && s.Selected.Fill != "" && def.box == "" && !def.wrapped() && def.text == ""
}

func (d *slotDef) fadeCSS(prefix string, p SlotPaint, picture bool) string {
	sel, on := pickStr(d.deco, d.sel), d.state["selected"]
	if d.keep != "" {
		sel += ":not(" + d.keep + ")"
	}
	list, held := "color "+slotFade+", border-color "+slotFade+", box-shadow "+slotFade, "&"
	if d.scope == slotDock || d.scope == slotStudio {
		list += ", transform .12s ease, opacity .15s ease"
	} else {
		held = `&:not([style*="transition"])`
	}
	if !picture {
		return fmt.Sprintf("%s%s { transition: %s, background-color %s;\n  &%s { %s { transition: %[3]s, background-color %[4]s !important; } }\n}\n", prefix, sel, list, slotFade, on, held)
	}
	const wait = ", background 0s " + slotFadeTime + " allow-discrete, border-image 0s " + slotFadeTime + " allow-discrete !important; "
	look, none := "background: "+p.Fill+" !important; ", "background-image: none !important; background-color: transparent !important; "
	if p.Frame.shown() {
		look += slotSlicedCSS(*p.Frame)
		none += "border-image-source: none !important; "
	}
	return fmt.Sprintf(`%s%s {
  &::before { %sinset: 0 !important; z-index: -1 !important; padding: 0 !important; border: 0 !important; border-radius: inherit !important; opacity: 0 !important; transition: opacity %s !important; %s}
  &%s {
    &::before { opacity: 1 !important; transition: opacity %[4]s%[7]s%[8]s}
    %[9]s { transition: %[10]s%[7]s}
  }
}
`, prefix, sel, slotLayer, slotFade, look, on, wait, none, held, list)
}

func (s *SlotSpec) focusGlow() string {
	if s.Focus == nil || s.Focus.Shadow == "none" || s.Hover != nil && s.Hover.Shadow == s.Focus.Shadow {
		return ""
	}
	return s.Focus.Shadow
}

func (p *SlotPaint) marksOver(on *SlotPaint) bool {
	if on == nil {
		return true
	}
	rest := *p
	if on.Fill != "" {
		rest.Fill = ""
	}
	if on.Shadow != "" {
		rest.Shadow = ""
	}
	if on.Frame != nil {
		rest.Frame = nil
	}
	if on.Ornament != nil {
		rest.Ornament = nil
	}
	return rest.marks()
}

func (d *slotDef) hostRing(cat *slotCatalog) bool {
	return (d.scope == slotAnywhere || d.scope == slotShell) && !strings.HasPrefix(d.name, "dialog.") &&
		!strings.HasPrefix(d.at, cat.dialogSel) && !strings.HasPrefix(d.at, cat.settingsSel)
}

func (p *SlotPaint) marks() bool {
	return p.Fill != "" || p.Shadow != "" && p.Shadow != "none" || p.Frame != nil && p.Frame.shown() || p.Ornament != nil && p.Ornament.shown()
}

var slotVeils = map[string]int{"hover": 8, "active": 14, "selected": 18}

func (d *slotDef) autoStates(spec SlotSpec) (out []string) {
	if d.svg != "" {
		return nil
	}
	for _, state := range slotStateOrder {
		if p := *spec.state(state); spec.under(state).Fill != "" && d.state[state] != "" && slotVeils[state] > 0 && (p == nil || p.Fill == "") {
			out = append(out, state)
		}
	}
	return out
}

func (d *slotDef) withAutoStates(spec SlotSpec, readers func(slotScope) []*slotReader) SlotSpec {
	written := spec
	for _, state := range d.autoStates(spec) {
		under := written.under(state)
		p := spec.state(state)
		var out SlotPaint
		if *p != nil {
			out = **p
		}
		ink := pickStr(out.Ink, under.Ink)
		out.Fill = slotVeil(state, d, 1) + ", " + under.Fill
		if !d.noText {
			out = d.readable(out, ink, under.Fill, state, readers(d.scope))
		}
		*p = &out
	}
	return spec.withFocus()
}

func (s *SlotSpec) under(state string) SlotPaint {
	base := SlotPaint{Fill: s.Fill, Ink: s.Ink}
	if state == "active" && s.Hover != nil && s.Hover.Fill != "" {
		base = SlotPaint{Fill: s.Hover.Fill, Ink: pickStr(s.Hover.Ink, s.Ink)}
	}
	return base
}

func (d *slotDef) readable(out SlotPaint, ink, fill, state string, readers []*slotReader) SlotPaint {
	readers = slices.DeleteFunc(slices.Clone(readers), func(r *slotReader) bool {
		rest, known := r.ratio(d, ink, fill)
		return !known || rest < MinWCAGContrast
	})
	best, found := out, 0.0
	for _, lighter := range []int{1, 2, 4} {
		for _, keep := range []int{100, 75, 50, 25} {
			try := out
			try.Fill = slotVeil(state, d, lighter) + ", " + fill
			if keep < 100 {
				if ink == "" {
					break
				}
				try.Ink = fmt.Sprintf("color-mix(in srgb, %s %d%%, var(--foreground))", ink, keep)
			}
			worst := MinWCAGContrast
			for _, r := range readers {
				if got, known := r.ratio(d, pickStr(try.Ink, ink), try.Fill); known {
					worst = min(worst, got)
				}
			}
			if worst > found {
				best, found = try, worst
			}
			if found >= MinWCAGContrast {
				return best
			}
		}
	}
	return best
}

func slotInkVars(scope slotScope, ink string) string {
	if ink == "" {
		return ""
	}
	fade := func(keep int) string { return fmt.Sprintf("color-mix(in srgb, %s %d%%, transparent)", ink, keep) }
	switch scope {
	case slotDock:
		return ""
	case slotStudio:
		if strings.Contains(ink, "--st-ink") {
			return ""
		}
		return slotDecl("--st-ink", ink) + slotDecl("--st-ink-2", fade(86)) + slotDecl("--st-ink-3", fade(74))
	}
	if strings.Contains(ink, "--color-foreground") || strings.Contains(ink, "--color-secondary-foreground") {
		return ""
	}
	return slotDecl("--color-foreground", ink) + slotDecl("--color-secondary-foreground", fade(86))
}

func slotMutedVars(scope slotScope, ink, muted string) string {
	if muted == "" {
		return ""
	}
	between := fmt.Sprintf("color-mix(in srgb, %s %d%%, %s)", muted, 60, ink)
	switch scope {
	case slotDock:
		if strings.Contains(muted, "--ag-tt-ink-") || strings.Contains(ink, "--ag-tt-ink-") {
			return ""
		}
		return slotDecl("--ag-tt-ink-2", between) + slotDecl("--ag-tt-ink-3", muted) + slotDecl("--ag-tt-ink-4", muted)
	case slotStudio:
		if strings.Contains(muted, "--st-ink-") || strings.Contains(ink, "--st-ink-") {
			return ""
		}
		return slotDecl("--st-ink-2", between) + slotDecl("--st-ink-3", muted)
	}
	if strings.Contains(muted, "--color-muted-foreground") {
		return ""
	}
	return slotDecl("--color-muted-foreground", muted)
}

func (d *slotDef) withReadableSoft(spec SlotSpec, readers func(slotScope) []*slotReader) SlotSpec {
	if !d.soft {
		return spec
	}
	rest := pickStr(spec.InkMuted, "var(--muted-foreground)")
	fit := func(p SlotPaint) SlotPaint {
		ink := pickStr(p.Ink, spec.Ink)
		if p.Fill == "" || p.InkMuted != "" || d.scope == slotStudio && ink != "" {
			return p
		}
		for _, keep := range []int{100, 75, 50, 25, 0} {
			muted := fmt.Sprintf("color-mix(in srgb, %s %d%%, %s)", rest, keep, pickStr(ink, "var(--foreground)"))
			if !slices.ContainsFunc(readers(d.scope), func(r *slotReader) bool {
				bare, _ := r.ratio(d, "var(--muted-foreground)", "var(--ag-token-surface)")
				got, known := r.ratio(d, muted, p.Fill)
				return known && got < min(bare, MinWCAGContrast)
			}) {
				if keep < 100 {
					p.InkMuted = muted
				}
				return p
			}
		}
		return p
	}
	spec.SlotPaint = fit(spec.SlotPaint)
	for _, state := range slotStateOrder {
		if p := spec.state(state); *p != nil {
			out := fit(**p)
			*p = &out
		}
	}
	return spec
}

func slotVeil(state string, def *slotDef, lighter int) string {
	color, strength := "var(--foreground)", slotVeils[state]/lighter
	if state == "selected" {
		color = map[slotScope]string{slotDock: "var(--ag-tt-accent)", slotStudio: "var(--st-accent)"}[def.scope]
		color = pickStr(color, "var(--ag-accent, var(--primary))")
	}
	if def.wide {
		strength /= 2
	}
	return fmt.Sprintf("linear-gradient(color-mix(in srgb, %s %d%%, transparent) 0 0)", color, strength)
}

func (s SlotSpec) paints() []SlotPaint {
	out := []SlotPaint{s.SlotPaint}
	for _, state := range slotStateOrder {
		if p := *s.state(state); p != nil {
			out = append(out, *p)
		}
	}
	return out
}

func (s SlotSpec) decorated(def *slotDef) bool {
	for _, p := range s.paints() {
		if p.Frame.shown() && !def.selfDrawn(p.Frame) || p.Ornament.shown() {
			return true
		}
	}
	return false
}

func (s SlotSpec) outset(def *slotDef) bool {
	for _, p := range s.paints() {
		if p.Frame.shown() && !def.selfDrawn(p.Frame) && p.Frame.Outset != "" || p.Ornament.shown() && p.Ornament.Outset != "" {
			return true
		}
	}
	return false
}

func slotDecoSel(def *slotDef, sel, outset string) string {
	if outset != "" {
		return sel + def.loose
	}
	return sel
}

func slotDecl(prop, val string) string {
	if val = strings.TrimSpace(val); val == "" {
		return ""
	}
	return prop + ": " + val + " !important; "
}

func slotMargins(sides ...string) (out string) {
	for i, side := range []string{"top", "right", "bottom", "left"} {
		if sides[i] != "0" {
			out += "margin-" + side + ": " + sides[i] + "; "
		}
	}
	return out
}

func slotPadCSS(pad string) string {
	if pad == "" {
		return ""
	}
	var out string
	sides := slotSides(pad)
	for i, side := range []string{"top", "right", "bottom", "left"} {
		if sides[i] != "0" {
			out += slotDecl("padding-"+side, sides[i])
		}
	}
	return out
}

func slotSides(lengths string) (out [4]string) {
	v := strings.Fields(lengths)
	for i, at := range [][4]int{{0, 0, 0, 0}, {0, 1, 0, 1}, {0, 1, 2, 1}, {0, 1, 2, 3}}[len(v)-1] {
		out[i] = v[at]
	}
	return out
}

func slotInset(outset string) string {
	if outset == "" {
		return "0"
	}
	v := strings.Fields(outset)
	for i := range v {
		if v[i] != "0" {
			v[i] = "-" + v[i]
		}
	}
	return strings.Join(v, " ")
}

const (
	slotNoBorder   = `border-image: linear-gradient(#0000, #0000) 1 !important; `
	slotBoxLayer   = `content: "" !important; display: block !important; position: absolute !important; width: auto !important; margin: 0 !important; transform: none !important; pointer-events: none !important; `
	slotLayer      = slotBoxLayer + `height: auto !important; `
	slotFrameReset = `opacity: 1 !important; clip-path: none !important; box-shadow: none !important; transition: none !important; `
)

func slotStripFill(def *slotDef, fill string) string {
	if fill == "" {
		return ""
	}
	return slotBoxLayer + def.box + " background: " + fill + " !important; z-index: " + pickStr(def.z[0], "-1") + " !important; "
}

func slotFrameCSS(def *slotDef, f SlotFrame) string {
	head := slotLayer + slotFrameReset + "inset: " + slotInset(f.Outset) + " !important; z-index: " + pickStr(def.z[0], "-1") + " !important; "
	if f.Slice != "" {
		return head + "padding: 0 !important; background: none !important; mask: none !important; border: 0 !important; border-image: " +
			f.Image + " " + f.Slice + " / " + pickStr(f.Width, "8px") + " " + pickStr(f.Repeat, "stretch") + " !important; "
	}
	return head + "border: 0 !important; border-radius: inherit !important; padding: " + pickStr(f.Width, "1px") + " !important; background: " + f.Image +
		" !important; mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0) !important; "
}

func slotSlicedCSS(f SlotFrame) string {
	size := f.Slice + " / " + pickStr(f.Width, "8px")
	if f.Outset != "" {
		size += " / " + f.Outset
	}
	return slotDecl("border-image", f.Image+" "+size+" "+pickStr(f.Repeat, "stretch"))
}

var slotJoins = map[string]bool{"button": true, "buttonPrimary": true, "iconButton": true, "textButton": true}

const slotJoinedCSS = `%[1]s.agy-button.rounded-r-none:not(#_) { border-top-right-radius: 0 !important; border-bottom-right-radius: 0 !important; }
%[1]s.agy-button.rounded-l-none:not(#_) { border-top-left-radius: 0 !important; border-bottom-left-radius: 0 !important; }
`

func slotOpenSide(f SlotFrame, side int) string {
	width, outset := slotSides(pickStr(f.Width, "8px")), slotSides(pickStr(f.Outset, "0"))
	width[side], outset[side] = "0", "0"
	return "border-image-width: " + strings.Join(width[:], " ") + " !important; border-image-outset: " + strings.Join(outset[:], " ") + " !important; "
}

func slotOpenLeft(f SlotFrame) string {
	if f.Slice == "" {
		return "left: 0 !important; padding-left: 0 !important; "
	}
	width := slotSides(pickStr(f.Width, "8px"))
	return "left: 0 !important; border-image-width: " + strings.Join(width[:3], " ") + " 0 !important; "
}

func slotOrnamentCSS(def *slotDef, o SlotOrnament) string {
	radius := "inherit"
	if o.Outset != "" {
		radius = "0"
	}
	box := slotLayer + "inset: " + slotInset(o.Outset) + " !important; "
	if def.box != "" {
		box = slotBoxLayer + def.box + " "
	}
	return box + "z-index: " + pickStr(def.z[1], "-1") + " !important; padding: 0 !important; border: 0 !important; border-radius: " + radius +
		" !important; box-shadow: none !important; background: none !important; background-image: " + o.Image + " !important; background-position: " + pickStr(o.At, "center") +
		" !important; background-size: " + pickStr(o.Size, "auto") + " !important; background-repeat: " + pickStr(o.Repeat, "no-repeat") + " !important; mask: " + pickStr(o.Mask, "none") +
		" !important; opacity: " + pickStr(o.Opacity, "1") + " !important; "
}
