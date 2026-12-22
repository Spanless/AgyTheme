package mcp_test

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	agytheme "github.com/Spanless/AgyTheme"
	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/Spanless/AgyTheme/internal/mcp"
	"github.com/Spanless/AgyTheme/internal/pane"
	"github.com/Spanless/AgyTheme/internal/updater"
)

func strconvQuote(s string) string { return strconv.Quote(s) }

func TestStudioTokenDashboardTools(t *testing.T) {
	root := t.TempDir()
	convDir := filepath.Join(t.TempDir(), "empty-conversations")
	if err := os.MkdirAll(convDir, 0o700); err != nil {
		t.Fatal(err)
	}
	src := bundle.EmbeddedSource()
	api := &pane.API{
		RootDir:    root,
		Source:     src,
		TokenRoots: []string{convDir},
	}
	defer func() { _ = api.Close() }()
	srv := mcp.NewServer(api, bundle.NewStudioPage(src))

	requests := []string{
		`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"open_studio","arguments":{"tab":"stats"}}}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"studio_token_stats","arguments":{"mode":"incremental"}}}`,
		`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"studio_token_stats","arguments":{"mode":"cached"}}}`,
		`{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"studio_token_stats","arguments":{"mode":"full"}}}`,
		`{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"studio_token_clear_retained","arguments":{}}}`,
		`{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"studio_token_stats","arguments":{"mode":"incremental"}}}`,
		`{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"studio_token_clear_retained","arguments":{}}}`,
		`{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"open_studio","arguments":{"tab":"changelog"}}}`,
		`{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"studio_releases","arguments":{"force":false}}}`,
		`{"jsonrpc":"2.0","id":11,"method":"tools/call","params":{"name":"studio_releases","arguments":{"force":"bad"}}}`,
	}

	var out bytes.Buffer
	if err := mcp.ServeStdio(strings.NewReader(strings.Join(requests, "\n")+"\n"), &out, srv); err != nil {
		t.Fatalf("ServeStdio: %v", err)
	}

	type rpcEnvelope struct {
		ID    int `json:"id"`
		Error *struct {
			Code    int    `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
		Result json.RawMessage `json:"result"`
	}
	byID := map[int]rpcEnvelope{}
	for _, line := range strings.Split(strings.TrimSpace(out.String()), "\n") {
		var env rpcEnvelope
		if err := json.Unmarshal([]byte(line), &env); err != nil {
			t.Fatalf("unmarshal response %q: %v", line, err)
		}
		if env.ID == 11 {
			if env.Error == nil || env.Error.Code != -32602 {
				t.Fatalf("expected invalid params -32602 for id=11, got %+v", env.Error)
			}
		} else if env.Error != nil {
			t.Fatalf("rpc id=%d error: %+v", env.ID, env.Error)
		}
		byID[env.ID] = env
	}
	if len(byID) != len(requests) {
		t.Fatalf("expected %d responses, got %d", len(requests), len(byID))
	}

	var toolsRes struct {
		Tools []struct {
			Name string `json:"name"`
		} `json:"tools"`
	}
	if err := json.Unmarshal(byID[1].Result, &toolsRes); err != nil {
		t.Fatalf("unmarshal tools/list: %v", err)
	}
	toolNames := map[string]bool{}
	for _, tl := range toolsRes.Tools {
		toolNames[tl.Name] = true
	}
	if len(toolsRes.Tools) != 19 || !toolNames["studio_token_stats"] || !toolNames["studio_token_clear_retained"] || !toolNames["studio_releases"] {
		t.Fatalf("unexpected tools/list (%d): %v", len(toolsRes.Tools), toolNames)
	}

	for id := 2; id <= 10; id++ {
		var res struct {
			IsError           bool           `json:"isError"`
			StructuredContent map[string]any `json:"structuredContent"`
		}
		if err := json.Unmarshal(byID[id].Result, &res); err != nil {
			t.Fatalf("unmarshal id=%d: %v", id, err)
		}
		if res.IsError {
			t.Fatalf("tool call id=%d returned isError=true: %+v", id, res.StructuredContent)
		}
		if id == 2 && res.StructuredContent["tab"] != "stats" {
			t.Fatalf("expected open_studio tab=stats, got %v", res.StructuredContent["tab"])
		}
		if id == 9 && res.StructuredContent["tab"] != "changelog" {
			t.Fatalf("expected open_studio tab=changelog, got %v", res.StructuredContent["tab"])
		}
		if id == 10 {
			wantCount := len(updater.ParseChangelog(agytheme.EmbeddedChangelog, ""))
			rels, ok := res.StructuredContent["releases"].([]any)
			if !ok || len(rels) != wantCount {
				t.Fatalf("expected %d studio_releases embedded releases, got %+v", wantCount, res.StructuredContent)
			}
		}
	}

	callSingle := func(req string) map[string]any {
		t.Helper()
		var buf bytes.Buffer
		if err := mcp.ServeStdio(strings.NewReader(req+"\n"), &buf, srv); err != nil {
			t.Fatalf("ServeStdio(%s): %v", req, err)
		}
		var env rpcEnvelope
		if err := json.Unmarshal(bytes.TrimSpace(buf.Bytes()), &env); err != nil || env.Error != nil {
			t.Fatalf("single rpc failed: err=%v rpcErr=%+v raw=%s", err, env.Error, buf.String())
		}
		var res struct {
			IsError           bool           `json:"isError"`
			StructuredContent map[string]any `json:"structuredContent"`
		}
		if err := json.Unmarshal(env.Result, &res); err != nil || res.IsError {
			t.Fatalf("unmarshal single result: err=%v isError=%v sc=%+v", err, res.IsError, res.StructuredContent)
		}
		return res.StructuredContent
	}

	baseStats := callSingle(`{"jsonrpc":"2.0","id":20,"method":"tools/call","params":{"name":"studio_token_stats","arguments":{"mode":"incremental"}}}`)
	settledCursor, _ := baseStats["cursor"].(string)
	if settledCursor == "" || baseStats["unchanged"] == true {
		t.Fatalf("expected non-empty settled cursor, got %+v", baseStats)
	}

	sameCursorRes := callSingle(`{"jsonrpc":"2.0","id":21,"method":"tools/call","params":{"name":"studio_token_stats","arguments":{"mode":"incremental","cursor":` + strconvQuote(settledCursor) + `}}}`)
	if sameCursorRes["unchanged"] != true || sameCursorRes["cursor"] != settledCursor {
		t.Fatalf("expected unchanged=true for matching cursor, got %+v", sameCursorRes)
	}

	fullRes := callSingle(`{"jsonrpc":"2.0","id":22,"method":"tools/call","params":{"name":"studio_token_stats","arguments":{"mode":"full","cursor":` + strconvQuote(settledCursor) + `}}}`)
	if fullRes["unchanged"] == true {
		t.Fatalf("expected full mode to bypass unchanged shortcut, got %+v", fullRes)
	}
	if _, ok := fullRes["dailyTrends"].([]any); !ok {
		t.Fatalf("expected dailyTrends array on full response, got %+v", fullRes)
	}

	clearedRes := callSingle(`{"jsonrpc":"2.0","id":23,"method":"tools/call","params":{"name":"studio_token_clear_retained","arguments":{}}}`)
	if nextCur, _ := clearedRes["cursor"].(string); nextCur == "" || nextCur == settledCursor {
		t.Fatalf("expected clear_retained to advance cursor from %q, got %+v", settledCursor, clearedRes)
	}
	staleCursorRes := callSingle(`{"jsonrpc":"2.0","id":24,"method":"tools/call","params":{"name":"studio_token_stats","arguments":{"mode":"incremental","cursor":` + strconvQuote(settledCursor) + `}}}`)
	if staleCursorRes["unchanged"] == true {
		t.Fatalf("expected stale pre-clear cursor to refresh, got %+v", staleCursorRes)
	}

	if _, err := os.Stat(filepath.Join(root, "data", "token-usage.db")); err != nil {
		t.Fatalf("expected token-usage.db under plugin root: %v", err)
	}
	if _, err := os.Stat(filepath.Join(root, "user", "models.json")); err != nil {
		t.Fatalf("expected user/models.json under plugin root: %v", err)
	}
}
