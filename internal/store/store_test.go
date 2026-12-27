package store_test

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"maps"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/Spanless/AgyTheme/internal/store"
	"github.com/Spanless/AgyTheme/internal/testkit"
)

type entry struct {
	name, body string
	symlink    bool
}

func pack(t *testing.T, entries ...entry) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, e := range entries {
		h := &zip.FileHeader{Name: e.name, Method: zip.Deflate}
		if e.symlink {
			h.SetMode(os.ModeSymlink | 0o777)
		}
		w, err := zw.CreateHeader(h)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(e.body)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func theme(version string) []entry {
	files := testkit.Theme("ink")
	return []entry{
		{name: "ink/theme.json", body: strings.Replace(files["theme.json"], "1.0.0", version, 1)},
		{name: "ink/palette.json", body: files["palette.json"]},
		{name: "ink/hook.js", body: files["hook.js"]},
	}
}

func listing(version string, zipped []byte) store.CatalogTheme {
	sum := sha256.Sum256(zipped)
	return store.CatalogTheme{ID: "ink", Name: "Ink", Version: version, Asset: "ink.zip", SizeBytes: int64(len(zipped)), SHA256: hex.EncodeToString(sum[:])}
}

func catalog(w http.ResponseWriter, themes ...store.CatalogTheme) {
	_ = json.NewEncoder(w).Encode(store.Catalog{SchemaVersion: 1, Tag: store.DefaultCatalogTag, Themes: themes})
}

func TestInstallRejectsUnsafePackages(t *testing.T) {
	testkit.Isolate(t)
	var offer store.CatalogTheme
	var zipped []byte
	root := t.TempDir()
	st := store.New(store.Config{RootDir: root, BaseURL: store.DefaultBaseURL, HTTPClient: testkit.Client(func(w http.ResponseWriter, r *http.Request) {
		if path.Base(r.URL.Path) == store.CatalogFileName {
			catalog(w, offer)
			return
		}
		_, _ = w.Write(zipped)
	})})
	install := func(z []byte, change func(*store.CatalogTheme)) error {
		t.Helper()
		zipped, offer = z, listing("2.0.0", z)
		change(&offer)
		if res := st.FetchCatalog(context.Background(), true); res.Error != "" {
			t.Fatal(res.Error)
		}
		_, err := st.Install(context.Background(), "ink")
		return err
	}
	if err := install(pack(t, theme("1.0.0")...), func(c *store.CatalogTheme) { c.Version = "1.0.0" }); err != nil {
		t.Fatal(err)
	}
	files := func() map[string]string {
		all := testkit.Snapshot(t, root)
		maps.DeleteFunc(all, func(name, _ string) bool { return strings.HasPrefix(name, "store/cache/") })
		return all
	}
	before := files()
	if !strings.Contains(before["store/themes/ink/theme.json"], "1.0.0") {
		t.Fatalf("nothing installed: %v", before)
	}

	v2, none := theme("2.0.0"), func(*store.CatalogTheme) {}
	with := func(e entry) []byte { return pack(t, append(v2[:2:2], e)...) }
	for name, tc := range map[string]struct {
		zipped []byte
		change func(*store.CatalogTheme)
	}{
		"wrong checksum":      {pack(t, v2...), func(c *store.CatalogTheme) { c.SHA256 = strings.Repeat("0", 64) }},
		"wrong size":          {pack(t, v2...), func(c *store.CatalogTheme) { c.SizeBytes++ }},
		"other version":       {pack(t, theme("1.5.0")...), none},
		"path leaves folder":  {with(entry{name: "../escape.js", body: "1"}), none},
		"backslash path":      {with(entry{name: `ink\..\..\escape.js`, body: "1"}), none},
		"symlink":             {with(entry{name: "ink/hook.js", body: "/etc/passwd", symlink: true}), none},
		"same file twice":     {with(v2[0]), none},
		"decompression bomb":  {with(entry{name: "ink/hook.js", body: "//" + strings.Repeat("a", 7<<20)}), none},
		"theme does not load": {pack(t, v2[0], entry{name: "ink/palette.json", body: "{}"}), none},
	} {
		if err := install(tc.zipped, tc.change); err == nil {
			t.Errorf("%s: installed", name)
		}
		if after := files(); !maps.Equal(before, after) {
			t.Fatalf("%s: files changed", name)
		}
	}
	if err := install(pack(t, v2...), none); err != nil || !strings.Contains(files()["store/themes/ink/theme.json"], "2.0.0") {
		t.Errorf("valid update failed: %v", err)
	}
}

func TestCatalogOffersWhatThisVersionRuns(t *testing.T) {
	testkit.Isolate(t)
	listed := func(version, minEngine string) store.CatalogTheme {
		e := listing(version, []byte(version))
		e.MinEngine = minEngine
		return e
	}
	old := []store.CatalogTheme{listed("1.0.0", "")}
	for _, tc := range []struct {
		name             string
		themes, releases []store.CatalogTheme
		version, status  string
	}{
		{"no releases list", old, nil, "1.0.0", "available"},
		{"newest that runs", old, []store.CatalogTheme{listed("3.0.0", "999.0.0"), listed("2.0.0", "0.0.1")}, "2.0.0", "available"},
		{"falls back to the old list", old, []store.CatalogTheme{listed("3.0.0", "999.0.0")}, "1.0.0", "available"},
		{"nothing runs", nil, []store.CatalogTheme{listed("4.0.0", "999.1.0"), listed("3.0.0", "999.0.0")}, "3.0.0", "needs_engine"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			st := store.New(store.Config{RootDir: t.TempDir(), BaseURL: store.DefaultBaseURL, HTTPClient: testkit.Client(func(w http.ResponseWriter, _ *http.Request) {
				_ = json.NewEncoder(w).Encode(store.Catalog{SchemaVersion: 1, Themes: tc.themes, Releases: tc.releases})
			})})
			got := st.FetchCatalog(context.Background(), true).Themes
			if len(got) != 1 || got[0].Version != tc.version || got[0].Status != tc.status {
				t.Fatalf("got %+v, want version %s %s", got, tc.version, tc.status)
			}
			if _, err := st.Install(context.Background(), "ink"); tc.status == "needs_engine" && (err == nil || !strings.Contains(err.Error(), "999.0.0")) {
				t.Fatalf("install must name the version it needs, got %v", err)
			}
		})
	}
}

func TestDownloadsStayOnTrustedHosts(t *testing.T) {
	testkit.Isolate(t)
	const asset = "https://objects.githubusercontent.com/themes-catalog.json"
	for _, tc := range []struct {
		base, redirect string
		ok             bool
	}{
		{store.DefaultBaseURL, asset, true},
		{store.DefaultBaseURL, "http://objects.githubusercontent.com/themes-catalog.json", false},
		{store.DefaultBaseURL, "https://objects.githubusercontent.com:8443/themes-catalog.json", false},
		{store.DefaultBaseURL, "https://user:secret@objects.githubusercontent.com/themes-catalog.json", false},
		{store.DefaultBaseURL, "https://example.org/themes-catalog.json", false},
		{store.DefaultBaseURL, "http://127.0.0.1:9222/json/list", false},
		{"http://127.0.0.1:8000/store", "http://127.0.0.1:9222/json/list", false},
		{"http://github.com/Spanless/AgyTheme", asset, false},
		{"https://user:secret@github.com/Spanless/AgyTheme", asset, false},
	} {
		followed := false
		client := testkit.Client(func(w http.ResponseWriter, r *http.Request) {
			if path.Base(r.URL.Path) == store.CatalogFileName && r.URL.String() != tc.redirect {
				http.Redirect(w, r, tc.redirect, http.StatusFound)
				return
			}
			followed = true
			catalog(w)
		})
		res := store.New(store.Config{RootDir: t.TempDir(), BaseURL: tc.base, HTTPClient: client}).FetchCatalog(context.Background(), true)
		if (res.Error == "") != tc.ok || followed != tc.ok {
			t.Errorf("%s -> %s: error %q, followed %v", tc.base, tc.redirect, res.Error, followed)
		}
	}
}

// Catalog text ends up in Studio's markup and styles, whether it comes from the network or from the disk cache.
func TestCatalogCannotInjectMarkup(t *testing.T) {
	testkit.Isolate(t)
	bad := listing("1.0.0", nil)
	bad.PreviewLight, bad.PreviewDark = "https://example.org/track.png", `data:image/png;base64,"onload=alert(1)`
	bad.Accent = bundle.ThemeAccent{Light: "#1E6B61", Dark: "red; } body { opacity: 0"}
	bad.Swatches = bundle.ThemeSwatches{Light: []string{"#E7F0ED", "url(https://example.org/x)"}}
	bad.StageFallback = &bundle.ThemeModeStrings{Light: "linear-gradient(#FFFFFF, #000000)", Dark: "</style><script>"}
	escape, noVersion := listing("1.0.0", nil), listing("latest", nil)
	escape.ID = "../escape"
	noVersion.ID = "nover"

	root := t.TempDir()
	st := store.New(store.Config{RootDir: root, BaseURL: store.DefaultBaseURL, HTTPClient: testkit.Client(func(w http.ResponseWriter, _ *http.Request) {
		catalog(w, bad, escape, noVersion)
	})})
	fetched := st.FetchCatalog(context.Background(), true)
	cache := filepath.Join(st.CacheDir(), "catalog.json")
	raw, err := json.Marshal(map[string]any{"fetchedAt": 1, "catalog": store.Catalog{SchemaVersion: 1, Tag: store.DefaultCatalogTag, Themes: []store.CatalogTheme{bad, escape, noVersion}}})
	if err != nil {
		t.Fatal(err)
	}
	testkit.Write(t, filepath.Dir(cache), map[string]string{"catalog.json": string(raw)})
	cached := store.New(store.Config{RootDir: root, BaseURL: store.DefaultBaseURL}).CachedCatalogSnapshot()
	for from, res := range map[string]store.CatalogResult{"network": fetched, "cache": cached} {
		if len(res.Themes) != 1 {
			t.Errorf("%s: %d themes, error %q", from, len(res.Themes), res.Error)
			continue
		}
		out, _ := json.Marshal(res.Themes[0])
		for _, text := range []string{"example.org", "onload", "body {", "script"} {
			if strings.Contains(string(out), text) {
				t.Errorf("%s: kept %q in %s", from, text, out)
			}
		}
		if res.Themes[0].Accent.Light != "#1E6B61" {
			t.Errorf("%s: dropped a valid color", from)
		}
	}
}
