package mcp

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"sync"
	"time"

	agytheme "github.com/Spanless/AgyTheme"
	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/Spanless/AgyTheme/internal/installer"
	"github.com/Spanless/AgyTheme/internal/pane"
	"github.com/Spanless/AgyTheme/internal/shared"
	"github.com/Spanless/AgyTheme/internal/updater"
)

const (
	StudioResourceURI      = "ui://agytheme/studio.html"
	StudioResourceMIME     = "text/html;profile=mcp-app"
	DefaultProtocolVersion = "2025-11-21"
	maxConcurrentToolCalls = 8
	defaultRefreshDelay    = 250 * time.Millisecond
)

type Server struct {
	API          *pane.API
	StudioPage   *bundle.StudioPage
	Version      string
	OnRefreshMCP func()
	RefreshDelay time.Duration

	refreshMu      sync.Mutex
	refreshTimer   *time.Timer
	lastRefreshVer string
}

func NewServer(api *pane.API, studio *bundle.StudioPage) *Server {
	return &Server{
		API:        api,
		StudioPage: studio,
		Version:    agytheme.Version,
	}
}

func (s *Server) version() string {
	if strings.TrimSpace(s.Version) != "" {
		return s.Version
	}
	return agytheme.Version
}

func (s *Server) studioPage() *bundle.StudioPage {
	if s.StudioPage != nil {
		return s.StudioPage
	}
	if s.API != nil && s.API.Source.FS != nil {
		return bundle.NewStudioPage(s.API.Source)
	}
	return bundle.NewStudioPage(bundle.EmbeddedSource())
}

func (s *Server) scheduleRefreshMCP(ver string) {
	delay := s.RefreshDelay
	if delay <= 0 {
		delay = defaultRefreshDelay
	}
	s.refreshMu.Lock()
	if ver != "" {
		s.lastRefreshVer = ver
	}
	if s.refreshTimer != nil {
		s.refreshTimer.Stop()
	}
	s.refreshTimer = time.AfterFunc(delay, func() {
		if s.OnRefreshMCP != nil {
			s.OnRefreshMCP()
			return
		}
		_ = installer.RefreshMCPServer()
	})
	s.refreshMu.Unlock()
}

func (s *Server) afterUpdateStatus(st updater.Status) func() {
	if st.Phase != "done" {
		return nil
	}
	ver := strings.TrimSpace(st.CurrentVersion)
	if ver == "" || ver == s.version() {
		return nil
	}
	s.refreshMu.Lock()
	already := s.lastRefreshVer == ver
	if !already {
		s.lastRefreshVer = ver
	}
	s.refreshMu.Unlock()
	if already {
		return nil
	}
	return func() { s.scheduleRefreshMCP(ver) }
}

type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type textContent struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

type callToolResult struct {
	Content           []textContent `json:"content"`
	StructuredContent any           `json:"structuredContent,omitempty"`
	IsError           bool          `json:"isError,omitempty"`
}

type studioSettingsResult struct {
	Cursor string `json:"cursor,omitempty"`
	pane.SettingsView
	ThemeCSS   string `json:"themeCss,omitempty"`
	PreviewCSS string `json:"previewCss,omitempty"`
}

// ServeStdio serves newline-delimited JSON-RPC 2.0 MCP requests on r/w until EOF.
// Lifecycle and metadata methods stay serialized; tools/call runs in bounded goroutines
// so slow network tools (e.g. studio_update_check) never block concurrent RPCs.
func ServeStdio(r io.Reader, w io.Writer, srv *Server) error {
	if srv == nil {
		return errors.New("mcp server is nil")
	}
	br := bufio.NewReaderSize(r, 64*1024)
	var writeMu sync.Mutex
	var writeErrMu sync.Mutex
	var writeErr error
	recordWriteErr := func(err error) {
		if err == nil {
			return
		}
		writeErrMu.Lock()
		if writeErr == nil {
			writeErr = err
		}
		writeErrMu.Unlock()
	}
	getWriteErr := func() error {
		writeErrMu.Lock()
		defer writeErrMu.Unlock()
		return writeErr
	}
	writeResp := func(resp rpcResponse) error {
		b, err := shared.MarshalNoEscape(resp)
		if err != nil {
			return err
		}
		writeMu.Lock()
		defer writeMu.Unlock()
		if _, err := w.Write(append(b, '\n')); err != nil {
			return err
		}
		return nil
	}

	sem := make(chan struct{}, maxConcurrentToolCalls)
	var wg sync.WaitGroup

	for {
		line, err := br.ReadBytes('\n')
		if len(line) > 0 {
			trimmed := bytes.TrimSpace(line)
			if len(trimmed) > 0 {
				var req rpcRequest
				if uerr := json.Unmarshal(trimmed, &req); uerr != nil {
					resp := rpcResponse{
						JSONRPC: "2.0",
						ID:      json.RawMessage("null"),
						Error:   &rpcError{Code: -32700, Message: "Parse error: " + uerr.Error()},
					}
					if werr := writeResp(resp); werr != nil {
						recordWriteErr(werr)
						wg.Wait()
						return getWriteErr()
					}
				} else {
					id := append(json.RawMessage(nil), bytes.TrimSpace(req.ID)...)
					isNotification := len(id) == 0
					if req.Method == "tools/call" && !isNotification {
						sem <- struct{}{}
						wg.Add(1)
						go func(params json.RawMessage, reqID json.RawMessage) {
							defer func() {
								<-sem
								wg.Done()
							}()
							res, rpcErr, afterWrite := srv.handleToolsCall(params)
							resp := rpcResponse{JSONRPC: "2.0", ID: reqID, Result: res, Error: rpcErr}
							if werr := writeResp(resp); werr != nil {
								recordWriteErr(werr)
								return
							}
							if afterWrite != nil {
								afterWrite()
							}
						}(append(json.RawMessage(nil), req.Params...), id)
					} else if resp, send := srv.handleControlRequest(req, id, isNotification); send {
						if werr := writeResp(resp); werr != nil {
							recordWriteErr(werr)
							wg.Wait()
							return getWriteErr()
						}
					}
				}
			}
		}
		if werr := getWriteErr(); werr != nil {
			wg.Wait()
			return werr
		}
		if err != nil {
			wg.Wait()
			if errors.Is(err, io.EOF) {
				return getWriteErr()
			}
			return err
		}
	}
}

func (s *Server) handleControlRequest(req rpcRequest, id json.RawMessage, isNotification bool) (rpcResponse, bool) {
	switch req.Method {
	case "notifications/initialized", "notifications/cancelled", "notifications/roots/list_changed":
		return rpcResponse{}, false
	case "initialize":
		if isNotification {
			return rpcResponse{}, false
		}
		return rpcResponse{JSONRPC: "2.0", ID: id, Result: s.handleInitialize(req.Params)}, true
	case "ping":
		if isNotification {
			return rpcResponse{}, false
		}
		return rpcResponse{JSONRPC: "2.0", ID: id, Result: map[string]any{}}, true
	case "resources/list":
		if isNotification {
			return rpcResponse{}, false
		}
		return rpcResponse{JSONRPC: "2.0", ID: id, Result: s.handleResourcesList()}, true
	case "resources/read":
		if isNotification {
			return rpcResponse{}, false
		}
		res, rpcErr := s.handleResourcesRead(req.Params)
		return rpcResponse{JSONRPC: "2.0", ID: id, Result: res, Error: rpcErr}, true
	case "tools/list":
		if isNotification {
			return rpcResponse{}, false
		}
		return rpcResponse{JSONRPC: "2.0", ID: id, Result: s.handleToolsList()}, true
	case "tools/call":
		return rpcResponse{}, false
	default:
		if isNotification {
			return rpcResponse{}, false
		}
		return rpcResponse{
			JSONRPC: "2.0",
			ID:      id,
			Error:   &rpcError{Code: -32601, Message: "Method not found: " + req.Method},
		}, true
	}
}

func (s *Server) handleInitialize(params json.RawMessage) map[string]any {
	var p struct {
		ProtocolVersion string `json:"protocolVersion"`
	}
	_ = json.Unmarshal(params, &p)
	ver := strings.TrimSpace(p.ProtocolVersion)
	if ver == "" {
		ver = DefaultProtocolVersion
	}
	return map[string]any{
		"protocolVersion": ver,
		"capabilities": map[string]any{
			"tools":     map[string]any{},
			"resources": map[string]any{},
		},
		"serverInfo": map[string]any{
			"name":    installer.PluginName,
			"version": s.version(),
		},
	}
}

func (s *Server) handleResourcesList() map[string]any {
	return map[string]any{
		"resources": []map[string]any{
			{
				"uri":         StudioResourceURI,
				"name":        "AgyTheme Studio",
				"description": "AgyTheme theme exhibition catalogue, module settings, diagnostics, and updater UI.",
				"mimeType":    StudioResourceMIME,
				"_meta": map[string]any{
					"ui": map[string]any{"prefersBorder": false},
				},
			},
		},
	}
}

func (s *Server) studioHTMLWithBoot() string {
	if s.API == nil {
		return string(s.studioPage().MCPBytes())
	}
	snap := s.API.ReadStudioSnapshot()
	base := string(s.studioPage().MCPBytesWithSnapshot(snap.Source, snap.Packs, snap.PreviewCSS))
	// Preview tokens are already embedded once inside <style id="ag-studio-preview-tokens">;
	// omit previewCss from boot payload to avoid duplicate parsing/stale override layers.
	boot := map[string]any{
		"settings": studioSettingsResult{SettingsView: snap.Settings, Cursor: snap.Cursor},
		"themeCss": snap.ThemeCSS,
	}
	// Standard json.Marshal escapes <, >, & and line separators so inline script injection stays safe.
	raw, err := json.Marshal(boot)
	if err != nil {
		return base
	}
	const marker = "<script>\n(function () {\n"
	idx := strings.Index(base, marker)
	if idx < 0 {
		return base
	}
	inject := "window.__AG_STUDIO_BOOT__=" + string(raw) + ";\n"
	return base[:idx+len(marker)] + inject + base[idx+len(marker):]
}

func (s *Server) handleResourcesRead(params json.RawMessage) (any, *rpcError) {
	var p struct {
		URI string `json:"uri"`
	}
	if err := json.Unmarshal(params, &p); err != nil {
		return nil, &rpcError{Code: -32602, Message: "Invalid params: " + err.Error()}
	}
	if p.URI != StudioResourceURI {
		return nil, &rpcError{Code: -32002, Message: "Resource not found: " + p.URI}
	}
	html := s.studioHTMLWithBoot()
	return map[string]any{
		"contents": []map[string]any{
			{
				"uri":      StudioResourceURI,
				"mimeType": StudioResourceMIME,
				"text":     html,
				"_meta": map[string]any{
					"ui": map[string]any{"prefersBorder": false},
				},
			},
		},
	}, nil
}

func (s *Server) handleToolsList() map[string]any {
	appOnlyMeta := map[string]any{
		"ui": map[string]any{"visibility": []string{"app"}},
	}
	emptySchema := map[string]any{"type": "object", "properties": map[string]any{}}

	tools := []map[string]any{
		{
			"name":        "open_studio",
			"title":       "AgyTheme",
			"description": "Open AgyTheme Studio to browse and switch themes, configure modules, inspect diagnostics, and manage updates.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"tab": map[string]any{
						"type":        "string",
						"enum":        []string{"gallery", "stats", "settings", "changelog"},
						"description": "Optional initial tab to open.",
					},
				},
			},
			"_meta": map[string]any{
				"ui":             map[string]any{"resourceUri": StudioResourceURI},
				"ui/resourceUri": StudioResourceURI,
				"com.google.antigravity/ui": map[string]any{
					"entrypoints": []map[string]string{
						{"type": "global", "title": "AgyTheme"},
					},
				},
			},
		},
		{
			"name":        "studio_get_settings",
			"description": "Read current AgyTheme Studio settings, installed features, themes, updater status, and active theme CSS.",
			"inputSchema": emptySchema,
			"_meta":       appOnlyMeta,
		},
		{
			"name":        "studio_save_settings",
			"description": "Persist a settings patch to user/config.json and return updated Studio settings and active theme CSS.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"enabled":            map[string]any{"type": "boolean"},
					"theme":              map[string]any{"type": "string"},
					"telemetryLayout":    map[string]any{"type": "string", "enum": []string{"compact", "detailed"}},
					"telemetryCacheMode": map[string]any{"type": "string", "enum": []string{"session", "step"}},
					"dynamicBackground":  map[string]any{"type": "boolean"},
					"sceneResolution":    map[string]any{"type": "string", "enum": []string{"low", "medium", "high", "native"}},
					"sceneQuality":       map[string]any{"type": "string", "enum": []string{"low", "medium", "high", "ultra"}},
					"themeSettings": map[string]any{
						"type": "object",
						"additionalProperties": map[string]any{
							"anyOf": []map[string]any{
								{"type": "null"},
								{
									"type": "object",
									"properties": map[string]any{
										"dynamic":     map[string]any{"type": "boolean"},
										"interactive": map[string]any{"type": "boolean"},
										"style":       map[string]any{"type": "string", "enum": []string{"off", "soft", "scenic", "immersive"}},
										"chrome":      map[string]any{"type": "integer", "minimum": 20, "maximum": 98},
										"chromeBlur":  map[string]any{"type": "integer", "minimum": 0, "maximum": 24},
										"chatCore":    map[string]any{"type": "integer", "minimum": 80, "maximum": 100},
										"chatEdge":    map[string]any{"type": "integer", "minimum": 20, "maximum": 98},
										"chatFeather": map[string]any{"type": "integer", "minimum": 0, "maximum": 100},
										"ambientBlur": map[string]any{"type": "integer", "minimum": 0, "maximum": 40},
										"edgeReveal":  map[string]any{"type": "integer", "minimum": 0, "maximum": 100},
										"sidePanel":   map[string]any{"type": "integer", "minimum": 65, "maximum": 100},
										"cleanChat":   map[string]any{"type": "boolean"},
									},
								},
							},
						},
					},
					"autoUpdate":   map[string]any{"type": "boolean"},
					"autoRelaunch": map[string]any{"type": "boolean"},
					"modules":      map[string]any{"type": "object", "additionalProperties": map[string]any{"type": "boolean"}},
				},
			},
			"_meta": appOnlyMeta,
		},
		{
			"name":        "studio_sync_themes",
			"description": "Check the theme catalog and return changed scene factories to Studio.",
			"inputSchema": map[string]any{"type": "object", "properties": map[string]any{
				"cursor": map[string]any{"type": "string"},
				"known":  map[string]any{"type": "object", "additionalProperties": map[string]any{"type": "string"}},
			}, "additionalProperties": false},
			"_meta": appOnlyMeta,
		},
		{
			"name":        "studio_get_theme_css",
			"description": "Return compiled Studio token CSS for the requested or active theme.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"theme": map[string]any{"type": "string"},
				},
			},
			"_meta": appOnlyMeta,
		},
		{
			"name":        "studio_doctor",
			"description": "Inspect live Antigravity CDP reachability.",
			"inputSchema": emptySchema,
			"_meta":       appOnlyMeta,
		},
		{
			"name":        "studio_update_check",
			"description": "Check GitHub releases for an AgyTheme update.",
			"inputSchema": emptySchema,
			"_meta":       appOnlyMeta,
		},
		{
			"name":        "studio_update_apply",
			"description": "Start downloading and installing an available AgyTheme update.",
			"inputSchema": emptySchema,
			"_meta":       appOnlyMeta,
		},
		{
			"name":        "studio_update_status",
			"description": "Read current AgyTheme update progress and status.",
			"inputSchema": emptySchema,
			"_meta":       appOnlyMeta,
		},
		{
			"name":        "studio_releases",
			"description": "List AgyTheme release history and bilingual release notes merged across GitHub Releases and embedded CHANGELOG.md.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"force": map[string]any{"type": "boolean"},
				},
			},
			"_meta": appOnlyMeta,
		},
		{
			"name":        "studio_rollback",
			"description": "Restore the previous AgyTheme binary backup and refresh plugin metadata.",
			"inputSchema": emptySchema,
			"_meta":       appOnlyMeta,
		},
		{
			"name":        "studio_open_dir",
			"description": "Open the AgyTheme user configuration directory (or user/themes) in the OS file explorer.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"subdir": map[string]any{
						"type":        "string",
						"enum":        []string{"", "themes"},
						"description": "Optional subdirectory under user/ (e.g. 'themes').",
					},
				},
			},
			"_meta": appOnlyMeta,
		},
		{
			"name":        "studio_create_launcher",
			"description": "Create or refresh the dedicated AgyTheme launcher shortcut with --remote-debugging-port=0 without modifying original shortcuts.",
			"inputSchema": emptySchema,
			"_meta":       appOnlyMeta,
		},
		{
			"name":        "studio_reveal_launcher",
			"description": "Reveal the generated AgyTheme dedicated launcher shortcut in the OS file manager.",
			"inputSchema": emptySchema,
			"_meta":       appOnlyMeta,
		},
		{
			"name":        "studio_store_catalog",
			"description": "Fetch the downloadable extension theme catalog from GitHub Releases (with local cache and offline fallback).",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"force": map[string]any{"type": "boolean"},
				},
			},
			"_meta": appOnlyMeta,
		},
		{
			"name":        "studio_store_install",
			"description": "Download, SHA-256 verify, validate, and install an extension theme pack into the isolated store/themes directory.",
			"inputSchema": map[string]any{
				"type":     "object",
				"required": []string{"id"},
				"properties": map[string]any{
					"id": map[string]any{"type": "string"},
				},
			},
			"_meta": appOnlyMeta,
		},
		{
			"name":        "studio_store_uninstall",
			"description": "Move an installed external theme pack (extension in store/themes or custom in user/themes) into the OS Recycle Bin.",
			"inputSchema": map[string]any{
				"type":     "object",
				"required": []string{"id"},
				"properties": map[string]any{
					"id": map[string]any{"type": "string"},
					"source": map[string]any{
						"type": "string",
						"enum": []string{"official", "user"},
					},
					"known": map[string]any{
						"type":                 "object",
						"additionalProperties": map[string]any{"type": "string"},
					},
				},
			},
			"_meta": appOnlyMeta,
		},
		{
			"name":        "studio_token_stats",
			"description": "Scan local Antigravity conversation history and return token usage dashboard statistics.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"mode": map[string]any{
						"type":        "string",
						"enum":        []string{"", "cached", "incremental", "full"},
						"description": "Refresh mode: cached, incremental (default), or full rescan.",
					},
					"cursor": map[string]any{
						"type":        "string",
						"description": "Optional dashboard cursor; returns {cursor, unchanged: true} when no statistics changed.",
					},
				},
			},
			"_meta": appOnlyMeta,
		},
		{
			"name":        "studio_token_clear_retained",
			"description": "Clear retained token history from deleted Antigravity conversation databases.",
			"inputSchema": emptySchema,
			"_meta":       appOnlyMeta,
		},
	}
	return map[string]any{"tools": tools}
}

func structuredToolResult(data any, isError bool, textOverride string) callToolResult {
	txt := textOverride
	if txt == "" {
		if b, err := shared.MarshalNoEscape(data); err == nil {
			txt = string(b)
		} else {
			txt = "{}"
		}
	}
	return callToolResult{
		Content:           []textContent{{Type: "text", Text: txt}},
		StructuredContent: data,
		IsError:           isError,
	}
}

func collectStudioHooks(snap pane.StudioSnapshot, known map[string]string) map[string]string {
	return collectStudioHooksForTheme(snap, "", known)
}

func collectStudioHooksForTheme(snap pane.StudioSnapshot, onlyID string, known map[string]string) map[string]string {
	hooks := map[string]string{}
	allowExternalJS := snap.Settings.Config.Modules["customJs"]
	for _, pack := range snap.Packs {
		m := pack.Manifest
		if onlyID != "" && m.ID != onlyID {
			continue
		}
		if !m.HasScene || m.HookRevision == "" || (known != nil && known[m.ID] == m.Source+":"+m.HookRevision) {
			continue
		}
		if m.Source != "builtin" && !allowExternalJS {
			continue
		}
		hooks[m.ID] = pack.HookJS
	}
	return hooks
}

func (s *Server) handleToolsCall(params json.RawMessage) (any, *rpcError, func()) {
	var p struct {
		Name      string          `json:"name"`
		Arguments json.RawMessage `json:"arguments"`
	}
	if err := json.Unmarshal(params, &p); err != nil {
		return nil, &rpcError{Code: -32602, Message: "Invalid params: " + err.Error()}, nil
	}
	api := s.API
	if api == nil {
		return structuredToolResult(map[string]any{"error": "AgyTheme API 未初始化"}, true, ""), nil, nil
	}

	switch p.Name {
	case "open_studio":
		var args struct {
			Tab string `json:"tab"`
		}
		if len(p.Arguments) > 0 {
			_ = json.Unmarshal(p.Arguments, &args)
		}
		tab := "gallery"
		switch strings.TrimSpace(args.Tab) {
		case "settings":
			tab = "settings"
		case "stats":
			tab = "stats"
		case "changelog":
			tab = "changelog"
		}
		snap := api.ReadStudioSnapshot()
		payload := map[string]any{
			"tab":        tab,
			"settings":   studioSettingsResult{SettingsView: snap.Settings, Cursor: snap.Cursor},
			"themeCss":   snap.ThemeCSS,
			"previewCss": snap.PreviewCSS,
		}
		// Skip CDP network probe on gallery open; Settings tab fetches doctor lazily when opened.
		if tab == "settings" {
			payload["doctor"] = api.DoctorStatus()
		}
		summary := fmt.Sprintf("AgyTheme Studio opened (theme=%s, tab=%s).", snap.Settings.Config.Theme, tab)
		return structuredToolResult(payload, false, summary), nil, nil

	case "studio_get_settings":
		snap := api.ReadStudioSnapshot()
		res := studioSettingsResult{
			Cursor:       snap.Cursor,
			SettingsView: snap.Settings,
			ThemeCSS:     snap.ThemeCSS,
			PreviewCSS:   snap.PreviewCSS,
		}
		return structuredToolResult(res, false, ""), nil, nil

	case "studio_save_settings":
		var patch pane.SettingsPatch
		if len(p.Arguments) > 0 {
			if err := json.Unmarshal(p.Arguments, &patch); err != nil {
				return structuredToolResult(map[string]any{"error": "无效的请求格式"}, true, ""), nil, nil
			}
		}
		snap, err := api.SaveSettingsSnapshot(patch)
		if err != nil {
			return structuredToolResult(map[string]any{"error": err.Error()}, true, ""), nil, nil
		}
		res := studioSettingsResult{
			Cursor:       snap.Cursor,
			SettingsView: snap.Settings,
			ThemeCSS:     snap.ThemeCSS,
			PreviewCSS:   snap.PreviewCSS,
		}
		return structuredToolResult(res, false, ""), nil, nil

	case "studio_sync_themes":
		var args struct {
			Cursor string            `json:"cursor"`
			Known  map[string]string `json:"known"`
		}
		if len(p.Arguments) > 0 && json.Unmarshal(p.Arguments, &args) != nil {
			return structuredToolResult(map[string]string{"error": "无效的请求格式"}, true, ""), nil, nil
		}
		snap, changed := api.ReadStudioSnapshotSince(args.Cursor)
		if !changed {
			return structuredToolResult(map[string]string{"cursor": snap.Cursor}, false, "unchanged"), nil, nil
		}
		hooks := collectStudioHooks(snap, args.Known)
		// No script source in tool text or in the generic settings endpoint.
		return structuredToolResult(map[string]any{
			"cursor": snap.Cursor, "hooks": hooks, "settings": snap.Settings, "themeCss": snap.ThemeCSS, "previewCss": snap.PreviewCSS,
		}, false, "Studio theme update"), nil, nil
	case "studio_get_theme_css":
		var args struct {
			Theme string `json:"theme"`
		}
		if len(p.Arguments) > 0 {
			_ = json.Unmarshal(p.Arguments, &args)
		}
		resolved, css, revision := api.ReadThemeAsset(args.Theme, "studio")
		return structuredToolResult(map[string]any{"theme": resolved, "css": css, "revision": revision}, false, ""), nil, nil

	case "studio_doctor":
		return structuredToolResult(api.DoctorStatus(), false, ""), nil, nil

	case "studio_update_check":
		if api.Updater == nil {
			return structuredToolResult(map[string]any{"error": "更新服务未启用"}, true, ""), nil, nil
		}
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		api.Updater.CheckAndAutoApply(ctx, api.ReadAutoUpdate())
		st := api.Updater.Status()
		return structuredToolResult(st, false, ""), nil, s.afterUpdateStatus(st)

	case "studio_update_apply":
		if api.Updater == nil {
			return structuredToolResult(map[string]any{"error": "更新服务未启用"}, true, ""), nil, nil
		}
		st := api.Updater.StartApply()
		return structuredToolResult(st, false, ""), nil, s.afterUpdateStatus(st)

	case "studio_update_status":
		if api.Updater == nil {
			return structuredToolResult(updater.Status{Phase: "idle", CurrentVersion: s.version()}, false, ""), nil, nil
		}
		st := api.Updater.Status()
		return structuredToolResult(st, false, ""), nil, s.afterUpdateStatus(st)

	case "studio_releases":
		var args struct {
			Force bool `json:"force"`
		}
		if len(p.Arguments) > 0 {
			if err := json.Unmarshal(p.Arguments, &args); err != nil {
				return nil, &rpcError{Code: -32602, Message: "Invalid params: " + err.Error()}, nil
			}
		}
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		res := api.ListReleases(ctx, args.Force)
		return structuredToolResult(res, false, "Studio release history"), nil, nil

	case "studio_rollback":
		if api.Updater == nil {
			return structuredToolResult(map[string]any{"ok": false, "error": "更新服务未启用"}, true, ""), nil, nil
		}
		res, err := api.Updater.Rollback()
		if err != nil {
			return structuredToolResult(map[string]any{"ok": false, "error": err.Error()}, true, ""), nil, nil
		}
		ver := strings.TrimSpace(res.Version)
		return structuredToolResult(map[string]any{
			"ok":             true,
			"version":        res.Version,
			"prevVersion":    res.PrevVersion,
			"restoredTo":     res.RestoredTo,
			"metadataSynced": res.MetadataSynced,
		}, false, ""), nil, func() { s.scheduleRefreshMCP(ver) }

	case "studio_open_dir":
		var args struct {
			Subdir string `json:"subdir"`
		}
		if len(p.Arguments) > 0 {
			_ = json.Unmarshal(p.Arguments, &args)
		}
		dir, err := api.OpenUserSubdir(args.Subdir)
		if err != nil {
			return structuredToolResult(map[string]any{"ok": false, "path": dir, "error": err.Error()}, true, ""), nil, nil
		}
		return structuredToolResult(map[string]any{"ok": true, "path": dir}, false, ""), nil, nil

	case "studio_create_launcher":
		p, err := api.CreateLauncher()
		if err != nil {
			return structuredToolResult(map[string]any{"ok": false, "path": p, "error": err.Error()}, true, ""), nil, nil
		}
		return structuredToolResult(map[string]any{"ok": true, "path": p}, false, ""), nil, nil

	case "studio_reveal_launcher":
		p, err := api.RevealLauncher()
		if err != nil {
			return structuredToolResult(map[string]any{"ok": false, "path": p, "error": err.Error()}, true, ""), nil, nil
		}
		return structuredToolResult(map[string]any{"ok": true, "path": p}, false, ""), nil, nil

	case "studio_store_catalog":
		var args struct {
			Force bool `json:"force"`
		}
		if len(p.Arguments) > 0 {
			_ = json.Unmarshal(p.Arguments, &args)
		}
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		res := api.StoreCatalog(ctx, args.Force)
		return structuredToolResult(res, false, "Studio theme store catalog"), nil, nil

	case "studio_store_install":
		var args struct {
			ID    string            `json:"id"`
			Known map[string]string `json:"known"`
		}
		if len(p.Arguments) == 0 || json.Unmarshal(p.Arguments, &args) != nil || strings.TrimSpace(args.ID) == "" {
			return structuredToolResult(map[string]any{"ok": false, "error": "缺少主题 ID"}, true, ""), nil, nil
		}
		ctx, cancel := context.WithTimeout(context.Background(), 95*time.Second)
		defer cancel()
		inst, snap, cat, err := api.InstallStoreTheme(ctx, args.ID)
		if err != nil {
			return structuredToolResult(map[string]any{"ok": false, "id": args.ID, "error": err.Error(), "catalog": cat}, true, ""), nil, nil
		}
		hooks := collectStudioHooksForTheme(snap, inst.ID, args.Known)
		return structuredToolResult(map[string]any{
			"ok":         true,
			"id":         inst.ID,
			"version":    inst.Version,
			"catalog":    cat,
			"cursor":     snap.Cursor,
			"hooks":      hooks,
			"settings":   snap.Settings,
			"themeCss":   snap.ThemeCSS,
			"previewCss": snap.PreviewCSS,
		}, false, fmt.Sprintf("Installed extension theme %s (%s)", inst.ID, inst.Version)), nil, nil

	case "studio_store_uninstall":
		var args struct {
			ID     string            `json:"id"`
			Source string            `json:"source"`
			Known  map[string]string `json:"known"`
		}
		if len(p.Arguments) == 0 || json.Unmarshal(p.Arguments, &args) != nil || strings.TrimSpace(args.ID) == "" {
			return structuredToolResult(map[string]any{"ok": false, "error": "缺少主题 ID"}, true, ""), nil, nil
		}
		id := strings.TrimSpace(args.ID)
		src := strings.TrimSpace(args.Source)
		if src == "" {
			src = "official"
		}
		snap, cat, err := api.UninstallExternalTheme(id, src)
		if err != nil {
			return structuredToolResult(map[string]any{"ok": false, "id": id, "source": src, "error": err.Error(), "catalog": cat}, true, ""), nil, nil
		}
		hooks := collectStudioHooksForTheme(snap, id, args.Known)
		return structuredToolResult(map[string]any{
			"ok":         true,
			"id":         id,
			"source":     src,
			"catalog":    cat,
			"cursor":     snap.Cursor,
			"hooks":      hooks,
			"settings":   snap.Settings,
			"themeCss":   snap.ThemeCSS,
			"previewCss": snap.PreviewCSS,
		}, false, fmt.Sprintf("Uninstalled %s theme %s", src, id)), nil, nil

	case "studio_token_stats":
		var args struct {
			Mode   string `json:"mode"`
			Cursor string `json:"cursor"`
		}
		if len(p.Arguments) > 0 {
			_ = json.Unmarshal(p.Arguments, &args)
		}
		data, err := api.TokenDashboardSince(args.Mode, args.Cursor)
		if err != nil {
			return structuredToolResult(map[string]any{"error": err.Error()}, true, ""), nil, nil
		}
		summary := "Token usage statistics"
		if data != nil && data.Unchanged {
			summary = "unchanged"
		}
		return structuredToolResult(data, false, summary), nil, nil

	case "studio_token_clear_retained":
		data, err := api.TokenClearRetained()
		if err != nil {
			return structuredToolResult(map[string]any{"error": err.Error()}, true, ""), nil, nil
		}
		return structuredToolResult(data, false, "Cleared retained token statistics"), nil, nil

	default:
		return nil, &rpcError{Code: -32602, Message: "Unknown tool: " + p.Name}, nil
	}
}
