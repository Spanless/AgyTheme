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
	"path/filepath"
	"strings"
	"testing"

	"github.com/Spanless/AgyTheme/internal/bundle"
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

func redirectTrashToTemp(t *testing.T) {
	t.Helper()
	bin := t.TempDir()
	n := 0
	t.Cleanup(shared.SetTrashFuncForTest(func(absPath string) error {
		n++
		return os.Rename(absPath, filepath.Join(bin, filepath.Base(absPath)+"."+string(rune('a'+n%26))))
	}))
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
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestApplyRejectsChecksumMismatchAndInvalidTag(t *testing.T) {
	redirectTrashToTemp(t)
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

	zipBytes, _ := buildReleaseZip(t, map[string]string{"agytheme/bin/agytheme-darwin-arm64": "tampered"})
	assetName := "AgyTheme-0.5.0-darwin-universal.zip"
	relJSON := makeReleaseJSON(t, "v0.5.0", assetName)
	badSums := strings.Repeat("0", 64) + "  " + assetName + "\n"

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
	if got, _ := os.ReadFile(binPath); string(got) != "original" {
		t.Fatalf("binary modified on failed checksum: %q", string(got))
	}

	uBadTag := New(Config{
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
	if res := uBadTag.Check(context.Background()); res.Status != "error" || res.UpdateAvailable {
		t.Fatalf("expected invalid semver tag rejected, got %+v", res)
	}
}

func TestApplySkipsZipTraversalAndRollsBackCleanly(t *testing.T) {
	redirectTrashToTemp(t)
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
	initState := bundle.InstallState{Version: "0.4.0"}
	if err := os.WriteFile(filepath.Join(rootDir, "state.json"), shared.MarshalPretty(initState, "  "), 0o644); err != nil {
		t.Fatal(err)
	}

	zipBytes, zipHash := buildReleaseZip(t, map[string]string{
		"agytheme/bin/agytheme-darwin-arm64":         "new-binary-v050",
		"agytheme/plugin.json":                       `{"name":"agytheme","version":"0.5.0"}`,
		"agytheme/SKILL.md":                          "# AgyTheme",
		"agytheme/skills/agytheme/references/../x.md": "traversal payload",
	})
	assetName := "AgyTheme-0.5.0-darwin-universal.zip"
	relJSON := makeReleaseJSON(t, "v0.5.0", assetName)
	sumsBody := zipHash + "  " + assetName + "\n"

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
	if shared.FileExists(filepath.Join(pluginDir, "skills", "agytheme", "x.md")) {
		t.Fatal("zip traversal file must not be written")
	}
	if got, _ := os.ReadFile(binPath); string(got) != "new-binary-v050" {
		t.Fatalf("unexpected binary after apply: %q", string(got))
	}

	if _, err := u.Rollback(); err != nil {
		t.Fatalf("Rollback failed: %v", err)
	}
	if got, _ := os.ReadFile(binPath); string(got) != "old-binary-v040" {
		t.Fatalf("rollback did not restore old binary: %q", string(got))
	}
}
