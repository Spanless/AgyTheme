package bundle

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	agytheme "github.com/Spanless/AgyTheme"
	"github.com/Spanless/AgyTheme/internal/shared"
)

type Source struct {
	FS            fs.FS
	Dir           string
	UserThemesDir string
	DisableUserJS bool
}

// WithUserThemes returns a shallow copy of Source that overlays drop-in themes from dir.
func (s Source) WithUserThemes(dir string, disableUserJS bool) Source {
	s.UserThemesDir = strings.TrimSpace(dir)
	s.DisableUserJS = disableUserJS
	return s
}

func (s Source) hasUserThemesDir() bool {
	return strings.TrimSpace(s.UserThemesDir) != ""
}

func (s Source) isEmbeddedThemesOnly() bool {
	return s.isEmbedded() && !s.hasUserThemesDir()
}

var (
	embeddedCoreOnce       sync.Once
	embeddedCoreSub        fs.FS
	embeddedManifestsOnce  sync.Once
	embeddedManifests      []ThemeManifest
	embeddedManifestDirs   map[string]string
	embeddedManifestsRaw   json.RawMessage
	embeddedAllThemesOnce  sync.Once
	embeddedAllTokensRaw   json.RawMessage
	embeddedAllCraftRaw    json.RawMessage
	embeddedAllHooksCode   string
	embeddedPackMu         sync.Mutex
	embeddedPackCache      map[string]*ThemePack
	embeddedI18nOnce       sync.Once
	embeddedI18n           map[string]string
	embeddedI18nHash       [32]byte
	embeddedI18nRaw        json.RawMessage
	embeddedListsOnce      sync.Once
	embeddedStyleFiles     []string
	embeddedRuntimeFiles   []string
	embeddedHasThemeFiles  bool
	embeddedHasI18nFiles   bool
	embeddedHasMetricsFile bool
	embeddedHasGuardsFile  bool
)

func EmbeddedSource() Source {
	embeddedCoreOnce.Do(func() {
		sub, err := fs.Sub(agytheme.CoreFS, "core")
		if err != nil {
			panic(err)
		}
		embeddedCoreSub = sub
	})
	return Source{FS: embeddedCoreSub}
}

func (s Source) isEmbedded() bool {
	return s.Dir == "" && s.FS == embeddedCoreSub && embeddedCoreSub != nil
}

func loadEmbeddedI18n(src Source) (map[string]string, [32]byte, json.RawMessage) {
	embeddedI18nOnce.Do(func() {
		raw := shared.StripUtf8Bom(src.read("i18n.json"))
		var base map[string]any
		_ = json.Unmarshal([]byte(raw), &base)
		dict := make(map[string]string, len(base))
		for k, v := range base {
			if str, ok := v.(string); ok {
				dict[k] = str
			}
		}
		embeddedI18n = dict
		noEsc, err := shared.MarshalNoEscape(dict)
		if err != nil {
			noEsc = []byte("{}")
		}
		embeddedI18nHash = sha256.Sum256(noEsc)
		embeddedI18nRaw = json.RawMessage(noEsc)
	})
	return embeddedI18n, embeddedI18nHash, embeddedI18nRaw
}

func loadEmbeddedFileMeta(src Source) (styleFiles, runtimeFiles []string, hasBaseCSS, hasI18n, hasMetrics, hasGuards bool) {
	embeddedListsOnce.Do(func() {
		embeddedStyleFiles = src.list("styles", ".css")
		embeddedRuntimeFiles = src.list("runtime", ".js")
		embeddedHasThemeFiles = src.exists("styles/00-base.css")
		embeddedHasI18nFiles = src.exists("i18n.json") && src.exists("runtime/60-i18n-engine.js")
		embeddedHasMetricsFile = src.exists("runtime/50-telemetry-ui.js")
		embeddedHasGuardsFile = src.exists("runtime/10-guards.js")
	})
	return embeddedStyleFiles, embeddedRuntimeFiles, embeddedHasThemeFiles, embeddedHasI18nFiles, embeddedHasMetricsFile, embeddedHasGuardsFile
}

func DirSource(dir string) Source {
	return Source{FS: os.DirFS(dir), Dir: dir}
}

func (s Source) list(dir, ext string) []string {
	entries, err := fs.ReadDir(s.FS, dir)
	if err != nil {
		return nil
	}
	var out []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ext) {
			out = append(out, dir+"/"+e.Name())
		}
	}
	sort.Strings(out)
	return out
}

func (s Source) read(name string) string {
	b, err := fs.ReadFile(s.FS, name)
	if err != nil {
		return ""
	}
	return string(b)
}

func (s Source) exists(name string) bool {
	_, err := fs.Stat(s.FS, name)
	return err == nil
}

func (s Source) sig(names []string) string {
	var parts []string
	if s.Dir == "" {
		parts = append(parts, "embedded")
	} else {
		for _, n := range names {
			parts = append(parts, fileSig(filepath.Join(s.Dir, filepath.FromSlash(n))))
		}
	}
	if s.hasUserThemesDir() {
		parts = append(parts, "ut:"+s.userThemesSig())
	}
	return strings.Join(parts, "|")
}

func (s Source) userThemesSig() string {
	dir := strings.TrimSpace(s.UserThemesDir)
	if dir == "" {
		return ""
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return "missing"
	}
	var names []string
	for _, e := range entries {
		if e.IsDir() && isValidThemeID(e.Name()) {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	parts := make([]string, 0, len(names)*(len(themePackFiles)+1)+1)
	parts = append(parts, fmt.Sprintf("js:%v", !s.DisableUserJS))
	for _, name := range names {
		sub := filepath.Join(dir, name)
		parts = append(parts, name+"="+fileSig(sub))
		for _, f := range themePackFiles {
			parts = append(parts, name+"/"+f+"="+fileSig(filepath.Join(sub, f)))
		}
	}
	return strings.Join(parts, ",")
}

func fileSig(path string) string {
	fi, err := os.Stat(path)
	if err != nil {
		return "0:0"
	}
	return fmt.Sprintf("%s:%d", shared.FormatJSNumber(shared.MtimeMs(fi)), fi.Size())
}
