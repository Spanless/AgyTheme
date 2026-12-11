package pane

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	agytheme "github.com/Spanless/AgyTheme"
	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/Spanless/AgyTheme/internal/installer"
	"github.com/Spanless/AgyTheme/internal/metrics"
	"github.com/Spanless/AgyTheme/internal/shared"
	"github.com/Spanless/AgyTheme/internal/updater"
)

type DoctorStatus struct {
	OK           bool   `json:"ok"`
	Summary      string `json:"summary"`
	CdpReachable bool   `json:"cdpReachable"`
}

const defaultMaxMetricsStreams = 2

type sseStream struct {
	cid   string
	evict chan struct{}
	once  sync.Once
}

func (s *sseStream) close() {
	s.once.Do(func() { close(s.evict) })
}

type API struct {
	RootDir         string
	Source          bundle.Source
	Updater         *updater.Updater
	OnConfigChanged func()
	Doctor           func() DoctorStatus
	OpenDir          func(dir string) error
	Platform         string
	CreateLauncherFn func(channel string) (string, error)
	FindLauncher     func(channel string) string
	RevealLauncherFn func(path string) error
	Metrics          func(cid string) (*metrics.Payload, bool)
	WatchCid        func(cid string)
	SetPaneWatched  func(cids []string)
	Subscribe       func() (<-chan string, func())
	MaxStreams      int

	cfgMu    sync.Mutex
	streamMu sync.Mutex
	streams  []*sseStream
}

var ErrInvalidSettings = errors.New("invalid settings patch")

type SettingsPatch struct {
	Enabled            *bool           `json:"enabled"`
	Theme              *string         `json:"theme"`
	TelemetryLayout    *string         `json:"telemetryLayout"`
	TelemetryCacheMode *string         `json:"telemetryCacheMode"`
	DynamicBackground  *bool           `json:"dynamicBackground"`
	SceneResolution    *string         `json:"sceneResolution"`
	SceneQuality       *string         `json:"sceneQuality"`
	AutoUpdate         *bool           `json:"autoUpdate"`
	AutoRelaunch       *bool           `json:"autoRelaunch"`
	Modules            map[string]bool `json:"modules"`
}

type SettingsView struct {
	Version           string                  `json:"version"`
	PrevVersion       string                  `json:"prevVersion,omitempty"`
	RollbackAvailable bool                    `json:"rollbackAvailable"`
	Platform          string                  `json:"platform"`
	LauncherPath      string                  `json:"launcherPath,omitempty"`
	Config            SettingsValues          `json:"config"`
	Themes            []bundle.ThemeManifest  `json:"themes"`
	ThemeErrors       []bundle.ThemeLoadError `json:"themeErrors,omitempty"`
	UserThemesDir     string                  `json:"userThemesDir,omitempty"`
	InstalledFeatures map[string]bool         `json:"installedFeatures"`
	Update            updater.Status          `json:"update"`
}

type SettingsValues struct {
	Enabled            bool            `json:"enabled"`
	Theme              string          `json:"theme"`
	Preset             string          `json:"preset,omitempty"`
	TelemetryLayout    string          `json:"telemetryLayout"`
	TelemetryCacheMode string          `json:"telemetryCacheMode"`
	DynamicBackground  bool            `json:"dynamicBackground"`
	SceneResolution    string          `json:"sceneResolution"`
	SceneQuality       string          `json:"sceneQuality"`
	AutoUpdate         bool            `json:"autoUpdate"`
	AutoRelaunch       bool            `json:"autoRelaunch"`
	Modules            map[string]bool `json:"modules"`
}

type ThemesView struct {
	Active      string                  `json:"active"`
	Themes      []bundle.ThemeManifest  `json:"themes"`
	ThemeErrors []bundle.ThemeLoadError `json:"themeErrors,omitempty"`
}

func (a *API) userCustomJSEnabled() bool {
	if strings.TrimSpace(a.RootDir) == "" {
		return true
	}
	raw := map[string]any{}
	if !shared.ReadJSONFile(filepath.Join(a.RootDir, "user", "config.json"), &raw) {
		return true
	}
	if mods, ok := raw["modules"].(map[string]any); ok {
		if v, exists := mods["customJs"]; exists {
			return bundle.Truthy(v)
		}
	}
	return true
}

// ThemeSource returns the effective bundle.Source including <RootDir>/user/themes overlay.
func (a *API) ThemeSource() bundle.Source {
	src := a.Source
	if src.FS == nil {
		src = bundle.EmbeddedSource()
	}
	if strings.TrimSpace(src.UserThemesDir) == "" && strings.TrimSpace(a.RootDir) != "" {
		src = src.WithUserThemes(filepath.Join(a.RootDir, "user", "themes"), !a.userCustomJSEnabled())
	} else if strings.TrimSpace(src.UserThemesDir) != "" && !a.userCustomJSEnabled() {
		src.DisableUserJS = true
	}
	return src
}

func (a *API) themeSource() bundle.Source {
	return a.ThemeSource()
}

func (a *API) ReadStudioPreviewCSS() string {
	return bundle.CompileStudioPreviewTokens(a.themeSource())
}

func (a *API) handle(w http.ResponseWriter, r *http.Request) bool {
	if !strings.HasPrefix(r.URL.Path, "/api/") {
		return false
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")

	switch r.URL.Path {
	case "/api/themes/css":
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", "GET")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return true
		}
		q := r.URL.Query()
		reqTheme := strings.TrimSpace(q.Get("theme"))
		scope := q.Get("scope")
		var css string
		if reqTheme == "" {
			s := a.ReadSettings()
			if s.Config.Preset != "" {
				w.Header().Set("X-AgyTheme-Preset", s.Config.Preset)
			}
			themeEnabled := s.Config.Modules["theme"] && s.InstalledFeatures["theme"]
			if themeEnabled {
				w.Header().Set("X-AgyTheme-Theme", s.Config.Theme)
				css = a.ReadThemeCSS(s.Config.Theme, scope)
			}
		} else {
			resolved := bundle.ResolveThemeIDFromManifests(reqTheme, a.themeSource().ThemeManifests())
			css = a.ReadThemeCSS(resolved, scope)
			w.Header().Set("X-AgyTheme-Theme", resolved)
		}
		w.Header().Set("Content-Type", "text/css; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, css)
		return true
	case "/api/metrics":
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", "GET")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return true
		}
		cid := strings.TrimSpace(r.URL.Query().Get("cid"))
		if cid != "" && a.WatchCid != nil {
			a.WatchCid(cid)
		}
		var payload *metrics.Payload
		var ready bool
		if cid != "" && a.Metrics != nil {
			payload, ready = a.Metrics(cid)
		}
		var raw []byte
		if payload != nil {
			if b, err := payload.RawPaneJSON(); err == nil {
				raw = b
			}
		}
		cidJSON, _ := json.Marshal(cid)
		buf := make([]byte, 0, 48+len(cidJSON)+len(raw))
		buf = append(buf, `{"cid":`...)
		buf = append(buf, cidJSON...)
		buf = append(buf, `,"ready":`...)
		buf = strconv.AppendBool(buf, ready)
		buf = append(buf, `,"payload":`...)
		if len(raw) > 0 {
			buf = append(buf, raw...)
		} else {
			buf = append(buf, "null"...)
		}
		buf = append(buf, "}\n"...)
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(buf)
		return true
	case "/api/metrics/stream":
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", "GET")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return true
		}
		a.handleMetricsStream(w, r)
		return true
	default:
		return false
	}
}

func (a *API) DoctorStatus() DoctorStatus {
	if a.Doctor != nil {
		return a.Doctor()
	}
	return DoctorStatus{OK: true, Summary: "运行正常", CdpReachable: true}
}

func (a *API) OpenUserDir() (string, error) {
	return a.OpenUserSubdir("")
}

func (a *API) OpenUserSubdir(sub string) (string, error) {
	dir := filepath.Join(a.RootDir, "user")
	switch strings.TrimSpace(sub) {
	case "themes":
		dir = filepath.Join(dir, "themes")
	}
	_ = os.MkdirAll(dir, 0o700)
	opener := a.OpenDir
	if opener == nil {
		opener = openFolderInOS
	}
	return dir, opener(dir)
}

func (a *API) platform() string {
	if strings.TrimSpace(a.Platform) != "" {
		return strings.TrimSpace(a.Platform)
	}
	return runtime.GOOS
}

func (a *API) findLauncher(channel string) string {
	if a.FindLauncher != nil {
		return a.FindLauncher(channel)
	}
	return installer.FindCdpLauncher(channel)
}

func (a *API) createLauncher(channel string) (string, error) {
	if a.CreateLauncherFn != nil {
		return a.CreateLauncherFn(channel)
	}
	installer.EnsureCdpLaunchers(channel, true)
	p := installer.FindCdpLauncher(channel)
	if p == "" {
		return "", errors.New("未检测到 Antigravity 安装位置，无法创建带参数快捷方式")
	}
	return p, nil
}

func (a *API) readConfigChannel() string {
	raw := map[string]any{}
	shared.ReadJSONFile(filepath.Join(a.RootDir, "user", "config.json"), &raw)
	if ch, ok := raw["channel"].(string); ok && strings.TrimSpace(ch) != "" {
		return strings.TrimSpace(ch)
	}
	return "auto"
}

func (a *API) CreateLauncher() (string, error) {
	return a.createLauncher(a.readConfigChannel())
}

func (a *API) RevealLauncher() (string, error) {
	path := a.findLauncher(a.readConfigChannel())
	if path == "" {
		return "", errors.New("尚未创建带参数快捷方式，请先点击「创建快捷方式」")
	}
	revealer := a.RevealLauncherFn
	if revealer == nil {
		revealer = revealPathInOS
	}
	return path, revealer(path)
}

func (a *API) ReadAutoUpdate() bool {
	raw := map[string]any{}
	if !shared.ReadJSONFile(filepath.Join(a.RootDir, "user", "config.json"), &raw) {
		return false
	}
	v, ok := raw["autoUpdate"]
	return ok && bundle.Truthy(v)
}

func (a *API) ReadThemes() ThemesView {
	raw := map[string]any{}
	shared.ReadJSONFile(filepath.Join(a.RootDir, "user", "config.json"), &raw)
	manifests, errs := a.themeSource().ThemeManifestsWithErrors()
	rawTheme, _ := raw["theme"].(string)
	return ThemesView{
		Active:      bundle.ResolveThemeIDFromManifests(rawTheme, manifests),
		Themes:      manifests,
		ThemeErrors: errs,
	}
}

func (a *API) ReadThemeCSS(requested, scope string) string {
	want := strings.TrimSpace(requested)
	if want == "" {
		raw := map[string]any{}
		shared.ReadJSONFile(filepath.Join(a.RootDir, "user", "config.json"), &raw)
		want, _ = raw["theme"].(string)
	}
	pack, found := a.themeSource().FindThemePack(want)
	if !found {
		return ""
	}
	switch strings.ToLower(strings.TrimSpace(scope)) {
	case "pane":
		return pack.PaneCSS()
	case "studio", "tokens":
		return pack.StudioCSS()
	default:
		return pack.HostCSS()
	}
}

func (a *API) ReadSettings() SettingsView {
	cfgPath := filepath.Join(a.RootDir, "user", "config.json")
	raw := map[string]any{}
	shared.ReadJSONFile(cfgPath, &raw)
	return a.buildSettingsView(func(k string) (any, bool) {
		v, ok := raw[k]
		return v, ok
	})
}

func (a *API) buildSettingsView(get func(string) (any, bool)) SettingsView {
	manifests, themeErrs := a.themeSource().ThemeManifestsWithErrors()
	var rawTheme string
	if v, ok := get("theme"); ok {
		rawTheme, _ = v.(string)
	}
	themeID := bundle.ResolveThemeIDFromManifests(rawTheme, manifests)

	var preset string
	if v, ok := get("preset"); ok {
		if s, ok := v.(string); ok {
			s = strings.TrimSpace(strings.ToLower(s))
			if s == "dark" || s == "light" {
				preset = s
			}
		}
	}

	layout := "compact"
	if v, ok := get("telemetryLayout"); ok {
		if s, ok := v.(string); ok && (s == "compact" || s == "detailed") {
			layout = s
		}
	}
	cacheMode := "session"
	if v, ok := get("telemetryCacheMode"); ok {
		if s, ok := v.(string); ok && (s == "session" || s == "step") {
			cacheMode = s
		}
	}
	dynamicBackground := true
	if v, ok := get("dynamicBackground"); ok {
		if b, ok := v.(bool); ok {
			dynamicBackground = b
		}
	}
	rawSceneRes := ""
	if v, ok := get("sceneResolution"); ok {
		rawSceneRes, _ = v.(string)
	}
	sceneResolution := bundle.ResolveSceneResolution(rawSceneRes)
	rawSceneQuality := ""
	if v, ok := get("sceneQuality"); ok {
		rawSceneQuality, _ = v.(string)
	}
	sceneQuality := bundle.ResolveSceneQuality(rawSceneQuality)
	enabled := true
	if v, ok := get("enabled"); ok {
		enabled = bundle.Truthy(v)
	}
	autoUpdate := false
	if v, ok := get("autoUpdate"); ok {
		autoUpdate = bundle.Truthy(v)
	}
	channel := "auto"
	if v, ok := get("channel"); ok {
		if s, ok := v.(string); ok && strings.TrimSpace(s) != "" {
			channel = strings.TrimSpace(s)
		}
	}

	mods := make(map[string]bool, len(bundle.ModuleKeys))
	for _, k := range bundle.ModuleKeys {
		mods[k] = true
	}
	rawModsMap := map[string]any{}
	if rawMods, ok := get("modules"); ok {
		switch m := rawMods.(type) {
		case map[string]any:
			rawModsMap = m
			for _, k := range bundle.ModuleKeys {
				if v, exists := m[k]; exists {
					mods[k] = bundle.Truthy(v)
				}
			}
		case *shared.OrderedMap:
			for _, k := range m.Keys() {
				if v, exists := m.Get(k); exists {
					rawModsMap[k] = v
				}
			}
			for _, k := range bundle.ModuleKeys {
				if v, exists := m.Get(k); exists {
					mods[k] = bundle.Truthy(v)
				}
			}
		}
	}

	plat := a.platform()
	rawAuto, hasAuto := get("autoRelaunch")
	rawLM := ""
	if v, ok := get("launchMode"); ok {
		rawLM, _ = v.(string)
	}
	autoRelaunch := bundle.ResolveAutoRelaunch(rawAuto, hasAuto, rawLM, rawModsMap)
	launcherPath := a.findLauncher(channel)

	features := map[string]bool{"theme": true, "i18n": true, "metrics": true, "fixes": true}
	var st bundle.InstallState
	if shared.ReadJSONFile(filepath.Join(a.RootDir, "state.json"), &st) && len(st.Features) > 0 {
		for _, k := range []string{"theme", "i18n", "metrics", "fixes"} {
			if v, ok := st.Features[k]; ok {
				features[k] = v
			}
		}
	}

	ver := agytheme.Version
	var prevVer string
	var rollbackAvail bool
	updStatus := updater.Status{Phase: "idle", CurrentVersion: ver}
	if a.Updater != nil {
		updStatus = a.Updater.Status()
		if updStatus.CurrentVersion != "" {
			ver = updStatus.CurrentVersion
		}
		prevVer = a.Updater.PrevVersion()
		rollbackAvail = a.Updater.RollbackAvailable()
	}

	userThemesDir := ""
	if strings.TrimSpace(a.RootDir) != "" {
		userThemesDir = filepath.Join(a.RootDir, "user", "themes")
	}
	return SettingsView{
		Version:           ver,
		PrevVersion:       prevVer,
		RollbackAvailable: rollbackAvail,
		Platform:          plat,
		LauncherPath:      launcherPath,
		Config: SettingsValues{
			Enabled:            enabled,
			Theme:              themeID,
			Preset:             preset,
			TelemetryLayout:    layout,
			TelemetryCacheMode: cacheMode,
			DynamicBackground:  dynamicBackground,
			SceneResolution:    sceneResolution,
			SceneQuality:       sceneQuality,
			AutoUpdate:         autoUpdate,
			AutoRelaunch:       autoRelaunch,
			Modules:            mods,
		},
		Themes:            manifests,
		ThemeErrors:       themeErrs,
		UserThemesDir:     userThemesDir,
		InstalledFeatures: features,
		Update:            updStatus,
	}
}

type settingsValidationError struct{ msg string }

func (e settingsValidationError) Error() string { return e.msg }
func (e settingsValidationError) Unwrap() error { return ErrInvalidSettings }

func (a *API) SaveSettings(patch SettingsPatch) (SettingsView, error) {
	if patch.Theme != nil {
		want := strings.TrimSpace(*patch.Theme)
		found := false
		for _, m := range a.themeSource().ThemeManifests() {
			if m.ID == want {
				found = true
				break
			}
		}
		if !found {
			return SettingsView{}, settingsValidationError{"无效的 theme 值"}
		}
		*patch.Theme = want
	}
	if patch.TelemetryLayout != nil && *patch.TelemetryLayout != "compact" && *patch.TelemetryLayout != "detailed" {
		return SettingsView{}, settingsValidationError{"无效的 telemetryLayout 值"}
	}
	if patch.TelemetryCacheMode != nil && *patch.TelemetryCacheMode != "session" && *patch.TelemetryCacheMode != "step" {
		return SettingsView{}, settingsValidationError{"无效的 telemetryCacheMode 值"}
	}
	if patch.SceneResolution != nil {
		norm, ok := bundle.NormalizeSceneResolution(*patch.SceneResolution)
		if !ok {
			return SettingsView{}, settingsValidationError{"无效的 sceneResolution 值"}
		}
		*patch.SceneResolution = norm
	}
	if patch.SceneQuality != nil {
		norm, ok := bundle.NormalizeSceneQuality(*patch.SceneQuality)
		if !ok {
			return SettingsView{}, settingsValidationError{"无效的 sceneQuality 值"}
		}
		*patch.SceneQuality = norm
	}

	cfgPath := filepath.Join(a.RootDir, "user", "config.json")
	if err := os.MkdirAll(filepath.Dir(cfgPath), 0o700); err != nil {
		return SettingsView{}, err
	}

	a.cfgMu.Lock()
	doc := shared.NewOrderedMap()
	if raw, err := os.ReadFile(cfgPath); err == nil {
		_ = json.Unmarshal([]byte(shared.StripUtf8Bom(string(raw))), doc)
	}
	if patch.Theme != nil {
		doc.Set("theme", *patch.Theme)
	}
	if patch.TelemetryLayout != nil {
		doc.Set("telemetryLayout", *patch.TelemetryLayout)
	}
	if patch.TelemetryCacheMode != nil {
		doc.Set("telemetryCacheMode", *patch.TelemetryCacheMode)
	}
	if patch.DynamicBackground != nil {
		doc.Set("dynamicBackground", *patch.DynamicBackground)
	}
	if patch.SceneResolution != nil {
		doc.Set("sceneResolution", *patch.SceneResolution)
	}
	if patch.SceneQuality != nil {
		doc.Set("sceneQuality", *patch.SceneQuality)
	}
	if patch.AutoUpdate != nil {
		doc.Set("autoUpdate", *patch.AutoUpdate)
	}
	if patch.Enabled != nil {
		doc.Set("enabled", *patch.Enabled)
	}
	if patch.AutoRelaunch != nil {
		doc.Set("autoRelaunch", *patch.AutoRelaunch)
		doc.Delete("launchMode")
		if existing, ok := doc.Get("modules"); ok {
			mods := shared.NewOrderedMap()
			if rawMods, err := json.Marshal(existing); err == nil && json.Unmarshal(rawMods, mods) == nil {
				if _, hasLegacy := mods.Get("cdpAutoRelaunch"); hasLegacy {
					mods.Delete("cdpAutoRelaunch")
					doc.Set("modules", mods)
				}
			}
		}
	}
	if len(patch.Modules) > 0 {
		mods := shared.NewOrderedMap()
		if existing, ok := doc.Get("modules"); ok {
			if rawMods, err := json.Marshal(existing); err == nil {
				_ = json.Unmarshal(rawMods, mods)
			}
		}
		for _, k := range bundle.ModuleKeys {
			if v, ok := patch.Modules[k]; ok {
				mods.Set(k, v)
			}
		}
		doc.Set("modules", mods)
	}

	err := installer.WriteFileAtomic(cfgPath, shared.MarshalPretty(doc, "  "), 0o600)
	a.cfgMu.Unlock()
	if err != nil {
		return SettingsView{}, err
	}
	if a.OnConfigChanged != nil {
		a.OnConfigChanged()
	}
	if patch.AutoUpdate != nil && *patch.AutoUpdate && a.Updater != nil {
		a.Updater.MaybeAutoApplyCached()
	}
	return a.buildSettingsView(doc.Get), nil
}

func (a *API) activeStreamCidsLocked() []string {
	if len(a.streams) == 0 {
		return nil
	}
	out := make([]string, 0, len(a.streams))
	for _, s := range a.streams {
		if s.cid == "" {
			continue
		}
		dup := false
		for _, existing := range out {
			if existing == s.cid {
				dup = true
				break
			}
		}
		if !dup {
			out = append(out, s.cid)
		}
	}
	return out
}

func (a *API) registerStream(cid string) (*sseStream, func()) {
	limit := a.MaxStreams
	if limit <= 0 {
		limit = defaultMaxMetricsStreams
	}
	cur := &sseStream{cid: cid, evict: make(chan struct{})}
	a.streamMu.Lock()
	a.streams = append(a.streams, cur)
	var evicted []*sseStream
	for len(a.streams) > limit {
		evicted = append(evicted, a.streams[0])
		a.streams = a.streams[1:]
	}
	activeCids := a.activeStreamCidsLocked()
	a.streamMu.Unlock()
	for _, old := range evicted {
		old.close()
	}
	if a.SetPaneWatched != nil {
		a.SetPaneWatched(activeCids)
	} else if cid != "" && a.WatchCid != nil {
		a.WatchCid(cid)
	}
	release := func() {
		a.streamMu.Lock()
		for i, s := range a.streams {
			if s == cur {
				a.streams = append(a.streams[:i], a.streams[i+1:]...)
				break
			}
		}
		remaining := a.activeStreamCidsLocked()
		a.streamMu.Unlock()
		if a.SetPaneWatched != nil {
			a.SetPaneWatched(remaining)
		}
	}
	return cur, release
}

func (a *API) handleMetricsStream(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	cid := strings.TrimSpace(r.URL.Query().Get("cid"))
	if cid == "" {
		http.Error(w, "missing cid", http.StatusBadRequest)
		return
	}
	// Cap concurrent SSE streams so hidden iframes cannot exhaust Chromium's 6-connection HTTP/1.1 pool.
	cur, releaseStream := a.registerStream(cid)
	defer releaseStream()

	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Connection", "keep-alive")
	w.WriteHeader(http.StatusOK)

	var ch <-chan string
	var unsub func()
	if a.Subscribe != nil {
		ch, unsub = a.Subscribe()
		defer unsub()
	}

	lastSig := ""
	push := func(force bool) bool {
		if cid == "" || a.Metrics == nil {
			return true
		}
		p, ready := a.Metrics(cid)
		if !ready || p == nil {
			return true
		}
		if !force && p.Sig != "" && p.Sig == lastSig {
			return true
		}
		lastSig = p.Sig
		raw, err := p.RawPaneJSON()
		if err != nil {
			return true
		}
		if _, err := io.WriteString(w, "event: metrics\ndata: "); err != nil {
			return false
		}
		if _, err := w.Write(raw); err != nil {
			return false
		}
		if _, err := io.WriteString(w, "\n\n"); err != nil {
			return false
		}
		flusher.Flush()
		return true
	}

	if !push(true) {
		return
	}
	if _, err := io.WriteString(w, "event: ping\ndata: 1\n\n"); err != nil {
		return
	}
	flusher.Flush()

	pingTicker := time.NewTicker(30 * time.Second)
	defer pingTicker.Stop()

	for {
		select {
		case <-r.Context().Done():
			return
		case <-cur.evict:
			_, _ = io.WriteString(w, "event: replaced\ndata: 1\n\n")
			flusher.Flush()
			return
		case changedCid := <-ch:
			if changedCid == cid || changedCid == "*" {
				if !push(false) {
					return
				}
			}
		case <-pingTicker.C:
			if _, err := io.WriteString(w, "event: ping\ndata: 1\n\n"); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}

func openFolderInOS(dir string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", dir)
	case "windows":
		cmd = exec.Command("explorer", dir)
	default:
		cmd = exec.Command("xdg-open", dir)
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}
