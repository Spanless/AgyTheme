package metrics

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestLSClientConnectRPCMethods(t *testing.T) {
	var seenLSHeader, seenRefreshServer string
	pluginEnabled := false

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/exa.language_server_pb.LanguageServerService/GetAllPlugins":
			seenLSHeader = r.Header.Get("x-codeium-csrf-token")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"plugins": []map[string]any{
					{"name": "agytheme", "enabled": pluginEnabled},
				},
			})
		case "/exa.language_server_pb.LanguageServerService/RefreshMcpServers":
			seenLSHeader = r.Header.Get("x-codeium-csrf-token")
			var req struct {
				ServerName string `json:"serverName"`
			}
			_ = json.NewDecoder(r.Body).Decode(&req)
			seenRefreshServer = req.ServerName
			_, _ = w.Write([]byte("{}"))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	c := NewLSClient(srv.URL, "secret-csrf")
	if c == nil {
		t.Fatal("expected valid loopback LSClient")
	}

	gotEnabled, ok := c.GetPluginEnabled(context.Background(), "agytheme")
	if !ok || gotEnabled || seenLSHeader != "secret-csrf" {
		t.Fatalf("GetPluginEnabled disabled: enabled=%v ok=%v header=%q", gotEnabled, ok, seenLSHeader)
	}

	pluginEnabled = true
	gotEnabled, ok = c.GetPluginEnabled(context.Background(), "agytheme")
	if !ok || !gotEnabled {
		t.Fatalf("GetPluginEnabled enabled: enabled=%v ok=%v", gotEnabled, ok)
	}

	if err := c.RefreshMCPServer(context.Background(), "agytheme_studio"); err != nil {
		t.Fatalf("RefreshMCPServer failed: %v", err)
	}
	if seenRefreshServer != "agytheme_studio" {
		t.Fatalf("RefreshMCPServer serverName=%q, want agytheme_studio", seenRefreshServer)
	}
}

func TestLSClientGetPluginEnabledProto3OmissionAndNilGuards(t *testing.T) {
	var pluginsResp []map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"plugins": pluginsResp})
	}))
	defer srv.Close()

	c := NewLSClient(srv.URL, "csrf")
	// Proto3 omits enabled=false when agytheme is the only plugin (or all plugins are disabled):
	// must return (false, false) so ReadPluginState falls back to agy CLI / config.json.
	pluginsResp = []map[string]any{{"name": "agytheme"}}
	if enabled, ok := c.GetPluginEnabled(context.Background(), "agytheme"); ok || enabled {
		t.Fatalf("ambiguous proto3 omission should return (false, false), got (%v, %v)", enabled, ok)
	}

	// When another plugin explicitly sets enabled=true, omission on agytheme reliably means disabled.
	pluginsResp = []map[string]any{{"name": "other", "enabled": true}, {"name": "agytheme"}}
	if enabled, ok := c.GetPluginEnabled(context.Background(), "agytheme"); !ok || enabled {
		t.Fatalf("explicit enabled schema omission should return (false, true), got (%v, %v)", enabled, ok)
	}

	// Nil receiver guard on stream().
	var nilClient *LSClient
	if err := nilClient.stream(context.Background(), "StreamAgentStateUpdates", struct{}{}, func(json.RawMessage) error { return nil }); err == nil {
		t.Fatal("expected nil LSClient.stream to return an error")
	}
}
