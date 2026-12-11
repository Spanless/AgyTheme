package bundle

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"

	"github.com/Spanless/AgyTheme/internal/shared"
)

type ThemeAccent struct {
	Dark  string `json:"dark"`
	Light string `json:"light"`
}

type ThemeSwatches struct {
	Dark  []string `json:"dark"`
	Light []string `json:"light"`
}

type ThemeModeStrings struct {
	Dark  string `json:"dark,omitempty"`
	Light string `json:"light,omitempty"`
}

// PreviewSlotSpec is an open, CSS-safe declarative ornament slot for the Studio preview skeleton.
// Themes supply arbitrary geometry, CSS background/gradient, or a data:image/svg+xml URI without touching studio.js.
type PreviewSlotSpec struct {
	Top          string `json:"top,omitempty"`
	Right        string `json:"right,omitempty"`
	Bottom       string `json:"bottom,omitempty"`
	Left         string `json:"left,omitempty"`
	Width        string `json:"width,omitempty"`
	Height       string `json:"height,omitempty"`
	BorderRadius string `json:"borderRadius,omitempty"`
	Background   string `json:"background,omitempty"`
	Image        string `json:"image,omitempty"`
	Opacity      string `json:"opacity,omitempty"`
}

type ThemePreviewSpec struct {
	GreetingSlot *PreviewSlotSpec `json:"greetingSlot,omitempty"`
	ComposerSlot *PreviewSlotSpec `json:"composerSlot,omitempty"`
}

func validatePreviewSlot(id, slotName string, s *PreviewSlotSpec) error {
	if s == nil {
		return nil
	}
	fields := []struct {
		name string
		val  string
	}{
		{"top", s.Top},
		{"right", s.Right},
		{"bottom", s.Bottom},
		{"left", s.Left},
		{"width", s.Width},
		{"height", s.Height},
		{"borderRadius", s.BorderRadius},
		{"background", s.Background},
		{"image", s.Image},
		{"opacity", s.Opacity},
	}
	for _, f := range fields {
		if err := validateCSSSyntax(id, "manifest", slotName+"."+f.name, f.val); err != nil {
			return err
		}
		if hasDisallowedExternalURL(f.val) {
			return fmt.Errorf("theme %q (manifest) %s.%s must not reference external http(s) URLs", id, slotName, f.name)
		}
	}
	return nil
}

type ThemeManifest struct {
	ID            string            `json:"id"`
	Name          string            `json:"name"`
	Subtitle      string            `json:"subtitle"`
	SceneSubtitle *ThemeModeStrings `json:"sceneSubtitle,omitempty"`
	StageFallback *ThemeModeStrings `json:"stageFallback,omitempty"`
	Description   string            `json:"description"`
	Order         int               `json:"order"`
	Version       string            `json:"version"`
	Accent        ThemeAccent       `json:"accent"`
	Swatches      ThemeSwatches     `json:"swatches"`
	Preview       *ThemePreviewSpec `json:"preview,omitempty"`
	Source        string            `json:"source,omitempty"`      // "builtin" | "user"
	HasIconPack   bool              `json:"hasIconPack,omitempty"` // true when icons.css defines --ag-ico-*
	HasScene      bool              `json:"hasScene,omitempty"`    // true when hook.js provides a live scene
	Borderless    bool              `json:"borderless,omitempty"`  // true when traits.borderStyle == "borderless"
}

type ThemeLoadError struct {
	ID     string `json:"id"`
	Source string `json:"source"`
	Error  string `json:"error"`
}

type ThemePack struct {
	Manifest        ThemeManifest
	Palette         *ThemePalette
	PaletteCSS      string
	HostTraitsCSS   string
	DockTraitsCSS   string
	StudioTraitsCSS string
	BaseCSS         string
	TelemetryCSS    string
	IconsCSS        string
	HookJS          string
	Files           []string

	precomputed bool
	tokenCSS    string
	craftCSS    string
	paneCSS     string
	studioCSS   string
}

func (p *ThemePack) precompute() {
	if p.precomputed {
		return
	}
	p.tokenCSS = p.PaletteCSS
	p.craftCSS = joinCSS(p.HostTraitsCSS, p.BaseCSS, p.IconsCSS)
	p.paneCSS = joinCSS(p.PaletteCSS, p.DockTraitsCSS, p.TelemetryCSS)
	p.studioCSS = joinCSS(p.PaletteCSS, p.StudioTraitsCSS)
	p.precomputed = true
}

func joinCSS(parts ...string) string {
	out := make([]string, 0, len(parts))
	for _, s := range parts {
		if strings.TrimSpace(s) != "" {
			out = append(out, s)
		}
	}
	return strings.Join(out, "\n\n")
}

// TokenCSS returns Layer 1 compiled palette.json CSS tokens (host vars + --ag-* + studio + telemetry).
func (p ThemePack) TokenCSS() string {
	if p.precomputed {
		return p.tokenCSS
	}
	return p.PaletteCSS
}

// CraftCSS returns Layer 2 host structural and icon craft rules (compiled host traits + base/craft.css + icons.css).
func (p ThemePack) CraftCSS() string {
	if p.precomputed {
		return p.craftCSS
	}
	return joinCSS(p.HostTraitsCSS, p.BaseCSS, p.IconsCSS)
}

// HostCSS returns the host-window theme stylesheet (TokenCSS + CraftCSS).
func (p ThemePack) HostCSS() string {
	return joinCSS(p.TokenCSS(), p.CraftCSS())
}

// PaneCSS returns the sidecar telemetry pane stylesheet (TokenCSS + compiled dock traits + optional telemetry.css).
func (p ThemePack) PaneCSS() string {
	if p.precomputed {
		return p.paneCSS
	}
	return joinCSS(p.TokenCSS(), p.DockTraitsCSS, p.TelemetryCSS)
}

// StudioCSS returns the Studio UI stylesheet (TokenCSS + compiled studio traits).
func (p ThemePack) StudioCSS() string {
	if p.precomputed {
		return p.studioCSS
	}
	return joinCSS(p.TokenCSS(), p.StudioTraitsCSS)
}

func isValidThemeID(id string) bool {
	if id == "" || len(id) > 64 {
		return false
	}
	for i := 0; i < len(id); i++ {
		c := id[i]
		ok := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_'
		if !ok {
			return false
		}
	}
	return true
}

var themePackFiles = [...]string{
	"theme.json",
	"palette.json",
	"base.css",
	"craft.css",
	"telemetry.css",
	"icons.css",
	"hook.js",
}

func populateManifestDerived(m *ThemeManifest, pal *ThemePalette, iconsCSS, hookJS, source string) {
	if m.Source == "" {
		m.Source = source
	}
	m.HasIconPack = strings.Contains(iconsCSS, "--ag-ico-")
	trimmedHook := strings.TrimSpace(hookJS)
	m.HasScene = trimmedHook != "" && strings.Contains(trimmedHook, "createLiveScene")
	m.Borderless = pal != nil && strings.TrimSpace(pal.Traits.BorderStyle) == "borderless"
}

func (s Source) readThemePack(prefix string, manifest ThemeManifest) *ThemePack {
	var pal *ThemePalette
	var palCSS, hostTraitsCSS, dockTraitsCSS, studioTraitsCSS string
	if rawPal := s.read(prefix + "palette.json"); strings.TrimSpace(rawPal) != "" {
		if parsed, err := ParsePalette(rawPal); err == nil {
			if err := ValidatePalette(manifest.ID, parsed); err == nil {
				pal = &parsed
				palCSS = CompilePaletteCSS(manifest.ID, parsed)
				hostTraitsCSS = CompileHostTraitsCSS(manifest.ID, parsed)
				dockTraitsCSS = CompileDockTraitsCSS(manifest.ID, parsed)
				studioTraitsCSS = CompileStudioTraitsCSS(manifest.ID, parsed)
			}
		}
	}
	baseCSS := joinCSS(s.read(prefix+"base.css"), s.read(prefix+"craft.css"))
	telCSS := s.read(prefix + "telemetry.css")
	iconsCSS := s.read(prefix + "icons.css")
	hookJS := s.read(prefix + "hook.js")
	populateManifestDerived(&manifest, pal, iconsCSS, hookJS, "builtin")
	pack := &ThemePack{
		Manifest:        manifest,
		Palette:         pal,
		PaletteCSS:      palCSS,
		HostTraitsCSS:   hostTraitsCSS,
		DockTraitsCSS:   dockTraitsCSS,
		StudioTraitsCSS: studioTraitsCSS,
		BaseCSS:         baseCSS,
		TelemetryCSS:    telCSS,
		IconsCSS:        iconsCSS,
		HookJS:          hookJS,
		Files:           themeFilesFor(prefix),
	}
	pack.precompute()
	return pack
}

func readUserThemePackDir(dirPath, dirID string, disableJS bool) (*ThemePack, error) {
	readFile := func(name string) (string, error) {
		p := filepath.Join(dirPath, name)
		fi, err := os.Lstat(p)
		if err != nil {
			if os.IsNotExist(err) {
				return "", nil
			}
			return "", err
		}
		if fi.Mode()&os.ModeSymlink != 0 {
			return "", fmt.Errorf("symlink file %q is not allowed in user theme %q", name, dirID)
		}
		if !fi.Mode().IsRegular() {
			return "", nil
		}
		// Guard against accidental multi-megabyte assets inside a theme folder.
		const maxFileBytes = 2 * 1024 * 1024
		if fi.Size() > maxFileBytes {
			return "", fmt.Errorf("file %q exceeds %d bytes limit", name, maxFileBytes)
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return "", err
		}
		return string(b), nil
	}

	rawManifest, err := readFile("theme.json")
	if err != nil {
		return nil, fmt.Errorf("read theme.json: %w", err)
	}
	if strings.TrimSpace(rawManifest) == "" {
		return nil, fmt.Errorf("missing theme.json")
	}
	var m ThemeManifest
	if err := json.Unmarshal([]byte(shared.StripUtf8Bom(rawManifest)), &m); err != nil {
		return nil, fmt.Errorf("invalid theme.json: %w", err)
	}
	if strings.TrimSpace(m.ID) == "" {
		m.ID = dirID
	} else if m.ID != dirID {
		return nil, fmt.Errorf("theme.json id %q must match folder name %q", m.ID, dirID)
	}
	if !isValidThemeID(m.ID) {
		return nil, fmt.Errorf("invalid theme id %q", m.ID)
	}
	if strings.TrimSpace(m.Name) == "" {
		m.Name = m.ID
	}
	if m.Order == 0 {
		m.Order = 100
	}
	if m.Swatches.Dark == nil {
		m.Swatches.Dark = []string{}
	}
	if m.Swatches.Light == nil {
		m.Swatches.Light = []string{}
	}
	if m.Preview != nil {
		if err := validatePreviewSlot(m.ID, "preview.greetingSlot", m.Preview.GreetingSlot); err != nil {
			return nil, err
		}
		if err := validatePreviewSlot(m.ID, "preview.composerSlot", m.Preview.ComposerSlot); err != nil {
			return nil, err
		}
	}

	rawPal, err := readFile("palette.json")
	if err != nil {
		return nil, fmt.Errorf("read palette.json: %w", err)
	}
	if strings.TrimSpace(rawPal) == "" {
		return nil, fmt.Errorf("missing palette.json")
	}
	parsed, err := ParsePalette(rawPal)
	if err != nil {
		return nil, err
	}
	if err := ValidatePalette(m.ID, parsed); err != nil {
		return nil, err
	}

	rawBase, err := readFile("base.css")
	if err != nil {
		return nil, fmt.Errorf("read base.css: %w", err)
	}
	if err := ValidateThemeCSS(m.ID, "base.css", rawBase); err != nil {
		return nil, err
	}
	rawCraft, err := readFile("craft.css")
	if err != nil {
		return nil, fmt.Errorf("read craft.css: %w", err)
	}
	if err := ValidateThemeCSS(m.ID, "craft.css", rawCraft); err != nil {
		return nil, err
	}
	rawTel, err := readFile("telemetry.css")
	if err != nil {
		return nil, fmt.Errorf("read telemetry.css: %w", err)
	}
	if err := ValidateThemeCSS(m.ID, "telemetry.css", rawTel); err != nil {
		return nil, err
	}
	rawIcons, err := readFile("icons.css")
	if err != nil {
		return nil, fmt.Errorf("read icons.css: %w", err)
	}
	if err := ValidateIconsCSS(m.ID, rawIcons); err != nil {
		return nil, err
	}
	rawHook := ""
	if !disableJS {
		rawHook, err = readFile("hook.js")
		if err != nil {
			return nil, fmt.Errorf("read hook.js: %w", err)
		}
	}

	pal := parsed
	m.Source = "user"
	populateManifestDerived(&m, &pal, rawIcons, rawHook, "user")
	pack := &ThemePack{
		Manifest:        m,
		Palette:         &pal,
		PaletteCSS:      CompilePaletteCSS(m.ID, pal),
		HostTraitsCSS:   CompileHostTraitsCSS(m.ID, pal),
		DockTraitsCSS:   CompileDockTraitsCSS(m.ID, pal),
		StudioTraitsCSS: CompileStudioTraitsCSS(m.ID, pal),
		BaseCSS:         joinCSS(rawBase, rawCraft),
		TelemetryCSS:    rawTel,
		IconsCSS:        rawIcons,
		HookJS:          rawHook,
	}
	pack.precompute()
	return pack, nil
}

func (s Source) readUserThemes() ([]ThemePack, []ThemeLoadError) {
	dir := strings.TrimSpace(s.UserThemesDir)
	if dir == "" {
		return nil, nil
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, nil
	}
	var packs []ThemePack
	var errs []ThemeLoadError
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		dirID := e.Name()
		if strings.HasPrefix(dirID, ".") || strings.HasPrefix(dirID, "_") {
			continue
		}
		if !isValidThemeID(dirID) {
			errs = append(errs, ThemeLoadError{
				ID:     dirID,
				Source: "user",
				Error:  fmt.Sprintf("invalid theme folder name %q (allowed: letters, digits, -, _)", dirID),
			})
			continue
		}
		subDir := filepath.Join(dir, dirID)
		if fi, lerr := os.Lstat(subDir); lerr == nil && fi.Mode()&os.ModeSymlink != 0 {
			errs = append(errs, ThemeLoadError{
				ID:     dirID,
				Source: "user",
				Error:  "symlink theme folders are not allowed",
			})
			continue
		}
		pack, perr := readUserThemePackDir(subDir, dirID, s.DisableUserJS)
		if perr != nil {
			errs = append(errs, ThemeLoadError{
				ID:     dirID,
				Source: "user",
				Error:  perr.Error(),
			})
			continue
		}
		packs = append(packs, *pack)
	}
	return packs, errs
}

func mergeThemePacks(base, overlay []ThemePack) []ThemePack {
	if len(overlay) == 0 {
		return base
	}
	byID := make(map[string]ThemePack, len(base)+len(overlay))
	for _, p := range base {
		byID[p.Manifest.ID] = p
	}
	for _, p := range overlay {
		byID[p.Manifest.ID] = p
	}
	out := make([]ThemePack, 0, len(byID))
	for _, p := range byID {
		out = append(out, p)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Manifest.Order != out[j].Manifest.Order {
			return out[i].Manifest.Order < out[j].Manifest.Order
		}
		return out[i].Manifest.ID < out[j].Manifest.ID
	})
	return out
}

func themeFilesFor(prefix string) []string {
	out := make([]string, len(themePackFiles))
	for i, name := range themePackFiles {
		out[i] = prefix + name
	}
	return out
}

func (s Source) listThemeFiles() []string {
	if s.FS == nil {
		return nil
	}
	entries, err := fs.ReadDir(s.FS, "themes")
	if err != nil {
		return nil
	}
	var out []string
	for _, e := range entries {
		if !e.IsDir() || !isValidThemeID(e.Name()) {
			continue
		}
		out = append(out, themeFilesFor("themes/"+e.Name()+"/")...)
	}
	sort.Strings(out)
	return out
}

func (s Source) DiscoverThemesWithErrors() ([]ThemePack, []ThemeLoadError) {
	if s.FS == nil {
		return nil, nil
	}
	var base []ThemePack
	if s.isEmbedded() {
		manifests := loadEmbeddedManifests(s)
		base = make([]ThemePack, 0, len(manifests))
		for _, m := range manifests {
			if p, ok := loadEmbeddedThemePack(s, m.ID); ok {
				base = append(base, p)
			}
		}
	} else {
		base = s.discoverThemesUncached()
	}
	if !s.hasUserThemesDir() {
		return base, nil
	}
	userPacks, errs := s.readUserThemes()
	return mergeThemePacks(base, userPacks), errs
}

func (s Source) DiscoverThemes() []ThemePack {
	packs, _ := s.DiscoverThemesWithErrors()
	return packs
}

func loadEmbeddedManifests(s Source) []ThemeManifest {
	embeddedManifestsOnce.Do(func() {
		entries, err := fs.ReadDir(s.FS, "themes")
		if err != nil {
			return
		}
		dirs := make(map[string]string, len(entries))
		manifests := make([]ThemeManifest, 0, len(entries))
		for _, e := range entries {
			if !e.IsDir() {
				continue
			}
			dirID := e.Name()
			if !isValidThemeID(dirID) {
				continue
			}
			prefix := "themes/" + dirID + "/"
			rawManifest := s.read(prefix + "theme.json")
			if strings.TrimSpace(rawManifest) == "" {
				continue
			}
			var m ThemeManifest
			if err := json.Unmarshal([]byte(shared.StripUtf8Bom(rawManifest)), &m); err != nil {
				continue
			}
			if m.ID == "" {
				m.ID = dirID
			}
			if !isValidThemeID(m.ID) {
				continue
			}
			if m.Swatches.Dark == nil {
				m.Swatches.Dark = []string{}
			}
			if m.Swatches.Light == nil {
				m.Swatches.Light = []string{}
			}
			var pal *ThemePalette
			if rawPal := s.read(prefix + "palette.json"); strings.TrimSpace(rawPal) != "" {
				if parsed, perr := ParsePalette(rawPal); perr == nil {
					pal = &parsed
				}
			}
			populateManifestDerived(&m, pal, s.read(prefix+"icons.css"), s.read(prefix+"hook.js"), "builtin")
			dirs[m.ID] = dirID
			manifests = append(manifests, m)
		}
		sort.Slice(manifests, func(i, j int) bool {
			if manifests[i].Order != manifests[j].Order {
				return manifests[i].Order < manifests[j].Order
			}
			return manifests[i].ID < manifests[j].ID
		})
		embeddedManifests = manifests
		embeddedManifestDirs = dirs
		raw, _ := shared.MarshalNoEscape(manifests)
		embeddedManifestsRaw = json.RawMessage(raw)
	})
	return embeddedManifests
}

func loadEmbeddedThemePack(s Source, id string) (ThemePack, bool) {
	manifests := loadEmbeddedManifests(s)
	embeddedPackMu.Lock()
	if embeddedPackCache != nil {
		if p, ok := embeddedPackCache[id]; ok {
			cp := *p
			embeddedPackMu.Unlock()
			return cp, true
		}
	}
	embeddedPackMu.Unlock()

	var manifest ThemeManifest
	found := false
	for _, m := range manifests {
		if m.ID == id {
			manifest = m
			found = true
			break
		}
	}
	if !found {
		return ThemePack{}, false
	}
	dirID := embeddedManifestDirs[id]
	if dirID == "" {
		dirID = id
	}
	prefix := "themes/" + dirID + "/"
	pack := s.readThemePack(prefix, manifest)

	embeddedPackMu.Lock()
	if embeddedPackCache == nil {
		embeddedPackCache = make(map[string]*ThemePack, len(manifests))
	}
	if existing, ok := embeddedPackCache[id]; ok {
		cp := *existing
		embeddedPackMu.Unlock()
		return cp, true
	}
	embeddedPackCache[id] = pack
	cp := *pack
	embeddedPackMu.Unlock()
	return cp, true
}

func loadEmbeddedAllThemes(s Source) (manifestsRaw, tokensRaw, craftRaw json.RawMessage, hooksCode string) {
	manifests := loadEmbeddedManifests(s)
	embeddedAllThemesOnce.Do(func() {
		packs := make([]ThemePack, 0, len(manifests))
		tokensMap := make(map[string]string, len(manifests))
		craftMap := make(map[string]string, len(manifests))
		for _, m := range manifests {
			if p, ok := loadEmbeddedThemePack(s, m.ID); ok {
				packs = append(packs, p)
				tokensMap[p.Manifest.ID] = p.TokenCSS()
				craftMap[p.Manifest.ID] = p.CraftCSS()
			}
		}
		tokNoEsc, _ := shared.MarshalNoEscape(tokensMap)
		craftNoEsc, _ := shared.MarshalNoEscape(craftMap)
		embeddedAllTokensRaw = json.RawMessage(tokNoEsc)
		embeddedAllCraftRaw = json.RawMessage(craftNoEsc)
		embeddedAllHooksCode = compileThemeHooks(packs)
	})
	return embeddedManifestsRaw, embeddedAllTokensRaw, embeddedAllCraftRaw, embeddedAllHooksCode
}

func (s Source) discoverThemesUncached() []ThemePack {
	entries, err := fs.ReadDir(s.FS, "themes")
	if err != nil {
		return nil
	}
	var packs []ThemePack
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		dirID := e.Name()
		if !isValidThemeID(dirID) {
			continue
		}
		prefix := "themes/" + dirID + "/"
		rawManifest := s.read(prefix + "theme.json")
		if strings.TrimSpace(rawManifest) == "" {
			continue
		}
		var m ThemeManifest
		if err := json.Unmarshal([]byte(shared.StripUtf8Bom(rawManifest)), &m); err != nil {
			continue
		}
		if m.ID == "" {
			m.ID = dirID
		}
		if !isValidThemeID(m.ID) {
			continue
		}
		if m.Swatches.Dark == nil {
			m.Swatches.Dark = []string{}
		}
		if m.Swatches.Light == nil {
			m.Swatches.Light = []string{}
		}
		packs = append(packs, *s.readThemePack(prefix, m))
	}
	sort.Slice(packs, func(i, j int) bool {
		if packs[i].Manifest.Order != packs[j].Manifest.Order {
			return packs[i].Manifest.Order < packs[j].Manifest.Order
		}
		return packs[i].Manifest.ID < packs[j].Manifest.ID
	})
	return packs
}

func (s Source) ThemeManifestsWithErrors() ([]ThemeManifest, []ThemeLoadError) {
	if s.FS == nil {
		return nil, nil
	}
	if s.isEmbeddedThemesOnly() {
		return slices.Clone(loadEmbeddedManifests(s)), nil
	}
	if s.hasUserThemesDir() {
		packs, errs := s.DiscoverThemesWithErrors()
		out := make([]ThemeManifest, 0, len(packs))
		for i := range packs {
			out = append(out, packs[i].Manifest)
		}
		return out, errs
	}
	entries, err := fs.ReadDir(s.FS, "themes")
	if err != nil {
		return nil, nil
	}
	out := make([]ThemeManifest, 0, len(entries))
	for _, e := range entries {
		if !e.IsDir() || !isValidThemeID(e.Name()) {
			continue
		}
		prefix := "themes/" + e.Name() + "/"
		rawManifest := s.read(prefix + "theme.json")
		if strings.TrimSpace(rawManifest) == "" {
			continue
		}
		var m ThemeManifest
		if err := json.Unmarshal([]byte(shared.StripUtf8Bom(rawManifest)), &m); err != nil {
			continue
		}
		if m.ID == "" {
			m.ID = e.Name()
		}
		if !isValidThemeID(m.ID) {
			continue
		}
		if m.Swatches.Dark == nil {
			m.Swatches.Dark = []string{}
		}
		if m.Swatches.Light == nil {
			m.Swatches.Light = []string{}
		}
		var pal *ThemePalette
		if rawPal := s.read(prefix + "palette.json"); strings.TrimSpace(rawPal) != "" {
			if parsed, perr := ParsePalette(rawPal); perr == nil {
				pal = &parsed
			}
		}
		populateManifestDerived(&m, pal, s.read(prefix+"icons.css"), s.read(prefix+"hook.js"), "builtin")
		out = append(out, m)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Order != out[j].Order {
			return out[i].Order < out[j].Order
		}
		return out[i].ID < out[j].ID
	})
	return out, nil
}

func (s Source) ThemeManifests() []ThemeManifest {
	manifests, _ := s.ThemeManifestsWithErrors()
	return manifests
}

func ResolveThemeIDFromManifests(requested string, manifests []ThemeManifest) string {
	want := strings.TrimSpace(requested)
	has := func(id string) bool {
		for _, m := range manifests {
			if m.ID == id {
				return true
			}
		}
		return false
	}
	if want != "" && has(want) {
		return want
	}
	if want == "" && has(DefaultTheme) {
		return DefaultTheme
	}
	if has(FallbackTheme) {
		return FallbackTheme
	}
	if len(manifests) > 0 {
		return manifests[0].ID
	}
	return ""
}

func (s Source) FindExactThemePack(id string) (ThemePack, bool) {
	want := strings.TrimSpace(id)
	if s.FS == nil || !isValidThemeID(want) {
		return ThemePack{}, false
	}
	if s.isEmbeddedThemesOnly() {
		return loadEmbeddedThemePack(s, want)
	}
	for _, p := range s.DiscoverThemes() {
		if p.Manifest.ID == want {
			return p, true
		}
	}
	return ThemePack{}, false
}

func (s Source) FindThemePack(requested string) (ThemePack, bool) {
	if s.FS == nil {
		return ThemePack{}, false
	}
	if s.isEmbeddedThemesOnly() {
		manifests := loadEmbeddedManifests(s)
		if len(manifests) == 0 {
			return ThemePack{}, false
		}
		id := ResolveThemeIDFromManifests(requested, manifests)
		return loadEmbeddedThemePack(s, id)
	}
	packs := s.DiscoverThemes()
	if len(packs) == 0 {
		return ThemePack{}, false
	}
	id := ResolveThemeID(requested, packs)
	for _, p := range packs {
		if p.Manifest.ID == id {
			return p, true
		}
	}
	return ThemePack{}, false
}

func ResolveThemeID(requested string, packs []ThemePack) string {
	want := strings.TrimSpace(requested)
	has := func(id string) bool {
		for _, p := range packs {
			if p.Manifest.ID == id {
				return true
			}
		}
		return false
	}
	if want != "" && has(want) {
		return want
	}
	if want == "" && has(DefaultTheme) {
		return DefaultTheme
	}
	if has(FallbackTheme) {
		return FallbackTheme
	}
	if len(packs) > 0 {
		return packs[0].Manifest.ID
	}
	return ""
}

func compileThemeHooks(packs []ThemePack) string {
	var b strings.Builder
	for _, p := range packs {
		body := strings.TrimSpace(p.HookJS)
		if body == "" {
			continue
		}
		idJSON, err := json.Marshal(p.Manifest.ID)
		if err != nil {
			continue
		}
		b.WriteString("  THEME_HOOKS[")
		b.Write(idJSON)
		b.WriteString("] = function(ctx) {\n")
		b.WriteString(p.HookJS)
		if !strings.HasSuffix(p.HookJS, "\n") {
			b.WriteByte('\n')
		}
		b.WriteString("  };\n")
	}
	return b.String()
}
