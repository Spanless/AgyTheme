package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
	"unicode/utf16"

	agytheme "github.com/Spanless/AgyTheme"
	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/Spanless/AgyTheme/internal/cdp"
	"github.com/Spanless/AgyTheme/internal/daemon"
	"github.com/Spanless/AgyTheme/internal/installer"
	"github.com/Spanless/AgyTheme/internal/mcp"
	"github.com/Spanless/AgyTheme/internal/pane"
	"github.com/Spanless/AgyTheme/internal/shared"
	"github.com/Spanless/AgyTheme/internal/updater"
)

type cliArgs []string

func (a cliArgs) has(flag string) bool {
	for _, x := range a {
		if x == flag || strings.HasPrefix(x, flag+"=") {
			return true
		}
	}
	return false
}

func (a cliArgs) get(flag, fallback string) string {
	for i, x := range a {
		if x == flag && i+1 < len(a) {
			return a[i+1]
		}
		if strings.HasPrefix(x, flag+"=") {
			return x[len(flag)+1:]
		}
	}
	return fallback
}

const usage = `AgyTheme CLI Usage (agytheme %s):
  agytheme install    [--channel auto|stable|insiders] [--preset light|dark] [--only theme,i18n,metrics,fixes] [--without <list>] [--with-launcher] [--sync-user] [--target-dir <dir>] [--plugins-dir <dir>]
  agytheme doctor     [--channel auto|stable|insiders] [--target-dir <dir>] [--plugins-dir <dir>]
  agytheme verify     [--safe-mode] [--channel auto|stable|insiders] [--target-dir <dir>]
  agytheme update     [--check] [--target-dir <dir>] [--plugins-dir <dir>]
  agytheme rollback   [--target-dir <dir>] [--plugins-dir <dir>]
  agytheme uninstall  [--purge] [--target-dir <dir>] [--plugins-dir <dir>]
  agytheme sidecar    [--root <dir>] [--core-dir <dir>]   (run by Antigravity from the plugin's sidecar.json)
  agytheme mcp        [--root <dir>] [--core-dir <dir>]   (run by Antigravity from the plugin's mcp_config.json)
  agytheme daemon     [--once] [--safe-mode] [--channel auto|stable|insiders] [--port-file <file>] [--root <dir>] [--core-dir <dir>]
  agytheme version
`

func resolveSubcommand(args cliArgs) (string, cliArgs) {
	if len(args) == 0 {
		return "help", nil
	}
	if args[0] == "--version" || args[0] == "-v" {
		return "version", args[1:]
	}
	if !strings.HasPrefix(args[0], "-") {
		return args[0], args[1:]
	}
	return "help", args
}

func main() {
	args := cliArgs(os.Args[1:])
	if d := args.get("--plugins-dir", ""); d != "" {
		abs, _ := filepath.Abs(d)
		_ = os.Setenv("AGYTHEME_PLUGINS_DIR", abs)
	}
	sub, args := resolveSubcommand(args)
	switch sub {
	case "daemon":
		runDaemon(args)
	case "sidecar":
		runSidecar(args)
	case "relaunch-host":
		runRelaunchHost(args)
	case "mcp":
		runMCP(args)
	case "stage-plugin":
		runStagePlugin(args)
	case "bundle":
		runBundle(args)
	case "install":
		runInstall(args)
	case "doctor":
		runDoctor(args)
	case "verify":
		runVerify(args)
	case "update":
		runUpdate(args)
	case "rollback":
		runRollback(args)
	case "uninstall":
		runUninstall(args)
	case "version", "--version", "-v":
		fmt.Println(agytheme.Version)
	default:
		fmt.Printf(usage, agytheme.Version)
	}
}

func printJSON(w io.Writer, v any) {
	w.Write(shared.MarshalPretty(v, "  "))
}

func ordered(kv ...any) *shared.OrderedMap {
	om := shared.NewOrderedMap()
	for i := 0; i+1 < len(kv); i += 2 {
		om.Set(kv[i].(string), kv[i+1])
	}
	return om
}

func fatalf(format string, a ...any) {
	fmt.Fprintf(os.Stderr, format+"\n", a...)
	os.Exit(1)
}

func selfPath() string {
	p := shared.SelfExecutable()
	if r, err := filepath.EvalSymlinks(p); err == nil {
		return r
	}
	return p
}

func resolveRoot(flag string) string {
	if flag != "" {
		abs, _ := filepath.Abs(flag)
		return abs
	}
	exeDir := filepath.Dir(selfPath())
	if filepath.Base(exeDir) == "bin" && shared.FileExists(filepath.Join(filepath.Dir(exeDir), "user")) {
		return filepath.Dir(exeDir)
	}
	if def := installer.DefaultTargetDir(); shared.FileExists(filepath.Join(def, "user")) {
		return def
	}
	cwd, _ := os.Getwd()
	return cwd
}

func resolveSource(coreDir string) bundle.Source {
	if coreDir != "" {
		abs, _ := filepath.Abs(coreDir)
		return bundle.DirSource(abs)
	}
	return bundle.EmbeddedSource()
}

func targetDirArg(args cliArgs) string {
	d := args.get("--target-dir", installer.DefaultTargetDir())
	abs, err := filepath.Abs(d)
	if err != nil {
		return d
	}
	return abs
}

func daemonCli(args cliArgs) bundle.CliOpts {
	return bundle.CliOpts{
		SafeMode: args.has("--safe-mode"),
		RunOnce:  args.has("--once"),
		Channel:  args.get("--channel", ""),
		PortFile: args.get("--port-file", ""),
	}
}

func makeSpawnRelaunch(logFile string) func(cdp.HostProc) error {
	self := selfPath()
	return func(proc cdp.HostProc) error {
		cmdArgs := []string{"relaunch-host", "--pid", strconv.Itoa(proc.Pid), "--app-path", proc.AppPath}
		if logFile != "" {
			cmdArgs = append(cmdArgs, "--log-file", logFile)
		}
		_, err := shared.SpawnDetachedHidden(self, cmdArgs...)
		return err
	}
}

func appendRelaunchLog(logFile, msg string) {
	if logFile == "" {
		return
	}
	_ = os.MkdirAll(filepath.Dir(logFile), 0o700)
	f, err := os.OpenFile(logFile, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return
	}
	defer f.Close()
	_, _ = fmt.Fprintln(f, msg)
}

func runRelaunchHost(args cliArgs) {
	pid, _ := strconv.Atoi(strings.TrimSpace(args.get("--pid", "")))
	appPath := strings.TrimSpace(args.get("--app-path", ""))
	logFile := strings.TrimSpace(args.get("--log-file", ""))
	if err := cdp.ExecuteRelaunchHost(pid, appPath); err != nil {
		msg := fmt.Sprintf("[RelaunchHost] %v", err)
		appendRelaunchLog(logFile, msg)
		if logFile == "" {
			fmt.Fprintln(os.Stderr, msg)
		}
		os.Exit(1)
	}
	msg := fmt.Sprintf("[RelaunchHost] Relaunched %s (old PID %d) with --remote-debugging-port=0", appPath, pid)
	appendRelaunchLog(logFile, msg)
	if logFile == "" {
		fmt.Println(msg)
	}
}

func runDaemon(args cliArgs) {
	cli := daemonCli(args)
	opts := daemon.Options{
		RootDir: resolveRoot(args.get("--root", "")),
		Source:  resolveSource(args.get("--core-dir", "")),
		Cli:     cli,
	}
	if !cli.RunOnce {
		opts.SpawnRelaunch = makeSpawnRelaunch("")
	}
	daemon.Run(opts)
}

func runSidecar(args cliArgs) {
	rootDir := resolveRoot(args.get("--root", ""))
	daemon.Run(daemon.Options{
		RootDir:       rootDir,
		Source:        resolveSource(args.get("--core-dir", "")),
		Cli:           daemonCli(args),
		Sidecar:       true,
		SpawnRelaunch: makeSpawnRelaunch(daemon.SidecarLogFile(rootDir)),
	})
}

func runMCP(args cliArgs) {
	rootDir := resolveRoot(args.get("--root", ""))
	src := resolveSource(args.get("--core-dir", ""))
	plugin := pluginDir()
	studioPage := bundle.NewStudioPage(src)
	upd := updater.New(updater.Config{
		CurrentVersion: agytheme.Version,
		PluginDir:      plugin,
		RootDir:        rootDir,
		PostSwap: func(newBin, dataDir string) {
			_, _ = installer.WriteMCPConfig(plugin, newBin, dataDir)
			cmd := exec.Command(newBin, "daemon", "--once", "--root", dataDir)
			shared.HideWindow(cmd)
			if err := cmd.Start(); err == nil {
				go func() { _ = cmd.Wait() }()
			}
		},
	})
	api := &pane.API{
		RootDir: rootDir,
		Source:  src,
		Updater: upd,
		Doctor: func() pane.DoctorStatus {
			return fastMCPDoctorStatus(rootDir)
		},
	}
	if err := mcp.ServeStdio(os.Stdin, os.Stdout, mcp.NewServer(api, studioPage)); err != nil {
		fatalf("[ERROR] mcp server: %v", err)
	}
}

func hasAllowedCDPTarget(targets []shared.CdpTarget, allowed []string) bool {
	for _, t := range targets {
		if t.Type == "page" && t.WebSocketDebuggerURL != "" && !strings.HasPrefix(t.URL, "devtools://") &&
			shared.IsAllowedOrigin(t.URL, allowed) {
			return true
		}
	}
	return false
}

// Probe DevToolsActivePort directly without opening a WebSocket so open_studio stays ~2ms.
func fastMCPDoctorStatus(rootDir string) pane.DoctorStatus {
	rawCfg := map[string]any{}
	shared.ReadJSONFile(filepath.Join(rootDir, "user", "config.json"), &rawCfg)
	ch, _ := rawCfg["channel"].(string)
	ch = strings.TrimSpace(ch)
	if ch == "" {
		ch = "auto"
	}
	var allowed []string
	if arr, ok := rawCfg["allowedOrigins"].([]any); ok {
		for _, x := range arr {
			if s, ok := x.(string); ok && strings.TrimSpace(s) != "" {
				allowed = append(allowed, s)
			}
		}
	}
	endpoints := bundle.ResolveActiveChannelEndpoints(ch, rawCfg, bundle.CliOpts{})
	seen := map[int]bool{}
	var activePorts, fallbackPorts []int
	for _, ep := range endpoints {
		if p := shared.ReadPortFromFile(ep.PortFile); p > 0 && !seen[p] {
			seen[p] = true
			activePorts = append(activePorts, p)
		}
		if ep.ChannelInstalled && ep.FallbackPort > 0 && !seen[ep.FallbackPort] {
			seen[ep.FallbackPort] = true
			fallbackPorts = append(fallbackPorts, ep.FallbackPort)
		}
	}
	probeAny := func(ports []int, timeout time.Duration) bool {
		if len(ports) == 0 {
			return false
		}
		if len(ports) == 1 {
			return hasAllowedCDPTarget(shared.FetchTargetsFromPort(ports[0], timeout), allowed)
		}
		resCh := make(chan bool, len(ports))
		for _, p := range ports {
			go func(port int) {
				resCh <- hasAllowedCDPTarget(shared.FetchTargetsFromPort(port, timeout), allowed)
			}(p)
		}
		for range ports {
			if <-resCh {
				return true
			}
		}
		return false
	}
	if probeAny(activePorts, 350*time.Millisecond) || probeAny(fallbackPorts, 250*time.Millisecond) {
		return pane.DoctorStatus{OK: true, Summary: "运行正常 · CDP 已连接", CdpReachable: true}
	}
	return pane.DoctorStatus{OK: false, Summary: "未连接到 Antigravity 调试端口，请手动重启一次 Antigravity", CdpReachable: false}
}

func runStagePlugin(args cliArgs) {
	outDir := args.get("--out", "")
	targetOS := strings.TrimSpace(args.get("--os", ""))
	if outDir == "" {
		for i := 0; i < len(args); i++ {
			a := args[i]
			if a == "--out" || a == "--os" {
				i++
				continue
			}
			if strings.HasPrefix(a, "-") {
				continue
			}
			outDir = a
			break
		}
	}
	if outDir == "" {
		fatalf("usage: agytheme stage-plugin [--os darwin|linux|windows] [--out] <dir>")
	}
	if err := installer.StagePluginFiles(outDir, installer.PluginFiles{
		Version: agytheme.Version, TargetOS: targetOS, Skill: agytheme.PluginSkill, SkillRefs: agytheme.PluginSkillRefs, Logo: agytheme.PluginLogo,
	}); err != nil {
		fatalf("[ERROR] %v", err)
	}
}

func runBundle(args cliArgs) {
	ctrl := bundle.NewController(bundle.Options{
		RootDir: resolveRoot(args.get("--root", "")),
		Source:  resolveSource(args.get("--core-dir", "")),
		Cli:     daemonCli(args),
	})
	ctrl.RebuildIfNeeded()
	cfg, script, patchVersion := ctrl.State()
	if args.has("--json") {
		printJSON(os.Stdout, ordered("patchVersion", patchVersion, "enabled", cfg.Enabled, "preset", cfg.Preset,
			"channel", cfg.Channel, "modules", cfg.Modules, "endpoints", cfg.Endpoints, "script", script))
		return
	}
	fmt.Print(script)
}

func runDaemonOnce(targetDir string, extra []string, inherit bool) {
	bin := daemonBinary()
	cmdArgs := append([]string{"daemon", "--once", "--root", targetDir}, extra...)
	cmd := exec.Command(bin, cmdArgs...)
	if inherit {
		cmd.Stdout = os.Stdout
		cmd.Stderr = os.Stderr
	} else {
		shared.HideWindow(cmd)
	}
	_ = cmd.Run()
}

func expectedPatchVersions(targetDir, channel string) (withPane, withoutPane string) {
	c1 := bundle.NewController(bundle.Options{
		RootDir:  targetDir,
		Source:   bundle.EmbeddedSource(),
		Cli:      bundle.CliOpts{Channel: channel},
		SidePane: true,
	})
	c1.RebuildIfNeeded()
	c2 := bundle.NewController(bundle.Options{
		RootDir:  targetDir,
		Source:   bundle.EmbeddedSource(),
		Cli:      bundle.CliOpts{Channel: channel},
		SidePane: false,
	})
	c2.RebuildIfNeeded()
	return c1.PatchVersion(), c2.PatchVersion()
}

func waitForSidecarTakeover(env installer.Env, prevPid int, prevVersion, wantPaneVer, wantNoPaneVer string, expectStyle bool, timeout time.Duration) bool {
	deadline := time.Now().Add(timeout)
	pidFile := daemon.PidFile("")
	newPidSeen := false
	for time.Now().Before(deadline) {
		pid, active := shared.ReadActiveLockPid(pidFile)
		if active && pid > 0 && pid != prevPid {
			newPidSeen = true
			live := installer.InspectLiveWindow(&env, "", 0)
			if live.Reachable {
				curVer, _ := live.StateValue("version").(string)
				versionReady := curVer != "" && (curVer == wantPaneVer || curVer == wantNoPaneVer || curVer != prevVersion)
				if versionReady && (!expectStyle || live.StateBool("hasStyle")) {
					return true
				}
			}
		}
		time.Sleep(150 * time.Millisecond)
	}
	return newPidSeen
}

func pluginDir() string { return installer.PluginDir(installer.DefaultPluginsDir()) }

func daemonBinary() string {
	if bin := installer.PluginBinary(pluginDir()); shared.FileExists(bin) {
		return bin
	}
	return selfPath()
}

func resolveLauncherMode(launchMode string) string {
	switch runtime.GOOS {
	case "darwin":
		switch launchMode {
		case bundle.LaunchModeLauncher:
			return "launcher-app"
		case bundle.LaunchModeOff:
			return "off"
		default:
			return "cold-start-relaunch"
		}
	case "windows":
		return "in-place-lnk"
	}
	return "desktop-entry"
}

func readConfigLaunchMode(targetDir string) string {
	raw := map[string]any{}
	shared.ReadJSONFile(filepath.Join(targetDir, "user", "config.json"), &raw)
	lm, _ := raw["launchMode"].(string)
	mods, _ := raw["modules"].(map[string]any)
	return bundle.ResolveLaunchMode(lm, mods)
}

func applyInstallLaunchMode(cfg *shared.OrderedMap, withLauncher bool) string {
	if withLauncher {
		cfg.Set("launchMode", bundle.LaunchModeLauncher)
		if modsV, ok := cfg.Get("modules"); ok {
			if mods := asOrdered(modsV); mods != nil {
				mods.Delete("cdpAutoRelaunch")
			}
		}
		return bundle.LaunchModeLauncher
	}
	if v, ok := cfg.Get("launchMode"); ok {
		if s, ok := v.(string); ok {
			if norm, valid := bundle.NormalizeLaunchMode(s); valid {
				cfg.Set("launchMode", norm)
				return norm
			}
		}
	}
	var rawMods map[string]any
	if modsV, ok := cfg.Get("modules"); ok {
		if mods := asOrdered(modsV); mods != nil {
			rawMods = map[string]any{}
			for _, k := range mods.Keys() {
				if mv, ok := mods.Get(k); ok {
					rawMods[k] = mv
				}
			}
		}
	}
	return bundle.ResolveLaunchMode("", rawMods)
}

func readState(targetDir string) bundle.InstallState {
	var st bundle.InstallState
	shared.ReadJSONFile(filepath.Join(targetDir, "state.json"), &st)
	return st
}

type doctorHealth struct {
	BinaryInstalled   bool
	SidecarConfigured bool
	PluginEnabled     bool
}

func evaluateDoctorOK(h doctorHealth) bool {
	return h.BinaryInstalled && h.SidecarConfigured && h.PluginEnabled
}

func runDoctor(args cliArgs) {
	channel := args.get("--channel", "auto")
	targetDir := targetDirArg(args)
	env := installer.DetectEnvironment(channel)
	live := installer.InspectLiveWindow(&env, "", 0)
	plugin := pluginDir()
	bin := installer.PluginBinary(plugin)
	sidecarFile := installer.SidecarFile(plugin)
	mcpFile := installer.MCPConfigFile(plugin)
	binaryInstalled := shared.FileExists(bin)
	sidecarConfigured := shared.FileExists(sidecarFile)
	mcpConfigured := shared.FileExists(mcpFile)
	pluginState := installer.ReadPluginState(installer.DefaultPluginsDir())
	var sidecarPid any
	if pid, active := shared.ReadActiveLockPid(daemon.PidFile("")); active && pid > 0 {
		sidecarPid = pid
	}
	state := readState(targetDir)
	var installedVersion any
	if state.Version != "" {
		installedVersion = state.Version
	}
	var features any
	if state.Features != nil {
		features = state.Features
	}
	ok := evaluateDoctorOK(doctorHealth{
		BinaryInstalled:   binaryInstalled,
		SidecarConfigured: sidecarConfigured,
		PluginEnabled:     pluginState.Enabled,
	})
	report := ordered(
		"ok", ok,
		"runtime", ordered(
			"version", agytheme.Version,
			"go", runtime.Version(),
			"executable", selfPath(),
			"platform", shared.Platform(),
			"arch", runtime.GOARCH,
		),
		"antigravity", ordered(
			"channel", env.Channel,
			"appExists", env.AppExists,
			"appVersion", env.AppVersion,
			"cdpStatus", installer.EffectiveCdpStatus(env, live),
			"launcherMode", resolveLauncherMode(readConfigLaunchMode(targetDir)),
			"portFile", env.PortFile,
			"portFileExists", env.PortFileExists,
			"channels", env.Channels,
		),
		"install", ordered(
			"targetDir", targetDir,
			"pluginDir", plugin,
			"binary", bin,
			"binaryInstalled", binaryInstalled,
			"sidecarFile", sidecarFile,
			"sidecarConfigured", sidecarConfigured,
			"mcpFile", mcpFile,
			"mcpConfigured", mcpConfigured,
			"sidecarPid", sidecarPid,
			"plugin", pluginState,
			"log", daemon.SidecarLogFile(targetDir),
			"installedVersion", installedVersion,
			"features", features,
			"rollbackAvailable", shared.FileExists(installer.PluginPrevBinary(plugin)),
		),
		"liveWindow", live,
	)
	printJSON(os.Stdout, report)
}

func fileSHA(path string) string {
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return ""
	}
	return fmt.Sprintf("%x", h.Sum(nil))
}

func copyFileAtomic(src, dst string, perm os.FileMode) error {
	data, err := os.ReadFile(src)
	if err != nil {
		return err
	}
	return installer.WriteFileAtomic(dst, data, perm)
}

func installBinary(dst, prev string) (any, error) {
	lock, err := updater.AcquireUpdateLock()
	if err != nil {
		return nil, err
	}
	defer lock.Release()

	self := selfPath()
	if resolved, err := filepath.EvalSymlinks(dst); err == nil && resolved == self {
		return nil, nil
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return nil, err
	}
	var backup any
	if dstInfo, err := os.Stat(dst); err == nil {
		if selfInfo, sErr := os.Stat(self); sErr == nil && dstInfo.Size() == selfInfo.Size() {
			if dstSHA := fileSHA(dst); dstSHA != "" && dstSHA == fileSHA(self) {
				return nil, nil
			}
		}
		if err := os.Remove(prev); err != nil && !os.IsNotExist(err) {
			_ = os.Rename(prev, fmt.Sprintf("%s.%d.old", prev, time.Now().Unix()))
		}
		if err := os.Rename(dst, prev); err != nil {
			return nil, err
		}
		backup = prev
	}
	if err := copyFileAtomic(self, dst, 0o755); err != nil {
		if backup != nil {
			_ = os.Rename(prev, dst)
		}
		return nil, err
	}
	return backup, nil
}

func cleanupPluginBin(binDir string) []string {
	removed := []string{}
	entries, err := os.ReadDir(binDir)
	if err != nil {
		return removed
	}
	keep := map[string]bool{installer.BinaryName(): true, installer.BinaryName() + ".prev": true}
	for _, e := range entries {
		name := e.Name()
		if keep[name] || e.IsDir() || !strings.HasPrefix(name, "agytheme") {
			continue
		}
		if strings.HasPrefix(name, "agytheme-") || strings.HasSuffix(name, ".old") || strings.HasSuffix(name, ".tmp") || strings.HasSuffix(name, ".failed") {
			if os.Remove(filepath.Join(binDir, name)) == nil {
				removed = append(removed, name)
			}
		}
	}
	return removed
}

func asOrdered(v any) *shared.OrderedMap {
	if om, ok := v.(*shared.OrderedMap); ok {
		return om
	}
	return nil
}

func isTruthyString(v any) bool {
	s, ok := v.(string)
	return ok && s != ""
}

func prepareInstallConfig(cfgPath, cliChannel, presetArg string, sel bundle.FeatureSelection, installed map[string]bool) (*shared.OrderedMap, error) {
	cfg := shared.NewOrderedMap()
	if raw, err := os.ReadFile(cfgPath); err == nil {
		if err := json.Unmarshal([]byte(shared.StripUtf8Bom(string(raw))), cfg); err != nil {
			return nil, fmt.Errorf("%s is not valid JSON: %w", cfgPath, err)
		}
	}
	if v, _ := cfg.Get("enabled"); func() bool { _, ok := v.(bool); return !ok }() {
		cfg.Set("enabled", true)
	}
	if cliChannel != "" {
		cfg.Set("channel", cliChannel)
	} else if v, _ := cfg.Get("channel"); !isTruthyString(v) {
		cfg.Set("channel", "auto")
	}
	if presetArg != "" {
		cfg.Set("preset", bundle.NormalizePreset(presetArg))
	} else {
		curPreset, _ := cfg.Get("preset")
		s, _ := curPreset.(string)
		cfg.Set("preset", bundle.NormalizePreset(s))
	}
	if v, _ := cfg.Get("telemetryLayout"); !isTruthyString(v) {
		cfg.Set("telemetryLayout", "compact")
	}
	if v, _ := cfg.Get("telemetryCacheMode"); !isTruthyString(v) {
		cfg.Set("telemetryCacheMode", "session")
	}
	modsV, _ := cfg.Get("modules")
	mods := asOrdered(modsV)
	if mods == nil {
		mods = shared.NewOrderedMap()
		cfg.Set("modules", mods)
	}
	allowed := map[string]bool{}
	for _, k := range bundle.ModuleKeys {
		allowed[k] = true
	}
	for _, k := range bundle.OptionalModuleKeys {
		allowed[k] = true
	}
	for _, k := range mods.Keys() {
		if !allowed[k] {
			mods.Delete(k)
		}
	}
	if sel.Explicit {
		for _, g := range bundle.FeatureGroups {
			for _, k := range g.ConfigKeys {
				mods.Set(k, sel.ModulesPatch[k])
			}
		}
	}
	isBool := func(k string) bool { v, _ := mods.Get(k); _, ok := v.(bool); return ok }
	if !installed["theme"] {
		mods.Set("theme", false)
	} else if !isBool("theme") {
		mods.Set("theme", true)
	}
	if !installed["i18n"] {
		mods.Set("i18n", false)
	}
	if !installed["metrics"] {
		mods.Set("metrics", false)
	}
	if !installed["fixes"] {
		mods.Set("zoomShortcuts", false)
	}
	return cfg, nil
}

func runInstall(args cliArgs) {
	cliChannel := args.get("--channel", "")
	presetArg := args.get("--preset", "")
	onlyArg := args.get("--only", args.get("--features", ""))
	withoutArg := args.get("--without", args.get("--skip", ""))
	withLauncher := args.has("--with-launcher")
	syncUser := args.has("--sync-user")
	targetDir := targetDirArg(args)

	sel, err := bundle.ParseFeatureSelection(onlyArg, withoutArg)
	if err != nil {
		fatalf("[ERROR] %v", err)
	}
	plugin := pluginDir()
	bin := installer.PluginBinary(plugin)
	if err := os.MkdirAll(targetDir, 0o755); err != nil {
		fatalf("[ERROR] Cannot create %s: %v", targetDir, err)
	}
	backupCreated, err := installBinary(bin, installer.PluginPrevBinary(plugin))
	if err != nil {
		fatalf("[ERROR] Failed to install binary to %s: %v", bin, err)
	}
	binCleaned := cleanupPluginBin(filepath.Dir(bin))

	if err := installer.StagePluginFiles(plugin, installer.PluginFiles{
		Version: agytheme.Version, Skill: agytheme.PluginSkill, SkillRefs: agytheme.PluginSkillRefs, Logo: agytheme.PluginLogo,
	}); err != nil {
		fatalf("[ERROR] Cannot write the plugin into %s: %v", plugin, err)
	}

	userDir := filepath.Join(targetDir, "user")
	_ = os.MkdirAll(userDir, 0o755)
	_ = fs.WalkDir(agytheme.UserFS, "user", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		dst := filepath.Join(userDir, filepath.Base(p))
		if syncUser || !shared.FileExists(dst) {
			if data, err := agytheme.UserFS.ReadFile(p); err == nil {
				_ = os.WriteFile(dst, data, 0o644)
			}
		}
		return nil
	})

	installed := map[string]bool{}
	for _, id := range bundle.FeatureIDs() {
		installed[id] = !sel.Explicit || sel.Selected[id]
	}

	cfgPath := filepath.Join(userDir, "config.json")
	cfg, err := prepareInstallConfig(cfgPath, cliChannel, presetArg, sel, installed)
	if err != nil {
		fatalf("[ERROR] %v", err)
	}
	effectiveLaunchMode := applyInstallLaunchMode(cfg, withLauncher)
	if err := installer.WriteFileAtomic(cfgPath, shared.MarshalPretty(cfg, "  "), 0o644); err != nil {
		fatalf("[ERROR] Cannot write %s: %v", cfgPath, err)
	}

	prevState := readState(targetDir)
	state := bundle.InstallState{Version: agytheme.Version}
	if prevState.Version != "" && prevState.Version != agytheme.Version {
		state.PrevVersion = prevState.Version
	} else if prevState.PrevVersion != "" {
		state.PrevVersion = prevState.PrevVersion
	}
	if sel.Explicit {
		state.Features = installed
	}
	_ = installer.WriteFileAtomic(filepath.Join(targetDir, "state.json"), shared.MarshalPretty(state, "  "), 0o644)

	cfgChannel, _ := cfg.Get("channel")
	chStr, _ := cfgChannel.(string)
	argvStatus := installer.EnsureArgvRemoteDebugging(chStr)
	launcherInfo := installer.EnsureCdpLaunchers(chStr, withLauncher || effectiveLaunchMode == bundle.LaunchModeLauncher)

	// Snapshot previous sidecar PID and injected version BEFORE writing sidecar.json or stopping old daemons
	// so Antigravity restarts the sidecar at most once and takeover finishes immediately on match.
	prevSidecarPid, _ := shared.ReadActiveLockPid(daemon.PidFile(""))
	preEnv := installer.DetectEnvironment(chStr)
	preLive := installer.InspectLiveWindow(&preEnv, "", 0)
	preVersion, _ := preLive.StateValue("version").(string)
	wantPaneVer, wantNoPaneVer := expectedPatchVersions(targetDir, chStr)
	cfgEnabled, _ := cfg.Get("enabled")
	expectStyle, _ := cfgEnabled.(bool)

	mcpFile, err := installer.WriteMCPConfig(plugin, bin, targetDir)
	if err != nil {
		fatalf("[ERROR] Cannot write %s: %v", mcpFile, err)
	}
	_ = installer.RefreshMCPServer()
	pluginState := installer.ReadPluginState(installer.DefaultPluginsDir())
	var enableErr any
	if !pluginState.Enabled {
		if err := installer.EnablePlugin(); err != nil {
			enableErr = err.Error()
		} else {
			pluginState = installer.ReadPluginState(installer.DefaultPluginsDir())
		}
	}

	// Write sidecar.json right before terminating the previous daemon so Antigravity respawns
	// the new sidecar once without slow MCP/plugin checks pushing it into WaitForPidLock's 5s backoff.
	sidecarFile, err := installer.WriteSidecar(plugin, bin, targetDir)
	if err != nil {
		fatalf("[ERROR] Cannot write %s: %v", sidecarFile, err)
	}
	if prevSidecarPid > 0 && prevSidecarPid != os.Getpid() {
		if curPid, active := shared.ReadActiveLockPid(daemon.PidFile("")); active && curPid == prevSidecarPid {
			_ = shared.TerminatePid(prevSidecarPid)
		}
	}
	if !pluginState.Enabled || !preLive.Reachable {
		installer.StopRunningDaemonProcesses()
	}

	// Give Antigravity's plugin host a moment to restart the sidecar with its live web UI before falling back to a one-shot daemon injection.
	sidecarTookOver := false
	if pluginState.Enabled && preLive.Reachable {
		sidecarTookOver = waitForSidecarTakeover(preEnv, prevSidecarPid, preVersion, wantPaneVer, wantNoPaneVer, expectStyle, 4500*time.Millisecond)
	}
	if !sidecarTookOver {
		runDaemonOnce(targetDir, nil, true)
	}

	postEnv := installer.DetectEnvironment(chStr)
	live := installer.InspectLiveWindow(&postEnv, "", 0)
	cdpStatus := installer.EffectiveCdpStatus(postEnv, live)
	var features any
	if state.Features != nil {
		features = state.Features
	}
	report := ordered(
		"ok", true,
		"version", agytheme.Version,
		"targetDir", targetDir,
		"pluginDir", plugin,
		"binary", bin,
		"sidecarFile", sidecarFile,
		"mcpFile", mcpFile,
		"plugin", ordered("enabled", pluginState.Enabled, "source", pluginState.Source, "enableError", enableErr),
		"features", features,
		"appVersion", postEnv.AppVersion,
		"cdpStatus", cdpStatus,
		"launcherMode", resolveLauncherMode(effectiveLaunchMode),
		"launcherInfo", launcherInfo,
		"userSynced", syncUser,
		"backupCreated", backupCreated,
		"argvStatus", argvStatus,
		"binCleaned", binCleaned,
		"config", cfg,
		"liveWindow", live,
	)
	var buf bytes.Buffer
	buf.WriteString("\n[Install Complete] ")
	buf.Write(shared.MarshalPretty(report, "  "))
	os.Stdout.Write(buf.Bytes())
	fmt.Fprintln(os.Stderr, "\n"+installSummary(cdpStatus, live, pluginState.Enabled))
}

func installSummary(cdpStatus string, live installer.Live, pluginEnabled bool) string {
	switch {
	case !pluginEnabled:
		return "[agytheme] 文件已装好，但 AgyTheme 插件在 Antigravity 里处于停用状态：请在 Antigravity 的插件设置里启用它（或运行 agy plugin enable agytheme）。"
	case live.Reachable && live.StateBool("hasStyle"):
		return "[agytheme] 安装完成，已在 Antigravity 中生效。"
	case cdpStatus == "ready":
		return "[agytheme] 安装完成，Antigravity 窗口加载完后即生效。"
	default:
		return "[agytheme] 安装完成。若 Antigravity 当前正在运行，请手动退出并重新打开一次以启用调试端口并生效。"
	}
}

func runVerify(args cliArgs) {
	safeMode := args.has("--safe-mode")
	channel := args.get("--channel", "auto")
	targetDir := targetDirArg(args)
	var extra []string
	if safeMode {
		extra = append(extra, "--safe-mode")
	}
	if channel != "" && channel != "auto" {
		extra = append(extra, "--channel", channel)
	}
	runDaemonOnce(targetDir, extra, true)
	env := installer.DetectEnvironment(channel)
	live := installer.InspectLiveWindow(&env, "", 0)
	cdpStatus := installer.EffectiveCdpStatus(env, live)
	ok := live.Reachable && (live.StateBool("hasStyle") || (live.Pages != nil && *live.Pages == 0))
	printJSON(os.Stdout, ordered(
		"ok", ok,
		"version", live.StateValue("version"),
		"themeStyle", live.StateBool("hasStyle"),
		"cdpStatus", cdpStatus,
		"safeMode", safeMode,
		"channel", channel,
		"live", live,
	))
	if !ok {
		os.Exit(1)
	}
}

func runUpdate(args cliArgs) {
	targetDir := targetDirArg(args)
	u := updater.New(updater.Config{
		CurrentVersion: agytheme.Version,
		PluginDir:      pluginDir(),
		RootDir:        targetDir,
	})
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	if args.has("--check") {
		res := u.Check(ctx)
		printJSON(os.Stdout, res)
		if res.Status == "error" {
			os.Exit(1)
		}
		return
	}
	if err := u.Apply(ctx); err != nil {
		printJSON(os.Stderr, u.Status())
		fatalf("[ERROR] %v", err)
	}
	st := u.Status()
	if st.Phase == "done" {
		plugin := pluginDir()
		_, _ = installer.WriteMCPConfig(plugin, installer.PluginBinary(plugin), targetDir)
		_ = installer.RefreshMCPServer()
	}
	printJSON(os.Stdout, st)
}

func runRollback(args cliArgs) {
	lock, err := updater.AcquireUpdateLock()
	if err != nil {
		fatalf("[ERROR] %v", err)
	}
	releasedLock := false
	releaseLock := func() {
		if !releasedLock {
			releasedLock = true
			lock.Release()
		}
	}
	defer releaseLock()

	targetDir := targetDirArg(args)
	plugin := pluginDir()
	bin := installer.PluginBinary(plugin)
	prev := installer.PluginPrevBinary(plugin)
	if !shared.FileExists(prev) {
		fatalf("[ERROR] No backup found at %s", prev)
	}
	tmp := fmt.Sprintf("%s.%d.%d.rollback", bin, os.Getpid(), time.Now().UnixNano())
	_ = os.Remove(tmp)
	if shared.FileExists(bin) {
		if err := os.Rename(bin, tmp); err != nil {
			fatalf("[ERROR] Cannot move %s: %v", bin, err)
		}
	}
	if err := os.Rename(prev, bin); err != nil {
		_ = os.Rename(tmp, bin)
		fatalf("[ERROR] Cannot restore %s: %v", prev, err)
	}
	if shared.FileExists(tmp) {
		if err := os.Rename(tmp, prev); err != nil {
			_ = os.Remove(tmp)
		}
	}
	curVer, prevVer := updater.SwapStateVersions(targetDir, agytheme.Version, bin)
	metaErr := updater.SyncPluginMetadata(bin, plugin)
	if metaErr != nil {
		fmt.Fprintf(os.Stderr, "[agytheme] warning: failed to sync plugin metadata after rollback: %v\n", metaErr)
	}
	if _, err := installer.WriteSidecar(plugin, bin, targetDir); err != nil {
		fatalf("[ERROR] Cannot rewrite the sidecar manifest: %v", err)
	}
	if _, err := installer.WriteMCPConfig(plugin, bin, targetDir); err != nil {
		fatalf("[ERROR] Cannot rewrite the MCP config: %v", err)
	}
	releaseLock()
	_ = installer.RefreshMCPServer()
	runDaemonOnce(targetDir, nil, true)
	env := installer.DetectEnvironment("auto")
	live := installer.InspectLiveWindow(&env, "", 0)
	printJSON(os.Stdout, ordered(
		"ok", true,
		"version", curVer,
		"prevVersion", prevVer,
		"restoredFrom", prev,
		"restoredTo", bin,
		"metadataSynced", metaErr == nil,
		"live", live,
	))
}

func waitForSidecarExit(timeout time.Duration) bool {
	pidFile := daemon.PidFile("")
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if _, active := shared.ReadActiveLockPid(pidFile); !active {
			return true
		}
		time.Sleep(250 * time.Millisecond)
	}
	return false
}

func removePluginDir(dir string) string {
	if !shared.FileExists(dir) {
		return "absent"
	}
	if agy := installer.FindAgy(); agy != "" {
		shared.RunCmd(20*time.Second, agy, "plugin", "uninstall", installer.PluginName)
	}
	if err := os.RemoveAll(dir); err == nil || !shared.FileExists(dir) {
		return "removed"
	}
	if runtime.GOOS == "windows" {
		script := "Start-Sleep -Seconds 3; Remove-Item -LiteralPath '" + strings.ReplaceAll(dir, "'", "''") + "' -Recurse -Force -ErrorAction SilentlyContinue"
		u16 := utf16.Encode([]rune(script))
		raw := make([]byte, len(u16)*2)
		for i, c := range u16 {
			raw[2*i] = byte(c)
			raw[2*i+1] = byte(c >> 8)
		}
		encoded := base64.StdEncoding.EncodeToString(raw)
		if _, err := shared.SpawnDetachedHidden("powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded); err == nil {
			return "scheduled"
		}
	}
	return "failed"
}

func purgeRuntimeFiles() bool {
	rtDir := shared.RuntimeDir()
	removed := false
	if entries, err := os.ReadDir(rtDir); err == nil {
		for _, e := range entries {
			name := e.Name()
			if strings.HasPrefix(name, "agytheme-") && os.Remove(filepath.Join(rtDir, name)) == nil {
				removed = true
			}
		}
	}
	// Remove RuntimeDir only when empty so unrelated files are never deleted.
	if os.Remove(rtDir) == nil {
		removed = true
	}
	return removed
}

func runUninstall(args cliArgs) {
	targetDir := targetDirArg(args)
	plugin := pluginDir()
	cfgPath := filepath.Join(targetDir, "user", "config.json")

	_ = installer.RemoveSidecar(plugin)
	_ = installer.RemoveMCPConfig(plugin)
	_ = installer.RefreshMCPServer()
	sidecarStopped := waitForSidecarExit(8 * time.Second)
	installer.StopRunningDaemonProcesses()
	installer.RemoveCdpLaunchers()
	argvStatus := installer.RemoveCdpArgv()
	uiRestored := false
	if raw, err := os.ReadFile(cfgPath); err == nil {
		cfg := shared.NewOrderedMap()
		if json.Unmarshal([]byte(shared.StripUtf8Bom(string(raw))), cfg) == nil {
			cfg.Set("enabled", false)
			if os.WriteFile(cfgPath, shared.MarshalPretty(cfg, "  "), 0o644) == nil {
				runDaemonOnce(targetDir, nil, false)
				_ = os.WriteFile(cfgPath, raw, 0o644)
				uiRestored = true
			}
		}
	}
	pluginRemoved := removePluginDir(plugin)
	dataKept := any(filepath.Join(targetDir, "user"))
	runtimeCleaned := false
	if args.has("--purge") {
		runtimeCleaned = purgeRuntimeFiles()
		if os.RemoveAll(targetDir) == nil {
			dataKept = nil
		}
	}
	printJSON(os.Stdout, ordered(
		"ok", pluginRemoved != "failed",
		"pluginDir", plugin,
		"pluginRemoved", pluginRemoved,
		"sidecarStopped", sidecarStopped,
		"uiRestored", uiRestored,
		"argvStatus", argvStatus,
		"runtimeCleaned", runtimeCleaned,
		"userConfigKept", dataKept,
	))
	if pluginRemoved == "failed" {
		fmt.Fprintf(os.Stderr, "[agytheme] 插件文件夹没能删除，请关闭 Antigravity 后手动删除：%s\n", plugin)
		os.Exit(1)
	}
	fmt.Fprintln(os.Stderr, "[agytheme] 已卸载：Antigravity 恢复原样，AgyTheme 不会再运行。")
}
