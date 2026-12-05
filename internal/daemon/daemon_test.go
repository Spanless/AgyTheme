package daemon

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Spanless/AgyTheme/internal/shared"
	"github.com/Spanless/AgyTheme/internal/updater"
)

func TestTrimLogFileIfOversized(t *testing.T) {
	p := filepath.Join(t.TempDir(), "d.log")
	var sb strings.Builder
	for i := 0; sb.Len() < 4000; i++ {
		sb.WriteString("line-")
		sb.WriteString(strings.Repeat("x", i%7))
		sb.WriteString("\n")
	}
	sb.WriteString("LAST\n")
	os.WriteFile(p, []byte(sb.String()), 0o644)
	if TrimLogFileIfOversized(p, 10_000, 100) {
		t.Fatal("under limit should not trim")
	}
	if !TrimLogFileIfOversized(p, 1000, 100) {
		t.Fatal("over limit should trim")
	}
	b, _ := os.ReadFile(p)
	s := string(b)
	lines := strings.Split(s, "\n")
	if !strings.HasPrefix(lines[0], "[Daemon] Log trimmed at ") || !strings.HasSuffix(s, "LAST\n") || len(b) > 200 {
		t.Fatalf("trimmed content %q", s)
	}
	for _, l := range lines[1 : len(lines)-1] {
		if !strings.HasPrefix(l, "line-") && l != "LAST" {
			t.Fatalf("partial line kept: %q", l)
		}
	}
	if TrimLogFileIfOversized(filepath.Join(t.TempDir(), "missing"), 1, 1) {
		t.Fatal("missing file should be no-op")
	}
}

func TestPidFile(t *testing.T) {
	if !strings.HasSuffix(PidFile(""), "agytheme-daemon-default.pid") || !strings.HasSuffix(PidFile("insiders"), "agytheme-daemon-insiders.pid") {
		t.Fatal(PidFile(""), PidFile("insiders"))
	}
}

type daemonRoundTripFunc func(*http.Request) (*http.Response, error)

func (f daemonRoundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func assertDaemonNoErr(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
}

func assertDaemonEq[T comparable](t *testing.T, label string, got, want T) {
	t.Helper()
	if got != want {
		t.Fatalf("%s: got %v, want %v", label, got, want)
	}
}

func assertDaemonAtLeast(t *testing.T, label string, got, min int64) {
	t.Helper()
	if got < min {
		t.Fatalf("%s: got %d, want >= %d", label, got, min)
	}
}

func TestRunAutoUpdateLoopSkipsNetworkWhenDisabled(t *testing.T) {
	rootDir := t.TempDir()
	userDir := filepath.Join(rootDir, "user")
	assertDaemonNoErr(t, os.MkdirAll(userDir, 0o755))
	assertDaemonNoErr(t, os.WriteFile(filepath.Join(userDir, "config.json"), []byte(`{"autoUpdate":false}`), 0o644))

	var hits atomic.Int64
	upd := updater.New(updater.Config{
		CurrentVersion: "0.3.0",
		PluginDir:      t.TempDir(),
		RootDir:        rootDir,
		HTTPClient: &http.Client{
			Transport: daemonRoundTripFunc(func(r *http.Request) (*http.Response, error) {
				hits.Add(1)
				body := []byte(`{"tag_name":"v9.0.0","assets":[]}`)
				return &http.Response{
					StatusCode:    http.StatusOK,
					Header:        http.Header{"Content-Type": []string{"application/json"}},
					Body:          io.NopCloser(bytes.NewReader(body)),
					ContentLength: int64(len(body)),
				}, nil
			}),
		},
	})

	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Millisecond)
	defer cancel()
	RunAutoUpdateLoop(ctx, rootDir, upd, 10*time.Millisecond, 25*time.Millisecond)

	assertDaemonEq(t, "network hits while autoUpdate=false", hits.Load(), int64(0))
	assertDaemonEq(t, "updater checkStatus remains empty", upd.Status().CheckStatus, "")
}

func TestRunAutoUpdateLoopChecksNetworkWhenEnabled(t *testing.T) {
	rootDir := t.TempDir()
	userDir := filepath.Join(rootDir, "user")
	assertDaemonNoErr(t, os.MkdirAll(userDir, 0o755))
	assertDaemonNoErr(t, os.WriteFile(filepath.Join(userDir, "config.json"), []byte(`{"autoUpdate":true}`), 0o644))

	var hits atomic.Int64
	upd := updater.New(updater.Config{
		CurrentVersion: "0.3.0",
		PluginDir:      t.TempDir(),
		RootDir:        rootDir,
		HTTPClient: &http.Client{
			Transport: daemonRoundTripFunc(func(r *http.Request) (*http.Response, error) {
				hits.Add(1)
				body := []byte(`{"tag_name":"v0.3.0","assets":[]}`)
				return &http.Response{
					StatusCode:    http.StatusOK,
					Header:        http.Header{"Content-Type": []string{"application/json"}},
					Body:          io.NopCloser(bytes.NewReader(body)),
					ContentLength: int64(len(body)),
				}, nil
			}),
		},
	})

	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Millisecond)
	defer cancel()
	RunAutoUpdateLoop(ctx, rootDir, upd, 10*time.Millisecond, 35*time.Millisecond)

	assertDaemonAtLeast(t, "network hits while autoUpdate=true", hits.Load(), 1)
	assertDaemonEq(t, "updater checkStatus", upd.Status().CheckStatus, "up_to_date")
}

func TestAcquirePidLockFailsWhenHeldOrUnopenable(t *testing.T) {
	lockPath := filepath.Join(t.TempDir(), "daemon.pid")
	held, _, ok, err := shared.TryAcquireInstanceLock(lockPath)
	assertDaemonNoErr(t, err)
	assertDaemonEq(t, "initial lock acquired", ok, true)
	defer held.Release()

	// Must fail with error (never return a no-op release for an unlocked dual daemon).
	rel, err := acquirePidLock(lockPath, 3, 5*time.Millisecond)
	if err == nil || rel != nil {
		t.Fatalf("expected error while lock held by same pid, got hasRelease=%v err=%v", rel != nil, err)
	}

	// Directory at lock path triggers an open error; must also fail cleanly.
	dirLock := filepath.Join(t.TempDir(), "dir-as-lock")
	assertDaemonNoErr(t, os.MkdirAll(dirLock, 0o755))
	rel2, err2 := acquirePidLock(dirLock, 2, 5*time.Millisecond)
	if err2 == nil || rel2 != nil {
		t.Fatalf("expected error for directory lock path, got hasRelease=%v err=%v", rel2 != nil, err2)
	}
}

func TestWaitForPidLockRetriesTransientErrorsAndAcquiresAfterRelease(t *testing.T) {
	// 1. Transient open error (directory blocking path) must NOT be treated as acquired.
	dirLock := filepath.Join(t.TempDir(), "blocked-lock")
	assertDaemonNoErr(t, os.MkdirAll(dirLock, 0o755))
	stopCh := make(chan os.Signal, 1)
	done := make(chan bool, 1)
	go func() {
		_, acquired := waitForPidLock(dirLock, stopCh, []time.Duration{5 * time.Millisecond})
		done <- acquired
	}()
	select {
	case acq := <-done:
		t.Fatalf("waitForPidLock returned early on open error: acquired=%v", acq)
	case <-time.After(40 * time.Millisecond):
	}
	stopCh <- os.Interrupt
	if acq := <-done; acq {
		t.Fatal("expected acquired=false after stop signal")
	}

	// 2. Waits while held and succeeds as soon as holder releases.
	lockPath := filepath.Join(t.TempDir(), "wait.pid")
	held, _, ok, err := shared.TryAcquireInstanceLock(lockPath)
	assertDaemonNoErr(t, err)
	assertDaemonEq(t, "initial lock acquired", ok, true)

	stopCh2 := make(chan os.Signal, 1)
	relCh := make(chan func(), 1)
	go func() {
		rel, acq := waitForPidLock(lockPath, stopCh2, []time.Duration{5 * time.Millisecond})
		if acq {
			relCh <- rel
		} else {
			relCh <- nil
		}
	}()
	time.Sleep(25 * time.Millisecond)
	held.Release()
	select {
	case rel := <-relCh:
		if rel == nil {
			t.Fatal("expected waitForPidLock to acquire after release")
		}
		rel()
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for waitForPidLock to acquire after release")
	}
}
