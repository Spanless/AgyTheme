package bundle

import (
	"maps"
	"reflect"
	"slices"
	"strings"

	"github.com/Spanless/AgyTheme/internal/shared"
)

const (
	schemaDraft202012  = "https://json-schema.org/draft/2020-12/schema"
	paletteSchemaID    = "https://github.com/Spanless/AgyTheme/schemas/palette.schema.json"
	themeSlotsSchemaID = "https://github.com/Spanless/AgyTheme/schemas/theme-slots.schema.json"
	themeExtVarPattern = "^--theme-[A-Za-z0-9_-]+$"
	slotLengthsPattern = `^(?:0|(?:\d*\.)?\d+(?:px|em|rem))(?: +(?:0|(?:\d*\.)?\d+(?:px|em|rem))){0,3}$`
)

type schemaFieldMeta struct {
	desc string
	enum []string
	min  *int
	max  *int
	hex  bool
}

func intPtr(v int) *int { return &v }

var schemaFieldHints = map[string]schemaFieldMeta{
	"typography.display":             {desc: "Display / editorial font stack (--ag-font-display)."},
	"typography.numFont":             {desc: "Tabular numeric font stack for telemetry (--ag-theme-num-font / --ag-dk-num-font)."},
	"typography.weightLight":         {min: intPtr(100), max: intPtr(900)},
	"typography.weightBold":          {min: intPtr(100), max: intPtr(900)},
	"radius.menu":                    {desc: "Floating menu / popover corner radius (--ag-radius-menu)."},
	"radius.studioGallery":           {desc: "Studio theme card radius (--ag-studio-radius-gallery)."},
	"radius.studioSeg":               {desc: "Studio segmented control track radius (--ag-studio-radius-seg)."},
	"radius.studioPill":              {desc: "Studio segmented pill button radius (--ag-studio-radius-pill)."},
	"traits.borderStyle":             {enum: []string{"hairline", "borderless"}, desc: `Choose "borderless" for pure tonal surface hierarchy without structural borders across Host, Dock, and Studio.`},
	"mode.traits.sidebarActionStyle": {enum: []string{"fade", "truncate"}, desc: `"truncate" removes the opaque hover gradient mask on sidebar actions and reserves right padding instead.`},
	"tokens.background":              {hex: true, desc: "Main content area."},
	"tokens.foreground":              {hex: true, desc: "Text."},
	"tokens.primary":                 {hex: true, desc: "Send button and other main actions."},
	"tokens.accent":                  {hex: true, desc: "Highlights, links and selected states. Defaults to primary."},
	"tokens.line":                    {hex: true, desc: "Dividers, picked against background and re-balanced on other surfaces."},
	"tokens.success":                 {hex: true, desc: "Success."},
	"tokens.warning":                 {hex: true, desc: "Warning."},
	"tokens.error":                   {hex: true, desc: "Error."},
	"tokens.sidebar":                 {hex: true, desc: "Sidebar and window frame."},
	"tokens.card":                    {hex: true, desc: "Cards."},
	"tokens.composer":                {hex: true, desc: "Message composer."},
	"tokens.bubble":                  {hex: true, desc: "User message bubble."},
	"tokens.code":                    {hex: true, desc: "Code block."},
	"tokens.field":                   {hex: true, desc: "Inputs and selects."},
	"tokens.menu":                    {hex: true, desc: "Menus and popovers."},
	"tokens.tooltip":                 {hex: true, desc: "Tooltips."},
	"tokens.dialog":                  {hex: true, desc: "Dialogs and settings."},
	"tokens.dock":                    {hex: true, desc: "Usage dock."},
	"tokens.charts.cache":            {hex: true, desc: "Cached input."},
	"tokens.charts.fresh":            {hex: true, desc: "New input."},
	"tokens.charts.think":            {hex: true, desc: "Thinking."},
	"tokens.charts.resp":             {hex: true, desc: "Output."},
	"tokens.charts.mcp":              {hex: true, desc: "The MCP share of the context."},
	"base.surfaces.shell":            {hex: true},
	"base.surfaces.background":       {hex: true},
	"base.surfaces.card":             {hex: true},
	"base.surfaces.popover":          {hex: true},
	"base.surfaces.secondary":        {hex: true},
	"base.surfaces.muted":            {hex: true},
	"base.surfaces.sidebarSecondary": {hex: true},
	"base.surfaces.sidebarMuted":     {hex: true},
	"base.ink.foreground":            {hex: true},
	"base.ink.secondary":             {hex: true},
	"base.ink.muted":                 {hex: true},
	"base.ink.placeholder":           {hex: true},
	"base.ink.heading":               {hex: true},
	"base.ink.code":                  {hex: true},
	"base.ink.inlineCode":            {hex: true},
	"base.ink.strong":                {hex: true},
	"base.brand.primary":             {hex: true},
	"base.brand.primaryForeground":   {hex: true},
	"base.brand.accent":              {hex: true},
	"base.brand.accentForeground":    {hex: true},
	"art.backdrop.dynamic":           {desc: "Live animated scene rendering default (when hook.js registers createLiveScene)."},
	"art.backdrop.interactive":       {desc: "Pointer parallax / spotlight interaction default (when hook.js registers createLiveScene)."},
	"art.backdrop.style":             {enum: []string{"off", "soft", "scenic", "immersive"}, desc: "Floating surface veil style preset."},
	"art.backdrop.chrome":            {min: intPtr(20), max: intPtr(98), desc: "Topbar + sidebar top veil opacity percentage."},
	"art.backdrop.chromeEnd":         {min: intPtr(15), max: intPtr(98), desc: "Sidebar bottom veil opacity percentage."},
	"art.backdrop.chromeBlur":        {min: intPtr(0), max: intPtr(24), desc: "Optional sidebar frost blur radius in px."},
	"art.backdrop.chatCore":          {min: intPtr(80), max: intPtr(100), desc: "Central chat reading sanctuary veil opacity percentage."},
	"art.backdrop.chatEdge":          {min: intPtr(20), max: intPtr(98), desc: "Wide-margin outer veil opacity percentage."},
	"art.backdrop.chatFeather":       {min: intPtr(0), max: intPtr(100), desc: "Horizontal feather transition ratio across chat margins."},
	"art.backdrop.ambientBlur":       {min: intPtr(0), max: intPtr(40), desc: "GPU dual-depth ambient backdrop blur radius in px."},
	"art.backdrop.edgeReveal":        {min: intPtr(0), max: intPtr(100), desc: "Outer figurative edge reveal percentage."},
	"art.backdrop.sidePanel":         {min: intPtr(65), max: intPtr(100), desc: "Right auxiliary side panel veil opacity percentage."},
	"art.backdrop.cleanChat":         {desc: "Optional clean-ambient layer default (presence exposes the per-theme clean chat canvas toggle in Studio)."},
}

func schemaOM(kv ...any) *shared.OrderedMap {
	om := shared.NewOrderedMap()
	for i := 0; i+1 < len(kv); i += 2 {
		om.Set(kv[i].(string), kv[i+1])
	}
	return om
}

func reflectSchemaObject(prefix string, typ reflect.Type, desc string, deprecated bool) *shared.OrderedMap {
	if typ.Kind() == reflect.Pointer {
		typ = typ.Elem()
	}
	obj := schemaOM("type", "object")
	if desc != "" {
		obj.Set("description", desc)
	}
	obj.Set("additionalProperties", false)
	props := shared.NewOrderedMap()
	for _, f := range reflect.VisibleFields(typ) {
		if !f.IsExported() {
			continue
		}
		name, _, _ := strings.Cut(f.Tag.Get("json"), ",")
		if name == "" || name == "-" {
			continue
		}
		path := name
		if prefix != "" {
			path = prefix + "." + name
		}
		ft := f.Type
		if ft.Kind() == reflect.Pointer {
			ft = ft.Elem()
		}
		meta := schemaFieldHints[path]
		var prop *shared.OrderedMap
		switch ft.Kind() {
		case reflect.Struct:
			subDesc := meta.desc
			if path == "tokens.charts" && subDesc == "" {
				subDesc = "Colors of the usage series in the dock, its tooltip and the Studio charts. Each one is optional. A color that is too faint on the dock is deepened or lifted."
			}
			prop = reflectSchemaObject(path, ft, subDesc, false)
		case reflect.Bool:
			prop = schemaOM("type", "boolean")
		case reflect.Int:
			prop = schemaOM("type", "integer")
			if meta.min != nil {
				prop.Set("minimum", *meta.min)
			}
			if meta.max != nil {
				prop.Set("maximum", *meta.max)
			}
		default:
			if meta.hex {
				prop = schemaOM("$ref", "#/$defs/opaqueHex")
			} else {
				prop = schemaOM("type", "string")
				if len(meta.enum) > 0 {
					vals := make([]any, len(meta.enum))
					for i, v := range meta.enum {
						vals[i] = v
					}
					prop.Set("enum", vals)
				}
			}
		}
		if meta.desc != "" && ft.Kind() != reflect.Struct {
			prop.Set("description", meta.desc)
		}
		props.Set(name, prop)
	}
	obj.Set("properties", props)
	if deprecated {
		obj.Set("deprecated", true)
	}
	return obj
}

func slotPaintProps(fields []string) *shared.OrderedMap {
	has := func(name string) bool { return slices.Contains(fields, name) }
	props := shared.NewOrderedMap()
	if has("fill") {
		props.Set("fill", schemaOM("type", "string", "description", "CSS background value: a color, gradient, image or several layers."))
	}
	if has("ink") {
		props.Set("ink", schemaOM("type", "string", "description", "Text or stroke color."))
	}
	if has("inkMuted") {
		props.Set("inkMuted", schemaOM("type", "string", "description", "Color of secondary text inside, such as subtitles and times."))
	}
	if has("shadow") {
		props.Set("shadow", schemaOM("type", "string", "description", "CSS box-shadow value."))
	}
	if has("opacity") {
		props.Set("opacity", schemaOM("type", "string", "description", "Numeric opacity in [0, 1], such as 0.8."))
	}
	if has("mask") {
		props.Set("mask", schemaOM("type", "string", "description", "CSS mask-image value, such as linear-gradient(#000, transparent)."))
	}
	if has("frame") {
		props.Set("frame", schemaOM("$ref", "#/$defs/slotFrame"))
	} else if has("frame with slice") {
		props.Set("frame", schemaOM("$ref", "#/$defs/slotFrameSliced"))
	}
	if has("ornament") {
		props.Set("ornament", schemaOM("$ref", "#/$defs/slotOrnament"))
	}
	return props
}

func slotAbilitySentence(fields, states []string) string {
	out := strings.Join(fields, ", ")
	if len(states) > 0 {
		out += "; states: " + strings.Join(states, ", ")
	}
	return out
}

// GenerateSchemas builds strict JSON Schemas (Draft 2020-12) for palette.json and slots/*.json
// directly from the Go palette structs and core/slots/catalog.json so schemas never drift.
func GenerateSchemas() (paletteSchema, slotsSchema []byte, err error) {
	return generateSchemasFor(defaultCatalog())
}

func generateSchemasFor(cat *slotCatalog) (paletteSchema, slotsSchema []byte, err error) {
	if cat == nil {
		cat = defaultCatalog()
	}

	defs := shared.NewOrderedMap()
	defs.Set("opaqueHex", schemaOM(
		"type", "string",
		"pattern", "^#[0-9A-Fa-f]{6}$",
		"description", "Opaque 6-digit hex color (#RRGGBB). Validated against WCAG AA >= 4.5:1 contrast rules.",
	))

	// Mode palette ($defs/modePalette).
	modeProps := shared.NewOrderedMap()
	modeProps.Set("tokens", schemaOM("$ref", "#/$defs/tokens"))
	baseObj := reflectSchemaObject("base", reflect.TypeFor[Foundation](), "Full base colors. Optional and partial when tokens is present.", false)
	modeProps.Set("base", baseObj)
	modeProps.Set("state", reflectSchemaObject("state", reflect.TypeFor[StateTokens](), "", false))
	modeProps.Set("components", reflectSchemaObject("oldComponents", reflect.TypeFor[oldComponents](), "Old form, use top-level components and slots/*.json.", true))

	artObj := reflectSchemaObject("art", reflect.TypeFor[ArtSpec](), "", false)
	if artProps, ok := artObj.Get("properties"); ok {
		artProps.(*shared.OrderedMap).Set("crest", reflectSchemaObject("art.crest", reflect.TypeFor[oldCrest](),
			"Old form, use the ornament of a slot. Open composer decorative crest tokens (--ag-composer-crest-bg / --ag-composer-crest-image).", true))
	}
	modeProps.Set("art", artObj)
	modeProps.Set("traits", reflectSchemaObject("mode.traits", reflect.TypeFor[ModeTraits](), "Universal per-mode Host engine switches.", false))
	modeProps.Set("extensions", schemaOM(
		"type", "object",
		"description", "Additional properties reserved for theme artwork.",
		"propertyNames", schemaOM("pattern", themeExtVarPattern),
		"additionalProperties", schemaOM("type", "string"),
	))

	defs.Set("modePalette", schemaOM(
		"type", "object",
		"additionalProperties", false,
		"properties", modeProps,
		"anyOf", []any{
			schemaOM("required", []any{"tokens"}),
			schemaOM("required", []any{"base"}, "properties", schemaOM("base", schemaOM("$ref", "#/$defs/fullBase"))),
		},
	))

	tokensObj := reflectSchemaObject("tokens", reflect.TypeFor[PaletteTokens](),
		"Short way to color a mode. Three colors are enough. Everything else is derived for the surface it sits on, and any field under base, state or components wins.", false)
	tokensObj.Set("required", []any{"background", "foreground", "primary"})
	defs.Set("tokens", tokensObj)

	defs.Set("fullBase", schemaOM(
		"type", "object",
		"required", []any{"surfaces", "ink", "brand"},
		"properties", schemaOM(
			"surfaces", schemaOM("required", []any{"shell", "background", "card", "popover", "secondary", "muted", "sidebarSecondary", "sidebarMuted"}),
			"ink", schemaOM("required", []any{"foreground", "secondary", "muted", "placeholder"}),
			"brand", schemaOM("required", []any{"primary", "primaryForeground", "accent", "accentForeground"}),
		),
	))

	frameProps := schemaOM(
		"image", schemaOM("type", "string", "description", "CSS image, or none to draw no frame. In a state, none takes off the frame of the resting look."),
		"slice", schemaOM("type", "string", "description", "border-image-slice, such as 32 30."),
		"width", schemaOM("type", "string", "pattern", slotLengthsPattern, "description", "One to four px, em or rem lengths."),
		"outset", schemaOM("type", "string", "pattern", slotLengthsPattern, "description", "Distance the frame reaches outside the element."),
		"repeat", schemaOM("type", "string", "description", "border-image-repeat."),
	)
	defs.Set("slotFrame", schemaOM(
		"type", "object",
		"additionalProperties", false,
		"required", []any{"image"},
		"description", "Border drawn around the element via a dedicated layer. A nine-slice when slice is set, otherwise an even ring.",
		"properties", frameProps,
	))
	defs.Set("slotFrameSliced", schemaOM(
		"type", "object",
		"additionalProperties", false,
		"required", []any{"image"},
		"description", "Nine-slice border-image drawn on the element itself (slice required unless image is none).",
		"properties", frameProps,
		"anyOf", []any{
			schemaOM("required", []any{"image", "slice"}),
			schemaOM("properties", schemaOM("image", schemaOM("const", "none"))),
		},
	))
	defs.Set("slotOrnament", schemaOM(
		"type", "object",
		"additionalProperties", false,
		"required", []any{"image"},
		"description", "One decorative layer placed like a CSS background.",
		"properties", schemaOM(
			"image", schemaOM("type", "string", "description", "CSS image, or none to draw no ornament. In a state, none takes off the ornament of the resting look."),
			"at", schemaOM("type", "string", "description", "background-position."),
			"size", schemaOM("type", "string", "description", "background-size."),
			"repeat", schemaOM("type", "string", "description", "background-repeat."),
			"outset", schemaOM("type", "string", "pattern", slotLengthsPattern, "description", "Distance the layer reaches outside the element."),
			"mask", schemaOM("type", "string"),
			"opacity", schemaOM("type", "string"),
		),
	))
	defs.Set("slotSlide", schemaOM(
		"type", "object",
		"additionalProperties", false,
		"description", "Lets the selected look of a segmented control in the usage dock or Studio slide to the item that was clicked.",
		"properties", schemaOM(
			"time", schemaOM("type", "string", "pattern", `^(?:\d*\.)?\d+m?s$`, "description", "Length of the slide, 240ms by default. 0s turns off what a wider level turned on."),
			"ease", schemaOM("type", "string", "description", "CSS easing such as ease-out or cubic-bezier(.2, .8, .2, 1), without var()."),
			"invert", schemaOM("type", "boolean", "description", "Inverts track and label colors across the sliding indicator edge (requires an opaque track fill)."),
		),
	))

	paintDefBySig := map[string]string{}
	var paintDefs [][2]any
	ensurePaintDef := func(fields []string) string {
		props := slotPaintProps(fields)
		sig := strings.Join(props.Keys(), ",")
		if ref, ok := paintDefBySig[sig]; ok {
			return ref
		}
		name := "slotPaint_" + itoa(len(paintDefs)+1)
		ref := "#/$defs/" + name
		paintDefBySig[sig] = ref
		paintDefs = append(paintDefs, [2]any{name, schemaOM(
			"type", "object",
			"additionalProperties", false,
			"properties", props,
		)})
		return ref
	}

	slotDefBySig := map[string]string{}
	var slotDefs [][2]any
	ensureSlotDef := func(def *slotDef, allowInherit bool) string {
		fields, states := def.abilities()
		props := slotPaintProps(fields)
		if slices.Contains(fields, "radius") {
			props.Set("radius", schemaOM("type", "string", "description", "CSS border-radius."))
		}
		if slices.Contains(fields, "pad") {
			props.Set("pad", schemaOM("type", "string", "pattern", slotLengthsPattern, "description", "Extra padding (one to four px, em or rem lengths)."))
		}
		if slices.Contains(fields, "slide") {
			props.Set("slide", schemaOM("$ref", "#/$defs/slotSlide"))
		}
		if len(states) > 0 {
			pRef := ensurePaintDef(fields)
			for _, st := range states {
				stSchema := schemaOM("$ref", pRef)
				if st == "focus" {
					stSchema.Set("description", "Keyboard focus. Clickable controls inherit hover when focus is omitted.")
				}
				props.Set(st, stSchema)
			}
		}
		if allowInherit {
			props.Set("inherit", schemaOM("type", "boolean", "description", "Set to false to ignore wider levels and start from the palette."))
		}
		sig := strings.Join(props.Keys(), ",") + "|frame:" + itoa(int(def.frameMode))
		if ref, ok := slotDefBySig[sig]; ok {
			return ref
		}
		name := "slot_" + itoa(len(slotDefs)+1)
		ref := "#/$defs/" + name
		slotDefBySig[sig] = ref
		slotDefs = append(slotDefs, [2]any{name, schemaOM(
			"type", "object",
			"additionalProperties", false,
			"properties", props,
		)})
		return ref
	}

	compProps := shared.NewOrderedMap()
	for _, name := range slices.Sorted(maps.Keys(cat.components)) {
		cdef := cat.components[name]
		fields, states := cdef.abilities()
		ref := ensureSlotDef(cdef, false)
		desc := strings.TrimSpace(cat.componentDocs[name])
		if desc != "" && !strings.HasSuffix(desc, ".") {
			desc += "."
		}
		if desc != "" {
			desc += " "
		}
		desc += "Supports " + slotAbilitySentence(fields, states) + "."
		compProps.Set(name, schemaOM("$ref", ref, "description", desc))
	}

	slotProps := shared.NewOrderedMap()
	for i := range cat.table {
		def := &cat.table[i]
		fields, states := def.abilities()
		ref := ensureSlotDef(def, true)
		var parts []string
		if def.parent != "" {
			parts = append(parts, "A narrower place inside "+def.parent+".")
		}
		parts = append(parts, "Supports "+slotAbilitySentence(fields, states)+".")
		if def.parent == "" && def.kind != "" {
			parts = append(parts, "Component "+def.kind+".")
		}
		if def.from != "" {
			parts = append(parts, "Follows "+def.from+".")
		}
		slotProps.Set(def.name, schemaOM("$ref", ref, "description", strings.Join(parts, " ")))
	}

	for _, entry := range paintDefs {
		defs.Set(entry[0].(string), entry[1])
	}
	for _, entry := range slotDefs {
		defs.Set(entry[0].(string), entry[1])
	}

	rootProps := shared.NewOrderedMap()
	rootProps.Set("$schema", schemaOM("type", "string", "description", "Optional JSON Schema reference for editor validation."))
	rootProps.Set("version", schemaOM("type", "integer", "const", PaletteVersion, "description", "Theme contract version, independent of the release version."))
	rootProps.Set("typography", reflectSchemaObject("typography", reflect.TypeFor[PaletteTypography](), "", false))
	rootProps.Set("radius", reflectSchemaObject("radius", reflect.TypeFor[PaletteRadius](), "", false))
	rootProps.Set("traits", reflectSchemaObject("traits", reflect.TypeFor[ThemeTraits](), "Universal theme-wide engine switches.", false))
	rootProps.Set("dockStyle", reflectSchemaObject("dockStyle", reflect.TypeFor[oldDockStyle](), "Old form, use the dock.* slots.", true))
	rootProps.Set("components", schemaOM(
		"type", "object",
		"description", "Shared component looks across Host, Usage Dock and Studio. Narrower slots override them field by field.",
		"additionalProperties", false,
		"properties", compProps,
	))
	rootProps.Set("slots", schemaOM(
		"type", "object",
		"description", "Declarative visual slots across Host, Usage Dock and Studio. Every slot rejects unsupported fields and unknown slot IDs.",
		"additionalProperties", false,
		"properties", slotProps,
	))
	rootProps.Set("light", schemaOM("$ref", "#/$defs/modePalette"))
	rootProps.Set("dark", schemaOM("$ref", "#/$defs/modePalette"))

	paletteDoc := schemaOM(
		"$schema", schemaDraft202012,
		"$id", paletteSchemaID,
		"title", "AgyTheme Theme Palette (palette.json)",
		"description", "Single-source-of-truth design tokens, declarative Host/Dock/Studio slots, and universal engine traits compiled into CSS for Host, Telemetry Pane, Studio, and Swarm.",
		"type", "object",
		"required", []any{"version", "light", "dark"},
		"additionalProperties", false,
		"properties", rootProps,
		"$defs", defs,
	)

	slotsDoc := schemaOM(
		"$schema", schemaDraft202012,
		"$id", themeSlotsSchemaID,
		"title", "AgyTheme Slot File (slots/*.json)",
		"description", "slots/shared.json holds the components of a theme. Every other file is named after an area and holds the ids that start with that name, such as sidebar.item in slots/sidebar.json. A name is written in one file only.",
		"type", "object",
		"additionalProperties", false,
		"properties", schemaOM(
			"$schema", schemaOM("type", "string", "description", "Optional JSON Schema reference for editor validation."),
			"components", schemaOM("$ref", "palette.schema.json#/properties/components", "description", "Only in slots/shared.json."),
			"slots", schemaOM("$ref", "palette.schema.json#/properties/slots", "description", "Only ids of the area the file is named after."),
			"light", schemaOM("$ref", "#/$defs/variables", "description", "Variables in light mode."),
			"dark", schemaOM("$ref", "#/$defs/variables", "description", "Variables in dark mode."),
		),
		"$defs", schemaOM(
			"variables", schemaOM(
				"type", "object",
				"propertyNames", schemaOM("pattern", themeExtVarPattern),
				"additionalProperties", schemaOM("type", "string"),
				"description", "--theme-* variables. Every file of the theme can use them.",
			),
		),
	)

	return shared.MarshalPretty(paletteDoc, "  "), shared.MarshalPretty(slotsDoc, "  "), nil
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var buf [20]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	return string(buf[i:])
}
