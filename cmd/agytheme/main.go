package main

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	agytheme "github.com/Spanless/AgyTheme"
	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/Spanless/AgyTheme/internal/installer"
	"github.com/Spanless/AgyTheme/internal/shared"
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
  agytheme install    [--channel auto|stable|insiders] [--preset light|dark] [--only theme,i18n,metrics,fixes] [--without <list>] [--with-launcher] [--legacy-argv] [--sync-user] [--target-dir <dir>] [--plugins-dir <dir>]
  agytheme doctor     [--channel auto|stable|insiders] [--target-dir <dir>] [--plugins-dir <dir>]
  agytheme verify     [--safe-mode] [--channel auto|stable|insiders] [--target-dir <dir>]
  agytheme update     [--check] [--target-dir <dir>] [--plugins-dir <dir>]
  agytheme rollback   [--target-dir <dir>] [--plugins-dir <dir>]
  agytheme uninstall  [--purge] [--target-dir <dir>] [--plugins-dir <dir>]
  agytheme sidecar    [--root <dir>] [--core-dir <dir>]   (run by Antigravity from the plugin's sidecar.json)
  agytheme mcp        [--root <dir>] [--core-dir <dir>]   (run by Antigravity from the plugin's mcp_config.json)
  agytheme daemon     [--once] [--disable] [--safe-mode] [--channel auto|stable|insiders] [--port-file <file>] [--root <dir>] [--core-dir <dir>]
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
	trimmed := strings.TrimSpace(flag)
	if trimmed != "" && !strings.Contains(trimmed, "${") {
		abs, _ := filepath.Abs(trimmed)
		// Manifests written by pre-plugin_data versions pin --root to the legacy dir and in-app updates
		// carry it forward; canonicalize so those installs migrate instead of staying on the legacy layout.
		if legacy := installer.LegacyTargetDir(); legacy != "" && installer.PathsEqual(abs, legacy) {
			if def := installer.DefaultTargetDir(); def != "" && !installer.PathsEqual(def, legacy) {
				_, _ = installer.MigrateLegacyDataDir(def)
				if shared.FileExists(filepath.Join(def, "user", "config.json")) || !shared.FileExists(filepath.Join(legacy, "user", "config.json")) {
					return def
				}
			}
		}
		return abs
	}
	exeDir := filepath.Dir(selfPath())
	if filepath.Base(exeDir) == "bin" && shared.FileExists(filepath.Join(filepath.Dir(exeDir), "user")) {
		return filepath.Dir(exeDir)
	}
	if def := installer.DefaultTargetDir(); def != "" {
		if shared.FileExists(filepath.Join(def, "user")) || !shared.FileExists(filepath.Join(installer.LegacyTargetDir(), "user")) {
			return def
		}
		if legacy := installer.LegacyTargetDir(); legacy != "" && shared.FileExists(filepath.Join(legacy, "user")) {
			_, _ = installer.MigrateLegacyDataDir(def)
			return def
		}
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
		Disable:  args.has("--disable"),
		Channel:  args.get("--channel", ""),
		PortFile: args.get("--port-file", ""),
	}
}
