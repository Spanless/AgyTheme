package updater

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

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
		return os.Rename(absPath, filepath.Join(bin, filepath.Base(absPath)+"."+strconv.Itoa(n)))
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

func TestApplyFailureRollsBackCompletelyAndPreservesPrevAcrossRetry(t *testing.T) {
	cases := []struct {
		name        string
		obstacleRel string
		retryAfter  bool
	}{
		{name: "mcp_config_blocked_and_retry", obstacleRel: "mcp_config.json", retryAfter: true},
		{name: "mid_metadata_blocked", obstacleRel: filepath.Join("skills", "agytheme", "SKILL.md"), retryAfter: false},
	}

	zipBytes, zipHash := buildReleaseZip(t, map[string]string{
		"agytheme/bin/agytheme-darwin-arm64":                "binary-v050",
		"agytheme/plugin.json":                              `{"name":"agytheme","version":"0.5.0"}`,
		"agytheme/skills/agytheme/SKILL.md":                 "# Skill v0.5.0",
		"agytheme/skills/agytheme/references/shared-ref.md": "# Shared Ref v0.5.0",
		"agytheme/skills/agytheme/references/new-v050.md":   "# New Ref v0.5.0",
	})
	assetName := "AgyTheme-0.5.0-darwin-universal.zip"
	relJSON := makeReleaseJSON(t, "v0.5.0", assetName)
	sumsBody := zipHash + "  " + assetName + "\n"

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			redirectTrashToTemp(t)
			t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
			pluginDir := t.TempDir()
			rootDir := t.TempDir()

			binPath := filepath.Join(pluginDir, "bin", "agytheme")
			prevPath := binPath + ".prev"
			pluginJSONPath := filepath.Join(pluginDir, "plugin.json")
			skillPath := filepath.Join(pluginDir, "skills", "agytheme", "SKILL.md")
			oldRefPath := filepath.Join(pluginDir, "skills", "agytheme", "references", "old-ref.md")
			sharedRefPath := filepath.Join(pluginDir, "skills", "agytheme", "references", "shared-ref.md")
			newRefPath := filepath.Join(pluginDir, "skills", "agytheme", "references", "new-v050.md")
			sidecarPath := filepath.Join(pluginDir, "sidecars", "agytheme", "sidecar.json")
			statePath := filepath.Join(rootDir, "state.json")

			mustWrite := func(path, content string, perm os.FileMode) {
				t.Helper()
				if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(path, []byte(content), perm); err != nil {
					t.Fatal(err)
				}
			}
			assertContent := func(path, want string) {
				t.Helper()
				got, err := os.ReadFile(path)
				if err != nil {
					t.Fatalf("read %s failed: %v", path, err)
				}
				if string(got) != want {
					t.Fatalf("%s = %q, want %q", path, string(got), want)
				}
			}

			mustWrite(binPath, "binary-v040", 0o755)
			mustWrite(prevPath, "binary-v030", 0o755)
			mustWrite(pluginJSONPath, `{"name":"agytheme","version":"0.4.0"}`, 0o644)
			if tc.obstacleRel != filepath.Join("skills", "agytheme", "SKILL.md") {
				mustWrite(skillPath, "# Skill v0.4.0", 0o644)
			}
			mustWrite(oldRefPath, "# Old Ref v0.4.0", 0o644)
			mustWrite(sharedRefPath, "# Shared Ref v0.4.0", 0o644)
			mustWrite(sidecarPath, `{"env":{"AGYTHEME_INSTALL_ID":"orig-v040"}}`, 0o644)
			initStateBytes := shared.MarshalPretty(bundle.InstallState{Version: "0.4.0", PrevVersion: "0.3.0"}, "  ")
			if err := os.WriteFile(statePath, initStateBytes, 0o644); err != nil {
				t.Fatal(err)
			}
			obstaclePath := filepath.Join(pluginDir, tc.obstacleRel)
			if err := os.MkdirAll(obstaclePath, 0o755); err != nil {
				t.Fatal(err)
			}

			u := New(Config{
				CurrentVersion: "0.4.0",
				PluginDir:      pluginDir,
				RootDir:        rootDir,
				GOOS:           "darwin",
				GOARCH:         "arm64",
				PostSwap:       func(string, string) {},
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

			if err := u.Apply(context.Background()); err == nil {
				t.Fatalf("expected Apply to fail when %s is blocked", tc.obstacleRel)
			}

			assertContent(binPath, "binary-v040")
			assertContent(prevPath, "binary-v030")
			assertContent(pluginJSONPath, `{"name":"agytheme","version":"0.4.0"}`)
			assertContent(oldRefPath, "# Old Ref v0.4.0")
			assertContent(sharedRefPath, "# Shared Ref v0.4.0")
			assertContent(sidecarPath, `{"env":{"AGYTHEME_INSTALL_ID":"orig-v040"}}`)
			assertContent(statePath, string(initStateBytes))
			if shared.FileExists(newRefPath) {
				t.Fatal("newly added v0.5.0 reference file should be removed on rollback")
			}

			if !tc.retryAfter {
				return
			}
			assertContent(skillPath, "# Skill v0.4.0")
			if err := os.Rename(obstaclePath, obstaclePath+".gone"); err != nil {
				t.Fatal(err)
			}
			if err := u.Apply(context.Background()); err != nil {
				t.Fatalf("retry Apply failed: %v", err)
			}
			assertContent(binPath, "binary-v050")
			assertContent(prevPath, "binary-v040")
			assertContent(pluginJSONPath, `{"name":"agytheme","version":"0.5.0"}`)
			assertContent(newRefPath, "# New Ref v0.5.0")
			if shared.FileExists(oldRefPath) {
				t.Fatal("stale reference should be pruned after successful retry")
			}
		})
	}
}

func TestListReleasesMergeFilteringOfflineFallbackAndStartApply(t *testing.T) {
	redirectTrashToTemp(t)
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())

	pluginDir := t.TempDir()
	rootDir := t.TempDir()
	binPath := filepath.Join(pluginDir, "bin", "agytheme")
	if err := os.MkdirAll(filepath.Dir(binPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(binPath, []byte("binary-v041"), 0o755); err != nil {
		t.Fatal(err)
	}

	zipBytes, zipHash := buildReleaseZip(t, map[string]string{
		"agytheme/bin/agytheme-darwin-arm64": "binary-v050",
		"agytheme/plugin.json":               `{"name":"agytheme","version":"0.5.0"}`,
		"agytheme/SKILL.md":                  "# AgyTheme v0.5.0",
	})
	assetName := "AgyTheme-0.5.0-darwin-universal.zip"
	sumsBody := zipHash + "  " + assetName + "\n"
	v050Body := "### 新增 / Added\n\n- 新增 Studio 更新日志页面与新版更新弹窗\n  Added the Studio changelog tab and new-version update dialog."

	var releasesHits atomic.Int32
	var latestHits atomic.Int32
	var failNetwork atomic.Bool
	const etagVal = `W/"rel-050"`

	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if failNetwork.Load() {
			http.Error(w, "upstream down", http.StatusServiceUnavailable)
			return
		}
		switch {
		case r.URL.Path == "/releases":
			releasesHits.Add(1)
			if r.Header.Get("If-None-Match") == etagVal {
				w.Header().Set("ETag", etagVal)
				w.WriteHeader(http.StatusNotModified)
				return
			}
			w.Header().Set("ETag", etagVal)
			w.Header().Set("Content-Type", "application/json")
			payload := []map[string]any{
				{
					"tag_name":     "themes-catalog",
					"published_at": "2026-12-19T00:00:00Z",
					"html_url":     srv.URL + "/releases/tag/themes-catalog",
					"body":         "Rolling theme store release",
				},
				{
					"tag_name":     "v0.6.0",
					"draft":        true,
					"published_at": "2026-12-20T00:00:00Z",
					"html_url":     srv.URL + "/releases/tag/v0.6.0",
					"body":         "### 新增 / Added\n- 草稿版本\n  Draft release.",
				},
				{
					"tag_name":     "v0.6.0-beta.1",
					"prerelease":   true,
					"published_at": "2026-12-19T12:00:00Z",
					"html_url":     srv.URL + "/releases/tag/v0.6.0-beta.1",
					"body":         "### 新增 / Added\n- 预览测试版\n  Prerelease build.",
				},
				{
					"tag_name":     "v0.5.0",
					"published_at": "2026-12-19T08:00:00Z",
					"html_url":     srv.URL + "/releases/tag/v0.5.0",
					"body":         v050Body,
					"assets": []map[string]string{
						{"name": assetName, "browser_download_url": srv.URL + "/download/v0.5.0/" + assetName},
						{"name": "SHA256SUMS", "browser_download_url": srv.URL + "/download/v0.5.0/SHA256SUMS"},
					},
				},
				{
					"tag_name":     "v0.4.1",
					"published_at": "2026-12-14T10:00:00Z",
					"html_url":     srv.URL + "/releases/tag/v0.4.1",
					"body":         "## What's Changed\n* fix: something by @user in #5\n\n**Full Changelog**: https://github.com/Spanless/AgyTheme/compare/v0.4.0...v0.4.1",
				},
				{
					"tag_name":     "v0.4.0",
					"published_at": "2026-12-14T02:00:00Z",
					"html_url":     srv.URL + "/releases/tag/v0.4.0",
					"body":         "",
				},
			}
			_ = json.NewEncoder(w).Encode(payload)
		case r.URL.Path == "/releases/latest":
			latestHits.Add(1)
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"tag_name":     "v0.5.0",
				"published_at": "2026-12-19T08:00:00Z",
				"html_url":     srv.URL + "/releases/tag/v0.5.0",
				"body":         v050Body,
				"assets": []map[string]string{
					{"name": assetName, "browser_download_url": srv.URL + "/download/v0.5.0/" + assetName},
					{"name": "SHA256SUMS", "browser_download_url": srv.URL + "/download/v0.5.0/SHA256SUMS"},
				},
			})
		case r.URL.Path == "/download/v0.5.0/"+assetName:
			_, _ = w.Write(zipBytes)
		case r.URL.Path == "/download/v0.5.0/SHA256SUMS":
			_, _ = w.Write([]byte(sumsBody))
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)

	t.Setenv("AGYTHEME_API_BASE_URL", srv.URL)
	u := New(Config{
		CurrentVersion: "0.4.1",
		PluginDir:      pluginDir,
		RootDir:        rootDir,
		GOOS:           "darwin",
		GOARCH:         "arm64",
		PostSwap:       func(string, string) {},
	})

	// 1. ListReleases filters themes-catalog & drafts, excludes prereleases from LatestVersion,
	//    and replaces legacy auto-dump / empty bodies with embedded bilingual CHANGELOG.md entries.
	res := u.ListReleases(context.Background(), false)
	if res.Stale || res.Error != "" || !res.UpdateAvailable || res.LatestVersion != "0.5.0" || res.CurrentVersion != "0.4.1" {
		t.Fatalf("unexpected ListReleases header: %+v", res)
	}
	wantOrder := []string{"0.6.0-beta.1", "0.5.0", "0.4.1", "0.4.0", "0.3.2", "0.3.1", "0.3.0", "0.2.0"}
	if len(res.Releases) != len(wantOrder) {
		t.Fatalf("got %d releases (%+v), want %v", len(res.Releases), res.Releases, wantOrder)
	}
	for i, wantVer := range wantOrder {
		got := res.Releases[i]
		if got.Version != wantVer || got.Tag != "v"+wantVer {
			t.Fatalf("release[%d] = (%s, %s), want %s", i, got.Version, got.Tag, wantVer)
		}
		if got.Tag == "themes-catalog" {
			t.Fatal("themes-catalog must never appear in ListReleases")
		}
	}
	if !res.Releases[0].Prerelease || res.Releases[0].IsNewer {
		t.Fatalf("prerelease v0.6.0-beta.1 flags wrong: %+v", res.Releases[0])
	}
	if !res.Releases[1].IsNewer || res.Releases[1].IsCurrent || res.Releases[1].Body != v050Body {
		t.Fatalf("v0.5.0 entry mismatch: %+v", res.Releases[1])
	}
	if !res.Releases[2].IsCurrent || res.Releases[2].IsNewer ||
		strings.Contains(res.Releases[2].Body, "What's Changed") ||
		strings.Contains(res.Releases[2].Body, "Full Changelog") ||
		!strings.Contains(res.Releases[2].Body, "### 修复 / Fixed") ||
		res.Releases[2].PublishedAt != "2026-12-14T10:00:00Z" {
		t.Fatalf("v0.4.1 should use curated embedded body + remote timestamp: %+v", res.Releases[2])
	}
	if !strings.Contains(res.Releases[3].Body, "### 新增 / Added") {
		t.Fatalf("v0.4.0 empty remote body should fall back to embedded body: %+v", res.Releases[3])
	}

	// Status synced automatically from ListReleases.
	st := u.Status()
	if !st.UpdateAvailable || st.LatestVersion != "0.5.0" || st.ReleaseBody != v050Body || st.PublishedAt != "2026-12-19T08:00:00Z" {
		t.Fatalf("Status not synced from ListReleases: %+v", st)
	}

	// 2. Fresh TTL hit avoids network; force=true revalidates via If-None-Match (304).
	_ = u.ListReleases(context.Background(), false)
	if releasesHits.Load() != 1 {
		t.Fatalf("expected fresh TTL cache hit (1 network call), got %d", releasesHits.Load())
	}
	reval := u.ListReleases(context.Background(), true)
	if releasesHits.Load() != 2 || reval.Stale || reval.LatestVersion != "0.5.0" {
		t.Fatalf("expected ETag 304 revalidation, hits=%d res=%+v", releasesHits.Load(), reval)
	}

	// 3. Offline fallback: with cache keeps cached v0.5.0 + embedded entries; cold root still returns all embedded entries.
	failNetwork.Store(true)
	staleCached := u.ListReleases(context.Background(), true)
	if !staleCached.Stale || staleCached.Error == "" || len(staleCached.Releases) != len(wantOrder) || staleCached.LatestVersion != "0.5.0" {
		t.Fatalf("expected stale cached+embedded fallback, got %+v", staleCached)
	}
	uOfflineCold := New(Config{
		CurrentVersion: "0.4.1",
		PluginDir:      t.TempDir(),
		RootDir:        t.TempDir(),
		APIBaseURL:     srv.URL,
		HTTPClient: &http.Client{
			Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
				return nil, errors.New("dial error")
			}),
		},
	})
	staleCold := uOfflineCold.ListReleases(context.Background(), true)
	if !staleCold.Stale || staleCold.Error == "" || len(staleCold.Releases) != 6 || staleCold.Releases[0].Version != "0.4.1" {
		t.Fatalf("expected cold offline fallback to return 6 embedded releases, got %+v", staleCold)
	}

	// 4. StartApply works immediately after ListReleases without hitting /releases/latest.
	failNetwork.Store(false)
	u.StartApply()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		curSt := u.Status()
		if curSt.Phase == "done" || curSt.Phase == "error" {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	doneSt := u.Status()
	if doneSt.Phase != "done" || doneSt.CurrentVersion != "0.5.0" || doneSt.UpdateAvailable {
		t.Fatalf("StartApply after ListReleases failed: %+v", doneSt)
	}
	if latestHits.Load() != 0 {
		t.Fatalf("StartApply should reuse assets resolved by ListReleases without calling /releases/latest, got %d calls", latestHits.Load())
	}
	if got, _ := os.ReadFile(binPath); string(got) != "binary-v050" {
		t.Fatalf("expected binary-v050 after StartApply, got %q", string(got))
	}
}

func TestCheckPopulatesReleaseBodyAndGuardsEnvAPIBaseURL(t *testing.T) {
	v050Body := "### 新增 / Added\n\n- 新增更新日志功能\n  Added changelog view."
	uCheck := New(Config{
		CurrentVersion: "0.4.1",
		PluginDir:      t.TempDir(),
		RootDir:        t.TempDir(),
		GOOS:           "darwin",
		GOARCH:         "arm64",
		HTTPClient: &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				b, _ := json.Marshal(map[string]any{
					"tag_name":     "v0.5.0",
					"published_at": "2026-12-19T08:00:00Z",
					"html_url":     "https://github.com/Spanless/AgyTheme/releases/tag/v0.5.0",
					"body":         v050Body,
				})
				return makeResponse(http.StatusOK, b, "application/json"), nil
			}),
		},
	})
	chk := uCheck.Check(context.Background())
	if chk.Status != "update_available" || chk.ReleaseBody != v050Body || chk.PublishedAt != "2026-12-19T08:00:00Z" || chk.ReleaseNote == "" {
		t.Fatalf("Check missing ReleaseBody/PublishedAt: %+v", chk)
	}
	if st := uCheck.Status(); st.ReleaseBody != v050Body || st.PublishedAt != "2026-12-19T08:00:00Z" {
		t.Fatalf("Status missing ReleaseBody/PublishedAt after Check: %+v", st)
	}

	// Legacy GitHub auto-dump on Check falls back to embedded CHANGELOG.md.
	uLegacy := New(Config{
		CurrentVersion: "0.4.1",
		PluginDir:      t.TempDir(),
		RootDir:        t.TempDir(),
		HTTPClient: &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				b, _ := json.Marshal(map[string]any{
					"tag_name": "v0.4.1",
					"html_url": "https://github.com/Spanless/AgyTheme/releases/tag/v0.4.1",
					"body":     "## What's Changed\n**Full Changelog**: https://github.com/Spanless/AgyTheme/compare/v0.4.0...v0.4.1",
				})
				return makeResponse(http.StatusOK, b, "application/json"), nil
			}),
		},
	})
	legacyChk := uLegacy.Check(context.Background())
	if strings.Contains(legacyChk.ReleaseBody, "Full Changelog") || !strings.Contains(legacyChk.ReleaseBody, "### 修复 / Fixed") {
		t.Fatalf("Check should replace legacy auto-dump with embedded body, got %q", legacyChk.ReleaseBody)
	}

	// Untrusted remote AGYTHEME_API_BASE_URL must be rejected before issuing any HTTP request.
	t.Setenv("AGYTHEME_API_BASE_URL", "https://evil.example.com/repos/Spanless/AgyTheme")
	var contacted atomic.Bool
	uEvil := New(Config{
		CurrentVersion: "0.4.1",
		PluginDir:      t.TempDir(),
		RootDir:        t.TempDir(),
		HTTPClient: &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				contacted.Store(true)
				return makeResponse(http.StatusOK, []byte(`{}`), "application/json"), nil
			}),
		},
	})
	if evilChk := uEvil.Check(context.Background()); evilChk.Status != "error" || contacted.Load() {
		t.Fatalf("untrusted AGYTHEME_API_BASE_URL must fail closed without network contact: %+v (contacted=%v)", evilChk, contacted.Load())
	}
}
