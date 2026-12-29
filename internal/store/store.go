package store

import (
	"archive/zip"
	"bytes"
	"cmp"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/Spanless/AgyTheme/internal/installer"
	"github.com/Spanless/AgyTheme/internal/shared"
)

const (
	DefaultCatalogTag = "themes-catalog"
	DefaultBaseURL    = "https://github.com/Spanless/AgyTheme/releases/download/" + DefaultCatalogTag
	CatalogFileName   = "themes-catalog.json"

	defaultCacheTTL     = 10 * time.Minute
	maxCatalogBytes     = 4 << 20  // 4 MiB
	maxZipDownloadBytes = 32 << 20 // 32 MiB
	maxZipExtractBytes  = 32 << 20 // 32 MiB
	maxSingleEntryBytes = 6 << 20  // 6 MiB (matches bundle officialThemeFileLimit)
	maxZipEntries       = 48
)

var (
	assetNameRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.zip$`)
	sha256HexRe = regexp.MustCompile(`^[0-9a-fA-F]{64}$`)

	defaultAllowedHosts = []string{
		"github.com",
		"api.github.com",
		"objects.githubusercontent.com",
		"release-assets.githubusercontent.com",
		"github-releases.githubusercontent.com",
		"raw.githubusercontent.com",
	}

	allowedPackFiles = bundle.ThemeFiles()

	errHTTPNotFound = errors.New("theme asset HTTP 404")
)

// Catalog keeps older clients working: up to 0.4.2 they read Themes only and cannot tell what a theme needs, so it
// holds versions without a minEngine. Releases holds the others, and a theme can be there several times.
type Catalog struct {
	SchemaVersion int            `json:"schemaVersion"`
	Tag           string         `json:"tag"`
	GeneratedAt   string         `json:"generatedAt,omitempty"`
	Themes        []CatalogTheme `json:"themes"`
	Releases      []CatalogTheme `json:"releases,omitempty"`
}

// offers is one entry per theme: the newest version this client can run. Where there is none, it is the one that asks
// for the smallest update of AgyTheme.
func (c *Catalog) offers() []CatalogTheme {
	best := map[string]CatalogTheme{}
	for _, t := range slices.Concat(c.Themes, c.Releases) {
		old, seen := best[t.ID]
		fits, fitted := bundle.EngineSupports(t.MinEngine), bundle.EngineSupports(old.MinEngine)
		switch {
		case !seen, fits && !fitted,
			fits && shared.IsNewerVersion(t.Version, old.Version),
			!fits && !fitted && shared.IsNewerVersion(old.MinEngine, t.MinEngine):
			best[t.ID] = t
		}
	}
	return slices.SortedFunc(maps.Values(best), func(a, b CatalogTheme) int {
		return cmp.Or(cmp.Compare(a.Order, b.Order), strings.Compare(a.ID, b.ID))
	})
}

type CatalogTheme struct {
	ID               string                   `json:"id"`
	Name             string                   `json:"name"`
	Subtitle         string                   `json:"subtitle,omitempty"`
	SceneSubtitle    *bundle.ThemeModeStrings `json:"sceneSubtitle,omitempty"`
	StageFallback    *bundle.ThemeModeStrings `json:"stageFallback,omitempty"`
	Description      string                   `json:"description,omitempty"`
	Version          string                   `json:"version"`
	MinEngine        string                   `json:"minEngine,omitempty"`
	Order            int                      `json:"order,omitempty"`
	Asset            string                   `json:"asset"`
	SizeBytes        int64                    `json:"sizeBytes"`
	SHA256           string                   `json:"sha256"`
	HasScene         bool                     `json:"hasScene,omitempty"`
	HasIconPack      bool                     `json:"hasIconPack,omitempty"`
	Accent           bundle.ThemeAccent       `json:"accent"`
	Swatches         bundle.ThemeSwatches     `json:"swatches"`
	Preview          *bundle.ThemePreviewSpec `json:"preview,omitempty"`
	PreviewLight     string                   `json:"previewLight,omitempty"`
	PreviewDark      string                   `json:"previewDark,omitempty"`
	Status           string                   `json:"status,omitempty"`           // available | installed | update_available | needs_engine | builtin
	InstalledVersion string                   `json:"installedVersion,omitempty"` // version currently installed in store/themes/<id>
	OverriddenByUser bool                     `json:"overriddenByUser,omitempty"` // true when user/themes/<id> also exists
}

type CatalogResult struct {
	Themes         []CatalogTheme `json:"themes"`
	Tag            string         `json:"tag,omitempty"`
	GeneratedAt    string         `json:"generatedAt,omitempty"`
	FetchedAt      int64          `json:"fetchedAt,omitempty"`
	Cached         bool           `json:"cached,omitempty"`
	Stale          bool           `json:"stale,omitempty"`
	StoreThemesDir string         `json:"storeThemesDir,omitempty"`
	Error          string         `json:"error,omitempty"`
}

type InstallResult struct {
	ID      string `json:"id"`
	Version string `json:"version"`
	Dir     string `json:"dir"`
}

type Config struct {
	RootDir    string
	BaseURL    string
	CacheTTL   time.Duration
	HTTPClient *http.Client
}

type diskCatalogCache struct {
	FetchedAt int64   `json:"fetchedAt"`
	Catalog   Catalog `json:"catalog"`
}

type Store struct {
	cfg        Config
	baseURL    *url.URL
	mu         sync.Mutex
	fetchMu    sync.Mutex
	opMu       sync.Mutex
	swapMu     sync.Mutex
	swapLocker sync.Locker
	sweptOnce  bool
	cached     *Catalog
	fetchedAt  time.Time
}

func New(cfg Config) *Store {
	if strings.TrimSpace(cfg.RootDir) == "" {
		cfg.RootDir = installer.DefaultTargetDir()
	}
	if strings.TrimSpace(cfg.BaseURL) == "" {
		if env := strings.TrimSpace(os.Getenv("AGYTHEME_STORE_BASE_URL")); env != "" {
			cfg.BaseURL = env
		} else {
			cfg.BaseURL = DefaultBaseURL
		}
	}
	cfg.BaseURL = strings.TrimSpace(cfg.BaseURL)
	if cfg.CacheTTL <= 0 {
		cfg.CacheTTL = defaultCacheTTL
	}
	var parsedBase *url.URL
	if u, err := url.Parse(cfg.BaseURL); err == nil && u.User == nil && u.Hostname() != "" {
		parsedBase = u
	}
	s := &Store{cfg: cfg, baseURL: parsedBase}
	s.sweepExistingTempEntries()
	return s
}

// SetSwapLocker registers an optional lock (such as pane.API's config RWMutex) acquired only
// around atomic directory swaps and uninstalls so concurrent Studio snapshots never observe
// half-swapped theme directories or contend on NTFS directory handles.
func (s *Store) SetSwapLocker(l sync.Locker) {
	s.swapMu.Lock()
	s.swapLocker = l
	s.swapMu.Unlock()
}

func (s *Store) lockSwap() func() {
	s.swapMu.Lock()
	l := s.swapLocker
	s.swapMu.Unlock()
	if l == nil {
		return func() {}
	}
	l.Lock()
	return l.Unlock
}

func (s *Store) StoreDir() string         { return filepath.Join(s.cfg.RootDir, "store") }
func (s *Store) ThemesDir() string        { return filepath.Join(s.StoreDir(), "themes") }
func (s *Store) CacheDir() string         { return filepath.Join(s.StoreDir(), "cache") }
func (s *Store) UserThemesDir() string    { return filepath.Join(s.cfg.RootDir, "user", "themes") }
func (s *Store) catalogCachePath() string { return filepath.Join(s.CacheDir(), "catalog.json") }

func (s *Store) sweepExistingTempEntries() {
	if entries, err := os.ReadDir(s.CacheDir()); err == nil {
		for _, e := range entries {
			name := e.Name()
			if strings.HasPrefix(name, ".dl-") {
				_ = moveToTrashWithRetry(filepath.Join(s.CacheDir(), name))
			}
		}
	}
	if entries, err := os.ReadDir(s.ThemesDir()); err == nil {
		for _, e := range entries {
			name := e.Name()
			if strings.HasPrefix(name, ".staging-") || strings.HasPrefix(name, ".backup-") {
				_ = moveToTrashWithRetry(filepath.Join(s.ThemesDir(), name))
			}
		}
	}
}

func (s *Store) sweepOnceLocked() {
	if s.sweptOnce {
		return
	}
	s.sweptOnce = true
	s.sweepExistingTempEntries()
}

func renameWithRetry(oldpath, newpath string) error {
	var lastErr error
	for attempt := 0; attempt < 5; attempt++ {
		if attempt > 0 {
			time.Sleep(time.Duration(attempt*25) * time.Millisecond)
		}
		lastErr = os.Rename(oldpath, newpath)
		if lastErr == nil || errors.Is(lastErr, os.ErrNotExist) {
			return lastErr
		}
	}
	return lastErr
}

func moveToTrashWithRetry(target string) error {
	var lastErr error
	for attempt := 0; attempt < 5; attempt++ {
		if attempt > 0 {
			time.Sleep(time.Duration(attempt*25) * time.Millisecond)
		}
		lastErr = shared.MoveToTrash(target)
		if lastErr == nil || errors.Is(lastErr, os.ErrNotExist) {
			return nil
		}
	}
	return lastErr
}

func (s *Store) joinBaseURL(elem string) (string, error) {
	joined, err := url.JoinPath(s.cfg.BaseURL, elem)
	if err != nil {
		return "", fmt.Errorf("无效下载地址: %w", err)
	}
	if err := s.isAllowedURL(joined); err != nil {
		return "", err
	}
	return joined, nil
}

func (s *Store) isAllowedURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil {
		return fmt.Errorf("无效下载地址: %w", err)
	}
	if u.User != nil {
		return errors.New("下载地址禁止包含凭据")
	}
	scheme := strings.ToLower(strings.TrimSpace(u.Scheme))
	host := strings.ToLower(strings.TrimSpace(u.Hostname()))
	if host == "" {
		return errors.New("下载地址缺少主机名")
	}
	if scheme != "https" && scheme != "http" {
		return fmt.Errorf("不允许的协议: %s", u.Scheme)
	}

	// Custom BaseURL is pinned strictly to exact host:port and cannot downgrade https -> http.
	if s.baseURL != nil && s.baseURL.Host != "" && strings.EqualFold(u.Host, s.baseURL.Host) {
		baseScheme := strings.ToLower(s.baseURL.Scheme)
		if baseScheme == "https" {
			if scheme == "https" {
				return nil
			}
			return errors.New("禁止从 HTTPS 降级到 HTTP")
		}
		if baseScheme == "http" && shared.IsLoopbackHost(host) {
			return nil
		}
	}

	if scheme != "https" {
		return fmt.Errorf("不允许的协议: %s", u.Scheme)
	}
	if port := u.Port(); port != "" && port != "443" {
		return fmt.Errorf("不允许的端口: %s", port)
	}
	for _, allowed := range defaultAllowedHosts {
		if host == allowed {
			return nil
		}
	}
	return fmt.Errorf("下载地址主机不在白名单中: %s", u.Host)
}

func (s *Store) checkRedirect(origCheck func(*http.Request, []*http.Request) error) func(*http.Request, []*http.Request) error {
	return func(req *http.Request, via []*http.Request) error {
		if len(via) >= 10 {
			return errors.New("重定向次数过多")
		}
		for _, prev := range via {
			if strings.EqualFold(prev.URL.Scheme, "https") && !strings.EqualFold(req.URL.Scheme, "https") {
				return errors.New("禁止从 HTTPS 降级重定向到 HTTP")
			}
		}
		if err := s.isAllowedURL(req.URL.String()); err != nil {
			return err
		}
		if origCheck != nil {
			return origCheck(req, via)
		}
		return nil
	}
}

func (s *Store) httpClient(timeout time.Duration) *http.Client {
	if s.cfg.HTTPClient != nil {
		cp := *s.cfg.HTTPClient
		if cp.Timeout == 0 {
			cp.Timeout = timeout
		}
		cp.CheckRedirect = s.checkRedirect(cp.CheckRedirect)
		return &cp
	}
	return &http.Client{
		Timeout:       timeout,
		CheckRedirect: s.checkRedirect(nil),
	}
}

func (s *Store) isCacheFresh(at time.Time) bool {
	if at.IsZero() {
		return false
	}
	d := time.Since(at)
	return d >= 0 && d < s.cfg.CacheTTL
}

func (s *Store) loadDiskCache() (*Catalog, time.Time) {
	var dc diskCatalogCache
	if !shared.ReadJSONFile(s.catalogCachePath(), &dc) {
		return nil, time.Time{}
	}
	if dc.Catalog.SchemaVersion != 1 || dc.FetchedAt <= 0 {
		return nil, time.Time{}
	}
	dc.Catalog.Themes, dc.Catalog.Releases = sanitizeCatalogThemes(dc.Catalog.Themes), sanitizeCatalogThemes(dc.Catalog.Releases)
	return &dc.Catalog, time.Unix(dc.FetchedAt, 0)
}

func (s *Store) cachedCatalogWithTime() (*Catalog, time.Time) {
	s.mu.Lock()
	if s.cached != nil {
		cat, at := s.cached, s.fetchedAt
		s.mu.Unlock()
		return cat, at
	}
	s.mu.Unlock()

	dc, at := s.loadDiskCache()
	if dc == nil {
		return nil, time.Time{}
	}
	s.mu.Lock()
	if s.cached == nil {
		s.cached = dc
		s.fetchedAt = at
	}
	cat, resAt := s.cached, s.fetchedAt
	s.mu.Unlock()
	return cat, resAt
}

func (s *Store) saveDiskCache(cat Catalog, at time.Time) {
	_ = os.MkdirAll(s.CacheDir(), 0o700)
	dc := diskCatalogCache{FetchedAt: at.Unix(), Catalog: cat}
	raw, err := json.MarshalIndent(dc, "", "  ")
	if err != nil {
		return
	}
	_ = installer.WriteFileAtomic(s.catalogCachePath(), append(raw, '\n'), 0o600)
}

func (s *Store) fetchRemoteCatalog(ctx context.Context) (*Catalog, error) {
	targetURL, err := s.joinBaseURL(CatalogFileName)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "AgyTheme-Store")

	resp, err := s.httpClient(15 * time.Second).Do(req)
	if err != nil {
		return nil, fmt.Errorf("无法连接主题市场: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("主题市场返回状态 %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxCatalogBytes+1))
	if err != nil {
		return nil, fmt.Errorf("读取主题清单失败: %w", err)
	}
	if len(raw) > maxCatalogBytes {
		return nil, errors.New("主题清单体积超出限制")
	}

	var cat Catalog
	if err := json.Unmarshal(raw, &cat); err != nil {
		return nil, fmt.Errorf("解析主题清单失败: %w", err)
	}
	if cat.SchemaVersion != 1 {
		return nil, fmt.Errorf("不支持的主题清单版本: %d", cat.SchemaVersion)
	}
	cat.Themes, cat.Releases = sanitizeCatalogThemes(cat.Themes), sanitizeCatalogThemes(cat.Releases)
	return &cat, nil
}

func sanitizeCSSValue(raw string) string {
	v := strings.TrimSpace(raw)
	if v == "" || bundle.ValidateCSSValue(v) != nil {
		return ""
	}
	return v
}

func sanitizeCSSList(raw []string, limit int) []string {
	if len(raw) == 0 {
		return nil
	}
	out := make([]string, 0, len(raw))
	for _, item := range raw {
		if len(out) >= limit {
			break
		}
		if clean := sanitizeCSSValue(item); clean != "" {
			out = append(out, clean)
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func sanitizeCatalogThemes(raw []CatalogTheme) []CatalogTheme {
	out := make([]CatalogTheme, 0, len(raw))
	for _, item := range raw {
		item.ID = strings.TrimSpace(item.ID)
		item.Name = strings.TrimSpace(item.Name)
		item.Version = strings.TrimSpace(item.Version)
		item.Asset = strings.TrimSpace(item.Asset)
		item.SHA256 = strings.ToLower(strings.TrimSpace(item.SHA256))
		if !bundle.IsValidThemeID(item.ID) || item.Name == "" || !shared.IsValidSemVer(item.Version) {
			continue
		}
		if !assetNameRe.MatchString(item.Asset) || !sha256HexRe.MatchString(item.SHA256) {
			continue
		}
		if item.SizeBytes < 0 || item.SizeBytes > maxZipDownloadBytes || item.MinEngine != "" && !shared.IsValidSemVer(item.MinEngine) {
			continue
		}
		if item.PreviewLight != "" && !isSafePreviewDataURI(item.PreviewLight) {
			item.PreviewLight = ""
		}
		if item.PreviewDark != "" && !isSafePreviewDataURI(item.PreviewDark) {
			item.PreviewDark = ""
		}
		item.Accent.Light = sanitizeCSSValue(item.Accent.Light)
		item.Accent.Dark = sanitizeCSSValue(item.Accent.Dark)
		item.Swatches.Light = sanitizeCSSList(item.Swatches.Light, 8)
		item.Swatches.Dark = sanitizeCSSList(item.Swatches.Dark, 8)
		if item.StageFallback != nil {
			sf := bundle.ThemeModeStrings{
				Light: sanitizeCSSValue(item.StageFallback.Light),
				Dark:  sanitizeCSSValue(item.StageFallback.Dark),
			}
			if sf.Light == "" && sf.Dark == "" {
				item.StageFallback = nil
			} else {
				item.StageFallback = &sf
			}
		}
		if item.Preview != nil {
			var pv bundle.ThemePreviewSpec
			if item.Preview.GreetingSlot != nil && bundle.ValidatePreviewSlot(item.ID, "preview.greetingSlot", item.Preview.GreetingSlot) == nil {
				gs := *item.Preview.GreetingSlot
				pv.GreetingSlot = &gs
			}
			if item.Preview.ComposerSlot != nil && bundle.ValidatePreviewSlot(item.ID, "preview.composerSlot", item.Preview.ComposerSlot) == nil {
				cs := *item.Preview.ComposerSlot
				pv.ComposerSlot = &cs
			}
			if pv.GreetingSlot == nil && pv.ComposerSlot == nil {
				item.Preview = nil
			} else {
				item.Preview = &pv
			}
		}
		out = append(out, item)
	}
	return out
}

func isSafePreviewDataURI(s string) bool {
	if len(s) > 200*1024 {
		return false
	}
	var payload string
	for _, prefix := range []string{
		"data:image/webp;base64,",
		"data:image/png;base64,",
		"data:image/jpeg;base64,",
	} {
		if strings.HasPrefix(s, prefix) {
			payload = s[len(prefix):]
			break
		}
	}
	if payload == "" {
		return false
	}
	for i := 0; i < len(payload); i++ {
		c := payload[i]
		ok := (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '+' || c == '/' || c == '='
		if !ok {
			return false
		}
	}
	return true
}

func builtinThemeIDSet() map[string]bool {
	set := map[string]bool{}
	for _, p := range bundle.EmbeddedSource().DiscoverThemes() {
		set[p.Manifest.ID] = true
	}
	return set
}

func readInstalledThemeVersion(dir string) (string, bool) {
	fi, err := os.Lstat(dir)
	if err != nil || !fi.IsDir() || fi.Mode()&os.ModeSymlink != 0 {
		return "", false
	}
	var m struct {
		ID      string `json:"id"`
		Version string `json:"version"`
	}
	if !shared.ReadJSONFile(filepath.Join(dir, "theme.json"), &m) {
		return "", false
	}
	return strings.TrimSpace(m.Version), true
}

func (s *Store) enrichThemes(cat *Catalog) []CatalogTheme {
	builtins := builtinThemeIDSet()
	out := cat.offers()
	for idx, t := range out {
		fits := bundle.EngineSupports(t.MinEngine)
		t.Status = "available"
		if !fits {
			t.Status = "needs_engine"
		}
		t.InstalledVersion = ""
		t.OverriddenByUser = false
		if builtins[t.ID] {
			t.Status = "builtin"
		} else if ver, ok := readInstalledThemeVersion(filepath.Join(s.ThemesDir(), t.ID)); ok {
			t.InstalledVersion = ver
			if fits && shared.IsNewerVersion(t.Version, ver) {
				t.Status = "update_available"
			} else {
				t.Status = "installed"
			}
		}
		if _, hasUser := readInstalledThemeVersion(filepath.Join(s.UserThemesDir(), t.ID)); hasUser {
			t.OverriddenByUser = true
		}
		out[idx] = t
	}
	return out
}

// FetchCatalog returns the extension theme catalog enriched with live local installation status.
// Uses memory + disk cache within CacheTTL unless force is true, and degrades gracefully to stale cache offline.
func (s *Store) FetchCatalog(ctx context.Context, force bool) CatalogResult {
	memCat, memAt := s.cachedCatalogWithTime()
	if !force && memCat != nil && s.isCacheFresh(memAt) {
		return CatalogResult{
			Themes:         s.enrichThemes(memCat),
			Tag:            memCat.Tag,
			GeneratedAt:    memCat.GeneratedAt,
			FetchedAt:      memAt.Unix(),
			Cached:         true,
			StoreThemesDir: s.ThemesDir(),
		}
	}

	s.fetchMu.Lock()
	defer s.fetchMu.Unlock()

	memCat, memAt = s.cachedCatalogWithTime()
	if !force && memCat != nil && s.isCacheFresh(memAt) {
		return CatalogResult{
			Themes:         s.enrichThemes(memCat),
			Tag:            memCat.Tag,
			GeneratedAt:    memCat.GeneratedAt,
			FetchedAt:      memAt.Unix(),
			Cached:         true,
			StoreThemesDir: s.ThemesDir(),
		}
	}

	remote, err := s.fetchRemoteCatalog(ctx)
	if err != nil {
		if memCat != nil {
			return CatalogResult{
				Themes:         s.enrichThemes(memCat),
				Tag:            memCat.Tag,
				GeneratedAt:    memCat.GeneratedAt,
				FetchedAt:      memAt.Unix(),
				Cached:         true,
				Stale:          true,
				StoreThemesDir: s.ThemesDir(),
				Error:          err.Error(),
			}
		}
		return CatalogResult{
			Themes:         []CatalogTheme{},
			StoreThemesDir: s.ThemesDir(),
			Error:          err.Error(),
		}
	}

	now := time.Now()
	s.mu.Lock()
	s.cached = remote
	s.fetchedAt = now
	s.mu.Unlock()
	s.saveDiskCache(*remote, now)

	return CatalogResult{
		Themes:         s.enrichThemes(remote),
		Tag:            remote.Tag,
		GeneratedAt:    remote.GeneratedAt,
		FetchedAt:      now.Unix(),
		Cached:         false,
		StoreThemesDir: s.ThemesDir(),
	}
}

// CachedCatalogSnapshot returns the enriched cached catalog without doing any network I/O.
func (s *Store) CachedCatalogSnapshot() CatalogResult {
	memCat, memAt := s.cachedCatalogWithTime()
	if memCat == nil {
		return CatalogResult{Themes: []CatalogTheme{}, StoreThemesDir: s.ThemesDir()}
	}
	return CatalogResult{
		Themes:         s.enrichThemes(memCat),
		Tag:            memCat.Tag,
		GeneratedAt:    memCat.GeneratedAt,
		FetchedAt:      memAt.Unix(),
		Cached:         true,
		StoreThemesDir: s.ThemesDir(),
	}
}

func (s *Store) findCatalogEntry(ctx context.Context, themeID string) (*CatalogTheme, bool, error) {
	if memCat, memAt := s.cachedCatalogWithTime(); memCat != nil && s.isCacheFresh(memAt) {
		for _, t := range memCat.offers() {
			if t.ID == themeID {
				return &t, true, nil
			}
		}
	}
	res := s.FetchCatalog(ctx, true)
	if res.Error != "" && len(res.Themes) == 0 {
		return nil, false, errors.New(res.Error)
	}
	for i := range res.Themes {
		if res.Themes[i].ID == themeID {
			cp := res.Themes[i]
			return &cp, false, nil
		}
	}
	return nil, false, fmt.Errorf("主题市场中未找到主题 %q", themeID)
}

func validateCatalogDownloadEntry(entry *CatalogTheme) error {
	if entry == nil || !assetNameRe.MatchString(entry.Asset) || !sha256HexRe.MatchString(entry.SHA256) || !shared.IsValidSemVer(entry.Version) {
		return errors.New("主题清单中的下载项或校验和无效")
	}
	if entry.SizeBytes < 0 || entry.SizeBytes > maxZipDownloadBytes {
		return errors.New("主题包体积超出限制")
	}
	if !bundle.EngineSupports(entry.MinEngine) {
		return fmt.Errorf("主题 %q 需要 AgyTheme %s 或更新版本，请先更新 AgyTheme", entry.Name, entry.MinEngine)
	}
	return nil
}

// Install downloads, SHA-256 verifies, validates, and atomically installs an extension theme into <RootDir>/store/themes/<id>.
func (s *Store) Install(ctx context.Context, themeID string) (InstallResult, error) {
	id := strings.TrimSpace(themeID)
	if !bundle.IsValidThemeID(id) {
		return InstallResult{}, fmt.Errorf("无效的主题 ID: %q", themeID)
	}
	if builtinThemeIDSet()[id] {
		return InstallResult{}, fmt.Errorf("主题 %q 为内置主题，无需下载", id)
	}

	s.opMu.Lock()
	defer s.opMu.Unlock()
	s.sweepOnceLocked()

	entry, fromCache, err := s.findCatalogEntry(ctx, id)
	if err != nil {
		return InstallResult{}, err
	}
	if err := validateCatalogDownloadEntry(entry); err != nil {
		return InstallResult{}, err
	}

	dlURL, err := s.joinBaseURL(entry.Asset)
	if err != nil {
		return InstallResult{}, err
	}

	rawZip, err := s.downloadAndVerifyBytes(ctx, dlURL, entry.SHA256, entry.SizeBytes)
	if err != nil && fromCache && errors.Is(err, errHTTPNotFound) {
		// Rolling themes-catalog release may have replaced the cached asset; force-refresh once.
		res := s.FetchCatalog(ctx, true)
		var refreshed *CatalogTheme
		for i := range res.Themes {
			if res.Themes[i].ID == id {
				cp := res.Themes[i]
				refreshed = &cp
				break
			}
		}
		if refreshed != nil && validateCatalogDownloadEntry(refreshed) == nil {
			if nextURL, uErr := s.joinBaseURL(refreshed.Asset); uErr == nil {
				entry = refreshed
				dlURL = nextURL
				rawZip, err = s.downloadAndVerifyBytes(ctx, dlURL, entry.SHA256, entry.SizeBytes)
			}
		}
	}
	if err != nil {
		return InstallResult{}, err
	}

	if err := os.MkdirAll(s.ThemesDir(), 0o700); err != nil {
		return InstallResult{}, fmt.Errorf("创建拓展主题目录失败: %w", err)
	}

	stagingDir, err := os.MkdirTemp(s.ThemesDir(), ".staging-"+id+"-")
	if err != nil {
		return InstallResult{}, fmt.Errorf("创建临时解压目录失败: %w", err)
	}
	stagingCommitted := false
	defer func() {
		if !stagingCommitted {
			_ = moveToTrashWithRetry(stagingDir)
		}
	}()

	if err := extractThemeZipBytes(rawZip, stagingDir, id); err != nil {
		return InstallResult{}, err
	}
	validated, err := bundle.ValidatePackDir(stagingDir, id, "official")
	if err != nil {
		return InstallResult{}, fmt.Errorf("主题包校验失败: %w", err)
	}
	if !shared.SameVersion(validated.Manifest.Version, entry.Version) {
		return InstallResult{}, fmt.Errorf("主题包版本不匹配（清单 %q，压缩包 %q）", entry.Version, validated.Manifest.Version)
	}

	finalDir := filepath.Join(s.ThemesDir(), id)
	var backupDir string
	if err := func() error {
		unlockSwap := s.lockSwap()
		defer unlockSwap()

		if fi, statErr := os.Lstat(finalDir); statErr == nil {
			if fi.Mode()&os.ModeSymlink != 0 || !fi.IsDir() {
				return errors.New("目标主题目录为符号链接或异常文件，拒绝覆盖")
			}
			backupDir = filepath.Join(s.ThemesDir(), fmt.Sprintf(".backup-%s-%d", id, time.Now().UnixNano()))
			if err := renameWithRetry(finalDir, backupDir); err != nil {
				backupDir = ""
				return fmt.Errorf("备份旧版主题失败: %w", err)
			}
		} else if !errors.Is(statErr, os.ErrNotExist) {
			return fmt.Errorf("检查目标目录失败: %w", statErr)
		}

		if err := renameWithRetry(stagingDir, finalDir); err != nil {
			if backupDir != "" {
				_ = renameWithRetry(backupDir, finalDir)
				backupDir = ""
			}
			return fmt.Errorf("写入主题目录失败: %w", err)
		}
		stagingCommitted = true
		return nil
	}(); err != nil {
		return InstallResult{}, err
	}

	if backupDir != "" {
		_ = moveToTrashWithRetry(backupDir)
	}

	return InstallResult{ID: id, Version: validated.Manifest.Version, Dir: finalDir}, nil
}

func (s *Store) downloadAndVerifyBytes(ctx context.Context, dlURL, expectedHex string, expectedSize int64) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, dlURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "AgyTheme-Store")

	resp, err := s.httpClient(90 * time.Second).Do(req)
	if err != nil {
		return nil, fmt.Errorf("下载主题包失败: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return nil, fmt.Errorf("下载主题包失败 (HTTP 404): %w", errHTTPNotFound)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("下载主题包失败 (HTTP %d)", resp.StatusCode)
	}

	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxZipDownloadBytes+1))
	if err != nil {
		return nil, fmt.Errorf("读取主题包失败: %w", err)
	}
	n := int64(len(raw))
	if n > maxZipDownloadBytes {
		return nil, fmt.Errorf("主题包超过最大允许体积 (%d MB)", maxZipDownloadBytes>>20)
	}
	if expectedSize > 0 && n != expectedSize {
		return nil, fmt.Errorf("主题包大小不匹配（期望 %d 字节，实际 %d 字节）", expectedSize, n)
	}
	sum := sha256.Sum256(raw)
	actual := strings.ToLower(hex.EncodeToString(sum[:]))
	want := strings.ToLower(strings.TrimSpace(expectedHex))
	if subtle.ConstantTimeCompare([]byte(actual), []byte(want)) != 1 {
		return nil, fmt.Errorf("主题包 SHA-256 校验失败（期望 %s，实际 %s）", want[:12], actual[:12])
	}
	return raw, nil
}

func extractThemeZipBytes(rawZip []byte, dstDir, themeID string) error {
	zr, err := zip.NewReader(bytes.NewReader(rawZip), int64(len(rawZip)))
	if err != nil {
		return fmt.Errorf("打开主题压缩包失败: %w", err)
	}
	return extractThemeZipFiles(zr.File, dstDir, themeID)
}

func extractThemeZipFiles(files []*zip.File, dstDir, themeID string) error {
	if len(files) == 0 || len(files) > maxZipEntries {
		return fmt.Errorf("主题压缩包文件数量异常 (%d)", len(files))
	}

	var total int64
	seen := map[string]bool{}
	for _, f := range files {
		if strings.Contains(f.Name, "\\") {
			return fmt.Errorf("压缩包路径非法: %q", f.Name)
		}
		if f.Mode()&os.ModeSymlink != 0 {
			return fmt.Errorf("主题压缩包禁止包含符号链接: %q", f.Name)
		}
		clean := path.Clean(f.Name)
		if clean == "." || strings.HasPrefix(clean, "/") || strings.HasPrefix(clean, "..") || strings.Contains(clean, "/../") {
			return fmt.Errorf("压缩包包含越界路径: %q", f.Name)
		}
		if f.FileInfo().IsDir() {
			if clean != themeID && strings.TrimPrefix(clean, themeID+"/") != "slots" {
				return fmt.Errorf("压缩包包含意外子目录: %q", clean)
			}
			continue
		}

		// Accept either `<themeID>/<file>` or flat `<file>`
		name := clean
		if strings.HasPrefix(clean, themeID+"/") {
			name = strings.TrimPrefix(clean, themeID+"/")
		}
		if !slices.Contains(allowedPackFiles, name) {
			return fmt.Errorf("压缩包包含白名单外文件: %q", f.Name)
		}
		if seen[name] {
			return fmt.Errorf("压缩包包含重复文件: %q", name)
		}
		seen[name] = true

		if f.UncompressedSize64 > uint64(maxSingleEntryBytes) {
			return fmt.Errorf("主题文件 %q 超过单文件体积上限", name)
		}

		rc, err := f.Open()
		if err != nil {
			return fmt.Errorf("读取压缩包条目 %q 失败: %w", name, err)
		}
		data, err := io.ReadAll(io.LimitReader(rc, maxSingleEntryBytes+1))
		_ = rc.Close()
		if int64(len(data)) > maxSingleEntryBytes {
			return fmt.Errorf("主题文件 %q 超过单文件体积上限", name)
		}
		if err != nil {
			return fmt.Errorf("解压条目 %q 失败: %w", name, err)
		}
		total += int64(len(data))
		if total > maxZipExtractBytes {
			return errors.New("解压后主题总大小超出限制")
		}
		target := filepath.Join(dstDir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return fmt.Errorf("创建主题目录失败: %w", err)
		}
		if err := os.WriteFile(target, data, 0o644); err != nil {
			return fmt.Errorf("写入主题文件 %q 失败: %w", name, err)
		}
	}

	if !seen["theme.json"] || !seen["palette.json"] {
		return errors.New("主题压缩包缺少必需的 theme.json 或 palette.json")
	}
	return nil
}

// Uninstall moves an installed extension theme directory from <RootDir>/store/themes/<id> into the OS Recycle Bin.
// Never touches built-in themes or <RootDir>/user/themes/.
func (s *Store) Uninstall(themeID string) error {
	return s.UninstallWithHook(themeID, nil)
}

// UninstallUser moves a custom user theme directory from <RootDir>/user/themes/<id> into the OS Recycle Bin.
// Never touches built-in themes or <RootDir>/store/themes/.
func (s *Store) UninstallUser(themeID string) error {
	return s.UninstallSourceWithHook(themeID, "user", nil)
}

// UninstallWithHook atomically moves <RootDir>/store/themes/<id> to the OS Recycle Bin
// and invokes afterTrash under the same SwapLocker (if configured) before releasing locks.
func (s *Store) UninstallWithHook(themeID string, afterTrash func() error) error {
	return s.UninstallSourceWithHook(themeID, "official", afterTrash)
}

// UninstallSourceWithHook atomically moves an external theme directory ("official" in <RootDir>/store/themes/<id>
// or "user" in <RootDir>/user/themes/<id>) to the OS Recycle Bin under SwapLocker.
func (s *Store) UninstallSourceWithHook(themeID, source string, afterTrash func() error) error {
	if strings.TrimSpace(s.cfg.RootDir) == "" {
		return errors.New("主题目录未配置")
	}
	id := strings.TrimSpace(themeID)
	if !bundle.IsValidThemeID(id) {
		return fmt.Errorf("无效的主题 ID: %q", themeID)
	}
	src := strings.TrimSpace(source)
	if src == "" {
		src = "official"
	}
	var baseDir, missingLabel string
	switch src {
	case "official":
		if builtinThemeIDSet()[id] {
			return fmt.Errorf("内置主题 %q 不可卸载", id)
		}
		baseDir = s.ThemesDir()
		missingLabel = "拓展主题"
	case "user":
		baseDir = s.UserThemesDir()
		missingLabel = "自定义主题"
	default:
		return fmt.Errorf("无效的主题来源: %q", source)
	}

	s.opMu.Lock()
	defer s.opMu.Unlock()
	s.sweepOnceLocked()

	unlockSwap := s.lockSwap()
	defer unlockSwap()

	if baseFi, statErr := os.Lstat(baseDir); statErr == nil && (baseFi.Mode()&os.ModeSymlink != 0 || !baseFi.IsDir()) {
		return errors.New("目标主题目录异常，拒绝卸载")
	}
	target := filepath.Join(baseDir, id)
	fi, err := os.Lstat(target)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return fmt.Errorf("%s %q 未安装", missingLabel, id)
		}
		return err
	}
	if fi.Mode()&os.ModeSymlink != 0 || !fi.IsDir() {
		return errors.New("目标主题目录异常，拒绝卸载")
	}
	if err := moveToTrashWithRetry(target); err != nil {
		return fmt.Errorf("卸载主题失败: %w", err)
	}
	if afterTrash != nil {
		return afterTrash()
	}
	return nil
}
