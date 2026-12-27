package updater

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"path"
	"path/filepath"
	"strings"
	"testing"

	agytheme "github.com/Spanless/AgyTheme"
	"github.com/Spanless/AgyTheme/internal/testkit"
)

const (
	assetName = "AgyTheme-99.1.0-darwin-universal.zip"
	download  = "https://github.com/Spanless/AgyTheme/releases/download/v99.1.0/"
)

func releaseZip(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, body := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func release(tag string) map[string]any {
	return map[string]any{"tag_name": tag, "body": "notes for " + tag, "assets": []map[string]string{
		{"name": assetName, "browser_download_url": download + assetName},
		{"name": "SHA256SUMS", "browser_download_url": download + "SHA256SUMS"},
	}}
}

// install returns an updater for a fake 0.4.0 installation and the folder that holds it.
func install(t *testing.T, client *http.Client) (*Updater, string) {
	t.Helper()
	testkit.Isolate(t)
	root := t.TempDir()
	testkit.Write(t, root, map[string]string{
		"plugin/bin/agytheme":                       "binary 0.4.0",
		"plugin/bin/agytheme.prev":                  "binary 0.3.0",
		"plugin/plugin.json":                        `{"name":"agytheme","version":"0.4.0"}`,
		"plugin/skills/agytheme/SKILL.md":           "skill 0.4.0",
		"plugin/skills/agytheme/references/old.md":  "old 0.4.0",
		"plugin/skills/agytheme/references/both.md": "both 0.4.0",
		"plugin/sidecars/agytheme/sidecar.json":     `{"env":{"AGYTHEME_INSTALL_ID":"id-0.4.0"}}`,
		"data/state.json":                           `{"version":"0.4.0","prevVersion":"0.3.0"}`,
		"data/user/config.json":                     `{"theme":"eclipse"}`,
	})
	return New(Config{
		CurrentVersion: "0.4.0", PluginDir: filepath.Join(root, "plugin"), RootDir: filepath.Join(root, "data"),
		GOOS: "darwin", GOARCH: "arm64", HTTPClient: client,
	}), root
}

func serve(pkg []byte, sum string) *http.Client {
	return testkit.Client(func(w http.ResponseWriter, r *http.Request) {
		switch path.Base(r.URL.Path) {
		case "latest":
			_ = json.NewEncoder(w).Encode(release("v99.1.0"))
		case assetName:
			_, _ = w.Write(pkg)
		case "SHA256SUMS":
			fmt.Fprintf(w, "%s  %s\n", sum, assetName)
		default:
			http.NotFound(w, r)
		}
	})
}

func sha(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func TestUpdateAndRollback(t *testing.T) {
	pkg := releaseZip(t, map[string]string{
		"agytheme/bin/agytheme-darwin-arm64":          "binary 99.1.0",
		"agytheme/plugin.json":                        `{"name":"agytheme","version":"99.1.0"}`,
		"agytheme/skills/agytheme/SKILL.md":           "skill 99.1.0",
		"agytheme/skills/agytheme/references/both.md": "both 99.1.0",
		"agytheme/skills/agytheme/references/../x.md": "outside",
		"agytheme/../../escaped":                      "outside",
	})
	u, root := install(t, serve(pkg, sha(pkg)))
	if err := u.Apply(context.Background()); err != nil {
		t.Fatal(err)
	}
	got := testkit.Snapshot(t, root)
	for name, want := range map[string]string{
		"plugin/bin/agytheme":                       "binary 99.1.0",
		"plugin/bin/agytheme.prev":                  "binary 0.4.0",
		"plugin/skills/agytheme/references/both.md": "both 99.1.0",
		"data/user/config.json":                     `{"theme":"eclipse"}`,
	} {
		if got[name] != want {
			t.Errorf("%s = %q, want %q", name, got[name], want)
		}
	}
	for name, body := range got {
		if body == "outside" {
			t.Errorf("archive wrote outside its folder: %s", name)
		}
	}
	if _, err := u.Rollback(); err != nil {
		t.Fatal(err)
	}
	if bin := testkit.Snapshot(t, root)["plugin/bin/agytheme"]; bin != "binary 0.4.0" {
		t.Errorf("rollback restored %q", bin)
	}
}

func TestFailedUpdateChangesNothing(t *testing.T) {
	pkg := releaseZip(t, map[string]string{
		"agytheme/bin/agytheme-darwin-arm64":          "binary 99.1.0",
		"agytheme/plugin.json":                        `{"name":"agytheme","version":"99.1.0"}`,
		"agytheme/skills/agytheme/SKILL.md":           "skill 99.1.0",
		"agytheme/skills/agytheme/references/both.md": "both 99.1.0",
		"agytheme/skills/agytheme/references/new.md":  "new 99.1.0",
	})
	noBinary := releaseZip(t, map[string]string{"agytheme/plugin.json": `{"version":"99.1.0"}`})
	for name, tc := range map[string]struct {
		pkg     []byte
		sum     string
		blocked string // a folder where the update has to write a file
	}{
		"checksum mismatch":      {pkg, strings.Repeat("0", 64), ""},
		"package without binary": {noBinary, sha(noBinary), ""},
		"fails half way":         {pkg, sha(pkg), "plugin/mcp_config.json"},
	} {
		t.Run(name, func(t *testing.T) {
			u, root := install(t, serve(tc.pkg, tc.sum))
			if tc.blocked != "" {
				testkit.Write(t, root, map[string]string{tc.blocked + "/keep": ""})
			}
			before := testkit.Snapshot(t, root)
			if err := u.Apply(context.Background()); err == nil {
				t.Fatal("update reported success")
			}
			if after := testkit.Snapshot(t, root); !maps.Equal(before, after) {
				t.Errorf("installation changed\nbefore %v\nafter  %v", before, after)
			}
		})
	}
}

func TestReleaseListSkipsOtherReleasesAndWorksOffline(t *testing.T) {
	online := true
	u, _ := install(t, testkit.Client(func(w http.ResponseWriter, r *http.Request) {
		if !online {
			http.Error(w, "down", http.StatusServiceUnavailable)
			return
		}
		draft, beta := release("v99.9.0"), release("v99.2.0-beta.1")
		draft["draft"], beta["prerelease"] = true, true
		// Theme packs are released from the same repository and must never look like an app update.
		_ = json.NewEncoder(w).Encode([]any{release("themes-catalog"), draft, beta, release("v99.1.0")})
	}))
	shipped := len(ParseChangelog(agytheme.EmbeddedChangelog, ""))
	res := u.ListReleases(context.Background(), true)
	if res.LatestVersion != "99.1.0" || !res.UpdateAvailable || len(res.Releases) != shipped+2 {
		t.Errorf("latest %q, update %v, %d releases, want 99.1.0 and %d", res.LatestVersion, res.UpdateAvailable, len(res.Releases), shipped+2)
	}
	online = false
	if res := u.ListReleases(context.Background(), true); !res.Stale || res.LatestVersion != "99.1.0" {
		t.Errorf("offline: %q, stale %v", res.LatestVersion, res.Stale)
	}
}

func TestUpdatesComeOnlyFromTrustedHosts(t *testing.T) {
	const evil = "https://evil.example.com/"
	reached := false
	client := testkit.Client(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Hostname() == "evil.example.com" {
			reached = true
		}
		rel := release("v99.1.0")
		rel["assets"].([]map[string]string)[0]["browser_download_url"] = evil + assetName
		_ = json.NewEncoder(w).Encode(rel)
	})
	u, _ := install(t, client)
	if err := u.Apply(context.Background()); err == nil || reached {
		t.Errorf("package from another host: err %v, contacted %v", err, reached)
	}
	t.Setenv("AGYTHEME_API_BASE_URL", evil+"repos/Spanless/AgyTheme")
	u = New(Config{CurrentVersion: "0.4.0", PluginDir: t.TempDir(), RootDir: t.TempDir(), HTTPClient: client})
	if res := u.Check(context.Background()); res.Status != "error" || reached {
		t.Errorf("source set by the environment: %q, contacted %v", res.Status, reached)
	}
}
