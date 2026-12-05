package cdp

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/coder/websocket"
)

func newTestBundleController(t *testing.T, configJSON string) (*bundle.Controller, string) {
	t.Helper()
	root := t.TempDir()
	userDir := filepath.Join(root, "user")
	if err := os.MkdirAll(userDir, 0o755); err != nil {
		t.Fatal(err)
	}
	cfgPath := filepath.Join(userDir, "config.json")
	if err := os.WriteFile(cfgPath, []byte(configJSON), 0o644); err != nil {
		t.Fatal(err)
	}
	ctrl := bundle.NewController(bundle.Options{
		RootDir: root,
		Source:  bundle.EmbeddedSource(),
	})
	ctrl.RebuildIfNeeded()
	return ctrl, cfgPath
}

func TestSwarmFrameNavigatedResetsLoadedThemes(t *testing.T) {
	ctrl, _ := newTestBundleController(t, `{"enabled":true,"theme":"eclipse","modules":{"theme":true}}`)
	m := NewManager(ctrl, nil, false, false)

	tg := &target{
		m:             m,
		id:            "swarm-1",
		isSwarm:       true,
		hostConfirmed: true,
		initialDone:   true,
		loadedThemes:  map[string]bool{"washi": true, "eclipse": true},
	}

	// Subframe navigation must NOT clear top-level loadedThemes.
	tg.handleEvent(&Message{
		Method: "Page.frameNavigated",
		Params: json.RawMessage(`{"frame":{"id":"child","parentId":"root"}}`),
	})
	if !tg.hasLoadedTheme("washi") || !tg.hasLoadedTheme("eclipse") {
		t.Fatalf("subframe navigation unexpectedly altered loadedThemes: %+v", tg.loadedThemes)
	}

	// Top-level swarm iframe navigation resets loadedThemes to active theme only.
	tg.handleEvent(&Message{
		Method: "Page.frameNavigated",
		Params: json.RawMessage(`{"frame":{"id":"root"}}`),
	})
	if tg.hasLoadedTheme("washi") {
		t.Fatal("expected stale prior theme 'washi' cleared after swarm top-level navigation")
	}
	if !tg.hasLoadedTheme("eclipse") {
		t.Fatal("expected active theme 'eclipse' retained after swarm top-level navigation")
	}
	tg.mu.Lock()
	if tg.navTimer != nil {
		tg.navTimer.Stop()
	}
	tg.mu.Unlock()
}

func TestUpdateNewDocScriptRemovesSwarmModeScriptWhenDisabled(t *testing.T) {
	ctrl, cfgPath := newTestBundleController(t, `{"enabled":false,"theme":"washi","modules":{"theme":true}}`)
	_ = cfgPath
	m := NewManager(ctrl, nil, false, false)

	var mu sync.Mutex
	var removedIDs []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ws, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer ws.CloseNow()
		ctx := r.Context()
		for {
			_, data, err := ws.Read(ctx)
			if err != nil {
				return
			}
			var req struct {
				ID     int    `json:"id"`
				Method string `json:"method"`
				Params struct {
					Identifier string `json:"identifier"`
				} `json:"params"`
			}
			_ = json.Unmarshal(data, &req)
			if req.Method == "Page.removeScriptToEvaluateOnNewDocument" {
				mu.Lock()
				removedIDs = append(removedIDs, req.Params.Identifier)
				mu.Unlock()
			}
			resp, _ := json.Marshal(map[string]any{"id": req.ID, "result": map[string]any{}})
			if err := ws.Write(ctx, websocket.MessageText, resp); err != nil {
				return
			}
		}
	}))
	defer srv.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	conn, err := Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()

	tg := &target{
		m:             m,
		id:            "swarm-2",
		isSwarm:       true,
		hostConfirmed: true,
		conn:          conn,
		evalScriptID:  "eval-1",
		modeScriptID:  "mode-1",
	}
	tg.updateNewDocScript()

	mu.Lock()
	got := append([]string(nil), removedIDs...)
	mu.Unlock()
	if len(got) != 2 || got[0] != "eval-1" || got[1] != "mode-1" {
		t.Fatalf("expected both eval-1 and mode-1 removed on disable, got %v", got)
	}
	if tg.evalScriptID != "" || tg.modeScriptID != "" {
		t.Fatalf("expected script IDs cleared, got eval=%q mode=%q", tg.evalScriptID, tg.modeScriptID)
	}
}

func TestSyncPreservesTargetsWhenDiscoveryFailsAndNotifiesOnContextLimitChange(t *testing.T) {
	noPort := filepath.ToSlash(filepath.Join(t.TempDir(), "missing-port"))
	ctrl, cfgPath := newTestBundleController(t, `{"enabled":true,"portFile":"`+noPort+`","fallbackPort":1,"contextLimit":200000,"fallbackContextLimit":256000}`)
	m := NewManager(ctrl, nil, false, false)

	// Pre-populate a healthy attached target on channel "stable".
	tg := &target{
		m:             m,
		id:            "page-1",
		hostConfirmed: true,
		endpoint:      bundle.Endpoint{Channel: "stable"},
	}
	m.mu.Lock()
	m.attached["page-1"] = tg
	m.mu.Unlock()

	sub, unsub := m.SubscribeMetrics()
	defer unsub()

	// Initial discovery fails (port file absent); healthy attached target must NOT be torn down.
	m.Sync()
	if m.AttachedCount() != 1 {
		t.Fatalf("transient discovery miss tore down healthy target: count=%d", m.AttachedCount())
	}
	// Drain any initial structural notification if emitted.
	select {
	case <-sub:
	default:
	}

	// Changing contextLimit in config.json must notify "*" listeners immediately.
	if err := os.WriteFile(cfgPath, []byte(`{"enabled":true,"portFile":"`+noPort+`","fallbackPort":1,"contextLimit":300000,"fallbackContextLimit":256000}`), 0o644); err != nil {
		t.Fatal(err)
	}
	// Bump mtime so RebuildDiff detects the write even on coarse filesystem timestamps.
	future := time.Now().Add(2 * time.Second)
	_ = os.Chtimes(cfgPath, future, future)

	m.Sync()
	select {
	case cid := <-sub:
		if cid != "*" {
			t.Fatalf("expected wildcard notification on contextLimit change, got %q", cid)
		}
	case <-time.After(time.Second):
		t.Fatal("expected metrics listener notification when contextLimit changed")
	}
}
