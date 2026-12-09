package bundle

import (
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"testing"
)

func repoRoot(t *testing.T) string {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("cannot resolve caller path")
	}
	return filepath.Clean(filepath.Join(filepath.Dir(file), "..", ".."))
}

func assertNoDuplicateDeclsPerBlock(t *testing.T, label, css string) {
	t.Helper()
	for bi, blk := range strings.Split(css, "}") {
		open := strings.IndexByte(blk, '{')
		if open < 0 {
			continue
		}
		seen := map[string]bool{}
		for _, line := range strings.Split(blk[open+1:], "\n") {
			trimmed := strings.TrimSpace(line)
			if !strings.HasPrefix(trimmed, "--") {
				continue
			}
			colon := strings.IndexByte(trimmed, ':')
			if colon < 0 {
				continue
			}
			prop := strings.TrimSpace(trimmed[:colon])
			if seen[prop] {
				t.Fatalf("%s block %d emitted duplicate CSS property %q", label, bi, prop)
			}
			seen[prop] = true
		}
	}
}

func TestEmbeddedThemesI18nAndDefaultConfig(t *testing.T) {
	src := EmbeddedSource()
	manifests := src.ThemeManifests()
	if len(manifests) < 4 {
		t.Fatalf("expected >=4 embedded themes, got %d", len(manifests))
	}
	hasClassic := false
	for _, mf := range manifests {
		if mf.ID == "classic" {
			hasClassic = true
		}
		pal, err := ParsePalette(src.read("themes/" + mf.ID + "/palette.json"))
		if err != nil {
			t.Fatalf("theme %s ParsePalette: %v", mf.ID, err)
		}
		if err := ValidatePalette(mf.ID, pal); err != nil {
			t.Fatalf("theme %s ValidatePalette: %v", mf.ID, err)
		}
		assertNoDuplicateDeclsPerBlock(t, mf.ID, CompilePaletteCSS(mf.ID, pal))
	}
	if !hasClassic {
		t.Fatal("classic fallback theme is required")
	}

	var dict map[string]any
	if err := json.Unmarshal([]byte(src.read("i18n.json")), &dict); err != nil {
		t.Fatalf("core/i18n.json invalid JSON: %v", err)
	}
	if len(dict) < 2500 {
		t.Fatalf("core/i18n.json too small: %d entries", len(dict))
	}
	for _, keepEnglish := range []string{"Minimal", "Low", "Medium", "High", "Extra", "Extra High", "XHigh", "Max", "Worktree"} {
		if _, exists := dict[keepEnglish]; exists {
			t.Fatalf("core/i18n.json must not translate %q", keepEnglish)
		}
	}

	root := repoRoot(t)
	var cfg map[string]any
	rawCfg, err := os.ReadFile(filepath.Join(root, "user", "config.json"))
	if err != nil {
		t.Fatalf("read user/config.json: %v", err)
	}
	if err := json.Unmarshal(rawCfg, &cfg); err != nil {
		t.Fatalf("user/config.json invalid JSON: %v", err)
	}
	if cfg["autoUpdate"] != false || cfg["autoRelaunch"] != false || cfg["dynamicBackground"] != true {
		t.Fatalf("unsafe defaults in user/config.json: autoUpdate=%v autoRelaunch=%v dynamicBackground=%v",
			cfg["autoUpdate"], cfg["autoRelaunch"], cfg["dynamicBackground"])
	}
}

func TestRepoForbidsPermanentDeleteCommands(t *testing.T) {
	root := repoRoot(t)
	banned := []*regexp.Regexp{
		regexp.MustCompile(`\brm\s+-[a-zA-Z]*[rf]`),
		regexp.MustCompile(`(?i)\bRemove-Item\b`),
		regexp.MustCompile(`\bos\.RemoveAll\s*\(`),
		regexp.MustCompile(`\bshutil\.rmtree\s*\(`),
	}
	scanTargets := []string{
		"cmd", "internal", "scripts", "references",
		"README.md", "SKILL.md", "SECURITY.md",
	}
	for _, rel := range scanTargets {
		target := filepath.Join(root, rel)
		info, err := os.Stat(target)
		if err != nil {
			continue
		}
		checkFile := func(p string) {
			if strings.HasSuffix(p, "_test.go") {
				return
			}
			data, err := os.ReadFile(p)
			if err != nil {
				t.Fatalf("read %s: %v", p, err)
			}
			for _, re := range banned {
				if re.Match(data) {
					relPath, _ := filepath.Rel(root, p)
					t.Errorf("%s matched forbidden permanent-delete pattern %s (must use OS Trash)", relPath, re)
				}
			}
		}
		if !info.IsDir() {
			checkFile(target)
			continue
		}
		_ = filepath.WalkDir(target, func(p string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return nil
			}
			checkFile(p)
			return nil
		})
	}
}
