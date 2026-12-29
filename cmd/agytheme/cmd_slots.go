package main

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/Spanless/AgyTheme/internal/shared"
)

const slotsUsage = `Usage:
  agytheme slots [--json] [--core-dir <dir>]
  agytheme slots <theme-id-or-folder> [--json] [--target-dir <dir>] [--core-dir <dir>]

Options:
  --json             Emit deterministic JSON (slot catalog or compiled theme tokens, CSS, and slot provenance)
  --target-dir <dir> Override AgyTheme data directory when looking up installed official/user themes
  --core-dir <dir>   Read built-in themes and slots/catalog.json from a live core/ directory
  -h, --help         Show this help message
`

type slotsOptions struct {
	theme   string
	jsonOut bool
	coreDir string
}

func parseSlotsArgs(args cliArgs) (slotsOptions, bool, error) {
	var opts slotsOptions
	if _, _, err := args.dirFlag("--target-dir"); err != nil {
		return opts, false, err
	}
	coreDir, hasCoreDir, err := args.dirFlag("--core-dir")
	if err != nil {
		return opts, false, err
	}
	if hasCoreDir {
		opts.coreDir = coreDir
	}
	jsonOut, err := args.boolFlag("--json")
	if err != nil {
		return opts, false, err
	}
	opts.jsonOut = jsonOut

	var positionals []string
	for i := 0; i < len(args); i++ {
		arg := args[i]
		if arg == "--" {
			positionals = append(positionals, args[i+1:]...)
			break
		}
		switch {
		case arg == "-h" || arg == "--help":
			return opts, true, nil
		case arg == "--json" || strings.HasPrefix(arg, "--json="):
			continue
		case arg == "--target-dir" || arg == "--core-dir" || arg == "--plugins-dir" || arg == "--root":
			i++
			continue
		case strings.HasPrefix(arg, "--target-dir=") || strings.HasPrefix(arg, "--core-dir=") ||
			strings.HasPrefix(arg, "--plugins-dir=") || strings.HasPrefix(arg, "--root="):
			continue
		case strings.HasPrefix(arg, "-"):
			return opts, false, fmt.Errorf("unknown flag %q for agytheme slots", arg)
		default:
			positionals = append(positionals, arg)
		}
	}
	if len(positionals) > 1 {
		return opts, false, fmt.Errorf("expected at most one theme id or folder, got %d (%s)", len(positionals), strings.Join(positionals, ", "))
	}
	if len(positionals) == 1 {
		opts.theme = positionals[0]
	}
	return opts, false, nil
}

// runSlots lists the components and ids, or shows for one theme where each look comes from. Names that do nothing in
// this version end with an error, so a typing mistake does not go unnoticed.
func runSlots(args cliArgs) {
	opts, showHelp, err := parseSlotsArgs(args)
	if err != nil {
		fatalf("[ERROR] %v", err)
	}
	if showHelp {
		fmt.Print(slotsUsage)
		return
	}
	audit, err := resolveSource(opts.coreDir).SlotAudit()
	if err != nil {
		fatalf("[ERROR] %v", err)
	}
	if opts.theme == "" {
		if opts.jsonOut {
			printSlotCatalogJSON(os.Stdout, audit)
		} else {
			printSlotCatalog(os.Stdout, audit)
		}
		return
	}
	pack, dir, err := findTheme(audit, opts.theme, args)
	if err != nil {
		fatalf("[ERROR] %v", err)
	}
	unread := audit.UnreadSlotFiles(dir)
	if opts.jsonOut {
		if !printThemeSlotsJSON(os.Stdout, audit, pack, dir, unread) {
			os.Exit(1)
		}
		return
	}
	if !printThemeSlots(os.Stdout, audit, pack.Manifest.ID, *pack.Palette, unread) {
		os.Exit(1)
	}
}

// findTheme also returns the folder of the theme, which a built-in one does not have.
func findTheme(audit bundle.SlotAudit, name string, args cliArgs) (pack *bundle.ThemePack, dir string, err error) {
	if info, err := os.Stat(name); err == nil && info.IsDir() {
		pack, err := audit.LoadThemeDir(name)
		return pack, name, err
	}
	target := targetDirArg(args)
	folders := map[string]string{"official": filepath.Join(target, "store", "themes"), "user": filepath.Join(target, "user", "themes")}
	src := audit.WithStoreThemes(folders["official"]).WithUserThemes(folders["user"], false)
	found, ok := src.FindExactThemePack(name)
	_, failed := src.ThemeManifestsWithErrors()
	for _, f := range failed {
		// A personal theme comes before the others. When it does not load, the app falls back to one of the same name.
		if f.ID == name && (f.Source == "user" || !ok) {
			return nil, "", fmt.Errorf("theme %q does not load: %s", name, f.Error)
		}
	}
	if !ok {
		return nil, "", fmt.Errorf("no theme or theme folder named %q", name)
	}
	if folder := folders[found.Manifest.Source]; folder != "" {
		dir = filepath.Join(folder, name)
	} else if audit.Dir != "" && found.Manifest.Source == "builtin" {
		if absCore, err := filepath.Abs(audit.Dir); err == nil {
			dir = filepath.Join(absCore, "themes", name)
		}
	}
	return &found, dir, nil
}

func printSlotCatalog(w io.Writer, audit bundle.SlotAudit) {
	fmt.Fprintln(w, "Components, written under \"components\" and shared by every id listed below them")
	for _, c := range audit.Components() {
		fmt.Fprintf(w, "\n  %-14s %s\n", c.Name, abilities(c.Fields, c.States))
		fmt.Fprintln(w, strings.Join(wrapNames(c.IDs, 100, "      "), "\n"))
	}
	fmt.Fprintln(w, "\nIds, written under \"slots\". A third name is a narrower place and wins over the two-part id")
	all, _ := audit.Report(bundle.ThemePalette{})
	for i, s := range all {
		if s.Narrow {
			continue
		}
		fields, states := audit.Abilities(s.Name)
		fmt.Fprintf(w, "\n  %-24s %-14s %s\n", s.Name, s.Component, abilities(fields, states))
		var places []string
		for _, p := range all[i+1:] {
			if !p.Narrow {
				break
			}
			places = append(places, strings.TrimPrefix(p.Name, s.Name))
		}
		if len(places) > 0 {
			fmt.Fprintln(w, strings.Join(wrapNames(places, 100, "      "), "\n"))
		}
	}
}

func printSlotCatalogJSON(w io.Writer, audit bundle.SlotAudit) {
	comps := audit.Components()
	compItems := make([]any, len(comps))
	for i, c := range comps {
		fields, states, ids := nonNilStrings(c.Fields), nonNilStrings(c.States), nonNilStrings(c.IDs)
		compItems[i] = ordered(
			"name", c.Name,
			"doc", c.Doc,
			"fields", fields,
			"states", states,
			"ids", ids,
		)
	}
	all, _ := audit.Report(bundle.ThemePalette{})
	var slotItems []any
	for i, s := range all {
		if s.Narrow {
			continue
		}
		fields, states := audit.Abilities(s.Name)
		places := []string{}
		for _, p := range all[i+1:] {
			if !p.Narrow {
				break
			}
			places = append(places, strings.TrimPrefix(p.Name, s.Name+"."))
		}
		slotItems = append(slotItems, ordered(
			"name", s.Name,
			"component", s.Component,
			"fields", nonNilStrings(fields),
			"states", nonNilStrings(states),
			"places", places,
		))
	}
	printJSON(w, ordered(
		"components", compItems,
		"slots", slotItems,
	))
}

func printThemeSlotsJSON(w io.Writer, audit bundle.SlotAudit, pack *bundle.ThemePack, dir string, unread []string) bool {
	slots, unknown := audit.Report(*pack.Palette)
	if unknown == nil {
		unknown = []bundle.SlotIssue{}
	}
	unread = nonNilStrings(unread)
	deprecated := nonNilStrings(pack.Palette.Deprecated)
	ok := len(unknown)+len(unread) == 0

	previewCSS := bundle.CompileStudioPreviewTokensFromPacks([]bundle.ThemePack{*pack})
	doc := shared.NewOrderedMap()
	doc.Set("id", pack.Manifest.ID)
	doc.Set("source", pack.Manifest.Source)
	if dir != "" {
		doc.Set("dir", filepath.ToSlash(dir))
	}
	doc.Set("ok", ok)
	doc.Set("revisions", ordered(
		"theme", pack.Manifest.Revision,
		"host", pack.HostRevision,
		"dock", pack.DockRevision,
		"studio", pack.StudioRevision,
		"swarm", pack.SwarmRevision,
		"hook", pack.Manifest.HookRevision,
	))
	doc.Set("manifest", pack.Manifest)
	doc.Set("palette", pack.Palette)
	doc.Set("css", ordered(
		"host", pack.HostCSS(),
		"hostTokens", pack.HostTokenCSS(),
		"hostTraits", pack.HostTraitsCSS,
		"hostSlots", pack.HostSlotsCSS(),
		"craft", pack.CraftCSS(),
		"base", pack.BaseCSS,
		"icons", pack.IconsCSS,
		"dock", pack.PaneCSS(),
		"dockTokens", pack.DockTokenCSS(),
		"dockTraits", pack.DockTraitsCSS,
		"dockSlots", pack.DockSlotsCSS(),
		"telemetry", pack.TelemetryCSS,
		"studio", pack.StudioCSS(),
		"studioTokens", pack.StudioTokenCSS(),
		"studioTraits", pack.StudioTraitsCSS,
		"studioSlots", pack.StudioSlotsCSS(),
		"studioPreview", previewCSS,
		"swarm", pack.SwarmCSS(),
	))
	doc.Set("slots", ordered(
		"entries", slots,
		"deprecated", deprecated,
		"unknown", unknown,
		"unreadFiles", unread,
	))
	printJSON(w, doc)
	return ok
}

func nonNilStrings(in []string) []string {
	if in == nil {
		return []string{}
	}
	return in
}

func abilities(fields, states []string) string {
	out := strings.Join(fields, ", ")
	if len(states) > 0 {
		out += "; " + strings.Join(states, ", ")
	}
	return out
}

// printThemeSlots reports false when the theme uses a name or a file this version does not know.
func printThemeSlots(w io.Writer, audit bundle.SlotAudit, label string, palette bundle.ThemePalette, unread []string) bool {
	slots, unknown := audit.Report(palette)
	var written, following, optOut, idle []string
	for _, s := range slots {
		detail := strings.Join(s.Fields, ", ")
		if len(s.Auto) > 0 {
			detail += "; automatic " + strings.Join(s.Auto, ", ")
		}
		filesTag := ""
		if len(s.Files) > 0 {
			filesTag = " [" + strings.Join(s.Files, ", ") + "]"
		}
		switch {
		case s.OptOut:
			reason := "opt-out (palette default)"
			if file := paletteSlotOrigin(s); file != "" {
				reason += " [" + file + "]"
			}
			optOut = append(optOut, fmt.Sprintf("  %-28s %s", s.Name, reason))
		case len(s.From) == 0 && !s.Narrow:
			idle = append(idle, s.Name)
		case len(s.From) == 0:
		case strings.HasPrefix(s.From[0], "follows "):
			following = append(following, fmt.Sprintf("  %-28s %s%s", s.Name, s.From[0], filesTag))
		default:
			from := strings.Join(s.From, " + ")
			if from == s.Name {
				from = "own"
			}
			written = append(written, fmt.Sprintf("  %-28s %-44s %s%s", s.Name, from, detail, filesTag))
		}
	}
	summary := fmt.Sprintf("%s: %d ids styled, %d following another id", label, len(written), len(following))
	if len(optOut) > 0 {
		summary += fmt.Sprintf(", %d opted out", len(optOut))
	}
	summary += fmt.Sprintf(", %d left to the palette\n", len(idle))
	fmt.Fprint(w, summary)
	section := func(title string, lines []string) {
		if len(lines) > 0 {
			fmt.Fprintf(w, "\n%s\n%s\n", title, strings.Join(lines, "\n"))
		}
	}
	section("Styled, with the levels each look was merged from", written)
	section("Following", following)
	section("Opted out to palette defaults", optOut)
	section("From the palette", wrapNames(idle, 100, "  "))
	var lines []string
	for _, u := range unknown {
		line := "  " + u.Name
		if u.File != "" {
			line += " [" + u.File + "]"
		}
		if u.Hint != "" {
			line += ", did you mean " + u.Hint + "?"
		}
		lines = append(lines, line)
	}
	section("Old fields still in use, a later version stops reading them", wrapNames(palette.Deprecated, 100, "  "))
	section("[ERROR] Unknown to this version, these do nothing", lines)
	section("[ERROR] Files this version does not read", wrapNames(unread, 100, "  "))
	return len(unknown)+len(unread) == 0
}

func paletteSlotOrigin(s bundle.SlotStatus) string {
	if len(s.Files) > 0 {
		return strings.Join(s.Files, ", ")
	}
	return ""
}

func wrapNames(names []string, width int, indent string) []string {
	var lines []string
	line := ""
	for _, n := range names {
		if line != "" && len(line)+len(n)+2 > width {
			lines = append(lines, line)
			line = ""
		}
		if line == "" {
			line = indent + n
		} else {
			line += ", " + n
		}
	}
	if line != "" {
		lines = append(lines, line)
	}
	return lines
}
