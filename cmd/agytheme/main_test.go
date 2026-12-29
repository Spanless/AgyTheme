package main

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/Spanless/AgyTheme/internal/shared"
	"github.com/Spanless/AgyTheme/internal/testkit"
)

func TestMain(m *testing.M) {
	if os.Getenv("AGYTHEME_TEST_CLI_CHILD") == "1" {
		os.Exit(0)
	}
	if os.Getenv("AGYTHEME_TEST_RUN_MAIN") == "1" {
		if trashDir := os.Getenv("AGYTHEME_TEST_TRASH_DIR"); trashDir != "" {
			n := 0
			shared.SetTrashFuncForTest(func(absPath string) error {
				n++
				return os.Rename(absPath, filepath.Join(trashDir, strconv.Itoa(n)+"-"+filepath.Base(absPath)))
			})
		}
		_ = os.Unsetenv("AGYTHEME_TEST_RUN_MAIN")
		_ = os.Setenv("AGYTHEME_TEST_CLI_CHILD", "1")
		os.Args = append([]string{"agytheme"}, strings.Split(os.Getenv("AGYTHEME_TEST_ARGS"), "\x1f")...)
		main()
		os.Exit(0)
	}
	os.Exit(m.Run())
}

// These flags choose what uninstall deletes, so anything unclear has to be an error and never a default.
func TestUnclearFlagsAreErrors(t *testing.T) {
	for _, raw := range []string{"--purge=maybe", "--purge="} {
		if v, err := (cliArgs{raw}).boolFlag("--purge"); err == nil {
			t.Errorf("%s read as %v", raw, v)
		}
	}
	for raw, want := range map[string]bool{"--purge": true, "--purge=true": true, "--purge=false": false, "--other": false} {
		if v, err := (cliArgs{raw}).boolFlag("--purge"); err != nil || v != want {
			t.Errorf("%s = %v, %v", raw, v, err)
		}
	}
	for _, args := range []cliArgs{{"--target-dir"}, {"--target-dir="}, {"--target-dir", "  "}, {"--target-dir", "--purge"}} {
		if dir, _, err := args.dirFlag("--target-dir"); err == nil {
			t.Errorf("%q read as %q", args, dir)
		}
	}
}

func TestUninstallPreservesUserFilesUnlessPurged(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	for _, purge := range []bool{false, true} {
		iso := t.TempDir()
		trash := filepath.Join(iso, "trash")
		target, plugins := filepath.Join(iso, "data"), filepath.Join(iso, "plugins")
		testkit.Write(t, target, map[string]string{"user/config.json": `{"theme":"washi"}`, "state.json": `{"version":"0.5.0"}`})
		testkit.Write(t, plugins, map[string]string{"agytheme/plugin.json": `{}`})
		if err := os.MkdirAll(trash, 0o755); err != nil {
			t.Fatal(err)
		}
		args := []string{"uninstall", "--purge=" + strconv.FormatBool(purge), "--target-dir", target, "--plugins-dir", plugins}
		cmd := exec.Command(exe)
		cmd.Env = []string{
			"AGYTHEME_TEST_RUN_MAIN=1", "AGYTHEME_TEST_ARGS=" + strings.Join(args, "\x1f"),
			"AGYTHEME_TEST_TRASH_DIR=" + trash, "PATH=",
			"HOME=" + iso, "USERPROFILE=" + iso, "APPDATA=" + iso, "LOCALAPPDATA=" + iso,
			"ProgramFiles=" + iso, "XDG_CONFIG_HOME=" + iso, "XDG_RUNTIME_DIR=" + filepath.Join(iso, "rt"),
			"AG_WIN32_LNK_DIRS=" + filepath.Join(iso, "lnk"),
			"TMPDIR=" + filepath.Join(iso, "tmp"), "TEMP=" + filepath.Join(iso, "tmp"), "TMP=" + filepath.Join(iso, "tmp"),
		}
		var out, errOut bytes.Buffer
		cmd.Stdout, cmd.Stderr = &out, &errOut
		if err := cmd.Run(); err != nil {
			t.Fatalf("purge=%v failed: %v (%s)", purge, err, errOut.String())
		}
		var report struct {
			OK             bool `json:"ok"`
			UserConfigKept any  `json:"userConfigKept"`
		}
		if err := json.Unmarshal(out.Bytes(), &report); err != nil || !report.OK {
			t.Fatalf("purge=%v invalid report: %v %s", purge, err, out.String())
		}
		kept := shared.FileExists(filepath.Join(target, "user", "config.json"))
		if kept != !purge || (report.UserConfigKept != nil) != !purge || shared.FileExists(filepath.Join(target, "state.json")) {
			t.Fatalf("purge=%v: user config exists=%v, report.userConfigKept=%v", purge, kept, report.UserConfigKept)
		}
	}
}
