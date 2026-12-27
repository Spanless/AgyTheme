package tokens_test

import (
	"bytes"
	"database/sql"
	"encoding/binary"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/Spanless/AgyTheme/internal/testkit"
	"github.com/Spanless/AgyTheme/internal/tokens"
)

const model = "Claude Opus 4.6"

func num(field, v uint64) []byte {
	return binary.AppendUvarint(binary.AppendUvarint(nil, field<<3), v)
}

func msg(field uint64, parts ...[]byte) []byte {
	var body []byte
	for _, p := range parts {
		body = append(body, p...)
	}
	return append(binary.AppendUvarint(binary.AppendUvarint(nil, field<<3|2), uint64(len(body))), body...)
}

// reply is one stored model reply. Its tokens are input + output.
func reply(id string, step, input, output uint64) []byte {
	usage := msg(4, num(2, input), num(3, output), num(9, output), msg(11, []byte(id)))
	return append(msg(1, usage, msg(21, []byte(model))), msg(3, binary.AppendUvarint(nil, step))...)
}

func stamp(at time.Time) []byte { return msg(1, num(1, uint64(at.Unix()))) }

type conversation struct {
	t    *testing.T
	path string
	*sql.DB
}

func open(t *testing.T, dir, name string) conversation {
	t.Helper()
	path := filepath.Join(dir, name)
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	c := conversation{t, path, db}
	c.run("PRAGMA journal_mode = WAL")
	c.run("CREATE TABLE IF NOT EXISTS gen_metadata (idx INTEGER PRIMARY KEY, data BLOB)")
	c.run("CREATE TABLE IF NOT EXISTS steps (idx INTEGER PRIMARY KEY, metadata BLOB)")
	return c
}

func (c conversation) run(query string, args ...any) {
	c.t.Helper()
	if _, err := c.Exec(query, args...); err != nil {
		c.t.Fatal(err)
	}
}

// add stores reply number step. A zero time leaves out the step, as while the reply is still being written.
func (c conversation) add(step uint64, id string, input, output uint64, at time.Time) {
	c.t.Helper()
	c.run("INSERT INTO gen_metadata VALUES (?, ?)", step, reply(id, step, input, output))
	if !at.IsZero() {
		c.run("INSERT INTO steps VALUES (?, ?)", step, stamp(at))
	}
}

func service(t *testing.T, root, conversations string, now *time.Time, loc *time.Location) *tokens.Service {
	s := tokens.NewService(tokens.ServiceOptions{RootDir: root, Roots: []string{conversations}, Now: func() time.Time { return *now }, Loc: loc})
	t.Cleanup(func() { _ = s.Close() })
	return s
}

func perDay(t *testing.T, d *tokens.DashboardData, err error) map[string]uint64 {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
	days := map[string]uint64{}
	for _, p := range d.DailyTrends {
		days[p.Key] = p.Usage.TotalTokens
	}
	return days
}

func expect(t *testing.T, what string, got map[string]uint64, want map[string]uint64) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("%s: %v, want %v", what, got, want)
	}
	for day, n := range want {
		if got[day] != n {
			t.Fatalf("%s: %v, want %v", what, got, want)
		}
	}
}

func TestUsageCountsEveryReplyOnce(t *testing.T) {
	testkit.Isolate(t)
	now := time.Date(2026, 3, 11, 18, 0, 0, 0, time.UTC)
	yesterday, today := now.AddDate(0, 0, -1), now.Add(-2*time.Hour)
	dir := t.TempDir()
	first := open(t, dir, "first.db")
	first.add(1, "old", 50, 5, yesterday)
	first.add(2, "shared", 100, 10, today)
	// A fork copies the replies it started from.
	fork := open(t, dir, "fork.db")
	fork.add(1, "shared", 100, 10, today)
	fork.add(2, "own", 200, 20, today)
	s := service(t, t.TempDir(), dir, &now, time.UTC)

	d, err := s.Dashboard("incremental")
	expect(t, "first scan", perDay(t, d, err), map[string]uint64{"2026-03-10": 55, "2026-03-11": 330})
	fork.add(3, "later", 300, 30, today)
	d, err = s.Dashboard("incremental")
	expect(t, "new reply", perDay(t, d, err), map[string]uint64{"2026-03-10": 55, "2026-03-11": 660})
	d, err = s.Dashboard("full")
	expect(t, "full scan", perDay(t, d, err), map[string]uint64{"2026-03-10": 55, "2026-03-11": 660})

	// Usage of a conversation that is gone stays until the user clears it.
	fork.run("PRAGMA wal_checkpoint(TRUNCATE)")
	if err := fork.Close(); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(fork.path, filepath.Join(t.TempDir(), "fork.db")); err != nil {
		t.Fatal(err)
	}
	d, err = s.Dashboard("incremental")
	expect(t, "conversation gone", perDay(t, d, err), map[string]uint64{"2026-03-10": 55, "2026-03-11": 660})
	d, err = s.ClearRetained()
	expect(t, "cleared", perDay(t, d, err), map[string]uint64{"2026-03-10": 55, "2026-03-11": 110})
}

func TestResumedConversationCountsOnTheDayOfTheReply(t *testing.T) {
	testkit.Isolate(t)
	zone := time.FixedZone("UTC+8", 8*3600)
	monday := time.Date(2026, 3, 9, 21, 0, 0, 0, zone)
	now := monday
	dir, root := t.TempDir(), t.TempDir()

	// Closed WAL DB without companion -wal/-shm files must be scanned read-only (immutable=1) without spawning -wal/-shm.
	closed := open(t, dir, "closed.db")
	closed.add(1, "closed-mon", 40, 5, monday)
	closed.run("PRAGMA wal_checkpoint(TRUNCATE)")
	if err := closed.Close(); err != nil {
		t.Fatal(err)
	}

	c := open(t, dir, "resumed.db")
	c.run("PRAGMA wal_autocheckpoint = 0")
	c.run("INSERT INTO gen_metadata VALUES (1, ?)", append(reply("monday", 2, 100, 10), bytes.Repeat([]byte{0}, 4096)...))
	c.run("INSERT INTO steps VALUES (2, ?)", stamp(monday))
	s, peer := service(t, root, dir, &now, zone), service(t, root, dir, &now, zone)
	d, err := s.Dashboard("incremental")
	expect(t, "monday", perDay(t, d, err), map[string]uint64{"2026-03-09": 155})
	peerD, err := peer.Dashboard("incremental")
	if err != nil || peerD.Cursor == "" {
		t.Fatalf("peer initial: %v", err)
	}
	for _, suffix := range []string{"-wal", "-shm"} {
		if _, err := os.Stat(closed.path + suffix); !os.IsNotExist(err) {
			t.Errorf("closed DB scan spawned %s", suffix)
		}
	}
	if again, err := s.DashboardSince("incremental", d.Cursor); err != nil || !again.Unchanged {
		t.Errorf("nothing happened, but the numbers were read again: %v", err)
	}

	// Next morning: compact row 1 (shrinking total table bytes) and append gen_metadata idx=2 referencing step=11 before step 11 exists.
	now = time.Date(2026, 3, 10, 7, 30, 0, 0, zone)
	c.run("UPDATE gen_metadata SET data = ? WHERE idx = 1", reply("monday", 2, 100, 10))
	c.run("INSERT INTO gen_metadata VALUES (2, ?)", reply("tuesday", 11, 200, 20))
	if err := os.Chtimes(c.path+"-wal", now, now); err != nil {
		t.Fatal(err)
	}
	d, err = s.DashboardSince("incremental", d.Cursor)
	want := map[string]uint64{"2026-03-09": 155, "2026-03-10": 220}
	expect(t, "reply in progress", perDay(t, d, err), want)
	if peerNext, err := peer.DashboardSince("incremental", peerD.Cursor); err != nil || peerNext.Unchanged {
		t.Errorf("peer cursor did not invalidate across processes: %v %+v", err, peerNext)
	}

	// Step 11 commits in hour 06 via GeneratorMetadata.stepIndices=[11] -> steps.idx=11, then an in-place tail retry replaces responseID.
	c.run("INSERT INTO steps VALUES (11, ?)", stamp(now.Add(-time.Hour)))
	d, err = s.DashboardSince("incremental", d.Cursor)
	expect(t, "reply finished", perDay(t, d, err), want)
	if len(d.TodayHourlyTrends) != 1 || d.TodayHourlyTrends[0].Key != "2026-03-10T06" {
		t.Errorf("hours: %+v", d.TodayHourlyTrends)
	}
	c.run("UPDATE gen_metadata SET data = ? WHERE idx = 2", reply("tuesday-retry", 11, 250, 25))
	d, err = s.DashboardSince("incremental", d.Cursor)
	retried := map[string]uint64{"2026-03-09": 155, "2026-03-10": 275}
	expect(t, "tail retry dedup", perDay(t, d, err), retried)
	dFull, err := s.Dashboard("full")
	expect(t, "full matches incremental", perDay(t, dFull, err), retried)

	// Days follow the user's time zone. In UTC both replies fall on Monday.
	dUTC, err := service(t, root, dir, &now, time.UTC).Dashboard("cached")
	expect(t, "in UTC", perDay(t, dUTC, err), map[string]uint64{"2026-03-09": 430})

	// Advancing local clock across midnight invalidates cursor and resets Today without DB writes.
	now = time.Date(2026, 3, 11, 0, 5, 0, 0, zone)
	if dNext, err := s.DashboardSince("incremental", d.Cursor); err != nil || dNext.Unchanged || dNext.TodayISO != "2026-03-11" || len(dNext.TodayHourlyTrends) != 0 {
		t.Errorf("midnight rollover: err=%v unchanged=%v today=%s hourly=%+v", err, dNext.Unchanged, dNext.TodayISO, dNext.TodayHourlyTrends)
	}
}

func TestBrokenPriceFileFallsBackToBuiltInPrices(t *testing.T) {
	testkit.Isolate(t)
	now := time.Date(2026, 3, 11, 18, 0, 0, 0, time.UTC)
	dir := t.TempDir()
	open(t, dir, "c.db").add(1, "r", 1_000_000, 0, now)
	s := service(t, t.TempDir(), dir, &now, time.UTC)
	cost := func(mode string) (float64, string) {
		t.Helper()
		d, err := s.Dashboard(mode)
		if err != nil || len(d.DailyTrends) != 1 {
			t.Fatalf("%v %+v", err, d)
		}
		return d.DailyTrends[0].EstimatedUSD, d.Catalog.Warning
	}
	builtIn, warning := cost("incremental")
	if builtIn <= 0 || warning != "" {
		t.Fatalf("built-in price %v, warning %q", builtIn, warning)
	}
	price := func(input string) string {
		return `{"version":1,"models":[{"id":"claude-opus-4-6","displayName":"Mine","provider":"Me","variants":["` + model + `"],` +
			`"pricing":{"inputPerMillion":` + input + `,"cachedInputPerMillion":0,"outputPerMillion":1}}]}`
	}
	for _, tc := range []struct {
		file string
		want float64
		warn bool
	}{
		{price("1234"), 1234, false},
		{"{", builtIn, true},
		{price("1e300"), builtIn, true},
	} {
		testkit.Write(t, filepath.Dir(s.UserModelsPath()), map[string]string{filepath.Base(s.UserModelsPath()): tc.file})
		if got, warning := cost("cached"); got != tc.want || (warning != "") != tc.warn {
			t.Errorf("%s: cost %v, want %v; warning %q", tc.file, got, tc.want, warning)
		}
		if raw, _ := os.ReadFile(s.UserModelsPath()); string(raw) != tc.file {
			t.Errorf("the user's price file was rewritten to %q", raw)
		}
	}
}
