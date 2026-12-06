package main

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	agytheme "github.com/Spanless/AgyTheme"
	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/Spanless/AgyTheme/internal/installer"
	"github.com/Spanless/AgyTheme/internal/shared"
)

func assertMainNoErr(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
}

func assertMainEq[T comparable](t *testing.T, label string, got, want T) {
	t.Helper()
	if got != want {
		t.Fatalf("%s: got %v, want %v", label, got, want)
	}
}

func assertMainContains(t *testing.T, label, text, sub string) {
	t.Helper()
	if !strings.Contains(text, sub) {
		t.Fatalf("%s missing %q:\n%s", label, sub, text)
	}
}

func assertPathMissing(t *testing.T, path string) {
	t.Helper()
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("expected %s to be removed, stat err=%v", path, err)
	}
}

func assertPathExists(t *testing.T, path string) {
	t.Helper()
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("expected %s to exist, stat err=%v", path, err)
	}
}

func unmarshalTrailingJSON(t *testing.T, raw string, dst any) {
	t.Helper()
	idx := strings.Index(raw, "{")
	if idx < 0 {
		t.Fatalf("no JSON object found in output:\n%s", raw)
	}
	if err := json.Unmarshal([]byte(raw[idx:]), dst); err != nil {
		t.Fatalf("invalid JSON in output: %v\n%s", err, raw[idx:])
	}
}

func buildCLIBinary(t *testing.T, dst, version string) string {
	t.Helper()
	args := []string{"build", "-o", dst}
	if version != "" {
		args = append(args, "-ldflags", "-X github.com/Spanless/AgyTheme.Version="+version)
	}
	args = append(args, ".")
	cmd := exec.Command("go", args...)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("go build failed: %v\n%s", err, string(out))
	}
	return dst
}

func runCLICmd(t *testing.T, bin string, env []string, args ...string) (string, string) {
	t.Helper()
	cmd := exec.Command(bin, args...)
	if len(env) > 0 {
		cmd.Env = env
	}
	var stdout, stderr strings.Builder
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		t.Fatalf("run %s %v failed: %v\nstdout:\n%s\nstderr:\n%s", bin, args, err, stdout.String(), stderr.String())
	}
	return stdout.String(), stderr.String()
}

func isolatedEnv(home, xdgRuntime, tmpDir, emptyBinDir string) []string {
	return append(os.Environ(),
		"HOME="+home,
		"USERPROFILE="+home,
		"APPDATA="+filepath.Join(home, "AppData", "Roaming"),
		"LOCALAPPDATA="+filepath.Join(home, "AppData", "Local"),
		"XDG_RUNTIME_DIR="+xdgRuntime,
		"TEMP="+tmpDir,
		"TMP="+tmpDir,
		"TMPDIR="+tmpDir,
		"AG_WIN32_LNK_DIRS="+emptyBinDir,
		"ANTIGRAVITY_LS_ADDRESS=",
		"ANTIGRAVITY_CSRF_TOKEN=",
		"PATH="+emptyBinDir,
	)
}

func TestCLIVersionFlagsAndHelp(t *testing.T) {
	bin := buildCLIBinary(t, filepath.Join(t.TempDir(), installer.BinaryName()), "1.2.3-test")

	outLong, _ := runCLICmd(t, bin, nil, "--version")
	assertMainEq(t, "--version output", strings.TrimSpace(outLong), "1.2.3-test")

	outShort, _ := runCLICmd(t, bin, nil, "-v")
	assertMainEq(t, "-v output", strings.TrimSpace(outShort), "1.2.3-test")

	outSub, _ := runCLICmd(t, bin, nil, "version")
	assertMainEq(t, "version output", strings.TrimSpace(outSub), "1.2.3-test")

	outHelp, _ := runCLICmd(t, bin, nil, "--help")
	assertMainContains(t, "--help usage", outHelp, "AgyTheme CLI Usage (agytheme 1.2.3-test)")
}

func TestStagePluginAcceptsOutFlagAndPositionalDir(t *testing.T) {
	bin := buildCLIBinary(t, filepath.Join(t.TempDir(), installer.BinaryName()), "2.3.4")

	outFlagDir := filepath.Join(t.TempDir(), "via-flag")
	staleRef := filepath.Join(outFlagDir, "skills", "agytheme", "references", "stale.md")
	assertMainNoErr(t, os.MkdirAll(filepath.Dir(staleRef), 0o755))
	assertMainNoErr(t, os.WriteFile(staleRef, []byte("# stale"), 0o644))

	runCLICmd(t, bin, nil, "stage-plugin", "--out", outFlagDir)
	assertPathExists(t, filepath.Join(outFlagDir, "plugin.json"))
	assertPathExists(t, filepath.Join(outFlagDir, "README.md"))
	assertPathExists(t, filepath.Join(outFlagDir, "skills", "agytheme", "SKILL.md"))
	assertPathExists(t, filepath.Join(outFlagDir, "skills", "agytheme", "references", "customization.md"))
	assertPathExists(t, filepath.Join(outFlagDir, "skills", "agytheme", "references", "theme-authoring.md"))
	assertPathExists(t, filepath.Join(outFlagDir, "skills", "agytheme", "references", "troubleshooting.md"))
	assertPathMissing(t, staleRef)

	posDir := filepath.Join(t.TempDir(), "via-pos")
	runCLICmd(t, bin, nil, "stage-plugin", posDir)
	assertPathExists(t, filepath.Join(posDir, "plugin.json"))
	assertPathExists(t, filepath.Join(posDir, "skills", "agytheme", "references", "customization.md"))

	winDir := filepath.Join(t.TempDir(), "via-os-windows")
	runCLICmd(t, bin, nil, "stage-plugin", "--os", "windows", "--out", winDir)
	assertPathExists(t, filepath.Join(winDir, "plugin.json"))
	assertPathMissing(t, filepath.Join(winDir, "mcp_config.json"))

	darwinDir := filepath.Join(t.TempDir(), "via-os-darwin")
	runCLICmd(t, bin, nil, "stage-plugin", "--os", "darwin", darwinDir)
	assertPathExists(t, filepath.Join(darwinDir, "plugin.json"))
	assertPathMissing(t, filepath.Join(darwinDir, "mcp_config.json"))
}

func TestCleanupPluginBinRemovesFailedLeftovers(t *testing.T) {
	binDir := t.TempDir()
	keepBin := filepath.Join(binDir, installer.BinaryName())
	keepPrev := keepBin + ".prev"
	failedFile := filepath.Join(binDir, installer.BinaryName()+".12345.failed")
	oldFile := filepath.Join(binDir, installer.BinaryName()+".prev.123.old")
	for _, p := range []string{keepBin, keepPrev, failedFile, oldFile} {
		assertMainNoErr(t, os.WriteFile(p, []byte("x"), 0o755))
	}
	removed := cleanupPluginBin(binDir)
	assertMainEq(t, "removed count", len(removed), 2)
	assertPathExists(t, keepBin)
	assertPathExists(t, keepPrev)
	assertPathMissing(t, failedFile)
	assertPathMissing(t, oldFile)
}

func TestDoctorHealthEvaluationConditions(t *testing.T) {
	assertMainEq(t, "healthy installed", evaluateDoctorOK(doctorHealth{
		BinaryInstalled: true, SidecarConfigured: true, PluginEnabled: true,
	}), true)
	assertMainEq(t, "missing binary", evaluateDoctorOK(doctorHealth{
		BinaryInstalled: false, SidecarConfigured: true, PluginEnabled: true,
	}), false)
	assertMainEq(t, "missing sidecar", evaluateDoctorOK(doctorHealth{
		BinaryInstalled: true, SidecarConfigured: false, PluginEnabled: true,
	}), false)
	assertMainEq(t, "plugin disabled", evaluateDoctorOK(doctorHealth{
		BinaryInstalled: true, SidecarConfigured: true, PluginEnabled: false,
	}), false)
}

func TestCLIDoctorReportsUnhealthyWhenUninstalled(t *testing.T) {
	bin := buildCLIBinary(t, filepath.Join(t.TempDir(), installer.BinaryName()), agytheme.Version)
	home := t.TempDir()
	pluginsDir := filepath.Join(home, ".gemini", "config", "plugins")
	targetDir := filepath.Join(home, ".gemini", "antigravity", "agytheme")
	env := isolatedEnv(home, t.TempDir(), t.TempDir(), t.TempDir())

	stdout, _ := runCLICmd(t, bin, env, "doctor", "--target-dir", targetDir, "--plugins-dir", pluginsDir)
	var report struct {
		OK      bool `json:"ok"`
		Install struct {
			BinaryInstalled   bool `json:"binaryInstalled"`
			SidecarConfigured bool `json:"sidecarConfigured"`
		} `json:"install"`
	}
	assertMainNoErr(t, json.Unmarshal([]byte(stdout), &report))
	assertMainEq(t, "doctor ok when uninstalled", report.OK, false)
	assertMainEq(t, "binaryInstalled", report.Install.BinaryInstalled, false)
	assertMainEq(t, "sidecarConfigured", report.Install.SidecarConfigured, false)

	pluginDir := installer.PluginDir(pluginsDir)
	binPath := installer.PluginBinary(pluginDir)
	assertMainNoErr(t, os.MkdirAll(filepath.Dir(binPath), 0o755))
	assertMainNoErr(t, os.WriteFile(binPath, []byte("bin"), 0o755))
	_, err := installer.WriteSidecar(pluginDir, binPath, targetDir)
	assertMainNoErr(t, err)

	stdoutInstalled, _ := runCLICmd(t, bin, env, "doctor", "--target-dir", targetDir, "--plugins-dir", pluginsDir)
	assertMainNoErr(t, json.Unmarshal([]byte(stdoutInstalled), &report))
	assertMainEq(t, "doctor ok when installed and enabled", report.OK, true)
	assertMainEq(t, "binaryInstalled after setup", report.Install.BinaryInstalled, true)
	assertMainEq(t, "sidecarConfigured after setup", report.Install.SidecarConfigured, true)

	assertMainNoErr(t, os.WriteFile(filepath.Join(filepath.Dir(pluginsDir), "config.json"), []byte(`{"plugins":{"agytheme":{"enabled":false}}}`), 0o644))
	stdoutDisabled, _ := runCLICmd(t, bin, env, "doctor", "--target-dir", targetDir, "--plugins-dir", pluginsDir)
	assertMainNoErr(t, json.Unmarshal([]byte(stdoutDisabled), &report))
	assertMainEq(t, "doctor ok when plugin disabled", report.OK, false)
}

func TestPrepareInstallConfigPreservesOptionalModulesAndPrunesUnknown(t *testing.T) {
	cfgPath := filepath.Join(t.TempDir(), "config.json")
	initial := `{"enabled":true,"modules":{"theme":true,"nativeThemeYield":false,"cdpAutoRelaunch":false,"obsoleteKey":true}}`
	assertMainNoErr(t, os.WriteFile(cfgPath, []byte(initial), 0o644))

	sel, err := bundle.ParseFeatureSelection("", "")
	assertMainNoErr(t, err)
	installed := map[string]bool{"theme": true, "i18n": true, "metrics": true, "fixes": true}

	cfg, err := prepareInstallConfig(cfgPath, "", "", sel, installed)
	assertMainNoErr(t, err)

	modsV, _ := cfg.Get("modules")
	mods := asOrdered(modsV)
	yieldVal, yieldExists := mods.Get("nativeThemeYield")
	relaunchVal, relaunchExists := mods.Get("cdpAutoRelaunch")
	_, obsoleteExists := mods.Get("obsoleteKey")
	cacheMode, _ := cfg.Get("telemetryCacheMode")

	assertMainEq(t, "nativeThemeYield preserved", yieldExists, true)
	assertMainEq(t, "nativeThemeYield value", yieldVal, any(false))
	assertMainEq(t, "cdpAutoRelaunch preserved", relaunchExists, true)
	assertMainEq(t, "cdpAutoRelaunch value", relaunchVal, any(false))
	assertMainEq(t, "obsoleteKey pruned", obsoleteExists, false)
	assertMainEq(t, "telemetryCacheMode default", cacheMode, any("session"))
}

func TestApplyInstallLaunchModePreservesChoiceAndHonorsFlag(t *testing.T) {
	cfgDefault := shared.NewOrderedMap()
	assertMainEq(t, "default mode", applyInstallLaunchMode(cfgDefault, false), bundle.LaunchModeAutoRelaunch)

	cfgExistingLauncher := shared.NewOrderedMap()
	cfgExistingLauncher.Set("launchMode", bundle.LaunchModeLauncher)
	assertMainEq(t, "preserves existing launcher", applyInstallLaunchMode(cfgExistingLauncher, false), bundle.LaunchModeLauncher)

	cfgExistingOff := shared.NewOrderedMap()
	cfgExistingOff.Set("launchMode", bundle.LaunchModeOff)
	assertMainEq(t, "preserves existing off", applyInstallLaunchMode(cfgExistingOff, false), bundle.LaunchModeOff)

	cfgFlagOverride := shared.NewOrderedMap()
	cfgFlagOverride.Set("launchMode", bundle.LaunchModeOff)
	assertMainEq(t, "flag overrides to launcher", applyInstallLaunchMode(cfgFlagOverride, true), bundle.LaunchModeLauncher)
	gotV, _ := cfgFlagOverride.Get("launchMode")
	assertMainEq(t, "config updated to launcher", gotV, any(bundle.LaunchModeLauncher))
}

func TestPurgeRuntimeFilesRemovesManagedFilesAndEmptyDir(t *testing.T) {
	xdg := t.TempDir()
	t.Setenv("XDG_RUNTIME_DIR", xdg)
	rtDir := filepath.Join(xdg, "agytheme")
	lockFile := filepath.Join(rtDir, "agytheme-daemon-default.pid")
	guardFile := filepath.Join(rtDir, "agytheme-relaunch-guard.json")
	assertMainNoErr(t, os.MkdirAll(rtDir, 0o700))
	assertMainNoErr(t, os.WriteFile(lockFile, []byte("123"), 0o600))
	assertMainNoErr(t, os.WriteFile(guardFile, []byte("{}"), 0o600))

	removed := purgeRuntimeFiles()
	assertMainEq(t, "runtime files removed", removed, true)
	assertPathMissing(t, lockFile)
	assertPathMissing(t, guardFile)
	assertPathMissing(t, rtDir)
}

func TestCLIUninstallPurgeCleansArgvAndRuntimeFiles(t *testing.T) {
	bin := buildCLIBinary(t, filepath.Join(t.TempDir(), installer.BinaryName()), agytheme.Version)
	home := t.TempDir()
	xdg := t.TempDir()
	tmpDir := t.TempDir()
	emptyBin := t.TempDir()
	pluginsDir := filepath.Join(home, ".gemini", "config", "plugins")
	pluginDir := installer.PluginDir(pluginsDir)
	targetDir := filepath.Join(t.TempDir(), "custom-data")

	assertMainNoErr(t, os.MkdirAll(pluginDir, 0o755))
	assertMainNoErr(t, os.MkdirAll(filepath.Join(targetDir, "user"), 0o755))
	assertMainNoErr(t, os.MkdirAll(filepath.Join(home, ".antigravity"), 0o755))
	assertMainNoErr(t, os.MkdirAll(filepath.Join(home, ".antigravity-insiders"), 0o755))

	stableArgv := filepath.Join(home, ".antigravity", "argv.json")
	insidersArgv := filepath.Join(home, ".antigravity-insiders", "argv.json")
	assertMainNoErr(t, os.WriteFile(stableArgv, []byte("{\n  \"remote-debugging-port\": 9222,\n  \"enable-crash-reporter\": true\n}\n"), 0o644))
	assertMainNoErr(t, os.WriteFile(insidersArgv, []byte("{\n  \"remote-debugging-port\": 9555\n}\n"), 0o644))

	rtDir := filepath.Join(xdg, "agytheme")
	lockFile := filepath.Join(rtDir, "agytheme-daemon-default.pid")
	assertMainNoErr(t, os.MkdirAll(rtDir, 0o700))
	assertMainNoErr(t, os.WriteFile(lockFile, []byte("99"), 0o600))

	stdout, _ := runCLICmd(t, bin, isolatedEnv(home, xdg, tmpDir, emptyBin),
		"uninstall", "--purge", "--target-dir", targetDir, "--plugins-dir", pluginsDir)

	var report struct {
		OK             bool                   `json:"ok"`
		PluginRemoved  string                 `json:"pluginRemoved"`
		ArgvStatus     []installer.ArgvResult `json:"argvStatus"`
		RuntimeCleaned bool                   `json:"runtimeCleaned"`
	}
	assertMainNoErr(t, json.Unmarshal([]byte(stdout), &report))
	assertMainEq(t, "uninstall ok", report.OK, true)
	assertMainEq(t, "pluginRemoved", report.PluginRemoved, "removed")
	assertMainEq(t, "runtimeCleaned", report.RuntimeCleaned, true)
	assertMainEq(t, "argvStatus count", len(report.ArgvStatus), 2)
	assertMainEq(t, "stable argv removed", report.ArgvStatus[0].Action, "removed")
	assertMainEq(t, "insiders custom argv preserved", report.ArgvStatus[1].Action, "preserved")

	assertPathMissing(t, lockFile)
	assertPathMissing(t, rtDir)
	assertPathMissing(t, targetDir)

	stableAfter, err := os.ReadFile(stableArgv)
	assertMainNoErr(t, err)
	var stableJSON map[string]any
	assertMainNoErr(t, json.Unmarshal(stableAfter, &stableJSON))
	assertMainEq(t, "stable argv remaining keys", len(stableJSON), 1)
	assertMainEq(t, "stable argv keeps user key", stableJSON["enable-crash-reporter"], any(true))

	insidersAfter, err := os.ReadFile(insidersArgv)
	assertMainNoErr(t, err)
	assertMainContains(t, "insiders custom port kept", string(insidersAfter), "9555")
}

func TestCLIRollbackSwapsStateAndSyncsPluginMetadata(t *testing.T) {
	home := t.TempDir()
	xdg := t.TempDir()
	tmpDir := t.TempDir()
	emptyBin := t.TempDir()
	pluginsDir := filepath.Join(home, ".gemini", "config", "plugins")
	pluginDir := installer.PluginDir(pluginsDir)
	targetDir := filepath.Join(t.TempDir(), "data")

	binPath := installer.PluginBinary(pluginDir)
	prevPath := installer.PluginPrevBinary(pluginDir)
	assertMainNoErr(t, os.MkdirAll(filepath.Dir(binPath), 0o755))
	assertMainNoErr(t, os.MkdirAll(filepath.Join(targetDir, "user"), 0o755))
	// Pin daemon --once to an unused port/file so rollback tests never touch a live IDE on 9222/9223.
	isolatedCfg := `{"portFile":"` + filepath.ToSlash(filepath.Join(targetDir, "no-port")) + `","fallbackPort":1,"allowedOrigins":[]}`
	assertMainNoErr(t, os.WriteFile(filepath.Join(targetDir, "user", "config.json"), []byte(isolatedCfg), 0o644))

	cliBin := buildCLIBinary(t, filepath.Join(t.TempDir(), installer.BinaryName()), "0.5.0")
	buildCLIBinary(t, binPath, "0.5.0")
	buildCLIBinary(t, prevPath, "0.4.2")
	assertMainNoErr(t, os.WriteFile(filepath.Join(pluginDir, "plugin.json"), []byte(`{"version":"0.5.0"}`), 0o644))
	staleRef := filepath.Join(pluginDir, "skills", "agytheme", "references", "stale.md")
	assertMainNoErr(t, os.MkdirAll(filepath.Dir(staleRef), 0o755))
	assertMainNoErr(t, os.WriteFile(staleRef, []byte("# stale"), 0o644))
	initState := bundle.InstallState{Version: "0.5.0", PrevVersion: "0.4.2"}
	assertMainNoErr(t, os.WriteFile(filepath.Join(targetDir, "state.json"), shared.MarshalPretty(initState, "  "), 0o644))

	stdout, _ := runCLICmd(t, cliBin, isolatedEnv(home, xdg, tmpDir, emptyBin),
		"rollback", "--target-dir", targetDir, "--plugins-dir", pluginsDir)

	var report struct {
		OK             bool   `json:"ok"`
		Version        string `json:"version"`
		PrevVersion    string `json:"prevVersion"`
		MetadataSynced bool   `json:"metadataSynced"`
	}
	unmarshalTrailingJSON(t, stdout, &report)
	assertMainEq(t, "rollback ok", report.OK, true)
	assertMainEq(t, "rollback version", report.Version, "0.4.2")
	assertMainEq(t, "rollback prevVersion", report.PrevVersion, "0.5.0")
	assertMainEq(t, "rollback metadataSynced", report.MetadataSynced, true)

	var st bundle.InstallState
	assertMainEq(t, "state.json readable", shared.ReadJSONFile(filepath.Join(targetDir, "state.json"), &st), true)
	assertMainEq(t, "state.json version", st.Version, "0.4.2")
	assertMainEq(t, "state.json prevVersion", st.PrevVersion, "0.5.0")

	rawManifest, err := os.ReadFile(filepath.Join(pluginDir, "plugin.json"))
	assertMainNoErr(t, err)
	var manifest map[string]any
	assertMainNoErr(t, json.Unmarshal(rawManifest, &manifest))
	assertMainEq(t, "plugin.json version synced", manifest["version"], any("0.4.2"))
	assertPathExists(t, filepath.Join(pluginDir, "skills", "agytheme", "references", "customization.md"))
	assertPathExists(t, filepath.Join(pluginDir, "skills", "agytheme", "references", "theme-authoring.md"))
	assertPathExists(t, filepath.Join(pluginDir, "skills", "agytheme", "references", "troubleshooting.md"))
	assertPathMissing(t, staleRef)
}
