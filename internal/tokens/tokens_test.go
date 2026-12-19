package tokens_test

import (
	"database/sql"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/Spanless/AgyTheme/internal/shared"
	"github.com/Spanless/AgyTheme/internal/tokens"
	_ "modernc.org/sqlite"
)

func redirectTrashForTokensTest(t *testing.T) {
	t.Helper()
	trashDir := t.TempDir()
	var mu sync.Mutex
	seq := 0
	t.Cleanup(shared.SetTrashFuncForTest(func(absPath string) error {
		mu.Lock()
		seq++
		n := seq
		mu.Unlock()
		return os.Rename(absPath, filepath.Join(trashDir, strconv.Itoa(n)+"-"+filepath.Base(absPath)))
	}))
}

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
		t.Fatal(err)
	}
	if _, err := conn.Exec("PRAGMA journal_mode = WAL"); err != nil {
		_ = conn.Close()
		t.Fatal(err)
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
		t.Fatal(err)
	}
	for i, r := range rows {
		if _, err := conn.Exec("INSERT OR REPLACE INTO gen_metadata (idx, data) VALUES (?, ?)", r.idx, r.blob); err != nil {
			t.Fatal(err)
		}
		if len(r.stepMeta) > 0 {
			if _, err := conn.Exec("INSERT OR REPLACE INTO steps (idx, metadata) VALUES (?, ?)", i+1, r.stepMeta); err != nil {
				t.Fatal(err)
			}
		}
	}
	_, _ = conn.Exec("PRAGMA wal_checkpoint(TRUNCATE)")
}

func TestAntigravityScanDedupIncrementalAndRetained(t *testing.T) {
	redirectTrashForTokensTest(t)
	loc := time.FixedZone("UTC+8", 8*3600)
	now := time.Date(2026, 12, 17, 18, 0, 0, 0, loc)
	todayT1 := time.Date(2026, 12, 17, 10, 15, 0, 0, loc)
	todayT2 := time.Date(2026, 12, 17, 14, 30, 0, 0, loc)
	ydayT := time.Date(2026, 12, 16, 11, 0, 0, 0, loc)

	pluginRoot := filepath.Join(t.TempDir(), "plugin_data")
	convRoot := filepath.Join(t.TempDir(), "conversations")
	db1 := filepath.Join(convRoot, "conv-a.db")
	db2 := filepath.Join(convRoot, "conv-b-fork.db")

	writeConversationFixture(t, db1, []fixtureRow{
		{idx: 0, blob: pbGenBlob("Gemini 4 Neon (High)", "resp-shared", 100_000, 100_000, 800_000, 20_000, 30_000), stepMeta: pbStepMetaByResp(todayT1, "resp-shared")},
		{idx: 1, blob: pbGenBlob("Custom-Unmapped-Model", "", 50_000, 50_000, 0, 10_000, 0), stepMeta: pbStepMetaByGenIdx(ydayT, 1)},
	})
	writeConversationFixture(t, db2, []fixtureRow{
		{idx: 0, blob: pbGenBlob("Gemini 4 Neon (High)", "resp-shared", 100_000, 100_000, 800_000, 20_000, 30_000), stepMeta: pbStepMetaByResp(todayT1, "resp-shared")},
		{idx: 1, blob: pbGenBlob("Claude Opus 4.6 (Thinking)", "resp-opus-1", 0, 200_000, 800_000, 40_000, 60_000), stepMeta: pbStepMetaByResp(todayT2, "resp-opus-1")},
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
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(pluginRoot, "user", "models.json")); err != nil {
		t.Fatal(err)
	}
	if len(dash.DailyTrends) != 2 || dash.DailyTrends[0].Usage.TotalTokens != 110_000 || dash.DailyTrends[1].Usage.TotalTokens != 2_150_000 || dash.DailyTrends[1].Calls != 2 {
		t.Fatalf("unexpected daily trends: %+v", dash.DailyTrends)
	}
	if math.Abs(dash.DailyTrends[1].EstimatedUSD-5.37) > 0.0001 || !slices.Contains(dash.Catalog.UnmappedModels, "Custom-Unmapped-Model") {
		t.Fatalf("unexpected pricing or unmapped report: usd=%.6f unmapped=%v", dash.DailyTrends[1].EstimatedUSD, dash.Catalog.UnmappedModels)
	}

	// Incremental append on active WAL conversation DB.
	laterT := time.Date(2026, 12, 17, 16, 0, 0, 0, loc)
	conn := openFixtureDB(t, db2)
	_, _ = conn.Exec("INSERT INTO gen_metadata (idx, data) VALUES (?, ?)", 2, pbGenBlob("Claude Opus 4.6", "resp-opus-2", 0, 100_000, 0, 20_000, 0))
	_, _ = conn.Exec("INSERT INTO steps (idx, metadata) VALUES (?, ?)", 3, pbStepMetaByResp(laterT, "resp-opus-2"))
	_, _ = conn.Exec("PRAGMA wal_checkpoint(TRUNCATE)")
	_ = conn.Close()

	dash2, err := svc.Dashboard("incremental")
	if err != nil || dash2.DailyTrends[1].Usage.TotalTokens != 2_270_000 || dash2.DailyTrends[1].Calls != 3 {
		t.Fatalf("incremental append mismatch: err=%v day=%+v", err, dash2.DailyTrends[1])
	}

	// Deleted conversation enters Retained ledger until ClearRetained purges only non-shared events.
	if err := shared.MoveToTrash(db2); err != nil {
		t.Fatal(err)
	}
	dashRet, err := svc.Dashboard("incremental")
	if err != nil || dashRet.Retained == nil || dashRet.Retained.Items != 1 || dashRet.Retained.TotalTokens != 1_220_000 {
		t.Fatalf("expected retained usage, got err=%v ret=%+v", err, dashRet.Retained)
	}
	dashCleared, err := svc.ClearRetained()
	if err != nil || dashCleared.Retained != nil || dashCleared.DailyTrends[1].Usage.TotalTokens != 1_050_000 {
		t.Fatalf("unexpected state after ClearRetained: err=%v ret=%+v day=%+v", err, dashCleared.Retained, dashCleared.DailyTrends[1])
	}
}

func TestModelRegistryOverlayFallbackAndNormalizationContract(t *testing.T) {
	redirectTrashForTokensTest(t)
	now := time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC)
	pluginRoot := filepath.Join(t.TempDir(), "plugin_data")
	convRoot := filepath.Join(t.TempDir(), "conversations")
	writeConversationFixture(t, filepath.Join(convRoot, "conv.db"), []fixtureRow{
		{idx: 0, blob: pbGenBlob("My-Internal-Model", "r1", 0, 1_000_000, 0, 1_000_000, 0), stepMeta: pbStepMetaByResp(now, "r1")},
		{idx: 1, blob: pbGenBlob("gemini neon (xhigh)", "r2", 0, 1_000_000, 0, 0, 0), stepMeta: pbStepMetaByResp(now, "r2")},
	})
	if err := os.WriteFile(filepath.Join(convRoot, "corrupt.db"), []byte("not sqlite"), 0o644); err != nil {
		t.Fatal(err)
	}

	svc := tokens.NewService(tokens.ServiceOptions{
		RootDir: pluginRoot,
		Roots:   []string{convRoot},
		Now:     func() time.Time { return now },
		Loc:     time.UTC,
	})
	defer svc.Close()

	userJSON := `{
  "version": 1,
  "models": [
    {"id": "gemini-4-neon", "displayName": "Gemini 4 Neon Custom", "provider": "Google", "variants": ["Gemini 4 Neon"], "pricing": {"inputPerMillion": 10.0, "cachedInputPerMillion": 1.0, "outputPerMillion": 20.0}},
    {"id": "my-internal", "displayName": "My Internal", "provider": "Custom", "variants": ["My-Internal-Model"], "pricing": {"inputPerMillion": 2.0, "cachedInputPerMillion": 0.2, "outputPerMillion": 4.0}}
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
	if err != nil || dash.ScanWarnings != 1 || dash.Catalog.OverriddenCnt != 2 || math.Abs(dash.DailyTrends[0].EstimatedUSD-16.0) > 0.0001 {
		t.Fatalf("unexpected user overlay dashboard: err=%v warn=%d cat=%+v trends=%+v", err, dash.ScanWarnings, dash.Catalog, dash.DailyTrends)
	}

	// Corrupt or overflow user/models.json falls back safely to built-in rates without crashing or NaN/Inf.
	for _, badBody := range []string{"{bad json", `{"version":1,"models":[{"id":"gemini-4-neon","pricing":{"inputPerMillion":1e300,"cachedInputPerMillion":0,"outputPerMillion":1}}]}`} {
		if err := os.WriteFile(modelsPath, []byte(badBody), 0o644); err != nil {
			t.Fatal(err)
		}
		dWarn, err := svc.Dashboard("cached")
		if err != nil || dWarn.Catalog.Warning == "" || math.Abs(dWarn.DailyTrends[0].EstimatedUSD-3.0) > 0.0001 {
			t.Fatalf("expected safe built-in fallback on invalid models.json, got err=%v cat=%+v usd=%v", err, dWarn.Catalog, dWarn.DailyTrends[0].EstimatedUSD)
		}
	}

	// Trashing models.json re-seeds clean defaults; non-ErrNotExist stat failure never clobbers.
	if err := shared.MoveToTrash(modelsPath); err != nil {
		t.Fatal(err)
	}
	if dClean, err := svc.Dashboard("cached"); err != nil || dClean.Catalog.Warning != "" || dClean.Catalog.OverriddenCnt != 0 {
		t.Fatalf("expected re-seeded clean catalog, got err=%v cat=%+v", err, dClean.Catalog)
	}
	if seeded, err := tokens.EnsureUserModelsFile("invalid\x00models.json"); err == nil || seeded {
		t.Fatalf("expected non-NotExist stat error to abort seeding, got seeded=%v err=%v", seeded, err)
	}

	reg := tokens.LoadRegistry(modelsPath)
	cases := []struct {
		raw      string
		wantID   string
		wantName string
		mapped   bool
	}{
		{"Claude Opus 5.5 (Thinking) (High)", "claude-opus-5-5", "Claude Opus 5.5", true},
		{"antigravity:Claude Opus 5.5 (High)", "claude-opus-5-5", "Claude Opus 5.5", true},
		{"claude-opus-4-6-thinking (high)", "claude-opus-4-6", "Claude Opus 4.6", true},
		{"claude-sonnet-4-5-20250929", "claude-sonnet-4-5", "Claude Sonnet 4.5", true},
		{"models/gemini-3.8-flash", "gemini-3.8-flash", "Gemini 3.8 Flash", true},
		{"GPT-5.4 (High)", "gpt-5.4", "GPT-5.4", true},
		{"Orchestrator (Neon)", "gemini-4-neon", "Gemini 4 Neon", true},
		{"gemini neon (xhigh)", "gemini-4-neon", "Gemini 4 Neon", true},
		{"google/gemini_neon (x-high)", "gemini-4-neon", "Gemini 4 Neon", true},
		{"gemini carbon (high)", "gemini-4-carbon", "Gemini 4 Carbon", true},
		{"gemini hydrogen (high)", "gemini-4-hydrogen", "Gemini 4 Hydrogen", true},
		{"gemini helium (high)", "gemini-helium", "Gemini Helium", true},
		{"Gemini 4 Helium (XHigh)", "gemini-helium", "Gemini Helium", true},
		{"gemini lithium (xhigh)", "gemini lithium (xhigh)", "Gemini Lithium (XHigh)", false},
		{"gpt-6-mini (xhigh)", "gpt-6-mini (xhigh)", "GPT-6 Mini (XHigh)", false},
		{"antigravity-unknown", "antigravity-unknown", "Unknown", false},
	}
	for _, tc := range cases {
		got := reg.Normalize(tc.raw)
		gotName := reg.DisplayName(got)
		_, priced := reg.Price(got, tokens.Totals{InputTokens: 1_000_000})
		if got != tc.wantID || gotName != tc.wantName || reg.IsMapped(got) != tc.mapped || priced != tc.mapped {
			t.Fatalf("Normalize(%q) = (%q, %q, mapped=%v, priced=%v), want (%q, %q, %v)",
				tc.raw, got, gotName, reg.IsMapped(got), priced, tc.wantID, tc.wantName, tc.mapped)
		}
	}
}

func TestCheckpointResolutionTimezoneAndContainmentInvariants(t *testing.T) {
	redirectTrashForTokensTest(t)
	wdGuard := t.TempDir()
	origWD, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chdir(wdGuard); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chdir(origWD) })

	if _, err := tokens.NewService(tokens.ServiceOptions{RootDir: "   "}).Dashboard("incremental"); err == nil {
		t.Fatal("expected error when RootDir is empty")
	}
	if entries, err := os.ReadDir(wdGuard); err != nil || len(entries) != 0 {
		t.Fatalf("empty RootDir leaked files into CWD: %v", entries)
	}

	utc := time.UTC
	cst := time.FixedZone("Asia/Shanghai", 8*3600)
	createdT := time.Date(2026, 12, 10, 12, 0, 0, 0, utc)
	stepT := time.Date(2026, 12, 17, 20, 30, 0, 0, utc)
	nowUTC := time.Date(2026, 12, 17, 22, 0, 0, 0, utc)

	pluginRoot := filepath.Join(t.TempDir(), "plugin#root")
	convRoot := filepath.Join(t.TempDir(), "conversations")
	convDB := filepath.Join(convRoot, "live.db")

	conn := openFixtureDB(t, convDB)
	_, _ = conn.Exec(`
		CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
		CREATE TABLE steps (idx INTEGER PRIMARY KEY, metadata BLOB);
		CREATE TABLE trajectory_metadata_blob (idx INTEGER PRIMARY KEY, data BLOB);
	`)
	_, _ = conn.Exec("INSERT INTO trajectory_metadata_blob (idx, data) VALUES (1, ?)", pbTagBytes(2, pbTimestamp(createdT)))
	for i, b := range [][]byte{
		{0x80, 0x80, 0x80},
		{0x0a, 0x7f, 0x01, 0x02},
		pbGenBlob("Gemini 4 Neon", "resp-live", 0, 100_000, 0, 50_000, 0),
	} {
		_, _ = conn.Exec("INSERT INTO gen_metadata (idx, data) VALUES (?, ?)", i, b)
	}
	_, _ = conn.Exec("PRAGMA wal_checkpoint(TRUNCATE)")
	_ = conn.Close()

	svc := tokens.NewService(tokens.ServiceOptions{
		RootDir: pluginRoot,
		Roots:   []string{convRoot},
		Now:     func() time.Time { return nowUTC },
		Loc:     utc,
	})
	dash1, err := svc.Dashboard("incremental")
	if err != nil || len(dash1.DailyTrends) != 1 || dash1.DailyTrends[0].Key != "2026-12-10" {
		t.Fatalf("expected trajectory creation date fallback, got err=%v trends=%+v", err, dash1.DailyTrends)
	}

	conn = openFixtureDB(t, convDB)
	_, _ = conn.Exec("INSERT INTO steps (idx, metadata) VALUES (1, ?)", pbStepMetaByResp(stepT, "resp-live"))
	_ = conn.Close()

	dash2, err := svc.Dashboard("incremental")
	if err != nil || len(dash2.TodayHourlyTrends) != 1 || dash2.TodayHourlyTrends[0].Key != "2026-12-17T20" {
		t.Fatalf("expected resolved step timestamp at 2026-12-17T20, got err=%v hourly=%+v", err, dash2.TodayHourlyTrends)
	}
	_ = svc.Close()

	// Reopening in UTC+8 re-buckets stored UTC epoch timestamps into local date 2026-12-18T04.
	svcCST := tokens.NewService(tokens.ServiceOptions{
		RootDir: pluginRoot,
		Roots:   []string{convRoot},
		Now:     func() time.Time { return nowUTC },
		Loc:     cst,
	})
	defer svcCST.Close()
	dashCST, err := svcCST.Dashboard("cached")
	if err != nil || dashCST.TodayISO != "2026-12-18" || len(dashCST.TodayHourlyTrends) != 1 || dashCST.TodayHourlyTrends[0].Key != "2026-12-18T04" {
		t.Fatalf("timezone re-bucket mismatch: err=%v today=%s hourly=%+v", err, dashCST.TodayISO, dashCST.TodayHourlyTrends)
	}
}
