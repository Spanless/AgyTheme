package updater

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/Spanless/AgyTheme/internal/installer"
	"github.com/Spanless/AgyTheme/internal/shared"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func makeResponse(status int, body []byte, ct string) *http.Response {
	h := make(http.Header)
	if ct != "" {
		h.Set("Content-Type", ct)
	}
	return &http.Response{
		StatusCode:    status,
		Header:        h,
		Body:          io.NopCloser(bytes.NewReader(body)),
		ContentLength: int64(len(body)),
	}
}

func buildReleaseZip(t *testing.T, entries map[string]string) ([]byte, string) {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, content := range entries {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	raw := buf.Bytes()
	sum := sha256.Sum256(raw)
	return raw, hex.EncodeToString(sum[:])
}

func TestCompareVersion(t *testing.T) {
	if CompareVersion("v0.5.0", "0.4.0") != 1 {
		t.Fatal("expected 0.5.0 > 0.4.0")
	}
	if CompareVersion("0.4.0", "v0.4.0") != 0 {
		t.Fatal("expected equal versions")
	}
	if CompareVersion("0.5.0-rc.1", "0.5.0") != -1 {
		t.Fatal("expected prerelease < release")
	}
	if CompareVersion("0.3.9", "0.4.0") != -1 {
		t.Fatal("expected 0.3.9 < 0.4.0")
	}
	if CompareVersion("0.5.0-rc.10", "0.5.0-rc.2") != 1 {
		t.Fatal("expected numeric prerelease rc.10 > rc.2")
	}
	if CompareVersion("0.5.0-alpha.1", "0.5.0-alpha.beta") != -1 {
		t.Fatal("expected numeric prerelease identifier < non-numeric")
	}
	if CompareVersion("0.5.0-alpha", "0.5.0-alpha.1") != -1 {
		t.Fatal("expected shorter prerelease < longer prerelease")
	}
}

func TestCheckHandlesNoRelease(t *testing.T) {
	u := New(Config{
		CurrentVersion: "0.4.0",
		PluginDir:      t.TempDir(),
		RootDir:        t.TempDir(),
		GOOS:           "darwin",
		GOARCH:         "arm64",
		HTTPClient: &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				return makeResponse(http.StatusNotFound, []byte(`{"message":"Not Found"}`), "application/json"), nil
			}),
		},
	})
	res := u.Check(context.Background())
	if res.Status != "no_release" || res.UpdateAvailable || res.Error != "" {
		t.Fatalf("unexpected result: %+v", res)
	}
}

func TestApplyDownloadsVerifiesReplacesAndRollsBack(t *testing.T) {
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	pluginDir := t.TempDir()
	rootDir := t.TempDir()
	binPath := filepath.Join(pluginDir, "bin", "agytheme")
	if err := os.MkdirAll(filepath.Dir(binPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(binPath, []byte("old-binary-v040"), 0o755); err != nil {
		t.Fatal(err)
	}
	initState := bundle.InstallState{
		Version:  "0.4.0",
		Features: map[string]bool{"theme": true, "i18n": false, "metrics": true, "fixes": true},
	}
	if err := os.WriteFile(filepath.Join(rootDir, "state.json"), shared.MarshalPretty(initState, "  "), 0o644); err != nil {
		t.Fatal(err)
	}

	zipBytes, zipHash := buildReleaseZip(t, map[string]string{
		"agytheme/bin/agytheme-darwin-arm64": "new-binary-v050",
		"agytheme/plugin.json":               `{"name":"agytheme","version":"0.5.0"}`,
		"agytheme/SKILL.md":                  "# AgyTheme 0.5.0",
	})
	assetName := "AgyTheme-0.5.0-darwin-universal.zip"
	sumsBody := zipHash + "  " + assetName + "\n"
	relJSON, _ := json.Marshal(map[string]any{
		"tag_name": "v0.5.0",
		"body":     "## 更新内容\n- 新增设置弹窗\n- 优化更新体验",
		"html_url": "https://github.com/Spanless/AgyTheme/releases/tag/v0.5.0",
		"assets": []map[string]string{
			{"name": assetName, "browser_download_url": "https://github.com/Spanless/AgyTheme/releases/download/v0.5.0/" + assetName},
			{"name": "SHA256SUMS", "browser_download_url": "https://github.com/Spanless/AgyTheme/releases/download/v0.5.0/SHA256SUMS"},
		},
	})

	postSwapCalls := 0
	u := New(Config{
		CurrentVersion: "0.4.0",
		PluginDir:      pluginDir,
		RootDir:        rootDir,
		GOOS:           "darwin",
		GOARCH:         "arm64",
		PostSwap:       func(newBin, r string) { postSwapCalls++ },
		HTTPClient: &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				switch {
				case strings.HasSuffix(r.URL.Path, "/releases/latest"):
					return makeResponse(http.StatusOK, relJSON, "application/json"), nil
				case strings.HasSuffix(r.URL.Path, "/"+assetName):
					return makeResponse(http.StatusOK, zipBytes, "application/zip"), nil
				case strings.HasSuffix(r.URL.Path, "/SHA256SUMS"):
					return makeResponse(http.StatusOK, []byte(sumsBody), "text/plain"), nil
				default:
					return makeResponse(http.StatusNotFound, nil, ""), nil
				}
			}),
		},
	})

	if err := u.Apply(context.Background()); err != nil {
		t.Fatalf("Apply failed: %v", err)
	}
	if postSwapCalls != 1 {
		t.Fatalf("expected 1 postSwap call, got %d", postSwapCalls)
	}
	gotBin, _ := os.ReadFile(binPath)
	if string(gotBin) != "new-binary-v050" {
		t.Fatalf("unexpected binary content: %q", string(gotBin))
	}
	gotPrev, _ := os.ReadFile(binPath + ".prev")
	if string(gotPrev) != "old-binary-v040" {
		t.Fatalf("unexpected backup content: %q", string(gotPrev))
	}
	var st bundle.InstallState
	if !shared.ReadJSONFile(filepath.Join(rootDir, "state.json"), &st) {
		t.Fatal("missing state.json")
	}
	if st.Version != "0.5.0" || st.PrevVersion != "0.4.0" || st.Features["i18n"] != false || !st.Features["theme"] {
		t.Fatalf("unexpected state.json after update: %+v", st)
	}
	if !shared.FileExists(filepath.Join(pluginDir, "sidecars", "agytheme", "sidecar.json")) {
		t.Fatal("sidecar.json was not written")
	}

	rb, err := u.Rollback()
	if err != nil {
		t.Fatalf("Rollback failed: %v", err)
	}
	if rb.Version != "0.4.0" || rb.PrevVersion != "0.5.0" {
		t.Fatalf("unexpected rollback result: %+v", rb)
	}
	gotBin, _ = os.ReadFile(binPath)
	if string(gotBin) != "old-binary-v040" {
		t.Fatalf("rollback did not restore old binary: %q", string(gotBin))
	}
}

func TestApplyRejectsChecksumMismatchWithoutTouchingBinary(t *testing.T) {
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	pluginDir := t.TempDir()
	rootDir := t.TempDir()
	binPath := filepath.Join(pluginDir, "bin", "agytheme")
	if err := os.MkdirAll(filepath.Dir(binPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(binPath, []byte("original"), 0o755); err != nil {
		t.Fatal(err)
	}

	zipBytes, _ := buildReleaseZip(t, map[string]string{
		"agytheme/bin/agytheme-darwin-arm64": "tampered",
	})
	assetName := "AgyTheme-0.5.0-darwin-universal.zip"
	badSums := strings.Repeat("0", 64) + "  " + assetName + "\n"
	relJSON, _ := json.Marshal(map[string]any{
		"tag_name": "v0.5.0",
		"assets": []map[string]string{
			{"name": assetName, "browser_download_url": "https://github.com/Spanless/AgyTheme/releases/download/v0.5.0/" + assetName},
			{"name": "SHA256SUMS", "browser_download_url": "https://github.com/Spanless/AgyTheme/releases/download/v0.5.0/SHA256SUMS"},
		},
	})

	u := New(Config{
		CurrentVersion: "0.4.0",
		PluginDir:      pluginDir,
		RootDir:        rootDir,
		GOOS:           "darwin",
		GOARCH:         "arm64",
		HTTPClient: &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				switch {
				case strings.HasSuffix(r.URL.Path, "/releases/latest"):
					return makeResponse(http.StatusOK, relJSON, "application/json"), nil
				case strings.HasSuffix(r.URL.Path, "/"+assetName):
					return makeResponse(http.StatusOK, zipBytes, "application/zip"), nil
				case strings.HasSuffix(r.URL.Path, "/SHA256SUMS"):
					return makeResponse(http.StatusOK, []byte(badSums), "text/plain"), nil
				default:
					return makeResponse(http.StatusNotFound, nil, ""), nil
				}
			}),
		},
	})

	if err := u.Apply(context.Background()); err == nil {
		t.Fatal("expected checksum mismatch error")
	}
	gotBin, _ := os.ReadFile(binPath)
	if string(gotBin) != "original" {
		t.Fatalf("binary modified on failed checksum: %q", string(gotBin))
	}
}

func TestCheckRejectsInvalidSemverTag(t *testing.T) {
	u := New(Config{
		CurrentVersion: "0.4.0",
		PluginDir:      t.TempDir(),
		RootDir:        t.TempDir(),
		GOOS:           "darwin",
		GOARCH:         "arm64",
		HTTPClient: &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				return makeResponse(http.StatusOK, []byte(`{"tag_name":"v../evil","assets":[]}`), "application/json"), nil
			}),
		},
	})
	res := u.Check(context.Background())
	if res.Status != "error" || res.UpdateAvailable {
		t.Fatalf("expected error for invalid semver tag, got %+v", res)
	}
}

func TestCheckAndAutoApplyRespectsToggleAndRollback(t *testing.T) {
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	pluginDir := t.TempDir()
	rootDir := t.TempDir()
	binPath := filepath.Join(pluginDir, "bin", "agytheme")
	if err := os.MkdirAll(filepath.Dir(binPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(binPath, []byte("old-v040"), 0o755); err != nil {
		t.Fatal(err)
	}
	initState := bundle.InstallState{Version: "0.4.0", Features: map[string]bool{"theme": true}}
	if err := os.WriteFile(filepath.Join(rootDir, "state.json"), shared.MarshalPretty(initState, "  "), 0o644); err != nil {
		t.Fatal(err)
	}

	zipBytes, zipHash := buildReleaseZip(t, map[string]string{
		"agytheme/bin/agytheme-darwin-arm64": "new-v050",
		"agytheme/plugin.json":               `{"name":"agytheme","version":"0.5.0"}`,
		"agytheme/SKILL.md":                  "# AgyTheme 0.5.0",
	})
	assetName := "AgyTheme-0.5.0-darwin-universal.zip"
	sumsBody := zipHash + "  " + assetName + "\n"
	relJSON, _ := json.Marshal(map[string]any{
		"tag_name": "v0.5.0",
		"body":     "auto update release",
		"html_url": "https://github.com/Spanless/AgyTheme/releases/tag/v0.5.0",
		"assets": []map[string]string{
			{"name": assetName, "browser_download_url": "https://github.com/Spanless/AgyTheme/releases/download/v0.5.0/" + assetName},
			{"name": "SHA256SUMS", "browser_download_url": "https://github.com/Spanless/AgyTheme/releases/download/v0.5.0/SHA256SUMS"},
		},
	})

	swapped := make(chan string, 4)
	u := New(Config{
		CurrentVersion: "0.4.0",
		PluginDir:      pluginDir,
		RootDir:        rootDir,
		GOOS:           "darwin",
		GOARCH:         "arm64",
		PostSwap:       func(newBin, _ string) { swapped <- newBin },
		HTTPClient: &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				switch {
				case strings.HasSuffix(r.URL.Path, "/releases/latest"):
					return makeResponse(http.StatusOK, relJSON, "application/json"), nil
				case strings.HasSuffix(r.URL.Path, "/"+assetName):
					return makeResponse(http.StatusOK, zipBytes, "application/zip"), nil
				case strings.HasSuffix(r.URL.Path, "/SHA256SUMS"):
					return makeResponse(http.StatusOK, []byte(sumsBody), "text/plain"), nil
				default:
					return makeResponse(http.StatusNotFound, nil, ""), nil
				}
			}),
		},
	})

	// Disabled: detects update but does not auto-apply.
	res := u.CheckAndAutoApply(context.Background(), false)
	if !res.UpdateAvailable || u.Status().Phase != "idle" {
		t.Fatalf("expected idle updateAvailable with autoApply=false, got res=%+v status=%+v", res, u.Status())
	}

	// Enabled: auto-applies silently and swaps binary.
	u.CheckAndAutoApply(context.Background(), true)
	select {
	case <-swapped:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for auto-apply post-swap")
	}
	gotBin, _ := os.ReadFile(binPath)
	if string(gotBin) != "new-v050" {
		t.Fatalf("binary=%q after auto-apply, want new-v050", string(gotBin))
	}

	// Wait briefly for post-swap status finalization, then roll back.
	deadline := time.Now().Add(2 * time.Second)
	for u.Status().Phase != "done" && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if _, err := u.Rollback(); err != nil {
		t.Fatalf("rollback failed: %v", err)
	}
	<-swapped

	// After rollback from 0.5.0, auto-apply must not silently re-apply 0.5.0.
	u.CheckAndAutoApply(context.Background(), true)
	if u.Status().Phase != "idle" {
		t.Fatalf("expected rollback version 0.5.0 to be skipped by auto-apply, got %+v", u.Status())
	}
}

func assertUpdNoErr(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
}

func assertUpdErrContains(t *testing.T, err error, sub string) {
	t.Helper()
	if err == nil {
		t.Fatalf("expected error containing %q, got nil", sub)
	}
	if !strings.Contains(err.Error(), sub) {
		t.Fatalf("error %q does not contain %q", err.Error(), sub)
	}
}

func assertUpdEq[T comparable](t *testing.T, label string, got, want T) {
	t.Helper()
	if got != want {
		t.Fatalf("%s: got %v, want %v", label, got, want)
	}
}

func assertUpdFileContent(t *testing.T, path, want string) {
	t.Helper()
	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	if string(got) != want {
		t.Fatalf("%s content=%q, want %q", path, string(got), want)
	}
}

func assertUpdFileMissing(t *testing.T, path string) {
	t.Helper()
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("expected %s not to exist, err=%v", path, err)
	}
}

func releaseTransport(assetName string, relJSON, zipBytes []byte, sumsBody string) http.RoundTripper {
	return roundTripFunc(func(r *http.Request) (*http.Response, error) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/releases/latest"):
			return makeResponse(http.StatusOK, relJSON, "application/json"), nil
		case strings.HasSuffix(r.URL.Path, "/"+assetName):
			return makeResponse(http.StatusOK, zipBytes, "application/zip"), nil
		case strings.HasSuffix(r.URL.Path, "/SHA256SUMS"):
			return makeResponse(http.StatusOK, []byte(sumsBody), "text/plain"), nil
		default:
			return makeResponse(http.StatusNotFound, nil, ""), nil
		}
	})
}

func makeReleaseJSON(t *testing.T, tag, assetName string) []byte {
	t.Helper()
	b, err := json.Marshal(map[string]any{
		"tag_name": tag,
		"html_url": "https://github.com/Spanless/AgyTheme/releases/tag/" + tag,
		"assets": []map[string]string{
			{"name": assetName, "browser_download_url": "https://github.com/Spanless/AgyTheme/releases/download/" + tag + "/" + assetName},
			{"name": "SHA256SUMS", "browser_download_url": "https://github.com/Spanless/AgyTheme/releases/download/" + tag + "/SHA256SUMS"},
		},
	})
	assertUpdNoErr(t, err)
	return b
}

func TestBackgroundCheckSkipsNetworkWhenDisabled(t *testing.T) {
	hits := 0
	u := New(Config{
		CurrentVersion: "0.4.0",
		PluginDir:      t.TempDir(),
		RootDir:        t.TempDir(),
		HTTPClient: &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				hits++
				return makeResponse(http.StatusOK, []byte(`{"tag_name":"v0.5.0","assets":[]}`), "application/json"), nil
			}),
		},
	})

	_, ran := u.BackgroundCheck(context.Background(), false)
	assertUpdEq(t, "ran when disabled", ran, false)
	assertUpdEq(t, "http hits when disabled", hits, 0)
}

func TestApplyExtractsSkillReferencesAndSkipsTraversal(t *testing.T) {
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	pluginDir := t.TempDir()
	rootDir := t.TempDir()
	binPath := filepath.Join(pluginDir, "bin", "agytheme")
	assertUpdNoErr(t, os.MkdirAll(filepath.Dir(binPath), 0o755))
	assertUpdNoErr(t, os.WriteFile(binPath, []byte("old-v040"), 0o755))
	refsDir := filepath.Join(pluginDir, "skills", "agytheme", "references")
	assertUpdNoErr(t, os.MkdirAll(refsDir, 0o755))
	assertUpdNoErr(t, os.WriteFile(filepath.Join(refsDir, "cli.md"), []byte("# stale cli"), 0o644))
	assertUpdNoErr(t, os.WriteFile(filepath.Join(refsDir, "obsolete.md"), []byte("# remove me"), 0o644))

	zipBytes, zipHash := buildReleaseZip(t, map[string]string{
		"agytheme/bin/agytheme-darwin-arm64":                  "new-v050",
		"agytheme/plugin.json":                                `{"name":"agytheme","version":"0.5.0"}`,
		"agytheme/README.md":                                  "# AgyTheme 0.5.0",
		"agytheme/assets/logo.svg":                            "<svg/>",
		"agytheme/SKILL.md":                                   "# fallback skill",
		"agytheme/skills/agytheme/SKILL.md":                   "# preferred skill",
		"agytheme/skills/agytheme/references/cli.md":          "# CLI reference",
		"agytheme/skills/agytheme/references/troubleshoot.md": "# Troubleshooting",
		"agytheme/skills/agytheme/references/../escape.md":    "# evil",
	})
	assetName := "AgyTheme-0.5.0-darwin-universal.zip"
	u := New(Config{
		CurrentVersion: "0.4.0",
		PluginDir:      pluginDir,
		RootDir:        rootDir,
		GOOS:           "darwin",
		GOARCH:         "arm64",
		PostSwap:       func(_, _ string) {},
		HTTPClient:     &http.Client{Transport: releaseTransport(assetName, makeReleaseJSON(t, "v0.5.0", assetName), zipBytes, zipHash+"  "+assetName+"\n")},
	})

	assertUpdNoErr(t, u.Apply(context.Background()))
	assertUpdFileContent(t, filepath.Join(pluginDir, "skills", "agytheme", "SKILL.md"), "# preferred skill")
	assertUpdFileContent(t, filepath.Join(refsDir, "cli.md"), "# CLI reference")
	assertUpdFileContent(t, filepath.Join(refsDir, "troubleshoot.md"), "# Troubleshooting")
	assertUpdFileMissing(t, filepath.Join(refsDir, "obsolete.md"))
	assertUpdFileMissing(t, filepath.Join(pluginDir, "skills", "agytheme", "escape.md"))
}

func TestApplyFailsClearlyWhenMetadataEntryExceedsLimit(t *testing.T) {
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	pluginDir := t.TempDir()
	rootDir := t.TempDir()
	binPath := filepath.Join(pluginDir, "bin", "agytheme")
	assertUpdNoErr(t, os.MkdirAll(filepath.Dir(binPath), 0o755))
	assertUpdNoErr(t, os.WriteFile(binPath, []byte("original-v040"), 0o755))

	zipBytes, zipHash := buildReleaseZip(t, map[string]string{
		"agytheme/bin/agytheme-darwin-arm64": "new-v050",
		"agytheme/plugin.json":               strings.Repeat("x", (1<<20)+64),
	})
	assetName := "AgyTheme-0.5.0-darwin-universal.zip"
	u := New(Config{
		CurrentVersion: "0.4.0",
		PluginDir:      pluginDir,
		RootDir:        rootDir,
		GOOS:           "darwin",
		GOARCH:         "arm64",
		PostSwap:       func(_, _ string) {},
		HTTPClient:     &http.Client{Transport: releaseTransport(assetName, makeReleaseJSON(t, "v0.5.0", assetName), zipBytes, zipHash+"  "+assetName+"\n")},
	})

	err := u.Apply(context.Background())
	assertUpdErrContains(t, err, "plugin.json")
	assertUpdEq(t, "status phase", u.Status().Phase, "error")
	assertUpdFileContent(t, binPath, "original-v040")
}

func TestApplyFailsClearlyAndRestoresBinaryOnMetadataWriteError(t *testing.T) {
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	pluginDir := t.TempDir()
	rootDir := t.TempDir()
	binPath := filepath.Join(pluginDir, "bin", "agytheme")
	assertUpdNoErr(t, os.MkdirAll(filepath.Dir(binPath), 0o755))
	assertUpdNoErr(t, os.WriteFile(binPath, []byte("original-v040"), 0o755))
	// A directory at plugin.json forces WriteFileAtomic to fail across all platforms.
	assertUpdNoErr(t, os.MkdirAll(filepath.Join(pluginDir, "plugin.json"), 0o755))

	zipBytes, zipHash := buildReleaseZip(t, map[string]string{
		"agytheme/bin/agytheme-darwin-arm64": "new-v050",
		"agytheme/plugin.json":               `{"name":"agytheme","version":"0.5.0"}`,
	})
	assetName := "AgyTheme-0.5.0-darwin-universal.zip"
	u := New(Config{
		CurrentVersion: "0.4.0",
		PluginDir:      pluginDir,
		RootDir:        rootDir,
		GOOS:           "darwin",
		GOARCH:         "arm64",
		PostSwap:       func(_, _ string) {},
		HTTPClient:     &http.Client{Transport: releaseTransport(assetName, makeReleaseJSON(t, "v0.5.0", assetName), zipBytes, zipHash+"  "+assetName+"\n")},
	})

	err := u.Apply(context.Background())
	assertUpdErrContains(t, err, "plugin.json")
	assertUpdEq(t, "status phase", u.Status().Phase, "error")
	assertUpdFileContent(t, binPath, "original-v040")
}

func TestSwapStateVersionsAndRollbackMetadataSync(t *testing.T) {
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	pluginDir := t.TempDir()
	rootDir := t.TempDir()
	binPath := installer.PluginBinary(pluginDir)
	prevPath := installer.PluginPrevBinary(pluginDir)
	assertUpdNoErr(t, os.MkdirAll(filepath.Dir(binPath), 0o755))

	buildPrev := exec.Command("go", "build", "-ldflags", "-X github.com/Spanless/AgyTheme.Version=0.4.1", "-o", prevPath, "../../cmd/agytheme")
	out, err := buildPrev.CombinedOutput()
	assertUpdNoErr(t, wrapBuildErr(err, out))
	assertUpdNoErr(t, os.WriteFile(binPath, []byte("current-v050"), 0o755))
	assertUpdNoErr(t, os.WriteFile(filepath.Join(pluginDir, "plugin.json"), []byte(`{"version":"0.5.0"}`), 0o644))
	refsDir := filepath.Join(pluginDir, "skills", "agytheme", "references")
	assertUpdNoErr(t, os.MkdirAll(refsDir, 0o755))
	assertUpdNoErr(t, os.WriteFile(filepath.Join(refsDir, "stale-future.md"), []byte("# future only"), 0o644))
	initState := bundle.InstallState{Version: "0.5.0", PrevVersion: "0.4.1"}
	assertUpdNoErr(t, os.WriteFile(filepath.Join(rootDir, "state.json"), shared.MarshalPretty(initState, "  "), 0o644))

	u := New(Config{
		CurrentVersion: "0.5.0",
		PluginDir:      pluginDir,
		RootDir:        rootDir,
		GOOS:           runtime.GOOS,
		GOARCH:         runtime.GOARCH,
		PostSwap:       func(_, _ string) {},
	})

	rb, err := u.Rollback()
	assertUpdNoErr(t, err)
	assertUpdEq(t, "rollback version", rb.Version, "0.4.1")
	assertUpdEq(t, "rollback prevVersion", rb.PrevVersion, "0.5.0")
	assertUpdEq(t, "rollback metadataSynced", rb.MetadataSynced, true)

	var manifest map[string]any
	rawManifest, err := os.ReadFile(filepath.Join(pluginDir, "plugin.json"))
	assertUpdNoErr(t, err)
	assertUpdNoErr(t, json.Unmarshal(rawManifest, &manifest))
	assertUpdEq(t, "plugin.json restored version", manifest["version"], any("0.4.1"))
	assertUpdEq(t, "customization ref synced", shared.FileExists(filepath.Join(refsDir, "customization.md")), true)
	assertUpdEq(t, "theme-authoring ref synced", shared.FileExists(filepath.Join(refsDir, "theme-authoring.md")), true)
	assertUpdEq(t, "troubleshooting ref synced", shared.FileExists(filepath.Join(refsDir, "troubleshooting.md")), true)
	assertUpdFileMissing(t, filepath.Join(refsDir, "stale-future.md"))

	var st bundle.InstallState
	assertUpdEq(t, "state.json readable", shared.ReadJSONFile(filepath.Join(rootDir, "state.json"), &st), true)
	assertUpdEq(t, "state.json swapped version", st.Version, "0.4.1")
	assertUpdEq(t, "state.json swapped prevVersion", st.PrevVersion, "0.5.0")
}

func wrapBuildErr(err error, out []byte) error {
	if err == nil {
		return nil
	}
	return &buildErr{err: err, out: string(out)}
}

type buildErr struct {
	err error
	out string
}

func (e *buildErr) Error() string { return e.err.Error() + ": " + e.out }

func TestApplyRunsPostSwapAfterDoneAndPersistsRollbackGuardAcrossUpdaters(t *testing.T) {
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	pluginDir := t.TempDir()
	rootDir := t.TempDir()
	binPath := filepath.Join(pluginDir, "bin", "agytheme")
	assertUpdNoErr(t, os.MkdirAll(filepath.Dir(binPath), 0o755))
	assertUpdNoErr(t, os.WriteFile(binPath, []byte("old-v040"), 0o755))
	initState := bundle.InstallState{Version: "0.4.0"}
	assertUpdNoErr(t, os.WriteFile(filepath.Join(rootDir, "state.json"), shared.MarshalPretty(initState, "  "), 0o644))

	zipBytes, zipHash := buildReleaseZip(t, map[string]string{
		"agytheme/bin/agytheme-darwin-arm64": "new-v050",
		"agytheme/plugin.json":               `{"name":"agytheme","version":"0.5.0"}`,
	})
	assetName := "AgyTheme-0.5.0-darwin-universal.zip"
	rt := releaseTransport(assetName, makeReleaseJSON(t, "v0.5.0", assetName), zipBytes, zipHash+"  "+assetName+"\n")

	var phaseDuringPostSwap string
	var u1 *Updater
	u1 = New(Config{
		CurrentVersion: "0.4.0",
		PluginDir:      pluginDir,
		RootDir:        rootDir,
		GOOS:           "darwin",
		GOARCH:         "arm64",
		PostSwap: func(_, _ string) {
			phaseDuringPostSwap = u1.Status().Phase
		},
		HTTPClient: &http.Client{Transport: rt},
	})

	assertUpdNoErr(t, u1.Apply(context.Background()))
	assertUpdEq(t, "phase during PostSwap must already be done", phaseDuringPostSwap, "done")

	// Roll back via u1 (simulating MCP Server process).
	_, err := u1.Rollback()
	assertUpdNoErr(t, err)

	// A separate Updater instance (simulating Sidecar auto-update loop) must see persisted rolledBackFrom
	// in state.json and skip auto-applying 0.5.0.
	u2Swapped := 0
	u2 := New(Config{
		CurrentVersion: "0.4.0",
		PluginDir:      pluginDir,
		RootDir:        rootDir,
		GOOS:           "darwin",
		GOARCH:         "arm64",
		PostSwap:       func(_, _ string) { u2Swapped++ },
		HTTPClient:     &http.Client{Transport: rt},
	})
	res := u2.CheckAndAutoApply(context.Background(), true)
	assertUpdEq(t, "u2 detects update available", res.UpdateAvailable, true)
	assertUpdEq(t, "u2 stays idle due to persisted rolledBackFrom", u2.Status().Phase, "idle")
	assertUpdEq(t, "u2 MaybeAutoApplyCached skips rolled-back version", u2.MaybeAutoApplyCached(), false)
	assertUpdEq(t, "u2 did not auto-swap", u2Swapped, 0)

	// Explicit Apply clears rolledBackFrom in state.json.
	assertUpdNoErr(t, u2.Apply(context.Background()))
	var st persistedState
	assertUpdEq(t, "state.json readable", shared.ReadJSONFile(filepath.Join(rootDir, "state.json"), &st), true)
	assertUpdEq(t, "rolledBackFrom cleared on explicit Apply", st.RolledBackFrom, "")
}

func TestUpdateLockPreventsCrossProcessConcurrentSwap(t *testing.T) {
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	lock, err := AcquireUpdateLock()
	assertUpdNoErr(t, err)
	defer lock.Release()

	pluginDir := t.TempDir()
	rootDir := t.TempDir()
	prevPath := filepath.Join(pluginDir, "bin", "agytheme.prev")
	assertUpdNoErr(t, os.MkdirAll(filepath.Dir(prevPath), 0o755))
	assertUpdNoErr(t, os.WriteFile(prevPath, []byte("backup"), 0o755))

	u := New(Config{
		CurrentVersion: "0.5.0",
		PluginDir:      pluginDir,
		RootDir:        rootDir,
		GOOS:           "darwin",
		GOARCH:         "arm64",
		PostSwap:       func(_, _ string) {},
	})
	if err := u.Apply(context.Background()); err == nil {
		t.Fatal("expected Apply to fail while update lock is held")
	}
	if _, err := u.Rollback(); err == nil {
		t.Fatal("expected Rollback to fail while update lock is held")
	}
}

func TestConcurrentCheckAndRollbackRaceSafety(t *testing.T) {
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	pluginDir := t.TempDir()
	rootDir := t.TempDir()
	binPath := filepath.Join(pluginDir, "bin", "agytheme")
	prevPath := binPath + ".prev"
	assertUpdNoErr(t, os.MkdirAll(filepath.Dir(binPath), 0o755))
	assertUpdNoErr(t, os.WriteFile(binPath, []byte("v050"), 0o755))
	assertUpdNoErr(t, os.WriteFile(prevPath, []byte("v040"), 0o755))
	assertUpdNoErr(t, os.WriteFile(filepath.Join(rootDir, "state.json"), shared.MarshalPretty(bundle.InstallState{Version: "0.5.0", PrevVersion: "0.4.0"}, "  "), 0o644))

	relJSON := makeReleaseJSON(t, "v0.6.0", "AgyTheme-0.6.0-darwin-universal.zip")
	gate := make(chan struct{})
	enteredPostSwap := make(chan struct{})
	u := New(Config{
		CurrentVersion: "0.5.0",
		PluginDir:      pluginDir,
		RootDir:        rootDir,
		GOOS:           "darwin",
		GOARCH:         "arm64",
		PostSwap: func(_, _ string) {
			close(enteredPostSwap)
			<-gate
		},
		HTTPClient: &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				return makeResponse(http.StatusOK, relJSON, "application/json"), nil
			}),
		},
	})

	done := make(chan error, 1)
	go func() {
		_, err := u.Rollback()
		done <- err
	}()
	<-enteredPostSwap

	// Concurrent Check must be race-free and concurrent Rollback must be rejected while applying is held.
	_ = u.Check(context.Background())
	if _, err := u.Rollback(); err == nil {
		t.Fatal("expected second concurrent Rollback to be rejected")
	}
	close(gate)
	assertUpdNoErr(t, <-done)
}

func TestSwapStateVersionsFallsBackToRestoredBinaryVersion(t *testing.T) {
	rootDir := t.TempDir()
	restoredBin := filepath.Join(t.TempDir(), installer.BinaryName())
	build := exec.Command("go", "build", "-ldflags", "-X github.com/Spanless/AgyTheme.Version=0.4.7", "-o", restoredBin, "../../cmd/agytheme")
	out, err := build.CombinedOutput()
	assertUpdNoErr(t, wrapBuildErr(err, out))

	// state.json has empty prevVersion; SwapStateVersions should query `<restoredBin> version`.
	assertUpdNoErr(t, os.WriteFile(filepath.Join(rootDir, "state.json"), []byte(`{"version":"0.5.0"}`), 0o644))
	cur, prev := SwapStateVersions(rootDir, "0.5.0", restoredBin)
	assertUpdEq(t, "recovered current version from binary", cur, "0.4.7")
	assertUpdEq(t, "previous version recorded", prev, "0.5.0")
}
