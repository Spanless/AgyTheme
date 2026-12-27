package bundle

import (
	"bytes"
	"encoding/json"
	"fmt"
	"reflect"
	"slices"
	"strings"
)

// This file is the old way to style single places: dockStyle, components below light and dark, and art.crest in
// palette.json, and the file craft.css. Slots replace all of it and win over it. Themes that still use it load as
// before. Nothing refers to this file, so deleting it ends the support, and what these fields change goes back to the
// look the engine derives from the palette. The schema marks them as deprecated. The gallery
// fallback to --sk-crest-image (30-gallery.js, 10-gallery.css) has no other writer and can go with it.

func init() {
	hostStyles = append(hostStyles, "craft.css")
	paletteReaders = append(paletteReaders, readOldPoints)
}

func readOldPoints(palette jsonFields, p *ThemePalette) error {
	var dock oldDockStyle
	if err := palette.take("dockStyle", &dock); err != nil {
		return err
	}
	p.vars.dock = oldVars("dockStyle", dock)
	if dock.TitleDotSize != "" {
		p.vars.dock = append(p.vars.dock, cssVar{"dockStyle.titleDotSize", "--ag-dk-title-dot-display", "inline-block"})
	}
	old := oldFields("dockStyle", reflect.ValueOf(dock))
	for name, m := range map[string]*ModePalette{"light": &p.Light, "dark": &p.Dark} {
		err := palette.within(name, func(mode jsonFields) error {
			var c oldComponents
			if err := mode.take("components", &c); err != nil {
				return err
			}
			c.apply(m)
			old = append(old, oldFields("components", reflect.ValueOf(c))...)
			return mode.within("art", func(art jsonFields) error {
				var crest oldCrest
				if err := art.take("crest", &crest); err != nil {
					return err
				}
				vars := oldVars("art.crest", crest)
				m.vars.host = append(m.vars.host, vars...)
				for _, v := range vars {
					v.name = strings.Replace(v.name, "--ag-composer-", "--sk-", 1)
					m.vars.preview = append(m.vars.preview, v)
				}
				old = append(old, oldFields("art.crest", reflect.ValueOf(crest))...)
				return nil
			})
		})
		if err != nil {
			return err
		}
	}
	slices.Sort(old)
	p.Deprecated = slices.Compact(old)
	return nil
}

// oldComponents holds the values the engine normally derives, and the ones only a theme can set.
type oldComponents struct {
	Surfaces  SurfaceOverrides `json:"surfaces"`
	Borders   PaletteBorders   `json:"borders"`
	Shadows   PaletteShadows   `json:"shadows"`
	Controls  oldControls      `json:"controls"`
	Markdown  oldMarkdown      `json:"markdown"`
	Telemetry oldTelemetry     `json:"telemetry"`
	Dock      PaletteDock      `json:"dock"`
	Studio    oldStudio        `json:"studio"`
}

func (c oldComponents) apply(m *ModePalette) {
	m.Surfaces.SurfaceOverrides, m.Borders, m.Shadows, m.Dock = c.Surfaces, c.Borders, c.Shadows, c.Dock
	m.Controls, m.Markdown, m.Studio = c.Controls.PaletteControls, c.Markdown.PaletteMarkdown, c.Studio.PaletteStudio
	m.Telemetry = c.Telemetry.PaletteTelemetry
	controls := oldVars("controls", c.Controls)
	m.vars.host = slices.Concat(oldVars("markdown", c.Markdown), controls)
	m.vars.telemetry = oldVars("telemetry.bars", c.Telemetry.Bars)
	m.vars.studio = oldVars("studio", c.Studio)
	for _, v := range controls {
		if strings.HasPrefix(v.name, "--ag-scrollbar-") {
			m.vars.swarm = append(m.vars.swarm, v)
		}
	}
}

// oldVars turns the fields with a css tag into the variables named there.
func oldVars(at string, from any) (vars []cssVar) {
	val := reflect.ValueOf(from)
	for i := range val.NumField() {
		field := val.Type().Field(i)
		if field.Type.Kind() != reflect.String || strings.TrimSpace(val.Field(i).String()) == "" {
			continue
		}
		for _, name := range strings.Fields(field.Tag.Get("css")) {
			vars = append(vars, cssVar{at + "." + field.Tag.Get("json"), name, val.Field(i).String()})
		}
	}
	return vars
}

// oldFields names what a theme wrote, so it can be told what to move to slots.
func oldFields(at string, val reflect.Value) (names []string) {
	for i := range val.NumField() {
		name, _, _ := strings.Cut(val.Type().Field(i).Tag.Get("json"), ",")
		child := at + "." + name
		if name == "" {
			child = at
		}
		switch f := val.Field(i); {
		case f.Kind() == reflect.Struct:
			names = append(names, oldFields(child, f)...)
		case !f.IsZero():
			names = append(names, child)
		}
	}
	return names
}

// Names match in any case, as they do everywhere else in encoding/json.
func (f jsonFields) take(name string, into any) error {
	for key, raw := range f {
		if !strings.EqualFold(key, name) {
			continue
		}
		delete(f, key)
		dec := json.NewDecoder(bytes.NewReader(raw))
		dec.DisallowUnknownFields()
		if err := dec.Decode(into); err != nil {
			return fmt.Errorf("%s: %w", name, err)
		}
	}
	return nil
}

func (f jsonFields) within(name string, read func(jsonFields) error) error {
	for key, raw := range f {
		var inner jsonFields
		if !strings.EqualFold(key, name) || json.Unmarshal(raw, &inner) != nil || inner == nil {
			continue // the strict reader reports a value that is not an object
		}
		if err := read(inner); err != nil {
			return fmt.Errorf("%s.%w", name, err)
		}
		raw, err := json.Marshal(inner)
		if err != nil {
			return err
		}
		f[key] = raw
	}
	return nil
}

type oldTelemetry struct {
	PaletteTelemetry
	Bars oldBars `json:"bars"`
}

type oldDockStyle struct {
	TitleFont          string `json:"titleFont" css:"--ag-dk-title-font"`
	TitleSize          string `json:"titleSize" css:"--ag-dk-title-size"`
	TitleWeight        string `json:"titleWeight" css:"--ag-dk-title-weight"`
	TitleTracking      string `json:"titleTracking" css:"--ag-dk-title-tracking"`
	TitleTransform     string `json:"titleTransform" css:"--ag-dk-title-transform"`
	TitleColor         string `json:"titleColor" css:"--ag-dk-title-color"`
	TitleDotSize       string `json:"titleDotSize" css:"--ag-dk-title-dot-size"`
	TitleDotRadius     string `json:"titleDotRadius" css:"--ag-dk-title-dot-radius"`
	TitleDotColor      string `json:"titleDotColor" css:"--ag-dk-title-dot-color"`
	TitleDotOpacity    string `json:"titleDotOpacity" css:"--ag-dk-title-dot-opacity"`
	NumWeight          string `json:"numWeight" css:"--ag-dk-num-weight"`
	CpctSize           string `json:"cpctSize" css:"--ag-dk-cpct-size"`
	CpctTracking       string `json:"cpctTracking" css:"--ag-dk-cpct-tracking"`
	DtotTracking       string `json:"dtotTracking" css:"--ag-dk-dtot-tracking"`
	BarHeight          string `json:"barHeight" css:"--ag-dk-bar-h"`
	BarRadius          string `json:"barRadius" css:"--ag-dk-bar-radius-custom"`
	BarSegRadius       string `json:"barSegRadius" css:"--ag-dk-bar-seg-radius"`
	BarCapRadius       string `json:"barCapRadius" css:"--ag-dk-bar-cap-radius"`
	TlbarRadius        string `json:"tlbarRadius" css:"--ag-dk-tlbar-radius"`
	TlthumbColor       string `json:"tlthumbColor" css:"--ag-dk-tlthumb-color"`
	TlthumbOpacity     string `json:"tlthumbOpacity" css:"--ag-dk-tlthumb-opacity"`
	LegendRadius       string `json:"legendRadius" css:"--ag-dk-dot-radius"`
	FdotSize           string `json:"fdotSize" css:"--ag-dk-fdot-size"`
	HcDotRadius        string `json:"hcDotRadius" css:"--ag-dk-hc-dot-radius"`
	PillsRadius        string `json:"pillsRadius" css:"--ag-dk-pills-radius"`
	PillBtnRadius      string `json:"pillBtnRadius" css:"--ag-dk-pill-btn-radius"`
	PillActiveWeight   string `json:"pillActiveWeight" css:"--ag-dk-pill-active-weight"`
	BadgeRadius        string `json:"badgeRadius" css:"--ag-dk-badge-radius"`
	RowRadius          string `json:"rowRadius" css:"--ag-dk-row-radius"`
	CurveWidth         string `json:"curveWidth" css:"--ag-dk-curve-w"`
	CurveOpacity       string `json:"curveOpacity" css:"--ag-dk-curve-opacity"`
	CurveFillOpacity   string `json:"curveFillOpacity" css:"--ag-dk-curve-fill-opacity"`
	HoverBorder        string `json:"hoverBorder" css:"--ag-dk-hover-border"`
	HoverRadius        string `json:"hoverRadius" css:"--ag-dk-hover-radius"`
	HoverTitleFont     string `json:"hoverTitleFont" css:"--ag-dk-hover-title-font"`
	HoverTitleTracking string `json:"hoverTitleTracking" css:"--ag-dk-hover-title-tracking"`
	WfRadius           string `json:"wfRadius" css:"--ag-dk-wf-radius"`
}

type oldControls struct {
	PaletteControls
	SendHoverTransform    string `json:"sendHoverTransform" css:"--ag-send-btn-hover-transform"`
	SendActiveTransform   string `json:"sendActiveTransform" css:"--ag-send-btn-active-transform"`
	VoicePillRadius       string `json:"voicePillRadius" css:"--ag-voice-pill-radius"`
	VoicePillShadow       string `json:"voicePillShadow" css:"--ag-voice-pill-shadow"`
	CancelRadius          string `json:"cancelRadius" css:"--ag-cancel-btn-radius"`
	CancelActiveTransform string `json:"cancelActiveTransform" css:"--ag-cancel-btn-active-transform"`
	ScrollbarSize         string `json:"scrollbarSize" css:"--ag-scrollbar-size"`
	ScrollbarRadius       string `json:"scrollbarRadius" css:"--ag-scrollbar-radius"`
	ScrollbarActive       string `json:"scrollbarActive" css:"--ag-scrollbar-thumb-active"`
	MenuBackdrop          string `json:"menuBackdrop" css:"--ag-menu-backdrop"`
	MenuCheckColor        string `json:"menuCheckColor" css:"--ag-menu-check-color"`
}

type oldMarkdown struct {
	PaletteMarkdown
	LineHeight          string `json:"lineHeight" css:"--ag-md-line-height"`
	Tracking            string `json:"tracking" css:"--ag-md-tracking"`
	HeadingFont         string `json:"headingFont" css:"--ag-md-h-font"`
	H1Tracking          string `json:"h1Tracking" css:"--ag-md-h1-tracking"`
	H2Tracking          string `json:"h2Tracking" css:"--ag-md-h2-tracking"`
	H3Tracking          string `json:"h3Tracking" css:"--ag-md-h3-tracking"`
	HrBg                string `json:"hrBg" css:"--ag-hr-bg"`
	LinkOffset          string `json:"linkOffset" css:"--ag-md-link-offset"`
	LinkDecorationStyle string `json:"linkDecorationStyle" css:"--ag-md-link-style"`
	QuoteRadius         string `json:"quoteRadius" css:"--ag-md-quote-radius"`
	QuotePadding        string `json:"quotePadding" css:"--ag-md-quote-padding"`
	QuoteFont           string `json:"quoteFont" css:"--ag-md-quote-font"`
	QuoteStyle          string `json:"quoteStyle" css:"--ag-md-quote-style"`
	PreRadius           string `json:"preRadius" css:"--ag-md-pre-radius"`
	CodeRadius          string `json:"codeRadius" css:"--ag-md-code-radius"`
	TableRadius         string `json:"tableRadius" css:"--ag-md-table-radius"`
	TableStripe         string `json:"tableStripe" css:"--ag-table-stripe"`
	TableHeadWeight     string `json:"tableHeadWeight" css:"--ag-md-th-weight"`
	TableCellPadding    string `json:"tableCellPadding" css:"--ag-md-cell-padding"`
	TableHeadTransform  string `json:"tableHeadTransform" css:"--ag-md-th-transform"`
	TableHeadTracking   string `json:"tableHeadTracking" css:"--ag-md-th-tracking"`
	GreetingFont        string `json:"greetingFont" css:"--ag-greeting-font"`
	GreetingWeight      string `json:"greetingWeight" css:"--ag-greeting-weight"`
	GreetingTracking    string `json:"greetingTracking" css:"--ag-greeting-tracking"`
	GreetingLineHeight  string `json:"greetingLineHeight" css:"--ag-greeting-line-height"`
	GreetingShadow      string `json:"greetingShadow" css:"--ag-greeting-shadow"`
}

type oldStudio struct {
	PaletteStudio
	AppBg            string `json:"appBg" css:"--ag-studio-app-bg"`
	TopbarBg         string `json:"topbarBg" css:"--ag-studio-topbar-bg"`
	ElevatedHover    string `json:"elevatedHover" css:"--ag-studio-elevated-hover"`
	Recessed         string `json:"recessed" css:"--ag-studio-recessed"`
	PillBg           string `json:"pillBg" css:"--ag-studio-pill-bg"`
	PillShadow       string `json:"pillShadow" css:"--ag-studio-pill-shadow"`
	Track            string `json:"track" css:"--ag-studio-track"`
	BtnBg            string `json:"btnBg" css:"--ag-studio-btn-bg"`
	BtnHoverBg       string `json:"btnHoverBg" css:"--ag-studio-btn-hover-bg"`
	GroupShadow      string `json:"groupShadow" css:"--ag-studio-group-shadow"`
	CardShadow       string `json:"cardShadow" css:"--ag-studio-card-shadow"`
	CardHoverShadow  string `json:"cardHoverShadow" css:"--ag-studio-card-hover-shadow"`
	CardActiveShadow string `json:"cardActiveShadow" css:"--ag-studio-card-active-shadow"`
	ToastBg          string `json:"toastBg" css:"--ag-studio-toast-bg"`
	ToastErrBg       string `json:"toastErrBg" css:"--ag-studio-toast-err-bg"`
}

type oldBars struct {
	Cache string `json:"cache" css:"--ag-bar-cache"`
	Fresh string `json:"fresh" css:"--ag-bar-fresh"`
	Think string `json:"think" css:"--ag-bar-think --ag-bar-ctx-sys"`
	Resp  string `json:"resp" css:"--ag-bar-resp"`
	MCP   string `json:"mcp" css:"--ag-bar-mcp"`
}

type oldCrest struct {
	Bg    string `json:"bg" css:"--ag-composer-crest-bg"`
	Image string `json:"image" css:"--ag-composer-crest-image"`
}
