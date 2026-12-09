package bundle

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"

	agytheme "github.com/Spanless/AgyTheme"
	"github.com/Spanless/AgyTheme/internal/shared"
)

var ModuleKeys = []string{"theme", "i18n", "metrics", "zoomShortcuts", "customCss", "customJs"}

// OptionalModuleKeys are valid runtime-only module toggles preserved by install without exposing them as default toggles.
var OptionalModuleKeys = []string{"nativeThemeYield", "cdpAutoRelaunch"}

const (
	LaunchModeAutoRelaunch = "auto-relaunch"
	LaunchModeLauncher     = "launcher"
	LaunchModeOff          = "off"

	DefaultAutoRelaunch    = false
	DefaultSceneResolution = "native"
	DefaultSceneQuality    = "high"
)

func NormalizeSceneResolution(raw string) (string, bool) {
	switch strings.TrimSpace(strings.ToLower(raw)) {
	case "low", "medium", "high", "native":
		return strings.TrimSpace(strings.ToLower(raw)), true
	default:
		return "", false
	}
}

func ResolveSceneResolution(raw string) string {
	if norm, ok := NormalizeSceneResolution(raw); ok {
		return norm
	}
	return DefaultSceneResolution
}

func NormalizeSceneQuality(raw string) (string, bool) {
	switch strings.TrimSpace(strings.ToLower(raw)) {
	case "low", "medium", "high", "ultra":
		return strings.TrimSpace(strings.ToLower(raw)), true
	default:
		return "", false
	}
}

func ResolveSceneQuality(raw string) string {
	if norm, ok := NormalizeSceneQuality(raw); ok {
		return norm
	}
	return DefaultSceneQuality
}

func NormalizeLaunchMode(raw string) (string, bool) {
	switch strings.TrimSpace(strings.ToLower(raw)) {
	case LaunchModeAutoRelaunch:
		return LaunchModeAutoRelaunch, true
	case LaunchModeLauncher:
		return LaunchModeLauncher, true
	case LaunchModeOff:
		return LaunchModeOff, true
	default:
		return "", false
	}
}

// ResolveAutoRelaunch determines whether sidecar cold-start auto-relaunch is enabled.
// Precedence: explicit top-level autoRelaunch -> legacy launchMode -> legacy modules.cdpAutoRelaunch -> false.
func ResolveAutoRelaunch(rawAuto any, hasAuto bool, rawLaunchMode string, modules map[string]any) bool {
	if hasAuto {
		return Truthy(rawAuto)
	}
	if mode, ok := NormalizeLaunchMode(rawLaunchMode); ok {
		return mode == LaunchModeAutoRelaunch
	}
	if v, ok := modules["cdpAutoRelaunch"]; ok {
		return Truthy(v)
	}
	return DefaultAutoRelaunch
}

type Endpoint struct {
	Channel          string `json:"channel"`
	PortFile         string `json:"portFile"`
	FallbackPort     int    `json:"fallbackPort"`
	ChannelInstalled bool   `json:"channelInstalled"`
}

type CliOpts struct {
	SafeMode bool
	RunOnce  bool
	Disable  bool
	Channel  string
	PortFile string
}

type ActiveConfig struct {
	Enabled              bool
	Channel              string
	Theme                string
	Preset               string
	TelemetryLayout      string
	TelemetryCacheMode   string
	DynamicBackground    bool
	SceneResolution      string
	SceneQuality         string
	AutoRelaunch         bool
	ContextLimit         any
	ManualContextLimit   float64
	FallbackContextLimit float64
	Modules              map[string]any
	ThemeVars            map[string]any
	Selectors            map[string]any
	AllowedOrigins       []string
	Endpoints            []Endpoint
	HasCustomJS          bool
}

func (c *ActiveConfig) ModuleOn(name string) bool {
	return Truthy(c.Modules[name])
}

func Truthy(v any) bool {
	switch t := v.(type) {
	case nil:
		return false
	case bool:
		return t
	case float64:
		return t != 0 && !math.IsNaN(t)
	case string:
		return t != ""
	default:
		return true
	}
}

func ToNumber(v any) float64 {
	switch t := v.(type) {
	case nil:
		return 0
	case bool:
		if t {
			return 1
		}
		return 0
	case float64:
		return t
	case string:
		s := strings.TrimSpace(t)
		if s == "" {
			return 0
		}
		f, err := strconv.ParseFloat(s, 64)
		if err != nil {
			return math.NaN()
		}
		return f
	default:
		return math.NaN()
	}
}

func strOf(v any) string {
	switch t := v.(type) {
	case nil:
		return ""
	case string:
		return t
	case bool:
		return strconv.FormatBool(t)
	case float64:
		return shared.FormatJSNumber(t)
	default:
		b, _ := json.Marshal(t)
		return string(b)
	}
}

type InstallState struct {
	Version     string            `json:"version"`
	PrevVersion string            `json:"prevVersion,omitempty"`
	Features    map[string]bool   `json:"features,omitempty"`
	ArgvManaged map[string]string `json:"argvManaged"`
}

func ResolveChannelPaths(channel string, userCfg map[string]any, cli CliOpts) Endpoint {
	home, _ := os.UserHomeDir()
	isInsiders := channel == "insiders"
	appDirName := "Antigravity"
	dotName := ".antigravity"
	fallbackPort := 9222
	if isInsiders {
		appDirName = "Antigravity - Insiders"
		dotName = ".antigravity-insiders"
		fallbackPort = 9223
	}
	defaultPortFile := DefaultPortFile(appDirName)
	dotDir := filepath.Join(home, dotName)
	if raw, err := os.ReadFile(filepath.Join(dotDir, "argv.json")); err == nil {
		if p := shared.ExtractJsoncNumberProperty(string(raw), "remote-debugging-port"); p > 0 {
			fallbackPort = p
		}
	}
	portFile := cli.PortFile
	if portFile == "" {
		portFile = strOf(userCfg["portFile"])
	}
	if portFile == "" {
		portFile = defaultPortFile
	}
	installed := shared.FileExists(portFile) || shared.FileExists(filepath.Dir(defaultPortFile)) || shared.FileExists(dotDir)
	if fp := ToNumber(userCfg["fallbackPort"]); fp > 0 {
		fallbackPort = int(fp)
	}
	return Endpoint{
		Channel:          channel,
		PortFile:         portFile,
		FallbackPort:     fallbackPort,
		ChannelInstalled: installed,
	}
}

func DefaultPortFile(appDirName string) string {
	home, _ := os.UserHomeDir()
	switch runtime.GOOS {
	case "darwin":
		return filepath.Join(home, "Library", "Application Support", appDirName, "DevToolsActivePort")
	case "windows":
		appData := os.Getenv("APPDATA")
		if appData == "" {
			appData = filepath.Join(home, "AppData", "Roaming")
		}
		return filepath.Join(appData, appDirName, "DevToolsActivePort")
	default:
		xdg := os.Getenv("XDG_CONFIG_HOME")
		if xdg == "" {
			xdg = filepath.Join(home, ".config")
		}
		return filepath.Join(xdg, appDirName, "DevToolsActivePort")
	}
}

func ResolveActiveChannelEndpoints(mode string, userCfg map[string]any, cli CliOpts) []Endpoint {
	explicit := cli.PortFile != "" || strOf(userCfg["portFile"]) != ""
	if explicit {
		ch := "stable"
		if mode == "insiders" {
			ch = "insiders"
		}
		return []Endpoint{ResolveChannelPaths(ch, userCfg, cli)}
	}
	if mode == "stable" || mode == "insiders" {
		return []Endpoint{ResolveChannelPaths(mode, userCfg, cli)}
	}
	return []Endpoint{ResolveChannelPaths("stable", userCfg, cli), ResolveChannelPaths("insiders", userCfg, cli)}
}

func NormalizeOverrideDict(raw map[string]any) map[string]string {
	out := map[string]string{}
	if raw == nil {
		return out
	}
	src := raw
	if exact, ok := raw["exact"].(map[string]any); ok {
		src = exact
	}
	for k, v := range src {
		if strings.HasPrefix(k, "_") {
			continue
		}
		if s, ok := v.(string); ok {
			out[k] = s
		}
	}
	return out
}

type Source struct {
	FS  fs.FS
	Dir string
}

var (
	embeddedCoreOnce       sync.Once
	embeddedCoreSub        fs.FS
	embeddedManifestsOnce  sync.Once
	embeddedManifests      []ThemeManifest
	embeddedManifestDirs   map[string]string
	embeddedManifestsRaw   json.RawMessage
	embeddedAllThemesOnce  sync.Once
	embeddedAllTokensRaw   json.RawMessage
	embeddedAllCraftRaw    json.RawMessage
	embeddedAllHooksCode   string
	embeddedPackMu         sync.Mutex
	embeddedPackCache      map[string]*ThemePack
	embeddedI18nOnce       sync.Once
	embeddedI18n           map[string]string
	embeddedI18nHash       [32]byte
	embeddedI18nRaw        json.RawMessage
	embeddedListsOnce      sync.Once
	embeddedStyleFiles     []string
	embeddedRuntimeFiles   []string
	embeddedHasThemeFiles  bool
	embeddedHasI18nFiles   bool
	embeddedHasMetricsFile bool
	embeddedHasGuardsFile  bool
)

func EmbeddedSource() Source {
	embeddedCoreOnce.Do(func() {
		sub, err := fs.Sub(agytheme.CoreFS, "core")
		if err != nil {
			panic(err)
		}
		embeddedCoreSub = sub
	})
	return Source{FS: embeddedCoreSub}
}

func (s Source) isEmbedded() bool {
	return s.Dir == "" && s.FS == embeddedCoreSub && embeddedCoreSub != nil
}

func loadEmbeddedI18n(src Source) (map[string]string, [32]byte, json.RawMessage) {
	embeddedI18nOnce.Do(func() {
		raw := shared.StripUtf8Bom(src.read("i18n.json"))
		var base map[string]any
		_ = json.Unmarshal([]byte(raw), &base)
		dict := make(map[string]string, len(base))
		for k, v := range base {
			if str, ok := v.(string); ok {
				dict[k] = str
			}
		}
		embeddedI18n = dict
		noEsc, err := shared.MarshalNoEscape(dict)
		if err != nil {
			noEsc = []byte("{}")
		}
		embeddedI18nHash = sha256.Sum256(noEsc)
		embeddedI18nRaw = json.RawMessage(noEsc)
	})
	return embeddedI18n, embeddedI18nHash, embeddedI18nRaw
}

func loadEmbeddedFileMeta(src Source) (styleFiles, runtimeFiles []string, hasBaseCSS, hasI18n, hasMetrics, hasGuards bool) {
	embeddedListsOnce.Do(func() {
		embeddedStyleFiles = src.list("styles", ".css")
		embeddedRuntimeFiles = src.list("runtime", ".js")
		embeddedHasThemeFiles = src.exists("styles/00-base.css")
		embeddedHasI18nFiles = src.exists("i18n.json") && src.exists("runtime/60-i18n-engine.js")
		embeddedHasMetricsFile = src.exists("runtime/50-telemetry-ui.js")
		embeddedHasGuardsFile = src.exists("runtime/10-guards.js")
	})
	return embeddedStyleFiles, embeddedRuntimeFiles, embeddedHasThemeFiles, embeddedHasI18nFiles, embeddedHasMetricsFile, embeddedHasGuardsFile
}

func DirSource(dir string) Source {
	return Source{FS: os.DirFS(dir), Dir: dir}
}

func (s Source) list(dir, ext string) []string {
	entries, err := fs.ReadDir(s.FS, dir)
	if err != nil {
		return nil
	}
	var out []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ext) {
			out = append(out, dir+"/"+e.Name())
		}
	}
	sort.Strings(out)
	return out
}

func (s Source) read(name string) string {
	b, err := fs.ReadFile(s.FS, name)
	if err != nil {
		return ""
	}
	return string(b)
}

func (s Source) exists(name string) bool {
	_, err := fs.Stat(s.FS, name)
	return err == nil
}

func (s Source) sig(names []string) string {
	if s.Dir == "" {
		return "embedded"
	}
	parts := make([]string, 0, len(names))
	for _, n := range names {
		parts = append(parts, fileSig(filepath.Join(s.Dir, filepath.FromSlash(n))))
	}
	return strings.Join(parts, "|")
}

func fileSig(path string) string {
	fi, err := os.Stat(path)
	if err != nil {
		return "0:0"
	}
	return fmt.Sprintf("%s:%d", shared.FormatJSNumber(shared.MtimeMs(fi)), fi.Size())
}

type ThemeAccent struct {
	Dark  string `json:"dark"`
	Light string `json:"light"`
}

type ThemeSwatches struct {
	Dark  []string `json:"dark"`
	Light []string `json:"light"`
}

type ThemeManifest struct {
	ID          string        `json:"id"`
	Name        string        `json:"name"`
	Subtitle    string        `json:"subtitle"`
	Description string        `json:"description"`
	Order       int           `json:"order"`
	Version     string        `json:"version"`
	Accent      ThemeAccent   `json:"accent"`
	Swatches    ThemeSwatches `json:"swatches"`
}

type ThemePack struct {
	Manifest     ThemeManifest
	Palette      *ThemePalette
	PaletteCSS   string
	BaseCSS      string
	TelemetryCSS string
	IconsCSS     string
	HookJS       string
	Files        []string

	precomputed bool
	tokenCSS    string
	craftCSS    string
}

func (p *ThemePack) precompute() {
	if p.precomputed {
		return
	}
	p.tokenCSS = p.PaletteCSS
	p.craftCSS = joinCSS(p.BaseCSS, p.IconsCSS)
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

// CraftCSS returns Layer 2 host structural and icon craft rules (base.css + icons.css, excluding telemetry.css).
func (p ThemePack) CraftCSS() string {
	if p.precomputed {
		return p.craftCSS
	}
	return joinCSS(p.BaseCSS, p.IconsCSS)
}

// HostCSS returns the host-window theme stylesheet (TokenCSS + CraftCSS).
func (p ThemePack) HostCSS() string {
	return joinCSS(p.TokenCSS(), p.CraftCSS())
}

// PaneCSS returns the sidecar telemetry pane stylesheet (TokenCSS + telemetry.css).
func (p ThemePack) PaneCSS() string {
	return joinCSS(p.TokenCSS(), p.TelemetryCSS)
}

// StudioCSS returns the Studio UI stylesheet (TokenCSS only).
func (p ThemePack) StudioCSS() string {
	return p.TokenCSS()
}

func isValidThemeID(id string) bool {
	if id == "" {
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
	"telemetry.css",
	"icons.css",
	"hook.js",
}

func (s Source) readThemePack(prefix string, manifest ThemeManifest) *ThemePack {
	var pal *ThemePalette
	var palCSS string
	if rawPal := s.read(prefix + "palette.json"); strings.TrimSpace(rawPal) != "" {
		if parsed, err := ParsePalette(rawPal); err == nil {
			if err := ValidatePalette(manifest.ID, parsed); err == nil {
				pal = &parsed
				palCSS = CompilePaletteCSS(manifest.ID, parsed)
			}
		}
	}
	pack := &ThemePack{
		Manifest:     manifest,
		Palette:      pal,
		PaletteCSS:   palCSS,
		BaseCSS:      s.read(prefix + "base.css"),
		TelemetryCSS: s.read(prefix + "telemetry.css"),
		IconsCSS:     s.read(prefix + "icons.css"),
		HookJS:       s.read(prefix + "hook.js"),
		Files:        themeFilesFor(prefix),
	}
	pack.precompute()
	return pack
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

func (s Source) DiscoverThemes() []ThemePack {
	if s.FS == nil {
		return nil
	}
	if s.isEmbedded() {
		manifests := loadEmbeddedManifests(s)
		out := make([]ThemePack, 0, len(manifests))
		for _, m := range manifests {
			if p, ok := loadEmbeddedThemePack(s, m.ID); ok {
				out = append(out, p)
			}
		}
		return out
	}
	return s.discoverThemesUncached()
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
			rawManifest := s.read("themes/" + dirID + "/theme.json")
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

func (s Source) ThemeManifests() []ThemeManifest {
	if s.FS == nil {
		return nil
	}
	if s.isEmbedded() {
		return slices.Clone(loadEmbeddedManifests(s))
	}
	entries, err := fs.ReadDir(s.FS, "themes")
	if err != nil {
		return nil
	}
	out := make([]ThemeManifest, 0, len(entries))
	for _, e := range entries {
		if !e.IsDir() || !isValidThemeID(e.Name()) {
			continue
		}
		rawManifest := s.read("themes/" + e.Name() + "/theme.json")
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
		out = append(out, m)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Order != out[j].Order {
			return out[i].Order < out[j].Order
		}
		return out[i].ID < out[j].ID
	})
	return out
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
	if s.isEmbedded() {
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
	if s.isEmbedded() {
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

type Options struct {
	RootDir  string
	Source   Source
	Cli      CliOpts
	SidePane bool
}

type bootPayloadWire struct {
	Version            string          `json:"version"`
	Platform           string          `json:"platform"`
	Enabled            bool            `json:"enabled"`
	Theme              string          `json:"theme"`
	Themes             json.RawMessage `json:"themes,omitempty"`
	ThemeTokensCSS     json.RawMessage `json:"themeTokensCss,omitempty"`
	ThemeCraftCSS      json.RawMessage `json:"themeCraftCss,omitempty"`
	Preset             string          `json:"preset"`
	TelemetryLayout    string          `json:"telemetryLayout"`
	TelemetryCacheMode string          `json:"telemetryCacheMode"`
	DynamicBackground  bool            `json:"dynamicBackground"`
	SceneResolution    string          `json:"sceneResolution"`
	SceneQuality       string          `json:"sceneQuality"`
	CSSText            string          `json:"cssText"`
	CustomCSS          string          `json:"customCss"`
	ThemeVars          map[string]any  `json:"themeVars"`
	I18nDict           json.RawMessage `json:"i18nDict"`
	Modules            map[string]any  `json:"modules"`
	Selectors          map[string]any  `json:"selectors"`
	UserConfig         bootUserConfig  `json:"userConfig"`
	CustomJS           string          `json:"customJs"`
	SidePane           bool            `json:"sidePane"`
	EphemeralLease     bool            `json:"ephemeralLease,omitempty"`
}

type lazyScriptPlan struct {
	baseTemplate string
	hooksCode    string
	boot         bootPayloadWire
}

type stageBuildState struct {
	baseTemplate   string
	baseBoot       bootPayloadWire
	installedTheme bool
	activePack     *ThemePack
}

func assembleScript(plan *lazyScriptPlan) string {
	if plan == nil {
		return ""
	}
	bootJSON, err := shared.MarshalNoEscape(plan.boot)
	if err != nil {
		bootJSON = []byte("{}")
	}
	tpl := plan.baseTemplate
	hookIdx := strings.Index(tpl, hooksPlaceholder)
	bootIdx := strings.LastIndex(tpl, placeholder)
	var b strings.Builder
	b.Grow(len(tpl) + len(plan.hooksCode) + len(bootJSON) + 8)
	pos := 0
	if hookIdx >= 0 && (bootIdx < 0 || hookIdx < bootIdx) {
		b.WriteString(tpl[:hookIdx])
		b.WriteString(plan.hooksCode)
		pos = hookIdx + len(hooksPlaceholder)
	}
	if bootIdx >= pos {
		b.WriteString(tpl[pos:bootIdx])
		b.WriteString("})(")
		b.Write(bootJSON)
		b.WriteString(");")
		pos = bootIdx + len(placeholder)
	}
	b.WriteString(tpl[pos:])
	return b.String()
}

type Controller struct {
	opts Options

	mu               sync.RWMutex
	sig              string
	hasBuilt         bool
	scriptBuilt      bool
	scriptPlan       *lazyScriptPlan
	stage            *stageBuildState
	newDocShimBuilt  bool
	newDocShim       string
	activeHostBuilt  bool
	activeHostScript string
	swarmBuilt       bool
	swarmScript      string
	cachedCoreKey    string
	cachedBaseCSS    string
	cachedBaseTpl    string
	script           string
	patchVersion     string
	activeConfig     ActiveConfig
}

const (
	PresetLight   = "light"
	PresetDark    = "dark"
	DefaultTheme  = "washi"
	FallbackTheme = "classic"
)

func NormalizePreset(raw string) string {
	if strings.TrimSpace(raw) == PresetDark {
		return PresetDark
	}
	return PresetLight
}

func NewController(opts Options) *Controller {
	c := &Controller{opts: opts}
	c.activeConfig = ActiveConfig{
		Enabled:              true,
		Channel:              "auto",
		Theme:                DefaultTheme,
		Preset:               PresetLight,
		TelemetryLayout:      "compact",
		TelemetryCacheMode:   "session",
		DynamicBackground:    true,
		SceneResolution:      DefaultSceneResolution,
		SceneQuality:         DefaultSceneQuality,
		AutoRelaunch:         DefaultAutoRelaunch,
		ContextLimit:         "auto",
		FallbackContextLimit: 256000,
		Modules:              defaultModules(),
		ThemeVars:            map[string]any{},
		Selectors:            map[string]any{},
		AllowedOrigins:       shared.DefaultAllowedOrigins,
	}
	return c
}

func defaultModules() map[string]any {
	m := map[string]any{}
	for _, k := range ModuleKeys {
		m[k] = true
	}
	return m
}

func (c *Controller) UserDir() string { return filepath.Join(c.opts.RootDir, "user") }

func (c *Controller) State() (ActiveConfig, string, string) {
	c.mu.RLock()
	if c.scriptBuilt || c.scriptPlan == nil {
		cfg, script, ver := c.activeConfig, c.script, c.patchVersion
		c.mu.RUnlock()
		return cfg, script, ver
	}
	c.mu.RUnlock()

	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.scriptBuilt && c.scriptPlan != nil {
		c.script = assembleScript(c.scriptPlan)
		c.scriptBuilt = true
		c.scriptPlan = nil
	}
	return c.activeConfig, c.script, c.patchVersion
}

func (c *Controller) ConfigAndVersion() (ActiveConfig, string) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.activeConfig, c.patchVersion
}

func (c *Controller) Config() ActiveConfig {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.activeConfig
}

func (c *Controller) PatchVersion() string {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.patchVersion
}

// NewDocShim returns a lightweight (~4-10 KB) FOUC-prevention script for Page.addScriptToEvaluateOnNewDocument.
func (c *Controller) NewDocShim() string {
	c.mu.RLock()
	built := c.hasBuilt
	if built && c.newDocShimBuilt {
		s := c.newDocShim
		c.mu.RUnlock()
		return s
	}
	c.mu.RUnlock()
	if !built {
		c.RebuildIfNeeded()
	}

	c.mu.Lock()
	defer c.mu.Unlock()
	if c.newDocShimBuilt {
		return c.newDocShim
	}
	c.newDocShim = buildNewDocShim(c.activeConfig, c.stage)
	c.newDocShimBuilt = true
	return c.newDocShim
}

// ActiveHostScript returns the full host runtime carrying ONLY the active theme's CSS and hook.
func (c *Controller) ActiveHostScript() string {
	c.mu.RLock()
	built := c.hasBuilt
	if built && c.activeHostBuilt {
		s := c.activeHostScript
		c.mu.RUnlock()
		return s
	}
	c.mu.RUnlock()
	if !built {
		c.RebuildIfNeeded()
	}

	c.mu.Lock()
	defer c.mu.Unlock()
	if c.activeHostBuilt {
		return c.activeHostScript
	}
	c.activeHostScript = buildActiveHostScript(c.activeConfig, c.stage)
	c.activeHostBuilt = true
	return c.activeHostScript
}

// SwarmScript returns the Swarm Lite bundle (00-head + 20-theme-sync + 90-tail + 00-base.css + active TokenCSS).
func (c *Controller) SwarmScript() string {
	c.mu.RLock()
	built := c.hasBuilt
	if built && c.swarmBuilt {
		s := c.swarmScript
		c.mu.RUnlock()
		return s
	}
	c.mu.RUnlock()
	if !built {
		c.RebuildIfNeeded()
	}

	c.mu.Lock()
	defer c.mu.Unlock()
	if c.swarmBuilt {
		return c.swarmScript
	}
	c.swarmScript = buildSwarmScript(c.opts.Source, c.activeConfig, c.stage)
	c.swarmBuilt = true
	return c.swarmScript
}

// TeardownScript returns a compact script that runs 00-head.js with enabled=false to restore the host UI.
func (c *Controller) TeardownScript() string {
	head := c.opts.Source.read("runtime/00-head.js")
	if strings.TrimSpace(head) == "" {
		return ""
	}
	ver := c.PatchVersion()
	if ver == "" {
		ver = agytheme.Version
	}
	bootJSON, err := shared.MarshalNoEscape(map[string]any{
		"version": ver,
		"enabled": false,
	})
	if err != nil {
		bootJSON = []byte(`{"enabled":false}`)
	}
	return head + "\n})(" + string(bootJSON) + ");\n"
}

// ThemeChunkJS builds a lazy theme-push snippet calling window.__ag_load_theme_chunk for host windows.
func (c *Controller) ThemeChunkJS(themeID string) (string, bool) {
	pack, ok := c.opts.Source.FindExactThemePack(themeID)
	if !ok {
		return "", false
	}
	idJSON, _ := shared.MarshalNoEscape(pack.Manifest.ID)
	tokJSON, _ := shared.MarshalNoEscape(pack.TokenCSS())
	craftJSON, _ := shared.MarshalNoEscape(pack.CraftCSS())
	var b strings.Builder
	b.WriteString("(function(){if(typeof window.__ag_load_theme_chunk!=='function')return false;return !!window.__ag_load_theme_chunk(")
	b.Write(idJSON)
	b.WriteString(",{tokensCss:")
	b.Write(tokJSON)
	b.WriteString(",craftCss:")
	b.Write(craftJSON)
	if body := strings.TrimSpace(pack.HookJS); body != "" {
		b.WriteString(",hookFn:function(ctx){\n")
		b.WriteString(pack.HookJS)
		if !strings.HasSuffix(pack.HookJS, "\n") {
			b.WriteByte('\n')
		}
		b.WriteString("}")
	} else {
		b.WriteString(",hookFn:null")
	}
	b.WriteString("});})();")
	return b.String(), true
}

// ThemeTokenChunkJS builds a token-only lazy theme-push snippet for Swarm Lite iframes.
func (c *Controller) ThemeTokenChunkJS(themeID string) (string, bool) {
	pack, ok := c.opts.Source.FindExactThemePack(themeID)
	if !ok {
		return "", false
	}
	idJSON, _ := shared.MarshalNoEscape(pack.Manifest.ID)
	tokJSON, _ := shared.MarshalNoEscape(pack.TokenCSS())
	var b strings.Builder
	b.WriteString("(function(){if(typeof window.__ag_load_theme_chunk!=='function')return false;return !!window.__ag_load_theme_chunk(")
	b.Write(idJSON)
	b.WriteString(",{tokensCss:")
	b.Write(tokJSON)
	b.WriteString("});})();")
	return b.String(), true
}

func buildNewDocShim(cfg ActiveConfig, st *stageBuildState) string {
	if !cfg.Enabled {
		return ""
	}
	platJSON, _ := shared.MarshalNoEscape(shared.Platform())
	themeOn := cfg.ModuleOn("theme") && cfg.Theme != "" && (st == nil || st.installedTheme)
	themeIDJSON, _ := shared.MarshalNoEscape(cfg.Theme)
	presetJSON, _ := shared.MarshalNoEscape(cfg.Preset)
	dynVal := "off"
	if cfg.DynamicBackground {
		dynVal = "on"
	}
	dynJSON, _ := shared.MarshalNoEscape(dynVal)
	resJSON, _ := shared.MarshalNoEscape(ResolveSceneResolution(cfg.SceneResolution))
	qualJSON, _ := shared.MarshalNoEscape(ResolveSceneQuality(cfg.SceneQuality))
	tokenCSS := ""
	if themeOn && st != nil && st.activePack != nil {
		tokenCSS = st.activePack.TokenCSS()
	}
	tokJSON, _ := shared.MarshalNoEscape(tokenCSS)

	var b strings.Builder
	b.Grow(len(tokJSON) + 1280)
	b.WriteString("(()=>{if(window.top!==window)return;const r=document.documentElement;if(!r)return;r.setAttribute('data-ag-os',")
	b.Write(platJSON)
	b.WriteString(");")
	if themeOn {
		b.WriteString("let m=")
		b.Write(presetJSON)
		b.WriteString(";try{const c=r.classList;if(c&&(c.contains('dark')||c.contains('theme-dark')||c.contains('dark-theme')))m='dark';")
		b.WriteString("else if(c&&(c.contains('light')||c.contains('theme-light')||c.contains('light-theme')))m='light';")
		b.WriteString("else if(r.getAttribute('data-theme')==='dark')m='dark';else if(r.getAttribute('data-theme')==='light')m='light';")
		b.WriteString("else{const s=Storage.prototype.getItem.call(localStorage,'theme-mode');if(s==='dark'||s==='light')m=s;")
		b.WriteString("else if(typeof window.matchMedia==='function'&&window.matchMedia('(prefers-color-scheme: dark)').matches)m='dark';}}catch(e){}")
		b.WriteString("r.setAttribute('data-ag-theme',")
		b.Write(themeIDJSON)
		b.WriteString(");r.setAttribute('data-ag-theme-mode',m);r.setAttribute('data-ag-preset',m);r.setAttribute('data-ag-dynamic-bg',")
		b.Write(dynJSON)
		b.WriteString(");r.setAttribute('data-ag-scene-res',")
		b.Write(resJSON)
		b.WriteString(");r.setAttribute('data-ag-scene-quality',")
		b.Write(qualJSON)
		b.WriteString(");const css=")
		b.Write(tokJSON)
		b.WriteString(";if(css){if(typeof CSSStyleSheet==='function'&&Array.isArray(document.adoptedStyleSheets)&&typeof CSSStyleSheet.prototype.replaceSync==='function'){try{")
		b.WriteString("const sm=window.__ag_style_sheets||(window.__ag_style_sheets=Object.create(null));let sh=sm['ag-theme-tokens'];")
		b.WriteString("if(!sh){sh=new CSSStyleSheet();sh.__ag_slot_id='ag-theme-tokens';sm['ag-theme-tokens']=sh;}sh.replaceSync(css);")
		b.WriteString("if(document.adoptedStyleSheets.indexOf(sh)===-1)document.adoptedStyleSheets=document.adoptedStyleSheets.concat([sh]);}catch(e){}}")
		b.WriteString("else{try{let el=document.getElementById('ag-theme-tokens');if(!el){el=document.createElement('style');el.id='ag-theme-tokens';(document.head||r).appendChild(el);}el.textContent=css;}catch(e){}}}")
	}
	b.WriteString("try{if(typeof window.__agRequestBoot==='function')window.__agRequestBoot('host');}catch(e){}})();")
	return b.String()
}

func buildActiveHostScript(cfg ActiveConfig, st *stageBuildState) string {
	if st == nil {
		return ""
	}
	boot := st.baseBoot
	hooksCode := ""
	if cfg.ModuleOn("theme") && st.activePack != nil {
		tokRaw, _ := shared.MarshalNoEscape(map[string]string{st.activePack.Manifest.ID: st.activePack.TokenCSS()})
		craftRaw, _ := shared.MarshalNoEscape(map[string]string{st.activePack.Manifest.ID: st.activePack.CraftCSS()})
		boot.ThemeTokensCSS = json.RawMessage(tokRaw)
		boot.ThemeCraftCSS = json.RawMessage(craftRaw)
		hooksCode = compileThemeHooks([]ThemePack{*st.activePack})
	} else {
		boot.ThemeTokensCSS = nil
		boot.ThemeCraftCSS = nil
	}
	return assembleScript(&lazyScriptPlan{
		baseTemplate: st.baseTemplate,
		hooksCode:    hooksCode,
		boot:         boot,
	})
}

func buildSwarmScript(src Source, cfg ActiveConfig, st *stageBuildState) string {
	if st == nil {
		return ""
	}
	parts := make([]string, 0, 3)
	for _, f := range []string{"runtime/00-head.js", "runtime/20-theme-sync.js", "runtime/90-tail.js"} {
		if f == "runtime/20-theme-sync.js" && !st.installedTheme {
			continue
		}
		if body := src.read(f); body != "" {
			parts = append(parts, body)
		}
	}
	tpl := strings.Join(parts, "\n")

	baseCSS := ""
	var tokensRaw json.RawMessage
	if cfg.ModuleOn("theme") && st.installedTheme {
		baseCSS = src.read("styles/00-base.css")
		if st.activePack != nil {
			raw, _ := shared.MarshalNoEscape(map[string]string{st.activePack.Manifest.ID: st.activePack.TokenCSS()})
			tokensRaw = json.RawMessage(raw)
		}
	}

	swarmMods := map[string]any{
		"theme":         cfg.ModuleOn("theme") && st.installedTheme,
		"i18n":          false,
		"metrics":       false,
		"zoomShortcuts": false,
		"customCss":     cfg.ModuleOn("customCss"),
		"customJs":      false,
	}
	if v, ok := cfg.Modules["nativeThemeYield"]; ok {
		swarmMods["nativeThemeYield"] = v
	}

	sceneRes := ResolveSceneResolution(cfg.SceneResolution)
	boot := bootPayloadWire{
		Version:            st.baseBoot.Version,
		Platform:           st.baseBoot.Platform,
		Enabled:            cfg.Enabled,
		Theme:              cfg.Theme,
		Themes:             st.baseBoot.Themes,
		ThemeTokensCSS:     tokensRaw,
		Preset:             cfg.Preset,
		TelemetryLayout:    cfg.TelemetryLayout,
		TelemetryCacheMode: cfg.TelemetryCacheMode,
		DynamicBackground:  false,
		SceneResolution:    sceneRes,
		SceneQuality:       cfg.SceneQuality,
		CSSText:            baseCSS,
		CustomCSS:          st.baseBoot.CustomCSS,
		ThemeVars:          cfg.ThemeVars,
		I18nDict:           json.RawMessage("{}"),
		Modules:            swarmMods,
		Selectors:          map[string]any{},
		UserConfig: bootUserConfig{
			Enabled: cfg.Enabled, Channel: cfg.Channel, Theme: cfg.Theme, Preset: cfg.Preset,
			TelemetryLayout: cfg.TelemetryLayout, TelemetryCacheMode: cfg.TelemetryCacheMode,
			DynamicBackground: false, SceneResolution: sceneRes, SceneQuality: cfg.SceneQuality,
			ContextLimit: cfg.ContextLimit,
			Modules: swarmMods, ThemeVars: cfg.ThemeVars,
		},
		SidePane: false,
	}
	return assembleScript(&lazyScriptPlan{
		baseTemplate: tpl,
		hooksCode:    "",
		boot:         boot,
	})
}

type bootPayload struct {
	Version            string            `json:"version"`
	Platform           string            `json:"platform"`
	Enabled            bool              `json:"enabled"`
	Theme              string            `json:"theme"`
	Themes             []ThemeManifest   `json:"themes,omitempty"`
	ThemeTokensCSS     map[string]string `json:"themeTokensCss,omitempty"`
	ThemeCraftCSS      map[string]string `json:"themeCraftCss,omitempty"`
	Preset             string            `json:"preset"`
	TelemetryLayout    string            `json:"telemetryLayout"`
	TelemetryCacheMode string            `json:"telemetryCacheMode"`
	DynamicBackground  bool              `json:"dynamicBackground"`
	SceneResolution    string            `json:"sceneResolution"`
	SceneQuality       string            `json:"sceneQuality"`
	CSSText            string            `json:"cssText"`
	CustomCSS          string            `json:"customCss"`
	ThemeVars          map[string]any    `json:"themeVars"`
	I18nDict           map[string]string `json:"i18nDict"`
	Modules            map[string]any    `json:"modules"`
	Selectors          map[string]any    `json:"selectors"`
	UserConfig         bootUserConfig    `json:"userConfig"`
	CustomJS           string            `json:"customJs"`
	SidePane           bool              `json:"sidePane"`
	EphemeralLease     bool              `json:"ephemeralLease,omitempty"`
}

type bootUserConfig struct {
	Enabled            bool           `json:"enabled"`
	Channel            string         `json:"channel"`
	Theme              string         `json:"theme"`
	Preset             string         `json:"preset"`
	TelemetryLayout    string         `json:"telemetryLayout"`
	TelemetryCacheMode string         `json:"telemetryCacheMode"`
	DynamicBackground  bool           `json:"dynamicBackground"`
	SceneResolution    string         `json:"sceneResolution"`
	SceneQuality       string         `json:"sceneQuality"`
	ContextLimit       any            `json:"contextLimit"`
	Modules            map[string]any `json:"modules"`
	ThemeVars          map[string]any `json:"themeVars"`
}

const (
	placeholder      = "})(__AG_BOOT_PAYLOAD__);"
	hooksPlaceholder = "/*__AG_THEME_HOOKS__*/"
)

func (c *Controller) RebuildIfNeeded() bool {
	structural, prefs := c.RebuildDiff()
	return structural || prefs
}

func (c *Controller) RebuildDiff() (structuralChanged, prefsChanged bool) {
	src := c.opts.Source
	safe := c.opts.Cli.SafeMode
	userDir := c.UserDir()
	userFiles := []string{}
	if !safe {
		userFiles = []string{
			filepath.Join(userDir, "config.json"),
			filepath.Join(userDir, "custom.css"),
			filepath.Join(userDir, "i18n.override.json"),
			filepath.Join(userDir, "custom.js"),
		}
	}
	statePath := filepath.Join(c.opts.RootDir, "state.json")
	userSigs := make([]string, 0, len(userFiles)+1)
	for _, f := range userFiles {
		userSigs = append(userSigs, fileSig(f))
	}
	userSigs = append(userSigs, fileSig(statePath))

	var styleFiles, runtimeFiles []string
	coreSig := "embedded"
	if src.Dir != "" {
		styleFiles = src.list("styles", ".css")
		runtimeFiles = src.list("runtime", ".js")
		coreFiles := append(append(append([]string{}, styleFiles...), "i18n.json"), runtimeFiles...)
		coreFiles = append(coreFiles, src.listThemeFiles()...)
		coreSig = src.sig(coreFiles)
	}
	sig := coreSig + "|" + strings.Join(userSigs, "|") +
		fmt.Sprintf("|safe:%v|disable:%v|once:%v|cli:%s|sidePane:%v", safe, c.opts.Cli.Disable, c.opts.Cli.RunOnce, c.opts.Cli.Channel, c.opts.SidePane)

	c.mu.RLock()
	unchanged := sig == c.sig && c.hasBuilt
	prevCoreKey := c.cachedCoreKey
	prevBaseCSS := c.cachedBaseCSS
	prevBaseTpl := c.cachedBaseTpl
	c.mu.RUnlock()
	if unchanged {
		return false, false
	}

	embedded := src.isEmbedded()
	var hasBaseCSSFile, hasI18nFiles, hasMetricsFile, hasGuardsFile bool
	var themePacks []ThemePack
	var embeddedList []ThemeManifest
	if embedded {
		styleFiles, runtimeFiles, hasBaseCSSFile, hasI18nFiles, hasMetricsFile, hasGuardsFile = loadEmbeddedFileMeta(src)
		embeddedList = loadEmbeddedManifests(src)
	} else {
		if src.Dir == "" {
			styleFiles = src.list("styles", ".css")
			runtimeFiles = src.list("runtime", ".js")
		}
		themePacks = src.DiscoverThemes()
		hasBaseCSSFile = src.exists("styles/00-base.css")
		hasI18nFiles = src.exists("i18n.json") && src.exists("runtime/60-i18n-engine.js")
		hasMetricsFile = src.exists("runtime/50-telemetry-ui.js")
		hasGuardsFile = src.exists("runtime/10-guards.js")
	}

	userCfg := map[string]any{}
	if !safe {
		shared.ReadJSONFile(filepath.Join(userDir, "config.json"), &userCfg)
	}
	var state InstallState
	shared.ReadJSONFile(statePath, &state)

	enabled := true
	if c.opts.Cli.Disable {
		enabled = false
	} else if !safe {
		if v, ok := userCfg["enabled"].(bool); ok && !v {
			enabled = false
		}
	}
	channel := c.opts.Cli.Channel
	if channel == "" {
		channel = strOf(userCfg["channel"])
	}
	if channel == "" {
		channel = "auto"
	}
	var themeID string
	if embedded {
		themeID = ResolveThemeIDFromManifests(strOf(userCfg["theme"]), embeddedList)
	} else {
		themeID = ResolveThemeID(strOf(userCfg["theme"]), themePacks)
	}
	preset := NormalizePreset(strOf(userCfg["preset"]))
	telemetryLayout := "compact"
	if strOf(userCfg["telemetryLayout"]) == "detailed" {
		telemetryLayout = "detailed"
	}
	telemetryCacheMode := "session"
	if strOf(userCfg["telemetryCacheMode"]) == "step" {
		telemetryCacheMode = "step"
	}
	dynamicBackground := true
	if v, ok := userCfg["dynamicBackground"].(bool); ok {
		dynamicBackground = v
	}
	sceneResolution := ResolveSceneResolution(strOf(userCfg["sceneResolution"]))
	sceneQuality := ResolveSceneQuality(strOf(userCfg["sceneQuality"]))

	rawLimit, hasLimit := userCfg["contextLimit"]
	limitStr := strings.TrimSpace(strOf(rawLimit))
	isAuto := !hasLimit || rawLimit == nil || limitStr == "" || strings.ToLower(limitStr) == "auto"
	manual := 0.0
	if !isAuto {
		if n := ToNumber(rawLimit); n > 0 {
			manual = n
		}
	}
	fallback := 256000.0
	if n := ToNumber(userCfg["fallbackContextLimit"]); n > 0 {
		fallback = n
	}
	var contextLimit any = "auto"
	if manual > 0 {
		contextLimit = manual
	}

	modules := defaultModules()
	if feats, ok := userCfg["features"].(map[string]any); ok {
		for k, v := range feats {
			modules[k] = v
		}
	}
	rawMods, _ := userCfg["modules"].(map[string]any)
	for k, v := range rawMods {
		modules[k] = v
	}
	if mc, ok := modules["metricsCapsule"].(bool); ok {
		if _, isBool := rawModsBool(userCfg, "metrics"); !isBool {
			modules["metrics"] = mc
		}
	}

	installed := func(feature string) bool {
		if state.Features == nil {
			return true
		}
		v, ok := state.Features[feature]
		return !ok || v
	}
	hasTheme := installed("theme") && (hasBaseCSSFile || len(themePacks) > 0 || len(embeddedList) > 0)
	hasI18n := installed("i18n") && hasI18nFiles
	hasMetrics := installed("metrics") && hasMetricsFile
	hasGuards := installed("fixes") && hasGuardsFile
	if !hasTheme {
		modules["theme"] = false
	}
	if !hasI18n {
		modules["i18n"] = false
	}
	if !hasMetrics {
		modules["metrics"] = false
	}
	if !hasGuards {
		modules["zoomShortcuts"] = false
	}

	themeVars := map[string]any{}
	if !safe {
		if tv, ok := userCfg["themeVars"].(map[string]any); ok {
			themeVars = tv
		}
	}
	endpoints := ResolveActiveChannelEndpoints(channel, userCfg, c.opts.Cli)

	selectors := map[string]any{}
	if sel, ok := userCfg["selectors"].(map[string]any); ok {
		for k, v := range sel {
			selectors[k] = v
		}
	}
	if v, ok := selectors["branchPillInBox"]; ok && Truthy(v) && !strings.Contains(strOf(v), "project-branch-picker") {
		delete(selectors, "branchPillInBox")
	}
	if v, ok := selectors["homeGreeting"]; ok && Truthy(v) && !strings.Contains(strOf(v), "home-splash-content") {
		delete(selectors, "homeGreeting")
	}
	if s, ok := selectors["excludeI18n"].(string); ok && strings.TrimSpace(s) != "" && !strings.Contains(s, ".monaco-editor") {
		selectors["excludeI18n"] = s + `, .monaco-editor, .monaco-diff-editor, .xterm, [data-markdown-root], [data-testid="user-message-content"], .agy-user-bubble, [class*="onyx-key"]`
	}

	allowed := shared.DefaultAllowedOrigins
	if arr, ok := userCfg["allowedOrigins"].([]any); ok {
		allowed = make([]string, 0, len(arr))
		for _, a := range arr {
			allowed = append(allowed, strOf(a))
		}
	}

	rawAutoRelaunch, hasAutoRelaunch := userCfg["autoRelaunch"]
	cfg := ActiveConfig{
		Enabled:              enabled,
		Channel:              channel,
		Theme:                themeID,
		Preset:               preset,
		TelemetryLayout:      telemetryLayout,
		TelemetryCacheMode:   telemetryCacheMode,
		DynamicBackground:    dynamicBackground,
		SceneResolution:      sceneResolution,
		SceneQuality:         sceneQuality,
		AutoRelaunch:         ResolveAutoRelaunch(rawAutoRelaunch, hasAutoRelaunch, strOf(userCfg["launchMode"]), modules),
		ContextLimit:         contextLimit,
		ManualContextLimit:   manual,
		FallbackContextLimit: fallback,
		Modules:              modules,
		ThemeVars:            themeVars,
		Selectors:            selectors,
		AllowedOrigins:       allowed,
		Endpoints:            endpoints,
	}

	themeModOff := false
	if v, ok := modules["theme"].(bool); ok && !v {
		themeModOff = true
	}
	coreKey := fmt.Sprintf("%s|ft:%v,%v,%v,%v|m:%v,%v",
		coreSig, installed("theme"), installed("i18n"), installed("metrics"), installed("fixes"),
		!themeModOff, cfg.ModuleOn("metrics"))

	var baseCSS, baseTemplate string
	if coreKey == prevCoreKey && prevBaseTpl != "" {
		baseCSS = prevBaseCSS
		baseTemplate = prevBaseTpl
	} else {
		var cssParts []string
		for _, f := range styleFiles {
			if feat, ok := FeatureOfCoreFile(f); ok && !installed(feat) {
				continue
			}
			base := f[strings.LastIndex(f, "/")+1:]
			if base == "30-telemetry.css" {
				if !cfg.ModuleOn("metrics") {
					continue
				}
			} else if themeModOff {
				continue
			}
			cssParts = append(cssParts, src.read(f))
		}
		baseCSS = strings.Join(cssParts, "\n\n")

		runtimeParts := make([]string, 0, len(runtimeFiles))
		for _, f := range runtimeFiles {
			if feat, ok := FeatureOfCoreFile(f); ok && !installed(feat) {
				continue
			}
			runtimeParts = append(runtimeParts, src.read(f))
		}
		baseTemplate = strings.Join(runtimeParts, "\n")
	}

	customCSS := ""
	if !safe && cfg.ModuleOn("customCss") {
		customCSS = readText(filepath.Join(userDir, "custom.css"))
	}
	var dictHash []byte
	i18nDictRaw := json.RawMessage("{}")
	if cfg.ModuleOn("i18n") {
		var overrideMap map[string]string
		if !safe {
			var override map[string]any
			if shared.ReadJSONFile(filepath.Join(userDir, "i18n.override.json"), &override) {
				overrideMap = NormalizeOverrideDict(override)
			}
		}
		if embedded {
			baseDict, baseSum, baseRaw := loadEmbeddedI18n(src)
			if len(overrideMap) == 0 {
				dictHash = baseSum[:]
				i18nDictRaw = baseRaw
			} else {
				merged := make(map[string]string, len(baseDict)+len(overrideMap))
				for k, v := range baseDict {
					merged[k] = v
				}
				for k, v := range overrideMap {
					merged[k] = v
				}
				dictJSON, _ := json.Marshal(merged)
				sum := sha256.Sum256(dictJSON)
				dictHash = sum[:]
				noEsc, _ := shared.MarshalNoEscape(merged)
				i18nDictRaw = json.RawMessage(noEsc)
			}
		} else {
			merged := map[string]string{}
			var base map[string]any
			_ = json.Unmarshal([]byte(shared.StripUtf8Bom(src.read("i18n.json"))), &base)
			for k, v := range base {
				if s, ok := v.(string); ok {
					merged[k] = s
				}
			}
			for k, v := range overrideMap {
				merged[k] = v
			}
			dictJSON, _ := json.Marshal(merged)
			sum := sha256.Sum256(dictJSON)
			dictHash = sum[:]
			noEsc, _ := shared.MarshalNoEscape(merged)
			i18nDictRaw = json.RawMessage(noEsc)
		}
	} else {
		sum := sha256.Sum256([]byte("{}"))
		dictHash = sum[:]
	}

	customJS := ""
	if !safe && cfg.ModuleOn("customJs") {
		customJS = readText(filepath.Join(userDir, "custom.js"))
	}
	cfg.HasCustomJS = strings.TrimSpace(customJS) != ""

	var themesJSON []byte
	var themesRaw json.RawMessage
	var themeTokensCSSJSON []byte
	var themeCraftCSSJSON []byte
	var themeTokensRaw json.RawMessage
	var themeCraftRaw json.RawMessage
	hooksCode := ""
	if cfg.ModuleOn("theme") && (len(themePacks) > 0 || len(embeddedList) > 0) {
		if embedded {
			themesRaw, themeTokensRaw, themeCraftRaw, hooksCode = loadEmbeddedAllThemes(src)
			themesJSON = themesRaw
			themeTokensCSSJSON = themeTokensRaw
			themeCraftCSSJSON = themeCraftRaw
		} else {
			themeManifests := make([]ThemeManifest, 0, len(themePacks))
			tokensMap := make(map[string]string, len(themePacks))
			craftMap := make(map[string]string, len(themePacks))
			for i := range themePacks {
				themeManifests = append(themeManifests, themePacks[i].Manifest)
				tokensMap[themePacks[i].Manifest.ID] = themePacks[i].TokenCSS()
				craftMap[themePacks[i].Manifest.ID] = themePacks[i].CraftCSS()
			}
			rawManifests, _ := shared.MarshalNoEscape(themeManifests)
			rawTokens, _ := shared.MarshalNoEscape(tokensMap)
			rawCraft, _ := shared.MarshalNoEscape(craftMap)
			themesJSON = rawManifests
			themesRaw = json.RawMessage(rawManifests)
			themeTokensCSSJSON = rawTokens
			themeTokensRaw = json.RawMessage(rawTokens)
			themeCraftCSSJSON = rawCraft
			themeCraftRaw = json.RawMessage(rawCraft)
			hooksCode = compileThemeHooks(themePacks)
		}
	} else {
		themesJSON = []byte("null")
		themeTokensCSSJSON = []byte("null")
		themeCraftCSSJSON = []byte("null")
	}

	// Exclude theme/telemetryLayout/telemetryCacheMode/dynamicBackground from patchVersion so switching them
	// uses lightweight live patching instead of full bundle re-injection.
	structuralCfgJSON, _ := json.Marshal(map[string]any{
		"preset": preset, "modules": modules, "themeVars": themeVars, "selectors": selectors,
	})
	ephemeralLease := enabled && !c.opts.Cli.RunOnce
	h := sha256.New()
	fmt.Fprint(h, enabled)
	fmt.Fprint(h, c.opts.SidePane)
	fmt.Fprint(h, ephemeralLease)
	h.Write([]byte(baseTemplate))
	h.Write([]byte(baseCSS))
	h.Write(themesJSON)
	h.Write([]byte(hooksCode))
	h.Write(themeTokensCSSJSON)
	h.Write(themeCraftCSSJSON)
	h.Write([]byte(customCSS))
	h.Write(dictHash)
	h.Write([]byte(customJS))
	h.Write(structuralCfgJSON)
	hash := hex.EncodeToString(h.Sum(nil))[:8]

	channelTag := "stable"
	if channel == "insiders" {
		channelTag = "insiders"
	}
	patchVersion := fmt.Sprintf("%s-%s-%s", agytheme.Version, channelTag, hash)

	var activePack *ThemePack
	if cfg.ModuleOn("theme") && themeID != "" {
		if embedded {
			if p, ok := loadEmbeddedThemePack(src, themeID); ok {
				cp := p
				activePack = &cp
			}
		} else {
			for i := range themePacks {
				if themePacks[i].Manifest.ID == themeID {
					cp := themePacks[i]
					activePack = &cp
					break
				}
			}
		}
	}

	bootWire := bootPayloadWire{
		Version:            patchVersion,
		Platform:           shared.Platform(),
		Enabled:            enabled,
		Theme:              themeID,
		Themes:             themesRaw,
		ThemeTokensCSS:     themeTokensRaw,
		ThemeCraftCSS:      themeCraftRaw,
		Preset:             preset,
		TelemetryLayout:    telemetryLayout,
		TelemetryCacheMode: telemetryCacheMode,
		DynamicBackground:  dynamicBackground,
		SceneResolution:    sceneResolution,
		SceneQuality:       sceneQuality,
		CSSText:            baseCSS,
		CustomCSS:          customCSS,
		ThemeVars:          themeVars,
		I18nDict:           i18nDictRaw,
		Modules:            modules,
		Selectors:          selectors,
		UserConfig: bootUserConfig{
			Enabled: enabled, Channel: channel, Theme: themeID, Preset: preset,
			TelemetryLayout: telemetryLayout, TelemetryCacheMode: telemetryCacheMode, DynamicBackground: dynamicBackground,
			SceneResolution: sceneResolution, SceneQuality: sceneQuality,
			ContextLimit: contextLimit, Modules: modules, ThemeVars: themeVars,
		},
		CustomJS:       customJS,
		SidePane:       c.opts.SidePane,
		EphemeralLease: enabled && !c.opts.Cli.RunOnce,
	}

	plan := &lazyScriptPlan{
		baseTemplate: baseTemplate,
		hooksCode:    hooksCode,
		boot:         bootWire,
	}

	stageBoot := bootWire
	stageBoot.ThemeTokensCSS = nil
	stageBoot.ThemeCraftCSS = nil
	stage := &stageBuildState{
		baseTemplate:   baseTemplate,
		baseBoot:       stageBoot,
		installedTheme: installed("theme"),
		activePack:     activePack,
	}

	c.mu.Lock()
	hadScript := c.hasBuilt
	prevPatch := c.patchVersion
	prevTheme := c.activeConfig.Theme
	prevLayout := c.activeConfig.TelemetryLayout
	prevCache := c.activeConfig.TelemetryCacheMode
	prevDynamic := c.activeConfig.DynamicBackground
	prevSceneRes := c.activeConfig.SceneResolution
	prevSceneQuality := c.activeConfig.SceneQuality
	c.activeConfig = cfg
	c.hasBuilt = true
	c.scriptBuilt = false
	c.script = ""
	c.scriptPlan = plan
	c.stage = stage
	c.newDocShimBuilt = false
	c.newDocShim = ""
	c.activeHostBuilt = false
	c.activeHostScript = ""
	c.swarmBuilt = false
	c.swarmScript = ""
	c.cachedCoreKey = coreKey
	c.cachedBaseCSS = baseCSS
	c.cachedBaseTpl = baseTemplate
	c.patchVersion = patchVersion
	c.sig = sig
	c.mu.Unlock()
	structuralChanged = !hadScript || prevPatch != patchVersion
	prefsChanged = hadScript && !structuralChanged && (prevTheme != themeID || prevLayout != telemetryLayout || prevCache != telemetryCacheMode || prevDynamic != dynamicBackground || prevSceneRes != sceneResolution || prevSceneQuality != sceneQuality)
	return structuralChanged, prefsChanged
}

func rawModsBool(userCfg map[string]any, key string) (bool, bool) {
	merged := map[string]any{}
	if feats, ok := userCfg["features"].(map[string]any); ok {
		for k, v := range feats {
			merged[k] = v
		}
	}
	if mods, ok := userCfg["modules"].(map[string]any); ok {
		for k, v := range mods {
			merged[k] = v
		}
	}
	b, ok := merged[key].(bool)
	return b, ok
}

func readText(path string) string {
	b, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return string(b)
}
