package tokens

import (
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

const storeBusyTimeout = 10 * time.Second

func storeDSN(path string, busy time.Duration) string {
	return fmt.Sprintf(
		"%s?_pragma=busy_timeout(%d)&_pragma=foreign_keys(1)&_pragma=synchronous(NORMAL)&_pragma=cache_size(-16000)&_pragma=temp_store(MEMORY)&_txlock=immediate",
		sqliteFileURI(path),
		busy.Milliseconds(),
	)
}

func openStoreDB(path string) (*sql.DB, error) {
	if parent := filepath.Dir(path); parent != "" {
		if err := os.MkdirAll(parent, 0o700); err != nil {
			return nil, err
		}
	}
	conn, err := sql.Open("sqlite", storeDSN(path, storeBusyTimeout))
	if err != nil {
		return nil, err
	}
	if err := conn.Ping(); err != nil {
		_ = conn.Close()
		return nil, err
	}
	_, _ = conn.Exec("PRAGMA journal_mode = WAL")
	conn.SetMaxIdleConns(2)
	conn.SetMaxOpenConns(4)
	return conn, nil
}

func companionJournalExists(path string) bool {
	for _, suffix := range []string{"-wal", "-shm", "-journal"} {
		if _, err := os.Stat(path + suffix); err == nil || !errors.Is(err, os.ErrNotExist) {
			return true
		}
	}
	return false
}

// External Antigravity DBs must open strictly read-only without mutating journal mode or creating missing files.
// Closed WAL databases (with no active -wal/-shm/-journal companion) use immutable=1 so SQLite never leaves
// orphan 0-byte -wal / 32KB -shm files in conversations/.
func openReadOnlyDB(path string) (*sql.DB, error) {
	flags := "?mode=ro"
	if !companionJournalExists(path) {
		flags += "&immutable=1"
	}
	dsn := sqliteFileURI(path) + flags + "&_pragma=query_only(1)&_pragma=busy_timeout(5000)&_pragma=cache_size(-8000)&_pragma=temp_store(MEMORY)"
	conn, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	conn.SetMaxOpenConns(1)
	if err := conn.Ping(); err != nil {
		_ = conn.Close()
		return nil, err
	}
	return conn, nil
}

func sqliteFileURI(path string) string {
	if abs, err := filepath.Abs(path); err == nil {
		path = abs
	}
	slashed := filepath.ToSlash(path)
	if !strings.HasPrefix(slashed, "/") {
		slashed = "/" + slashed
	}
	return (&url.URL{Scheme: "file", Path: slashed}).String()
}

func withTx(conn *sql.DB, fn func(*sql.Tx) error) error {
	tx, err := conn.Begin()
	if err != nil {
		return err
	}
	if err := fn(tx); err != nil {
		_ = tx.Rollback()
		return err
	}
	return tx.Commit()
}
