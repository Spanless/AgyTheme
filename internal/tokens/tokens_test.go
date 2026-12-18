package tokens_test

import (
	"database/sql"
	"math"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/Spanless/AgyTheme/internal/shared"
	"github.com/Spanless/AgyTheme/internal/tokens"
	_ "modernc.org/sqlite"
)

func pbVarint(v uint64) []byte {
	var out []byte
	for {
		b := byte(v & 0x7f)
		v >>= 7
		if v != 0 {
			b |= 0x80
		}
		out = append(out, b)
		if v == 0 {
			return out
		}
	}
}

func pbTagVarint(num uint32, v uint64) []byte {
	return append(pbVarint(uint64(num<<3)|0), pbVarint(v)...)
}

func pbTagBytes(num uint32, raw []byte) []byte {
	out := pbVarint(uint64(num<<3) | 2)
	out = append(out, pbVarint(uint64(len(raw)))...)
	return append(out, raw...)
}

func pbTimestamp(t time.Time) []byte {
	var b []byte
	b = append(b, pbTagVarint(1, uint64(t.Unix()))...)
	b = append(b, pbTagVarint(2, uint64(t.Nanosecond()))...)
	return b
}

func pbGenBlob(model, respID string, system, newIn, cacheRead, text, thinking uint64) []byte {
	var usage []byte
	usage = append(usage, pbTagVarint(1, system)...)
	usage = append(usage, pbTagVarint(2, newIn)...)
	usage = append(usage, pbTagVarint(3, text+thinking)...)
	usage = append(usage, pbTagVarint(5, cacheRead)...)
	usage = append(usage, pbTagVarint(9, text)...)
	usage = append(usage, pbTagVarint(10, thinking)...)
	if respID != "" {
		usage = append(usage, pbTagBytes(11, []byte(respID))...)
	}
	var chat []byte
	chat = append(chat, pbTagBytes(4, usage)...)
	if model != "" {
		chat = append(chat, pbTagBytes(21, []byte(model))...)
	}
	return pbTagBytes(1, chat)
}

func pbStepMetaByResp(ts time.Time, respID string) []byte {
	var b []byte
	b = append(b, pbTagBytes(1, pbTimestamp(ts))...)
	b = append(b, pbTagBytes(9, pbTagBytes(11, []byte(respID)))...)
	return b
}

func pbStepMetaByGenIdx(ts time.Time, genIdx uint64) []byte {
	var b []byte
	b = append(b, pbTagBytes(1, pbTimestamp(ts))...)
	b = append(b, pbTagBytes(20, pbTagVarint(3, genIdx))...)
	return b
}

type fixtureRow struct {
	idx      int64
	blob     []byte
	stepMeta []byte
}

func openFixtureDB(t *testing.T, path string) *sql.DB {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	conn, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open fixture db: %v", err)
	}
	if _, err := conn.Exec("PRAGMA journal_mode = WAL"); err != nil {
		_ = conn.Close()
		t.Fatalf("set fixture WAL: %v", err)
	}
	return conn
}

func writeConversationFixture(t *testing.T, path string, rows []fixtureRow) {
	t.Helper()
	conn := openFixtureDB(t, path)
	defer conn.Close()
	if _, err := conn.Exec(`
		CREATE TABLE IF NOT EXISTS gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
		CREATE TABLE IF NOT EXISTS steps (idx INTEGER PRIMARY KEY, metadata BLOB);
	`); err != nil {
		t.Fatalf("create fixture schema: %v", err)
	}
	for i, r := range rows {
		if _, err := conn.Exec("INSERT OR REPLACE INTO gen_metadata (idx, data) VALUES (?, ?)", r.idx, r.blob); err != nil {
			t.Fatalf("insert gen_metadata: %v", err)
		}
		if len(r.stepMeta) > 0 {
			if _, err := conn.Exec("INSERT OR REPLACE INTO steps (idx, metadata) VALUES (?, ?)", i+1, r.stepMeta); err != nil {
				t.Fatalf("insert steps: %v", err)
			}
		}
	}
	_, _ = conn.Exec("PRAGMA wal_checkpoint(TRUNCATE)")
}

func TestAntigravityScanDedupIncrementalAndRetained(t *testing.T) {
	loc := time.FixedZone("UTC+8", 8*3600)
	now := time.Date(2026, 12, 17, 18, 0, 0, 0, loc)
	todayT1 := time.Date(2026, 12, 17, 10, 15, 0, 0, loc)
	todayT2 := time.Date(2026, 12, 17, 14, 30, 0, 0, loc)
	ydayT := time.Date(2026, 12, 16, 11, 0, 0, 0, loc)

	pluginRoot := filepath.Join(t.TempDir(), "plugin_data")
	convRoot := filepath.Join(t.TempDir(), "conversations")
	if err := os.MkdirAll(convRoot, 0o700); err != nil {
		t.Fatal(err)
	}

	db1 := filepath.Join(convRoot, "conv-a.db")
	db2 := filepath.Join(convRoot, "conv-b-fork.db")

	writeConversationFixture(t, db1, []fixtureRow{
		{
			idx:      0,
			blob:     pbGenBlob("Gemini 4 Neon (High)", "resp-shared", 100_000, 100_000, 800_000, 20_000, 30_000),
			stepMeta: pbStepMetaByResp(todayT1, "resp-shared"),
		},
		{
			idx:      1,
			blob:     pbGenBlob("Custom-Unmapped-Model", "", 50_000, 50_000, 0, 10_000, 0),
			stepMeta: pbStepMetaByGenIdx(ydayT, 1),
		},
	})
	writeConversationFixture(t, db2, []fixtureRow{
		{
			idx:      0,
			blob:     pbGenBlob("Gemini 4 Neon (High)", "resp-shared", 100_000, 100_000, 800_000, 20_000, 30_000),
			stepMeta: pbStepMetaByResp(todayT1, "resp-shared"),
		},
		{
			idx:      1,
			blob:     pbGenBlob("Claude Opus 4.6 (Thinking)", "resp-opus-1", 0, 200_000, 800_000, 40_000, 60_000),
			stepMeta: pbStepMetaByResp(todayT2, "resp-opus-1"),
		},
	})

	svc := tokens.NewService(tokens.ServiceOptions{
		RootDir: pluginRoot,
		Roots:   []string{convRoot},
		Now:     func() time.Time { return now },
		Loc:     loc,
	})
	defer svc.Close()

	dash, err := svc.Dashboard("incremental")
	if err != nil {
		t.Fatalf("Dashboard initial: %v", err)
	}

	if _, err := os.Stat(filepath.Join(pluginRoot, "data", "token-usage.db")); err != nil {
		t.Fatalf("expected token-usage.db inside pluginRoot/data: %v", err)
	}
	if _, err := os.Stat(filepath.Join(pluginRoot, "user", "models.json")); err != nil {
		t.Fatalf("expected user/models.json inside pluginRoot/user: %v", err)
	}

	if len(dash.DailyTrends) != 2 {
		t.Fatalf("expected 2 daily points, got %d", len(dash.DailyTrends))
	}
	d0 := dash.DailyTrends[0]
	if d0.Key != "2026-12-16" || d0.Usage.TotalTokens != 110_000 {
		t.Fatalf("unexpected day0: %+v", d0)
	}
	d1 := dash.DailyTrends[1]
	if d1.Key != "2026-12-17" || d1.Usage.TotalTokens != 2_150_000 || d1.Calls != 2 {
		t.Fatalf("unexpected day1: %+v", d1)
	}
	if math.Abs(d1.EstimatedUSD-5.37) > 0.0001 {
		t.Fatalf("expected day1 USD=5.37, got %.6f", d1.EstimatedUSD)
	}
	if !slices.Contains(dash.Catalog.UnmappedModels, "Custom-Unmapped-Model") {
		t.Fatalf("expected Custom-Unmapped-Model in unmappedModels, got %v", dash.Catalog.UnmappedModels)
	}
	if dash.WindowSessions["7d"] != 2 || dash.WindowSessions["all"] != 2 || dash.WindowSessions["today"] < 1 {
		t.Fatalf("unexpected distinct window sessions: %+v", dash.WindowSessions)
	}

	laterT := time.Date(2026, 12, 17, 16, 0, 0, 0, loc)
	conn := openFixtureDB(t, db2)
	if _, err := conn.Exec("INSERT INTO gen_metadata (idx, data) VALUES (?, ?)", 2,
		pbGenBlob("Claude Opus 4.6", "resp-opus-2", 0, 100_000, 0, 20_000, 0)); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec("INSERT INTO steps (idx, metadata) VALUES (?, ?)", 3, pbStepMetaByResp(laterT, "resp-opus-2")); err != nil {
		t.Fatal(err)
	}
	_, _ = conn.Exec("PRAGMA wal_checkpoint(TRUNCATE)")
	_ = conn.Close()

	dash2, err := svc.Dashboard("incremental")
	if err != nil {
		t.Fatalf("Dashboard after append: %v", err)
	}
	if dash2.DailyTrends[1].Usage.TotalTokens != 2_270_000 || dash2.DailyTrends[1].Calls != 3 {
		t.Fatalf("incremental append mismatch: %+v", dash2.DailyTrends[1])
	}

	archived := filepath.Join(t.TempDir(), "archived.db")
	if err := os.Rename(db2, archived); err != nil {
		t.Fatal(err)
	}
	dashRet, err := svc.Dashboard("incremental")
	if err != nil {
		t.Fatalf("Dashboard after source vanished: %v", err)
	}
	if dashRet.Retained == nil || dashRet.Retained.Items != 1 || dashRet.Retained.TotalTokens != 1_220_000 {
		t.Fatalf("expected retained usage from conv-b-fork, got %+v", dashRet.Retained)
	}
	dashCleared, err := svc.ClearRetained()
	if err != nil {
		t.Fatalf("ClearRetained: %v", err)
	}
	if dashCleared.Retained != nil {
		t.Fatalf("expected nil retained after clear, got %+v", dashCleared.Retained)
	}
	if dashCleared.DailyTrends[1].Usage.TotalTokens != 1_050_000 {
		t.Fatalf("expected conv-a resp-shared to remain after clearing fork, got %+v", dashCleared.DailyTrends[1])
	}
}

func TestUserModelsOverlayFallbackAndTierResolution(t *testing.T) {
	loc := time.UTC
	now := time.Date(2026, 12, 17, 12, 0, 0, 0, loc)
	pluginRoot := filepath.Join(t.TempDir(), "plugin_data")
	convRoot := filepath.Join(t.TempDir(), "conversations")
	if err := os.MkdirAll(convRoot, 0o700); err != nil {
		t.Fatal(err)
	}
	writeConversationFixture(t, filepath.Join(convRoot, "conv.db"), []fixtureRow{
		{
			idx:      0,
			blob:     pbGenBlob("My-Internal-Model", "r1", 0, 1_000_000, 0, 1_000_000, 0),
			stepMeta: pbStepMetaByResp(now, "r1"),
		},
		{
			idx:      1,
			blob:     pbGenBlob("Gemini 4 Neon", "r2", 0, 1_000_000, 0, 0, 0),
			stepMeta: pbStepMetaByResp(now, "r2"),
		},
	})
	if err := os.WriteFile(filepath.Join(convRoot, "corrupt.db"), []byte("not sqlite"), 0o644); err != nil {
		t.Fatal(err)
	}

	svc := tokens.NewService(tokens.ServiceOptions{
		RootDir: pluginRoot,
		Roots:   []string{convRoot},
		Now:     func() time.Time { return now },
		Loc:     loc,
	})
	defer svc.Close()

	userJSON := `{
  "version": 1,
  "models": [
    {
      "id": "gemini-4-neon",
      "displayName": "Gemini 4 Neon Custom",
      "provider": "Google",
      "variants": ["Gemini 4 Neon"],
      "pricing": {"inputPerMillion": 10.0, "cachedInputPerMillion": 1.0, "outputPerMillion": 20.0}
    },
    {
      "id": "my-internal",
      "displayName": "My Internal",
      "provider": "Custom",
      "variants": ["My-Internal-Model"],
      "pricing": {"inputPerMillion": 2.0, "cachedInputPerMillion": 0.2, "outputPerMillion": 4.0}
    }
  ]
}`
	modelsPath := svc.UserModelsPath()
	if err := os.MkdirAll(filepath.Dir(modelsPath), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(modelsPath, []byte(userJSON), 0o644); err != nil {
		t.Fatal(err)
	}

	dash, err := svc.Dashboard("incremental")
	if err != nil {
		t.Fatalf("Dashboard with user models.json: %v", err)
	}
	if dash.ScanWarnings != 1 {
		t.Fatalf("expected 1 scan warning for corrupt.db, got %d", dash.ScanWarnings)
	}
	if dash.Catalog.Warning != "" || dash.Catalog.OverriddenCnt != 2 || len(dash.Catalog.UnmappedModels) != 0 {
		t.Fatalf("unexpected catalog info: %+v", dash.Catalog)
	}
	if math.Abs(dash.DailyTrends[0].EstimatedUSD-16.0) > 0.0001 {
		t.Fatalf("expected overridden USD=16.0, got %.6f", dash.DailyTrends[0].EstimatedUSD)
	}
	if !tokens.LoadRegistry(modelsPath).IsMapped("claude-opus-4-6") {
		t.Fatal("expected omitted built-in model claude-opus-4-6 to stay merged")
	}

	if err := os.WriteFile(modelsPath, []byte("{bad json"), 0o644); err != nil {
		t.Fatal(err)
	}
	dashWarn, err := svc.Dashboard("cached")
	if err != nil {
		t.Fatalf("Dashboard on corrupt user models.json: %v", err)
	}
	if dashWarn.Catalog.Warning == "" || math.Abs(dashWarn.DailyTrends[0].EstimatedUSD-3.0) > 0.0001 {
		t.Fatalf("expected fallback warning and USD=3.0, got warn=%q usd=%.6f", dashWarn.Catalog.Warning, dashWarn.DailyTrends[0].EstimatedUSD)
	}

	if err := shared.MoveToTrash(modelsPath); err != nil {
		t.Fatalf("MoveToTrash(modelsPath): %v", err)
	}
	dashRestored, err := svc.Dashboard("cached")
	if err != nil {
		t.Fatalf("Dashboard after trashing models.json: %v", err)
	}
	if dashRestored.Catalog.Warning != "" || dashRestored.Catalog.OverriddenCnt != 0 {
		t.Fatalf("expected re-seeded clean catalog, got %+v", dashRestored.Catalog)
	}

	relDir := t.TempDir()
	writeConversationFixture(t, filepath.Join(relDir, "rel-conv.db"), []fixtureRow{
		{idx: 0, blob: pbGenBlob("antigravity:Gemini 4 Neon (High)", "rel-1", 0, 1000, 500, 100, 50), stepMeta: pbStepMetaByResp(now, "rel-1")},
		{idx: 1, blob: pbGenBlob("models/gemini-3.8-flash", "rel-2", 0, 1000, 0, 100, 0), stepMeta: pbStepMetaByResp(now, "rel-2")},
		{idx: 2, blob: pbGenBlob("Claude Opus 5.5 (High)", "rel-3", 0, 1_000_000, 0, 0, 0), stepMeta: pbStepMetaByResp(now, "rel-3")},
	})
	origWD, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chdir(relDir); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chdir(origWD) })

	relPluginRoot := filepath.Join(t.TempDir(), "rel_plugin_data")
	legacyModelsJSON := `{"version":1,"models":[{"id":"claude-opus-5-5","displayName":"Claude Opus 5.5","provider":"Anthropic","variants":["Claude Opus 5.5"],"pricing":{"inputPerMillion":4.0,"cachedInputPerMillion":0.2,"outputPerMillion":20.0}}]}`
	if err := os.MkdirAll(filepath.Join(relPluginRoot, "user"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(relPluginRoot, "user", "models.json"), []byte(legacyModelsJSON), 0o644); err != nil {
		t.Fatal(err)
	}
	relSvc := tokens.NewService(tokens.ServiceOptions{
		RootDir: relPluginRoot,
		Roots:   []string{"."},
		Now:     func() time.Time { return now },
		Loc:     loc,
	})
	defer relSvc.Close()
	relDash, err := relSvc.Dashboard("incremental")
	if err != nil {
		t.Fatalf("Dashboard(relative root): %v", err)
	}
	if len(relDash.Catalog.UnmappedModels) != 0 || len(relDash.DailyTrends) != 1 || relDash.DailyTrends[0].Usage.TotalTokens != 1_002_750 || relDash.DailyTrends[0].EstimatedUSD < 4.0 {
		t.Fatalf("unexpected relative DB/tier normalization result: unmapped=%v trends=%+v", relDash.Catalog.UnmappedModels, relDash.DailyTrends)
	}

	defReg := tokens.LoadRegistry("")
	if defReg.Warning() != "" {
		t.Fatalf("unexpected built-in catalog warning: %s", defReg.Warning())
	}
	tierCases := []struct {
		raw    string
		wantID string
		mapped bool
	}{
		{"Claude Opus 5.5 (High)", "claude-opus-5-5", true},
		{"Claude Opus 5.5 (Low)", "claude-opus-5-5", true},
		{"Claude Opus 5.5 (XHigh)", "claude-opus-5-5", true},
		{"Claude Opus 5.5 (Thinking) (High)", "claude-opus-5-5", true},
		{"antigravity:Claude Opus 5.5 (High)", "claude-opus-5-5", true},
		{"claude-opus-5-5-thinking-high", "claude-opus-5-5", true},
		{"Claude Fable 5.2 (High)", "claude-fable-5-2", true},
		{"Claude Mythos 5.2", "claude-mythos-5-2", true},
		{"claude-sonnet-4-5-20250929", "claude-sonnet-4-5", true},
		{"GPT-5.4 (High)", "gpt-5.4", true},
		{"Orchestrator (Neon)", "gemini-4-neon", true},
		{"Orchestrator (Titanium)", "orchestrator (titanium)", false},
		{"Custom-Unmapped-Model", "custom-unmapped-model", false},
	}
	for _, tc := range tierCases {
		got := defReg.Normalize(tc.raw)
		if got != tc.wantID || defReg.IsMapped(got) != tc.mapped {
			t.Fatalf("Normalize(%q) = %q (mapped=%v), want %q (mapped=%v)", tc.raw, got, defReg.IsMapped(got), tc.wantID, tc.mapped)
		}
	}
}

func TestCheckpointResolutionTimezoneAndContainmentInvariants(t *testing.T) {
	wdGuard := t.TempDir()
	origWD, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chdir(wdGuard); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chdir(origWD) })

	unsetSvc := tokens.NewService(tokens.ServiceOptions{RootDir: "   "})
	if _, err := unsetSvc.Dashboard("incremental"); err == nil {
		t.Fatal("expected error when RootDir is empty")
	}
	if entries, err := os.ReadDir(wdGuard); err != nil || len(entries) != 0 {
		t.Fatalf("empty RootDir leaked files into CWD: %v (err=%v)", entries, err)
	}

	utc := time.UTC
	cst := time.FixedZone("Asia/Shanghai", 8*3600)
	createdT := time.Date(2026, 12, 10, 12, 0, 0, 0, utc)
	stepT := time.Date(2026, 12, 17, 20, 30, 0, 0, utc)
	nowUTC := time.Date(2026, 12, 17, 22, 0, 0, 0, utc)

	pluginRoot := filepath.Join(t.TempDir(), "plugin#root")
	convRoot := filepath.Join(t.TempDir(), "conversations")
	if err := os.MkdirAll(convRoot, 0o700); err != nil {
		t.Fatal(err)
	}
	convDB := filepath.Join(convRoot, "live.db")

	malformed := [][]byte{
		{0x80, 0x80, 0x80},
		{0x08, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x7f},
		{0x0a, 0x7f, 0x01, 0x02},
		append(pbVarint((uint64(1)<<33)<<3|2), 0x02, 0x08, 0x01),
		pbGenBlob("Gemini 4 Neon", "resp-live", 0, 100_000, 0, 50_000, 0),
	}
	conn := openFixtureDB(t, convDB)
	if _, err := conn.Exec(`
		CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
		CREATE TABLE steps (idx INTEGER PRIMARY KEY, metadata BLOB);
		CREATE TABLE trajectory_metadata_blob (idx INTEGER PRIMARY KEY, data BLOB);
	`); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec("INSERT INTO trajectory_metadata_blob (idx, data) VALUES (1, ?)", pbTagBytes(2, pbTimestamp(createdT))); err != nil {
		t.Fatal(err)
	}
	for i, b := range malformed {
		if _, err := conn.Exec("INSERT INTO gen_metadata (idx, data) VALUES (?, ?)", i, b); err != nil {
			t.Fatal(err)
		}
	}
	badTS := append(pbTagVarint(1, uint64(stepT.Unix())), 0x10, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01)
	badStep := append(pbTagBytes(1, badTS), pbTagBytes(9, pbTagBytes(11, []byte("resp-live")))...)
	if _, err := conn.Exec("INSERT INTO steps (idx, metadata) VALUES (1, ?)", badStep); err != nil {
		t.Fatal(err)
	}
	_, _ = conn.Exec("PRAGMA wal_checkpoint(TRUNCATE)")
	_ = conn.Close()

	svc := tokens.NewService(tokens.ServiceOptions{
		RootDir: pluginRoot,
		Roots:   []string{convRoot, convRoot},
		Now:     func() time.Time { return nowUTC },
		Loc:     utc,
	})
	dash1, err := svc.Dashboard("incremental")
	if err != nil {
		t.Fatalf("initial Dashboard: %v", err)
	}
	if len(dash1.DailyTrends) != 1 || dash1.DailyTrends[0].Key != "2026-12-10" || dash1.DailyTrends[0].Usage.TotalTokens != 150_000 {
		t.Fatalf("expected fallback to trajectory creation date 2026-12-10, got %+v", dash1.DailyTrends)
	}

	conn = openFixtureDB(t, convDB)
	if _, err := conn.Exec("INSERT INTO steps (idx, metadata) VALUES (2, ?)", pbStepMetaByResp(stepT, "resp-live")); err != nil {
		t.Fatal(err)
	}
	_ = conn.Close()

	dash2, err := svc.Dashboard("incremental")
	if err != nil {
		t.Fatalf("Dashboard after step resolution: %v", err)
	}
	if len(dash2.DailyTrends) != 1 || dash2.DailyTrends[0].Key != "2026-12-17" || len(dash2.TodayHourlyTrends) != 1 || dash2.TodayHourlyTrends[0].Key != "2026-12-17T20" {
		t.Fatalf("expected resolved step timestamp at 2026-12-17T20, got daily=%+v hourly=%+v", dash2.DailyTrends, dash2.TodayHourlyTrends)
	}

	forkDB := filepath.Join(convRoot, "000-later-fork.db")
	forkConn := openFixtureDB(t, forkDB)
	if _, err := forkConn.Exec(`
		CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
		CREATE TABLE trajectory_metadata_blob (idx INTEGER PRIMARY KEY, data BLOB);
	`); err != nil {
		t.Fatal(err)
	}
	if _, err := forkConn.Exec("INSERT INTO trajectory_metadata_blob (idx, data) VALUES (1, ?)", pbTagBytes(2, pbTimestamp(nowUTC))); err != nil {
		t.Fatal(err)
	}
	if _, err := forkConn.Exec("INSERT INTO gen_metadata (idx, data) VALUES (0, ?)", pbGenBlob("Gemini 4 Neon", "resp-live", 0, 100_000, 0, 50_000, 0)); err != nil {
		t.Fatal(err)
	}
	_, _ = forkConn.Exec("PRAGMA wal_checkpoint(TRUNCATE)")
	_ = forkConn.Close()

	dashFork, err := svc.Dashboard("incremental")
	if err != nil {
		t.Fatalf("Dashboard with later fork: %v", err)
	}
	if len(dashFork.TodayHourlyTrends) != 1 || dashFork.TodayHourlyTrends[0].Key != "2026-12-17T20" || dashFork.TodayHourlyTrends[0].Usage.TotalTokens != 150_000 {
		t.Fatalf("expected original 20:30 UTC bucket to win cross-fork dedup, got %+v", dashFork.TodayHourlyTrends)
	}

	if err := svc.Close(); err != nil {
		t.Fatalf("svc.Close: %v", err)
	}
	if _, err := svc.Dashboard("cached"); err == nil {
		t.Fatal("expected error calling Dashboard after Close")
	}

	svcCST := tokens.NewService(tokens.ServiceOptions{
		RootDir: pluginRoot,
		Roots:   []string{convRoot},
		Now:     func() time.Time { return nowUTC },
		Loc:     cst,
	})
	defer svcCST.Close()
	dashCST, err := svcCST.Dashboard("cached")
	if err != nil {
		t.Fatalf("Dashboard in UTC+8: %v", err)
	}
	if dashCST.TodayISO != "2026-12-18" || len(dashCST.DailyTrends) != 1 || dashCST.DailyTrends[0].Key != "2026-12-18" ||
		len(dashCST.TodayHourlyTrends) != 1 || dashCST.TodayHourlyTrends[0].Key != "2026-12-18T04" {
		t.Fatalf("timezone re-bucket mismatch: today=%s daily=%+v hourly=%+v", dashCST.TodayISO, dashCST.DailyTrends, dashCST.TodayHourlyTrends)
	}

	overflowModels := `{"version":1,"models":[{"id":"Gemini-4-Neon","pricing":{"inputPerMillion":1e300,"cachedInputPerMillion":0,"outputPerMillion":1}}]}`
	if err := os.WriteFile(svcCST.UserModelsPath(), []byte(overflowModels), 0o644); err != nil {
		t.Fatal(err)
	}
	dashOverflow, err := svcCST.Dashboard("cached")
	if err != nil {
		t.Fatalf("Dashboard with overflow user/models.json: %v", err)
	}
	if dashOverflow.Catalog.Warning == "" || math.IsInf(dashOverflow.DailyTrends[0].EstimatedUSD, 0) || math.IsNaN(dashOverflow.DailyTrends[0].EstimatedUSD) {
		t.Fatalf("expected warning and finite fallback USD on overflow price, got warn=%q usd=%v", dashOverflow.Catalog.Warning, dashOverflow.DailyTrends[0].EstimatedUSD)
	}
}
