package store_test

import (
	"archive/zip"
	"bytes"
	"compress/flate"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"hash/crc32"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/Spanless/AgyTheme/internal/shared"
	"github.com/Spanless/AgyTheme/internal/store"
)

func redirectTrashForStoreTest(t *testing.T) *[]string {
	t.Helper()
	trashDir := t.TempDir()
	var trashed []string
	var mu sync.Mutex
	seq := 0
	t.Cleanup(shared.SetTrashFuncForTest(func(absPath string) error {
		mu.Lock()
		seq++
		n := seq
		trashed = append(trashed, filepath.Base(absPath))
		mu.Unlock()
		return os.Rename(absPath, filepath.Join(trashDir, strconv.Itoa(n)+"-"+filepath.Base(absPath)))
	}))
	return &trashed
}

const syntheticPaletteJSON = `{
  "version": 2,
  "traits": { "borderStyle": "borderless" },
  "light": {
    "base": {
      "surfaces": {
        "shell": "#E7F0ED", "background": "#F5FAF8", "card": "#EDF5F2", "popover": "#F9FCFB",
        "secondary": "#E2ECE8", "muted": "#EAF2EF", "sidebarSecondary": "#DCE9E4", "sidebarMuted": "#E2EEE9"
      },
      "ink": { "foreground": "#162A27", "secondary": "#334E4A", "muted": "#4A6560", "placeholder": "#607B76" },
      "brand": {
        "primary": "#1E6B61", "primaryForeground": "#FFFFFF", "accent": "#1E6B61", "accentForeground": "#FFFFFF",
        "link": "#185C53", "error": "#A62B38", "warning": "#8A5000", "success": "#1B6652"
      }
    }
  },
  "dark": {
    "base": {
      "surfaces": {
        "shell": "#0E1716", "background": "#142120", "card": "#1A2B29", "popover": "#1F3330",
        "secondary": "#213633", "muted": "#182826", "sidebarSecondary": "#1E3230", "sidebarMuted": "#162624"
      },
      "ink": { "foreground": "#E5F2EF", "secondary": "#B9D1CC", "muted": "#93B0AA", "placeholder": "#76938D" },
      "brand": {
        "primary": "#6CC9BC", "primaryForeground": "#0C1817", "accent": "#6CC9BC", "accentForeground": "#0C1817",
        "link": "#7AD4C8", "error": "#FF9BA5", "warning": "#F2C063", "success": "#6CC9BC"
      }
    }
  }
}`

type zipEntrySpec struct {
	name    string
	body    []byte
	mode    os.FileMode
	spoofSz *uint64
}

func buildCustomZip(t *testing.T, entries []zipEntrySpec) ([]byte, string) {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, e := range entries {
		if e.spoofSz != nil {
			var comp bytes.Buffer
			fw, err := flate.NewWriter(&comp, flate.BestSpeed)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := fw.Write(e.body); err != nil {
				t.Fatal(err)
			}
			if err := fw.Close(); err != nil {
				t.Fatal(err)
			}
			fh := &zip.FileHeader{
				Name:               e.name,
				Method:             zip.Deflate,
				CRC32:              crc32.ChecksumIEEE(e.body),
				CompressedSize64:   uint64(comp.Len()),
				UncompressedSize64: *e.spoofSz,
				CompressedSize:     uint32(comp.Len()),
				UncompressedSize:   uint32(*e.spoofSz),
			}
			rw, err := zw.CreateRaw(fh)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := rw.Write(comp.Bytes()); err != nil {
				t.Fatal(err)
			}
			continue
		}
		fh := &zip.FileHeader{Name: e.name, Method: zip.Deflate}
		if e.mode != 0 {
			fh.SetMode(e.mode)
		}
		w, err := zw.CreateHeader(fh)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write(e.body); err != nil {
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

func buildSyntheticPackZip(t *testing.T, id, version string) ([]byte, string) {
	t.Helper()
	manifest := fmt.Sprintf(`{"id":%q,"name":"青瓷","version":%q,"order":20}`, id, version)
	hook := `return { createLiveScene: function () { return { dispose: function () {} }; } };`
	return buildCustomZip(t, []zipEntrySpec{
		{name: id + "/theme.json", body: []byte(manifest)},
		{name: id + "/palette.json", body: []byte(syntheticPaletteJSON)},
		{name: id + "/hook.js", body: []byte(hook)},
	})
}

func TestStoreLifecycleRolling404RecoveryAndOfflineCache(t *testing.T) {
	trashed := redirectTrashForStoreTest(t)

	zipV1, shaV1 := buildSyntheticPackZip(t, "celadon", "1.0.0")
	zipV2, shaV2 := buildSyntheticPackZip(t, "celadon", "1.1.0")

	var mu sync.Mutex
	failRemote := false
	assets := map[string][]byte{"theme-celadon-1.0.0.zip": zipV1}
	makeCatalog := func(ver, asset, digest string, sz int) []byte {
		b, _ := json.Marshal(store.Catalog{
			SchemaVersion: 1,
			Tag:           "themes-catalog",
			Themes: []store.CatalogTheme{{
				ID: "celadon", Name: "青瓷", Version: ver, Order: 20,
				Asset: asset, SizeBytes: int64(sz), SHA256: digest, HasScene: true,
			}},
		})
		return b
	}
	catalogBytes := makeCatalog("1.0.0", "theme-celadon-1.0.0.zip", shaV1, len(zipV1))

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		down, cat := failRemote, catalogBytes
		name := strings.TrimPrefix(r.URL.Path, "/")
		assetData, hasAsset := assets[name]
		mu.Unlock()
		if down {
			http.Error(w, "offline", http.StatusServiceUnavailable)
			return
		}
		if name == store.CatalogFileName {
			_, _ = w.Write(cat)
			return
		}
		if hasAsset {
			_, _ = w.Write(assetData)
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()

	rootDir := t.TempDir()
	for _, rel := range []string{
		filepath.Join("store", "cache", ".dl-celadon-stale.zip"),
		filepath.Join("store", "themes", ".staging-celadon-stale"),
		filepath.Join("store", "themes", ".backup-celadon-stale"),
		filepath.Join("user", "themes", "mycustom", "marker.txt"),
	} {
		full := filepath.Join(rootDir, rel)
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte("seed"), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	st := store.New(store.Config{RootDir: rootDir, BaseURL: srv.URL, CacheTTL: time.Minute})
	for _, stale := range []string{
		filepath.Join(st.CacheDir(), ".dl-celadon-stale.zip"),
		filepath.Join(st.ThemesDir(), ".staging-celadon-stale"),
		filepath.Join(st.ThemesDir(), ".backup-celadon-stale"),
	} {
		if _, err := os.Lstat(stale); !os.IsNotExist(err) {
			t.Fatalf("expected leftover temp entry %s swept on init", stale)
		}
	}
	*trashed = nil

	ctx := context.Background()
	if res := st.FetchCatalog(ctx, false); res.Error != "" || len(res.Themes) != 1 || res.Themes[0].Status != "available" {
		t.Fatalf("unexpected initial catalog: %+v", res)
	}
	if _, err := st.Install(ctx, "washi"); err == nil {
		t.Fatal("expected error installing built-in theme")
	}
	if err := st.Uninstall("washi"); err == nil {
		t.Fatal("expected error uninstalling built-in theme")
	}

	if inst, err := st.Install(ctx, "celadon"); err != nil || inst.Version != "1.0.0" || len(*trashed) != 0 {
		t.Fatalf("Install v1.0.0 = (%+v, %v), trashed=%v", inst, err, *trashed)
	}

	// Rolling release replaces 1.0.0 zip (HTTP 404) with 1.1.0 while local disk cache is still fresh.
	mu.Lock()
	delete(assets, "theme-celadon-1.0.0.zip")
	assets["theme-celadon-1.1.0.zip"] = zipV2
	catalogBytes = makeCatalog("1.1.0", "theme-celadon-1.1.0.zip", shaV2, len(zipV2))
	mu.Unlock()

	stCached := store.New(store.Config{RootDir: rootDir, BaseURL: srv.URL, CacheTTL: time.Minute})
	if err := stCached.Uninstall("celadon"); err != nil {
		t.Fatal(err)
	}
	if inst, err := stCached.Install(ctx, "celadon"); err != nil || inst.Version != "1.1.0" {
		t.Fatalf("expected 404 auto-refresh to install 1.1.0, got %+v err=%v", inst, err)
	}

	// Offline fallback serves stale cache with accurate local installed status.
	mu.Lock()
	failRemote = true
	mu.Unlock()
	stOffline := store.New(store.Config{RootDir: rootDir, BaseURL: srv.URL, CacheTTL: time.Millisecond})
	time.Sleep(3 * time.Millisecond)
	if resOff := stOffline.FetchCatalog(ctx, true); !resOff.Stale || !resOff.Cached || len(resOff.Themes) != 1 || resOff.Themes[0].Status != "installed" {
		t.Fatalf("expected stale offline fallback, got %+v", resOff)
	}

	// Symlink at store/themes/<id> is refused; user/themes stays untouched.
	if err := st.Uninstall("celadon"); err != nil {
		t.Fatal(err)
	}
	if os.Symlink(t.TempDir(), filepath.Join(st.ThemesDir(), "celadon")) == nil {
		mu.Lock()
		failRemote = false
		mu.Unlock()
		if _, err := st.Install(ctx, "celadon"); err == nil {
			t.Fatal("Install must refuse overwriting a symlink directory")
		}
		if err := st.Uninstall("celadon"); err == nil {
			t.Fatal("Uninstall must refuse trashing a symlink directory")
		}
	}
	if got, err := os.ReadFile(filepath.Join(rootDir, "user", "themes", "mycustom", "marker.txt")); err != nil || string(got) != "seed" {
		t.Fatalf("user/themes altered: %v", err)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func TestStoreURLAllowlistAndRedirectHardening(t *testing.T) {
	redirectTrashForStoreTest(t)

	okCatalogBody := `{"schemaVersion":1,"tag":"themes-catalog","themes":[]}`
	mockClient := &http.Client{
		Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			if req.URL.Host == "github.com" {
				// Simulate GitHub Release 302 redirect to objects.githubusercontent.com
				return &http.Response{
					StatusCode: http.StatusFound,
					Header:     http.Header{"Location": []string{"https://objects.githubusercontent.com/github-production-release-asset/themes-catalog.json"}},
					Body:       io.NopCloser(strings.NewReader("")),
					Request:    req,
				}, nil
			}
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(strings.NewReader(okCatalogBody)),
				Request:    req,
			}, nil
		}),
	}

	// Default GitHub HTTPS release -> objects.githubusercontent.com redirect succeeds.
	stDefault := store.New(store.Config{RootDir: t.TempDir(), HTTPClient: mockClient})
	if res := stDefault.FetchCatalog(context.Background(), true); res.Error != "" {
		t.Fatalf("expected default GitHub -> objects.githubusercontent.com redirect allowed, got %q", res.Error)
	}

	// Disallowed schemes, credentials, and non-loopback HTTP BaseURLs fail closed; default store also blocks redirects to non-443 ports or credentials.
	for _, badBase := range []string{
		"http://github.com/Spanless/AgyTheme/releases/download/themes-catalog",
		"https://user:secret@github.com/Spanless/AgyTheme/releases/download/themes-catalog",
		"ftp://127.0.0.1/store",
	} {
		stBad := store.New(store.Config{RootDir: t.TempDir(), BaseURL: badBase, HTTPClient: mockClient})
		if res := stBad.FetchCatalog(context.Background(), true); res.Error == "" {
			t.Fatalf("expected BaseURL %q to be rejected", badBase)
		}
	}
	for _, badLocation := range []string{
		"https://github.com:8443/Spanless/AgyTheme/releases/download/themes-catalog/themes-catalog.json",
		"https://user:secret@objects.githubusercontent.com/themes-catalog.json",
		"http://objects.githubusercontent.com/themes-catalog.json",
	} {
		redirClient := &http.Client{
			Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
				return &http.Response{
					StatusCode: http.StatusFound,
					Header:     http.Header{"Location": []string{badLocation}},
					Body:       io.NopCloser(strings.NewReader("")),
					Request:    req,
				}, nil
			}),
		}
		stBadRedir := store.New(store.Config{RootDir: t.TempDir(), HTTPClient: redirClient})
		if res := stBadRedir.FetchCatalog(context.Background(), true); res.Error == "" {
			t.Fatalf("expected redirect to %q to be rejected", badLocation)
		}
	}

	// HTTPS BaseURL must reject https -> http downgrade redirect on same host:port.
	downgradeClient := &http.Client{
		Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			if req.URL.Scheme == "https" {
				return &http.Response{
					StatusCode: http.StatusFound,
					Header:     http.Header{"Location": []string{"http://localhost:8443/store/themes-catalog.json"}},
					Body:       io.NopCloser(strings.NewReader("")),
					Request:    req,
				}, nil
			}
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(okCatalogBody)), Request: req}, nil
		}),
	}
	stHTTPS := store.New(store.Config{RootDir: t.TempDir(), BaseURL: "https://localhost:8443/store", HTTPClient: downgradeClient})
	if res := stHTTPS.FetchCatalog(context.Background(), true); res.Error == "" {
		t.Fatal("expected https -> http downgrade redirect to be rejected")
	}

	// Live redirect checks: cross-port loopback SSRF, untrusted external host, and redirect loop.
	cdpVictim := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(okCatalogBody))
	}))
	defer cdpVictim.Close()

	var redirectSrv *httptest.Server
	mode := "cross-port"
	redirectSrv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch mode {
		case "cross-port":
			http.Redirect(w, r, cdpVictim.URL+"/"+store.CatalogFileName, http.StatusFound)
		case "untrusted":
			http.Redirect(w, r, "https://evil.invalid/"+store.CatalogFileName, http.StatusFound)
		case "loop":
			http.Redirect(w, r, redirectSrv.URL+"/hop", http.StatusFound)
		}
	}))
	defer redirectSrv.Close()

	stRedir := store.New(store.Config{RootDir: t.TempDir(), BaseURL: redirectSrv.URL})
	for _, m := range []string{"cross-port", "untrusted", "loop"} {
		mode = m
		if res := stRedir.FetchCatalog(context.Background(), true); res.Error == "" {
			t.Fatalf("redirect mode %q must be rejected", m)
		}
	}
}

func TestStoreRejectsUnsafePackagesAndSanitizesCatalogCache(t *testing.T) {
	redirectTrashForStoreTest(t)

	goodZip, goodSHA := buildSyntheticPackZip(t, "celadon", "1.0.0")
	v2Manifest := []byte(`{"id":"celadon","name":"青瓷","version":"2.0.0","order":20}`)
	overLimitBody := append([]byte("//"), bytes.Repeat([]byte("a"), (6<<20)+1024)...)
	zero := uint64(0)

	makeZip := func(specs ...zipEntrySpec) ([]byte, string) {
		return buildCustomZip(t, specs)
	}
	zSlip, hSlip := makeZip(
		zipEntrySpec{name: "celadon/theme.json", body: v2Manifest},
		zipEntrySpec{name: "celadon/palette.json", body: []byte(syntheticPaletteJSON)},
		zipEntrySpec{name: "../escape.js", body: []byte("1")},
	)
	zBackslash, hBackslash := makeZip(
		zipEntrySpec{name: `celadon\theme.json`, body: v2Manifest},
		zipEntrySpec{name: "celadon/palette.json", body: []byte(syntheticPaletteJSON)},
	)
	zSymlink, hSymlink := makeZip(
		zipEntrySpec{name: "celadon/theme.json", body: v2Manifest},
		zipEntrySpec{name: "celadon/palette.json", body: []byte(syntheticPaletteJSON)},
		zipEntrySpec{name: "celadon/hook.js", body: []byte("/etc/passwd"), mode: os.ModeSymlink | 0o777},
	)
	zDup, hDup := makeZip(
		zipEntrySpec{name: "theme.json", body: v2Manifest},
		zipEntrySpec{name: "celadon/theme.json", body: v2Manifest},
		zipEntrySpec{name: "celadon/palette.json", body: []byte(syntheticPaletteJSON)},
	)
	zOver, hOver := makeZip(
		zipEntrySpec{name: "celadon/theme.json", body: v2Manifest},
		zipEntrySpec{name: "celadon/palette.json", body: []byte(syntheticPaletteJSON)},
		zipEntrySpec{name: "celadon/hook.js", body: overLimitBody},
	)
	zSpoof, hSpoof := makeZip(
		zipEntrySpec{name: "celadon/theme.json", body: v2Manifest},
		zipEntrySpec{name: "celadon/palette.json", body: []byte(syntheticPaletteJSON)},
		zipEntrySpec{name: "celadon/hook.js", body: overLimitBody, spoofSz: &zero},
	)

	cases := []struct {
		name   string
		catVer string
		size   int64
		sha    string
		rawZip []byte
	}{
		{"sha_mismatch", "2.0.0", 0, strings.Repeat("0", 64), goodZip},
		{"size_mismatch", "2.0.0", int64(len(goodZip) + 99), goodSHA, goodZip},
		{"version_mismatch", "2.0.0", 0, goodSHA, goodZip},
		{"zip_slip", "2.0.0", 0, hSlip, zSlip},
		{"backslash_path", "2.0.0", 0, hBackslash, zBackslash},
		{"symlink_entry", "2.0.0", 0, hSymlink, zSymlink},
		{"duplicate_entry", "2.0.0", 0, hDup, zDup},
		{"oversized_entry", "2.0.0", 0, hOver, zOver},
		{"spoofed_deflate_bomb", "2.0.0", 0, hSpoof, zSpoof},
	}

	var mu sync.Mutex
	curZip := goodZip
	curCat, _ := json.Marshal(store.Catalog{
		SchemaVersion: 1, Tag: "themes-catalog",
		Themes: []store.CatalogTheme{{ID: "celadon", Name: "青瓷", Version: "1.0.0", Asset: "celadon.zip", SizeBytes: int64(len(goodZip)), SHA256: goodSHA}},
	})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		cat, z := curCat, curZip
		mu.Unlock()
		switch strings.TrimPrefix(r.URL.Path, "/") {
		case store.CatalogFileName:
			_, _ = w.Write(cat)
		case "celadon.zip":
			_, _ = w.Write(z)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	rootDir := t.TempDir()
	st := store.New(store.Config{RootDir: rootDir, BaseURL: srv.URL, CacheTTL: time.Minute})
	ctx := context.Background()
	if _, err := st.Install(ctx, "celadon"); err != nil {
		t.Fatalf("baseline Install v1.0.0: %v", err)
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			mu.Lock()
			curZip = tc.rawZip
			curCat, _ = json.Marshal(store.Catalog{
				SchemaVersion: 1, Tag: "themes-catalog",
				Themes: []store.CatalogTheme{{ID: "celadon", Name: "青瓷", Version: tc.catVer, Asset: "celadon.zip", SizeBytes: tc.size, SHA256: tc.sha}},
			})
			mu.Unlock()
			_ = st.FetchCatalog(ctx, true)
			if _, err := st.Install(ctx, "celadon"); err == nil {
				t.Fatalf("case %s: expected Install error", tc.name)
			}
			rawManifest, err := os.ReadFile(filepath.Join(st.ThemesDir(), "celadon", "theme.json"))
			if err != nil || !strings.Contains(string(rawManifest), `"1.0.0"`) {
				t.Fatalf("case %s corrupted installed v1.0.0 theme.json: err=%v body=%s", tc.name, err, string(rawManifest))
			}
		})
	}

	// Tampered disk catalog cache is sanitized on CachedCatalogSnapshot, and future fetchedAt forces remote refresh.
	validSHA := strings.Repeat("a", 64)
	tamperedJSON, _ := json.Marshal(map[string]any{
		"fetchedAt": time.Now().Add(24 * time.Hour).Unix(),
		"catalog": store.Catalog{
			SchemaVersion: 1, Tag: "themes-catalog",
			Themes: []store.CatalogTheme{
				{ID: "../escape", Name: "Traversal", Version: "1.0.0", Asset: "escape.zip", SHA256: validSHA},
				{ID: "badver", Name: "BadVer", Version: "not-semver", Asset: "bad.zip", SHA256: validSHA},
				{
					ID: "celadon", Name: "青瓷", Version: "1.0.0", Asset: "celadon.zip", SHA256: validSHA,
					PreviewLight:  "https://tracker.invalid/spy.png",
					PreviewDark:   `data:image/png;base64,"onload=alert(1)`,
					Accent:        bundle.ThemeAccent{Light: "#1E6B61", Dark: "red; } body { opacity: 0"},
					Swatches:      bundle.ThemeSwatches{Light: []string{"#E7F0ED", "url(https://evil.invalid/x)"}, Dark: []string{"bad {"}},
					StageFallback: &bundle.ThemeModeStrings{Light: "linear-gradient(180deg, #EEF4F2, #DCE9E5)", Dark: "</style><script>"},
				},
			},
		},
	})
	cacheRoot := t.TempDir()
	if err := os.MkdirAll(filepath.Join(cacheRoot, "store", "cache"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(cacheRoot, "store", "cache", "catalog.json"), tamperedJSON, 0o600); err != nil {
		t.Fatal(err)
	}

	remoteHits := 0
	cleanSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		remoteHits++
		b, _ := json.Marshal(store.Catalog{
			SchemaVersion: 1, Tag: "themes-catalog",
			Themes: []store.CatalogTheme{{ID: "celadon", Name: "青瓷远端", Version: "1.2.0", Asset: "celadon.zip", SHA256: validSHA}},
		})
		_, _ = w.Write(b)
	}))
	defer cleanSrv.Close()

	stCache := store.New(store.Config{RootDir: cacheRoot, BaseURL: cleanSrv.URL, CacheTTL: 10 * time.Minute})
	snap := stCache.CachedCatalogSnapshot()
	if len(snap.Themes) != 1 || snap.Themes[0].ID != "celadon" {
		t.Fatalf("expected traversal & badver stripped, got %+v", snap.Themes)
	}
	th := snap.Themes[0]
	if th.PreviewLight != "" || th.PreviewDark != "" || th.Accent.Dark != "" || len(th.Swatches.Light) != 1 || th.StageFallback.Dark != "" {
		t.Fatalf("expected unsafe CSS/URI fields sanitized, got %+v", th)
	}
	if fresh := stCache.FetchCatalog(ctx, false); remoteHits != 1 || fresh.Cached || fresh.Themes[0].Version != "1.2.0" {
		t.Fatalf("future fetchedAt must refresh from remote: hits=%d fresh=%+v", remoteHits, fresh)
	}
}
