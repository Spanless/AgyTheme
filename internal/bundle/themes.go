package bundle

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"sort"
	"strings"

	"github.com/tdewolff/parse/v2"
	"github.com/tdewolff/parse/v2/js"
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

// PreviewSlotSpec is an open, CSS-safe declarative ornament slot for the Studio preview skeleton. Light and Dark replace
// single fields in that mode.
type PreviewSlotSpec struct {
	PreviewSlotStyle
	Light *PreviewSlotStyle `json:"light,omitempty"`
	Dark  *PreviewSlotStyle `json:"dark,omitempty"`
}

// PreviewSlotStyle is geometry with a CSS background, a gradient or a data:image/svg+xml URI.
type PreviewSlotStyle struct {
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
	for name, style := range map[string]*PreviewSlotStyle{"": &s.PreviewSlotStyle, ".light": s.Light, ".dark": s.Dark} {
		if err := validatePreviewSlotStyle(id, slotName+name, style); err != nil {
			return err
		}
	}
	return nil
}

func validatePreviewSlotStyle(id, slotName string, s *PreviewSlotStyle) error {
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
	}
	return nil
}

// ValidateCSSValue checks that a standalone CSS declaration value contains no block/rule
// delimiters, dangling escapes, </style tags, or external URLs.
func ValidateCSSValue(val string) error {
	return scanThemeCSS(val, true, nil)
}

// ValidatePreviewSlot validates all CSS fields on a Studio preview ornament slot.
func ValidatePreviewSlot(id, slotName string, s *PreviewSlotSpec) error {
	return validatePreviewSlot(id, slotName, s)
}

type ManifestSpec struct {
	Schema         string            `json:"$schema,omitempty"`
	ID             string            `json:"id"`
	Name           string            `json:"name"`
	Subtitle       string            `json:"subtitle"`
	SceneSubtitle  *ThemeModeStrings `json:"sceneSubtitle,omitempty"`
	StageFallback  *ThemeModeStrings `json:"stageFallback,omitempty"`
	Description    string            `json:"description"`
	Order          int               `json:"order"`
	Version        string            `json:"version"`
	MinEngine      string            `json:"minEngine,omitempty"`
	CleanChatLabel string            `json:"cleanChatLabel,omitempty"`
	Preview        *ThemePreviewSpec `json:"preview,omitempty"`
}

// ThemeBackdropManifest projects a theme's unified wallpaper & floating-surface capabilities and per-mode defaults to Studio & Host.
type ThemeBackdropManifest struct {
	Enabled             bool            `json:"enabled"`
	HasStaticWallpaper  bool            `json:"hasStaticWallpaper,omitempty"`
	SupportsDynamic     bool            `json:"supportsDynamic,omitempty"`
	SupportsInteractive bool            `json:"supportsInteractive,omitempty"`
	SupportsChromeBlur  bool            `json:"supportsChromeBlur,omitempty"`
	SupportsCleanChat   bool            `json:"supportsCleanChat,omitempty"`
	CleanChatLabel      string          `json:"cleanChatLabel,omitempty"`
	Light               PaletteBackdrop `json:"light"`
	Dark                PaletteBackdrop `json:"dark"`
}

// ThemeManifest is the public projection of an accepted theme.
type ThemeManifest struct {
	ManifestSpec
	Revision        string                 `json:"revision,omitempty"`
	HookRevision    string                 `json:"hookRevision,omitempty"`
	Accent          ThemeAccent            `json:"accent"`
	Swatches        ThemeSwatches          `json:"swatches"`
	Source          string                 `json:"source,omitempty"`          // "builtin" | "official" | "user"
	HasIconPack     bool                   `json:"hasIconPack,omitempty"`     // true when icons.css defines --ag-ico-*
	HasScene        bool                   `json:"hasScene,omitempty"`        // true when hook.js provides a live scene
	HasBlockedScene bool                   `json:"hasBlockedScene,omitempty"` // true when hook.js exists on disk but customJs is disabled
	HasBackdrop     bool                   `json:"hasBackdrop,omitempty"`     // true when theme provides a live scene or static wallpaper
	Backdrop        *ThemeBackdropManifest `json:"backdrop,omitempty"`
	Borderless      bool                   `json:"borderless,omitempty"` // true when traits.borderStyle == "borderless"
}

type ThemeLoadError struct {
	ID     string `json:"id"`
	Source string `json:"source"`
	Error  string `json:"error"`
}

type ThemePack struct {
	Manifest                                                  ThemeManifest
	Palette                                                   *ThemePalette
	HostRevision, DockRevision, StudioRevision, SwarmRevision string
	HostTraitsCSS, DockTraitsCSS, StudioTraitsCSS             string
	BaseCSS, TelemetryCSS, IconsCSS, HookJS                   string
	Files                                                     []string
	inputHash                                                 [32]byte
	hostTokens, dockTokens, studioTokens                      string
	hostSlots, dockSlots, studioSlots                         string
	swarmCSS, craftCSS, paneCSS, studioCSS                    string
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

func (p ThemePack) HostTokenCSS() string   { return p.hostTokens }
func (p ThemePack) DockTokenCSS() string   { return p.dockTokens }
func (p ThemePack) StudioTokenCSS() string { return p.studioTokens }
func (p ThemePack) HostSlotsCSS() string   { return p.hostSlots }
func (p ThemePack) DockSlotsCSS() string   { return p.dockSlots }
func (p ThemePack) StudioSlotsCSS() string { return p.studioSlots }
func (p ThemePack) CraftCSS() string       { return p.craftCSS }
func (p ThemePack) HostCSS() string        { return joinCSS(p.hostTokens, p.craftCSS) }
func (p ThemePack) PaneCSS() string        { return p.paneCSS }
func (p ThemePack) StudioCSS() string      { return p.studioCSS }
func (p ThemePack) SwarmCSS() string       { return p.swarmCSS }

func IsValidThemeID(id string) bool {
	return isValidThemeID(id)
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

func populateManifestDerived(m *ThemeManifest, pal *ThemePalette, iconsCSS, hookJS, source string) {
	m.Source = source
	m.Revision = ""
	m.HookRevision = ""
	if hookJS != "" {
		m.HookRevision = fmt.Sprintf("%x", sha256.Sum256([]byte(hookJS)))
	}
	m.Accent = ThemeAccent{Light: pal.Light.Brand.Accent, Dark: pal.Dark.Brand.Accent}
	sw := func(v ModePalette) []string {
		return []string{v.Surfaces.Shell, v.Surfaces.Background, v.Surfaces.Composer, v.Brand.Accent}
	}
	m.Swatches = ThemeSwatches{Light: sw(pal.Light), Dark: sw(pal.Dark)}
	m.HasIconPack = strings.Contains(iconsCSS, "--ag-ico-")
	trimmedHook := strings.TrimSpace(hookJS)
	m.HasScene = trimmedHook != "" && strings.Contains(trimmedHook, "createLiveScene")
	hasStaticWallpaper := pal != nil && (strings.TrimSpace(pal.Light.Wallpaper) != "" || strings.TrimSpace(pal.Dark.Wallpaper) != "")
	m.HasBackdrop = m.HasScene || hasStaticWallpaper
	if m.HasBackdrop && pal != nil {
		supportsBlur := pal.Light.Backdrop.HasChromeBlurOpt || pal.Dark.Backdrop.HasChromeBlurOpt
		supportsClean := pal.Light.Backdrop.HasCleanChatOpt || pal.Dark.Backdrop.HasCleanChatOpt || strings.TrimSpace(m.CleanChatLabel) != ""
		cleanLabel := strings.TrimSpace(m.CleanChatLabel)
		if supportsClean && cleanLabel == "" {
			cleanLabel = "对话区纯净画布"
		}
		lightBd := pal.Light.Backdrop
		darkBd := pal.Dark.Backdrop
		if !m.HasScene {
			lightBd.Dynamic = false
			lightBd.Interactive = false
			darkBd.Dynamic = false
			darkBd.Interactive = false
		}
		m.Backdrop = &ThemeBackdropManifest{
			Enabled:             true,
			HasStaticWallpaper:  hasStaticWallpaper,
			SupportsDynamic:     m.HasScene,
			SupportsInteractive: m.HasScene,
			SupportsChromeBlur:  supportsBlur,
			SupportsCleanChat:   supportsClean,
			CleanChatLabel:      cleanLabel,
			Light:               lightBd,
			Dark:                darkBd,
		}
	} else {
		m.Backdrop = nil
	}
	m.Borderless = pal != nil && strings.TrimSpace(pal.Traits.BorderStyle) == "borderless"
}

func compilePack(dirID, source string, disableJS bool, readFile func(string) (string, error)) (*ThemePack, error) {
	return compilePackWithCatalog(defaultCatalog(), dirID, source, disableJS, false, readFile)
}

func compilePackWithBlocked(dirID, source string, disableJS, hasBlockedScene bool, readFile func(string) (string, error)) (*ThemePack, error) {
	return compilePackWithCatalog(defaultCatalog(), dirID, source, disableJS, hasBlockedScene, readFile)
}

func compilePackWithCatalog(cat *slotCatalog, dirID, source string, disableJS, hasBlockedScene bool, readFile func(string) (string, error)) (*ThemePack, error) {
	if cat == nil {
		cat = defaultCatalog()
	}
	rawManifest, err := readFile("theme.json")
	if err != nil {
		return nil, fmt.Errorf("read theme.json: %w", err)
	}
	if strings.TrimSpace(rawManifest) == "" {
		return nil, fmt.Errorf("missing theme.json")
	}
	if err := checkEngine(rawManifest); err != nil {
		return nil, err
	}
	rawPal, err := readFile("palette.json")
	if err != nil {
		return nil, fmt.Errorf("read palette.json: %w", err)
	}
	if strings.TrimSpace(rawPal) == "" {
		return nil, fmt.Errorf("missing palette.json")
	}
	parsed, err := parsePaletteIn(cat, rawPal)
	if err != nil {
		return nil, err
	}
	if err := readSlotFilesIn(cat, &parsed, readFile); err != nil {
		return nil, err
	}

	var m ThemeManifest
	if err := decodeThemeJSON("theme.json", rawManifest, &m.ManifestSpec); err != nil {
		return nil, err
	}
	m.Schema = ""
	if m.ID != dirID || !isValidThemeID(m.ID) {
		return nil, fmt.Errorf("theme.json id %q must match folder name %q", m.ID, dirID)
	}
	if strings.TrimSpace(m.Name) == "" {
		return nil, fmt.Errorf("theme.json requires a non-empty name")
	}
	if m.Order == 0 {
		m.Order = 100
	}
	if m.StageFallback != nil {
		for _, v := range []string{m.StageFallback.Light, m.StageFallback.Dark} {
			if validateCSSSyntax(m.ID, "manifest", "stageFallback", v) != nil {
				return nil, fmt.Errorf("invalid stageFallback in %q", m.ID)
			}
		}
	}
	if m.Preview != nil {
		if err := validatePreviewSlot(m.ID, "preview.greetingSlot", m.Preview.GreetingSlot); err != nil {
			return nil, err
		}
		if err := validatePreviewSlot(m.ID, "preview.composerSlot", m.Preview.ComposerSlot); err != nil {
			return nil, err
		}
	}

	resolved, err := resolveThemeIn(cat, m.ID, parsed)
	if err != nil {
		return nil, err
	}

	readStyle := func(name string) (string, error) {
		css, err := readFile(name)
		if err != nil {
			return "", fmt.Errorf("read %s: %w", name, err)
		}
		return css, ValidateThemeCSS(m.ID, name, css)
	}
	rawBase := ""
	for _, name := range hostStyles {
		css, err := readStyle(name)
		if err != nil {
			return nil, err
		}
		rawBase = joinCSS(rawBase, css)
	}
	rawTel, err := readStyle("telemetry.css")
	if err != nil {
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

	if rawHook != "" {
		// Validate in the same function context as the runtime before publishing any assets.
		ast, err := js.Parse(parse.NewInputString("function theme(ctx) {"+strictHookBody(rawHook)+"}"), js.Options{})
		if err != nil {
			return nil, fmt.Errorf("hook.js: %w", err)
		}
		if len(ast.List) != 1 {
			return nil, fmt.Errorf("invalid hook.js function body")
		}
	}
	pal := resolved.Palette
	populateManifestDerived(&m, &pal, rawIcons, rawHook, source)
	m.HasBlockedScene = hasBlockedScene

	hostSlots, dockSlots, studioSlots := resolved.SlotCSS()
	hostTraits := CompileHostTraitsCSS(m.ID, pal)
	dockTraits := CompileDockTraitsCSS(m.ID, pal)
	studioTraits := CompileStudioTraitsCSS(m.ID, pal)

	noExt := map[string]bool{}
	previewSeed := CompileStudioPreviewTokensFromPacks([]ThemePack{{Manifest: m, Palette: &pal}})
	hostKeep := reachableExtensions(pal.Light.Extensions, pal.Dark.Extensions, resolved.hostTokenCSS(noExt), hostTraits, hostSlots, rawBase, rawIcons, rawHook)
	dockKeep := reachableExtensions(pal.Light.Extensions, pal.Dark.Extensions, resolved.dockTokenCSS(noExt), dockTraits, dockSlots, rawTel)
	studioKeep := reachableExtensions(pal.Light.Extensions, pal.Dark.Extensions, resolved.studioTokenCSS(noExt), studioTraits, studioSlots, previewSeed)
	swarmKeep := reachableExtensions(pal.Light.Extensions, pal.Dark.Extensions, resolved.swarmTokenCSS(noExt))

	pack := &ThemePack{
		Manifest:        m,
		Palette:         &pal,
		hostTokens:      indexCSS(resolved.hostTokenCSS(hostKeep)),
		dockTokens:      resolved.dockTokenCSS(dockKeep),
		studioTokens:    resolved.studioTokenCSS(studioKeep),
		hostSlots:       hostSlots,
		dockSlots:       dockSlots,
		studioSlots:     studioSlots,
		swarmCSS:        resolved.swarmTokenCSS(swarmKeep),
		HostTraitsCSS:   hostTraits,
		DockTraitsCSS:   dockTraits,
		StudioTraitsCSS: studioTraits,
		BaseCSS:         rawBase,
		TelemetryCSS:    rawTel,
		IconsCSS:        rawIcons,
		HookJS:          rawHook,
	}
	pack.craftCSS = indexCSS(joinCSS(pack.HostTraitsCSS, hostSlots, pack.BaseCSS, pack.IconsCSS))
	pack.paneCSS = indexCSS(joinCSS(pack.dockTokens, pack.DockTraitsCSS, dockSlots, rawTel))
	pack.studioCSS = indexCSS(joinCSS(pack.studioTokens, pack.StudioTraitsCSS, studioSlots))
	pack.setRevision()
	return pack, nil
}

// Keep catalog identity separate from the content each renderer consumes.
// Length prefixes make adjacent fields unambiguous even for arbitrary CSS.
func contentRevision(parts ...string) string {
	h := sha256.New()
	for _, part := range parts {
		fmt.Fprintf(h, "%d:", len(part))
		h.Write([]byte(part))
	}
	return fmt.Sprintf("%x", h.Sum(nil)[:16])
}

func (p *ThemePack) setRevision() {
	p.Manifest.Revision = ""
	metadata, _ := json.Marshal(p.Manifest)
	p.HostRevision = contentRevision(string(metadata), p.hostTokens, p.craftCSS)
	p.SwarmRevision = contentRevision(p.Manifest.ID, p.Manifest.Source, p.swarmCSS)
	p.DockRevision = contentRevision(p.Manifest.ID, p.Manifest.Source, p.paneCSS)
	preview := CompileStudioPreviewTokensFromPacks([]ThemePack{*p})
	p.StudioRevision = contentRevision(string(metadata), p.studioCSS, preview)
	p.Manifest.Revision = contentRevision(p.HostRevision, p.DockRevision, p.StudioRevision, p.SwarmRevision)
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

func themeFilesForCatalog(cat *slotCatalog, prefix string) []string {
	files := themePackFilesFor(cat)
	out := make([]string, len(files))
	for i, name := range files {
		out[i] = prefix + name
	}
	return out
}

func (s Source) listThemeFiles() []string {
	if s.FS == nil {
		return nil
	}
	cat, err := s.slotCatalog()
	if err != nil {
		cat = defaultCatalog()
	}
	var out []string
	if s.exists(slotCatalogFile) {
		out = append(out, slotCatalogFile)
	}
	entries, err := fs.ReadDir(s.FS, "themes")
	if err != nil {
		return out
	}
	for _, e := range entries {
		if !e.IsDir() || !isValidThemeID(e.Name()) {
			continue
		}
		out = append(out, themeFilesForCatalog(cat, "themes/"+e.Name()+"/")...)
	}
	sort.Strings(out)
	return out
}

func (s Source) DiscoverThemesWithErrors() ([]ThemePack, []ThemeLoadError) {
	return s.discoverThemes(true)
}

// CanSelectTheme validates an uncommitted preference without publishing
// candidates or changing the session's rollback state.
func (s Source) CanSelectTheme(id string) bool {
	if !isValidThemeID(id) {
		return false
	}
	packs, _ := s.discoverThemes(false)
	for _, p := range packs {
		if p.Manifest.ID == id {
			return true
		}
	}
	return false
}

func (s Source) discoverThemes(publish bool) ([]ThemePack, []ThemeLoadError) {
	if s.FS == nil {
		return nil, nil
	}
	var base []ThemePack
	var issues []ThemeLoadError
	if s.isEmbedded() {
		manifests := loadEmbeddedManifests(s)
		issues = embeddedErrors
		base = make([]ThemePack, 0, len(manifests))
		for _, m := range manifests {
			if p, ok := loadEmbeddedThemePack(s, m.ID); ok {
				base = append(base, p)
			}
		}
	} else {
		base, issues = s.discoverThemesUncached()
	}
	if !s.hasStoreThemesDir() && !s.hasUserThemesDir() {
		return base, issues
	}
	merged := base
	if s.hasStoreThemesDir() {
		builtinIDs := make(map[string]bool, len(base))
		for _, p := range base {
			builtinIDs[p.Manifest.ID] = true
		}
		storePacks, errs := s.readExternalThemes(s.StoreThemesDir, "official", publish)
		issues = append(issues, errs...)
		allowed := make([]ThemePack, 0, len(storePacks))
		for _, p := range storePacks {
			if builtinIDs[p.Manifest.ID] {
				issues = append(issues, ThemeLoadError{
					ID:     p.Manifest.ID,
					Source: "official",
					Error:  fmt.Sprintf("official pack %q cannot override built-in theme", p.Manifest.ID),
				})
				continue
			}
			allowed = append(allowed, p)
		}
		merged = mergeThemePacks(merged, allowed)
	}
	if s.hasUserThemesDir() {
		userPacks, errs := s.readExternalThemes(s.UserThemesDir, "user", publish)
		merged = mergeThemePacks(merged, userPacks)
		issues = append(issues, errs...)
	}
	return merged, issues
}

func (s Source) DiscoverThemes() []ThemePack {
	packs, _ := s.DiscoverThemesWithErrors()
	return packs
}

func loadEmbeddedManifests(s Source) []ThemeManifest {
	embeddedManifestsOnce.Do(func() {
		packs, errs := s.discoverThemesUncached()
		embeddedErrors = errs
		embeddedPackCache = make(map[string]*ThemePack, len(packs))
		for i := range packs {
			p := &packs[i]
			embeddedPackCache[p.Manifest.ID] = p
			embeddedManifests = append(embeddedManifests, p.Manifest)
		}
	})
	return embeddedManifests
}
func loadEmbeddedThemePack(s Source, id string) (ThemePack, bool) {
	loadEmbeddedManifests(s)
	if p := embeddedPackCache[id]; p != nil {
		return *p, true
	}
	return ThemePack{}, false
}

func (s Source) discoverThemesUncached() ([]ThemePack, []ThemeLoadError) {
	cat, catErr := s.slotCatalog()
	if catErr != nil {
		return nil, []ThemeLoadError{{ID: "catalog", Source: "builtin", Error: catErr.Error()}}
	}
	entries, err := fs.ReadDir(s.FS, "themes")
	if err != nil {
		return nil, nil
	}
	var packs []ThemePack
	var issues []ThemeLoadError
	for _, e := range entries {
		if !e.IsDir() || !isValidThemeID(e.Name()) {
			continue
		}
		prefix := "themes/" + e.Name() + "/"
		pack, err := compilePackWithCatalog(cat, e.Name(), "builtin", false, false, func(name string) (string, error) {
			raw, err := fs.ReadFile(s.FS, prefix+name)
			if errors.Is(err, fs.ErrNotExist) {
				return "", nil
			}
			if err != nil {
				return "", err
			}
			return presentThemeFile(name, raw)
		})
		if err != nil {
			issues = append(issues, ThemeLoadError{ID: e.Name(), Source: "builtin", Error: err.Error()})
			continue
		}
		pack.Files = themeFilesForCatalog(cat, prefix)
		packs = append(packs, *pack)
	}
	sort.Slice(packs, func(i, j int) bool {
		a, b := packs[i].Manifest, packs[j].Manifest
		if a.Order == b.Order {
			return a.ID < b.ID
		}
		return a.Order < b.Order
	})
	return packs, issues
}

func (s Source) ThemeManifestsWithErrors() ([]ThemeManifest, []ThemeLoadError) {
	packs, errs := s.DiscoverThemesWithErrors()
	out := make([]ThemeManifest, len(packs))
	for i := range packs {
		out[i] = packs[i].Manifest
	}
	return out, errs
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

// Keep validation, initial bundles and lazy chunks in the same strict context.
func strictHookBody(body string) string {
	return "\n\"use strict\";\n" + body + "\n"
}

func themeHookFactory(body string) string {
	return "function(ctx) {" + strictHookBody(body) + "}"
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
		b.WriteString("] = ")
		b.WriteString(themeHookFactory(p.HookJS))
		b.WriteString(";\n")
	}
	return b.String()
}
