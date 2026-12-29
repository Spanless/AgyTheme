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

// Copies of a Source share successful snapshots for this process only.
type themeSession struct {
	mu        sync.Mutex
	dir       string
	good      map[string]ThemePack
	storeDir  string
	storeGood map[string]ThemePack
}

type Source struct {
	session        *themeSession
	fixedCatalog   *slotCatalog // pinned for the duration of one CLI audit
	FS             fs.FS
	Dir            string
	StoreThemesDir string
	UserThemesDir  string
	DisableUserJS  bool
}

// WithStoreThemes returns a shallow copy of Source that overlays downloaded official themes from dir.
func (s Source) WithStoreThemes(dir string) Source {
	s.StoreThemesDir = strings.TrimSpace(dir)
	return s
}

// WithUserThemes returns a shallow copy of Source that overlays drop-in themes from dir.
func (s Source) WithUserThemes(dir string, disableUserJS bool) Source {
	s.UserThemesDir = strings.TrimSpace(dir)
	s.DisableUserJS = disableUserJS
	return s
}

func (s Source) hasStoreThemesDir() bool {
	return strings.TrimSpace(s.StoreThemesDir) != ""
}

func (s Source) hasUserThemesDir() bool {
	return strings.TrimSpace(s.UserThemesDir) != ""
}

func (s Source) isEmbeddedThemesOnly() bool {
	return s.isEmbedded() && !s.hasUserThemesDir() && !s.hasStoreThemesDir()
}

var (
	embeddedCoreOnce      sync.Once
	embeddedCoreSub       fs.FS
	embeddedManifestsOnce sync.Once
	embeddedManifests     []ThemeManifest
	embeddedErrors        []ThemeLoadError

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
	return Source{session: &themeSession{}, FS: embeddedCoreSub}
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
		embeddedHasI18nFiles = src.exists("i18n.json") && src.exists("runtime/55-official-i18n.js") && src.exists("runtime/60-i18n-engine.js")
		embeddedHasMetricsFile = src.exists("runtime/50-telemetry-ui.js")
		embeddedHasGuardsFile = src.exists("runtime/10-guards.js")
	})
	return embeddedStyleFiles, embeddedRuntimeFiles, embeddedHasThemeFiles, embeddedHasI18nFiles, embeddedHasMetricsFile, embeddedHasGuardsFile
}

func DirSource(dir string) Source {
	return Source{session: &themeSession{}, FS: os.DirFS(dir), Dir: dir}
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
	if s.hasStoreThemesDir() {
		parts = append(parts, "st:"+s.externalThemesSig(s.StoreThemesDir))
	}
	if s.hasUserThemesDir() {
		parts = append(parts, "ut:"+s.externalThemesSig(s.UserThemesDir))
	}
	return strings.Join(parts, "|")
}

func (s Source) userThemesSig() string {
	return s.externalThemesSig(s.UserThemesDir)
}

func (s Source) storeThemesSig() string {
	return s.externalThemesSig(s.StoreThemesDir)
}

func (s Source) externalThemesSig(rawDir string) string {
	dir := strings.TrimSpace(rawDir)
	if dir == "" {
		return ""
	}
	root, entries, err := openThemeRoot(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return "missing"
		}
		return "unavailable:" + err.Error()
	}
	defer root.Close()
	// ReadDir is ordered. Include invalid entries so fixing or introducing a
	// diagnostic also advances Studio's cursor. Never stat a symlink target.
	cat, err := s.slotCatalog()
	if err != nil {
		cat = defaultCatalog()
	}
	packFiles := themePackFilesFor(cat)
	h := sha256.New()
	fmt.Fprintf(h, "js:%t;cat:", !s.DisableUserJS)
	h.Write(cat.hash[:])
	for _, e := range entries {
		name := e.Name()
		if ignoredThemeEntry(name) {
			continue
		}
		sig, isDir := themeEntrySig(root, name)
		fmt.Fprintf(h, "%q=%s;", name, sig)
		if !isDir || !isValidThemeID(name) {
			continue
		}
		for _, f := range packFiles {
			sig, _ := themeEntrySig(root, filepath.Join(name, f))
			fmt.Fprintf(h, "%s=%s;", f, sig)
		}
	}
	return fmt.Sprintf("%x", h.Sum(nil))
}

func ignoredThemeEntry(name string) bool {
	return strings.HasPrefix(name, ".") || strings.HasPrefix(name, "_")
}

func themeEntrySig(root *os.Root, path string) (string, bool) {
	fi, err := root.Lstat(path)
	if err != nil {
		return "-", false
	}
	return fmt.Sprintf("%d:%d:%d", fi.Mode(), fi.ModTime().UnixNano(), fi.Size()), fi.IsDir() && fi.Mode()&os.ModeSymlink == 0
}

func fileSig(path string) string {
	fi, err := os.Stat(path)
	if err != nil {
		return "0:0"
	}
	return fmt.Sprintf("%d:%d", fi.ModTime().UnixNano(), fi.Size())
}

// ThemeCursor avoids reading and recompiling user scripts on an idle Studio poll.
// Hash the exact configuration bytes read or saved with the snapshot. A later
// stat could pair an earlier configuration with a newer file's timestamp.
func (s Source) ThemeCursor(config []byte) string {
	var files []string
	if s.Dir != "" {
		files = s.listThemeFiles()
	}
	h := sha256.New()
	h.Write([]byte(s.sig(files)))
	h.Write([]byte{0})
	h.Write(config)
	return fmt.Sprintf("%x", h.Sum(nil))
}
