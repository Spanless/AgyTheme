package pane

import (
	"context"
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
	OK              bool   `json:"ok"`
	Summary         string `json:"summary"`
	CdpReachable    bool   `json:"cdpReachable"`
	PendingRelaunch bool   `json:"pendingRelaunch,omitempty"`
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
	PluginDir       string
	Source          bundle.Source
	StudioPage      *bundle.StudioPage
	Updater         *updater.Updater
	OnConfigChanged func()
	Doctor          func() DoctorStatus
	Relaunch        func(force bool) (busy bool, err error)
	OpenDir         func(dir string) error
	Metrics         func(cid string) (*metrics.Payload, bool)
	WatchCid        func(cid string)
	SetPaneWatched  func(cids []string)
	Subscribe       func() (<-chan string, func())
	MaxStreams      int

	cfgMu    sync.Mutex
	streamMu sync.Mutex
	streams  []*sseStream
}

type settingsPatch struct {
	Theme              *string         `json:"theme"`
	TelemetryLayout    *string         `json:"telemetryLayout"`
	TelemetryCacheMode *string         `json:"telemetryCacheMode"`
	DynamicBackground  *bool           `json:"dynamicBackground"`
	AutoUpdate         *bool           `json:"autoUpdate"`
	Modules            map[string]bool `json:"modules"`
}

type settingsView struct {
	Version           string                 `json:"version"`
	PrevVersion       string                 `json:"prevVersion,omitempty"`
	RollbackAvailable bool                   `json:"rollbackAvailable"`
	Config            settingsValues         `json:"config"`
	Themes            []bundle.ThemeManifest `json:"themes"`
	InstalledFeatures map[string]bool        `json:"installedFeatures"`
	Update            updater.Status         `json:"update"`
}

type settingsValues struct {
	Theme              string          `json:"theme"`
	TelemetryLayout    string          `json:"telemetryLayout"`
	TelemetryCacheMode string          `json:"telemetryCacheMode"`
	DynamicBackground  bool            `json:"dynamicBackground"`
	AutoUpdate         bool            `json:"autoUpdate"`
	Modules            map[string]bool `json:"modules"`
}

type themesView struct {
	Active string                 `json:"active"`
	Themes []bundle.ThemeManifest `json:"themes"`
}

func (a *API) themeSource() bundle.Source {
	if a.Source.FS != nil {
		return a.Source
	}
	return bundle.EmbeddedSource()
}

func (a *API) handle(w http.ResponseWriter, r *http.Request) bool {
	if !strings.HasPrefix(r.URL.Path, "/api/") {
		return false
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")

	switch r.URL.Path {
	case "/api/settings":
		switch r.Method {
		case http.MethodGet:
			writeJSON(w, http.StatusOK, a.readSettings())
		case http.MethodPost:
			a.handleSaveSettings(w, r)
		default:
			w.Header().Set("Allow", "GET, POST")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		}
		return true
	case "/api/themes":
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", "GET")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return true
		}
		writeJSON(w, http.StatusOK, a.readThemes())
		return true
	case "/api/themes/css":
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", "GET")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return true
		}
		q := r.URL.Query()
		css := a.readThemeCSS(q.Get("theme"), q.Get("scope"))
		w.Header().Set("Content-Type", "text/css; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, css)
		return true
	case "/api/update/check":
		if r.Method != http.MethodPost {
			w.Header().Set("Allow", "POST")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return true
		}
		if a.Updater == nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "更新服务未启用"})
			return true
		}
		ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
		defer cancel()
		a.Updater.CheckAndAutoApply(ctx, a.readAutoUpdate())
		writeJSON(w, http.StatusOK, a.Updater.Status())
		return true
	case "/api/update/apply":
		if r.Method != http.MethodPost {
			w.Header().Set("Allow", "POST")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return true
		}
		if a.Updater == nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "更新服务未启用"})
			return true
		}
		writeJSON(w, http.StatusOK, a.Updater.StartApply())
		return true
	case "/api/update/status":
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", "GET")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return true
		}
		if a.Updater == nil {
			writeJSON(w, http.StatusOK, updater.Status{Phase: "idle", CurrentVersion: agytheme.Version})
			return true
		}
		writeJSON(w, http.StatusOK, a.Updater.Status())
		return true
	case "/api/rollback":
		if r.Method != http.MethodPost {
			w.Header().Set("Allow", "POST")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return true
		}
		if a.Updater == nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "更新服务未启用"})
			return true
		}
		res, err := a.Updater.Rollback()
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return true
		}
		writeJSON(w, http.StatusOK, res)
		return true
	case "/api/doctor":
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", "GET")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return true
		}
		st := DoctorStatus{OK: true, Summary: "运行正常"}
		if a.Doctor != nil {
			st = a.Doctor()
		}
		writeJSON(w, http.StatusOK, st)
		return true
	case "/api/relaunch":
		if r.Method != http.MethodPost {
			w.Header().Set("Allow", "POST")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return true
		}
		if a.Relaunch == nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "重启服务未启用"})
			return true
		}
		var req struct {
			Force bool `json:"force"`
		}
		if r.Body != nil {
			err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&req)
			if err != nil && !errors.Is(err, io.EOF) {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请求格式无效"})
				return true
			}
		}
		busy, err := a.Relaunch(req.Force)
		if busy {
			msg := "检测到有对话正在运行，再次点击可强制重启"
			if err != nil {
				msg = err.Error()
			}
			writeJSON(w, http.StatusConflict, map[string]any{"ok": false, "busy": true, "error": msg})
			return true
		}
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
			return true
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "relaunching": true})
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
	case "/api/open-dir":
		if r.Method != http.MethodPost {
			w.Header().Set("Allow", "POST")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return true
		}
		userDir := filepath.Join(a.RootDir, "user")
		_ = os.MkdirAll(userDir, 0o755)
		opener := a.OpenDir
		if opener == nil {
			opener = openFolderInOS
		}
		if err := opener(userDir); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return true
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "path": userDir})
		return true
	default:
		return false
	}
}

func (a *API) readAutoUpdate() bool {
	raw := map[string]any{}
	if !shared.ReadJSONFile(filepath.Join(a.RootDir, "user", "config.json"), &raw) {
		return false
	}
	v, ok := raw["autoUpdate"]
	return ok && bundle.Truthy(v)
}

func (a *API) readThemes() themesView {
	raw := map[string]any{}
	shared.ReadJSONFile(filepath.Join(a.RootDir, "user", "config.json"), &raw)
	manifests := a.themeSource().ThemeManifests()
	rawTheme, _ := raw["theme"].(string)
	return themesView{
		Active: bundle.ResolveThemeIDFromManifests(rawTheme, manifests),
		Themes: manifests,
	}
}

func (a *API) readThemeCSS(requested, scope string) string {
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
		return pack.TokenCSS()
	default:
		return pack.HostCSS()
	}
}

func (a *API) readSettings() settingsView {
	cfgPath := filepath.Join(a.RootDir, "user", "config.json")
	raw := map[string]any{}
	shared.ReadJSONFile(cfgPath, &raw)
	return a.buildSettingsView(func(k string) (any, bool) {
		v, ok := raw[k]
		return v, ok
	})
}

func (a *API) buildSettingsView(get func(string) (any, bool)) settingsView {
	manifests := a.themeSource().ThemeManifests()
	var rawTheme string
	if v, ok := get("theme"); ok {
		rawTheme, _ = v.(string)
	}
	themeID := bundle.ResolveThemeIDFromManifests(rawTheme, manifests)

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
	autoUpdate := false
	if v, ok := get("autoUpdate"); ok {
		autoUpdate = bundle.Truthy(v)
	}

	mods := make(map[string]bool, len(bundle.ModuleKeys))
	for _, k := range bundle.ModuleKeys {
		mods[k] = true
	}
	if rawMods, ok := get("modules"); ok {
		switch m := rawMods.(type) {
		case map[string]any:
			for _, k := range bundle.ModuleKeys {
				if v, exists := m[k]; exists {
					mods[k] = bundle.Truthy(v)
				}
			}
		case *shared.OrderedMap:
			for _, k := range bundle.ModuleKeys {
				if v, exists := m.Get(k); exists {
					mods[k] = bundle.Truthy(v)
				}
			}
		}
	}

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

	return settingsView{
		Version:           ver,
		PrevVersion:       prevVer,
		RollbackAvailable: rollbackAvail,
		Config: settingsValues{
			Theme:              themeID,
			TelemetryLayout:    layout,
			TelemetryCacheMode: cacheMode,
			DynamicBackground:  dynamicBackground,
			AutoUpdate:         autoUpdate,
			Modules:            mods,
		},
		Themes:            manifests,
		InstalledFeatures: features,
		Update:            updStatus,
	}
}

func (a *API) handleSaveSettings(w http.ResponseWriter, r *http.Request) {
	var patch settingsPatch
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32*1024)).Decode(&patch); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的请求格式"})
		return
	}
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
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的 theme 值"})
			return
		}
		*patch.Theme = want
	}
	if patch.TelemetryLayout != nil && *patch.TelemetryLayout != "compact" && *patch.TelemetryLayout != "detailed" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的 telemetryLayout 值"})
		return
	}
	if patch.TelemetryCacheMode != nil && *patch.TelemetryCacheMode != "session" && *patch.TelemetryCacheMode != "step" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的 telemetryCacheMode 值"})
		return
	}

	cfgPath := filepath.Join(a.RootDir, "user", "config.json")
	if err := os.MkdirAll(filepath.Dir(cfgPath), 0o700); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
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
	if patch.AutoUpdate != nil {
		doc.Set("autoUpdate", *patch.AutoUpdate)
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
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if a.OnConfigChanged != nil {
		a.OnConfigChanged()
	}
	if patch.AutoUpdate != nil && *patch.AutoUpdate && a.Updater != nil {
		a.Updater.MaybeAutoApplyCached()
	}
	writeJSON(w, http.StatusOK, a.buildSettingsView(doc.Get))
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

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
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
