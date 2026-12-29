package bundle

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"strings"

	agytheme "github.com/Spanless/AgyTheme"
	"github.com/Spanless/AgyTheme/internal/shared"
)

const slotSharedFile = "slots/shared.json"

func slotFile(area string) string { return "slots/" + area + ".json" }

// hostStyles are the theme's own stylesheets for the window, in the order they apply.
var hostStyles = []string{"base.css"}

// themePackFilesFor returns the files that make up a theme for the given catalog. Only theme.json and palette.json are required.
func themePackFilesFor(cat *slotCatalog) []string {
	if cat == nil {
		cat = defaultCatalog()
	}
	files := make([]string, 0, 4+len(cat.areas)+len(hostStyles)+3)
	files = append(files, "theme.json", "palette.json", slotSharedFile)
	for _, area := range cat.areas {
		files = append(files, slotFile(area))
	}
	files = append(files, hostStyles...)
	return append(files, "telemetry.css", "icons.css", "hook.js")
}

// ThemeFiles lists the files of a theme by their slash path.
func ThemeFiles() []string { return themePackFilesFor(defaultCatalog()) }

// Optional file readers use "" for absence. Reject empty slot files while
// we still know the file exists, before comparing cached theme fingerprints.
func presentThemeFile(name string, raw []byte) (string, error) {
	if len(raw) == 0 && strings.HasPrefix(name, "slots/") {
		return "", fmt.Errorf("invalid %s: empty JSON file", name)
	}
	return string(raw), nil
}

// decodeThemeJSON reads one JSON file of a theme and accepts nothing it does not know.
func decodeThemeJSON(name, raw string, into any) error {
	dec := json.NewDecoder(strings.NewReader(shared.StripUtf8Bom(raw)))
	dec.DisallowUnknownFields()
	if err := dec.Decode(into); err != nil {
		return fmt.Errorf("invalid %s: %w", name, err)
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return fmt.Errorf("invalid %s: trailing content", name)
	}
	return nil
}

// checkEngine runs before anything else is read, so a theme for a newer version says so instead of failing on the
// first field this version does not know. A preview build counts as the version it leads to.
func checkEngine(rawManifest string) error {
	var need struct {
		MinEngine string `json:"minEngine"`
	}
	if json.Unmarshal([]byte(shared.StripUtf8Bom(rawManifest)), &need) != nil || need.MinEngine == "" {
		return nil // the full read reports what is wrong
	}
	if !shared.IsValidSemVer(need.MinEngine) {
		return fmt.Errorf("theme.json minEngine must be a version such as 0.5.0, got %q", need.MinEngine)
	}
	if !EngineSupports(need.MinEngine) {
		return fmt.Errorf("needs AgyTheme %s or newer, this is %s", shared.NormalizeVersion(need.MinEngine), agytheme.Version)
	}
	return nil
}

// EngineSupports reports whether this version is recent enough for a theme's minEngine. Empty means any version is.
func EngineSupports(minEngine string) bool {
	if minEngine == "" {
		return true
	}
	engine, _, _ := strings.Cut(agytheme.Version, "-")
	return shared.IsValidSemVer(minEngine) && !shared.IsNewerVersion(minEngine, engine)
}

// SlotFileSpec is one file below slots/. shared.json holds the components, every other file the ids of the area it is
// named after. Each may add --theme-* variables, which all files can use.
type SlotFileSpec struct {
	Schema     string            `json:"$schema,omitempty"`
	Components ComponentMap      `json:"components,omitempty"`
	Slots      SlotMap           `json:"slots,omitempty"`
	Light      map[string]string `json:"light,omitempty"`
	Dark       map[string]string `json:"dark,omitempty"`
}

func decodeSlotFileIn(cat *slotCatalog, name, raw string) (SlotFileSpec, error) {
	var wire struct {
		Schema     string            `json:"$schema,omitempty"`
		Components json.RawMessage   `json:"components,omitempty"`
		Slots      json.RawMessage   `json:"slots,omitempty"`
		Light      map[string]string `json:"light,omitempty"`
		Dark       map[string]string `json:"dark,omitempty"`
	}
	if err := decodeThemeJSON(name, raw, &wire); err != nil {
		return SlotFileSpec{}, err
	}
	spec := SlotFileSpec{Schema: wire.Schema, Light: wire.Light, Dark: wire.Dark}
	if t := bytes.TrimSpace(wire.Components); len(t) > 0 && !bytes.Equal(t, []byte("null")) {
		if err := spec.Components.unmarshalWith(wire.Components, cat); err != nil {
			return SlotFileSpec{}, fmt.Errorf("invalid %s: %w", name, err)
		}
	}
	if t := bytes.TrimSpace(wire.Slots); len(t) > 0 && !bytes.Equal(t, []byte("null")) {
		if err := spec.Slots.unmarshalWith(wire.Slots, cat); err != nil {
			return SlotFileSpec{}, fmt.Errorf("invalid %s: %w", name, err)
		}
	}
	return spec, nil
}

// readSlotFiles adds the files below slots/ to what palette.json holds. The two forms can be mixed, but a name is
// written in one place only, since nobody could tell which of two would win.
func readSlotFiles(p *ThemePalette, readFile func(string) (string, error)) error {
	return readSlotFilesIn(defaultCatalog(), p, readFile)
}

func readSlotFilesIn(cat *slotCatalog, p *ThemePalette, readFile func(string) (string, error)) error {
	if cat == nil {
		cat = defaultCatalog()
	}
	written := map[string]string{}
	claim := func(kind, name, file string) error {
		if first, twice := written[kind+name]; twice {
			return fmt.Errorf("%s%s is written in both %s and %s", kind, name, first, file)
		}
		written[kind+name] = file
		return nil
	}
	add := func(file string, spec SlotFileSpec) error {
		for name, c := range spec.Components {
			if err := claim("component ", name, file); err != nil {
				return err
			}
			put(&p.Components, name, c)
			put(&p.origins, "component "+name, file)
		}
		for name, s := range spec.Slots {
			if err := claim("slot ", name, file); err != nil {
				return err
			}
			put(&p.Slots, name, s)
			put(&p.origins, "slot "+name, file)
		}
		for _, mode := range []struct {
			name string
			vars map[string]string
			into *map[string]string
		}{{"light ", spec.Light, &p.Light.Extensions}, {"dark ", spec.Dark, &p.Dark.Extensions}} {
			for name, v := range mode.vars {
				if err := claim(mode.name, name, file); err != nil {
					return err
				}
				put(mode.into, name, v)
				put(&p.origins, mode.name+name, file)
			}
		}
		return nil
	}
	if err := add("palette.json", SlotFileSpec{
		Components: maps.Clone(p.Components), Slots: maps.Clone(p.Slots), Light: maps.Clone(p.Light.Extensions), Dark: maps.Clone(p.Dark.Extensions),
	}); err != nil {
		return err
	}
	for _, file := range themePackFilesFor(cat) {
		area, ok := strings.CutPrefix(file, "slots/")
		if !ok {
			continue
		}
		raw, err := readFile(file)
		if err != nil {
			return fmt.Errorf("read %s: %w", file, err)
		}
		if raw == "" {
			continue
		}
		spec, err := decodeSlotFileIn(cat, file, raw)
		if err != nil {
			return err
		}
		if file != slotSharedFile && len(spec.Components) > 0 {
			return fmt.Errorf("%s: components belong in %s", file, slotSharedFile)
		}
		area = strings.TrimSuffix(area, ".json")
		for name := range spec.Slots {
			if own, _, _ := strings.Cut(name, "."); own != area {
				return fmt.Errorf("%s: slot %s belongs in %s", file, name, slotFile(own))
			}
		}
		if err := add(file, spec); err != nil {
			return err
		}
	}
	return nil
}

func put[M ~map[string]V, V any](m *M, name string, v V) {
	if *m == nil {
		*m = M{}
	}
	(*m)[name] = v
}
