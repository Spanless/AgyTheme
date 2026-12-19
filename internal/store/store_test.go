package store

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
				t.Fatalf("flate.NewWriter: %v", err)
			}
			if _, err := fw.Write(e.body); err != nil {
				t.Fatalf("flate.Write: %v", err)
			}
			if err := fw.Close(); err != nil {
				t.Fatalf("flate.Close: %v", err)
			}
			fh := &zip.FileHeader{
				Name:               e.name,
				Method:             zip.Deflate,
				CRC32:              crc32.ChecksumIEEE(e.body),
				CompressedSize64:   uint64(comp.Len()),
				UncompressedSize64: *e.spoofSz,
			}
			fh.CompressedSize = uint32(comp.Len())
			fh.UncompressedSize = uint32(*e.spoofSz)
			rw, err := zw.CreateRaw(fh)
			if err != nil {
				t.Fatalf("CreateRaw(%s): %v", e.name, err)
			}
			if _, err := rw.Write(comp.Bytes()); err != nil {
				t.Fatalf("WriteRaw(%s): %v", e.name, err)
			}
			continue
		}
		fh := &zip.FileHeader{Name: e.name, Method: zip.Deflate}
		if e.mode != 0 {
			fh.SetMode(e.mode)
		}
		w, err := zw.CreateHeader(fh)
		if err != nil {
			t.Fatalf("CreateHeader(%s): %v", e.name, err)
		}
		if _, err := w.Write(e.body); err != nil {
			t.Fatalf("Write(%s): %v", e.name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("zip close: %v", err)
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

func TestStoreLifecycleRolling404RecoveryOfflineAndTempSweep(t *testing.T) {
	trashed := redirectTrashForStoreTest(t)

	zipV1, shaV1 := buildSyntheticPackZip(t, "celadon", "1.0.0")
	zipV2, shaV2 := buildSyntheticPackZip(t, "celadon", "1.1.0")

	var mu sync.Mutex
	failRemote := false
	assets := map[string][]byte{
		"theme-celadon-1.0.0.zip": zipV1,
	}
	makeCatalog := func(ver, asset, digest string, sz int) []byte {
		b, _ := json.Marshal(Catalog{
			SchemaVersion: 1,
			Tag:           "themes-catalog",
			Themes: []CatalogTheme{{
				ID:        "celadon",
				Name:      "青瓷",
				Version:   ver,
				Order:     20,
				Asset:     asset,
				SizeBytes: int64(sz),
				SHA256:    digest,
				HasScene:  true,
			}},
		})
		return b
	}
	catalogBytes := makeCatalog("1.0.0", "theme-celadon-1.0.0.zip", shaV1, len(zipV1))

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		down := failRemote
		cat := catalogBytes
		name := strings.TrimPrefix(r.URL.Path, "/")
		assetData, hasAsset := assets[name]
		mu.Unlock()
		if down {
			http.Error(w, "offline", http.StatusServiceUnavailable)
			return
		}
		if name == CatalogFileName {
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
	// Seed crashed leftover temp artifacts and a user/themes marker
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

	st := New(Config{RootDir: rootDir, BaseURL: srv.URL + "?channel=stable", CacheTTL: time.Minute})
	for _, stale := range []string{
		filepath.Join(st.CacheDir(), ".dl-celadon-stale.zip"),
		filepath.Join(st.ThemesDir(), ".staging-celadon-stale"),
		filepath.Join(st.ThemesDir(), ".backup-celadon-stale"),
	} {
		if _, err := os.Lstat(stale); !os.IsNotExist(err) {
			t.Fatalf("expected leftover temp entry %s to be swept on init", stale)
		}
	}
	*trashed = nil

	ctx := context.Background()
	res := st.FetchCatalog(ctx, false)
	if res.Error != "" || len(res.Themes) != 1 || res.Themes[0].Status != "available" {
		t.Fatalf("unexpected catalog: %+v", res)
	}

	// Built-in theme install/uninstall rejected
	if _, err := st.Install(ctx, "washi"); err == nil {
		t.Fatal("expected error installing built-in theme")
	}
	if err := st.Uninstall("washi"); err == nil {
		t.Fatal("expected error uninstalling built-in theme")
	}

	// Fresh install must NOT dump any transient .dl-*.zip into Trash
	inst1, err := st.Install(ctx, "celadon")
	if err != nil || inst1.Version != "1.0.0" {
		t.Fatalf("Install v1.0.0: %+v %v", inst1, err)
	}
	if len(*trashed) != 0 {
		t.Fatalf("clean first install must not send transient download buffers to OS Trash, got %v", *trashed)
	}

	// Rolling release replaces 1.0.0 zip (HTTP 404) with 1.1.0 while cached catalog is still within CacheTTL!
	mu.Lock()
	delete(assets, "theme-celadon-1.0.0.zip")
	assets["theme-celadon-1.1.0.zip"] = zipV2
	catalogBytes = makeCatalog("1.1.0", "theme-celadon-1.1.0.zip", shaV2, len(zipV2))
	mu.Unlock()

	// Create a new Store reading the still-fresh 1.0.0 disk cache, then call Install -> must auto-refresh on 404 and install 1.1.0!
	stCached := New(Config{RootDir: rootDir, BaseURL: srv.URL, CacheTTL: time.Minute})
	if err := stCached.Uninstall("celadon"); err != nil {
		t.Fatalf("Uninstall before rolling install: %v", err)
	}
	instRolling, err := stCached.Install(ctx, "celadon")
	if err != nil || instRolling.Version != "1.1.0" {
		t.Fatalf("expected automatic 404 catalog refresh to install 1.1.0, got %+v err=%v", instRolling, err)
	}

	// Offline fallback serves stale cache gracefully
	mu.Lock()
	failRemote = true
	mu.Unlock()
	stOffline := New(Config{RootDir: rootDir, BaseURL: srv.URL, CacheTTL: time.Millisecond})
	time.Sleep(3 * time.Millisecond)
	resOff := stOffline.FetchCatalog(ctx, true)
	if !resOff.Stale || !resOff.Cached || len(resOff.Themes) != 1 || resOff.Themes[0].Status != "installed" {
		t.Fatalf("expected stale offline fallback, got %+v", resOff)
	}

	// Symlink at store/themes/<id> must be refused on both update and uninstall
	if err := st.Uninstall("celadon"); err != nil {
		t.Fatalf("Uninstall(celadon): %v", err)
	}
	symTarget := t.TempDir()
	if sErr := os.Symlink(symTarget, filepath.Join(st.ThemesDir(), "celadon")); sErr == nil {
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
		t.Fatalf("user/themes marker altered: %v", err)
	}
}

func TestStoreURLAndRedirectHardening(t *testing.T) {
	redirectTrashForStoreTest(t)

	stDefault := New(Config{RootDir: t.TempDir()})
	urlCases := []struct {
		url     string
		wantErr bool
	}{
		{"https://github.com/Spanless/AgyTheme/releases/download/themes-catalog/themes-catalog.json", false},
		{"https://objects.githubusercontent.com/github-production-release-asset/asset.zip", false},
		{"https://user:secret@github.com/Spanless/AgyTheme/releases/download/themes-catalog/themes-catalog.json", true},
		{"http://github.com/Spanless/AgyTheme/releases/download/themes-catalog/themes-catalog.json", true},
		{"https://github.com:8443/Spanless/AgyTheme/releases/download/themes-catalog/themes-catalog.json", true},
		{"http://127.0.0.1:9222/json/list", true},
		{"https://evil.example.com/themes-catalog.json", true},
	}
	for _, tc := range urlCases {
		err := stDefault.isAllowedURL(tc.url)
		if (err != nil) != tc.wantErr {
			t.Errorf("default Store.isAllowedURL(%q) err=%v, wantErr=%v", tc.url, err, tc.wantErr)
		}
	}

	// Custom HTTPS loopback BaseURL must forbid http downgrade and cross-port redirects
	stHTTPSLocal := New(Config{RootDir: t.TempDir(), BaseURL: "https://localhost:8443/store"})
	if err := stHTTPSLocal.isAllowedURL("https://localhost:8443/store/themes-catalog.json"); err != nil {
		t.Fatalf("expected pinned https://localhost:8443 allowed: %v", err)
	}
	if err := stHTTPSLocal.isAllowedURL("http://localhost:8443/store/themes-catalog.json"); err == nil {
		t.Fatal("https BaseURL must reject http:// downgrade on same host:port")
	}
	if err := stHTTPSLocal.isAllowedURL("https://localhost:9222/json/list"); err == nil {
		t.Fatal("custom BaseURL must reject cross-port loopback SSRF")
	}

	// Live redirect chain checks: cross-port loopback SSRF, untrusted host, and >10 redirect loop
	cdpVictim := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"schemaVersion":1,"tag":"themes-catalog","themes":[]}`))
	}))
	defer cdpVictim.Close()

	var redirectSrv *httptest.Server
	mode := "cross-port"
	redirectSrv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch mode {
		case "cross-port":
			http.Redirect(w, r, cdpVictim.URL+"/"+CatalogFileName, http.StatusFound)
		case "untrusted":
			http.Redirect(w, r, "https://evil.invalid/"+CatalogFileName, http.StatusFound)
		case "loop":
			http.Redirect(w, r, redirectSrv.URL+"/hop", http.StatusFound)
		}
	}))
	defer redirectSrv.Close()

	stRedir := New(Config{RootDir: t.TempDir(), BaseURL: redirectSrv.URL})
	for _, m := range []string{"cross-port", "untrusted", "loop"} {
		mode = m
		res := stRedir.FetchCatalog(context.Background(), true)
		if res.Error == "" {
			t.Fatalf("redirect mode %q must be rejected", m)
		}
	}
}

func TestStoreZipAndManifestSecurityRejections(t *testing.T) {
	redirectTrashForStoreTest(t)

	goodZip, goodSHA := buildSyntheticPackZip(t, "celadon", "1.0.0")
	baseManifest := `{"id":"celadon","name":"青瓷","version":"2.0.0","order":20}`

	// Spoofed deflate stream > 6 MiB (highly compressible zeroes)
	hugeHook := append([]byte("//"), bytes.Repeat([]byte("a"), maxSingleEntryBytes+1024)...)

	badZips := map[string]struct {
		catVer  string
		size    int64
		sha     string
		rawZip  []byte
		errSub  string
	}{
		"sha_mismatch": {
			catVer: "2.0.0", sha: strings.Repeat("0", 64), rawZip: goodZip, errSub: "SHA-256",
		},
		"size_mismatch": {
			catVer: "2.0.0", size: int64(len(goodZip) + 99), sha: goodSHA, rawZip: goodZip, errSub: "大小不匹配",
		},
		"version_mismatch": func() struct {
			catVer string
			size   int64
			sha    string
			rawZip []byte
			errSub string
		} {
			// Catalog claims 2.0.0 while zip theme.json contains 1.0.0
			return struct {
				catVer string
				size   int64
				sha    string
				rawZip []byte
				errSub string
			}{catVer: "2.0.0", sha: goodSHA, rawZip: goodZip, errSub: "版本不匹配"}
		}(),
		"zip_slip": func() struct {
			catVer string
			size   int64
			sha    string
			rawZip []byte
			errSub string
		} {
			z, h := buildCustomZip(t, []zipEntrySpec{
				{name: "celadon/theme.json", body: []byte(baseManifest)},
				{name: "celadon/palette.json", body: []byte(syntheticPaletteJSON)},
				{name: "../escape.js", body: []byte("alert(1)")},
			})
			return struct {
				catVer string
				size   int64
				sha    string
				rawZip []byte
				errSub string
			}{catVer: "2.0.0", sha: h, rawZip: z, errSub: "越界"}
		}(),
		"backslash_path": func() struct {
			catVer string
			size   int64
			sha    string
			rawZip []byte
			errSub string
		} {
			z, h := buildCustomZip(t, []zipEntrySpec{
				{name: `celadon\theme.json`, body: []byte(baseManifest)},
				{name: "celadon/palette.json", body: []byte(syntheticPaletteJSON)},
			})
			return struct {
				catVer string
				size   int64
				sha    string
				rawZip []byte
				errSub string
			}{catVer: "2.0.0", sha: h, rawZip: z, errSub: "路径非法"}
		}(),
		"symlink_entry": func() struct {
			catVer string
			size   int64
			sha    string
			rawZip []byte
			errSub string
		} {
			z, h := buildCustomZip(t, []zipEntrySpec{
				{name: "celadon/theme.json", body: []byte(baseManifest)},
				{name: "celadon/palette.json", body: []byte(syntheticPaletteJSON)},
				{name: "celadon/hook.js", body: []byte("/etc/passwd"), mode: os.ModeSymlink | 0o777},
			})
			return struct {
				catVer string
				size   int64
				sha    string
				rawZip []byte
				errSub string
			}{catVer: "2.0.0", sha: h, rawZip: z, errSub: "符号链接"}
		}(),
		"unexpected_subdir": func() struct {
			catVer string
			size   int64
			sha    string
			rawZip []byte
			errSub string
		} {
			z, h := buildCustomZip(t, []zipEntrySpec{
				{name: "other/", mode: os.ModeDir | 0o755},
				{name: "celadon/theme.json", body: []byte(baseManifest)},
				{name: "celadon/palette.json", body: []byte(syntheticPaletteJSON)},
			})
			return struct {
				catVer string
				size   int64
				sha    string
				rawZip []byte
				errSub string
			}{catVer: "2.0.0", sha: h, rawZip: z, errSub: "子目录"}
		}(),
		"duplicate_entry": func() struct {
			catVer string
			size   int64
			sha    string
			rawZip []byte
			errSub string
		} {
			z, h := buildCustomZip(t, []zipEntrySpec{
				{name: "theme.json", body: []byte(baseManifest)},
				{name: "celadon/theme.json", body: []byte(baseManifest)},
				{name: "celadon/palette.json", body: []byte(syntheticPaletteJSON)},
			})
			return struct {
				catVer string
				size   int64
				sha    string
				rawZip []byte
				errSub string
			}{catVer: "2.0.0", sha: h, rawZip: z, errSub: "重复文件"}
		}(),
		"missing_palette": func() struct {
			catVer string
			size   int64
			sha    string
			rawZip []byte
			errSub string
		} {
			z, h := buildCustomZip(t, []zipEntrySpec{
				{name: "celadon/theme.json", body: []byte(baseManifest)},
			})
			return struct {
				catVer string
				size   int64
				sha    string
				rawZip []byte
				errSub string
			}{catVer: "2.0.0", sha: h, rawZip: z, errSub: "缺少必需"}
		}(),
		"too_many_entries": func() struct {
			catVer string
			size   int64
			sha    string
			rawZip []byte
			errSub string
		} {
			specs := make([]zipEntrySpec, 0, maxZipEntries+2)
			for i := 0; i <= maxZipEntries; i++ {
				specs = append(specs, zipEntrySpec{name: fmt.Sprintf("f%d.txt", i), body: []byte("x")})
			}
			z, h := buildCustomZip(t, specs)
			return struct {
				catVer string
				size   int64
				sha    string
				rawZip []byte
				errSub string
			}{catVer: "2.0.0", sha: h, rawZip: z, errSub: "数量异常"}
		}(),
		"deflate_over_limit": func() struct {
			catVer string
			size   int64
			sha    string
			rawZip []byte
			errSub string
		} {
			z, h := buildCustomZip(t, []zipEntrySpec{
				{name: "celadon/theme.json", body: []byte(baseManifest)},
				{name: "celadon/palette.json", body: []byte(syntheticPaletteJSON)},
				{name: "celadon/hook.js", body: hugeHook},
			})
			return struct {
				catVer string
				size   int64
				sha    string
				rawZip []byte
				errSub string
			}{catVer: "2.0.0", sha: h, rawZip: z, errSub: "单文件体积上限"}
		}(),
		"spoofed_header_deflate_bomb": func() struct {
			catVer string
			size   int64
			sha    string
			rawZip []byte
			errSub string
		} {
			zero := uint64(0)
			z, h := buildCustomZip(t, []zipEntrySpec{
				{name: "celadon/theme.json", body: []byte(baseManifest)},
				{name: "celadon/palette.json", body: []byte(syntheticPaletteJSON)},
				{name: "celadon/hook.js", body: hugeHook, spoofSz: &zero},
			})
			return struct {
				catVer string
				size   int64
				sha    string
				rawZip []byte
				errSub string
			}{catVer: "2.0.0", sha: h, rawZip: z, errSub: "解压条目"}
		}(),
	}

	var mu sync.Mutex
	curZip := goodZip
	curCat, _ := json.Marshal(Catalog{
		SchemaVersion: 1,
		Tag:           "themes-catalog",
		Themes: []CatalogTheme{{
			ID: "celadon", Name: "青瓷", Version: "1.0.0", Asset: "celadon.zip",
			SizeBytes: int64(len(goodZip)), SHA256: goodSHA,
		}},
	})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		cat, z := curCat, curZip
		mu.Unlock()
		switch strings.TrimPrefix(r.URL.Path, "/") {
		case CatalogFileName:
			_, _ = w.Write(cat)
		case "celadon.zip":
			_, _ = w.Write(z)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	rootDir := t.TempDir()
	st := New(Config{RootDir: rootDir, BaseURL: srv.URL, CacheTTL: time.Minute})
	ctx := context.Background()
	if _, err := st.Install(ctx, "celadon"); err != nil {
		t.Fatalf("baseline Install v1.0.0: %v", err)
	}

	for name, tc := range badZips {
		t.Run(name, func(t *testing.T) {
			mu.Lock()
			curZip = tc.rawZip
			curCat, _ = json.Marshal(Catalog{
				SchemaVersion: 1,
				Tag:           "themes-catalog",
				Themes: []CatalogTheme{{
					ID: "celadon", Name: "青瓷", Version: tc.catVer, Asset: "celadon.zip",
					SizeBytes: tc.size, SHA256: tc.sha,
				}},
			})
			mu.Unlock()
			_ = st.FetchCatalog(ctx, true)
			_, err := st.Install(ctx, "celadon")
			if err == nil || !strings.Contains(err.Error(), tc.errSub) {
				t.Fatalf("case %s: expected error containing %q, got %v", name, tc.errSub, err)
			}
			if ver, ok := readInstalledThemeVersion(filepath.Join(st.ThemesDir(), "celadon")); !ok || ver != "1.0.0" {
				t.Fatalf("case %s corrupted existing installation: ok=%v ver=%q", name, ok, ver)
			}
		})
	}
}

func TestStoreDiskCacheAndCSSSanitization(t *testing.T) {
	redirectTrashForStoreTest(t)

	rootDir := t.TempDir()
	cacheDir := filepath.Join(rootDir, "store", "cache")
	if err := os.MkdirAll(cacheDir, 0o700); err != nil {
		t.Fatal(err)
	}

	validSHA := strings.Repeat("a", 64)
	tampered := diskCatalogCache{
		FetchedAt: time.Now().Add(24 * time.Hour).Unix(), // future timestamp
		Catalog: Catalog{
			SchemaVersion: 1,
			Tag:           "themes-catalog",
			Themes: []CatalogTheme{
				{
					ID:      "../escape",
					Name:    "Traversal",
					Version: "1.0.0",
					Asset:   "escape.zip",
					SHA256:  validSHA,
				},
				{
					ID:      "badver",
					Name:    "BadVer",
					Version: "not-a-semver",
					Asset:   "badver.zip",
					SHA256:  validSHA,
				},
				{
					ID:           "celadon",
					Name:         "青瓷",
					Version:      "1.0.0",
					Asset:        "celadon.zip",
					SHA256:       validSHA,
					PreviewLight: "https://tracker.invalid/spy.png",
					PreviewDark:  `data:image/png;base64,"onload=alert(1)`,
					Accent:       bundle.ThemeAccent{Light: "#1E6B61", Dark: "red; } body { opacity: 0"},
					Swatches:     bundle.ThemeSwatches{Light: []string{"#E7F0ED", "url(https://evil.invalid/x)"}, Dark: []string{"bad {"}},
					StageFallback: &bundle.ThemeModeStrings{
						Light: "linear-gradient(180deg, #EEF4F2, #DCE9E5)",
						Dark:  "</style><script>alert(1)</script>",
					},
					Preview: &bundle.ThemePreviewSpec{
						GreetingSlot: &bundle.PreviewSlotSpec{Background: "url(https://evil.invalid/bg.png)"},
						ComposerSlot: &bundle.PreviewSlotSpec{Height: "2px", Background: "var(--sk-accent)"},
					},
				},
			},
		},
	}
	rawCache, _ := json.Marshal(tampered)
	if err := os.WriteFile(filepath.Join(cacheDir, "catalog.json"), rawCache, 0o600); err != nil {
		t.Fatal(err)
	}

	remoteHits := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		remoteHits++
		b, _ := json.Marshal(Catalog{
			SchemaVersion: 1,
			Tag:           "themes-catalog",
			Themes: []CatalogTheme{{
				ID: "celadon", Name: "青瓷远端", Version: "1.2.0", Asset: "celadon.zip", SHA256: validSHA,
			}},
		})
		_, _ = w.Write(b)
	}))
	defer srv.Close()

	st := New(Config{RootDir: rootDir, BaseURL: srv.URL, CacheTTL: 10 * time.Minute})

	// 1. CachedCatalogSnapshot must sanitize tampered disk cache without network I/O
	snap := st.CachedCatalogSnapshot()
	if len(snap.Themes) != 1 || snap.Themes[0].ID != "celadon" {
		t.Fatalf("expected traversal & badver entries stripped from disk cache, got %+v", snap.Themes)
	}
	th := snap.Themes[0]
	if th.PreviewLight != "" || th.PreviewDark != "" {
		t.Fatalf("expected unsafe preview URIs stripped, got light=%q dark=%q", th.PreviewLight, th.PreviewDark)
	}
	if th.Accent.Light != "#1E6B61" || th.Accent.Dark != "" {
		t.Fatalf("expected unsafe accent stripped, got %+v", th.Accent)
	}
	if len(th.Swatches.Light) != 1 || th.Swatches.Light[0] != "#E7F0ED" || len(th.Swatches.Dark) != 0 {
		t.Fatalf("expected unsafe swatches stripped, got %+v", th.Swatches)
	}
	if th.StageFallback == nil || th.StageFallback.Light == "" || th.StageFallback.Dark != "" {
		t.Fatalf("expected unsafe stageFallback.dark stripped while keeping valid light, got %+v", th.StageFallback)
	}
	if th.Preview == nil || th.Preview.GreetingSlot != nil || th.Preview.ComposerSlot == nil {
		t.Fatalf("expected unsafe greetingSlot stripped while keeping valid composerSlot, got %+v", th.Preview)
	}

	// 2. Future fetchedAt must NOT be treated as fresh indefinitely -> FetchCatalog(ctx, false) must hit remote!
	fresh := st.FetchCatalog(context.Background(), false)
	if remoteHits != 1 || fresh.Cached || len(fresh.Themes) != 1 || fresh.Themes[0].Version != "1.2.0" {
		t.Fatalf("future fetchedAt should trigger remote refresh: remoteHits=%d fresh=%+v", remoteHits, fresh)
	}
}
