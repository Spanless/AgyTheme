package installer

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
)

func TestStagePluginAndSidecar(t *testing.T) {
	dir := filepath.Join(t.TempDir(), PluginName)
	if err := StagePluginFiles(dir, PluginFiles{Version: "9.9.9", Skill: []byte("# skill\n"), Logo: []byte("<svg/>")}); err != nil {
		t.Fatal(err)
	}
	var manifest map[string]any
	raw, err := os.ReadFile(filepath.Join(dir, "plugin.json"))
	if err != nil || json.Unmarshal(raw, &manifest) != nil {
		t.Fatalf("plugin.json unreadable: %v %s", err, raw)
	}
	if manifest["$schema"] != PluginSchema || manifest["name"] != PluginName || manifest["version"] != "9.9.9" || manifest["logo"] != "assets/logo.svg" {
		t.Fatalf("manifest %v", manifest)
	}
	if !strings.HasPrefix(strings.TrimSpace(string(raw)), "{\n  \"$schema\": \""+PluginSchema+"\"") {
		t.Fatalf("$schema must be the first key in plugin.json, got:\n%s", raw)
	}
	allowedKeys := map[string]bool{
		"$schema": true, "name": true, "displayName": true, "version": true,
		"description": true, "author": true, "homepage": true, "repository": true,
		"logo": true, "suggestedPrompts": true, "disabled": true,
	}
	for k := range manifest {
		if !allowedKeys[k] {
			t.Fatalf("unexpected non-schema top-level key %q in plugin.json", k)
		}
	}
	for _, rel := range []string{"README.md", "mcp_config.json", "assets/logo.svg", "skills/agytheme/SKILL.md"} {
		if _, err := os.Stat(filepath.Join(dir, filepath.FromSlash(rel))); err != nil {
			t.Fatalf("missing %s: %v", rel, err)
		}
	}
	mcpRaw, err := os.ReadFile(MCPConfigFile(dir))
	if err != nil {
		t.Fatalf("read staged mcp_config.json: %v", err)
	}
	var mcpCfg struct {
		MCPServers map[string]struct {
			Command string   `json:"command"`
			Args    []string `json:"args"`
		} `json:"mcpServers"`
	}
	if err := json.Unmarshal(mcpRaw, &mcpCfg); err != nil {
		t.Fatalf("invalid staged mcp_config.json: %v", err)
	}
	if mcpCfg.MCPServers["studio"].Command != "${PLUGIN_ROOT}/bin/"+BinaryName() || len(mcpCfg.MCPServers["studio"].Args) != 1 || mcpCfg.MCPServers["studio"].Args[0] != "mcp" {
		t.Fatalf("unexpected staged mcp_config.json: %s", mcpRaw)
	}

	bin := PluginBinary(dir)
	mcpPath, err := WriteMCPConfig(dir, bin, "/data/agytheme")
	if err != nil || mcpPath != MCPConfigFile(dir) {
		t.Fatalf("WriteMCPConfig: %v %s", err, mcpPath)
	}
	mcpWritten, _ := os.ReadFile(mcpPath)
	if !strings.Contains(string(mcpWritten), `"--root"`) || !strings.Contains(string(mcpWritten), `"/data/agytheme"`) {
		t.Fatalf("unexpected written mcp_config.json: %s", mcpWritten)
	}
	if err := RemoveMCPConfig(dir); err != nil || fileExists(mcpPath) {
		t.Fatalf("RemoveMCPConfig: %v", err)
	}
	if err := RemoveMCPConfig(dir); err != nil {
		t.Fatalf("RemoveMCPConfig on missing file: %v", err)
	}
	path, err := WriteSidecar(dir, bin, "/data/agytheme")
	if err != nil || path != SidecarFile(dir) {
		t.Fatalf("WriteSidecar: %v %s", err, path)
	}
	first, _ := os.ReadFile(path)
	var sc struct {
		Command       string            `json:"command"`
		Args          []string          `json:"args"`
		Env           map[string]string `json:"env"`
		RestartPolicy string            `json:"restart_policy"`
		HasWebUI      bool              `json:"has_web_ui"`
		UIConfig      struct {
			Views []struct {
				Path, Entrypoint, Title string
			} `json:"views"`
		} `json:"ui_config"`
	}
	if err := json.Unmarshal(first, &sc); err != nil {
		t.Fatal(err)
	}
	if sc.Command != bin || len(sc.Args) != 3 || sc.Args[0] != "sidecar" || sc.Args[2] != "/data/agytheme" || sc.RestartPolicy != "always" || sc.Env["AGYTHEME_INSTALL_ID"] == "" {
		t.Fatalf("sidecar.json %s", first)
	}
	if !sc.HasWebUI || len(sc.UIConfig.Views) != 1 || sc.UIConfig.Views[0].Path != PaneViewPath ||
		sc.UIConfig.Views[0].Entrypoint != "SIDECAR_UI_ENTRYPOINT_AUX_PANE" || sc.UIConfig.Views[0].Title == "" {
		t.Fatalf("side-pane view in sidecar.json %s", first)
	}
	if _, err := WriteSidecar(dir, bin, "/data/agytheme"); err != nil {
		t.Fatal(err)
	}
	if second, _ := os.ReadFile(path); string(second) == string(first) {
		t.Fatal("a rewrite should carry a new install id")
	}
	if err := RemoveSidecar(dir); err != nil || fileExists(path) {
		t.Fatalf("RemoveSidecar: %v", err)
	}
	if err := RemoveSidecar(dir); err != nil {
		t.Fatalf("RemoveSidecar on a missing dir: %v", err)
	}
}

func TestReadPluginStateFromConfig(t *testing.T) {
	t.Setenv("PATH", t.TempDir())
	t.Setenv("HOME", t.TempDir())
	t.Setenv("USERPROFILE", os.Getenv("HOME"))
	t.Setenv("AGYTHEME_PLUGINS_DIR", "")
	t.Setenv("ANTIGRAVITY_LS_ADDRESS", "")
	t.Setenv("ANTIGRAVITY_CSRF_TOKEN", "")
	root := t.TempDir()
	plugins := filepath.Join(root, "plugins")
	if st := ReadPluginState(plugins); !st.Enabled || st.Source != "default" {
		t.Fatalf("no config: %+v", st)
	}
	if err := os.WriteFile(filepath.Join(root, "config.json"), []byte(`{"plugins":{"agytheme":{"enabled":false}}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if st := ReadPluginState(plugins); st.Enabled || st.Source != "config" {
		t.Fatalf("disabled in config: %+v", st)
	}

	lsSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"plugins": []map[string]any{{"name": PluginName, "enabled": true}},
		})
	}))
	defer lsSrv.Close()
	t.Setenv("ANTIGRAVITY_LS_ADDRESS", lsSrv.URL)
	t.Setenv("ANTIGRAVITY_CSRF_TOKEN", "csrf-1")
	if st := ReadPluginState(plugins); !st.Enabled || st.Source != "ls-rpc" {
		t.Fatalf("ls-rpc plugin state: %+v", st)
	}
}

func fileExists(p string) bool { _, err := os.Stat(p); return err == nil }

func assertPluginNoErr(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
}

func assertPluginContains(t *testing.T, label, text, sub string) {
	t.Helper()
	if !strings.Contains(text, sub) {
		t.Fatalf("%s missing %q:\n%s", label, sub, text)
	}
}

func TestPluginManifestAndReadmeReflectCurrentFeatures(t *testing.T) {
	dir := filepath.Join(t.TempDir(), PluginName)
	assertPluginNoErr(t, StagePluginFiles(dir, PluginFiles{Version: "0.3.0", Skill: []byte("# skill\n"), Logo: []byte("<svg/>")}))

	manifestRaw, err := os.ReadFile(filepath.Join(dir, "plugin.json"))
	assertPluginNoErr(t, err)
	var manifest map[string]any
	assertPluginNoErr(t, json.Unmarshal(manifestRaw, &manifest))
	desc, _ := manifest["description"].(string)
	assertPluginContains(t, "plugin.json description", desc, "四套")
	assertPluginContains(t, "plugin.json description", desc, "动态场景")
	assertPluginContains(t, "plugin.json description", desc, "AgyTheme Studio")
	assertPluginContains(t, "plugin.json description", desc, "中文界面")
	assertPluginContains(t, "plugin.json description", desc, "实时用量统计")

	readmeRaw, err := os.ReadFile(filepath.Join(dir, "README.md"))
	assertPluginNoErr(t, err)
	readme := string(readmeRaw)
	assertPluginContains(t, "plugin README", readme, "Four light/dark theme packs")
	assertPluginContains(t, "plugin README", readme, "WebGL2")
	assertPluginContains(t, "plugin README", readme, "AgyTheme Studio")
	assertPluginContains(t, "plugin README", readme, "Chinese UI")
	assertPluginContains(t, "plugin README", readme, "live usage telemetry")
}

func assertPluginFileText(t *testing.T, path, want string) {
	t.Helper()
	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	if string(got) != want {
		t.Fatalf("%s=%q, want %q", path, string(got), want)
	}
}

func assertPluginFileMissing(t *testing.T, path string) {
	t.Helper()
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("expected %s to be pruned, stat err=%v", path, err)
	}
}

func TestStagePluginFilesSyncsReferencesAndPrunesStale(t *testing.T) {
	dir := filepath.Join(t.TempDir(), PluginName)
	refsDir := filepath.Join(dir, "skills", PluginName, "references")
	initialRefs := fstest.MapFS{
		"references/customization.md": &fstest.MapFile{Data: []byte("# v1 custom")},
		"references/obsolete.md":      &fstest.MapFile{Data: []byte("# old")},
	}
	assertPluginNoErr(t, StagePluginFiles(dir, PluginFiles{
		Version: "1.0.0", Skill: []byte("# skill"), SkillRefs: initialRefs, Logo: []byte("<svg/>"),
	}))
	assertPluginFileText(t, filepath.Join(refsDir, "customization.md"), "# v1 custom")
	assertPluginFileText(t, filepath.Join(refsDir, "obsolete.md"), "# old")

	nextRefs := fstest.MapFS{
		"references/customization.md":   &fstest.MapFile{Data: []byte("# v2 custom")},
		"references/troubleshooting.md": &fstest.MapFile{Data: []byte("# v2 trouble")},
	}
	assertPluginNoErr(t, StagePluginFiles(dir, PluginFiles{
		Version: "1.1.0", Skill: []byte("# skill"), SkillRefs: nextRefs, Logo: []byte("<svg/>"),
	}))
	assertPluginFileText(t, filepath.Join(refsDir, "customization.md"), "# v2 custom")
	assertPluginFileText(t, filepath.Join(refsDir, "troubleshooting.md"), "# v2 trouble")
	assertPluginFileMissing(t, filepath.Join(refsDir, "obsolete.md"))
}

func TestStagePluginFilesHonorsTargetOSForMCPConfig(t *testing.T) {
	if BinaryNameForOS("windows") != "agytheme.exe" || BinaryNameForOS("darwin") != "agytheme" || BinaryNameForOS("linux") != "agytheme" {
		t.Fatalf("unexpected BinaryNameForOS outputs")
	}
	for _, tc := range []struct {
		targetOS string
		wantCmd  string
	}{
		{targetOS: "windows", wantCmd: "${PLUGIN_ROOT}/bin/agytheme.exe"},
		{targetOS: "darwin", wantCmd: "${PLUGIN_ROOT}/bin/agytheme"},
		{targetOS: "linux", wantCmd: "${PLUGIN_ROOT}/bin/agytheme"},
	} {
		t.Run(tc.targetOS, func(t *testing.T) {
			dir := filepath.Join(t.TempDir(), PluginName)
			assertPluginNoErr(t, StagePluginFiles(dir, PluginFiles{Version: "1.0.0", TargetOS: tc.targetOS}))
			raw, err := os.ReadFile(MCPConfigFile(dir))
			assertPluginNoErr(t, err)
			var cfg struct {
				MCPServers map[string]struct {
					Command string `json:"command"`
				} `json:"mcpServers"`
			}
			assertPluginNoErr(t, json.Unmarshal(raw, &cfg))
			if got := cfg.MCPServers["studio"].Command; got != tc.wantCmd {
				t.Fatalf("targetOS=%s command=%q, want %q", tc.targetOS, got, tc.wantCmd)
			}
		})
	}
}
