package bundle

import (
	"encoding/json"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/Spanless/AgyTheme/internal/shared"
)

// SlotStatus is one line of the slot report.
type SlotStatus struct {
	Name      string   `json:"name"`
	Component string   `json:"component,omitempty"`
	From      []string `json:"from,omitempty"`   // what the look was merged from, closest first, empty for palette defaults
	Files     []string `json:"files,omitempty"`  // theme files (palette.json or slots/*.json) where From entries were written
	OptOut    bool     `json:"optOut,omitempty"` // true when the theme explicitly opted out (empty {} on a follower or inherit:false)
	Narrow    bool     `json:"narrow,omitempty"` // a place inside a wider id
	Fields    []string `json:"fields,omitempty"`
	Auto      []string `json:"auto,omitempty"` // states the engine derives because the theme did not write them
}

// SlotIssue is a name in the theme that does nothing here, with the name that was probably meant.
type SlotIssue struct {
	Name string `json:"name"`
	File string `json:"file,omitempty"`
	Hint string `json:"hint,omitempty"`
}

// SlotAudit pins one catalog across discovery, compilation and reporting.
type SlotAudit struct{ Source }

func (s Source) SlotAudit() (SlotAudit, error) {
	cat, err := s.slotCatalog()
	if err != nil {
		return SlotAudit{}, err
	}
	s.fixedCatalog = cat
	return SlotAudit{s}, nil
}

func (a SlotAudit) Report(p ThemePalette) ([]SlotStatus, []SlotIssue) {
	return p.slotReportIn(a.fixedCatalog)
}

// SlotReport lists every id in table order, then the names this version does not know.
func (p ThemePalette) SlotReport() (slots []SlotStatus, unknown []SlotIssue) {
	return p.slotReportIn(defaultCatalog())
}

func (p ThemePalette) slotReportIn(cat *slotCatalog) (slots []SlotStatus, unknown []SlotIssue) {
	for i := range cat.table {
		def := &cat.table[i]
		spec, from := p.resolveIn(cat, def)
		_, own := p.Slots[def.name]
		st := SlotStatus{Name: def.name, Component: def.kind, From: from, Narrow: def.parent != ""}
		if st.Narrow && !own {
			st.From = nil
		}
		st.Fields, st.Auto = def.fields(spec), def.autoStates(spec)
		if own && len(st.Fields) == 0 && (def.from != "" || (p.Slots[def.name].Inherit != nil && !*p.Slots[def.name].Inherit)) {
			st.OptOut = true
			if file := p.origins["slot "+def.name]; file != "" {
				st.Files = []string{file}
			}
		}
		if len(st.From) > 0 && len(p.origins) > 0 {
			for _, ref := range st.From {
				key := "slot " + ref
				if comp, ok := strings.CutPrefix(ref, "component "); ok {
					key = "component " + comp
				} else if target, ok := strings.CutPrefix(ref, slotFollows); ok {
					key = "slot " + target
				}
				if file := p.origins[key]; file != "" && !slices.Contains(st.Files, file) {
					st.Files = append(st.Files, file)
				}
			}
		}
		slots = append(slots, st)
	}
	var ids []string
	for i := range cat.table {
		ids = append(ids, cat.table[i].name)
	}
	compNames := slices.Sorted(maps.Keys(cat.components))
	for _, name := range slices.Sorted(maps.Keys(p.Slots)) {
		if cat.byName(name) == nil {
			unknown = append(unknown, SlotIssue{Name: "slots." + name, File: p.origins["slot "+name], Hint: closestName(name, ids)})
		}
	}
	for _, name := range slices.Sorted(maps.Keys(p.Components)) {
		if cat.components[name] == nil {
			unknown = append(unknown, SlotIssue{Name: "components." + name, File: p.origins["component "+name], Hint: closestName(name, compNames)})
		}
	}
	return slots, unknown
}

func (d *slotDef) fields(spec SlotSpec) (out []string) {
	note := func(prefix string, paint SlotPaint) {
		for _, f := range []struct {
			name string
			set  bool
		}{
			{"fill", paint.Fill != ""}, {"ink", paint.Ink != ""}, {"inkMuted", paint.InkMuted != ""},
			{"shadow", paint.Shadow != ""}, {"opacity", paint.Opacity != ""}, {"mask", paint.Mask != ""},
			{"frame", paint.Frame != nil}, {"ornament", paint.Ornament != nil},
		} {
			if f.set {
				out = append(out, prefix+f.name)
			}
		}
	}
	note("", spec.SlotPaint)
	if spec.Radius != "" {
		out = append(out, "radius")
	}
	if spec.Pad != "" {
		out = append(out, "pad")
	}
	if spec.Slide != nil {
		out = append(out, "slide")
	}
	for _, state := range slotStateOrder {
		if p := *spec.state(state); p != nil {
			note(state+".", *p)
		}
	}
	return out
}

// SlotComponent is one line of the component list.
type SlotComponent struct {
	Name           string
	Doc            string
	Fields, States []string
	IDs            []string
}

func SlotComponents() []SlotComponent { return defaultCatalog().componentList() }

func (a SlotAudit) Components() []SlotComponent { return a.fixedCatalog.componentList() }

func (cat *slotCatalog) componentList() (out []SlotComponent) {
	for _, name := range slices.Sorted(maps.Keys(cat.components)) {
		c := SlotComponent{Name: name, Doc: cat.componentDocs[name]}
		c.Fields, c.States = cat.components[name].abilities()
		for i := range cat.table {
			if def := &cat.table[i]; def.kind == name && def.parent == "" {
				c.IDs = append(c.IDs, def.name)
			}
		}
		out = append(out, c)
	}
	return out
}

// SlotAbilities returns the fields and states an id accepts.
func SlotAbilities(id string) (fields, states []string) {
	return defaultCatalog().abilities(id)
}

func (a SlotAudit) Abilities(id string) ([]string, []string) { return a.fixedCatalog.abilities(id) }

func (cat *slotCatalog) abilities(id string) (fields, states []string) {
	def := cat.byName(id)
	if def == nil {
		return nil, nil
	}
	return def.abilities()
}

func (d *slotDef) abilities() (fields, states []string) {
	for _, f := range []struct {
		name string
		ok   bool
	}{
		{"fill", !d.noFill},
		{"ink", !d.fillOnly},
		{"inkMuted", d.soft},
		{"shadow", !d.noBoxStyle()},
		{"opacity", d.opacity},
		{"mask", d.masked},
		{"radius", !d.noBoxStyle()},
		{"pad", d.padded},
		{"frame", d.frameMode == frameLayer},
		{"frame with slice", d.frameMode == frameSliced},
		{"ornament", d.ornament},
		{"slide", d.slide != nil},
	} {
		if f.ok {
			fields = append(fields, f.name)
		}
	}
	for _, state := range slotStateOrder {
		if d.state[state] != "" {
			states = append(states, state)
		}
	}
	return fields, states
}

func closestName(name string, known []string) string {
	best, limit := "", max(2, len(name)/4)+1
	last := name[strings.LastIndex(name, ".")+1:]
	for _, k := range known {
		d := editDistance(strings.ToLower(name), strings.ToLower(k))
		if strings.HasSuffix(k, "."+last) {
			d = min(d, limit-1)
		}
		if d < limit {
			best, limit = k, d
		}
	}
	return best
}

func editDistance(a, b string) int {
	row := make([]int, len(b)+1)
	for j := range row {
		row[j] = j
	}
	for i := range len(a) {
		diagonal := row[0]
		row[0] = i + 1
		for j := range len(b) {
			cost := diagonal
			if a[i] != b[j] {
				cost++
			}
			diagonal = row[j+1]
			row[j+1] = min(cost, row[j+1]+1, row[j]+1)
		}
	}
	return row[len(b)]
}

// LoadThemeDir compiles a standalone theme folder (validating hook.js and symlink/size limits),
// reading its theme ID from theme.json when the folder itself is named differently (e.g. a staging dir).
func LoadThemeDir(dir string) (*ThemePack, error) {
	return defaultCatalog().loadThemeDir(dir)
}

func (a SlotAudit) LoadThemeDir(dir string) (*ThemePack, error) {
	return a.fixedCatalog.loadThemeDir(dir)
}

func (cat *slotCatalog) loadThemeDir(dir string) (*ThemePack, error) {
	abs, err := filepath.Abs(dir)
	if err != nil {
		return nil, err
	}
	root, _, err := openThemeRoot(abs)
	if err != nil {
		return nil, err
	}
	defer root.Close()

	expectedID := filepath.Base(abs)
	if rawManifest, err := readThemeFile(root, "theme.json", userThemeFileLimit); err == nil && strings.TrimSpace(rawManifest) != "" {
		var header struct {
			ID string `json:"id"`
		}
		_ = json.Unmarshal([]byte(shared.StripUtf8Bom(rawManifest)), &header)
		if isValidThemeID(strings.TrimSpace(header.ID)) {
			expectedID = strings.TrimSpace(header.ID)
		}
	}
	return readExternalThemePackDirWithCatalog(cat, root, expectedID, "user", false, ThemePack{})
}

// UnreadSlotFiles lists what is below slots/ in a theme folder and matches no area.
func UnreadSlotFiles(dir string) []string { return defaultCatalog().unreadSlotFiles(dir) }

func (a SlotAudit) UnreadSlotFiles(dir string) []string { return a.fixedCatalog.unreadSlotFiles(dir) }

func (cat *slotCatalog) unreadSlotFiles(dir string) (out []string) {
	if dir == "" {
		return nil
	}
	known := themePackFilesFor(cat)
	root := os.DirFS(dir)
	_ = fs.WalkDir(root, "slots", func(path string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() && !slices.Contains(known, path) {
			out = append(out, path)
		}
		return nil
	})
	return out
}
