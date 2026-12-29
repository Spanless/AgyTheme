package bundle

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"regexp"
	"slices"
	"strings"
	"sync"

	"github.com/Spanless/AgyTheme/internal/shared"
)

// Every host, dock, and Studio DOM selector lives in core/slots/catalog.json so
// host updates and live core/ edits take effect without recompiling Go.
const slotCatalogFile = "slots/catalog.json"

type catalogTokenPlace struct {
	Name       string   `json:"name"`
	Sel        string   `json:"sel"`
	Containers []string `json:"containers"`
}

type catalogPlaceJSON struct {
	Name    string   `json:"name,omitempty"`
	At      string   `json:"at,omitempty"`
	Inner   string   `json:"inner,omitempty"`
	Group   string   `json:"group,omitempty"`
	Marks   []string `json:"marks,omitempty"`
	MarksIn []string `json:"marksIn,omitempty"`
}

type catalogSliderJSON struct {
	Item   string `json:"item"`
	Fill   string `json:"fill"`
	Shadow string `json:"shadow"`
	Radius string `json:"radius"`
	Ink    string `json:"ink,omitempty"`
	Above  string `json:"above,omitempty"`
}

type catalogSlotJSON struct {
	Name         string             `json:"name"`
	Kind         string             `json:"kind,omitempty"`
	Sel          string             `json:"sel,omitempty"`
	Deco         string             `json:"deco,omitempty"`
	Edge         string             `json:"edge,omitempty"`
	Border       string             `json:"border,omitempty"`
	Text         string             `json:"text,omitempty"`
	TextState    map[string]string  `json:"textState,omitempty"`
	Pad          string             `json:"pad,omitempty"`
	PadBelow     string             `json:"padBelow,omitempty"`
	Box          string             `json:"box,omitempty"`
	Over         string             `json:"over,omitempty"`
	Page         string             `json:"page,omitempty"`
	Inner        string             `json:"inner,omitempty"`
	Sticky       string             `json:"sticky,omitempty"`
	Loose        string             `json:"loose,omitempty"`
	Keep         string             `json:"keep,omitempty"`
	Rim          string             `json:"rim,omitempty"`
	From         string             `json:"from,omitempty"`
	Exact        bool               `json:"exact,omitempty"`
	Scope        string             `json:"scope,omitempty"`
	Frame        string             `json:"frame,omitempty"`
	FrameZ       string             `json:"frameZ,omitempty"`
	Ornament     bool               `json:"ornament,omitempty"`
	OrnamentZ    string             `json:"ornamentZ,omitempty"`
	HideBefore   bool               `json:"hideBefore,omitempty"`
	SVG          string             `json:"svg,omitempty"`
	NoFill       bool               `json:"noFill,omitempty"`
	FillOnly     bool               `json:"fillOnly,omitempty"`
	Padded       bool               `json:"padded,omitempty"`
	Opacity      bool               `json:"opacity,omitempty"`
	Masked       bool               `json:"masked,omitempty"`
	Static       bool               `json:"static,omitempty"`
	Clipped      bool               `json:"clipped,omitempty"`
	Accent       bool               `json:"accent,omitempty"`
	Soft         bool               `json:"soft,omitempty"`
	Wide         bool               `json:"wide,omitempty"`
	NoText       bool               `json:"noText,omitempty"`
	OwnInk       bool               `json:"ownInk,omitempty"`
	YieldsCloser bool               `json:"yieldsCloser,omitempty"`
	State        map[string]string  `json:"state,omitempty"`
	Slide        *catalogSliderJSON `json:"slide,omitempty"`
	In           []catalogPlaceJSON `json:"in,omitempty"`
}

type catalogAreaJSON struct {
	Name  string            `json:"name"`
	Slots []catalogSlotJSON `json:"slots"`
}

type catalogFileJSON struct {
	Macros      map[string]string              `json:"macros"`
	PlaceGroups map[string][]catalogPlaceJSON  `json:"placeGroups"`
	Closer      []string                       `json:"closer"`
	Sits        map[string]string              `json:"sits"`
	NarrowSits  map[string]string              `json:"narrowSits"`
	TokenPlaces map[string][]catalogTokenPlace `json:"tokenPlaces"`
	Components  map[string]string              `json:"components"`
	Areas       []catalogAreaJSON              `json:"areas"`
}

type slotCatalog struct {
	hash          [32]byte
	sits          map[string]string
	narrowSits    map[string]string
	tokenPlaces   map[string][]catalogTokenPlace
	componentDocs map[string]string
	areas         []string
	table         []slotDef
	byID          map[string]*slotDef
	followers     []*slotDef // sources before their dependants
	components    map[string]*slotDef
	hasDialogSub  map[string]bool
	stFocus       string
	dialogSel     string
	settingsSel   string
	dockedSel     string
}

var macroRefRe = regexp.MustCompile(`\$\{([A-Za-z0-9_]+)\}`)

func resolveCatalogMacros(raw map[string]string) (map[string]string, error) {
	out := maps.Clone(raw)
	for pass := 0; pass < 16; pass++ {
		changed := false
		for k, v := range out {
			if !strings.Contains(v, "${") {
				continue
			}
			var bad string
			next := macroRefRe.ReplaceAllStringFunc(v, func(m string) string {
				name := m[2 : len(m)-1]
				rep, ok := out[name]
				if !ok {
					bad = name
					return m
				}
				return rep
			})
			if bad != "" {
				return nil, fmt.Errorf("slots/catalog.json: unknown macro ${%s} in %s", bad, k)
			}
			if next != v {
				out[k] = next
				changed = true
			}
		}
		if !changed {
			for k, v := range out {
				if strings.Contains(v, "${") {
					return nil, fmt.Errorf("slots/catalog.json: cyclic macro in %s", k)
				}
			}
			return out, nil
		}
	}
	return nil, errors.New("slots/catalog.json: macro nesting exceeds 16 passes")
}

func expandCatalogString(s string, macros map[string]string) (string, error) {
	if !strings.Contains(s, "${") {
		return s, nil
	}
	var bad string
	out := macroRefRe.ReplaceAllStringFunc(s, func(m string) string {
		name := m[2 : len(m)-1]
		rep, ok := macros[name]
		if !ok {
			bad = name
			return m
		}
		return rep
	})
	if bad != "" {
		return "", fmt.Errorf("slots/catalog.json: unknown macro ${%s}", bad)
	}
	return out, nil
}

func parseSlotCatalog(rawText string) (*slotCatalog, error) {
	dec := json.NewDecoder(strings.NewReader(shared.StripUtf8Bom(rawText)))
	dec.DisallowUnknownFields()
	var doc catalogFileJSON
	if err := dec.Decode(&doc); err != nil {
		return nil, fmt.Errorf("invalid %s: %w", slotCatalogFile, err)
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return nil, fmt.Errorf("invalid %s: trailing content", slotCatalogFile)
	}
	macros, err := resolveCatalogMacros(doc.Macros)
	if err != nil {
		return nil, err
	}
	exp := func(s string) (string, error) { return expandCatalogString(s, macros) }
	expMap := func(m map[string]string) (map[string]string, error) {
		if len(m) == 0 {
			return nil, nil
		}
		out := make(map[string]string, len(m))
		for k, v := range m {
			ev, err := exp(v)
			if err != nil {
				return nil, err
			}
			out[k] = ev
		}
		return out, nil
	}

	groups := make(map[string][]slotPlace, len(doc.PlaceGroups))
	for gname, items := range doc.PlaceGroups {
		var list []slotPlace
		for _, item := range items {
			at, err := exp(item.At)
			if err != nil {
				return nil, err
			}
			inner, err := exp(item.Inner)
			if err != nil {
				return nil, err
			}
			list = append(list, slotPlace{name: item.Name, at: at, inner: inner})
		}
		groups[gname] = list
	}

	tokenPlaces := make(map[string][]catalogTokenPlace, len(doc.TokenPlaces))
	for target, list := range doc.TokenPlaces {
		expanded := make([]catalogTokenPlace, len(list))
		for i, tp := range list {
			sel, err := exp(tp.Sel)
			if err != nil {
				return nil, err
			}
			expanded[i] = catalogTokenPlace{Name: tp.Name, Sel: sel, Containers: slices.Clone(tp.Containers)}
		}
		tokenPlaces[target] = expanded
	}

	var rawRows []slotWithPlaces
	var areas []string
	hasDialogSub := map[string]bool{}
	for _, area := range doc.Areas {
		if area.Name == "" {
			return nil, fmt.Errorf("%s: empty area name", slotCatalogFile)
		}
		areas = append(areas, area.Name)
		for _, s := range area.Slots {
			def, places, err := convertCatalogSlot(s, doc.Closer, groups, exp, expMap)
			if err != nil {
				return nil, err
			}
			for _, pl := range places {
				if pl.name == "dialog" || pl.name == "settings" {
					hasDialogSub[def.name] = true
				}
			}
			rawRows = append(rawRows, slotWithPlaces{def: def.pressable(), in: places})
		}
	}

	table := expandPlaces(rawRows)
	byID := make(map[string]*slotDef, len(table))
	for i := range table {
		// The empty name terminates parent lookups in resolveIn.
		if strings.TrimSpace(table[i].name) == "" {
			return nil, fmt.Errorf("%s: empty slot name", slotCatalogFile)
		}
		if _, dup := byID[table[i].name]; dup {
			return nil, fmt.Errorf("%s: duplicate slot %q", slotCatalogFile, table[i].name)
		}
		byID[table[i].name] = &table[i]
	}

	// Resolve the dependency order once. A cycle here would otherwise
	// recurse without a bound even when listing an empty palette.
	var followers []*slotDef
	visiting := map[*slotDef]bool{}
	var visit func(*slotDef) error
	visit = func(d *slotDef) error {
		if d.from == "" {
			return nil
		}
		if active, seen := visiting[d]; seen {
			if active {
				return fmt.Errorf("%s: circular slot reference at %s", slotCatalogFile, d.name)
			}
			return nil
		}
		source := byID[d.from]
		if source == nil {
			return fmt.Errorf("%s: %s follows unknown slot %q", slotCatalogFile, d.name, d.from)
		}
		visiting[d] = true
		if err := visit(source); err != nil {
			return err
		}
		visiting[d] = false
		followers = append(followers, d)
		return nil
	}
	for i := range table {
		if err := visit(&table[i]); err != nil {
			return nil, err
		}
	}

	components := map[string]*slotDef{}
	for i := range table {
		def := &table[i]
		if def.kind == "" {
			continue
		}
		c := components[def.kind]
		if c == nil {
			c = &slotDef{name: def.kind, fillOnly: true, noFill: true, frameMode: frameNone, state: map[string]string{}}
			components[def.kind] = c
		}
		c.fillOnly, c.noFill = c.fillOnly && def.fillOnly, c.noFill && def.noFill
		c.ornament, c.padded, c.soft = c.ornament || def.ornament, c.padded || def.padded, c.soft || def.soft
		c.opacity, c.masked = c.opacity || def.opacity, c.masked || def.masked
		if def.frameMode == frameLayer || (def.frameMode == frameSliced && c.frameMode == frameNone) {
			c.frameMode = def.frameMode
		}
		if def.slide != nil {
			c.slide = def.slide
		}
		if def.accent {
			continue
		}
		for state, suffix := range def.state {
			c.state[state] = suffix
		}
	}

	return &slotCatalog{
		hash:          sha256.Sum256([]byte(rawText)),
		sits:          maps.Clone(doc.Sits),
		narrowSits:    maps.Clone(doc.NarrowSits),
		tokenPlaces:   tokenPlaces,
		componentDocs: maps.Clone(doc.Components),
		areas:         areas,
		table:         table,
		byID:          byID,
		followers:     followers,
		components:    components,
		hasDialogSub:  hasDialogSub,
		stFocus:       pickStr(macros["stFocus"], `:is(button, input, [role="button"], [role="tab"], [role="switch"], .ag-st-card, .ag-st-thumb)`),
		dialogSel:     pickStr(macros["dialog"], `.agy-dialog`),
		settingsSel:   pickStr(macros["settings"], `.settings-modal-container`),
		dockedSel:     pickStr(macros["docked"], `[data-side-panel-docked="true"]`),
	}, nil
}

type slotWithPlaces struct {
	def slotDef
	in  []slotPlace
}

func convertCatalogSlot(
	s catalogSlotJSON,
	closer []string,
	groups map[string][]slotPlace,
	exp func(string) (string, error),
	expMap func(map[string]string) (map[string]string, error),
) (slotDef, []slotPlace, error) {
	var scope slotScope
	switch s.Scope {
	case "":
		scope = slotAnywhere
	case "shell":
		scope = slotShell
	case "dock":
		scope = slotDock
	case "studio":
		scope = slotStudio
	default:
		return slotDef{}, nil, fmt.Errorf("%s: slot %s has unknown scope %q", slotCatalogFile, s.Name, s.Scope)
	}
	var fmode slotFrameMode
	switch s.Frame {
	case "":
		fmode = frameAuto
	case "none":
		fmode = frameNone
	case "layer":
		fmode = frameLayer
	default:
		return slotDef{}, nil, fmt.Errorf("%s: slot %s has unknown frame mode %q", slotCatalogFile, s.Name, s.Frame)
	}
	switch s.SVG {
	case "", "line", "area":
	default:
		return slotDef{}, nil, fmt.Errorf("%s: slot %s has unknown svg mode %q", slotCatalogFile, s.Name, s.SVG)
	}
	switch s.Rim {
	case "", "hover", "focus", "selected", "active":
	default:
		return slotDef{}, nil, fmt.Errorf("%s: slot %s has unknown rim state %q", slotCatalogFile, s.Name, s.Rim)
	}

	var err error
	def := slotDef{
		name:       s.Name,
		kind:       s.Kind,
		from:       s.From,
		rim:        s.Rim,
		exact:      s.Exact,
		scope:      scope,
		svg:        s.SVG,
		frameMode:  fmode,
		ornament:   s.Ornament,
		hideBefore: s.HideBefore,
		noFill:    s.NoFill,
		fillOnly:  s.FillOnly,
		padded:    s.Padded,
		opacity:   s.Opacity,
		masked:    s.Masked,
		static:    s.Static,
		clipped:   s.Clipped,
		accent:    s.Accent,
		soft:      s.Soft,
		wide:      s.Wide,
		noText:    s.NoText,
		ownInk:    s.OwnInk,
		z:         [2]string{s.FrameZ, s.OrnamentZ},
	}
	for _, pair := range []struct {
		dst *string
		src string
	}{
		{&def.sel, s.Sel}, {&def.deco, s.Deco}, {&def.edge, s.Edge}, {&def.border, s.Border},
		{&def.text, s.Text}, {&def.pad, s.Pad}, {&def.padBelow, s.PadBelow}, {&def.box, s.Box},
		{&def.over, s.Over}, {&def.page, s.Page}, {&def.inner, s.Inner}, {&def.sticky, s.Sticky},
		{&def.loose, s.Loose}, {&def.keep, s.Keep},
	} {
		if *pair.dst, err = exp(pair.src); err != nil {
			return slotDef{}, nil, fmt.Errorf("%s (%s): %w", slotCatalogFile, s.Name, err)
		}
	}
	if def.state, err = expMap(s.State); err != nil {
		return slotDef{}, nil, fmt.Errorf("%s (%s.state): %w", slotCatalogFile, s.Name, err)
	}
	if def.textState, err = expMap(s.TextState); err != nil {
		return slotDef{}, nil, fmt.Errorf("%s (%s.textState): %w", slotCatalogFile, s.Name, err)
	}
	if s.YieldsCloser {
		def.yields = slices.Clone(closer)
	}
	if s.Slide != nil {
		var sl slotSlider
		sl.item = s.Slide.Item
		for _, pair := range []struct {
			dst *string
			src string
		}{{&sl.fill, s.Slide.Fill}, {&sl.shadow, s.Slide.Shadow}, {&sl.radius, s.Slide.Radius}, {&sl.ink, s.Slide.Ink}, {&sl.above, s.Slide.Above}} {
			if *pair.dst, err = exp(pair.src); err != nil {
				return slotDef{}, nil, fmt.Errorf("%s (%s.slide): %w", slotCatalogFile, s.Name, err)
			}
		}
		def.slide = &sl
	}

	var places []slotPlace
	for _, p := range s.In {
		switch {
		case p.Group != "":
			g, ok := groups[p.Group]
			if !ok {
				return slotDef{}, nil, fmt.Errorf("%s (%s): unknown place group %q", slotCatalogFile, s.Name, p.Group)
			}
			places = append(places, g...)
		case len(p.Marks) > 0:
			places = append(places, slotMarks(p.Marks...)...)
		case len(p.MarksIn) > 0:
			places = append(places, slotMarksIn(p.MarksIn...)...)
		default:
			at, err := exp(p.At)
			if err != nil {
				return slotDef{}, nil, fmt.Errorf("%s (%s.%s): %w", slotCatalogFile, s.Name, p.Name, err)
			}
			inner, err := exp(p.Inner)
			if err != nil {
				return slotDef{}, nil, fmt.Errorf("%s (%s.%s): %w", slotCatalogFile, s.Name, p.Name, err)
			}
			places = append(places, slotPlace{name: p.Name, at: at, inner: inner})
		}
	}
	return def, places, nil
}

func slotMarks(ids ...string) (places []slotPlace) {
	for _, id := range ids {
		places = append(places, slotPlace{name: id, at: `[data-ag-id="` + id + `"]`})
	}
	return places
}

func slotMarksIn(ids ...string) []slotPlace {
	places := slotMarks(ids...)
	for i := range places {
		places[i].at += ` > *`
	}
	return places
}

func (c *slotCatalog) byName(name string) *slotDef {
	if c == nil {
		return nil
	}
	return c.byID[name]
}

func (c *slotCatalog) sitsOn(d *slotDef) string {
	id := pickStr(d.parent, d.name)
	if d.parent != "" {
		if narrow := strings.TrimPrefix(d.name, id+"."); narrow != "" {
			if place := c.narrowSits[narrow]; place != "" {
				return place
			}
		}
	}
	area, _, _ := strings.Cut(id, ".")
	return pickStr(c.sits[id], c.sits[area])
}

var (
	defaultCatalogOnce sync.Once
	defaultCatalogVal  *slotCatalog

	customCatalogMu   sync.Mutex
	customCatalogHash [32]byte
	customCatalogVal  *slotCatalog
)

func defaultCatalog() *slotCatalog {
	defaultCatalogOnce.Do(func() {
		raw := EmbeddedSource().read(slotCatalogFile)
		cat, err := parseSlotCatalog(raw)
		if err != nil {
			panic(err)
		}
		defaultCatalogVal = cat
	})
	return defaultCatalogVal
}

func (s Source) slotCatalog() (*slotCatalog, error) {
	if s.fixedCatalog != nil {
		return s.fixedCatalog, nil
	}
	if s.FS == nil || s.isEmbedded() || !s.exists(slotCatalogFile) {
		return defaultCatalog(), nil
	}
	raw := s.read(slotCatalogFile)
	sum := sha256.Sum256([]byte(raw))
	customCatalogMu.Lock()
	defer customCatalogMu.Unlock()
	if customCatalogVal != nil && customCatalogHash == sum {
		return customCatalogVal, nil
	}
	cat, err := parseSlotCatalog(raw)
	if err != nil {
		return nil, err
	}
	customCatalogHash = sum
	customCatalogVal = cat
	return cat, nil
}

// slotPressed are the components that people click. All of their ids get the pressed state and the keyboard focus here, so
// none is forgotten.
// The value tells whether they can hold buttons of their own, which must not press the whole row.
var slotPressed = map[string]bool{
	"button": false, "buttonPrimary": false, "buttonDanger": false, "iconButton": false, "textButton": false,
	"segmentItem": false, "row": true, "tab": true, "tile": true,
}

func (d slotDef) pressable() slotDef {
	holds, ok := slotPressed[d.kind]
	if !ok || d.state["hover"] == "" || d.text != "" {
		return d
	}
	d.state = maps.Clone(d.state)
	if d.state["focus"] == "" {
		d.state["focus"] = ":focus-visible"
	}
	if d.state["active"] != "" {
		return d
	}
	var not []string
	if holds {
		not = append(not, ":has(button:active)")
	}
	if on := d.state["selected"]; on != "" {
		not = append(not, on)
	}
	d.state["active"] = ":active"
	if len(not) > 0 {
		d.state["active"] += ":not(" + strings.Join(not, ", ") + ")"
	}
	return d
}
