package tokens

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	currentSchemaVersion        = 2
	maxIncrementalEventKeyBatch = 512
)

const schemaV1SQL = `
CREATE TABLE IF NOT EXISTS token_meta (
	key   TEXT PRIMARY KEY,
	value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS token_items (
	item_key         TEXT PRIMARY KEY,
	scanner_version  INTEGER NOT NULL,
	fingerprint      TEXT,
	checkpoint       TEXT,
	missing_since_ms INTEGER,
	read_at_ms       INTEGER NOT NULL,
	counted_rows     INTEGER NOT NULL DEFAULT 0,
	counted_tokens   INTEGER NOT NULL DEFAULT 0,
	counted_events   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS token_events (
	item_key                TEXT NOT NULL,
	event_key               TEXT NOT NULL,
	occurred_at_ms          INTEGER NOT NULL,
	day                     TEXT NOT NULL,
	hour                    TEXT NOT NULL,
	session_id              TEXT NOT NULL,
	raw_model               TEXT NOT NULL,
	canonical_model         TEXT NOT NULL,
	input_tokens            INTEGER NOT NULL,
	cached_input_tokens     INTEGER NOT NULL,
	output_tokens           INTEGER NOT NULL,
	reasoning_output_tokens INTEGER NOT NULL,
	total_tokens            INTEGER NOT NULL,
	event_count             INTEGER NOT NULL,
	counted                 INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (item_key, event_key)
);

CREATE INDEX IF NOT EXISTS idx_token_events_key
	ON token_events (event_key, item_key, total_tokens);

CREATE INDEX IF NOT EXISTS idx_token_events_counted
	ON token_events (counted, day, canonical_model);

CREATE INDEX IF NOT EXISTS idx_token_events_counted_hour
	ON token_events (counted, hour, canonical_model);

CREATE TABLE IF NOT EXISTS token_daily_rollups (
	day                     TEXT NOT NULL,
	canonical_model         TEXT NOT NULL,
	row_count               INTEGER NOT NULL,
	input_tokens            INTEGER NOT NULL,
	cached_input_tokens     INTEGER NOT NULL,
	output_tokens           INTEGER NOT NULL,
	reasoning_output_tokens INTEGER NOT NULL,
	total_tokens            INTEGER NOT NULL,
	event_count             INTEGER NOT NULL,
	PRIMARY KEY (day, canonical_model)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS token_hourly_rollups (
	hour                    TEXT NOT NULL,
	canonical_model         TEXT NOT NULL,
	row_count               INTEGER NOT NULL,
	input_tokens            INTEGER NOT NULL,
	cached_input_tokens     INTEGER NOT NULL,
	output_tokens           INTEGER NOT NULL,
	reasoning_output_tokens INTEGER NOT NULL,
	total_tokens            INTEGER NOT NULL,
	event_count             INTEGER NOT NULL,
	PRIMARY KEY (hour, canonical_model)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS token_daily_sessions (
	day        TEXT NOT NULL,
	session_id TEXT NOT NULL,
	PRIMARY KEY (day, session_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS token_hourly_sessions (
	hour       TEXT NOT NULL,
	session_id TEXT NOT NULL,
	PRIMARY KEY (hour, session_id)
) WITHOUT ROWID;
`

type storedItem struct {
	Key            string
	ScannerVersion uint32
	Fingerprint    *string
	Checkpoint     *string
	Missing        bool
}

type eventRow struct {
	EventKey       string
	OccurredAtMs   int64
	Day            string
	Hour           string
	SessionID      string
	RawModel       string
	CanonicalModel string
	Usage          Totals
	EventCount     uint64
}

type itemWrite struct {
	Key         string
	Fingerprint string
	Checkpoint  *string
	Appended    bool
	WasMissing  bool
	Events      []eventRow
}

type batchWrite struct {
	Items   []itemWrite
	Present []string
	Missing []string
}

func (w batchWrite) empty() bool {
	return len(w.Items) == 0 && len(w.Present) == 0 && len(w.Missing) == 0
}

type store struct {
	conn *sql.DB
}

func openStore(path string) (*store, error) {
	conn, err := openStoreDB(path)
	if err != nil {
		return nil, err
	}
	if err := initStoreSchema(conn); err != nil {
		_ = conn.Close()
		return nil, err
	}
	return &store{conn: conn}, nil
}

func initStoreSchema(conn *sql.DB) error {
	var ver int
	if err := conn.QueryRow("PRAGMA user_version").Scan(&ver); err != nil {
		return err
	}
	if ver >= currentSchemaVersion {
		return nil
	}
	return withTx(conn, func(tx *sql.Tx) error {
		if ver < 1 {
			if _, err := tx.Exec(schemaV1SQL); err != nil {
				return err
			}
		} else if ver < 2 {
			if _, err := tx.Exec(`CREATE INDEX IF NOT EXISTS idx_token_events_counted_hour
				ON token_events (counted, hour, canonical_model)`); err != nil {
				return err
			}
		}
		_, err := tx.Exec(fmt.Sprintf("PRAGMA user_version = %d", currentSchemaVersion))
		return err
	})
}

func (s *store) Close() error {
	if s == nil || s.conn == nil {
		return nil
	}
	return s.conn.Close()
}

func (s *store) readSnapshot(fn func(tx *sql.Tx) error) error {
	tx, err := s.conn.BeginTx(context.Background(), &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return err
	}
	defer tx.Rollback()
	return fn(tx)
}

func (s *store) listItems() (map[string]storedItem, error) {
	rows, err := s.conn.Query(`SELECT item_key, scanner_version, fingerprint, checkpoint, missing_since_ms FROM token_items`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]storedItem{}
	for rows.Next() {
		var item storedItem
		var fp, cp sql.NullString
		var missing sql.NullInt64
		if err := rows.Scan(&item.Key, &item.ScannerVersion, &fp, &cp, &missing); err != nil {
			return nil, err
		}
		if fp.Valid {
			v := fp.String
			item.Fingerprint = &v
		}
		if cp.Valid {
			v := cp.String
			item.Checkpoint = &v
		}
		item.Missing = missing.Valid
		out[item.Key] = item
	}
	return out, rows.Err()
}

func (s *store) getMeta(key string) (string, error) {
	var val string
	err := s.conn.QueryRow("SELECT value FROM token_meta WHERE key = ?", key).Scan(&val)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return val, err
}

func parseDataSeq(raw string) uint64 {
	if raw == "" {
		return 1
	}
	v, err := strconv.ParseUint(raw, 10, 64)
	if err != nil || v == 0 {
		return 1
	}
	return v
}

func (s *store) getDataSeq() (uint64, error) {
	raw, err := s.getMeta("data_seq")
	if err != nil {
		return 0, err
	}
	return parseDataSeq(raw), nil
}

func queryDataSeqTx(tx *sql.Tx) (uint64, error) {
	var raw string
	err := tx.QueryRow("SELECT value FROM token_meta WHERE key = 'data_seq'").Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return 1, nil
	}
	if err != nil {
		return 0, err
	}
	return parseDataSeq(raw), nil
}

func bumpDataSeqTx(tx *sql.Tx) error {
	cur, err := queryDataSeqTx(tx)
	if err != nil {
		return err
	}
	return setMetaTx(tx, "data_seq", strconv.FormatUint(satAdd(cur, 1), 10))
}

func signedI64(v uint64) int64 {
	if v > 1<<63-1 {
		return 1<<63 - 1
	}
	return int64(v)
}

func localDayHour(occurredAtMs int64, loc *time.Location) (string, string) {
	if loc == nil {
		loc = time.Local
	}
	stamp := time.UnixMilli(occurredAtMs).In(loc).Format("2006-01-02T15")
	return stamp[:10], stamp
}

func timezoneSignature(loc *time.Location) string {
	if loc == nil {
		loc = time.Local
	}
	off := func(m time.Month) int {
		_, sec := time.Date(2026, m, 15, 12, 0, 0, 0, time.UTC).In(loc).Zone()
		return sec / 60
	}
	return fmt.Sprintf("%s:%d/%d", loc.String(), off(time.January), off(time.July))
}

func eventRowKey(native string) string {
	return "ag-ev-" + opaqueHash("antigravity\x00"+native)
}

func prepareEventRows(itemKey string, events []scannedEvent, reg *Registry, loc *time.Location) []eventRow {
	if len(events) == 0 {
		return nil
	}
	byKey := make(map[string]eventRow, len(events))
	for _, ev := range events {
		day, hour := localDayHour(ev.OccurredAtMs, loc)
		key := eventRowKey(ev.Key)
		raw := strings.TrimSpace(ev.Model)
		if raw == "" {
			raw = antigravityDefaultModel
		}
		cnt := ev.EventCount
		if cnt == 0 {
			cnt = 1
		}
		row := eventRow{
			EventKey:       key,
			OccurredAtMs:   ev.OccurredAtMs,
			Day:            day,
			Hour:           hour,
			SessionID:      itemKey,
			RawModel:       raw,
			CanonicalModel: reg.Normalize(raw),
			Usage:          ev.Usage,
			EventCount:     cnt,
		}
		if prev, ok := byKey[key]; !ok || row.Usage.TotalTokens > prev.Usage.TotalTokens {
			byKey[key] = row
		}
	}
	keys := make([]string, 0, len(byKey))
	for k := range byKey {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	out := make([]eventRow, 0, len(keys))
	for _, k := range keys {
		out = append(out, byKey[k])
	}
	return out
}

func (s *store) applyBatch(write batchWrite, nowMs int64, tzSig, modelSig string) error {
	if write.empty() {
		return nil
	}
	return withTx(s.conn, func(tx *sql.Tx) error {
		affectedEventKeys := map[string]struct{}{}
		affectedItems := map[string]struct{}{}
		affectedDays := map[string]struct{}{}
		affectedHours := map[string]struct{}{}
		useIncremental := true

		collectItemEvents := func(itemKey string) error {
			affectedItems[itemKey] = struct{}{}
			if !useIncremental {
				return nil
			}
			rows, err := tx.Query("SELECT event_key FROM token_events WHERE item_key = ?", itemKey)
			if err != nil {
				return err
			}
			defer rows.Close()
			for rows.Next() {
				var ek string
				if err := rows.Scan(&ek); err != nil {
					return err
				}
				affectedEventKeys[ek] = struct{}{}
				if len(affectedEventKeys) > maxIncrementalEventKeyBatch {
					useIncremental = false
					return nil
				}
			}
			return rows.Err()
		}

		for _, item := range write.Items {
			affectedItems[item.Key] = struct{}{}
			if !item.Appended || item.WasMissing {
				if err := collectItemEvents(item.Key); err != nil {
					return err
				}
			}
			for _, ev := range item.Events {
				if useIncremental {
					affectedEventKeys[ev.EventKey] = struct{}{}
					if len(affectedEventKeys) > maxIncrementalEventKeyBatch {
						useIncremental = false
					}
				}
				if ev.Day != "" {
					affectedDays[ev.Day] = struct{}{}
				}
				if ev.Hour != "" {
					affectedHours[ev.Hour] = struct{}{}
				}
			}
		}
		for _, k := range write.Present {
			if err := collectItemEvents(k); err != nil {
				return err
			}
		}
		for _, k := range write.Missing {
			if err := collectItemEvents(k); err != nil {
				return err
			}
		}

		if useIncremental && len(affectedEventKeys) > 0 {
			if err := captureEventBucketsTx(tx, affectedEventKeys, affectedItems, affectedDays, affectedHours); err != nil {
				return err
			}
		}

		upsertItem, err := tx.Prepare(`INSERT INTO token_items (
			item_key, scanner_version, fingerprint, checkpoint, missing_since_ms, read_at_ms
		) VALUES (?1, ?2, ?3, ?4, NULL, ?5)
		ON CONFLICT(item_key) DO UPDATE SET
			scanner_version  = excluded.scanner_version,
			fingerprint      = excluded.fingerprint,
			checkpoint       = excluded.checkpoint,
			missing_since_ms = NULL,
			read_at_ms       = excluded.read_at_ms`)
		if err != nil {
			return err
		}
		defer upsertItem.Close()

		deleteItemEvents, err := tx.Prepare("DELETE FROM token_events WHERE item_key = ?")
		if err != nil {
			return err
		}
		defer deleteItemEvents.Close()

		insertEv, err := tx.Prepare(`INSERT INTO token_events (
			item_key, event_key, occurred_at_ms, day, hour, session_id,
			raw_model, canonical_model, input_tokens, cached_input_tokens,
			output_tokens, reasoning_output_tokens, total_tokens, event_count, counted
		) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,0)
		ON CONFLICT(item_key, event_key) DO UPDATE SET
			occurred_at_ms          = excluded.occurred_at_ms,
			day                     = excluded.day,
			hour                    = excluded.hour,
			session_id              = excluded.session_id,
			raw_model               = excluded.raw_model,
			canonical_model         = excluded.canonical_model,
			input_tokens            = excluded.input_tokens,
			cached_input_tokens     = excluded.cached_input_tokens,
			output_tokens           = excluded.output_tokens,
			reasoning_output_tokens = excluded.reasoning_output_tokens,
			total_tokens            = excluded.total_tokens,
			event_count             = excluded.event_count,
			counted                 = 0
		WHERE excluded.total_tokens > token_events.total_tokens
		   OR (excluded.total_tokens = token_events.total_tokens AND (
		       excluded.occurred_at_ms <> token_events.occurred_at_ms OR
		       excluded.day <> token_events.day OR
		       excluded.hour <> token_events.hour OR
		       excluded.raw_model <> token_events.raw_model OR
		       excluded.canonical_model <> token_events.canonical_model OR
		       excluded.event_count <> token_events.event_count
		   ))`)
		if err != nil {
			return err
		}
		defer insertEv.Close()

		for _, item := range write.Items {
			var cp any
			if item.Checkpoint != nil {
				cp = *item.Checkpoint
			}
			if _, err := upsertItem.Exec(item.Key, antigravityScannerVersion, item.Fingerprint, cp, nowMs); err != nil {
				return err
			}
			if !item.Appended {
				if _, err := deleteItemEvents.Exec(item.Key); err != nil {
					return err
				}
			}
			for _, ev := range item.Events {
				if _, err := insertEv.Exec(
					item.Key, ev.EventKey, ev.OccurredAtMs, ev.Day, ev.Hour, ev.SessionID,
					ev.RawModel, ev.CanonicalModel,
					signedI64(ev.Usage.InputTokens), signedI64(ev.Usage.CachedInputTokens),
					signedI64(ev.Usage.OutputTokens), signedI64(ev.Usage.ReasoningOutputTokens),
					signedI64(ev.Usage.TotalTokens), signedI64(ev.EventCount),
				); err != nil {
					return err
				}
			}
		}

		if len(write.Present) > 0 {
			stmt, err := tx.Prepare("UPDATE token_items SET missing_since_ms = NULL WHERE item_key = ?")
			if err != nil {
				return err
			}
			for _, k := range write.Present {
				if _, err := stmt.Exec(k); err != nil {
					stmt.Close()
					return err
				}
			}
			stmt.Close()
		}

		if len(write.Missing) > 0 {
			stmt, err := tx.Prepare("UPDATE token_items SET missing_since_ms = COALESCE(missing_since_ms, ?1) WHERE item_key = ?2")
			if err != nil {
				return err
			}
			for _, k := range write.Missing {
				if _, err := stmt.Exec(nowMs, k); err != nil {
					stmt.Close()
					return err
				}
			}
			stmt.Close()
		}

		if useIncremental {
			if err := reconcileIncrementalRollupsTx(tx, affectedEventKeys, affectedItems, affectedDays, affectedHours); err != nil {
				return err
			}
		} else {
			if err := rebuildCountedAndRollupsTx(tx); err != nil {
				return err
			}
		}
		if err := setMetaTx(tx, "timezone", tzSig); err != nil {
			return err
		}
		if err := setMetaTx(tx, "model_registry", modelSig); err != nil {
			return err
		}
		return bumpDataSeqTx(tx)
	})
}

func sortedMapKeys(m map[string]struct{}) ([]string, string, []any) {
	keys := make([]string, 0, len(m))
	for k := range m {
		if k != "" {
			keys = append(keys, k)
		}
	}
	sort.Strings(keys)
	if len(keys) == 0 {
		return nil, "", nil
	}
	var ph strings.Builder
	args := make([]any, len(keys))
	for i, k := range keys {
		if i > 0 {
			ph.WriteByte(',')
		}
		ph.WriteByte('?')
		args[i] = k
	}
	return keys, ph.String(), args
}

func captureEventBucketsTx(
	tx *sql.Tx,
	eventKeys map[string]struct{},
	items map[string]struct{},
	days map[string]struct{},
	hours map[string]struct{},
) error {
	_, ph, args := sortedMapKeys(eventKeys)
	if len(args) == 0 {
		return nil
	}
	rows, err := tx.Query("SELECT item_key, day, hour FROM token_events WHERE event_key IN ("+ph+")", args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var ik, d, h string
		if err := rows.Scan(&ik, &d, &h); err != nil {
			return err
		}
		if ik != "" {
			items[ik] = struct{}{}
		}
		if d != "" {
			days[d] = struct{}{}
		}
		if h != "" {
			hours[h] = struct{}{}
		}
	}
	return rows.Err()
}

func reconcileIncrementalRollupsTx(
	tx *sql.Tx,
	eventKeys map[string]struct{},
	items map[string]struct{},
	days map[string]struct{},
	hours map[string]struct{},
) error {
	if len(eventKeys) > 0 {
		if err := captureEventBucketsTx(tx, eventKeys, items, days, hours); err != nil {
			return err
		}
		_, ekPH, ekArgs := sortedMapKeys(eventKeys)
		if _, err := tx.Exec("UPDATE token_events SET counted = 0 WHERE event_key IN ("+ekPH+") AND counted <> 0", ekArgs...); err != nil {
			return err
		}
		rankSQL := `
			WITH ranked AS (
				SELECT e.rowid AS rid,
				       ROW_NUMBER() OVER (
				           PARTITION BY e.event_key
				           ORDER BY (i.missing_since_ms IS NOT NULL) ASC,
				                    e.total_tokens DESC,
				                    e.occurred_at_ms ASC,
				                    e.item_key ASC
				       ) AS rn
				FROM token_events AS e
				JOIN token_items AS i ON i.item_key = e.item_key
				WHERE e.event_key IN (` + ekPH + `)
			)
			UPDATE token_events
			SET counted = 1
			WHERE rowid IN (SELECT rid FROM ranked WHERE rn = 1)`
		if _, err := tx.Exec(rankSQL, ekArgs...); err != nil {
			return err
		}
	}

	if _, itemPH, itemArgs := sortedMapKeys(items); len(itemArgs) > 0 {
		if _, err := tx.Exec("UPDATE token_items SET counted_rows = 0, counted_tokens = 0, counted_events = 0 WHERE item_key IN ("+itemPH+")", itemArgs...); err != nil {
			return err
		}
		updItemsSQL := `
			UPDATE token_items
			SET counted_rows   = agg.rows,
			    counted_tokens = agg.tokens,
			    counted_events = agg.events
			FROM (
				SELECT item_key,
				       COUNT(*) AS rows,
				       SUM(total_tokens) AS tokens,
				       SUM(event_count) AS events
				FROM token_events
				WHERE item_key IN (` + itemPH + `) AND counted = 1
				GROUP BY item_key
			) AS agg
			WHERE token_items.item_key = agg.item_key`
		if _, err := tx.Exec(updItemsSQL, itemArgs...); err != nil {
			return err
		}
	}

	if _, dayPH, dayArgs := sortedMapKeys(days); len(dayArgs) > 0 {
		if _, err := tx.Exec("DELETE FROM token_daily_rollups WHERE day IN ("+dayPH+")", dayArgs...); err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT INTO token_daily_rollups
			SELECT day, canonical_model, COUNT(*),
			       SUM(input_tokens), SUM(cached_input_tokens),
			       SUM(output_tokens), SUM(reasoning_output_tokens),
			       SUM(total_tokens), SUM(event_count)
			FROM token_events
			WHERE counted = 1 AND day IN (`+dayPH+`)
			GROUP BY day, canonical_model`, dayArgs...); err != nil {
			return err
		}
		if _, err := tx.Exec("DELETE FROM token_daily_sessions WHERE day IN ("+dayPH+")", dayArgs...); err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT INTO token_daily_sessions
			SELECT DISTINCT day, session_id
			FROM token_events
			WHERE counted = 1 AND day IN (`+dayPH+`)`, dayArgs...); err != nil {
			return err
		}
	}

	if _, hourPH, hourArgs := sortedMapKeys(hours); len(hourArgs) > 0 {
		if _, err := tx.Exec("DELETE FROM token_hourly_rollups WHERE hour IN ("+hourPH+")", hourArgs...); err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT INTO token_hourly_rollups
			SELECT hour, canonical_model, COUNT(*),
			       SUM(input_tokens), SUM(cached_input_tokens),
			       SUM(output_tokens), SUM(reasoning_output_tokens),
			       SUM(total_tokens), SUM(event_count)
			FROM token_events
			WHERE counted = 1 AND hour IN (`+hourPH+`)
			GROUP BY hour, canonical_model`, hourArgs...); err != nil {
			return err
		}
		if _, err := tx.Exec("DELETE FROM token_hourly_sessions WHERE hour IN ("+hourPH+")", hourArgs...); err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT INTO token_hourly_sessions
			SELECT DISTINCT hour, session_id
			FROM token_events
			WHERE counted = 1 AND hour IN (`+hourPH+`)`, hourArgs...); err != nil {
			return err
		}
	}
	return nil
}

func (s *store) syncMetadata(reg *Registry, loc *time.Location) (bool, error) {
	wantTZ := timezoneSignature(loc)
	wantReg := reg.Fingerprint()
	curTZ, err := s.getMeta("timezone")
	if err != nil {
		return false, err
	}
	curReg, err := s.getMeta("model_registry")
	if err != nil {
		return false, err
	}
	tzChanged := curTZ != "" && curTZ != wantTZ
	regChanged := curReg != "" && curReg != wantReg
	if !tzChanged && !regChanged {
		if curTZ == "" || curReg == "" {
			return false, withTx(s.conn, func(tx *sql.Tx) error {
				if err := setMetaTx(tx, "timezone", wantTZ); err != nil {
					return err
				}
				return setMetaTx(tx, "model_registry", wantReg)
			})
		}
		return false, nil
	}
	err = withTx(s.conn, func(tx *sql.Tx) error {
		if tzChanged {
			rows, err := tx.Query("SELECT rowid, occurred_at_ms FROM token_events")
			if err != nil {
				return err
			}
			type bucketUpd struct {
				rowid int64
				day   string
				hour  string
			}
			var updates []bucketUpd
			for rows.Next() {
				var rid, ms int64
				if err := rows.Scan(&rid, &ms); err != nil {
					rows.Close()
					return err
				}
				day, hour := localDayHour(ms, loc)
				updates = append(updates, bucketUpd{rowid: rid, day: day, hour: hour})
			}
			if err := rows.Err(); err != nil {
				_ = rows.Close()
				return err
			}
			if err := rows.Close(); err != nil {
				return err
			}
			upd, err := tx.Prepare("UPDATE token_events SET day = ?1, hour = ?2 WHERE rowid = ?3")
			if err != nil {
				return err
			}
			for _, u := range updates {
				if _, err := upd.Exec(u.day, u.hour, u.rowid); err != nil {
					upd.Close()
					return err
				}
			}
			upd.Close()
		}
		if regChanged {
			rows, err := tx.Query("SELECT DISTINCT raw_model FROM token_events")
			if err != nil {
				return err
			}
			var rawModels []string
			for rows.Next() {
				var m string
				if err := rows.Scan(&m); err != nil {
					rows.Close()
					return err
				}
				rawModels = append(rawModels, m)
			}
			if err := rows.Err(); err != nil {
				_ = rows.Close()
				return err
			}
			if err := rows.Close(); err != nil {
				return err
			}
			upd, err := tx.Prepare("UPDATE token_events SET canonical_model = ?1 WHERE raw_model = ?2 AND canonical_model <> ?1")
			if err != nil {
				return err
			}
			for _, raw := range rawModels {
				canonical := reg.Normalize(raw)
				if _, err := upd.Exec(canonical, raw); err != nil {
					upd.Close()
					return err
				}
			}
			upd.Close()
		}
		if err := rebuildCountedAndRollupsTx(tx); err != nil {
			return err
		}
		if err := setMetaTx(tx, "timezone", wantTZ); err != nil {
			return err
		}
		if err := setMetaTx(tx, "model_registry", wantReg); err != nil {
			return err
		}
		return bumpDataSeqTx(tx)
	})
	return err == nil, err
}

func (s *store) clearRetained() error {
	return withTx(s.conn, func(tx *sql.Tx) error {
		if _, err := tx.Exec(`DELETE FROM token_events WHERE item_key IN (SELECT item_key FROM token_items WHERE missing_since_ms IS NOT NULL)`); err != nil {
			return err
		}
		if _, err := tx.Exec(`DELETE FROM token_items WHERE missing_since_ms IS NOT NULL`); err != nil {
			return err
		}
		if err := rebuildCountedAndRollupsTx(tx); err != nil {
			return err
		}
		return bumpDataSeqTx(tx)
	})
}

func setMetaTx(tx *sql.Tx, key, value string) error {
	_, err := tx.Exec(`INSERT INTO token_meta (key, value) VALUES (?1, ?2)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value`, key, value)
	return err
}

const sqlRebuildCountedAndRollups = `
UPDATE token_events SET counted = 0 WHERE counted <> 0;

WITH ranked AS (
	SELECT e.rowid AS rid,
	       ROW_NUMBER() OVER (
	           PARTITION BY e.event_key
	           ORDER BY (i.missing_since_ms IS NOT NULL) ASC,
	                    e.total_tokens DESC,
	                    e.occurred_at_ms ASC,
	                    e.item_key ASC
	       ) AS rn
	FROM token_events AS e
	JOIN token_items AS i ON i.item_key = e.item_key
)
UPDATE token_events
SET counted = 1
WHERE rowid IN (SELECT rid FROM ranked WHERE rn = 1);

UPDATE token_items
SET counted_rows = 0, counted_tokens = 0, counted_events = 0;

UPDATE token_items
SET counted_rows   = agg.rows,
    counted_tokens = agg.tokens,
    counted_events = agg.events
FROM (
	SELECT item_key,
	       COUNT(*) AS rows,
	       SUM(total_tokens) AS tokens,
	       SUM(event_count) AS events
	FROM token_events
	WHERE counted = 1
	GROUP BY item_key
) AS agg
WHERE token_items.item_key = agg.item_key;

DELETE FROM token_daily_rollups;
INSERT INTO token_daily_rollups
SELECT day, canonical_model, COUNT(*),
       SUM(input_tokens), SUM(cached_input_tokens),
       SUM(output_tokens), SUM(reasoning_output_tokens),
       SUM(total_tokens), SUM(event_count)
FROM token_events
WHERE counted = 1
GROUP BY day, canonical_model;

DELETE FROM token_hourly_rollups;
INSERT INTO token_hourly_rollups
SELECT hour, canonical_model, COUNT(*),
       SUM(input_tokens), SUM(cached_input_tokens),
       SUM(output_tokens), SUM(reasoning_output_tokens),
       SUM(total_tokens), SUM(event_count)
FROM token_events
WHERE counted = 1 AND hour <> ''
GROUP BY hour, canonical_model;

DELETE FROM token_daily_sessions;
INSERT INTO token_daily_sessions
SELECT DISTINCT day, session_id
FROM token_events
WHERE counted = 1;

DELETE FROM token_hourly_sessions;
INSERT INTO token_hourly_sessions
SELECT DISTINCT hour, session_id
FROM token_events
WHERE counted = 1 AND hour <> '';
`

func rebuildCountedAndRollupsTx(tx *sql.Tx) error {
	_, err := tx.Exec(sqlRebuildCountedAndRollups)
	return err
}

type rollupRecord struct {
	Bucket         string
	CanonicalModel string
	Usage          Totals
	Calls          uint64
}

func queryRollupTable(tx *sql.Tx, table, bucketCol, minBucket string) ([]rollupRecord, error) {
	query := fmt.Sprintf(`SELECT %s, canonical_model, input_tokens, cached_input_tokens,
		output_tokens, reasoning_output_tokens, total_tokens, event_count
		FROM %s`, bucketCol, table)
	var args []any
	if minBucket != "" {
		query += fmt.Sprintf(" WHERE %s >= ?", bucketCol)
		args = append(args, minBucket)
	}
	query += fmt.Sprintf(" ORDER BY %s ASC, canonical_model ASC", bucketCol)
	rows, err := tx.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []rollupRecord
	for rows.Next() {
		var r rollupRecord
		var in, cached, outT, reas, tot, calls int64
		if err := rows.Scan(&r.Bucket, &r.CanonicalModel, &in, &cached, &outT, &reas, &tot, &calls); err != nil {
			return nil, err
		}
		r.Usage = Totals{
			InputTokens:           uint64(max(in, 0)),
			CachedInputTokens:     uint64(max(cached, 0)),
			OutputTokens:          uint64(max(outT, 0)),
			ReasoningOutputTokens: uint64(max(reas, 0)),
			TotalTokens:           uint64(max(tot, 0)),
		}
		r.Calls = uint64(max(calls, 0))
		out = append(out, r)
	}
	return out, rows.Err()
}

func querySessionCounts(tx *sql.Tx, table, bucketCol, minBucket string) (map[string]uint64, error) {
	query := fmt.Sprintf("SELECT %s, COUNT(*) FROM %s", bucketCol, table)
	var args []any
	if minBucket != "" {
		query += fmt.Sprintf(" WHERE %s >= ?", bucketCol)
		args = append(args, minBucket)
	}
	query += fmt.Sprintf(" GROUP BY %s", bucketCol)
	rows, err := tx.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]uint64{}
	for rows.Next() {
		var b string
		var cnt int64
		if err := rows.Scan(&b, &cnt); err != nil {
			return nil, err
		}
		out[b] = uint64(max(cnt, 0))
	}
	return out, rows.Err()
}

func queryDistinctWindowSessions(tx *sql.Tx, todayISO, day7, day30 string) (map[string]uint64, error) {
	out := map[string]uint64{"today": 0, "7d": 0, "30d": 0, "all": 0}
	queries := []struct {
		key  string
		sql  string
		args []any
	}{
		{"today", "SELECT COUNT(DISTINCT session_id) FROM token_daily_sessions WHERE day = ?", []any{todayISO}},
		{"7d", "SELECT COUNT(DISTINCT session_id) FROM token_daily_sessions WHERE day >= ? AND day <= ?", []any{day7, todayISO}},
		{"30d", "SELECT COUNT(DISTINCT session_id) FROM token_daily_sessions WHERE day >= ? AND day <= ?", []any{day30, todayISO}},
		{"all", "SELECT COUNT(DISTINCT session_id) FROM token_daily_sessions WHERE day <= ?", []any{todayISO}},
	}
	for _, q := range queries {
		var n int64
		if err := tx.QueryRow(q.sql, q.args...).Scan(&n); err != nil {
			return nil, err
		}
		out[q.key] = uint64(max(n, 0))
	}
	return out, nil
}

func queryRetained(tx *sql.Tx) (*RetainedSummary, error) {
	var items, tokens, calls int64
	var earliest sql.NullInt64
	err := tx.QueryRow(`SELECT COUNT(*), COALESCE(SUM(counted_tokens), 0), COALESCE(SUM(counted_events), 0), MIN(missing_since_ms)
		FROM token_items
		WHERE missing_since_ms IS NOT NULL AND counted_rows > 0`).Scan(&items, &tokens, &calls, &earliest)
	if err != nil {
		return nil, err
	}
	if items <= 0 || tokens <= 0 {
		return nil, nil
	}
	res := &RetainedSummary{
		Items:       uint64(items),
		TotalTokens: uint64(tokens),
		Calls:       uint64(calls),
	}
	if earliest.Valid {
		v := earliest.Int64
		res.MissingSinceMs = &v
	}
	return res, nil
}

func queryUnmappedRawModels(tx *sql.Tx, reg *Registry) ([]string, error) {
	rows, err := tx.Query(`SELECT DISTINCT raw_model, canonical_model FROM token_events WHERE counted = 1 ORDER BY raw_model ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	seen := map[string]bool{}
	var out []string
	for rows.Next() {
		var raw, canonical string
		if err := rows.Scan(&raw, &canonical); err != nil {
			return nil, err
		}
		if reg.IsMapped(canonical) {
			continue
		}
		if !seen[raw] {
			seen[raw] = true
			out = append(out, raw)
		}
	}
	return out, rows.Err()
}
