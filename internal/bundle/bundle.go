package bundle

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"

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
