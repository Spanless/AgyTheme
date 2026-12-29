package bundle

import (
	"encoding/json"
	"os"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"testing"
)

// The published schemas are what theme authors and editors check against, so they must name exactly the fields the
// engine reads and match GenerateSchemas() byte-for-byte.
func TestSchemasMatchEngine(t *testing.T) {
	genPalette, genSlots, err := GenerateSchemas()
	if err != nil {
		t.Fatalf("GenerateSchemas: %v", err)
	}
	for file, wantBytes := range map[string][]byte{
		"palette.schema.json":     genPalette,
		"theme-slots.schema.json": genSlots,
	} {
		diskBytes, err := os.ReadFile("../../schemas/" + file)
		if err != nil {
			t.Fatal(err)
		}
		norm := func(b []byte) string { return strings.ReplaceAll(string(b), "\r\n", "\n") }
		if norm(diskBytes) != norm(wantBytes) {
			t.Errorf("%s is out of sync with GenerateSchemas()", file)
		}
	}

	load := func(file string) map[string]any {
		raw, err := os.ReadFile("../../schemas/" + file)
		if err != nil {
			t.Fatal(err)
		}
		var doc map[string]any
		if err := json.Unmarshal(raw, &doc); err != nil {
			t.Fatalf("%s: %v", file, err)
		}
		return doc
	}
	for file, typ := range map[string]reflect.Type{
		"palette.schema.json": reflect.TypeFor[PaletteSpec](),
		"theme.schema.json":   reflect.TypeFor[ManifestSpec](),

		"theme-slots.schema.json": reflect.TypeFor[SlotFileSpec](),
	} {
		doc := load(file)
		compareSchema(t, strings.TrimSuffix(file, ".schema.json"), doc, doc, typ)
	}

	palette := load("palette.schema.json")
	var ids, components []string
	report, _ := ThemePalette{}.SlotReport()
	for _, s := range report {
		ids = append(ids, s.Name)
	}
	for _, c := range SlotComponents() {
		components = append(components, c.Name)
	}
	for field, want := range map[string][]string{"slots": ids, "components": components} {
		listed := schemaKeys(schemaNode(palette, palette["properties"].(map[string]any)[field].(map[string]any)))
		if slices.Sort(want); !slices.Equal(listed, want) {
			t.Errorf("%s in schema and engine differ:\n%v\n%v", field, listed, want)
		}
	}
}

func schemaNode(doc, node map[string]any) map[string]any {
	for {
		ref, ok := node["$ref"].(string)
		if !ok {
			return node
		}
		node = doc
		for _, part := range strings.Split(strings.TrimPrefix(ref, "#/"), "/") {
			node = node[part].(map[string]any)
		}
	}
}

func schemaKeys(node map[string]any) []string {
	props, _ := node["properties"].(map[string]any)
	keys := []string{}
	for k, prop := range props {
		if prop.(map[string]any)["deprecated"] != true { // only read by legacy_points.go
			keys = append(keys, k)
		}
	}
	slices.Sort(keys)
	return keys
}

func compareSchema(t *testing.T, at string, doc, node map[string]any, typ reflect.Type) {
	if typ.Kind() == reflect.Pointer {
		typ = typ.Elem()
	}
	if typ.Kind() != reflect.Struct {
		return
	}
	node = schemaNode(doc, node)
	fields := map[string]reflect.Type{}
	for _, f := range reflect.VisibleFields(typ) {
		name, _, _ := strings.Cut(f.Tag.Get("json"), ",")
		if f.IsExported() && name != "" && name != "-" {
			fields[name] = f.Type
		}
	}
	var names []string
	for name := range fields {
		names = append(names, name)
	}
	slices.Sort(names)
	if keys := schemaKeys(node); !slices.Equal(names, keys) {
		t.Errorf("%s: engine reads %v, schema lists %v", at, names, keys)
		return
	}
	for name, field := range fields {
		compareSchema(t, at+"."+name, doc, node["properties"].(map[string]any)[name].(map[string]any), field)
	}
}

// A var() without a definition fails silently: the element just loses its color.
func TestStylesUseOnlyDefinedVariables(t *testing.T) {
	src := EmbeddedSource()
	read := func(files []string) (css string) {
		for _, f := range files {
			css += src.read(f)
		}
		return css
	}
	// var(--x, fallback) may be undefined on purpose.
	used, defined := regexp.MustCompile(`var\((--[\w-]+)\)`), regexp.MustCompile(`(--[\w-]+)\s*:`)
	for _, pack := range src.DiscoverThemes() {
		for place, css := range map[string]string{
			"studio": pack.StudioCSS() + read(studioStyles),
			"dock":   pack.PaneCSS() + read(paneStyles),
			"swarm":  pack.SwarmCSS() + src.read("styles/00-base.css") + swarmLiteBaseCSS,
		} {
			known := map[string]bool{}
			for _, m := range defined.FindAllStringSubmatch(css, -1) {
				known[m[1]] = true
			}
			for _, m := range used.FindAllStringSubmatch(css, -1) {
				if !known[m[1]] {
					t.Errorf("%s in the %s uses undefined %s", pack.Manifest.ID, place, m[1])
				}
			}
		}
	}
}
