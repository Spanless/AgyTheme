package bundle

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/Spanless/AgyTheme/internal/shared"
)

// PaletteSpec is the only disk contract. A theme's release version belongs to its manifest.
type PaletteSpec struct {
	Schema     string            `json:"$schema,omitempty"`
	Version    int               `json:"version"`
	Typography PaletteTypography `json:"typography"`
	Radius     PaletteRadius     `json:"radius"`
	Traits     ThemeTraits       `json:"traits,omitempty"`
	Components ComponentMap      `json:"components,omitempty"`
	Slots      SlotMap           `json:"slots,omitempty"`
	Light      ModeSpec          `json:"light"`
	Dark       ModeSpec          `json:"dark"`
}

type ModeSpec struct {
	Tokens     *PaletteTokens    `json:"tokens,omitempty"`
	Base       Foundation        `json:"base"`
	State      StateTokens       `json:"state,omitempty"`
	Art        ArtSpec           `json:"art,omitempty"`
	Traits     ModeTraits        `json:"traits,omitempty"`
	Extensions map[string]string `json:"extensions,omitempty"`
}

type Foundation struct {
	Surfaces BaseSurfaces `json:"surfaces"`
	Ink      PaletteInk   `json:"ink"`
	Brand    PaletteBrand `json:"brand"`
}

type BaseSurfaces struct {
	Shell            string `json:"shell"`
	Background       string `json:"background"`
	Card             string `json:"card"`
	Popover          string `json:"popover"`
	Secondary        string `json:"secondary"`
	Muted            string `json:"muted"`
	SidebarSecondary string `json:"sidebarSecondary"`
	SidebarMuted     string `json:"sidebarMuted"`
}

type StateTokens struct {
	DisabledBg string `json:"disabledBg,omitempty"`
	DisabledFg string `json:"disabledFg,omitempty"`
	Hover      string `json:"hover,omitempty"`
	Selected   string `json:"selected,omitempty"`
	Focus      string `json:"focus,omitempty"`
}

type ArtSpec struct {
	Wallpaper string              `json:"wallpaper,omitempty"`
	Backdrop  PaletteBackdropSpec `json:"backdrop,omitempty"`
}

var errUnsupportedPalette = errors.New("unsupported palette.json version")

// paletteReaders take fields out of palette.json that PaletteSpec does not have. Support for an older form is one such
// reader in a file of its own.
var paletteReaders []func(palette jsonFields, p *ThemePalette) error

// jsonFields is a JSON object that is taken apart, so that the strict reader only sees what is left.
type jsonFields map[string]json.RawMessage

// ParsePalette rejects old formats before reading any executable resources.
func ParsePalette(raw string) (ThemePalette, error) {
	return parsePaletteIn(defaultCatalog(), raw)
}

func parsePaletteIn(cat *slotCatalog, raw string) (ThemePalette, error) {
	if cat == nil {
		cat = defaultCatalog()
	}
	raw = shared.StripUtf8Bom(raw)
	var header struct{ Version *int }
	if err := json.Unmarshal([]byte(raw), &header); err != nil {
		return ThemePalette{}, fmt.Errorf("invalid palette.json: %w", err)
	}
	if header.Version == nil {
		return ThemePalette{}, errors.New("missing palette.json version, expected 2")
	}
	if *header.Version != PaletteVersion {
		return ThemePalette{}, fmt.Errorf("%w %d (expected %d), migrate using references/theme-authoring.md", errUnsupportedPalette, *header.Version, PaletteVersion)
	}
	var p ThemePalette
	var fields jsonFields
	if err := json.Unmarshal([]byte(raw), &fields); err != nil {
		return ThemePalette{}, fmt.Errorf("invalid palette.json: %w", err)
	}
	for _, read := range paletteReaders {
		if err := read(fields, &p); err != nil {
			return ThemePalette{}, fmt.Errorf("invalid palette.json: %w", err)
		}
	}
	var compMap ComponentMap
	var slotMap SlotMap
	for key, rawField := range fields {
		trimmed := bytes.TrimSpace(rawField)
		switch {
		case strings.EqualFold(key, "components"):
			delete(fields, key)
			if len(trimmed) > 0 && !bytes.Equal(trimmed, []byte("null")) {
				if err := compMap.unmarshalWith(rawField, cat); err != nil {
					return ThemePalette{}, fmt.Errorf("invalid palette.json: %w", err)
				}
			}
		case strings.EqualFold(key, "slots"):
			delete(fields, key)
			if len(trimmed) > 0 && !bytes.Equal(trimmed, []byte("null")) {
				if err := slotMap.unmarshalWith(rawField, cat); err != nil {
					return ThemePalette{}, fmt.Errorf("invalid palette.json: %w", err)
				}
			}
		}
	}
	rest, err := json.Marshal(fields)
	if err != nil {
		return ThemePalette{}, fmt.Errorf("invalid palette.json: %w", err)
	}
	var spec PaletteSpec
	if err := decodeThemeJSON("palette.json", string(rest), &spec); err != nil {
		return ThemePalette{}, err
	}
	p.Version, p.Typography, p.Radius, p.Traits = spec.Version, spec.Typography, spec.Radius, spec.Traits
	p.Components, p.Slots = compMap, slotMap
	spec.Light.fill(&p.Light)
	spec.Dark.fill(&p.Dark)
	return p, nil
}

func (s ModeSpec) fill(m *ModePalette) {
	m.Tokens, m.State, m.Traits, m.Extensions = s.Tokens, s.State, s.Traits, s.Extensions
	m.Surfaces.BaseSurfaces, m.Ink, m.Brand = s.Base.Surfaces, s.Base.Ink, s.Base.Brand
	m.Wallpaper = s.Art.Wallpaper
	backdrop := s.Art.Backdrop
	m.Backdrop = PaletteBackdrop{Style: backdrop.Style, HasCleanChatOpt: backdrop.CleanChat != nil, rawSpec: &backdrop}
}
