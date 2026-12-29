package bundle

import (
	"fmt"
	"regexp"
	"strings"
)

// SlotSlide lets the selected look of a segmented control move from one item to the next, instead of changing places at once.
type SlotSlide struct {
	Time   string `json:"time,omitempty"` // zero turns off what a wider level turned on
	Ease   string `json:"ease,omitempty"`
	Invert bool   `json:"invert,omitempty"` // the block lies over the words and turns them and the track into their opposite
}

// slotSlider is what a slide needs to know about a segmented control: the slot of its items, and the look of the selected one
// where the theme writes none. Only our own pages have it. Their controls keep their elements while the choice changes.
type slotSlider struct {
	item, fill, shadow, radius string
	ink                        string // plain text color, which an inverting block starts from
	above                      string // signs in an item that keep their color
}

var (
	slotTimes = regexp.MustCompile(`^(?:\d*\.)?\d+m?s$`)
	// No var() here. The browser starts a transition only now and then when its time comes from a variable.
	slotEases = regexp.MustCompile(`^(?:ease|ease-in|ease-out|ease-in-out|linear|(?:cubic-bezier|linear)\([\d\s.,%+-]+\))$`)
)

func (s *SlotSlide) on() bool {
	return s != nil && (s.Time == "" || strings.Trim(s.Time, "0.ms") != "")
}

func (s *SlotSlide) validate(id, at string) error {
	if s.Time != "" && !slotTimes.MatchString(s.Time) {
		return fmt.Errorf("theme %q %s.slide.time must be a time such as 240ms", id, at)
	}
	if s.Ease != "" && !slotEases.MatchString(s.Ease) {
		return fmt.Errorf("theme %q %s.slide.ease must be a CSS easing such as ease-out or cubic-bezier(.2, .8, .2, 1)", id, at)
	}
	return nil
}

// slides reports whether the selected look of a control moves.
func (d *slotDef) slides(track SlotSpec, items ...SlotSpec) bool {
	if d.slide == nil || !track.Slide.on() {
		return false
	}
	for _, spec := range append(items, track) {
		for _, p := range spec.paints() {
			if p.Frame.shown() || p.Ornament.shown() {
				return false
			}
		}
	}
	return true
}

const slotSlideArm = "@property --ag-slide { syntax: \"<number>\"; inherits: false; initial-value: 0; }\n"

func (p ThemePalette) slideCSSIn(cat *slotCatalog, id string, def *slotDef, track SlotSpec) string {
	if !def.slides(track) {
		return ""
	}
	base := cat.byName(def.slide.item)
	if base == nil {
		return ""
	}
	var b strings.Builder
	prefix := slotPrefix(id, def.scope)
	for i := range cat.table {
		item := &cat.table[i]
		if _, own := p.Slots[item.name]; item.name != base.name && (item.parent != base.name || !own) {
			continue
		}
		spec, _ := p.resolveIn(cat, item)
		if !def.slides(track, spec) {
			continue
		}
		var on SlotPaint
		if spec.Selected != nil {
			on = *spec.Selected
		}
		sel := p.carveIn(cat, item).sel
		if item.keep != "" {
			sel += ":not(" + item.keep + ")"
		}
		// The item selector may match every segment on the page. Only the
		// track that supplies a moving background may clear the static one.
		children := prefix + def.sel + " > "
		look := "z-index: -1; background: " + pickStr(on.Fill, def.slide.fill) + "; box-shadow: " + pickStr(on.Shadow, def.slide.shadow) + "; "
		plain := "background: none !important; box-shadow: none !important; transition: color .15s !important; "
		if track.Slide.Invert {
			look = "z-index: 3; background: #fff; mix-blend-mode: difference; "
			plain += slotDecl("color", def.slide.ink)
			if def.slide.above != "" {
				fmt.Fprintf(&b, "%s:is(%s) %s { position: relative; z-index: 4; }\n", children, sel, def.slide.above)
			}
		}
		chosen := sel + item.state["selected"]
		block := prefix + def.sel + ":has(> :is(" + chosen + "))"
		fmt.Fprintf(&b, "%s::before, %s::after { content: \"\"; %sborder-radius: %s; }\n", block, block, look, pickStr(spec.Radius, def.slide.radius))
		fmt.Fprintf(&b, "%s:is(%s):not(#_) { anchor-name: --ag-slide; %s}\n%[1]s:is(%[2]s):not(#_)::before { content: none !important; }\n", children, chosen, plain)
	}
	if b.Len() == 0 {
		return ""
	}
	return fmt.Sprintf(`@media (prefers-reduced-motion: no-preference) { @supports (anchor-scope: --ag-slide) {
%[1]s { position: relative; isolation: isolate; anchor-scope: --ag-slide; transition: --ag-slide 0s .5s;
  &:active { --ag-slide: 1; transition: --ag-slide 0s; }
  &::before, &::after { --ag-slide: inherit; position: absolute; inset: anchor(--ag-slide top) anchor(--ag-slide right) anchor(--ag-slide bottom) anchor(--ag-slide left); opacity: calc(1 - var(--ag-slide)); pointer-events: none; }
  &::before { opacity: var(--ag-slide); transition: inset %[2]s %[3]s; }
}
%[4]s} }
`, prefix+def.sel, pickStr(track.Slide.Time, "240ms"), pickStr(track.Slide.Ease, "cubic-bezier(.2, .8, .2, 1)"), b.String())
}
